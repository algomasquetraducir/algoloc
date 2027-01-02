// src/core/aiSettings.js
// 100% local-first AI connection preferences (Built-in WebGPU + LM Studio).
// No API keys or cloud credentials are stored anywhere.

import { getProvider } from './ai/providers/registry.js';
import { isAllowedLocalAiBaseUrl, LMSTUDIO_DEFAULT_BASE } from './ai/providers/lmstudio.js';

export const AI_PROVIDER_STORAGE_KEY = 'algoloc_ai_provider';
export const AI_MODEL_STORAGE_KEY = 'algoloc_ai_model';
export const AI_LOCAL_BASE_URL_KEY = 'algoloc_ai_local_base_url';
export const AI_CONNECTED_KEY = 'algoloc_ai_connected';
/** Session flag: local model was unloaded from RAM (still connected / cached on disk). */
export const AI_LOCAL_MODEL_UNLOADED_KEY = 'algoloc_ai_local_model_unloaded';
/** localStorage flag: allow deeper reasoning during LM Studio batch pre-translation jobs only. */
export const AI_BATCH_DEEP_REASONING_KEY = 'algoloc_ai_batch_deep_reasoning';
/** One-time migration marker for v1.2.0 -> local-only AI transition. */
export const AI_LOCAL_MIGRATION_KEY = 'algoloc_ai_local_migration_v1';

export const AI_DEFAULT_PROVIDER = 'webgpu';

/** @type {readonly string[]} */
export const AI_PROVIDER_OPTIONS = Object.freeze(['webgpu', 'lmstudio']);

const LEGACY_REMOVED_PROVIDERS = new Set([
    'openrouter',
    'gemini',
    'anthropic',
    'openai',
    'openai_compatible',
    'ollama',
    'local'
]);

const LEGACY_EXACT_KEYS = Object.freeze([
    'algoloc_ai_api_key',
    'algoloc_ai_api_key_remember',
    'algoloc_ai_cloud_ack',
    'algoloc_ai_cloud_slow_seen',
    'algoloc_ai_newer_model_dismissed',
    'algoloc_ai_base_url',
    'algoloc_ai_ram_tier',
    'algoloc_ai_model',
    'algoloc_ai_model_openrouter',
    'algoloc_ai_model_gemini',
    'algoloc_ai_model_anthropic',
    'algoloc_ai_model_openai',
    'algoloc_ai_model_openai_compatible',
    'algoloc_ai_model_ollama',
    'algoloc_ai_model_local'
]);

const LEGACY_KEY_PREFIXES = Object.freeze([
    'algoloc_ai_api_key_',
    'algoloc_ai_openrouter',
    'algoloc_openrouter'
]);

/**
 * @returns {Storage|null}
 */
function sessionStore() {
    try {
        return typeof sessionStorage !== 'undefined' ? sessionStorage : null;
    } catch {
        return null;
    }
}

/**
 * @returns {Storage|null}
 */
function localStore() {
    try {
        return typeof localStorage !== 'undefined' ? localStorage : null;
    } catch {
        return null;
    }
}

/**
 * Removes legacy exact keys and prefixed keys from a single Storage instance.
 * Safely supports lightweight mock Storage objects without `.length`/`.key()`.
 * @param {Storage|null} store
 * @returns {number}
 */
function scrubLegacyKeys(store) {
    if (!store) return 0;
    let cleared = 0;

    for (const key of LEGACY_EXACT_KEYS) {
        if (store.getItem(key) !== null) {
            store.removeItem(key);
            cleared += 1;
        }
    }

    if (typeof store.length === 'number' && typeof store.key === 'function') {
        const dynamicKeys = [];
        for (let i = 0; i < store.length; i += 1) {
            const key = store.key(i);
            if (!key) continue;
            if (LEGACY_KEY_PREFIXES.some((prefix) => key.startsWith(prefix))) {
                dynamicKeys.push(key);
            }
        }
        for (const key of dynamicKeys) {
            store.removeItem(key);
            cleared += 1;
        }
    } else {
        for (const id of LEGACY_REMOVED_PROVIDERS) {
            const scopedKey = `algoloc_ai_api_key_${id}`;
            if (store.getItem(scopedKey) !== null) {
                store.removeItem(scopedKey);
                cleared += 1;
            }
        }
        const lmKey = 'algoloc_ai_api_key_lmstudio';
        if (store.getItem(lmKey) !== null) {
            store.removeItem(lmKey);
            cleared += 1;
        }
    }

    return cleared;
}

/**
 * One-time idempotent migration from v1.2.0 (Cloud BYOK + Ollama) to 100% local-only AI.
 * - Wipes all legacy API keys and cloud/Ollama metadata from localStorage & sessionStorage.
 * - Resets removed providers to disconnected `webgpu`.
 * - Preserves an existing `lmstudio` provider & connection intact.
 * @returns {{ migrated: boolean, wasConnectedLegacy: boolean, clearedKeys: number }}
 */
export function migrateLegacyAiSettings() {
    const local = localStore();
    const session = sessionStore();
    if (!local && !session) {
        return { migrated: false, wasConnectedLegacy: false, clearedKeys: 0 };
    }

    if (local?.getItem(AI_LOCAL_MIGRATION_KEY) === '1') {
        return { migrated: false, wasConnectedLegacy: false, clearedKeys: 0 };
    }

    const storedProvider = String(local?.getItem(AI_PROVIDER_STORAGE_KEY) || '').trim();
    const wasConnected =
        session?.getItem(AI_CONNECTED_KEY) === '1' ||
        local?.getItem(AI_CONNECTED_KEY) === '1';

    const clearedKeys = scrubLegacyKeys(local) + scrubLegacyKeys(session);

    let wasConnectedLegacy = false;
    if (storedProvider && LEGACY_REMOVED_PROVIDERS.has(storedProvider)) {
        wasConnectedLegacy = wasConnected;
        local?.setItem(AI_PROVIDER_STORAGE_KEY, AI_DEFAULT_PROVIDER);
        session?.removeItem(AI_CONNECTED_KEY);
        local?.removeItem(AI_CONNECTED_KEY);
        session?.removeItem(AI_LOCAL_MODEL_UNLOADED_KEY);
    } else if (storedProvider && !AI_PROVIDER_OPTIONS.includes(storedProvider)) {
        wasConnectedLegacy = wasConnected;
        local?.setItem(AI_PROVIDER_STORAGE_KEY, AI_DEFAULT_PROVIDER);
        session?.removeItem(AI_CONNECTED_KEY);
        local?.removeItem(AI_CONNECTED_KEY);
        session?.removeItem(AI_LOCAL_MODEL_UNLOADED_KEY);
    }

    local?.setItem(AI_LOCAL_MIGRATION_KEY, '1');
    return { migrated: true, wasConnectedLegacy, clearedKeys };
}

/**
 * @returns {string}
 */
export function getAiProvider() {
    const store = localStore();
    if (!store) return AI_DEFAULT_PROVIDER;
    const stored = store.getItem(AI_PROVIDER_STORAGE_KEY);
    return AI_PROVIDER_OPTIONS.includes(stored) ? stored : AI_DEFAULT_PROVIDER;
}

/**
 * @param {string} provider
 */
export function setAiProvider(provider) {
    const store = localStore();
    if (!store) return;
    const normalized = AI_PROVIDER_OPTIONS.includes(provider) ? provider : AI_DEFAULT_PROVIDER;
    const previous = getAiProvider();
    store.setItem(AI_PROVIDER_STORAGE_KEY, normalized);
    if (previous !== normalized) {
        setAiConnected(false);
    }
}

/**
 * @param {string} [providerId]
 * @returns {string}
 */
export function getAiModel(providerId = getAiProvider()) {
    const store = localStore();
    const pid = AI_PROVIDER_OPTIONS.includes(providerId) ? providerId : AI_DEFAULT_PROVIDER;
    const scoped = store?.getItem(`${AI_MODEL_STORAGE_KEY}_${pid}`) || '';
    if (scoped) return scoped;
    return getProvider(pid)?.defaultModel || '';
}

/**
 * @param {string} model
 * @param {string} [providerId]
 */
export function setAiModel(model, providerId = getAiProvider()) {
    const local = localStore();
    if (!local) return;
    const pid = AI_PROVIDER_OPTIONS.includes(providerId) ? providerId : AI_DEFAULT_PROVIDER;
    const trimmed = String(model || '').trim();
    const scoped = `${AI_MODEL_STORAGE_KEY}_${pid}`;
    if (trimmed) local.setItem(scoped, trimmed);
    else local.removeItem(scoped);
}

/**
 * Persists the active loopback desktop server URL (LM Studio, Jan, or Ollama).
 * Rejects non-loopback / non-allowlisted URLs and falls back to LM Studio default.
 * @param {string} baseUrl
 */
function normalizeLocalBaseUrl(raw) {
    return String(raw || '').trim().replace(/\/+$/, '').replace(/\/v1$/i, '');
}

export function setAiLocalBaseUrl(baseUrl) {
    const local = localStore();
    if (!local) return;
    const trimmed = normalizeLocalBaseUrl(baseUrl);
    if (trimmed && isAllowedLocalAiBaseUrl(trimmed)) {
        local.setItem(AI_LOCAL_BASE_URL_KEY, trimmed);
    } else {
        local.setItem(AI_LOCAL_BASE_URL_KEY, LMSTUDIO_DEFAULT_BASE);
    }
}

/**
 * Base URL for the active provider.
 * Local desktop apps (LM Studio, Jan, Ollama) always use allowlisted loopback origins;
 * built-in WebGPU has no HTTP endpoint.
 * @param {string} [providerId]
 * @returns {string}
 */
export function getAiBaseUrl(providerId = getAiProvider()) {
    const provider = getProvider(providerId);
    if (!provider) return '';
    if (provider.id === 'lmstudio') {
        const stored = normalizeLocalBaseUrl(localStore()?.getItem(AI_LOCAL_BASE_URL_KEY));
        if (stored && isAllowedLocalAiBaseUrl(stored)) return stored;
        return provider.defaultBaseUrl || LMSTUDIO_DEFAULT_BASE;
    }
    return '';
}

/**
 * Last successful local setup/connection. Survives tab close since local providers need no key.
 * @returns {boolean}
 */
export function getAiConnected() {
    if (sessionStore()?.getItem(AI_CONNECTED_KEY) === '1') return true;
    return localStore()?.getItem(AI_CONNECTED_KEY) === '1';
}

/**
 * @param {boolean} connected
 */
export function setAiConnected(connected) {
    const session = sessionStore();
    const local = localStore();
    if (connected) {
        session?.setItem(AI_CONNECTED_KEY, '1');
        local?.setItem(AI_CONNECTED_KEY, '1');
        setAiLocalModelUnloaded(false);
    } else {
        session?.removeItem(AI_CONNECTED_KEY);
        local?.removeItem(AI_CONNECTED_KEY);
        setAiLocalModelUnloaded(false);
    }
}

/**
 * True when the local WebGPU model is unloaded from RAM (still enabled & cached on disk).
 * @returns {boolean}
 */
export function getAiLocalModelUnloaded() {
    return sessionStore()?.getItem(AI_LOCAL_MODEL_UNLOADED_KEY) === '1';
}

/**
 * @param {boolean} unloaded
 */
export function setAiLocalModelUnloaded(unloaded) {
    const session = sessionStore();
    if (!session) return;
    if (unloaded) session.setItem(AI_LOCAL_MODEL_UNLOADED_KEY, '1');
    else session.removeItem(AI_LOCAL_MODEL_UNLOADED_KEY);
}

/**
 * Whether batch pre-translation on LM Studio should allow deeper model reasoning.
 * WebGPU always runs fast non-thinking single-segment mode regardless of this flag.
 * @returns {boolean}
 */
export function getAiBatchDeepReasoning() {
    return localStore()?.getItem(AI_BATCH_DEEP_REASONING_KEY) === '1';
}

/**
 * @param {boolean} enabled
 */
export function setAiBatchDeepReasoning(enabled) {
    localStore()?.setItem(AI_BATCH_DEEP_REASONING_KEY, enabled ? '1' : '0');
}

/**
 * Credentials bundle for sendChat / probe (local-only, no apiKey).
 * @param {string} [providerId]
 */
export function getAiCredentials(providerId = getAiProvider()) {
    const pid = AI_PROVIDER_OPTIONS.includes(providerId) ? providerId : AI_DEFAULT_PROVIDER;
    return {
        apiKey: '',
        baseUrl: getAiBaseUrl(pid),
        model: getAiModel(pid)
    };
}

/**
 * True when a local AI provider is enabled and ready.
 * @returns {boolean}
 */
export function isAiReady() {
    if (!getAiConnected()) return false;
    return Boolean(getProvider(getAiProvider()));
}
