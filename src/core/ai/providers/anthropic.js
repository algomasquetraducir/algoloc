// src/core/ai/providers/anthropic.js
// Anthropic Messages API.

import { createAiError, extractErrorBodyHint, normalizeHttpError } from './errors.js';
import { joinUrl, splitSystemMessages } from './types.js';
import { fetchJson, fetchRaw } from './http.js';

export const ANTHROPIC_DEFAULT_BASE = 'https://api.anthropic.com';
export const ANTHROPIC_DEFAULT_MODEL = 'claude-sonnet-5-5';
export const ANTHROPIC_API_VERSION = '2023-06-01';

/** Fallback when the Models API is unavailable or the key is missing. */
const ANTHROPIC_CURATED_FALLBACK = Object.freeze([
    'claude-sonnet-5-5',
    'claude-haiku-5-5',
    'claude-opus-5-5'
]);

/**
 * Claude 5 / Opus 4.7+ reject sampling params (temperature, top_p, top_k)
 * with HTTP 400. Omit temperature so the API uses its default.
 * @param {string} modelId
 * @returns {boolean}
 */
export function anthropicModelOmitsTemperature(modelId) {
    const id = String(modelId || '')
        .trim()
        .toLowerCase();
    if (!id.startsWith('claude-')) return false;

    // Claude 5+ family + Mythos
    if (/^claude-(sonnet|opus|haiku|fable)-[5-9]($|[-.])/.test(id)) return true;
    if (/^claude-mythos/.test(id)) return true;

    // Opus 4.7+ (claude-opus-4-7, claude-opus-4-8, …)
    const opusMinor = id.match(/^claude-opus-4-(\d+)(?:$|[-.])/);
    if (opusMinor && Number(opusMinor[1]) >= 7) return true;

    return false;
}

/**
 * Builds the Messages API JSON body (exported for unit tests).
 * @param {{
 *   model: string,
 *   messages: Array<{ role: string, content: string }>,
 *   system?: string,
 *   temperature?: number,
 *   maxTokens?: number
 * }} input
 * @returns {Record<string, unknown>}
 */
export function buildAnthropicMessagesBody(input) {
    const model = String(input.model || ANTHROPIC_DEFAULT_MODEL);
    /** @type {Record<string, unknown>} */
    const body = {
        model,
        max_tokens: input.maxTokens ?? 4096,
        messages: (input.messages || []).map((m) => ({
            role: m.role === 'assistant' ? 'assistant' : 'user',
            content: m.content
        }))
    };
    if (input.system) body.system = input.system;
    if (!anthropicModelOmitsTemperature(model)) {
        body.temperature = input.temperature ?? 0.2;
    }
    return body;
}

/**
 * @param {import('./types.js').AiCredentials} [creds]
 * @returns {Record<string, string>}
 */
function anthropicBrowserHeaders(creds) {
    const apiKey = String(creds?.apiKey || '').trim();
    /** @type {Record<string, string>} */
    const headers = {
        'anthropic-version': ANTHROPIC_API_VERSION,
        'anthropic-dangerous-direct-browser-access': 'true'
    };
    if (apiKey) headers['x-api-key'] = apiKey;
    return headers;
}

/**
 * @param {import('./types.js').AiCredentials} creds
 * @param {import('./types.js').AiChatRequest} request
 * @returns {Promise<import('./types.js').AiChatResponse>}
 */
export async function sendAnthropicChat(creds, request) {
    const apiKey = String(creds.apiKey || '').trim();
    if (!apiKey) {
        throw createAiError({
            code: 'auth',
            message: 'API key required for Anthropic.',
            retryable: false,
            provider: 'anthropic'
        });
    }

    const baseUrl = (creds.baseUrl || ANTHROPIC_DEFAULT_BASE).replace(/\/+$/, '');
    const model = request.model || creds.model || ANTHROPIC_DEFAULT_MODEL;
    const { system, chat } = splitSystemMessages(request.messages || []);

    const data = await fetchJson({
        url: joinUrl(baseUrl, 'v1/messages'),
        method: 'POST',
        provider: 'anthropic',
        fetchImpl: request.fetchImpl,
        signal: request.signal,
        headers: {
            'Content-Type': 'application/json',
            ...anthropicBrowserHeaders({ apiKey })
        },
        body: JSON.stringify(
            buildAnthropicMessagesBody({
                model,
                system: system || undefined,
                messages: chat,
                temperature: request.temperature,
                maxTokens: 4096
            })
        )
    });

    const blocks = Array.isArray(data?.content) ? data.content : [];
    const text = blocks
        .filter((b) => b?.type === 'text' && typeof b.text === 'string')
        .map((b) => b.text)
        .join('');

    if (!text) {
        throw createAiError({
            code: 'unknown',
            message: 'Anthropic returned an empty completion.',
            retryable: true,
            provider: 'anthropic'
        });
    }

    return {
        text,
        model: data?.model || model,
        finishReason: data?.stop_reason,
        usage: {
            promptTokens: data?.usage?.input_tokens,
            completionTokens: data?.usage?.output_tokens
        }
    };
}

/**
 * Lists Claude models via GET /v1/models. Falls back to curated ids if the
 * request fails (CORS, older keys, network).
 * @param {import('./types.js').AiCredentials} [creds]
 * @param {{ fetchImpl?: typeof fetch, signal?: AbortSignal }} [opts]
 * @returns {Promise<string[]>}
 */
export async function listAnthropicModels(creds = {}, opts = {}) {
    const apiKey = String(creds.apiKey || '').trim();
    if (!apiKey) return [...ANTHROPIC_CURATED_FALLBACK];

    const baseUrl = (creds.baseUrl || ANTHROPIC_DEFAULT_BASE).replace(/\/+$/, '');

    try {
        const response = await fetchRaw({
            url: joinUrl(baseUrl, 'v1/models'),
            method: 'GET',
            provider: 'anthropic',
            fetchImpl: opts.fetchImpl,
            signal: opts.signal,
            headers: anthropicBrowserHeaders({ apiKey })
        });

        const rawText = await response.text().catch(() => '');
        if (!response.ok) {
            throw normalizeHttpError(response.status, {
                provider: 'anthropic',
                retryAfterHeader: response.headers?.get?.('retry-after'),
                bodyHint: extractErrorBodyHint(rawText)
            });
        }

        let data;
        try {
            data = JSON.parse(rawText || '{}');
        } catch {
            return [...ANTHROPIC_CURATED_FALLBACK];
        }

        const ids = (data?.data || [])
            .map((row) => row?.id)
            .filter((id) => typeof id === 'string' && id.length > 0);
        const unique = [...new Set(ids)];
        return unique.length ? unique.sort() : [...ANTHROPIC_CURATED_FALLBACK];
    } catch {
        return [...ANTHROPIC_CURATED_FALLBACK];
    }
}

/**
 * @param {import('./types.js').AiCredentials} creds
 * @param {{ fetchImpl?: typeof fetch, signal?: AbortSignal }} [opts]
 * @returns {Promise<import('./types.js').AiProbeResult>}
 */
export async function probeAnthropic(creds, opts = {}) {
    const apiKey = String(creds.apiKey || '').trim();
    if (!apiKey) {
        return {
            ok: false,
            error: createAiError({
                code: 'auth',
                message: 'API key required for Anthropic.',
                retryable: false,
                provider: 'anthropic'
            }),
            detail: 'Missing API key'
        };
    }

    try {
        await sendAnthropicChat(
            { ...creds, apiKey },
            {
                model: creds.model || ANTHROPIC_DEFAULT_MODEL,
                messages: [{ role: 'user', content: 'Reply with OK' }],
                temperature: 0,
                fetchImpl: opts.fetchImpl,
                signal: opts.signal
            }
        );
        const models = await listAnthropicModels({ ...creds, apiKey }, opts);
        return {
            ok: true,
            models,
            detail: models.length ? `${models.length} models` : 'connected'
        };
    } catch (error) {
        return {
            ok: false,
            error: /** @type {import('./errors.js').AiError} */ (error),
            detail: error?.message || 'Connection failed'
        };
    }
}
