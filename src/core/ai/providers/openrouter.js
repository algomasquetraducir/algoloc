// src/core/ai/providers/openrouter.js
// OpenRouter API adapter (Browser BYOK + OAuth PKCE).

import { fetchRaw } from './http.js';
import { createAiError, extractErrorBodyHint, normalizeHttpError } from './errors.js';
import { joinUrl } from './types.js';
import { sendOpenAiCompatibleChat } from './openaiCompatible.js';

export const OPENROUTER_DEFAULT_BASE = 'https://openrouter.ai/api/v1';
export const OPENROUTER_DEFAULT_MODEL = 'openrouter/free';
export const OPENROUTER_PRIVACY_URL = 'https://openrouter.ai/settings/privacy';
export const OPENROUTER_KEYS_URL = 'https://openrouter.ai/keys';
export const OPENROUTER_MODELS_URL = 'https://openrouter.ai/models';

const OPENROUTER_PROD_REFERER = 'https://algoloc.algomasquetraducir.com';

/**
 * Attribution headers for OpenRouter requests.
 * Uses the active HTTPS origin when hosted, otherwise the canonical AlgoLoc origin.
 * @param {string} [href]
 * @returns {Record<string, string>}
 */
export function openRouterAttributionHeaders(
    href = typeof location !== 'undefined' ? location.href : ''
) {
    let referer = OPENROUTER_PROD_REFERER;
    try {
        const url = new URL(String(href || ''));
        if (url.protocol === 'https:') {
            referer = url.origin;
        }
    } catch {
        referer = OPENROUTER_PROD_REFERER;
    }
    return {
        'HTTP-Referer': referer,
        'X-Title': 'AlgoLoc'
    };
}

/**
 * Validates an OpenRouter API key against GET /api/v1/key.
 * Note: /api/v1/models is public and returns 200 even with an invalid key.
 * @param {import('./types.js').AiCredentials} creds
 * @param {{ fetchImpl?: typeof fetch, signal?: AbortSignal }} [opts]
 * @returns {Promise<Record<string, unknown>>}
 */
export async function validateOpenRouterKey(creds = {}, opts = {}) {
    const apiKey = String(creds.apiKey || '').trim();
    if (!apiKey) {
        throw createAiError({
            code: 'auth',
            message: 'API key required for OpenRouter.',
            retryable: false,
            provider: 'openrouter'
        });
    }

    const baseUrl = (creds.baseUrl || OPENROUTER_DEFAULT_BASE).replace(/\/+$/, '');
    const response = await fetchRaw({
        url: joinUrl(baseUrl, 'key'),
        method: 'GET',
        provider: 'openrouter',
        fetchImpl: opts.fetchImpl,
        signal: opts.signal,
        headers: {
            Authorization: `Bearer ${apiKey}`,
            ...openRouterAttributionHeaders()
        }
    });

    const rawText = await response.text().catch(() => '');
    if (!response.ok) {
        throw normalizeHttpError(response.status, {
            provider: 'openrouter',
            retryAfterHeader: response.headers?.get?.('retry-after'),
            bodyHint: extractErrorBodyHint(rawText)
        });
    }

    let data = {};
    try {
        data = JSON.parse(rawText || '{}');
    } catch {
        data = {};
    }
    return data?.data && typeof data.data === 'object' ? data.data : {};
}

/**
 * Lists OpenRouter models via GET /api/v1/models.
 * @param {import('./types.js').AiCredentials} [creds]
 * @param {{ fetchImpl?: typeof fetch, signal?: AbortSignal }} [opts]
 * @returns {Promise<string[]>}
 */
export async function listOpenRouterModels(creds = {}, opts = {}) {
    const apiKey = String(creds.apiKey || '').trim();
    const baseUrl = (creds.baseUrl || OPENROUTER_DEFAULT_BASE).replace(/\/+$/, '');
    /** @type {Record<string, string>} */
    const headers = { ...openRouterAttributionHeaders() };
    if (apiKey) headers.Authorization = `Bearer ${apiKey}`;

    const response = await fetchRaw({
        url: joinUrl(baseUrl, 'models'),
        method: 'GET',
        provider: 'openrouter',
        fetchImpl: opts.fetchImpl,
        signal: opts.signal,
        headers
    });

    const rawText = await response.text().catch(() => '');
    if (!response.ok) {
        throw normalizeHttpError(response.status, {
            provider: 'openrouter',
            retryAfterHeader: response.headers?.get?.('retry-after'),
            bodyHint: extractErrorBodyHint(rawText)
        });
    }

    let data;
    try {
        data = JSON.parse(rawText || '{}');
    } catch {
        return [OPENROUTER_DEFAULT_MODEL];
    }

    const ids = (data?.data || [])
        .map((row) => row?.id)
        .filter((id) => typeof id === 'string' && id.length > 0);
    return [...new Set(ids)].sort();
}

/**
 * Sends a chat completion request through OpenRouter.
 * Retries once without temperature if an upstream model rejects temperature (HTTP 400).
 * @param {import('./types.js').AiCredentials} creds
 * @param {import('./types.js').AiChatRequest} request
 * @returns {Promise<import('./types.js').AiChatResponse>}
 */
export async function sendOpenRouterChat(creds, request) {
    const effectiveCreds = {
        ...creds,
        baseUrl: creds?.baseUrl || OPENROUTER_DEFAULT_BASE,
        model: creds?.model || OPENROUTER_DEFAULT_MODEL
    };
    const skipFastReasoningCap = request.omitReasoning || (request.allowReasoning && !request.reasoning);
    const nextRequest = {
        ...request,
        providerId: 'openrouter',
        ...(skipFastReasoningCap ? {} : { reasoning: request.reasoning ?? { effort: 'none' } }),
        extraHeaders: {
            ...openRouterAttributionHeaders(),
            ...(request.extraHeaders || {})
        }
    };

    try {
        return await sendOpenAiCompatibleChat(effectiveCreds, nextRequest);
    } catch (error) {
        const err = /** @type {import('./errors.js').AiError} */ (error);
        const isEmptyCompletion =
            err?.code === 'unknown' && /empty completion/i.test(String(err?.message || ''));
        const canRetryWithoutOverrides =
            (err?.httpStatus === 400 ||
                err?.httpStatus === 404 ||
                err?.httpStatus === 422 ||
                isEmptyCompletion) &&
            (nextRequest.omitTemperature !== true || nextRequest.omitReasoning !== true);
        if (!canRetryWithoutOverrides) throw error;
        return sendOpenAiCompatibleChat(effectiveCreds, {
            ...nextRequest,
            omitTemperature: true,
            omitReasoning: true
        });
    }
}

/**
 * Probes OpenRouter: validates the key via /key first, then fetches /models best-effort.
 * @param {import('./types.js').AiCredentials} creds
 * @param {{ fetchImpl?: typeof fetch, signal?: AbortSignal }} [opts]
 * @returns {Promise<import('./types.js').AiProbeResult>}
 */
export async function probeOpenRouter(creds, opts = {}) {
    try {
        await validateOpenRouterKey(creds, opts);
    } catch (error) {
        return {
            ok: false,
            error: /** @type {import('./errors.js').AiError} */ (error),
            detail: error?.message || 'Connection failed'
        };
    }

    let models = [OPENROUTER_DEFAULT_MODEL];
    try {
        const listed = await listOpenRouterModels(creds, opts);
        if (Array.isArray(listed) && listed.length) {
            models = listed;
        }
    } catch {
        /* Key already validated; keep curated fallback if /models fails transiently. */
    }

    return {
        ok: true,
        models,
        detail: models.length ? `${models.length} models` : 'connected'
    };
}
