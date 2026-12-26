// src/core/ai/modelCatalog.js
// Minimal local-first model catalog (Built-in WebGPU Gemma 4 + live LM Studio models).

/**
 * @typedef {{ id: string, labelKey: string, recommended?: boolean }} AiModelOption
 */

/** @type {Record<string, AiModelOption[]>} */
const CURATED = {
    webgpu: [
        { id: 'gemma-4-e2b', labelKey: 'ai_model_webgpu_e2b', recommended: true },
        { id: 'gemma-4-e4b', labelKey: 'ai_model_webgpu_e4b' },
        { id: 'gemma-4-12b', labelKey: 'ai_model_webgpu_12b' }
    ],
    lmstudio: []
};

const SHORT_PROVIDER_LABEL_MAP = {
    webgpu: { key: 'ai_status_provider_webgpu', fallback: 'Local AI' },
    lmstudio: { key: 'ai_status_provider_lmstudio', fallback: 'LM Studio' }
};

/**
 * @param {string} raw
 * @returns {string}
 */
export function normalizeModelId(raw) {
    return String(raw || '').trim();
}

/**
 * @param {string} providerId
 * @returns {AiModelOption[]}
 */
export function getCuratedModels(providerId) {
    return CURATED[providerId] ? [...CURATED[providerId]] : [];
}

/**
 * @param {string} providerId
 * @param {string[]} [liveIds]
 * @returns {string}
 */
export function getRecommendedModelId(providerId, liveIds = []) {
    if (providerId === 'webgpu') return 'gemma-4-e2b';
    if (providerId === 'lmstudio') {
        const live = filterLiveModelIds('lmstudio', liveIds);
        return live[0] || '';
    }
    return '';
}

/**
 * @param {string} providerId
 * @param {string[]} ids
 * @returns {string[]}
 */
export function filterLiveModelIds(providerId, ids) {
    const unique = [...new Set((ids || []).map(normalizeModelId).filter(Boolean))];
    if (providerId === 'lmstudio') {
        return unique.filter((id) => !/embed/i.test(id));
    }
    return unique;
}

/**
 * Soft human label for a raw model id (e.g. `google/gemma-4-e4b` → `Gemma 4 E4B`).
 * @param {string} modelId
 * @returns {string}
 */
export function humanizeModelId(modelId) {
    const id = normalizeModelId(modelId);
    if (!id) return '';
    if (id === 'gemma-4-e2b') return 'Gemma 4 E2B';
    if (id === 'gemma-4-e4b') return 'Gemma 4 E4B';
    if (id === 'gemma-4-12b') return 'Gemma 4 12B';
    const tail = id.includes('/') ? id.slice(id.indexOf('/') + 1) : id;
    return tail
        .replace(/[-_]+/g, ' ')
        .replace(/\be(\d+)b\b/gi, (_, n) => `E${n}B`)
        .replace(/\b(\d+)b\b/gi, (_, n) => `${n}B`)
        .replace(/\b\w/g, (c) => c.toUpperCase())
        .trim();
}

/**
 * Friendly label for dropdowns/status.
 * @param {string} providerId
 * @param {string} modelId
 * @param {(key: string) => string} [translate]
 * @returns {string}
 */
export function getFriendlyModelLabel(providerId, modelId, translate) {
    const id = normalizeModelId(modelId);
    if (!id) return '';
    const curated = getCuratedModels(providerId).find((m) => m.id === id);
    if (curated?.labelKey && typeof translate === 'function') {
        const translated = String(translate(curated.labelKey) || '').trim();
        if (translated && translated !== curated.labelKey) return translated;
    }
    return humanizeModelId(id);
}

/**
 * Compact provider label for status cards.
 * @param {string} providerId
 * @param {(key: string) => string} [translate]
 * @returns {string}
 */
export function getShortProviderLabel(providerId, translate) {
    const entry = SHORT_PROVIDER_LABEL_MAP[String(providerId || '')];
    if (!entry) return String(providerId || '');
    if (typeof translate === 'function') {
        const translated = String(translate(entry.key) || '').trim();
        if (translated && translated !== entry.key) return translated;
    }
    return entry.fallback;
}

/**
 * Compact model label for status cards.
 * @param {string} providerId
 * @param {string} modelId
 * @param {(key: string) => string} [translate]
 * @returns {string}
 */
export function getShortModelLabel(providerId, modelId, translate) {
    const id = normalizeModelId(modelId);
    if (!id) return '';
    if (providerId === 'webgpu') {
        if (id === 'gemma-4-e2b') return 'Gemma 4 E2B';
        if (id === 'gemma-4-e4b') return 'Gemma 4 E4B';
        if (id === 'gemma-4-12b') return 'Gemma 4 12B';
    }
    const full = getFriendlyModelLabel(providerId, id, translate);
    const beforeColon = full.split(':')[0].trim();
    return beforeColon || full;
}

/**
 * Builds select options for local providers.
 * @param {string} providerId
 * @param {string[]} [liveIds]
 * @returns {AiModelOption[]}
 */
export function buildModelSelectOptions(providerId, liveIds = []) {
    if (providerId === 'webgpu') {
        return getCuratedModels('webgpu');
    }
    const live = filterLiveModelIds(providerId, liveIds).sort((a, b) => a.localeCompare(b));
    return live.map((id, idx) => ({
        id,
        labelKey: '',
        label: id,
        recommended: idx === 0
    }));
}
