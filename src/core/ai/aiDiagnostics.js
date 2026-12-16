// src/core/ai/aiDiagnostics.js
// Redacted diagnostics for support — never includes keys, prompts, or segment text.

/**
 * @typedef {object} AiDiagnosticsInput
 * @property {string} [provider]
 * @property {string} [model]
 * @property {'cloud'|'local'|string} [providerClass]
 * @property {string|number|null} [runId]
 * @property {string} [status]
 * @property {string|number|null} [errorCode]
 * @property {number} [done]
 * @property {number} [total]
 * @property {number} [elapsedMs]
 * @property {number} [avgMsPerSegment]
 * @property {string} [browser]
 * @property {string} [appVersion]
 */

/** Keys that must never appear in diagnostic payloads. */
const FORBIDDEN_KEY_PATTERN = /api[_-]?key|authorization|password|secret|token|prompt|source|target|msgstr|msgid|content|body|payload/i;

/**
 * Returns a support-safe diagnostics object (no credentials, prompts, or segment text).
 * @param {AiDiagnosticsInput} input
 * @returns {Record<string, string|number|null>}
 */
export function buildRedactedAiDiagnostics(input = {}) {
    const browser =
        input.browser ||
        (typeof navigator !== 'undefined' ? navigator.userAgent : 'unknown');

    /** @type {Record<string, string|number|null>} */
    const out = {
        provider: sanitizeLabel(input.provider),
        model: sanitizeLabel(input.model),
        providerClass: sanitizeLabel(input.providerClass),
        runId: input.runId == null ? null : String(input.runId),
        status: sanitizeLabel(input.status),
        errorCode: input.errorCode == null ? null : String(input.errorCode),
        done: Number.isFinite(input.done) ? Number(input.done) : 0,
        total: Number.isFinite(input.total) ? Number(input.total) : 0,
        elapsedMs: Number.isFinite(input.elapsedMs) ? Number(input.elapsedMs) : 0,
        avgMsPerSegment: Number.isFinite(input.avgMsPerSegment)
            ? Number(input.avgMsPerSegment)
            : 0,
        browser: String(browser).slice(0, 180),
        appVersion: sanitizeLabel(input.appVersion) || '0.0.0'
    };

    // Drop any accidental forbidden keys if callers spread raw objects later.
    for (const key of Object.keys(out)) {
        if (FORBIDDEN_KEY_PATTERN.test(key)) {
            delete out[key];
        }
    }

    return out;
}

/**
 * Serializes redacted diagnostics for clipboard / log export.
 * @param {AiDiagnosticsInput} input
 * @returns {string}
 */
export function formatRedactedAiDiagnostics(input) {
    return JSON.stringify(buildRedactedAiDiagnostics(input), null, 2);
}

/**
 * @param {unknown} value
 * @returns {string}
 */
function sanitizeLabel(value) {
    if (value == null) return '';
    const text = String(value).trim();
    if (!text) return '';
    // Strip anything that looks like a bearer/api key fragment.
    if (/^sk-|Bearer\s|AIza|xox/i.test(text)) return '[redacted]';
    return text.slice(0, 80);
}

/**
 * True when a string looks like it may contain a secret (for export scans).
 * @param {unknown} value
 * @returns {boolean}
 */
export function looksLikeSecret(value) {
    if (typeof value !== 'string') return false;
    return /sk-[A-Za-z0-9]{10,}|AIza[0-9A-Za-z\-_]{20,}|Bearer\s+[A-Za-z0-9\-._~+/]+=*/i.test(value);
}
