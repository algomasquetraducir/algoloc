// src/core/ai/providers/errors.js
// Normalized AI provider errors — safe for UI (no keys, prompts, or raw bodies).

/** @typedef {'auth'|'billing'|'rate_limit'|'network'|'timeout'|'cors'|'not_found'|'model'|'server'|'refused'|'unknown'} AiErrorCode */

/**
 * @typedef {object} AiError
 * @property {AiErrorCode} code
 * @property {number} [httpStatus]
 * @property {string} message
 * @property {boolean} retryable
 * @property {number} [retryAfterMs]
 * @property {string} [provider]
 */

/**
 * @param {Partial<AiError> & { code: AiErrorCode, message: string }} fields
 * @returns {AiError}
 */
export function createAiError(fields) {
    return {
        code: fields.code,
        message: String(fields.message || 'AI request failed').slice(0, 240),
        retryable: Boolean(fields.retryable),
        httpStatus: fields.httpStatus,
        retryAfterMs: fields.retryAfterMs,
        provider: fields.provider
    };
}

/**
 * Maps HTTP status + optional provider body hints to a normalized error.
 * Never stores the raw response body.
 * @param {number} status
 * @param {{ provider?: string, retryAfterHeader?: string|null, bodyHint?: string }} [opts]
 * @returns {AiError}
 */
export function normalizeHttpError(status, opts = {}) {
    const hint = String(opts.bodyHint || '').toLowerCase();
    const retryAfterMs = parseRetryAfterMs(opts.retryAfterHeader);

    if (
        status === 429 ||
        /rate.?limit|too many requests|resource_exhausted/i.test(hint)
    ) {
        return createAiError({
            code: 'rate_limit',
            httpStatus: status,
            message: 'Provider rate limit. Waiting and retrying.',
            retryable: true,
            retryAfterMs: retryAfterMs || 20000,
            provider: opts.provider
        });
    }

    if (
        status === 402 ||
        /insufficient.?quota|billing|payment.?required|credit|exceeded.?quota/i.test(hint)
    ) {
        return createAiError({
            code: 'billing',
            httpStatus: status,
            message: 'Provider quota or billing blocked this request. Check your provider account.',
            retryable: false,
            provider: opts.provider
        });
    }

    if (status === 401 || status === 403 || /invalid.?api.?key|unauthorized|permission_denied|authentication/i.test(hint)) {
        return createAiError({
            code: 'auth',
            httpStatus: status,
            message: 'Authentication failed. Check your API key and try again.',
            retryable: false,
            provider: opts.provider
        });
    }

    if (status === 404 || /model.?not.?found|not_found/i.test(hint)) {
        return createAiError({
            code: 'model',
            httpStatus: status,
            message: 'Model not found. Pick another model or enter a custom model name.',
            retryable: false,
            provider: opts.provider
        });
    }

    if (
        status === 400 &&
        (/unsupported.?value|temperature|invalid_request|unsupported.?parameter/i.test(hint) ||
            /does not support/i.test(hint))
    ) {
        return createAiError({
            code: 'model',
            httpStatus: status,
            message:
                'This model rejected the request settings. Try another model, or reconnect after updating AlgoLoc.',
            retryable: false,
            provider: opts.provider
        });
    }

    if (status >= 500) {
        return createAiError({
            code: 'server',
            httpStatus: status,
            message: 'The provider returned a server error. Try again shortly.',
            retryable: true,
            retryAfterMs: retryAfterMs || 3000,
            provider: opts.provider
        });
    }

    return createAiError({
        code: 'unknown',
        httpStatus: status,
        message: `Provider request failed (HTTP ${status}).`,
        retryable: status >= 500,
        provider: opts.provider
    });
}

/**
 * Normalizes fetch/network failures (CORS, offline, abort).
 * @param {unknown} error
 * @param {{ provider?: string }} [opts]
 * @returns {AiError}
 */
export function normalizeNetworkError(error, opts = {}) {
    const name = error && typeof error === 'object' && 'name' in error ? String(error.name) : '';
    const message = error && typeof error === 'object' && 'message' in error
        ? String(/** @type {{ message?: string }} */ (error).message || '')
        : String(error || '');

    if (name === 'AbortError') {
        return createAiError({
            code: 'timeout',
            message: 'The AI request was cancelled or timed out.',
            retryable: true,
            provider: opts.provider
        });
    }

    if (/failed to fetch|networkerror|load failed|cors/i.test(message) || name === 'TypeError') {
        // Browser CORS failures often look like generic TypeError / Failed to fetch.
        return createAiError({
            code: 'cors',
            message:
                'Could not reach the AI provider from this browser. For local models, check LM Studio or Ollama is running and allows this site.',
            retryable: true,
            provider: opts.provider
        });
    }

    return createAiError({
        code: 'network',
        message: 'Network error talking to the AI provider.',
        retryable: true,
        provider: opts.provider
    });
}

/**
 * @param {string|null|undefined} header
 * @returns {number|undefined}
 */
function parseRetryAfterMs(header) {
    if (!header) return undefined;
    const asInt = Number(header);
    if (Number.isFinite(asInt) && asInt >= 0) return Math.round(asInt * 1000);
    const asDate = Date.parse(header);
    if (Number.isFinite(asDate)) {
        const delta = asDate - Date.now();
        return delta > 0 ? delta : undefined;
    }
    return undefined;
}

/**
 * Extracts a short hint from a JSON/text body without keeping secrets.
 * @param {string} text
 * @returns {string}
 */
export function extractErrorBodyHint(text) {
    if (!text) return '';
    const sliced = text.slice(0, 800);
    try {
        const json = JSON.parse(sliced);
        const msg =
            json?.error?.message ||
            json?.error?.code ||
            json?.message ||
            json?.error ||
            '';
        return String(msg).slice(0, 200);
    } catch {
        return sliced.slice(0, 200);
    }
}
