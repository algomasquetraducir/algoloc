// src/core/ai/providers/lmstudio.js
// Local LM Studio HTTP API (loopback OpenAI-compatible server, default port 1234).

import { fetchJson, fetchRaw } from './http.js';
import { createAiError, extractErrorBodyHint, normalizeHttpError } from './errors.js';
import { joinUrl } from './types.js';

export const LMSTUDIO_DEFAULT_BASE = 'http://127.0.0.1:1234';
export const LMSTUDIO_DEFAULT_MODEL = '';
export const LMSTUDIO_DOCS_URL = 'https://lmstudio.ai/download';

const LMSTUDIO_PROBE_CHAT_TIMEOUT_MS = 120000;
const LMSTUDIO_TAGS_RETRY_MS = 400;

/**
 * @param {number} ms
 * @returns {Promise<void>}
 */
function delay(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Lists models available on the local LM Studio server (excludes embedding models).
 * @param {import('./types.js').AiCredentials} [creds]
 * @param {{ fetchImpl?: typeof fetch, signal?: AbortSignal }} [opts]
 * @returns {Promise<string[]>}
 */
export async function listLmStudioModels(creds = {}, opts = {}) {
    const baseUrl = (creds.baseUrl || LMSTUDIO_DEFAULT_BASE).replace(/\/+$/, '');
    const response = await fetchRaw({
        url: joinUrl(baseUrl, 'v1/models'),
        method: 'GET',
        provider: 'lmstudio',
        fetchImpl: opts.fetchImpl,
        signal: opts.signal
    });

    const rawText = await response.text().catch(() => '');
    if (!response.ok) {
        throw normalizeHttpError(response.status, {
            provider: 'lmstudio',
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

    const ids = (data?.data || [])
        .map((row) => row?.id)
        .filter((id) => typeof id === 'string' && id.length > 0 && !/embed/i.test(id));
    return [...new Set(ids)].sort();
}

/**
 * @param {import('./types.js').AiCredentials} creds
 * @param {import('./types.js').AiChatRequest} request
 * @returns {Promise<import('./types.js').AiChatResponse>}
 */
export async function sendLmStudioChat(creds = {}, request) {
    const baseUrl = (creds.baseUrl || LMSTUDIO_DEFAULT_BASE).replace(/\/+$/, '');
    const model = String(request.model || creds.model || '').trim();

    /** @type {Record<string, unknown>} */
    const body = {
        messages: (request.messages || []).map((m) => ({
            role: m.role,
            content: m.content
        })),
        stream: false,
        temperature: request.temperature ?? 0.2,
        ...(request.allowReasoning ? {} : { reasoning_effort: 'none' })
    };
    if (model) body.model = model;

    const sendWithBody = (payload) => fetchJson({
        url: joinUrl(baseUrl, 'v1/chat/completions'),
        method: 'POST',
        provider: 'lmstudio',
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
        const { reasoning_effort: _ignored, ...fallbackBody } = body;
        data = await sendWithBody(fallbackBody);
    }

    const text = data?.choices?.[0]?.message?.content;
    if (typeof text !== 'string' || !text) {
        throw createAiError({
            code: 'unknown',
            message: 'LM Studio returned an empty completion. Is a model loaded?',
            retryable: true,
            provider: 'lmstudio'
        });
    }

    return {
        text,
        model: data?.model || model,
        finishReason: data?.choices?.[0]?.finish_reason,
        usage: {
            promptTokens: data?.usage?.prompt_tokens,
            completionTokens: data?.usage?.completion_tokens
        }
    };
}

/**
 * List LM Studio models; retry once on transient fetch failures.
 * @param {import('./types.js').AiCredentials} creds
 * @param {{ fetchImpl?: typeof fetch, signal?: AbortSignal }} [opts]
 * @returns {Promise<string[]>}
 */
async function listLmStudioModelsWithRetry(creds, opts = {}) {
    try {
        return await listLmStudioModels(creds, opts);
    } catch (first) {
        if (opts.signal?.aborted) throw first;
        await delay(LMSTUDIO_TAGS_RETRY_MS);
        if (opts.signal?.aborted) throw first;
        return listLmStudioModels(creds, opts);
    }
}

/**
 * Probes LM Studio: list models (retry once) → confirm model → tiny test chat.
 * Failures set `stage`: tags | model | chat so the wizard picks the right tip.
 * @param {import('./types.js').AiCredentials} [creds]
 * @param {{ fetchImpl?: typeof fetch, signal?: AbortSignal }} [opts]
 * @returns {Promise<import('./types.js').AiProbeResult>}
 */
export async function probeLmStudio(creds = {}, opts = {}) {
    let models;
    try {
        models = await listLmStudioModelsWithRetry(creds, opts);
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
            detail: 'LM Studio is reachable but no models are loaded yet.',
            error: createAiError({
                code: 'model',
                message: 'No loaded models found. Load a model in LM Studio first.',
                retryable: false,
                provider: 'lmstudio'
            })
        };
    }

    const wanted = String(creds.model || '').trim();
    const resolved = wanted ? models.find((m) => m === wanted) || '' : models[0];
    if (wanted && !resolved) {
        return {
            ok: false,
            stage: 'model',
            models,
            detail: 'Selected model is not loaded in LM Studio.',
            error: createAiError({
                code: 'model',
                message: `Model "${wanted}" is not available in LM Studio. Load it, then try again.`,
                retryable: false,
                provider: 'lmstudio'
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
    const timer = setTimeout(() => controller.abort(), LMSTUDIO_PROBE_CHAT_TIMEOUT_MS);

    try {
        await sendLmStudioChat(creds, {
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
                ? 'LM Studio is running, but this browser blocked the test chat. Check Enable CORS in Server Settings, or try Chrome, Firefox, or Edge.'
                : 'LM Studio is running, but this model did not respond. Close heavy apps or pick a lighter model, then try again.';
        return {
            ok: false,
            stage: 'chat',
            models,
            detail: err?.message || 'Local model failed to respond',
            error: createAiError({
                code,
                message,
                retryable: true,
                provider: 'lmstudio',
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
