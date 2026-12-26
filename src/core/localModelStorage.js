// src/core/localModelStorage.js
// Unified local model storage inspection & cleanup for Built-in AI (Gemma WebGPU)
// and Voice (Whisper-small). Safe on browsers without WebGPU / Storage Buckets.

import {
    WEBGPU_MODELS,
    listCachedWebGpuModels,
    deleteCachedWebGpuModels,
    unloadWebGpuEngine
} from './ai/providers/webgpu.js';
import {
    getAiProvider,
    getAiModel,
    setAiConnected
} from './aiSettings.js';
import {
    getWhisperCacheUsage,
    clearWhisperCache
} from './voice/whisperBrowser.js';

export const LOCAL_STORAGE_CHANGED_EVENT = 'algoloc:local-storage-changed';

function dispatchStorageChanged() {
    if (typeof document !== 'undefined' && typeof CustomEvent === 'function') {
        document.dispatchEvent(new CustomEvent(LOCAL_STORAGE_CHANGED_EVENT));
    }
}

/**
 * Formats a byte count using decimal units (matching macOS/Chrome storage displays).
 * @param {number} bytes
 * @param {string} [lang]
 * @returns {string}
 */
export function formatStorageBytes(bytes, lang = 'en') {
    const n = Math.max(0, Number(bytes) || 0);
    if (n === 0) return '0 MB';
    const nf = (value, maxFrac) => {
        try {
            return new Intl.NumberFormat(lang, {
                maximumFractionDigits: maxFrac,
                minimumFractionDigits: value >= 10 || maxFrac === 0 ? 0 : 1
            }).format(value);
        } catch {
            return value.toFixed(maxFrac);
        }
    };
    if (n >= 1_000_000_000) {
        return `${nf(n / 1_000_000_000, 2)} GB`;
    }
    return `${nf(Math.max(1, Math.round(n / 1_000_000)), 0)} MB`;
}

/**
 * Matches a cached LiteRT-LM entry back to our known model catalog label.
 * @param {{ url?: string, key?: string, size?: number }} entry
 */
function enrichGemmaEntry(entry) {
    const url = String(entry?.url || '');
    const key = String(entry?.key || '');
    const spec = WEBGPU_MODELS.find((m) => url === m.url || key.includes(m.url));
    return {
        id: spec?.id || key || url,
        displayName: spec?.displayName || 'Gemma',
        url: spec?.url || url,
        key,
        size: Number(entry?.size) || 0
    };
}

/**
 * Inspects exact disk usage for both Gemma (LiteRT-LM Storage Bucket) and Whisper (CacheStorage).
 * @param {{
 *   listGemma?: () => Promise<Array<{ key: string, url?: string, size: number }>>,
 *   whisperUsage?: () => Promise<{ cached: boolean, totalBytes: number, fileCount: number }>
 * }} [deps]
 */
export async function inspectLocalModelStorage(deps = {}) {
    const listGemma = deps.listGemma || listCachedWebGpuModels;
    const whisperUsage = deps.whisperUsage || getWhisperCacheUsage;

    const [rawGemma, whisper] = await Promise.all([
        listGemma().catch(() => []),
        whisperUsage().catch(() => ({ cached: false, totalBytes: 0, fileCount: 0 }))
    ]);

    const models = (Array.isArray(rawGemma) ? rawGemma : []).map(enrichGemmaEntry);
    const gemmaBytes = models.reduce((sum, m) => sum + m.size, 0);
    const whisperBytes = Number(whisper?.totalBytes) || 0;

    return {
        gemma: {
            models,
            totalBytes: gemmaBytes
        },
        whisper: {
            cached: Boolean(whisper?.cached),
            totalBytes: whisperBytes,
            fileCount: Number(whisper?.fileCount) || 0
        },
        totalBytes: gemmaBytes + whisperBytes
    };
}

/**
 * Deletes one cached Gemma model (or all Gemma models when `modelUrl` is omitted).
 * Unloads the WebGPU engine first to avoid cache locks and disconnects WebGPU if the active model was removed.
 * @param {string} [modelUrl]
 * @param {{
 *   deleteGemma?: (url?: string) => Promise<{ deletedBytes: number, deletedCount: number }>,
 *   unloadEngine?: () => Promise<void>
 * }} [deps]
 */
export async function deleteGemmaModelStorage(modelUrl, deps = {}) {
    const unloadEngine = deps.unloadEngine || unloadWebGpuEngine;
    const deleteGemma = deps.deleteGemma || deleteCachedWebGpuModels;

    await unloadEngine();
    const result = await deleteGemma(modelUrl);

    if (getAiProvider() === 'webgpu') {
        if (!modelUrl) {
            setAiConnected(false);
        } else {
            const activeSpec = WEBGPU_MODELS.find((m) => m.id === getAiModel('webgpu'));
            if (activeSpec && activeSpec.url === modelUrl) {
                setAiConnected(false);
            }
        }
    }

    dispatchStorageChanged();
    return result;
}

/**
 * Deletes cached Whisper weights and clears the voice setup flag.
 * @param {{ clearWhisper?: () => Promise<{ deletedBytes: number, deletedFiles: number }> }} [deps]
 */
export async function deleteWhisperModelStorage(deps = {}) {
    const clearWhisper = deps.clearWhisper || clearWhisperCache;
    const result = await clearWhisper();
    dispatchStorageChanged();
    return result;
}

/**
 * Deletes all downloaded local AI (Gemma) and Voice (Whisper) model caches.
 * @param {object} [deps]
 */
export async function deleteAllLocalModelStorage(deps = {}) {
    const [gemma, whisper] = await Promise.all([
        deleteGemmaModelStorage(undefined, deps),
        deleteWhisperModelStorage(deps)
    ]);
    return {
        deletedBytes: (gemma?.deletedBytes || 0) + (whisper?.deletedBytes || 0),
        gemma,
        whisper
    };
}
