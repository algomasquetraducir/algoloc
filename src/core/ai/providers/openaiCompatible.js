// src/core/ai/providers/openaiCompatible.js
// OpenAI Chat Completions API (+ OpenAI-compatible proxies).

import { fetchJson, fetchRaw } from './http.js';
import { createAiError, extractErrorBodyHint, normalizeHttpError } from './errors.js';
import { joinUrl } from './types.js';

export const OPENAI_DEFAULT_BASE = 'https://api.openai.com/v1';
export const OPENAI_DEFAULT_MODEL = 'gpt-6-luna';

/** Recommended “Other AI provider” endpoint (CSP-allowed; one key, many models). */
export const OPENROUTER_COMPAT_BASE = 'https://openrouter.ai/api/v1';

/**
 * GPT-5+ / GPT-6 / o-series reject non-default temperature with HTTP 400.
 * Omit the field so the API uses its default.
 * @param {string} modelId
 * @returns {boolean}
 */
export function openAiModelOmitsTemperature(modelId) {
    const raw = String(modelId || '')
        .trim()
        .toLowerCase();
    if (!raw) return false;
    const id = raw.includes('/') ? raw.slice(raw.indexOf('/') + 1) : raw;
    if (/^o[1-9]($|[-.])/.test(id)) return true;
    if (/^gpt-[5-9]($|[-.])/.test(id)) return true;
    if (/^claude-(sonnet|opus|haiku|fable)-[5-9]($|[-.])/.test(id)) return true;
    if (/^gemini-(?:[4-9]|\d{2,})(?:[.-]|$)/.test(id)) return true;
    return false;
}

/**
 * Builds the Chat Completions JSON body (exported for unit tests).
 * @param {{ model: string, messages: Array<{ role: string, content: string }>, temperature?: number, omitTemperature?: boolean, reasoning?: Record<string, unknown>, omitReasoning?: boolean }} input
 * @returns {Record<string, unknown>}
 */
export function buildOpenAiChatCompletionsBody(input) {
    const model = String(input.model || OPENAI_DEFAULT_MODEL);
    /** @type {Record<string, unknown>} */
    const body = {
        model,
        messages: (input.messages || []).map((m) => ({
            role: m.role,
            content: m.content
        })),
        stream: false
    };
    if (!input.omitTemperature && !openAiModelOmitsTemperature(model)) {
        body.temperature = input.temperature ?? 0.2;
    }
    if (!input.omitReasoning && input.reasoning && typeof input.reasoning === 'object') {
        body.reasoning = input.reasoning;
    }
    return body;
}

/**
 * @param {import('./types.js').AiCredentials} creds
 * @param {import('./types.js').AiChatRequest} request
 * @returns {Promise<import('./types.js').AiChatResponse>}
 */
export async function sendOpenAiCompatibleChat(creds, request) {
    const providerId = request.providerId || 'openai';
    const apiKey = String(creds.apiKey || '').trim();
    if (!apiKey) {
        throw createAiError({
            code: 'auth',
            message: 'API key required for this provider.',
            retryable: false,
            provider: providerId
        });
    }

    const baseUrl = (creds.baseUrl || OPENAI_DEFAULT_BASE).replace(/\/+$/, '');
    const model = request.model || creds.model || OPENAI_DEFAULT_MODEL;
    const url = joinUrl(baseUrl, 'chat/completions');

    const data = await fetchJson({
        url,
        method: 'POST',
        provider: providerId,
        fetchImpl: request.fetchImpl,
        signal: request.signal,
        headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${apiKey}`,
            ...(request.extraHeaders || {})
        },
        body: JSON.stringify(
            buildOpenAiChatCompletionsBody({
                model,
                messages: request.messages || [],
                temperature: request.temperature,
                omitTemperature: Boolean(request.omitTemperature),
                reasoning: request.reasoning,
                omitReasoning: Boolean(request.omitReasoning)
            })
        )
    });

    const text = data?.choices?.[0]?.message?.content;
    if (typeof text !== 'string') {
        throw createAiError({
            code: 'unknown',
            message: 'Provider returned an empty completion.',
            retryable: true,
            provider: providerId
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
 * @param {import('./types.js').AiCredentials} creds
 * @param {{ fetchImpl?: typeof fetch, signal?: AbortSignal, providerId?: string }} [opts]
 * @returns {Promise<string[]>}
 */
export async function listOpenAiCompatibleModels(creds, opts = {}) {
    const apiKey = String(creds.apiKey || '').trim();
    if (!apiKey) return [];

    const baseUrl = (creds.baseUrl || OPENAI_DEFAULT_BASE).replace(/\/+$/, '');
    const provider = opts.providerId || 'openai';
    const response = await fetchRaw({
        url: joinUrl(baseUrl, 'models'),
        method: 'GET',
        provider,
        fetchImpl: opts.fetchImpl,
        signal: opts.signal,
        headers: { Authorization: `Bearer ${apiKey}` }
    });

    const rawText = await response.text().catch(() => '');
    if (!response.ok) {
        throw normalizeHttpError(response.status, {
            provider,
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
        .filter((id) => typeof id === 'string' && id.length > 0);
    return [...new Set(ids)].sort();
}

/**
 * @param {import('./types.js').AiCredentials} creds
 * @param {{ fetchImpl?: typeof fetch, signal?: AbortSignal, providerId?: string }} [opts]
 * @returns {Promise<import('./types.js').AiProbeResult>}
 */
export async function probeOpenAiCompatible(creds, opts = {}) {
    try {
        const models = await listOpenAiCompatibleModels(creds, opts);
        return { ok: true, models, detail: models.length ? `${models.length} models` : 'connected' };
    } catch (error) {
        return {
            ok: false,
            error: /** @type {import('./errors.js').AiError} */ (error),
            detail: error?.message || 'Connection failed'
        };
    }
}
