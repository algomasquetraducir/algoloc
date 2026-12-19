// src/core/aiSettings.js
// AI connection preferences.
// Keys default to sessionStorage; optional "Remember on this device" uses localStorage.
// Never persist keys in .algoloc, logs, or diagnostics.

import { getProvider } from './ai/providers/registry.js';

export const AI_PROVIDER_STORAGE_KEY = 'algoloc_ai_provider';
export const AI_API_KEY_STORAGE_KEY = 'algoloc_ai_api_key';
export const AI_API_KEY_REMEMBER_KEY = 'algoloc_ai_api_key_remember';
export const AI_MODEL_STORAGE_KEY = 'algoloc_ai_model';
export const AI_BASE_URL_STORAGE_KEY = 'algoloc_ai_base_url';
export const AI_CLOUD_ACK_KEY = 'algoloc_ai_cloud_ack';
export const AI_CONNECTED_KEY = 'algoloc_ai_connected';
export const AI_RAM_TIER_KEY = 'algoloc_ai_ram_tier';
/** Session flag: local model was unloaded from RAM (still connected / installed). */
export const AI_LOCAL_MODEL_UNLOADED_KEY = 'algoloc_ai_local_model_unloaded';
/** localStorage map of dismissed newer-model notices (provider|current|recommended). */
export const AI_NEWER_MODEL_DISMISS_KEY = 'algoloc_ai_newer_model_dismissed';
/** localStorage flag: allow deeper reasoning during batch pre-translation jobs only. */
export const AI_BATCH_DEEP_REASONING_KEY = 'algoloc_ai_batch_deep_reasoning';

/** @type {readonly string[]} */
export const AI_PROVIDER_OPTIONS = Object.freeze([
    'openrouter',
    'gemini',
    'anthropic',
    'openai',
    'lmstudio',
    'ollama',
    'openai_compatible'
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
 * @param {string} providerId
 * @returns {string}
 */
function providerKeyStorageId(providerId) {
    return `${AI_API_KEY_STORAGE_KEY}_${providerId || 'openai'}`;
}

/**
 * @returns {string}
 */
export function getAiProvider() {
    const store = localStore();
    if (!store) return 'openrouter';
    let stored = store.getItem(AI_PROVIDER_STORAGE_KEY);
    if (stored === 'local') stored = 'ollama';
    return AI_PROVIDER_OPTIONS.includes(stored) ? stored : 'openrouter';
}

/**
 * @param {string} provider
 */
export function setAiProvider(provider) {
    const store = localStore();
    if (!store) return;
    let normalized = provider === 'local' ? 'ollama' : provider;
    if (!AI_PROVIDER_OPTIONS.includes(normalized)) normalized = 'openrouter';
    const previous = getAiProvider();
    store.setItem(AI_PROVIDER_STORAGE_KEY, normalized);
    if (previous !== normalized) {
        // Switching provider class clears connection until re-tested.
        setAiConnected(false);
    }
}

/**
 * @returns {boolean}
 */
export function getAiApiKeyRemember() {
    const store = localStore();
    if (!store) return true;
    return store.getItem(AI_API_KEY_REMEMBER_KEY) !== '0';
}

/**
 * @param {boolean} remember
 */
export function setAiApiKeyRemember(remember) {
    const local = localStore();
    if (!local) return;
    if (remember) {
        local.setItem(AI_API_KEY_REMEMBER_KEY, '1');
    } else {
        local.setItem(AI_API_KEY_REMEMBER_KEY, '0');
        // Drop remembered keys for all providers
        for (const id of AI_PROVIDER_OPTIONS) {
            local.removeItem(providerKeyStorageId(id));
        }
        local.removeItem(AI_API_KEY_STORAGE_KEY);
        local.removeItem(AI_CONNECTED_KEY);
    }
}

/**
 * @returns {boolean}
 */
function hasAnyScopedApiKey() {
    const session = sessionStore();
    const local = localStore();
    for (const id of AI_PROVIDER_OPTIONS) {
        const scoped = providerKeyStorageId(id);
        if (session?.getItem(scoped) || local?.getItem(scoped)) return true;
    }
    return false;
}

function discardLegacyApiKeySlot() {
    sessionStore()?.removeItem(AI_API_KEY_STORAGE_KEY);
    localStore()?.removeItem(AI_API_KEY_STORAGE_KEY);
}

/**
 * One-time migrate of the pre-scoped `algoloc_ai_api_key` slot into the
 * active provider’s scoped key. If any scoped key already exists, the legacy
 * slot is treated as stale and dropped (never reused for Gemini/OpenAI mixups).
 * @param {string} providerId
 * @returns {string}
 */
function migrateLegacyApiKeyIfNeeded(providerId) {
    const session = sessionStore();
    const local = localStore();
    const legacy =
        session?.getItem(AI_API_KEY_STORAGE_KEY) || local?.getItem(AI_API_KEY_STORAGE_KEY) || '';
    if (!legacy) return '';

    if (hasAnyScopedApiKey()) {
        discardLegacyApiKeySlot();
        return '';
    }

    // Only the active provider claims a true upgrade-path legacy key.
    if (providerId !== getAiProvider()) return '';

    const scoped = providerKeyStorageId(providerId);
    if (session) {
        session.setItem(scoped, legacy);
        session.removeItem(AI_API_KEY_STORAGE_KEY);
    }
    if (local) {
        if (getAiApiKeyRemember()) local.setItem(scoped, legacy);
        else local.removeItem(scoped);
        local.removeItem(AI_API_KEY_STORAGE_KEY);
    }
    return legacy;
}

/**
 * @param {string} [providerId]
 * @returns {string}
 */
export function getAiApiKey(providerId = getAiProvider()) {
    const session = sessionStore();
    const local = localStore();
    const scoped = providerKeyStorageId(providerId);

    const fromSession = session?.getItem(scoped);
    if (fromSession) return fromSession;

    const fromLocal = local?.getItem(scoped) || '';
    if (fromLocal) {
        if (session && !getAiApiKeyRemember()) {
            session.setItem(scoped, fromLocal);
            local?.removeItem(scoped);
            discardLegacyApiKeySlot();
            return fromLocal;
        }
        return fromLocal;
    }

    return migrateLegacyApiKeyIfNeeded(providerId);
}

/**
 * @param {string} apiKey
 * @param {{ remember?: boolean, providerId?: string }} [options]
 */
export function setAiApiKey(apiKey, options = {}) {
    const trimmed = String(apiKey || '').trim();
    const session = sessionStore();
    const local = localStore();
    const providerId = options.providerId || getAiProvider();
    const scoped = providerKeyStorageId(providerId);
    const remember =
        options.remember !== undefined ? Boolean(options.remember) : getAiApiKeyRemember();

    if (options.remember !== undefined) {
        setAiApiKeyRemember(remember);
    }

    if (session) {
        if (trimmed) session.setItem(scoped, trimmed);
        else session.removeItem(scoped);
        session.removeItem(AI_API_KEY_STORAGE_KEY);
    }

    if (local) {
        if (remember && trimmed) {
            local.setItem(scoped, trimmed);
        } else {
            local.removeItem(scoped);
        }
        local.removeItem(AI_API_KEY_STORAGE_KEY);
    }
}

/** Clears session + local API key material (provider preference kept). */
export function clearAiApiKey() {
    const session = sessionStore();
    const local = localStore();
    for (const id of AI_PROVIDER_OPTIONS) {
        session?.removeItem(providerKeyStorageId(id));
        local?.removeItem(providerKeyStorageId(id));
    }
    session?.removeItem(AI_API_KEY_STORAGE_KEY);
    local?.removeItem(AI_API_KEY_STORAGE_KEY);
    local?.removeItem(AI_API_KEY_REMEMBER_KEY);
}

/**
 * @returns {boolean}
 */
function hasAnyScopedModel() {
    const local = localStore();
    if (!local) return false;
    for (const id of AI_PROVIDER_OPTIONS) {
        if (local.getItem(`${AI_MODEL_STORAGE_KEY}_${id}`)) return true;
    }
    return false;
}

/**
 * @param {string} [providerId]
 * @returns {string}
 */
export function getAiModel(providerId = getAiProvider()) {
    const store = localStore();
    const scoped = store?.getItem(`${AI_MODEL_STORAGE_KEY}_${providerId}`) || '';
    if (scoped) return scoped;
    // Legacy single-key storage: only read if no scoped models exist yet,
    // so e.g. LM Studio's `google/gemma-4-e2b` never leaks into OpenRouter.
    if (!hasAnyScopedModel()) {
        const legacy = store?.getItem(AI_MODEL_STORAGE_KEY) || '';
        if (legacy) {
            const provider = getProvider(providerId);
            if (provider && legacyBelongsToProvider(providerId, legacy)) return legacy;
        }
    }
    return getProvider(providerId)?.defaultModel || '';
}

/**
 * @param {string} model
 * @param {string} [providerId]
 */
export function setAiModel(model, providerId = getAiProvider()) {
    const local = localStore();
    if (!local) return;
    const trimmed = String(model || '').trim();
    const scoped = `${AI_MODEL_STORAGE_KEY}_${providerId}`;
    if (trimmed) local.setItem(scoped, trimmed);
    else local.removeItem(scoped);
    // Drop legacy shared key so providers never contaminate each other.
    local.removeItem(AI_MODEL_STORAGE_KEY);
}

/**
 * @param {string} providerId
 * @param {string} modelId
 * @returns {boolean}
 */
function legacyBelongsToProvider(providerId, modelId) {
    const id = String(modelId || '').toLowerCase();
    if (providerId === 'openrouter') return id.includes('/');
    if (providerId === 'gemini') return id.includes('gemini');
    if (providerId === 'openai' || providerId === 'openai_compatible') {
        return /^(gpt-|o[1-9]|chatgpt)/.test(id);
    }
    if (providerId === 'anthropic') return id.includes('claude');
    if (providerId === 'ollama' || providerId === 'local' || providerId === 'lmstudio') {
        return !id.includes('gemini') && !id.includes('claude') && !id.startsWith('gpt-');
    }
    return true;
}

/**
 * Base URL for the active provider.
 * Local providers (Ollama / LM Studio) always use loopback (ignore leftover cloud URLs).
 * Curated cloud providers use their own default for the same reason.
 * Only openai_compatible reads a custom stored URL.
 * @returns {string}
 */
export function getAiBaseUrl() {
    const provider = getProvider(getAiProvider());
    const store = localStore();
    const stored = store?.getItem(AI_BASE_URL_STORAGE_KEY);
    const storedTrim = stored != null ? String(stored).trim() : '';

    if (!provider) return storedTrim;

    if (provider.id === 'lmstudio') {
        return provider.defaultBaseUrl || 'http://127.0.0.1:1234';
    }
    if (provider.id === 'ollama' || provider.id === 'local') {
        return provider.defaultBaseUrl || 'http://127.0.0.1:11434';
    }
    if (provider.id === 'openai_compatible') {
        return storedTrim;
    }
    return provider.defaultBaseUrl || storedTrim;
}

/**
 * @param {string} baseUrl
 */
export function setAiBaseUrl(baseUrl) {
    localStore()?.setItem(AI_BASE_URL_STORAGE_KEY, String(baseUrl || '').trim());
}

/**
 * First-cloud acknowledgment (localStorage — survives sessions).
 * @returns {boolean}
 */
export function getAiCloudAcknowledged() {
    return localStore()?.getItem(AI_CLOUD_ACK_KEY) === '1';
}

/**
 * @param {boolean} acknowledged
 */
export function setAiCloudAcknowledged(acknowledged) {
    const local = localStore();
    if (!local) return;
    if (acknowledged) local.setItem(AI_CLOUD_ACK_KEY, '1');
    else local.removeItem(AI_CLOUD_ACK_KEY);
}

/**
 * Last successful connection. Survives tab close when the API key is remembered
 * (or when the provider needs no key, e.g. local Ollama).
 * @returns {boolean}
 */
export function getAiConnected() {
    if (sessionStore()?.getItem(AI_CONNECTED_KEY) === '1') return true;
    if (localStore()?.getItem(AI_CONNECTED_KEY) !== '1') return false;
    if (canPersistAiConnection()) return true;
    localStore()?.removeItem(AI_CONNECTED_KEY);
    return false;
}

/**
 * @returns {boolean}
 */
function canPersistAiConnection() {
    const provider = getProvider(getAiProvider());
    if (!provider) return false;
    if (!provider.requiresApiKey) return true;
    return getAiApiKeyRemember() && Boolean(getAiApiKey());
}

/**
 * @param {boolean} connected
 */
export function setAiConnected(connected) {
    const session = sessionStore();
    const local = localStore();
    if (connected) {
        session?.setItem(AI_CONNECTED_KEY, '1');
        if (canPersistAiConnection()) local?.setItem(AI_CONNECTED_KEY, '1');
        else local?.removeItem(AI_CONNECTED_KEY);
        // A successful Connect/Test means the model is (or was just) loaded.
        setAiLocalModelUnloaded(false);
    } else {
        session?.removeItem(AI_CONNECTED_KEY);
        local?.removeItem(AI_CONNECTED_KEY);
        setAiLocalModelUnloaded(false);
    }
}

/**
 * True when the user unloaded the local model from RAM this session.
 * Connection can still be "ready"; the next chat may cold-load slowly.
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
 * Whether batch pre-translation should allow deeper model reasoning (slower, higher quality).
 * Single-segment suggestions and voice edits always stay on fast non-thinking mode.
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
 * @param {string} providerId
 * @param {string} currentId
 * @param {string} recommendedId
 * @returns {string}
 */
export function newerModelHintDismissId(providerId, currentId, recommendedId) {
    const pid = String(providerId || '').trim();
    const current = String(currentId || '').trim();
    const recommended = String(recommendedId || '').trim();
    if (!pid || !current || !recommended) return '';
    return `${pid}|${current}|${recommended}`;
}

/**
 * @returns {Record<string, boolean>}
 */
function readNewerModelDismissMap() {
    const raw = localStore()?.getItem(AI_NEWER_MODEL_DISMISS_KEY);
    if (!raw) return {};
    try {
        const parsed = JSON.parse(raw);
        return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
        return {};
    }
}

/**
 * @param {string} providerId
 * @param {string} currentId
 * @param {string} recommendedId
 * @returns {boolean}
 */
export function isNewerModelHintDismissed(providerId, currentId, recommendedId) {
    const id = newerModelHintDismissId(providerId, currentId, recommendedId);
    if (!id) return false;
    return Boolean(readNewerModelDismissMap()[id]);
}

/**
 * @param {string} providerId
 * @param {string} currentId
 * @param {string} recommendedId
 */
export function dismissNewerModelHint(providerId, currentId, recommendedId) {
    const local = localStore();
    const id = newerModelHintDismissId(providerId, currentId, recommendedId);
    if (!local || !id) return;
    const map = readNewerModelDismissMap();
    map[id] = true;
    local.setItem(AI_NEWER_MODEL_DISMISS_KEY, JSON.stringify(map));
}

/**
 * @returns {'light'|'balanced'|'quality'|''}
 */
export function getAiRamTier() {
    const value = localStore()?.getItem(AI_RAM_TIER_KEY) || '';
    return value === 'light' || value === 'balanced' || value === 'quality' ? value : '';
}

/**
 * @param {'light'|'balanced'|'quality'|''} tier
 */
export function setAiRamTier(tier) {
    const local = localStore();
    if (!local) return;
    if (tier === 'light' || tier === 'balanced' || tier === 'quality') {
        local.setItem(AI_RAM_TIER_KEY, tier);
    } else {
        local.removeItem(AI_RAM_TIER_KEY);
    }
}

/**
 * Credentials bundle for sendChat / probe.
 * @param {string} [providerId]
 */
export function getAiCredentials(providerId = getAiProvider()) {
    return {
        apiKey: getAiApiKey(providerId),
        baseUrl: getAiBaseUrl(),
        model: getAiModel()
    };
}

/**
 * True when the session has a successful probe and required secrets.
 * @returns {boolean}
 */
export function isAiReady() {
    if (!getAiConnected()) return false;
    const provider = getProvider(getAiProvider());
    if (!provider) return false;
    if (provider.requiresApiKey && !getAiApiKey()) return false;
    if (provider.id === 'openai_compatible' && !String(getAiBaseUrl() || '').trim()) return false;
    return true;
}
