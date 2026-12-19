// src/core/ai/cspPolicy.js
// Production Content-Security-Policy for BYOK AI + self-hosted assets.
// Dev stays permissive (no CSP meta) so Vite HMR keeps working.

/** Default Ollama listen address. */
export const OLLAMA_DEFAULT_ORIGIN = 'http://127.0.0.1:11434';

/**
 * Known cloud provider API origins allowed in connect-src.
 * Custom Advanced endpoints are appended only when the user enters them
 * (see buildProductionCsp); hosts cannot invent new origins silently.
 * @type {readonly string[]}
 */
export const AI_PROVIDER_CONNECT_ORIGINS = Object.freeze([
    'https://generativelanguage.googleapis.com',
    'https://api.openai.com',
    'https://api.anthropic.com',
    'https://openrouter.ai',
    'https://api.groq.com'
]);

/** Loopback origins for local Ollama / LM Studio style servers. */
export const AI_LOCAL_CONNECT_ORIGINS = Object.freeze([
    'http://127.0.0.1:11434',
    'http://localhost:11434',
    'http://127.0.0.1:1234',
    'http://localhost:1234'
]);

/** Hugging Face hosts used only when the user opts into Voice to cache the local speech model. */
export const VOICE_MODEL_CONNECT_ORIGINS = Object.freeze([
    'https://huggingface.co',
    'https://*.hf.co'
]);

/**
 * Normalizes a user-entered custom endpoint to an origin for CSP connect-src.
 * Returns null when the URL is invalid or not http(s).
 * @param {string} endpoint
 * @returns {string|null}
 */
export function originFromCustomEndpoint(endpoint) {
    if (!endpoint || typeof endpoint !== 'string') return null;
    try {
        const url = new URL(endpoint.trim());
        if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
        return url.origin;
    } catch {
        return null;
    }
}

/**
 * Builds the production CSP string.
 * @param {{ customEndpoints?: string[], delivery?: 'meta' | 'http' }} [options]
 * @returns {string}
 */
export function buildProductionCsp(options = {}) {
    const delivery = options.delivery === 'http' ? 'http' : 'meta';
    const customOrigins = (options.customEndpoints || [])
        .map(originFromCustomEndpoint)
        .filter(Boolean);

    const connectSrc = [
        "'self'",
        'blob:',
        ...AI_PROVIDER_CONNECT_ORIGINS,
        ...AI_LOCAL_CONNECT_ORIGINS,
        ...VOICE_MODEL_CONNECT_ORIGINS,
        ...customOrigins
    ];

    // Deduplicate while preserving order
    const seen = new Set();
    const connectUnique = connectSrc.filter((origin) => {
        if (seen.has(origin)) return false;
        seen.add(origin);
        return true;
    });

    const directives = [
        "default-src 'self'",
        "base-uri 'self'",
        "object-src 'none'",
        ...(delivery === 'http' ? ["frame-ancestors 'none'"] : []),
        "script-src 'self' 'wasm-unsafe-eval'",
        // Critical boot styles in index.html are inline; app CSS is self-hosted.
        "style-src 'self' 'unsafe-inline'",
        // Self-hosted .woff2 fonts are inlined as data: URIs in dist/index.html for offline use.
        "font-src 'self' data:",
        "img-src 'self' data: blob:",
        "worker-src 'self' blob:",
        `connect-src ${connectUnique.join(' ')}`
    ];

    // CSP3 ignores frame-ancestors in <meta> tags and emits a browser console warning;
    // HTTP deployments enforce it via public/.htaccess instead.
    return directives.join('; ');
}
