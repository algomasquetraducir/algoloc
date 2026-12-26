// src/core/ai/providers/webgpu.js
// Built-in Browser AI via self-hosted @litert-lm/core@0.21.0 (WebGPU + Storage Buckets).
//
// Non-negotiable engineering safeguards from benchmark reports:
// 1. Always use explicit -gpu.litertlm Hugging Face URLs (never hf:// shorthand).
//    The -gpu.litertlm files bundle vision/audio encoders dormant on disk so future
//    visual LQA requires no second 3+ GB download; we only activate Backend.GPU for text here.
// 2. Always pass samplerConfig: { k: 40, p: 0.95, temperature } (avoids Token id -1 crash).
// 3. Always pass thinkingConfig: { enableThinking: false, thinkingTokenBudget: 0 }.
// 4. Always create a fresh Conversation per call and await conv.close() in finally (no clone(), no reuse after cancel()).
// 5. Throttle onModelLoadProgress by integer % / requestAnimationFrame (absorbs 100% callback spam).
// 6. Auto-unload Engine after 10 min idle and transparently warm-reload on next AI call.

import { createAiError } from './errors.js';
import { splitSystemMessages } from './types.js';
import { detectWebGpuCapability } from '../webgpuSupport.js';

// Mirrors AI_LOCAL_MODEL_UNLOADED_KEY in aiSettings.js to avoid an ESM cycle
// (aiSettings -> registry -> webgpu).
const LOCAL_MODEL_UNLOADED_KEY = 'algoloc_ai_local_model_unloaded';

function setAiLocalModelUnloaded(unloaded) {
    try {
        if (typeof sessionStorage === 'undefined') return;
        if (unloaded) sessionStorage.setItem(LOCAL_MODEL_UNLOADED_KEY, '1');
        else sessionStorage.removeItem(LOCAL_MODEL_UNLOADED_KEY);
    } catch {
        /* ignore private-mode storage restrictions */
    }
}

export const WEBGPU_DEFAULT_MODEL = 'gemma-4-e2b';
export const WEBGPU_IDLE_UNLOAD_MS = 10 * 60 * 1000;
export const WEBGPU_ENGINE_STATE_EVENT = 'algoloc:ai-engine-state-change';

/**
 * Explicit -gpu.litertlm URLs verified ungated with CORS on Hugging Face.
 * Ships multimodal encoders dormant on disk (only text runs on Backend.GPU for now)
 * so future visual LQA needs no second multi-GB download.
 */
export const WEBGPU_MODELS = Object.freeze([
    Object.freeze({
        id: 'gemma-4-e2b',
        displayName: 'Gemma 4 E2B',
        tier: 'fast',
        recommended: true,
        url: 'https://huggingface.co/litert-community/gemma-4-E2B-it-litert-lm/resolve/main/gemma-4-E2B-it-gpu.litertlm',
        sizeBytes: 2_386_877_044,
        ramGb: 3.1
    }),
    Object.freeze({
        id: 'gemma-4-e4b',
        displayName: 'Gemma 4 E4B',
        tier: 'quality',
        recommended: false,
        url: 'https://huggingface.co/litert-community/gemma-4-E4B-it-litert-lm/resolve/main/gemma-4-E4B-it-gpu.litertlm',
        sizeBytes: 3_357_796_980,
        ramGb: 4.2
    }),
    Object.freeze({
        id: 'gemma-4-12b',
        displayName: 'Gemma 4 12B',
        tier: 'highest',
        recommended: false,
        url: 'https://huggingface.co/litert-community/gemma-4-12B-it-litert-lm/resolve/main/gemma-4-12B-it-gpu.litertlm',
        sizeBytes: 6_410_108_448,
        ramGb: 10.0
    })
]);

const MODEL_BY_ID = new Map(WEBGPU_MODELS.map((m) => [m.id, m]));

/**
 * @typedef {'unloaded'|'downloading'|'warming'|'ready'} WebGpuEngineState
 */

/** @type {Promise<any>|null} */
let runtimePromise = null;
/** @type {any|null} */
let loadedRuntime = null;
/** @type {boolean} */
let wasmLoaded = false;

/** @type {any|null} */
let activeEngine = null;
/** @type {string} */
let loadedModelId = '';
/** @type {boolean} */
let loadedVisionEnabled = false;
/** @type {number} */
let loadedMaxVisionTokens = 0;
/** @type {WebGpuEngineState} */
let engineState = 'unloaded';
/** @type {number} */
let inFlightCount = 0;
/** @type {ReturnType<typeof setTimeout>|null} */
let idleUnloadTimer = null;
/** @type {number} */
let idleUnloadMs = WEBGPU_IDLE_UNLOAD_MS;

/** @type {Promise<void>} */
let inferenceQueue = Promise.resolve();

/** @type {(() => Promise<any>)|null} */
let runtimeLoaderOverride = null;

/**
 * @param {string} [modelId]
 * @returns {typeof WEBGPU_MODELS[number]}
 */
export function getWebGpuModelSpec(modelId) {
    const id = String(modelId || '').trim();
    return MODEL_BY_ID.get(id) || MODEL_BY_ID.get(WEBGPU_DEFAULT_MODEL);
}

/**
 * @returns {{ state: WebGpuEngineState, modelId: string, inFlight: number, visionEnabled: boolean }}
 */
export function getWebGpuEngineState() {
    return {
        state: engineState,
        modelId: loadedModelId,
        inFlight: inFlightCount,
        visionEnabled: Boolean(activeEngine && loadedVisionEnabled)
    };
}

/**
 * Returns true when the active WebGPU engine was initialized with multimodal vision enabled.
 * @returns {boolean}
 */
export function isWebGpuVisionLoaded() {
    return Boolean(activeEngine && loadedVisionEnabled);
}

/**
 * Unloads the active WebGPU engine if it currently holds vision resources and is idle.
 * Keeps cached `-gpu.litertlm` files intact on disk so text AI warm-reloads quickly.
 */
export async function releaseWebGpuVisionEngine() {
    if (activeEngine && loadedVisionEnabled && inFlightCount === 0) {
        await unloadWebGpuEngine();
    }
}

/**
 * Emits engine state changes so AI panel, Suggestion Box, Pre-translate banner,
 * and Voice pill can show calm status transitions (e.g. "Waking built-in AI…").
 * @param {WebGpuEngineState} nextState
 * @param {string} [modelId]
 */
function setEngineState(nextState, modelId = loadedModelId) {
    const changed = engineState !== nextState || loadedModelId !== modelId;
    engineState = nextState;
    if (changed && typeof document !== 'undefined' && typeof CustomEvent === 'function') {
        document.dispatchEvent(
            new CustomEvent(WEBGPU_ENGINE_STATE_EVENT, {
                detail: { state: engineState, modelId }
            })
        );
    }
}

/**
 * Clears and re-arms the 10-minute idle RAM unload timer.
 */
function scheduleIdleUnload() {
    if (idleUnloadTimer) {
        clearTimeout(idleUnloadTimer);
        idleUnloadTimer = null;
    }
    if (!activeEngine || idleUnloadMs <= 0) return;
    idleUnloadTimer = setTimeout(() => {
        idleUnloadTimer = null;
        if (inFlightCount > 0) {
            scheduleIdleUnload();
            return;
        }
        void unloadWebGpuEngine();
    }, idleUnloadMs);
}

/**
 * Extracts text delta from a LiteRT-LM Message chunk.
 * Supports string `content` as well as array content parts `[{ type: 'text', text }]`.
 * @param {any} chunk
 * @returns {string}
 */
export function extractChunkText(chunk) {
    if (!chunk) return '';
    const content = chunk.content;
    if (typeof content === 'string') return content;
    if (Array.isArray(content)) {
        return content
            .filter((part) => part && part.type === 'text' && typeof part.text === 'string')
            .map((part) => part.text)
            .join('');
    }
    if (typeof chunk.text === 'string') return chunk.text;
    return '';
}

/**
 * Throttles LiteRT-LM `onModelLoadProgress` callbacks by integer % and requestAnimationFrame
 * so rapid `100%` bursts near download completion do not thrash the DOM.
 * @param {(update: { pct: number|null, loadedBytes: number, totalBytes: number, phase: 'downloading'|'warming'|'initializing' }) => void} onUpdate
 * @param {{ requestAnimationFrame?: typeof requestAnimationFrame, cancelAnimationFrame?: typeof cancelAnimationFrame }} [env]
 */
export function createThrottledModelProgress(onUpdate, env = {}) {
    const raf = env.requestAnimationFrame ?? (typeof requestAnimationFrame === 'function' ? requestAnimationFrame : null);
    const caf = env.cancelAnimationFrame ?? (typeof cancelAnimationFrame === 'function' ? cancelAnimationFrame : null);

    let lastPct = -1;
    let lastPhase = '';
    /** @type {any|null} */
    let pending = null;
    /** @type {number|null} */
    let rafId = null;

    const flush = () => {
        rafId = null;
        if (!pending) return;
        const payload = pending;
        pending = null;
        if (payload.phase !== lastPhase || payload.pct !== lastPct) {
            lastPhase = payload.phase;
            lastPct = payload.pct;
            onUpdate(payload);
        }
    };

    /**
     * @param {{ source?: 'network'|'cache', loadedBytes?: number, totalBytes?: number }} info
     */
    const report = (info) => {
        if (!info || typeof info !== 'object') return;
        const loadedBytes = Math.max(0, Number(info.loadedBytes) || 0);
        const totalBytes = Math.max(0, Number(info.totalBytes) || 0);
        const rawPct = totalBytes > 0 ? Math.min(100, Math.max(0, Math.round((loadedBytes / totalBytes) * 100))) : null;
        const pct = rawPct !== null && lastPct >= 0 && rawPct < lastPct && info.source === lastPhase
            ? lastPct
            : rawPct;
        const phase = info.source === 'cache'
            ? 'warming'
            : (pct === 100 ? 'initializing' : 'downloading');

        if (phase === lastPhase && pct === lastPct) return;

        pending = { pct, loadedBytes, totalBytes, phase };

        // Flush phase transitions immediately; coalesce same-phase % bursts via rAF.
        if (phase !== lastPhase || !raf) {
            if (rafId !== null && caf) {
                caf(rafId);
                rafId = null;
            }
            flush();
            return;
        }
        if (rafId === null) {
            rafId = raf(flush);
        }
    };

    const dispose = () => {
        if (rafId !== null && caf) {
            caf(rafId);
            rafId = null;
        }
        pending = null;
    };

    return { report, flush, dispose };
}

/**
 * Lazy-imports the self-hosted ESM wrapper (`./litert/litert-lm.min.mjs`) without
 * triggering Rollup to inline it into dist/index.html.
 * @returns {Promise<any>}
 */
export async function loadWebGpuRuntime() {
    if (loadedRuntime) return loadedRuntime;
    if (runtimePromise) return runtimePromise;

    runtimePromise = (async () => {
        if (runtimeLoaderOverride) {
            const mod = await runtimeLoaderOverride();
            loadedRuntime = mod;
            return mod;
        }
        const runtimeUrl = new URL('./litert/litert-lm.min.mjs', window.location.href).href;
        // Runtime string URL + @vite-ignore keeps Vite single-file build tiny and offline-safe.
        const mod = await import(/* @vite-ignore */ runtimeUrl);
        loadedRuntime = mod;
        return mod;
    })();

    try {
        return await runtimePromise;
    } catch (err) {
        runtimePromise = null;
        loadedRuntime = null;
        throw err;
    }
}

/**
 * Ensures the single self-hosted WASM file (`litertlm_wasm_internal.js`) is initialized once.
 * Passing the exact `.js` file URL prevents LiteRT-LM from requesting unshipped compat/asyncify files.
 */
async function ensureWasmLoaded(runtime) {
    if (wasmLoaded) return runtime;
    if (runtimeLoaderOverride) {
        if (typeof runtime.loadLiteRtLm === 'function') {
            await runtime.loadLiteRtLm('mock://litert/litertlm_wasm_internal.js');
        }
        wasmLoaded = true;
        return runtime;
    }
    const wasmJsUrl = new URL('./litert/litertlm_wasm_internal.js', window.location.href).href;
    await runtime.loadLiteRtLm(wasmJsUrl);
    wasmLoaded = true;
    return runtime;
}

/**
 * Lists cached WebGPU models from Chromium's `litertlm-models` Storage Bucket without loading WASM.
 * @returns {Promise<Array<{ key: string, url?: string, size: number, storedAt?: Date }>>}
 */
export async function listCachedWebGpuModels() {
    try {
        const runtime = await loadWebGpuRuntime();
        const cache = runtime.getDefaultModelCache?.();
        if (!cache?.list) return [];
        const list = await cache.list();
        return Array.isArray(list) ? list : [];
    } catch {
        return [];
    }
}

/**
 * Returns true if the requested model variant URL is already cached in the Storage Bucket.
 * @param {string} modelId
 * @returns {Promise<boolean>}
 */
export async function isWebGpuModelCached(modelId) {
    const spec = getWebGpuModelSpec(modelId);
    const list = await listCachedWebGpuModels();
    return list.some((entry) => entry?.url === spec.url || String(entry?.key || '').includes(spec.url));
}

/**
 * Deletes one cached model (by URL/key) or clears all cached Gemma models.
 * Always unloads the active WebGPU Engine first so no Web Lock blocks deletion.
 * @param {string} [modelUrl]
 * @returns {Promise<{ deletedBytes: number, deletedCount: number }>}
 */
export async function deleteCachedWebGpuModels(modelUrl) {
    await unloadWebGpuEngine();
    const runtime = await loadWebGpuRuntime();
    const cache = runtime.getDefaultModelCache?.();
    if (!cache) return { deletedBytes: 0, deletedCount: 0 };

    const list = (await cache.list?.()) || [];
    if (modelUrl) {
        const target = list.find((entry) => entry?.url === modelUrl || entry?.key === modelUrl);
        if (target && typeof cache.delete === 'function') {
            await cache.delete(target.url || target.key);
            return { deletedBytes: Number(target.size) || 0, deletedCount: 1 };
        }
        return { deletedBytes: 0, deletedCount: 0 };
    }

    const totalBytes = list.reduce((sum, entry) => sum + (Number(entry?.size) || 0), 0);
    if (typeof cache.clear === 'function') {
        await cache.clear();
    }
    return { deletedBytes: totalBytes, deletedCount: list.length };
}

/**
 * Closes the active WebGPU Engine to release GPU/unified memory while keeping disk cache intact.
 * Safe and idempotent.
 */
export async function unloadWebGpuEngine() {
    if (idleUnloadTimer) {
        clearTimeout(idleUnloadTimer);
        idleUnloadTimer = null;
    }
    const engine = activeEngine;
    activeEngine = null;
    loadedModelId = '';
    loadedVisionEnabled = false;
    loadedMaxVisionTokens = 0;
    if (engine) {
        try {
            await engine.close?.();
        } catch {
            /* ignore close errors on already-lost devices */
        }
    }
    setAiLocalModelUnloaded(true);
    setEngineState('unloaded', '');
}

/**
 * Normalizes LiteRT-LM / browser errors into safe AiError objects.
 * @param {unknown} error
 * @returns {import('./errors.js').AiError}
 */
export function normalizeWebGpuError(error) {
    const name = error && typeof error === 'object' && 'name' in error ? String(error.name) : '';
    const message = error && typeof error === 'object' && 'message' in error
        ? String(/** @type {{ message?: string }} */ (error).message || '')
        : String(error || '');
    const code = error && typeof error === 'object' && 'code' in error ? error.code : undefined;

    if (name === 'QuotaExceededError' || /quota.?exceeded|insufficient storage/i.test(message)) {
        return createAiError({
            code: 'quota',
            message: 'Not enough browser storage space to download this model. Free some disk space or delete an unused model.',
            retryable: false,
            provider: 'webgpu'
        });
    }

    if (
        name === 'WebGpuDeviceLostError' ||
        /device.?lost|webgpudevicelost/i.test(name) ||
        /device.?lost|gpu device/i.test(message)
    ) {
        return createAiError({
            code: 'device_lost',
            message: 'The graphics device reset while running the built-in AI. Try again to reload the model.',
            retryable: true,
            provider: 'webgpu'
        });
    }

    if (name === 'AbortError' || code === 'CANCELLED' || /task cancelled|aborted/i.test(message)) {
        return createAiError({
            code: 'timeout',
            message: 'The AI request was cancelled.',
            retryable: true,
            provider: 'webgpu'
        });
    }

    if (/failed to fetch|networkerror|load failed|cors/i.test(message) || name === 'TypeError') {
        return createAiError({
            code: 'network',
            message: 'Could not download the model. Check your internet connection and try again.',
            retryable: true,
            provider: 'webgpu'
        });
    }

    return createAiError({
        code: 'unknown',
        message: message || 'Built-in AI failed to run.',
        retryable: true,
        provider: 'webgpu'
    });
}

/**
 * Ensures the requested Gemma 4 WebGPU Engine is initialized in memory.
 * Downloads on first use (reporting throttled progress), or transparently warm-reloads
 * from Chromium's Storage Bucket cache (~1.6–2.5 s) when previously unloaded.
 * @param {string} [modelId]
 * @param {{
 *   onProgress?: (update: { pct: number|null, loadedBytes: number, totalBytes: number, phase: 'downloading'|'warming'|'initializing' }) => void,
 *   signal?: AbortSignal,
 *   vision?: boolean,
 *   maxNumImages?: number,
 *   maxVisionTokensPerImage?: number
 * }} [options]
 */
export async function ensureWebGpuEngine(modelId = WEBGPU_DEFAULT_MODEL, options = {}) {
    const spec = getWebGpuModelSpec(modelId);
    const wantsVision = Boolean(options.vision);
    const desiredVisionTokens = wantsVision
        ? Math.max(1, Math.floor(Number(options.maxVisionTokensPerImage) || 280))
        : 0;
    const desiredMaxImages = wantsVision
        ? Math.max(2, Math.floor(Number(options.maxNumImages) || 2))
        : 0;
    const visionMatches = !wantsVision
        || (loadedVisionEnabled && loadedMaxVisionTokens === desiredVisionTokens);

    if (activeEngine && loadedModelId === spec.id && visionMatches) {
        setEngineState('ready', spec.id);
        scheduleIdleUnload();
        return activeEngine;
    }

    if (activeEngine && (loadedModelId !== spec.id || !visionMatches)) {
        await unloadWebGpuEngine();
    }

    if (options.signal?.aborted) {
        throw new DOMException('Aborted', 'AbortError');
    }

    const runtime = await loadWebGpuRuntime();
    await ensureWasmLoaded(runtime);

    // Check cache first so UI distinguishes "Waking built-in AI…" vs "Downloading…".
    let alreadyCached = false;
    try {
        const cache = runtime.getDefaultModelCache?.();
        const list = (await cache?.list?.()) || [];
        alreadyCached = list.some((entry) => entry?.url === spec.url || String(entry?.key || '').includes(spec.url));
    } catch {
        alreadyCached = false;
    }

    setEngineState(alreadyCached ? 'warming' : 'downloading', spec.id);

    const progressTracker = typeof options.onProgress === 'function'
        ? createThrottledModelProgress(options.onProgress)
        : null;

    try {
        /** @type {Record<string, unknown>} */
        const createConfig = {
            model: spec.url,
            backend: runtime.Backend.GPU,
            signal: options.signal,
            onModelLoadProgress: (info) => {
                if (info?.source === 'cache' && engineState !== 'warming') {
                    setEngineState('warming', spec.id);
                }
                progressTracker?.report(info);
            }
        };
        if (wantsVision) {
            createConfig.visionBackend = runtime.Backend.GPU;
            createConfig.maxNumImages = desiredMaxImages;
            createConfig.maxVisionTokensPerImage = desiredVisionTokens;
        }
        const engine = await runtime.Engine.create(createConfig);
        progressTracker?.flush();
        activeEngine = engine;
        loadedModelId = spec.id;
        loadedVisionEnabled = wantsVision;
        loadedMaxVisionTokens = desiredVisionTokens;
        setAiLocalModelUnloaded(false);
        setEngineState('ready', spec.id);
        scheduleIdleUnload();
        return engine;
    } catch (err) {
        setEngineState('unloaded', '');
        const normalized = normalizeWebGpuError(err);
        if (normalized.code === 'device_lost') {
            try {
                await runtime.setupDefaultWebGpuDevice?.();
            } catch {
                /* next call will retry */
            }
        }
        throw err?.name === 'AbortError' || options.signal?.aborted ? err : normalized;
    } finally {
        progressTracker?.dispose();
    }
}

/**
 * Serializes engine access so concurrent calls (e.g. Suggestion Box + Voice) never collide.
 * @template T
 * @param {() => Promise<T>} fn
 * @returns {Promise<T>}
 */
function runExclusive(fn) {
    const next = inferenceQueue.then(fn, fn);
    inferenceQueue = next.then(() => undefined, () => undefined);
    return next;
}

/**
 * Builds the LiteRT-LM message payload, preserving multimodal image parts as `{ type: 'image', data: Uint8Array }`.
 * @param {import('./types.js').AiChatMessage[]} chat
 * @returns {{ hasImages: boolean, imageCount: number, payload: string | { role: 'user', content: Array<any> } }}
 */
function buildLiteRtUserPayload(chat) {
    /** @type {Array<{ type: 'text', text: string } | { type: 'image', data: Uint8Array|ArrayBuffer|Blob|string }>} */
    const parts = [];
    let imageCount = 0;

    for (const msg of chat || []) {
        if (!msg) continue;
        const prefix = msg.role === 'user' ? '' : `${msg.role.toUpperCase()}: `;
        if (typeof msg.content === 'string') {
            const text = `${prefix}${msg.content}`.trim();
            if (text) parts.push({ type: 'text', text });
            continue;
        }
        if (Array.isArray(msg.content)) {
            if (prefix) parts.push({ type: 'text', text: prefix.trim() });
            for (const part of msg.content) {
                if (!part) continue;
                if (part.type === 'text' && typeof part.text === 'string') {
                    parts.push({ type: 'text', text: part.text });
                } else if (part.type === 'image') {
                    const data = part.data ?? part.dataUrl;
                    if (data !== undefined) {
                        parts.push({ type: 'image', data });
                        imageCount += 1;
                    }
                }
            }
        }
    }

    if (imageCount > 0) {
        return {
            hasImages: true,
            imageCount,
            payload: { role: 'user', content: parts }
        };
    }

    const userContent = (chat || [])
        .map((m) => {
            const text = typeof m.content === 'string'
                ? m.content
                : Array.isArray(m.content)
                    ? m.content.filter((p) => p?.type === 'text').map((p) => p.text).join('')
                    : '';
            return m.role === 'user' ? text : `${m.role.toUpperCase()}: ${text}`;
        })
        .join('\n\n')
        .trim();

    return { hasImages: false, imageCount: 0, payload: userContent };
}

/**
 * Sends a chat request to the in-browser Gemma 4 WebGPU engine.
 * Transparently warm-reloads from disk cache if idle-unloaded, and swaps to
 * multimodal vision mode on demand using the same cached `-gpu.litertlm` file.
 * @param {import('./types.js').AiCredentials} [creds]
 * @param {import('./types.js').AiChatRequest} request
 * @returns {Promise<import('./types.js').AiChatResponse>}
 */
export async function sendWebGpuChat(creds = {}, request) {
    const spec = getWebGpuModelSpec(request.model || creds.model || WEBGPU_DEFAULT_MODEL);
    const { system, chat } = splitSystemMessages(request.messages || []);
    const { hasImages, imageCount, payload } = buildLiteRtUserPayload(chat);

    if (request.signal?.aborted) {
        throw new DOMException('Aborted', 'AbortError');
    }

    return runExclusive(async () => {
        inFlightCount += 1;
        if (idleUnloadTimer) {
            clearTimeout(idleUnloadTimer);
            idleUnloadTimer = null;
        }

        /** @type {any|null} */
        let conv = null;
        /** @type {ReadableStreamDefaultReader<any>|null} */
        let reader = null;
        let onAbort = null;

        try {
            const engine = await ensureWebGpuEngine(spec.id, {
                signal: request.signal,
                ...(hasImages
                    ? {
                        vision: true,
                        maxNumImages: Math.max(2, Number(request.maxNumImages) || imageCount),
                        maxVisionTokensPerImage: Number(request.maxVisionTokensPerImage) || 280
                    }
                    : {})
            });

            if (request.signal?.aborted) {
                throw new DOMException('Aborted', 'AbortError');
            }

            // Mandatory @litert-lm/core@0.21.0 safeguards:
            // - Fresh Conversation per call (never clone(), never reuse after cancel()).
            // - Explicit k & p alongside temperature (prevents Token id -1 crash).
            const temperature = Number.isFinite(request.temperature) ? Number(request.temperature) : 0.2;
            conv = await engine.createConversation({
                ...(system ? { systemMessage: system } : {}),
                samplerConfig: { k: 40, p: 0.95, temperature }
            });

            const stream = conv.sendMessageStream(payload, {
                thinkingConfig: { enableThinking: false, thinkingTokenBudget: 0 }
            });

            reader = stream.getReader();
            let accumulated = '';

            if (request.signal) {
                onAbort = () => {
                    try {
                        conv?.cancel?.();
                    } catch {
                        /* ignore */
                    }
                    try {
                        void reader?.cancel?.().catch(() => {});
                    } catch {
                        /* ignore */
                    }
                };
                if (request.signal.aborted) {
                    onAbort();
                } else {
                    request.signal.addEventListener('abort', onAbort, { once: true });
                }
            }

            while (true) {
                if (request.signal?.aborted) {
                    throw new DOMException('Aborted', 'AbortError');
                }
                const { value, done } = await reader.read();
                if (done) break;
                const delta = extractChunkText(value);
                if (!delta) continue;
                accumulated += delta;
                try {
                    request.onChunk?.(delta, accumulated);
                } catch {
                    /* UI callback errors must not break generation */
                }
            }

            if (request.signal?.aborted) {
                throw new DOMException('Aborted', 'AbortError');
            }

            return {
                text: accumulated,
                model: spec.id
            };
        } catch (err) {
            if (request.signal?.aborted || err?.name === 'AbortError') {
                throw new DOMException('Aborted', 'AbortError');
            }
            const normalized = err && typeof err === 'object' && 'code' in err && 'retryable' in err && 'provider' in err
                ? err
                : normalizeWebGpuError(err);

            if (normalized.code === 'device_lost') {
                const lostEngine = activeEngine;
                activeEngine = null;
                loadedModelId = '';
                loadedVisionEnabled = false;
                loadedMaxVisionTokens = 0;
                setAiLocalModelUnloaded(true);
                setEngineState('unloaded', '');
                try {
                    await lostEngine?.close?.();
                } catch {
                    /* ignore */
                }
                try {
                    const runtime = await loadWebGpuRuntime();
                    await runtime.setupDefaultWebGpuDevice?.();
                } catch {
                    /* next call will retry */
                }
            }

            throw normalized;
        } finally {
            if (request.signal && onAbort) {
                request.signal.removeEventListener('abort', onAbort);
            }
            if (reader) {
                try {
                    reader.releaseLock?.();
                } catch {
                    /* ignore */
                }
            }
            if (conv) {
                try {
                    await conv.close?.();
                } catch {
                    /* ignore close errors */
                }
            }
            inFlightCount = Math.max(0, inFlightCount - 1);
            if (inFlightCount === 0 && activeEngine) {
                scheduleIdleUnload();
            }
        }
    });
}

/**
 * Lists built-in WebGPU model ids.
 * @returns {Promise<string[]>}
 */
export async function listWebGpuModels() {
    return WEBGPU_MODELS.map((m) => m.id);
}

/**
 * Probes WebGPU capability (does NOT trigger a multi-GB download).
 * @param {import('./types.js').AiCredentials} [creds]
 * @returns {Promise<import('./types.js').AiProbeResult>}
 */
export async function probeWebGpu(creds = {}) {
    const cap = await detectWebGpuCapability();
    if (!cap.supported) {
        return {
            ok: false,
            stage: 'capability',
            detail: cap.reason,
            error: createAiError({
                code: 'unknown',
                message: 'Built-in Browser AI requires Chrome or Edge 140+ with WebGPU on https:// or localhost.',
                retryable: false,
                provider: 'webgpu'
            })
        };
    }

    const spec = getWebGpuModelSpec(creds.model || WEBGPU_DEFAULT_MODEL);
    return {
        ok: true,
        stage: 'capability',
        models: WEBGPU_MODELS.map((m) => m.id),
        detail: `${spec.displayName}${cap.fallbackAdapter ? ' (fallback adapter)' : ''}`
    };
}

/**
 * Test hook to inject a mock runtime and custom idle timeout without loading WASM.
 * @param {{ loader?: (() => Promise<any>)|null, idleMs?: number }} opts
 */
export function _configureWebGpuForTesting(opts = {}) {
    if ('loader' in opts) {
        runtimeLoaderOverride = opts.loader || null;
        runtimePromise = null;
        loadedRuntime = null;
        wasmLoaded = false;
    }
    if (typeof opts.idleMs === 'number') {
        idleUnloadMs = opts.idleMs;
    }
}

/**
 * Test hook to reset singleton engine state between assertions.
 */
export async function _resetWebGpuStateForTesting() {
    if (idleUnloadTimer) {
        clearTimeout(idleUnloadTimer);
        idleUnloadTimer = null;
    }
    activeEngine = null;
    loadedModelId = '';
    loadedVisionEnabled = false;
    loadedMaxVisionTokens = 0;
    engineState = 'unloaded';
    inFlightCount = 0;
    inferenceQueue = Promise.resolve();
    runtimeLoaderOverride = null;
    runtimePromise = null;
    loadedRuntime = null;
    wasmLoaded = false;
    idleUnloadMs = WEBGPU_IDLE_UNLOAD_MS;
}
