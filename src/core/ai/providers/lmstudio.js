// src/core/ai/providers/lmstudio.js
// Local LM Studio HTTP API (loopback OpenAI-compatible server, default port 1234).
// Always sends reasoning_effort: 'none' unless allowReasoning is requested.
// Supports SSE streaming when request.onChunk is provided.

import { fetchJson, fetchRaw } from './http.js';
import { createAiError, extractErrorBodyHint, normalizeHttpError } from './errors.js';
import { AI_LOCAL_CONNECT_ORIGINS } from '../cspPolicy.js';
import { joinUrl } from './types.js';

export const LMSTUDIO_DEFAULT_BASE = 'http://127.0.0.1:1234';
export const LMSTUDIO_DEFAULT_MODEL = '';
export const LMSTUDIO_DOCS_URL = 'https://lmstudio.ai/download';
export const JAN_DOCS_URL = 'https://jan.ai';

export const LOCAL_AI_SERVERS = Object.freeze([
    Object.freeze({ id: 'lmstudio', label: 'LM Studio', baseUrl: 'http://127.0.0.1:1234' }),
    Object.freeze({ id: 'jan', label: 'Jan', baseUrl: 'http://127.0.0.1:1337' }),
    Object.freeze({ id: 'ollama', label: 'Ollama', baseUrl: 'http://127.0.0.1:11434' })
]);

const ALLOWED_LOCAL_ORIGINS = new Set(AI_LOCAL_CONNECT_ORIGINS);

/**
 * True only when the URL matches one of AlgoLoc's allowlisted loopback origins.
 * @param {string} rawUrl
 * @returns {boolean}
 */
function normalizeServerBaseUrl(rawUrl) {
    return String(rawUrl || LMSTUDIO_DEFAULT_BASE).trim().replace(/\/+$/, '').replace(/\/v1$/i, '');
}

const LMSTUDIO_CHAT_TIMEOUT_MS = 120000;

function createRequestTimeoutSignal(outerSignal, timeoutMs = LMSTUDIO_CHAT_TIMEOUT_MS) {
    const controller = new AbortController();
    let timedOut = false;
    const onOuterAbort = () => controller.abort();
    if (outerSignal) {
        if (outerSignal.aborted) controller.abort();
        else outerSignal.addEventListener('abort', onOuterAbort, { once: true });
    }
    const timer = timeoutMs > 0
        ? setTimeout(() => {
            timedOut = true;
            controller.abort();
        }, timeoutMs)
        : null;
    return {
        signal: controller.signal,
        didTimeout: () => timedOut,
        cleanup: () => {
            if (timer) clearTimeout(timer);
            if (outerSignal) outerSignal.removeEventListener('abort', onOuterAbort);
        }
    };
}

export function isAllowedLocalAiBaseUrl(rawUrl) {
    try {
        const parsed = new URL(String(rawUrl || '').trim());
        return ALLOWED_LOCAL_ORIGINS.has(parsed.origin);
    } catch {
        return false;
    }
}

/**
 * Returns the friendly desktop app name for a loopback OpenAI-compatible server URL.
 * @param {string} baseUrl
 * @returns {'LM Studio'|'Jan'|'Ollama'}
 */
export function getLocalAiServerLabel(baseUrl) {
    try {
        const port = new URL(String(baseUrl || '').trim()).port;
        if (port === '1337') return 'Jan';
        if (port === '11434') return 'Ollama';
    } catch {
        /* fallback to default */
    }
    return 'LM Studio';
}

/**
 * Probes LM Studio (:1234), Jan (:1337), and Ollama (:11434) in parallel.
 * Each probe fails closed after `timeoutMs` so offline ports return quickly.
 * @param {{ fetchImpl?: typeof fetch, signal?: AbortSignal, timeoutMs?: number }} [opts]
 * @returns {Promise<Array<{ id: string, label: string, baseUrl: string, reachable: boolean, models: string[] }>>}
 */
export async function discoverLocalAiServers(opts = {}) {
    const timeoutMs = Math.max(200, Number(opts.timeoutMs) || 2500);
    return Promise.all(
        LOCAL_AI_SERVERS.map(async (server) => {
            const controller = new AbortController();
            const onOuterAbort = () => controller.abort();
            if (opts.signal) {
                if (opts.signal.aborted) controller.abort();
                else opts.signal.addEventListener('abort', onOuterAbort, { once: true });
            }
            const timer = setTimeout(() => controller.abort(), timeoutMs);
            try {
                const models = await listLmStudioModels(
                    { baseUrl: server.baseUrl },
                    { fetchImpl: opts.fetchImpl, signal: controller.signal }
                );
                return {
                    id: server.id,
                    label: server.label,
                    baseUrl: server.baseUrl,
                    reachable: true,
                    models,
                    authRequired: false,
                    originBlocked: false
                };
            } catch (err) {
                const status = Number(err?.httpStatus || 0);
                return {
                    id: server.id,
                    label: server.label,
                    baseUrl: server.baseUrl,
                    reachable: false,
                    models: [],
                    authRequired: status === 401,
                    originBlocked: status === 403
                };
            } finally {
                clearTimeout(timer);
                if (opts.signal) opts.signal.removeEventListener('abort', onOuterAbort);
            }
        })
    );
}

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
    const baseUrl = normalizeServerBaseUrl(creds.baseUrl);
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
 * Parses an OpenAI-compatible SSE response body into `onChunk` callbacks.
 * @param {Response} response
 * @param {(delta: string, accumulated: string) => void} onChunk
 * @param {string} fallbackModel
 * @returns {Promise<import('./types.js').AiChatResponse>}
 */
async function readLmStudioSseStream(response, onChunk, fallbackModel) {
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let accumulated = '';
    let model = fallbackModel;
    let finishReason;

    try {
        while (true) {
            const { value, done } = await reader.read();
            if (done) break;
            buffer += decoder.decode(value, { stream: true });

            const lines = buffer.split(/\r?\n/);
            buffer = lines.pop() || '';

            for (const rawLine of lines) {
                const line = rawLine.trim();
                if (!line.startsWith('data:')) continue;
                const payload = line.slice(5).trim();
                if (!payload || payload === '[DONE]') continue;
                try {
                    const parsed = JSON.parse(payload);
                    if (parsed?.model) model = parsed.model;
                    const choice = parsed?.choices?.[0];
                    if (choice?.finish_reason) finishReason = choice.finish_reason;
                    const delta = choice?.delta?.content;
                    if (typeof delta === 'string' && delta.length > 0) {
                        accumulated += delta;
                        try {
                            onChunk(delta, accumulated);
                        } catch {
                            /* UI callback errors must not break stream */
                        }
                    }
                } catch {
                    /* ignore malformed partial SSE JSON lines */
                }
            }
        }
    } finally {
        try {
            reader.releaseLock?.();
        } catch {
            /* ignore */
        }
    }

    if (!accumulated) {
        throw createAiError({
            code: 'unknown',
            message: 'LM Studio returned an empty completion. Is a model loaded?',
            retryable: true,
            provider: 'lmstudio'
        });
    }

    return {
        text: accumulated,
        model,
        finishReason
    };
}

/**
 * Formats message content for LM Studio's OpenAI-compatible chat endpoint.
 * Preserves strings as-is and maps image parts to `{ type: 'image_url', image_url: { url } }`.
 * @param {string|import('./types.js').AiContentPart[]} content
 * @returns {string|Array<Record<string, unknown>>}
 */
export function formatLmStudioMessageContent(content) {
    if (!Array.isArray(content)) return content;
    return content
        .filter(Boolean)
        .map((part) => {
            if (part.type === 'image' && part.dataUrl) {
                return {
                    type: 'image_url',
                    image_url: { url: part.dataUrl }
                };
            }
            if (part.type === 'text') {
                return {
                    type: 'text',
                    text: String(part.text || '')
                };
            }
            return null;
        })
        .filter(Boolean);
}

function messagesContainImages(messages) {
    return (messages || []).some(
        (m) => Array.isArray(m?.content) && m.content.some((part) => part?.type === 'image')
    );
}

function looksLikeVisionUnsupported(httpStatus, bodyHint) {
    if (httpStatus !== 400 && httpStatus !== 422) return false;
    return /vision|image|multimodal|mmproj|projector|does not support|unsupported.*content|invalid.*content.*type/i.test(
        String(bodyHint || '')
    );
}

function createVisionUnsupportedError(httpStatus, serverLabel = 'local AI') {
    return createAiError({
        code: 'vision_unsupported',
        message: `The loaded ${serverLabel} model does not support images. Load a vision-capable model or switch to Built-in AI.`,
        retryable: false,
        provider: 'lmstudio',
        httpStatus
    });
}

/**
 * @param {import('./types.js').AiCredentials} creds
 * @param {import('./types.js').AiChatRequest} request
 * @returns {Promise<import('./types.js').AiChatResponse>}
 */
export async function sendLmStudioChat(creds = {}, request) {
    const baseUrl = normalizeServerBaseUrl(creds.baseUrl);
    const serverLabel = getLocalAiServerLabel(baseUrl);
    const model = String(request.model || creds.model || '').trim();
    const wantsStream = typeof request.onChunk === 'function';
    const hasImages = messagesContainImages(request.messages);

    /** @type {Record<string, unknown>} */
    const body = {
        messages: (request.messages || []).map((m) => ({
            role: m.role,
            content: formatLmStudioMessageContent(m.content)
        })),
        stream: wantsStream,
        temperature: request.temperature ?? 0.2,
        top_p: 0.95,
        ...(request.allowReasoning ? {} : { reasoning_effort: 'none' })
    };
    if (model) body.model = model;
    if (Number.isFinite(Number(request.maxTokens)) && Number(request.maxTokens) > 0) {
        body.max_tokens = Math.round(Number(request.maxTokens));
    }

    const timeout = createRequestTimeoutSignal(request.signal, request.timeoutMs);
    const effectiveSignal = timeout.signal;
    const isReasoningStatus = (status) => status === 400 || status === 422;

    try {
    if (wantsStream) {
        const sendStream = (payload) => fetchRaw({
            url: joinUrl(baseUrl, 'v1/chat/completions'),
            method: 'POST',
            provider: 'lmstudio',
            fetchImpl: request.fetchImpl,
            signal: effectiveSignal,
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
        });

        let response = await sendStream(body);
        if (isReasoningStatus(response.status) && !request.allowReasoning) {
            const firstRaw = await response.text().catch(() => '');
            const firstHint = extractErrorBodyHint(firstRaw);
            if (hasImages && looksLikeVisionUnsupported(response.status, `${firstHint} ${firstRaw}`)) {
                throw createVisionUnsupportedError(response.status, serverLabel);
            }
            const { reasoning_effort: _ignored, ...fallbackBody } = body;
            response = await sendStream(fallbackBody);
        }

        if (!response.ok) {
            const rawText = await response.text().catch(() => '');
            const bodyHint = extractErrorBodyHint(rawText);
            if (hasImages && looksLikeVisionUnsupported(response.status, `${bodyHint} ${rawText}`)) {
                throw createVisionUnsupportedError(response.status, serverLabel);
            }
            throw normalizeHttpError(response.status, {
                provider: 'lmstudio',
                retryAfterHeader: response.headers?.get?.('retry-after'),
                bodyHint
            });
        }

        const contentType = String(response.headers?.get?.('content-type') || '').toLowerCase();
        if (contentType.includes('text/event-stream') && response.body?.getReader) {
            return await readLmStudioSseStream(response, request.onChunk, model);
        }

        // Fallback if server/mock answered with regular JSON despite stream: true
        const rawText = await response.text().catch(() => '');
        let data;
        try {
            data = JSON.parse(rawText || '{}');
        } catch {
            throw createAiError({
                code: 'unknown',
                message: `${serverLabel} returned invalid JSON.`,
                retryable: true,
                provider: 'lmstudio'
            });
        }
        const text = data?.choices?.[0]?.message?.content;
        if (typeof text !== 'string' || !text) {
            throw createAiError({
                code: 'unknown',
                message: `${serverLabel} returned an empty completion. Is a model loaded?`,
                retryable: true,
                provider: 'lmstudio'
            });
        }
        request.onChunk(text, text);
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

    if (hasImages) {
        const sendImageRequest = (payload) => fetchRaw({
            url: joinUrl(baseUrl, 'v1/chat/completions'),
            method: 'POST',
            provider: 'lmstudio',
            fetchImpl: request.fetchImpl,
            signal: effectiveSignal,
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
        });

        let response = await sendImageRequest(body);
        let rawText = '';
        if (!response.ok) {
            rawText = await response.text().catch(() => '');
            const firstHint = extractErrorBodyHint(rawText);
            if (looksLikeVisionUnsupported(response.status, `${firstHint} ${rawText}`)) {
                throw createVisionUnsupportedError(response.status, serverLabel);
            }
            if (isReasoningStatus(response.status) && !request.allowReasoning) {
                const { reasoning_effort: _ignored, ...fallbackBody } = body;
                response = await sendImageRequest(fallbackBody);
                rawText = await response.text().catch(() => '');
            }
        } else {
            rawText = await response.text().catch(() => '');
        }

        if (!response.ok) {
            const bodyHint = extractErrorBodyHint(rawText);
            if (looksLikeVisionUnsupported(response.status, `${bodyHint} ${rawText}`)) {
                throw createVisionUnsupportedError(response.status, serverLabel);
            }
            throw normalizeHttpError(response.status, {
                provider: 'lmstudio',
                retryAfterHeader: response.headers?.get?.('retry-after'),
                bodyHint
            });
        }

        let imgData;
        try {
            imgData = JSON.parse(rawText || '{}');
        } catch {
            throw createAiError({
                code: 'unknown',
                message: `${serverLabel} returned invalid JSON.`,
                retryable: true,
                provider: 'lmstudio'
            });
        }
        const imgText = imgData?.choices?.[0]?.message?.content;
        if (typeof imgText !== 'string' || !imgText) {
            throw createAiError({
                code: 'unknown',
                message: `${serverLabel} returned an empty completion. Is a model loaded?`,
                retryable: true,
                provider: 'lmstudio'
            });
        }
        return {
            text: imgText,
            model: imgData?.model || model,
            finishReason: imgData?.choices?.[0]?.finish_reason,
            usage: {
                promptTokens: imgData?.usage?.prompt_tokens,
                completionTokens: imgData?.usage?.completion_tokens
            }
        };
    }

    const sendWithBody = (payload) => fetchJson({
        url: joinUrl(baseUrl, 'v1/chat/completions'),
        method: 'POST',
        provider: 'lmstudio',
        fetchImpl: request.fetchImpl,
        signal: effectiveSignal,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
    });

    let data;
    try {
        data = await sendWithBody(body);
    } catch (error) {
        if (!isReasoningStatus(error?.httpStatus) || request.allowReasoning) throw error;
        const { reasoning_effort: _ignored, ...fallbackBody } = body;
        data = await sendWithBody(fallbackBody);
    }

    const text = data?.choices?.[0]?.message?.content;
    if (typeof text !== 'string' || !text) {
        throw createAiError({
            code: 'unknown',
            message: `${serverLabel} returned an empty completion. Is a model loaded?`,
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
    } finally {
        timeout.cleanup();
    }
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
        const label = getLocalAiServerLabel(creds.baseUrl);
        return {
            ok: false,
            stage: 'model',
            models: [],
            detail: `${label} is reachable but no models are loaded yet.`,
            error: createAiError({
                code: 'model',
                message: `No loaded models found. Load a model in ${label} first.`,
                retryable: false,
                provider: 'lmstudio'
            })
        };
    }

    const wanted = String(creds.model || '').trim();
    const resolved = wanted ? models.find((m) => m === wanted) || '' : models[0];
    if (wanted && !resolved) {
        const label = getLocalAiServerLabel(creds.baseUrl);
        return {
            ok: false,
            stage: 'model',
            models,
            detail: `Selected model is not loaded in ${label}.`,
            error: createAiError({
                code: 'model',
                message: `Model "${wanted}" is not available in ${label}. Load it, then try again.`,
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
