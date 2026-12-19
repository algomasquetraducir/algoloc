// src/core/ai/providers/ollama.js
// Local Ollama HTTP API (loopback).

import { fetchJson, fetchRaw } from './http.js';
import { createAiError, extractErrorBodyHint, normalizeHttpError } from './errors.js';
import { joinUrl } from './types.js';

export const OLLAMA_DEFAULT_BASE = 'http://127.0.0.1:11434';

/** Faster / lower-RAM Gemma 4 edge tag (~8 GB class). */
export const OLLAMA_MODEL_E2B = 'gemma4:e2b';
/** Stronger Gemma 4 edge tag (~16 GB class). */
export const OLLAMA_MODEL_E4B = 'gemma4:e4b';
/** Default / safer start when unsure: lighter E2B. */
export const OLLAMA_DEFAULT_MODEL = OLLAMA_MODEL_E2B;

/**
 * Maps wizard RAM choice to an exact Ollama library tag.
 * @param {'light'|'quality'|string|null|undefined} tier
 * @returns {string}
 */
export function ollamaModelForRamTier(tier) {
    return tier === 'light' ? OLLAMA_MODEL_E2B : OLLAMA_MODEL_E4B;
}

/**
 * Friendly pull command for the Connect wizard / doctor.
 * @param {string} [modelId]
 * @returns {string}
 */
export function ollamaPullCommand(modelId = OLLAMA_DEFAULT_MODEL) {
    const id = String(modelId || OLLAMA_DEFAULT_MODEL).trim() || OLLAMA_DEFAULT_MODEL;
    return `ollama pull ${id}`;
}

/**
 * A hosted page needs Ollama to allow that page’s Origin (CORS).
 * Builds one pasteable command: stop any running Ollama, then serve with origins.
 * Mac uses pkill/killall; Windows uses taskkill (same idea, different shell).
 * @param {string} [pageHrefOrOrigin] - location.href or location.origin
 * @param {{ windows?: boolean }} [options]
 * @returns {string}
 */
export function buildOllamaOriginsServeCommand(pageHrefOrOrigin = '', options = {}) {
    let origin = '';
    try {
        const raw = String(pageHrefOrOrigin || '').trim();
        if (raw) {
            origin = new URL(raw).origin;
        }
    } catch {
        origin = '';
    }
    if (!origin) {
        origin = 'http://127.0.0.1:5183';
    }
    if (options.windows) {
        // taskkill exits non-zero when the process is missing; `&` continues either way.
        return (
            `taskkill /F /IM ollama.exe >nul 2>&1 & taskkill /F /IM Ollama.exe >nul 2>&1 & ` +
            `set OLLAMA_ORIGINS=${origin}&& ollama serve`
        );
    }
    // `;` so missing processes do not block serve (unlike `&&`).
    return `pkill -f ollama; killall Ollama 2>/dev/null; OLLAMA_ORIGINS="${origin}" ollama serve`;
}

/** @deprecated Prefer ollamaPullCommand(modelId); kept for call sites that want the quality default. */
export const OLLAMA_PULL_COMMAND = ollamaPullCommand(OLLAMA_DEFAULT_MODEL);

/**
 * Unloads a model from Ollama RAM (does not delete the installed model).
 * @param {import('./types.js').AiCredentials} creds
 * @param {{ fetchImpl?: typeof fetch, signal?: AbortSignal }} [opts]
 * @returns {Promise<void>}
 */
export async function unloadOllamaModel(creds, opts = {}) {
    const baseUrl = (creds.baseUrl || OLLAMA_DEFAULT_BASE).replace(/\/+$/, '');
    const model = String(creds.model || OLLAMA_DEFAULT_MODEL).trim() || OLLAMA_DEFAULT_MODEL;

    await fetchJson({
        url: joinUrl(baseUrl, 'api/generate'),
        method: 'POST',
        provider: 'ollama',
        fetchImpl: opts.fetchImpl,
        signal: opts.signal,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            model,
            keep_alive: 0
        })
    });
}

/**
 * @param {import('./types.js').AiCredentials} creds
 * @param {import('./types.js').AiChatRequest} request
 * @returns {Promise<import('./types.js').AiChatResponse>}
 */
export async function sendOllamaChat(creds, request) {
    const baseUrl = (creds.baseUrl || OLLAMA_DEFAULT_BASE).replace(/\/+$/, '');
    const model = request.model || creds.model || OLLAMA_DEFAULT_MODEL;

    /** @type {Record<string, unknown>} */
    const body = {
        model,
        stream: false,
        ...(request.allowReasoning ? {} : { think: false }),
        messages: (request.messages || []).map((m) => ({
            role: m.role,
            content: m.content
        })),
        options: {
            temperature: request.temperature ?? 0.2
        }
    };

    const sendWithBody = (payload) => fetchJson({
        url: joinUrl(baseUrl, 'api/chat'),
        method: 'POST',
        provider: 'ollama',
        fetchImpl: request.fetchImpl,
        signal: request.signal,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
    });

    let data;
    try {
        data = await sendWithBody(body);
    } catch (error) {
        if (error?.httpStatus !== 400) throw error;
        const { think: _ignored, ...fallbackBody } = body;
        data = await sendWithBody(fallbackBody);
    }

    const text = data?.message?.content;
    if (typeof text !== 'string' || !text) {
        throw createAiError({
            code: 'unknown',
            message: 'Ollama returned an empty completion. Is the model pulled?',
            retryable: true,
            provider: 'ollama'
        });
    }

    return {
        text,
        model: data?.model || model,
        finishReason: data?.done_reason || (data?.done ? 'stop' : undefined)
    };
}

/**
 * @param {import('./types.js').AiCredentials} creds
 * @param {{ fetchImpl?: typeof fetch, signal?: AbortSignal }} [opts]
 * @returns {Promise<string[]>}
 */
export async function listOllamaModels(creds, opts = {}) {
    const baseUrl = (creds.baseUrl || OLLAMA_DEFAULT_BASE).replace(/\/+$/, '');
    const response = await fetchRaw({
        url: joinUrl(baseUrl, 'api/tags'),
        method: 'GET',
        provider: 'ollama',
        fetchImpl: opts.fetchImpl,
        signal: opts.signal
    });

    const rawText = await response.text().catch(() => '');
    if (!response.ok) {
        throw normalizeHttpError(response.status, {
            provider: 'ollama',
            retryAfterHeader: response.headers?.get?.('retry-after'),
            bodyHint: extractErrorBodyHint(rawText)
        });
    }

    let data;
    try {
        data = JSON.parse(rawText || '{}');
    } catch {
        return [];
    }

    const names = (data?.models || [])
        .map((row) => row?.name || row?.model)
        .filter((name) => typeof name === 'string' && name.length > 0);
    return [...new Set(names)].sort();
}

/**
 * Finds an installed Ollama tag that matches the wizard/catalog model id.
 * @param {string} wanted
 * @param {string[]} installed
 * @returns {string} Matched installed name, or '' if missing.
 */
export function matchOllamaInstalledModel(wanted, installed) {
    const want = String(wanted || '')
        .trim()
        .toLowerCase();
    if (!want) return '';
    const list = (installed || []).filter((n) => typeof n === 'string' && n.length);
    const exact = list.find((n) => n.toLowerCase() === want);
    if (exact) return exact;

    const withPrefix = list.find((n) => {
        const id = n.toLowerCase();
        return id.startsWith(`${want}:`) || id.startsWith(`${want}-`);
    });
    if (withPrefix) return withPrefix;

    // Bare gemma4 / :latest often resolve to the stronger edge tag in the library.
    if (want === 'gemma4:e4b' || want === 'gemma4') {
        return (
            list.find((n) => {
                const id = n.toLowerCase();
                return (
                    id === 'gemma4' ||
                    id === 'gemma4:latest' ||
                    id === 'gemma4:e4b' ||
                    id.startsWith('gemma4:e4b')
                );
            }) || ''
        );
    }
    if (want === 'gemma4:e2b') {
        return (
            list.find((n) => {
                const id = n.toLowerCase();
                return id === 'gemma4:e2b' || id.startsWith('gemma4:e2b');
            }) || ''
        );
    }
    return '';
}

/** Cold-load chat can take a long time on modest machines. */
const OLLAMA_PROBE_CHAT_TIMEOUT_MS = 120000;
const OLLAMA_TAGS_RETRY_MS = 400;

/**
 * @param {number} ms
 * @returns {Promise<void>}
 */
function delay(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * List installed models; retry once on transient fetch failures.
 * @param {import('./types.js').AiCredentials} creds
 * @param {{ fetchImpl?: typeof fetch, signal?: AbortSignal }} [opts]
 * @returns {Promise<string[]>}
 */
async function listOllamaModelsWithRetry(creds, opts = {}) {
    try {
        return await listOllamaModels(creds, opts);
    } catch (first) {
        if (opts.signal?.aborted) throw first;
        await delay(OLLAMA_TAGS_RETRY_MS);
        if (opts.signal?.aborted) throw first;
        return listOllamaModels(creds, opts);
    }
}

/**
 * Probes Ollama: list tags (retry once) → confirm selected model → tiny chat.
 * Failures set `stage`: tags | model | chat so the wizard can pick the right tip.
 * @param {import('./types.js').AiCredentials} creds
 * @param {{ fetchImpl?: typeof fetch, signal?: AbortSignal }} [opts]
 * @returns {Promise<import('./types.js').AiProbeResult>}
 */
export async function probeOllama(creds, opts = {}) {
    let models;
    try {
        models = await listOllamaModelsWithRetry(creds, opts);
    } catch (error) {
        return {
            ok: false,
            stage: 'tags',
            error: /** @type {import('./errors.js').AiError} */ (error),
            detail: error?.message || 'Connection failed'
        };
    }

    if (!models.length) {
        return {
            ok: false,
            stage: 'model',
            models: [],
            detail: 'Ollama is reachable but no models are installed yet.',
            error: createAiError({
                code: 'model',
                message: 'No local models found. Pull a model in Ollama first.',
                retryable: false,
                provider: 'ollama'
            })
        };
    }

    const wanted = String(creds.model || '').trim();
    const resolved = wanted ? matchOllamaInstalledModel(wanted, models) : models[0];
    if (wanted && !resolved) {
        return {
            ok: false,
            stage: 'model',
            models,
            detail: 'Selected model is not installed in Ollama.',
            error: createAiError({
                code: 'model',
                message: `Model "${wanted}" is not installed. Pull it in Ollama, then try again.`,
                retryable: false,
                provider: 'ollama'
            })
        };
    }

    const modelToTest = resolved || models[0];
    const controller = new AbortController();
    const onOuterAbort = () => controller.abort();
    if (opts.signal) {
        if (opts.signal.aborted) controller.abort();
        else opts.signal.addEventListener('abort', onOuterAbort, { once: true });
    }
    const timer = setTimeout(() => controller.abort(), OLLAMA_PROBE_CHAT_TIMEOUT_MS);

    try {
        await sendOllamaChat(creds, {
            model: modelToTest,
            messages: [{ role: 'user', content: 'Reply with OK.' }],
            temperature: 0,
            fetchImpl: opts.fetchImpl,
            signal: controller.signal
        });
    } catch (chatError) {
        const err = /** @type {import('./errors.js').AiError} */ (chatError);
        if (err?.code === 'model') {
            return {
                ok: false,
                stage: 'model',
                models,
                detail: err.message || 'Model not available',
                error: err
            };
        }
        const code =
            err?.code === 'timeout' || err?.code === 'cors' || err?.code === 'network'
                ? err.code
                : 'server';
        const message =
            code === 'cors'
                ? 'Ollama is running, but this browser blocked the test chat. Try again, or use Chrome, Firefox, or Edge on this page.'
                : 'Ollama is running, but this model did not respond. Close heavy apps or pick a lighter model, then try again.';
        return {
            ok: false,
            stage: 'chat',
            models,
            detail: err?.message || 'Local model failed to respond',
            error: createAiError({
                code,
                message,
                retryable: true,
                provider: 'ollama',
                httpStatus: err?.httpStatus,
                retryAfterMs: err?.retryAfterMs
            })
        };
    } finally {
        clearTimeout(timer);
        if (opts.signal) opts.signal.removeEventListener('abort', onOuterAbort);
    }

    return {
        ok: true,
        stage: 'chat',
        models,
        detail: `${models.length} local models; ${modelToTest} answered`
    };
}
