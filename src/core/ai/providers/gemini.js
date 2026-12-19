// src/core/ai/providers/gemini.js
// Google Gemini generateContent API (Browser BYOK).

import { fetchJson, fetchRaw } from './http.js';
import { createAiError, extractErrorBodyHint, normalizeHttpError } from './errors.js';
import { joinUrl, splitSystemMessages } from './types.js';

export const GEMINI_DEFAULT_BASE = 'https://generativelanguage.googleapis.com/v1beta';
export const GEMINI_DEFAULT_MODEL = 'gemini-helium';

/**
 * Visible model text only. Thought parts stay out of drafts.
 * @param {Array<{ text?: string, thought?: boolean }>|null|undefined} parts
 * @returns {string}
 */
export function extractGeminiReplyText(parts) {
    if (!Array.isArray(parts)) return '';
    return parts
        .filter((p) => p && p.thought !== true && typeof p.text === 'string')
        .map((p) => p.text)
        .join('');
}

/**
 * Fast-draft thinking for generateContent. Do not send budget and level together
 * (Gemini 3 returns HTTP 400). thinkingBudget stays on Gemini 2 only. Upcoming
 * models reject it. 3.7 Flash and newer, and Gemini 4, reject MINIMAL.
 * @param {string} [modelId]
 * @returns {{ thinkingBudget: number }|{ thinkingLevel: string }}
 */
export function geminiFastThinkingConfig(modelId) {
    const id = String(modelId || '').trim().toLowerCase();
    if (/gemini-2(?:\.|$)/.test(id)) {
        return { thinkingBudget: 0 };
    }
    if (/^gemini-(?:[4-9]|\d{2,})(?:[.-]|$)/.test(id)) {
        return { thinkingLevel: 'LOW' };
    }
    if (/gemini-3\.(?:[7-9]|\d{2,})-flash/.test(id) && !/flash-lite/.test(id)) {
        return { thinkingLevel: 'LOW' };
    }
    return { thinkingLevel: 'MINIMAL' };
}

/**
 * Gemini 3.6 and newer ignore temperature, top_p, and top_k. Upcoming models
 * return HTTP 400 if those fields are set. Older ids still accept temperature.
 * @param {string} [modelId]
 * @returns {boolean}
 */
export function geminiModelOmitsTemperature(modelId) {
    const id = String(modelId || '').trim().toLowerCase();
    if (/^gemini-(?:helium|hydrogen|neon|carbon)(?:[.-]|$)/.test(id)) return true;
    const match = id.match(/^gemini-(\d+)(?:\.(\d+))?/);
    if (!match) return false;
    const major = Number(match[1]);
    const minor = match[2] == null ? 0 : Number(match[2]);
    return major > 3 || (major === 3 && minor >= 6);
}

/**
 * generateContent body. Fast thinking is model-specific: 2.5 uses thinkingBudget 0,
 * 3.6 uses thinkingLevel MINIMAL, 3.7 Flash and newer use LOW (MINIMAL 400s).
 * Temperature is omitted from 3.6 onward.
 * @param {{
 *   model?: string,
 *   messages?: Array<{ role: string, content: string }>,
 *   temperature?: number,
 *   allowReasoning?: boolean
 * }} input
 * @returns {Record<string, unknown>}
 */
export function buildGeminiGenerateContentBody(input) {
    const { system, chat } = splitSystemMessages(input.messages || []);
    const contents = chat.map((m) => ({
        role: m.role === 'assistant' ? 'model' : 'user',
        parts: [{ text: m.content }]
    }));
    const model = String(input.model || '');
    /** @type {Record<string, unknown>} */
    const generationConfig = input.allowReasoning
        ? {}
        : { thinkingConfig: geminiFastThinkingConfig(model) };
    if (!geminiModelOmitsTemperature(model)) {
        generationConfig.temperature = input.temperature ?? 0.2;
    }
    /** @type {Record<string, unknown>} */
    const body = { contents, generationConfig };
    if (system) {
        body.systemInstruction = { parts: [{ text: system }] };
    }
    return body;
}

/**
 * @param {Record<string, unknown>} body
 * @returns {Record<string, unknown>}
 */
function geminiBodyWithoutThinking(body) {
    const generationConfig = { ...(body.generationConfig || {}) };
    delete generationConfig.thinkingConfig;
    return { ...body, generationConfig };
}

/**
 * @param {import('./types.js').AiCredentials} creds
 * @param {import('./types.js').AiChatRequest} request
 * @returns {Promise<import('./types.js').AiChatResponse>}
 */
export async function sendGeminiChat(creds, request) {
    const apiKey = String(creds.apiKey || '').trim();
    if (!apiKey) {
        throw createAiError({
            code: 'auth',
            message: 'API key required for Google Gemini.',
            retryable: false,
            provider: 'gemini'
        });
    }

    const baseUrl = (creds.baseUrl || GEMINI_DEFAULT_BASE).replace(/\/+$/, '');
    const model = request.model || creds.model || GEMINI_DEFAULT_MODEL;
    const body = buildGeminiGenerateContentBody({
        model,
        messages: request.messages,
        temperature: request.temperature,
        allowReasoning: request.allowReasoning
    });

    const url = `${joinUrl(baseUrl, `models/${encodeURIComponent(model)}:generateContent`)}?key=${encodeURIComponent(apiKey)}`;
    const headers = { 'Content-Type': 'application/json' };

    let data;
    try {
        data = await fetchJson({
            url,
            method: 'POST',
            provider: 'gemini',
            fetchImpl: request.fetchImpl,
            signal: request.signal,
            headers,
            body: JSON.stringify(body)
        });
    } catch (error) {
        const err = /** @type {import('./errors.js').AiError} */ (error);
        const canDropThinking =
            err?.httpStatus === 400 &&
            Boolean(/** @type {{ thinkingConfig?: unknown }} */ (body.generationConfig)?.thinkingConfig);
        if (!canDropThinking) throw error;
        data = await fetchJson({
            url,
            method: 'POST',
            provider: 'gemini',
            fetchImpl: request.fetchImpl,
            signal: request.signal,
            headers,
            body: JSON.stringify(geminiBodyWithoutThinking(body))
        });
    }

    const text = extractGeminiReplyText(data?.candidates?.[0]?.content?.parts);

    if (!text) {
        const blockReason = data?.promptFeedback?.blockReason || data?.candidates?.[0]?.finishReason;
        if (blockReason && /safety|block|recitation/i.test(String(blockReason))) {
            throw createAiError({
                code: 'refused',
                message: 'The model refused this request (safety filter).',
                retryable: false,
                provider: 'gemini'
            });
        }
        throw createAiError({
            code: 'unknown',
            message: 'Gemini returned an empty completion.',
            retryable: true,
            provider: 'gemini'
        });
    }

    return {
        text,
        model,
        finishReason: data?.candidates?.[0]?.finishReason,
        usage: {
            promptTokens: data?.usageMetadata?.promptTokenCount,
            completionTokens: data?.usageMetadata?.candidatesTokenCount
        }
    };
}

/**
 * @param {import('./types.js').AiCredentials} creds
 * @param {{ fetchImpl?: typeof fetch, signal?: AbortSignal }} [opts]
 * @returns {Promise<string[]>}
 */
export async function listGeminiModels(creds, opts = {}) {
    const apiKey = String(creds.apiKey || '').trim();
    if (!apiKey) {
        return [GEMINI_DEFAULT_MODEL, 'gemini-4-neon', 'gemini-4-carbon'];
    }

    const baseUrl = (creds.baseUrl || GEMINI_DEFAULT_BASE).replace(/\/+$/, '');
    const response = await fetchRaw({
        url: `${joinUrl(baseUrl, 'models')}?key=${encodeURIComponent(apiKey)}`,
        method: 'GET',
        provider: 'gemini',
        fetchImpl: opts.fetchImpl,
        signal: opts.signal
    });

    const rawText = await response.text().catch(() => '');
    if (!response.ok) {
        throw normalizeHttpError(response.status, {
            provider: 'gemini',
            retryAfterHeader: response.headers?.get?.('retry-after'),
            bodyHint: extractErrorBodyHint(rawText)
        });
    }

    let data;
    try {
        data = JSON.parse(rawText || '{}');
    } catch {
        return [GEMINI_DEFAULT_MODEL];
    }

    const generateCapable = (data?.models || []).filter((row) => {
        const methods = rowMethods(row);
        return methods.length === 0 || methods.some((m) => /generateContent/i.test(String(m)));
    });

    const list = generateCapable
        .map((row) => String(row?.name || '').replace(/^models\//, ''))
        .filter(Boolean);

    return [...new Set(list.length ? list : [GEMINI_DEFAULT_MODEL])].sort();
}

/**
 * @param {*} row
 * @returns {string[]}
 */
function rowMethods(row) {
    return Array.isArray(row?.supportedGenerationMethods) ? row.supportedGenerationMethods : [];
}

/**
 * @param {import('./types.js').AiCredentials} creds
 * @param {{ fetchImpl?: typeof fetch, signal?: AbortSignal }} [opts]
 * @returns {Promise<import('./types.js').AiProbeResult>}
 */
export async function probeGemini(creds, opts = {}) {
    try {
        const models = await listGeminiModels(creds, opts);
        return { ok: true, models, detail: models.length ? `${models.length} models` : 'connected' };
    } catch (error) {
        return {
            ok: false,
            error: /** @type {import('./errors.js').AiError} */ (error),
            detail: error?.message || 'Connection failed'
        };
    }
}
