// src/core/ai/cspPolicy.js
// Production Content-Security-Policy for 100% local-first AI + self-hosted assets.
// Dev stays permissive (no CSP meta) so Vite HMR keeps working.

/** Loopback origins for local OpenAI-compatible AI desktop servers (LM Studio, Jan, Ollama). */
export const AI_LOCAL_CONNECT_ORIGINS = Object.freeze([
    'http://127.0.0.1:1234',
    'http://localhost:1234',
    'http://127.0.0.1:1337',
    'http://localhost:1337',
    'http://127.0.0.1:11434',
    'http://localhost:11434'
]);

/** Hugging Face hosts used only when the user opts into WebGPU AI or Voice local model downloads. */
export const LOCAL_MODEL_CONNECT_ORIGINS = Object.freeze([
    'https://huggingface.co',
    'https://*.hf.co'
]);

/** Backward-compatible alias for existing callers/tests referencing Voice model origins. */
export const VOICE_MODEL_CONNECT_ORIGINS = LOCAL_MODEL_CONNECT_ORIGINS;

/**
 * Builds the production CSP string.
 * @param {{ delivery?: 'meta' | 'http' }} [options]
 * @returns {string}
 */
export function buildProductionCsp(options = {}) {
    const delivery = options.delivery === 'http' ? 'http' : 'meta';

    const connectSrc = [
        "'self'",
        'blob:',
        ...AI_LOCAL_CONNECT_ORIGINS,
        ...LOCAL_MODEL_CONNECT_ORIGINS
    ];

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
