// src/core/ai/webgpuSupport.js
// Runtime guardrails for Built-in Browser AI (WebGPU + Chromium Storage Buckets + WASM features).

/** Minimum extra free quota recommended beyond the model download itself (200 MB). */
export const WEBGPU_QUOTA_HEADROOM_BYTES = 200 * 1024 * 1024;

/**
 * Minimal valid WASM module using Relaxed SIMD (i8x16.relaxed_swizzle).
 * Mirrors @litert-lm/core's feature check so we know litertlm_wasm_internal.wasm will load.
 */
const WASM_RELAXED_SIMD_PROBE = new Uint8Array([
    0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1,
    0, 10, 15, 1, 13, 0, 65, 1, 253, 15, 65, 2, 253, 15, 253, 128, 2, 11
]);

/**
 * @typedef {object} WebGpuCapability
 * @property {boolean} supported
 * @property {'ok'|'file_protocol'|'insecure_origin'|'unsupported_browser'|'unsupported_wasm'|'no_adapter'} reason
 * @property {boolean} fallbackAdapter
 * @property {string} [adapterVendor]
 * @property {string} [adapterArchitecture]
 */

/**
 * True when running on https:, or http://localhost / http://127.0.0.1.
 * Blocks file:// because browsers disallow fetching external WASM from local HTML files.
 * @param {Location|URL|{ protocol?: string, hostname?: string }} [loc]
 * @returns {'ok'|'file_protocol'|'insecure_origin'}
 */
export function checkWebGpuOrigin(loc = typeof window !== 'undefined' ? window.location : undefined) {
    if (!loc || !loc.protocol) return 'insecure_origin';
    const protocol = String(loc.protocol).toLowerCase();
    if (protocol === 'file:') return 'file_protocol';
    if (protocol === 'https:') return 'ok';
    const hostname = String(loc.hostname || '').toLowerCase();
    if (protocol === 'http:' && (hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]')) {
        return 'ok';
    }
    return 'insecure_origin';
}

/**
 * Checks whether the browser supports the exact WASM features required by litertlm_wasm_internal.wasm.
 * @param {typeof WebAssembly} [wasm]
 * @returns {boolean}
 */
export function supportsLitertInternalWasm(wasm = typeof WebAssembly !== 'undefined' ? WebAssembly : undefined) {
    if (!wasm) return false;
    const hasJspi = 'Suspending' in wasm;
    if (!hasJspi) return false;
    try {
        return typeof wasm.validate === 'function' ? wasm.validate(WASM_RELAXED_SIMD_PROBE) : true;
    } catch {
        return false;
    }
}

/**
 * Detects whether Built-in Browser AI (WebGPU) can run safely with disk-backed Storage Bucket caching.
 * Gates to Chromium 140+ (navigator.gpu && navigator.storageBuckets) on https:// or localhost.
 * @param {{
 *   location?: { protocol?: string, hostname?: string },
 *   navigator?: Navigator & { gpu?: GPU, storageBuckets?: unknown },
 *   WebAssembly?: typeof WebAssembly
 * }} [env]
 * @returns {Promise<WebGpuCapability>}
 */
export async function detectWebGpuCapability(env = {}) {
    const loc = env.location ?? (typeof window !== 'undefined' ? window.location : undefined);
    const nav = env.navigator ?? (typeof navigator !== 'undefined' ? navigator : undefined);
    const wasm = env.WebAssembly ?? (typeof WebAssembly !== 'undefined' ? WebAssembly : undefined);

    const originStatus = checkWebGpuOrigin(loc);
    if (originStatus !== 'ok') {
        return { supported: false, reason: originStatus, fallbackAdapter: false };
    }

    if (!nav || !nav.gpu?.requestAdapter || !nav.storageBuckets) {
        return { supported: false, reason: 'unsupported_browser', fallbackAdapter: false };
    }

    if (!supportsLitertInternalWasm(wasm)) {
        return { supported: false, reason: 'unsupported_wasm', fallbackAdapter: false };
    }

    let adapter;
    try {
        adapter = await nav.gpu.requestAdapter({ powerPreference: 'high-performance' });
    } catch {
        adapter = null;
    }

    if (!adapter) {
        return { supported: false, reason: 'no_adapter', fallbackAdapter: false };
    }

    const info = adapter.info || {};
    const fallbackAdapter = Boolean(adapter.isFallbackAdapter || info.isFallbackAdapter);

    return {
        supported: true,
        reason: 'ok',
        fallbackAdapter,
        adapterVendor: String(info.vendor || ''),
        adapterArchitecture: String(info.architecture || '')
    };
}

/**
 * Checks approximate available storage quota before downloading a model.
 * Never throws; returns `{ ok: true }` when Storage Estimate API is unavailable.
 * @param {number} requiredBytes
 * @param {{ navigator?: { storage?: { estimate?: () => Promise<{ quota?: number, usage?: number }> } } }} [env]
 * @returns {Promise<{ ok: boolean, quotaBytes: number|null, usageBytes: number|null, availableBytes: number|null }>}
 */
export async function checkStorageQuotaForModel(requiredBytes, env = {}) {
    const nav = env.navigator ?? (typeof navigator !== 'undefined' ? navigator : undefined);
    const estimateFn = nav?.storage?.estimate;
    if (typeof estimateFn !== 'function') {
        return { ok: true, quotaBytes: null, usageBytes: null, availableBytes: null };
    }

    try {
        const { quota, usage } = await estimateFn.call(nav.storage);
        if (!Number.isFinite(quota) || !Number.isFinite(usage)) {
            return { ok: true, quotaBytes: null, usageBytes: null, availableBytes: null };
        }
        const availableBytes = Math.max(0, quota - usage);
        const needed = Math.max(0, Number(requiredBytes) || 0) + WEBGPU_QUOTA_HEADROOM_BYTES;
        return {
            ok: availableBytes >= needed,
            quotaBytes: quota,
            usageBytes: usage,
            availableBytes
        };
    } catch {
        return { ok: true, quotaBytes: null, usageBytes: null, availableBytes: null };
    }
}
