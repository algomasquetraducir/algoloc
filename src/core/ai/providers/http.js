// src/core/ai/providers/http.js
// Shared fetch helpers for AI providers (injectable for tests).

import {
    createAiError,
    extractErrorBodyHint,
    normalizeHttpError,
    normalizeNetworkError
} from './errors.js';

/**
 * @typedef {object} AiFetchOptions
 * @property {string} url
 * @property {string} [method]
 * @property {Record<string, string>} [headers]
 * @property {string} [body]
 * @property {AbortSignal} [signal]
 * @property {string} [provider]
 * @property {typeof fetch} [fetchImpl]
 */

/**
 * Performs a JSON HTTP request and returns parsed JSON or throws AiError.
 * @param {AiFetchOptions} options
 * @returns {Promise<*>}
 */
export async function fetchJson(options) {
    const fetchImpl = options.fetchImpl || globalThis.fetch;
    if (typeof fetchImpl !== 'function') {
        throw createAiError({
            code: 'network',
            message: 'Fetch is not available in this environment.',
            retryable: false,
            provider: options.provider
        });
    }

    let response;
    try {
        response = await fetchImpl(options.url, {
            method: options.method || 'POST',
            headers: options.headers || {},
            body: options.body,
            signal: options.signal
        });
    } catch (error) {
        if (options.signal?.aborted || (error && typeof error === 'object' && error.name === 'AbortError')) {
            throw createAiError({
                code: 'timeout',
                message: 'The AI request was cancelled or timed out.',
                retryable: true,
                provider: options.provider
            });
        }
        throw normalizeNetworkError(error, { provider: options.provider });
    }

    const rawText = await response.text().catch(() => '');
    if (!response.ok) {
        throw normalizeHttpError(response.status, {
            provider: options.provider,
            retryAfterHeader: response.headers?.get?.('retry-after'),
            bodyHint: extractErrorBodyHint(rawText)
        });
    }

    if (!rawText) return null;
    try {
        return JSON.parse(rawText);
    } catch {
        throw createAiError({
            code: 'unknown',
            httpStatus: response.status,
            message: 'Provider returned invalid JSON.',
            retryable: true,
            provider: options.provider
        });
    }
}

/**
 * @param {AiFetchOptions} options
 * @returns {Promise<Response>}
 */
export async function fetchRaw(options) {
    const fetchImpl = options.fetchImpl || globalThis.fetch;
    if (typeof fetchImpl !== 'function') {
        throw createAiError({
            code: 'network',
            message: 'Fetch is not available in this environment.',
            retryable: false,
            provider: options.provider
        });
    }

    try {
        return await fetchImpl(options.url, {
            method: options.method || 'GET',
            headers: options.headers || {},
            body: options.body,
            signal: options.signal
        });
    } catch (error) {
        if (options.signal?.aborted || (error && typeof error === 'object' && error.name === 'AbortError')) {
            throw createAiError({
                code: 'timeout',
                message: 'The AI request was cancelled or timed out.',
                retryable: true,
                provider: options.provider
            });
        }
        throw normalizeNetworkError(error, { provider: options.provider });
    }
}
