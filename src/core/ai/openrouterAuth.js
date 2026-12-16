// src/core/ai/openrouterAuth.js
// Browser SPA OAuth PKCE helpers for OpenRouter (no client secret).

import { fetchJson } from './providers/http.js';
import { createAiError } from './providers/errors.js';

export const OPENROUTER_PKCE_STORAGE_KEY = 'algoloc_openrouter_pkce';
export const OPENROUTER_AUTH_URL = 'https://openrouter.ai/auth';
export const OPENROUTER_EXCHANGE_URL = 'https://openrouter.ai/api/v1/auth/keys';
export const OPENROUTER_OAUTH_CHANNEL = 'algoloc_openrouter_oauth';
export const OPENROUTER_POPUP_NAME = 'AlgoLocOpenRouterAuth';
export const OPENROUTER_MESSAGE_TYPE = 'algoloc_openrouter_code';

/**
 * OpenRouter OAuth callbacks require an HTTP(S) origin (not file:// offline builds).
 * @param {string} [href]
 * @returns {boolean}
 */
export function canUseOpenRouterOAuth(
    href = typeof location !== 'undefined' ? location.href : ''
) {
    try {
        const url = new URL(String(href || ''));
        return url.protocol === 'http:' || url.protocol === 'https:';
    } catch {
        return false;
    }
}

/**
 * URL-safe base64 without padding.
 * @param {ArrayBuffer | Uint8Array} input
 * @returns {string}
 */
export function base64UrlEncode(input) {
    const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
    let binary = '';
    for (let i = 0; i < bytes.byteLength; i += 1) {
        binary += String.fromCharCode(bytes[i]);
    }
    return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/**
 * Generates an RFC 7636 PKCE verifier + S256 challenge.
 * @param {Crypto} [cryptoImpl]
 * @returns {Promise<{ codeVerifier: string, codeChallenge: string }>}
 */
export async function generatePkcePair(cryptoImpl = globalThis.crypto) {
    if (!cryptoImpl?.getRandomValues || !cryptoImpl?.subtle?.digest) {
        throw createAiError({
            code: 'unknown',
            message: 'Web Crypto API is unavailable in this browser context.',
            retryable: false,
            provider: 'openrouter'
        });
    }
    const randomBytes = new Uint8Array(32);
    cryptoImpl.getRandomValues(randomBytes);
    const codeVerifier = base64UrlEncode(randomBytes);
    const encoded = new TextEncoder().encode(codeVerifier);
    const digest = await cryptoImpl.subtle.digest('SHA-256', encoded);
    const codeChallenge = base64UrlEncode(digest);
    return { codeVerifier, codeChallenge };
}

/**
 * @param {{ callbackUrl: string, codeChallenge: string }} input
 * @returns {string}
 */
export function buildOpenRouterAuthUrl({ callbackUrl, codeChallenge }) {
    const url = new URL(OPENROUTER_AUTH_URL);
    url.searchParams.set('callback_url', callbackUrl);
    url.searchParams.set('code_challenge', codeChallenge);
    url.searchParams.set('code_challenge_method', 'S256');
    return url.toString();
}

/**
 * Exchanges a single-use PKCE authorization code for a user-scoped OpenRouter API key.
 * @param {{ code: string, codeVerifier: string, fetchImpl?: typeof fetch }} input
 * @returns {Promise<string>}
 */
export async function exchangeOpenRouterPkceCode({ code, codeVerifier, fetchImpl }) {
    const data = await fetchJson({
        url: OPENROUTER_EXCHANGE_URL,
        method: 'POST',
        provider: 'openrouter',
        fetchImpl,
        headers: {
            'Content-Type': 'application/json'
        },
        body: JSON.stringify({
            code,
            code_verifier: codeVerifier,
            code_challenge_method: 'S256'
        })
    });

    const apiKey = typeof data?.key === 'string' ? data.key.trim() : '';
    if (!apiKey) {
        throw createAiError({
            code: 'auth',
            message: 'OpenRouter did not return an API key.',
            retryable: false,
            provider: 'openrouter'
        });
    }
    return apiKey;
}

/**
 * Computes generous centered popup dimensions so creating an account or using
 * Google sign-in has plenty of breathing room.
 * @param {{ availWidth?: number, availHeight?: number, screenX?: number, screenY?: number, outerWidth?: number, outerHeight?: number }} [metrics]
 * @returns {{ width: number, height: number, left: number, top: number } | null}
 */
export function computeOpenRouterPopupRect(metrics = {}) {
    const availWidth = Number(
        metrics.availWidth ?? (typeof screen !== 'undefined' ? screen.availWidth : 1280)
    );
    const availHeight = Number(
        metrics.availHeight ?? (typeof screen !== 'undefined' ? screen.availHeight : 800)
    );
    if (!Number.isFinite(availWidth) || !Number.isFinite(availHeight)) return null;
    if (availWidth < 900 || availHeight < 650) return null;

    const width = Math.min(860, Math.max(600, availWidth - 80));
    const height = Math.min(780, Math.max(620, availHeight - 80));
    const screenX = Number(
        metrics.screenX ?? (typeof window !== 'undefined' ? window.screenX : 0)
    ) || 0;
    const screenY = Number(
        metrics.screenY ?? (typeof window !== 'undefined' ? window.screenY : 0)
    ) || 0;
    const outerWidth = Number(
        metrics.outerWidth ?? (typeof window !== 'undefined' ? window.outerWidth : availWidth)
    ) || availWidth;
    const outerHeight = Number(
        metrics.outerHeight ?? (typeof window !== 'undefined' ? window.outerHeight : availHeight)
    ) || availHeight;

    const left = Math.max(0, Math.round(screenX + (outerWidth - width) / 2));
    const top = Math.max(0, Math.round(screenY + (outerHeight - height) / 2));
    return { width, height, left, top };
}

/**
 * Starts OpenRouter PKCE in the current tab, storing verifier state in sessionStorage.
 * @param {{
 *   remember?: boolean,
 *   returnProjectId?: number|string|null,
 *   href?: string,
 *   storage?: Storage,
 *   cryptoImpl?: Crypto,
 *   navigate?: (url: string) => void
 * }} [options]
 * @returns {Promise<{ authUrl: string, callbackUrl: string }>}
 */
export async function startOpenRouterOAuth(options = {}) {
    const href = options.href || (typeof location !== 'undefined' ? location.href : '');
    if (!canUseOpenRouterOAuth(href)) {
        throw createAiError({
            code: 'unknown',
            message: 'OpenRouter 1-click sign-in requires http:// or https://.',
            retryable: false,
            provider: 'openrouter'
        });
    }

    const storage = options.storage || (typeof sessionStorage !== 'undefined' ? sessionStorage : null);
    if (!storage) {
        throw createAiError({
            code: 'unknown',
            message: 'Session storage is unavailable.',
            retryable: false,
            provider: 'openrouter'
        });
    }

    const parsed = new URL(href);
    const callbackUrl = parsed.origin + parsed.pathname;
    const { codeVerifier, codeChallenge } = await generatePkcePair(options.cryptoImpl);

    storage.setItem(
        OPENROUTER_PKCE_STORAGE_KEY,
        JSON.stringify({
            codeVerifier,
            remember: Boolean(options.remember),
            returnProjectId: options.returnProjectId ?? null,
            createdAt: Date.now()
        })
    );

    const authUrl = buildOpenRouterAuthUrl({ callbackUrl, codeChallenge });
    if (typeof options.navigate === 'function') {
        options.navigate(authUrl);
    } else if (typeof location !== 'undefined') {
        location.assign(authUrl);
    }

    return { authUrl, callbackUrl };
}

/**
 * Opens OpenRouter OAuth in a centered resizable popup and exchanges the code
 * in the parent tab without reloading. Falls back to same-tab redirect when
 * the viewport is narrow or popups are blocked.
 * @param {{
 *   remember?: boolean,
 *   returnProjectId?: number|string|null,
 *   href?: string,
 *   storage?: Storage,
 *   cryptoImpl?: Crypto,
 *   openWindow?: typeof window.open,
 *   navigate?: (url: string) => void,
 *   fetchImpl?: typeof fetch,
 *   screenMetrics?: Parameters<typeof computeOpenRouterPopupRect>[0],
 *   eventTarget?: Pick<Window, 'addEventListener'|'removeEventListener'>,
 *   channelImpl?: typeof BroadcastChannel,
 *   onComplete?: (res: { ok: true, apiKey: string, remember: boolean } | { ok: false, error: unknown, remember: boolean }) => void,
 *   onCancel?: () => void
 * }} [options]
 * @returns {Promise<{ mode: 'popup'|'redirect', authUrl: string, callbackUrl: string, cancel?: () => void }>}
 */
export async function startOpenRouterOAuthPopup(options = {}) {
    const href = options.href || (typeof location !== 'undefined' ? location.href : '');
    if (!canUseOpenRouterOAuth(href)) {
        throw createAiError({
            code: 'unknown',
            message: 'OpenRouter 1-click sign-in requires http:// or https://.',
            retryable: false,
            provider: 'openrouter'
        });
    }

    const storage = options.storage || (typeof sessionStorage !== 'undefined' ? sessionStorage : null);
    if (!storage) {
        throw createAiError({
            code: 'unknown',
            message: 'Session storage is unavailable.',
            retryable: false,
            provider: 'openrouter'
        });
    }

    const parsed = new URL(href);
    const callbackUrl = parsed.origin + parsed.pathname;
    const remember = Boolean(options.remember);

    // Open the popup synchronously during the click gesture (Safari/Chrome block
    // window.open after async awaits like crypto.subtle.digest).
    const rect = computeOpenRouterPopupRect(options.screenMetrics);
    const openFn =
        typeof options.openWindow === 'function'
            ? options.openWindow
            : typeof window !== 'undefined' && typeof window.open === 'function'
              ? window.open.bind(window)
              : null;

    const popup =
        rect && openFn
            ? openFn(
                  '',
                  OPENROUTER_POPUP_NAME,
                  `width=${rect.width},height=${rect.height},left=${rect.left},top=${rect.top},resizable=yes,scrollbars=yes`
              )
            : null;

    let codeVerifier;
    let codeChallenge;
    try {
        ({ codeVerifier, codeChallenge } = await generatePkcePair(options.cryptoImpl));
    } catch (error) {
        try {
            popup?.close?.();
        } catch {
            /* ignore */
        }
        throw error;
    }

    storage.setItem(
        OPENROUTER_PKCE_STORAGE_KEY,
        JSON.stringify({
            codeVerifier,
            remember,
            returnProjectId: options.returnProjectId ?? null,
            createdAt: Date.now()
        })
    );

    const authUrl = buildOpenRouterAuthUrl({ callbackUrl, codeChallenge });

    if (!popup) {
        if (typeof options.onBeforeRedirect === 'function') {
            await options.onBeforeRedirect();
        }
        if (typeof options.navigate === 'function') {
            options.navigate(authUrl);
        } else if (typeof location !== 'undefined') {
            location.assign(authUrl);
        }
        return { mode: 'redirect', authUrl, callbackUrl };
    }

    try {
        popup.location.href = authUrl;
    } catch {
        if (typeof options.navigate === 'function') {
            options.navigate(authUrl);
        } else if (typeof location !== 'undefined') {
            location.assign(authUrl);
        }
        return { mode: 'redirect', authUrl, callbackUrl };
    }

    const target =
        options.eventTarget || (typeof window !== 'undefined' ? window : null);
    const ChannelCtor =
        options.channelImpl !== undefined
            ? options.channelImpl
            : typeof BroadcastChannel !== 'undefined'
              ? BroadcastChannel
              : null;

    let settled = false;
    let closeTimer = null;
    /** @type {BroadcastChannel | null} */
    let channel = null;

    const cleanupListeners = () => {
        if (closeTimer != null) {
            clearInterval(closeTimer);
            closeTimer = null;
        }
        if (target) {
            target.removeEventListener('message', onWindowMessage);
        }
        if (channel) {
            try {
                channel.close();
            } catch {
                /* ignore */
            }
            channel = null;
        }
    };

    const handleCode = async (rawCode) => {
        const code = typeof rawCode === 'string' ? rawCode.trim() : '';
        if (!code || settled) return;
        settled = true;
        cleanupListeners();
        storage.removeItem(OPENROUTER_PKCE_STORAGE_KEY);
        try {
            const apiKey = await exchangeOpenRouterPkceCode({
                code,
                codeVerifier,
                fetchImpl: options.fetchImpl
            });
            options.onComplete?.({ ok: true, apiKey, remember });
        } catch (error) {
            options.onComplete?.({ ok: false, error, remember });
        }
    };

    /** @param {MessageEvent} event */
    function onWindowMessage(event) {
        if (event.origin && event.origin !== parsed.origin) return;
        if (event.data?.type === OPENROUTER_MESSAGE_TYPE && event.data?.code) {
            void handleCode(event.data.code);
        }
    }

    if (target) {
        target.addEventListener('message', onWindowMessage);
    }

    if (typeof ChannelCtor === 'function') {
        try {
            channel = new ChannelCtor(OPENROUTER_OAUTH_CHANNEL);
            channel.onmessage = (event) => {
                if (event.data?.type === OPENROUTER_MESSAGE_TYPE && event.data?.code) {
                    void handleCode(event.data.code);
                }
            };
        } catch {
            channel = null;
        }
    }

    // Notice if the user closes the popup early so the UI re-enables immediately,
    // while keeping BroadcastChannel alive in case COOP severed popup.closed during Google sign-in.
    let cancelNotified = false;
    closeTimer = setInterval(() => {
        if (settled || cancelNotified) return;
        try {
            if (popup.closed) {
                cancelNotified = true;
                clearInterval(closeTimer);
                closeTimer = null;
                setTimeout(() => {
                    if (!settled) options.onCancel?.();
                }, 400);
            }
        } catch {
            /* ignore */
        }
    }, 500);

    return {
        mode: 'popup',
        authUrl,
        callbackUrl,
        cancel: () => {
            if (settled) return;
            settled = true;
            cleanupListeners();
        }
    };
}

/**
 * Inside the OAuth popup after OpenRouter redirects back with ?code=, relays the
 * code to the opener tab (via postMessage + BroadcastChannel) and closes the popup.
 * Returns true when running inside the popup so boot can exit early.
 * @param {{
 *   href?: string,
 *   storage?: Storage,
 *   opener?: Window | null,
 *   windowName?: string,
 *   channelImpl?: typeof BroadcastChannel | null,
 *   closeWindow?: () => void,
 *   historyReplace?: (nextUrl: string) => void
 * }} [options]
 * @returns {boolean}
 */
export function relayOpenRouterOAuthPopupIfNeeded(options = {}) {
    const href = options.href || (typeof location !== 'undefined' ? location.href : '');
    if (!href) return false;

    let parsed;
    try {
        parsed = new URL(href);
    } catch {
        return false;
    }

    const code = parsed.searchParams.get('code');
    if (!code) return false;

    const opener =
        options.opener !== undefined
            ? options.opener
            : typeof window !== 'undefined'
              ? window.opener
              : null;
    const windowName =
        options.windowName !== undefined
            ? options.windowName
            : typeof window !== 'undefined'
              ? window.name
              : '';
    const isPopup = Boolean(opener) || windowName === OPENROUTER_POPUP_NAME;
    if (!isPopup) return false;

    // Strip ?code= immediately.
    parsed.searchParams.delete('code');
    const cleanUrl = parsed.pathname + (parsed.search ? parsed.search : '') + (parsed.hash || '');
    if (typeof options.historyReplace === 'function') {
        options.historyReplace(cleanUrl);
    } else if (typeof history !== 'undefined' && typeof history.replaceState === 'function') {
        history.replaceState({}, typeof document !== 'undefined' ? document.title : '', cleanUrl);
    }

    const payload = { type: OPENROUTER_MESSAGE_TYPE, code };

    try {
        opener?.postMessage?.(payload, parsed.origin);
    } catch {
        /* Opener may be cross-origin/COOP-isolated; BroadcastChannel handles it. */
    }

    const ChannelCtor =
        options.channelImpl !== undefined
            ? options.channelImpl
            : typeof BroadcastChannel !== 'undefined'
              ? BroadcastChannel
              : null;
    if (typeof ChannelCtor === 'function') {
        try {
            const ch = new ChannelCtor(OPENROUTER_OAUTH_CHANNEL);
            ch.postMessage(payload);
            ch.close();
        } catch {
            /* ignore */
        }
    }

    if (typeof options.closeWindow === 'function') {
        options.closeWindow();
    } else if (typeof window !== 'undefined' && typeof window.close === 'function') {
        window.close();
    }

    return true;
}

/**
 * Checks for ?code= on boot (same-tab fallback), strips URL state immediately,
 * and exchanges the PKCE code.
 * @param {{
 *   href?: string,
 *   storage?: Storage,
 *   fetchImpl?: typeof fetch,
 *   historyReplace?: (nextUrl: string) => void
 * }} [options]
 * @returns {Promise<
 *   | { handled: false }
 *   | { handled: true, ok: true, apiKey: string, remember: boolean, returnProjectId: number|string|null }
 *   | { handled: true, ok: false, error: unknown, remember: boolean, returnProjectId: number|string|null }
 * >}
 */
export async function consumeOpenRouterOAuthCallback(options = {}) {
    const href = options.href || (typeof location !== 'undefined' ? location.href : '');
    if (!href) return { handled: false };

    let parsed;
    try {
        parsed = new URL(href);
    } catch {
        return { handled: false };
    }

    const code = parsed.searchParams.get('code');
    if (!code) return { handled: false };

    const storage = options.storage || (typeof sessionStorage !== 'undefined' ? sessionStorage : null);
    const rawPkce = storage?.getItem(OPENROUTER_PKCE_STORAGE_KEY) || '';
    if (!rawPkce) return { handled: false };

    let pkce = null;
    try {
        pkce = JSON.parse(rawPkce);
    } catch {
        pkce = null;
    }

    // Clear single-use state and strip ?code= before awaiting network calls.
    storage?.removeItem(OPENROUTER_PKCE_STORAGE_KEY);
    parsed.searchParams.delete('code');
    const cleanUrl = parsed.pathname + (parsed.search ? parsed.search : '') + (parsed.hash || '');
    if (typeof options.historyReplace === 'function') {
        options.historyReplace(cleanUrl);
    } else if (typeof history !== 'undefined' && typeof history.replaceState === 'function') {
        history.replaceState({}, typeof document !== 'undefined' ? document.title : '', cleanUrl);
    }

    const remember = Boolean(pkce?.remember);
    const returnProjectId = pkce?.returnProjectId ?? null;
    const codeVerifier = typeof pkce?.codeVerifier === 'string' ? pkce.codeVerifier : '';
    if (!codeVerifier) {
        return {
            handled: true,
            ok: false,
            error: createAiError({
                code: 'auth',
                message: 'Missing PKCE verifier for OpenRouter sign-in.',
                retryable: false,
                provider: 'openrouter'
            }),
            remember,
            returnProjectId
        };
    }

    try {
        const apiKey = await exchangeOpenRouterPkceCode({
            code,
            codeVerifier,
            fetchImpl: options.fetchImpl
        });

        return {
            handled: true,
            ok: true,
            apiKey,
            remember,
            returnProjectId
        };
    } catch (error) {
        return {
            handled: true,
            ok: false,
            error,
            remember,
            returnProjectId
        };
    }
}
