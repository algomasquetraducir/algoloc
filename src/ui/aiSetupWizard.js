// src/ui/aiSetupWizard.js
// Stepped Connect AI modal — path → credentials → model & test.

import { t, tp } from '../core/i18n.js';
import { getState } from '../core/state.js';
import { hideTooltip } from './tooltip.js';
import {
    getAiApiKey,
    getAiApiKeyRemember,
    getAiBaseUrl,
    getAiCloudAcknowledged,
    getAiModel,
    getAiProvider,
    getAiLocalModelUnloaded,
    setAiApiKey,
    setAiApiKeyRemember,
    setAiBaseUrl,
    setAiCloudAcknowledged,
    setAiConnected,
    setAiModel,
    setAiProvider,
    getAiConnected,
    dismissNewerModelHint,
    AI_PROVIDER_OPTIONS
} from '../core/aiSettings.js';
import {
    getProvider,
    listCloudProviders,
    listLocalProviders,
    resolveProviderClass
} from '../core/ai/providers/registry.js';
import {
    OPENROUTER_KEYS_URL,
    OPENROUTER_PRIVACY_URL
} from '../core/ai/providers/openrouter.js';
import {
    canUseOpenRouterOAuth,
    startOpenRouterOAuthPopup
} from '../core/ai/openrouterAuth.js';
import {
    LMSTUDIO_DEFAULT_BASE,
    LMSTUDIO_DOCS_URL
} from '../core/ai/providers/lmstudio.js';
import {
    OLLAMA_DEFAULT_BASE,
    ollamaModelForRamTier,
    ollamaPullCommand,
    buildOllamaOriginsServeCommand,
    unloadOllamaModel
} from '../core/ai/providers/ollama.js';
import {
    CUSTOM_MODEL_VALUE,
    buildModelSelectOptions,
    formatModelOptionLabel,
    getRecommendedModelId,
    getShortModelLabel,
    getShortProviderLabel,
    normalizeModelId,
    promoteListedModelSelection,
    resolveModelAfterProbe,
    newerDefaultSkippedOnConnect
} from '../core/ai/modelCatalog.js';
import {
    runConnectionDoctor,
    isSecureHostedContext,
    isSafariBrowser
} from '../core/ai/connectionDoctor.js';
import { setInlineNotice } from './inlineNotice.js';
import { createDecorativeCharacterImg, buildTipCharacterBlock } from './brandCharacters.js';
import { isMacPlatform, isHandheldDevice } from '../core/shortcutRegistry.js';
import { createListPicker } from './listPicker.js';

const INFO_ICON_SVG =
    '<svg class="icon-info" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="10"></circle><line x1="12" y1="16" x2="12" y2="12"></line><line x1="12" y1="8" x2="12.01" y2="8"></line></svg>';

const EYE_ICON_SVG =
    '<svg class="icon-eye" viewBox="0 0 24 24" aria-hidden="true"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"></path><circle cx="12" cy="12" r="3"></circle></svg>';

const EYE_OFF_ICON_SVG =
    '<svg class="icon-eye" viewBox="0 0 24 24" aria-hidden="true"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24"></path><line x1="1" y1="1" x2="23" y2="23"></line></svg>';

/** @type {{
 *   onConnected?: () => void,
 *   onCancel?: () => void,
 *   initialStep?: 1|2|3,
 *   initialProviderId?: string,
 *   oauthStatus?: 'ok'|'failed'|'',
 *   manageConnection?: {
 *     onUnload?: () => Promise<void>|void,
 *     onDisconnect?: () => Promise<void>|void
 *   } | null
 * } | null} */
let activeCallbacks = null;

/** @type {ReturnType<typeof createInitialState> | null} */
let activeState = null;

/** @type {((event: KeyboardEvent) => void) | null} */
let escapeHandler = null;

/** Cancels in-flight live model list fetches when the wizard closes or restarts. */
let liveModelsFetchGen = 0;

/** Cancels any active OpenRouter OAuth popup listener when the wizard closes. */
let cancelOAuthPopup = null;

/**
 * Opens the Connect AI modal at step 1 with a fresh draft (or path from saved provider).
 * @param {{
 *   onConnected?: () => void,
 *   onCancel?: () => void,
 *   manageConnection?: {
 *     onUnload?: () => Promise<void>|void,
 *     onDisconnect?: () => Promise<void>|void
 *   } | null
 * }} [callbacks]
 */
export function openAiSetupWizardModal(callbacks = {}) {
    const modal = document.getElementById('aiSetupWizardModal');
    const root = document.getElementById('ai-setup-wizard-root');
    if (!modal || !root) return;

    closeAiSetupWizardModal({ silent: true });

    activeCallbacks = callbacks;
    activeState = createInitialState(callbacks);
    modal.classList.remove('hidden');
    renderWizard({ skipDraftSync: true });
    if (activeState.step === 3) {
        void prefetchLiveModelsForStep3(activeState);
    }
    hideTooltip();

    escapeHandler = (event) => {
        if (event.key === 'Escape') {
            event.preventDefault();
            if (activeState?.probing) return;
            dismissWizard();
        }
    };
    document.addEventListener('keydown', escapeHandler);
}

/**
 * Closes the modal and clears in-memory draft.
 * @param {{ silent?: boolean }} [opts] When silent, skip onCancel (used before reopen).
 */
export function closeAiSetupWizardModal(opts = {}) {
    liveModelsFetchGen += 1;
    cancelOAuthPopup?.();
    cancelOAuthPopup = null;
    const modal = document.getElementById('aiSetupWizardModal');
    const root = document.getElementById('ai-setup-wizard-root');
    if (escapeHandler) {
        document.removeEventListener('keydown', escapeHandler);
        escapeHandler = null;
    }
    modal?.classList.add('hidden');
    root?.replaceChildren();
    const cbs = activeCallbacks;
    activeCallbacks = null;
    activeState = null;
    if (!opts.silent) cbs?.onCancel?.();
}

/** @deprecated Use openAiSetupWizardModal — kept for any stray imports. */
export function mountAiSetupWizard(_root, callbacks = {}) {
    openAiSetupWizardModal(callbacks);
}

function dismissWizard() {
    const cbs = activeCallbacks;
    closeAiSetupWizardModal({ silent: true });
    cbs?.onCancel?.();
}

function finishConnected() {
    const cbs = activeCallbacks;
    closeAiSetupWizardModal({ silent: true });
    cbs?.onConnected?.();
}

/**
 * Best-effort unload of the previously connected local model before switching.
 * Skips when never connected, not local, or the next selection is the same local model.
 * @param {{ providerId: string, model: string, baseUrl?: string }} next
 */
async function unloadPreviousLocalModelBestEffort(next) {
    if (!getAiConnected()) return;

    const prevProviderId = getAiProvider();
    const prevProvider = getProvider(prevProviderId);
    const prevBase =
        getAiBaseUrl() || prevProvider?.defaultBaseUrl || OLLAMA_DEFAULT_BASE;
    if (resolveProviderClass(prevProviderId, prevBase) !== 'local' || !prevProvider?.supportsUnload) {
        return;
    }

    const prevModel = String(getAiModel(prevProviderId) || prevProvider?.defaultModel || '').trim();
    if (!prevModel) return;

    const nextClass = resolveProviderClass(next.providerId, next.baseUrl);
    const nextModel = String(next.model || '').trim();
    if (nextClass === 'local' && nextModel && nextModel === prevModel) return;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12000);
    try {
        await unloadOllamaModel(
            { baseUrl: prevBase, model: prevModel },
            { signal: controller.signal }
        );
    } catch {
        /* Do not block reconnect if Ollama is slow or already free. */
    } finally {
        clearTimeout(timer);
    }
}

function createInitialState(callbacks = {}) {
    const initialProvider =
        callbacks.initialProviderId && getProvider(callbacks.initialProviderId)
            ? callbacks.initialProviderId
            : getAiProvider();
    const path = resolveProviderClass(initialProvider) === 'local' ? 'local' : 'cloud';
    const localRamTier = /** @type {'light'|'quality'} */ ('light');
    let modelId = pickInitialModel(initialProvider);
    if (path === 'local' && initialProvider === 'ollama') {
        modelId = ollamaModelForRamTier(localRamTier);
    }
    const provider = getProvider(initialProvider);
    const initialKey = getAiApiKey(initialProvider) || '';
    const step =
        callbacks.initialStep === 1 || callbacks.initialStep === 2 || callbacks.initialStep === 3
            ? callbacks.initialStep
            : 1;
    const oauthStatus = callbacks.oauthStatus || '';
    return {
        step,
        path,
        providerId: initialProvider,
        modelId,
        customModel: '',
        apiKeyDraft: initialKey,
        /** @type {Record<string, string>} In-wizard key drafts scoped per provider. */
        apiKeyDrafts: { [initialProvider]: initialKey },
        /** Whether the API key field is revealed (eye toggle). */
        apiKeyVisible: false,
        // Never seed local with a leftover cloud base URL (e.g. Gemini v1beta).
        // Other AI provider: saved custom URL wins only when custom provider was previously saved; otherwise blank.
        baseUrlDraft:
            path === 'local'
                ? provider?.defaultBaseUrl || LMSTUDIO_DEFAULT_BASE
                : provider?.id === 'openai_compatible'
                  ? (getAiProvider() === 'openai_compatible' ? getAiBaseUrl() : '') || provider.defaultBaseUrl || ''
                  : provider?.defaultBaseUrl || '',
        remember: true,
        cloudAck: getAiCloudAcknowledged(),
        /** @type {'light'|'quality'} */ localRamTier,
        showGetKey: false,
        oauthStatus,
        oauthWaiting: false,
        openRouterCapOpen: false,
        openRouterManualOpen: oauthStatus === 'failed' || !canUseOpenRouterOAuth(),
        liveModels: /** @type {string[]} */ ([]),
        /** Local Step 2/3: unknown | ok | empty | offline */
        localReachability: /** @type {'unknown'|'ok'|'empty'|'offline'} */ ('unknown'),
        listingModels: step === 3,
        doctorSteps: /** @type {import('../core/ai/connectionDoctor.js').ConnectionDoctorStep[]} */ ([]),
        probing: false,
        lastError: oauthStatus === 'failed' ? t('ai_wizard_openrouter_oauth_failed') : '',
        /** @type {string} */ lastErrorCode: ''
    };
}

/**
 * True when `draft` is clearly another provider’s key (saved or in-wizard).
 * Used to recover from a stale-DOM sync that copied the previous provider’s paste.
 * @param {ReturnType<typeof createInitialState>} state
 * @param {string} providerId
 * @param {string} draft
 * @returns {boolean}
 */
function isForeignProviderKeyDraft(state, providerId, draft) {
    const value = String(draft || '');
    if (!value) return false;
    for (const id of AI_PROVIDER_OPTIONS) {
        if (id === providerId) continue;
        if ((state.apiKeyDrafts?.[id] || '') === value) return true;
        if ((getAiApiKey(id) || '') === value) return true;
    }
    return false;
}

/**
 * Keep the current provider’s unsaved key draft when leaving that provider.
 * @param {ReturnType<typeof createInitialState>} state
 */
function stashApiKeyDraft(state) {
    if (!state.providerId) return;
    if (!state.apiKeyDrafts) state.apiKeyDrafts = {};
    state.apiKeyDrafts[state.providerId] = state.apiKeyDraft || '';
}

/**
 * Load the draft for a provider: wizard map first, else stored session/local key.
 * Empty drafts are preserved (do not fall back to another provider’s paste).
 * @param {ReturnType<typeof createInitialState>} state
 * @param {string} providerId
 */
function loadApiKeyDraft(state, providerId) {
    if (!state.apiKeyDrafts) state.apiKeyDrafts = {};
    const stored = getAiApiKey(providerId) || '';
    if (Object.prototype.hasOwnProperty.call(state.apiKeyDrafts, providerId)) {
        let draft = state.apiKeyDrafts[providerId] || '';
        if (draft && draft !== stored && isForeignProviderKeyDraft(state, providerId, draft)) {
            draft = stored;
            state.apiKeyDrafts[providerId] = stored;
        }
        state.apiKeyDraft = draft;
        return;
    }
    state.apiKeyDraft = stored;
    state.apiKeyDrafts[providerId] = stored;
}

/**
 * API base for wizard probes. Local/Ollama always uses loopback; curated cloud
 * providers use their own default (ignore stale URLs from another provider).
 * @param {ReturnType<typeof createInitialState>} state
 * @param {import('../core/ai/providers/types.js').AiProviderDefinition | null | undefined} provider
 * @returns {string}
 */
function resolveWizardBaseUrl(state, provider) {
    if (!provider) return '';
    if (provider.id === 'openai_compatible') {
        return String(state.baseUrlDraft || provider.defaultBaseUrl || '').trim();
    }
    if (state.path === 'local' || provider.id === 'ollama' || provider.id === 'lmstudio') {
        return provider.defaultBaseUrl || (provider.id === 'lmstudio' ? LMSTUDIO_DEFAULT_BASE : OLLAMA_DEFAULT_BASE);
    }
    return provider.defaultBaseUrl || '';
}

/**
 * @param {{ skipDraftSync?: boolean }} [options]
 * When `skipDraftSync` is set, the caller already synced (and may have changed
 * providerId). Re-reading the still-mounted key field would attribute the old
 * provider’s paste to the new provider.
 */
function renderWizard(options = {}) {
    const root = document.getElementById('ai-setup-wizard-root');
    const state = activeState;
    if (!root || !state) return;

    if (!options.skipDraftSync) {
        syncDraftFromDom(state);
    }

    root.replaceChildren();
    root.appendChild(buildWizardDom(state));

    queueMicrotask(() => {
        if (typeof document === 'undefined' || activeState !== state) return;
        if (state.step === 1) {
            const modal = document.getElementById('aiSetupWizardModal');
            if (modal && !modal.contains(document.activeElement)) {
                document.querySelector('#ai-setup-wizard-root .ai-path-card.is-selected')?.focus();
            }
        }
        if (state.step === 2) {
            const provider = getProvider(state.providerId);
            if (provider?.requiresApiKey) {
                if (provider.id === 'openrouter' && !state.openRouterManualOpen) {
                    document.getElementById('ai-wizard-openrouter-oauth-btn')?.focus();
                } else {
                    document.getElementById('ai-wizard-api-key')?.focus();
                }
            }
            if (state.path === 'local' && state.localReachability === 'unknown') {
                void prefetchLocalReachabilityForStep2(state);
            }
        }
    });
}

/**
 * Capture typed fields into the in-memory draft before a re-render or step change.
 * @param {ReturnType<typeof createInitialState>} state
 */
function syncDraftFromDom(state) {
    const keyInput = document.getElementById('ai-wizard-api-key');
    if (keyInput instanceof HTMLInputElement) {
        state.apiKeyDraft = keyInput.value;
        if (state.providerId) {
            if (!state.apiKeyDrafts) state.apiKeyDrafts = {};
            state.apiKeyDrafts[state.providerId] = keyInput.value;
        }
    }

    const baseInput = document.getElementById('ai-wizard-base-url');
    if (baseInput instanceof HTMLInputElement) state.baseUrlDraft = baseInput.value;

    const remember = document.getElementById('ai-wizard-remember');
    if (remember instanceof HTMLInputElement) state.remember = remember.checked;

    const cloudAck = document.getElementById('ai-wizard-cloud-ack');
    if (cloudAck instanceof HTMLInputElement) state.cloudAck = cloudAck.checked;

    const custom = document.getElementById('ai-wizard-model-custom');
    if (custom instanceof HTMLInputElement) state.customModel = custom.value;
}

/**
 * Local Step 2 may advance only when Ollama answered on loopback
 * (with or without models installed yet).
 * @param {ReturnType<typeof createInitialState>} state
 * @returns {boolean}
 */
function localStep2CanContinue(state) {
    if (state.providerId === 'lmstudio') {
        return state.localReachability === 'ok';
    }
    return state.localReachability === 'ok' || state.localReachability === 'empty';
}

/**
 * Lightweight Step 2 check: is Ollama reachable on loopback?
 * @param {ReturnType<typeof createInitialState>} state
 */
async function prefetchLocalReachabilityForStep2(state) {
    if (state.path !== 'local' || state.step !== 2) return;
    const provider = getProvider(state.providerId);
    if (!provider?.listModels) return;

    const fetchGen = ++liveModelsFetchGen;
    try {
        const models = await provider.listModels(
            {
                apiKey: '',
                baseUrl: provider.defaultBaseUrl || '',
                model: state.modelId
            },
            {}
        );
        if (fetchGen !== liveModelsFetchGen || activeState !== state || state.step !== 2) return;
        state.liveModels = Array.isArray(models) ? models : [];
        state.localReachability = state.liveModels.length ? 'ok' : 'empty';
        renderWizard();
    } catch {
        if (fetchGen !== liveModelsFetchGen || activeState !== state || state.step !== 2) return;
        state.localReachability = 'offline';
        renderWizard();
    }
}

/**
 * Re-runs the Step 2 Ollama reachability probe (e.g. after the user opens the app).
 * @param {ReturnType<typeof createInitialState>} state
 */
function recheckLocalReachabilityOnStep2(state) {
    if (state.path !== 'local' || state.step !== 2) return;
    liveModelsFetchGen += 1;
    state.listingModels = false;
    state.localReachability = 'unknown';
    state.liveModels = [];
    state.lastError = '';
    renderWizard();
}

/**
 * @param {string} providerId
 * @returns {string}
 */
function pickInitialModel(providerId) {
    const stored = normalizeModelId(getAiModel(providerId));
    if (stored && stored !== CUSTOM_MODEL_VALUE) return stored;
    return getRecommendedModelId(providerId);
}

/**
 * Fetches the provider's live model list for Step 3 (cloud + local).
 * Curated options stay visible; live ids merge in when the request returns.
 * @param {ReturnType<typeof createInitialState>} state
 */
async function prefetchLiveModelsForStep3(state) {
    const provider = getProvider(state.providerId);
    if (!provider?.listModels) {
        state.listingModels = false;
        return;
    }

    const apiKey = String(state.apiKeyDraft || '').trim();
    if (provider.requiresApiKey && !apiKey) {
        state.listingModels = false;
        return;
    }

    const baseUrl = resolveWizardBaseUrl(state, provider);
    if (provider.id === 'openai_compatible' && !String(baseUrl).trim()) {
        state.listingModels = false;
        return;
    }

    const fetchGen = ++liveModelsFetchGen;
    state.listingModels = true;
    /** @type {'unknown'|'ok'|'empty'|'offline'} */
    const priorLocalReach = state.localReachability;
    // Keep a known ready/empty state while re-listing so Test tips stay accurate.
    if (
        state.path === 'local' &&
        priorLocalReach !== 'ok' &&
        priorLocalReach !== 'empty'
    ) {
        state.localReachability = 'unknown';
    }

    try {
        const models = await provider.listModels(
            {
                apiKey,
                baseUrl,
                model:
                    state.modelId === CUSTOM_MODEL_VALUE
                        ? String(state.customModel || '').trim()
                        : state.modelId
            },
            {}
        );
        if (fetchGen !== liveModelsFetchGen || activeState !== state) return;

        state.liveModels = Array.isArray(models) ? models : [];
        if (state.path === 'local') {
            state.localReachability = state.liveModels.length ? 'ok' : 'empty';
        }
        const promoted = promoteListedModelSelection(
            state.providerId,
            state.liveModels,
            state.modelId,
            state.customModel
        );
        state.modelId = promoted.modelId;
        state.customModel = promoted.customModel;
        if (state.modelId !== CUSTOM_MODEL_VALUE) {
            const resolved = resolveModelAfterProbe(
                state.providerId,
                state.modelId,
                state.liveModels
            );
            if (resolved) {
                state.modelId = resolved;
                state.customModel = '';
            }
        }
        state.listingModels = false;
        renderWizard();
    } catch {
        if (fetchGen !== liveModelsFetchGen || activeState !== state) return;
        state.listingModels = false;
        if (state.path === 'local') {
            // Keep a recent good Step 2 result if this fetch failed transiently.
            state.localReachability =
                priorLocalReach === 'ok' || priorLocalReach === 'empty'
                    ? priorLocalReach
                    : 'offline';
        }
        renderWizard();
    }
}

/**
 * @param {ReturnType<typeof createInitialState>} state
 */
async function handleTestConnection(state) {
    syncDraftFromDom(state);
    const provider = getProvider(state.providerId);
    if (!provider) return;

    const apiKey = state.apiKeyDraft || '';
    const baseUrl = resolveWizardBaseUrl(state, provider);
    const remember = state.remember;
    const customInput = state.customModel;

    let model =
        state.modelId === CUSTOM_MODEL_VALUE
            ? String(customInput || '').trim()
            : state.modelId;
    if (!model) model = getRecommendedModelId(state.providerId);

    const providerClass = resolveProviderClass(state.providerId, baseUrl);

    if (state.modelId === CUSTOM_MODEL_VALUE && !String(customInput || '').trim()) {
        state.lastError = t('ai_wizard_custom_model_required');
        state.lastErrorCode = '';
        renderWizard();
        return;
    }

    state.probing = true;
    state.lastError = '';
    state.lastErrorCode = '';
    renderWizard();

    const priorReach = state.localReachability;
    const priorModels = Array.isArray(state.liveModels) ? state.liveModels.slice() : [];

    const result = await runConnectionDoctor({
        providerId: state.providerId,
        apiKey,
        baseUrl,
        model,
        preferredModel: model
    });

    if (!activeState) return;

    state.probing = false;
    state.doctorSteps = [];
    const probeModels = result.probe?.models;
    state.liveModels =
        Array.isArray(probeModels) && probeModels.length ? probeModels : priorModels;

    if (!result.ok) {
        const errCode = mapWizardFailCode(state.path, result.probe, {
            priorReach,
            priorModels
        });
        state.lastErrorCode = errCode;
        // Truthy flag for fail UI; Rafa tip carries the human message (no technical dump).
        state.lastError = result.probe?.error?.message || t('ai_wizard_connection_failed');
        if (state.path === 'local') {
            if (errCode === 'model') {
                state.localReachability = state.liveModels.length ? 'ok' : 'empty';
            } else if (errCode === 'load' || errCode === 'cors') {
                state.localReachability = 'ok';
            } else {
                state.localReachability = 'offline';
            }
        }
        renderWizard();
        return;
    }

    model = resolveModelAfterProbe(state.providerId, model, state.liveModels);

    const nextBaseUrl =
        state.path === 'local' || provider.id === 'ollama' || provider.id === 'lmstudio'
            ? provider.defaultBaseUrl || (provider.id === 'lmstudio' ? LMSTUDIO_DEFAULT_BASE : OLLAMA_DEFAULT_BASE)
            : baseUrl || provider.defaultBaseUrl;

    // Free RAM from the previous local model before switching (E2B→E4B or local→cloud).
    await unloadPreviousLocalModelBestEffort({
        providerId: state.providerId,
        model,
        baseUrl: nextBaseUrl
    });
    if (!activeState) return;

    setAiProvider(state.providerId);
    setAiModel(model, state.providerId);
    setAiBaseUrl(nextBaseUrl);
    if (provider.requiresApiKey) {
        setAiApiKey(apiKey, { remember, providerId: state.providerId });
    } else if (remember !== getAiApiKeyRemember()) {
        setAiApiKeyRemember(remember);
    }
    if (providerClass === 'cloud') setAiCloudAcknowledged(true);
    setAiConnected(true);

    const skippedNewer = newerDefaultSkippedOnConnect(
        state.providerId,
        model,
        state.liveModels
    );
    if (skippedNewer) {
        dismissNewerModelHint(
            skippedNewer.providerId,
            skippedNewer.currentId,
            skippedNewer.recommendedId
        );
    }

    finishConnected();
}

/**
 * @param {ReturnType<typeof createInitialState>} state
 * @returns {DocumentFragment}
 */
function buildWizardDom(state) {
    const frag = document.createDocumentFragment();

    const header = el('div', 'ai-wizard-modal-header');
    const headerMain = el('div', 'ai-wizard-modal-header-main');
    const title = el('h2', '', stepTitle(state));
    title.id = 'aiSetupWizardTitle';
    headerMain.appendChild(title);
    headerMain.appendChild(
        el(
            'p',
            'ai-wizard-step-indicator',
            t('ai_wizard_step_indicator')
                .replace('{current}', String(state.step))
                .replace('{total}', '3')
        )
    );
    header.appendChild(headerMain);

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.id = 'ai-wizard-close-btn';
    closeBtn.className = 'btn-modal-close';
    closeBtn.textContent = '×';
    closeBtn.setAttribute('aria-label', t('close_btn'));
    closeBtn.disabled = Boolean(state.probing);
    closeBtn.addEventListener('click', () => dismissWizard());
    header.appendChild(closeBtn);

    frag.appendChild(header);

    const body = el('div', 'ai-wizard-modal-body');
    if (state.step === 1) body.appendChild(buildStep1(state));
    else if (state.step === 2) body.appendChild(buildStep2(state));
    else body.appendChild(buildStep3(state));
    frag.appendChild(body);

    frag.appendChild(buildFooter(state));
    return frag;
}

/** @param {ReturnType<typeof createInitialState>} state */
function stepTitle(state) {
    if (state.step === 1) {
        return getAiConnected() && activeCallbacks?.manageConnection
            ? t('ai_wizard_step1_title_change')
            : t('ai_wizard_step1_title');
    }
    if (state.step === 2) {
        return state.path === 'local' ? t('ai_wizard_step2_title_local') : t('ai_wizard_step2_title_cloud');
    }
    return t('ai_wizard_step3_title');
}

/** @param {ReturnType<typeof createInitialState>} state */
function buildStep1(state) {
    const wrap = el('div', 'ai-wizard-step');

    if (getAiConnected() && activeCallbacks?.manageConnection) {
        wrap.appendChild(buildManageConnectionStrip(state));
    }

    const pathRow = el('div', 'ai-wizard-paths');
    pathRow.appendChild(
        buildPathCard({
            id: 'cloud',
            selected: state.path === 'cloud',
            title: t('ai_wizard_path_cloud_title'),
            bullets: [
                t('ai_wizard_path_cloud_bullet_setup'),
                t('ai_wizard_path_cloud_bullet_speed'),
                t('ai_wizard_path_cloud_bullet_privacy'),
                t('ai_wizard_path_cloud_bullet_cost')
            ],
            pose: 'pablo_explicando',
            flipX: true,
            onClick: () => {
                syncDraftFromDom(state);
                applyPath(state, 'cloud');
                renderWizard({ skipDraftSync: true });
            }
        })
    );
    pathRow.appendChild(
        buildPathCard({
            id: 'local',
            selected: state.path === 'local',
            title: t('ai_wizard_path_local_title'),
            bullets: [
                t('ai_wizard_path_local_bullet_privacy'),
                t('ai_wizard_path_local_bullet_cost'),
                t('ai_wizard_path_local_bullet_speed'),
                t('ai_wizard_path_local_bullet_setup')
            ],
            pose: 'rafa_explicando',
            flipX: false,
            onClick: () => {
                syncDraftFromDom(state);
                applyPath(state, 'local');
                renderWizard({ skipDraftSync: true });
            }
        })
    );
    wrap.appendChild(pathRow);
    return wrap;
}

/**
 * Quiet manage strip when opening Change while already connected.
 * @param {ReturnType<typeof createInitialState>} state
 * @returns {HTMLElement}
 */
function buildManageConnectionStrip(state) {
    const strip = el('section', 'ai-wizard-manage');
    strip.setAttribute('aria-label', t('ai_wizard_manage_aria'));

    const providerId = getAiProvider();
    const provider = getProvider(providerId);
    const providerClass = resolveProviderClass(providerId, getAiBaseUrl());
    const isLocal = providerClass === 'local';
    const modelId = getAiModel() || provider?.defaultModel || '';
    const modelLabel = getShortModelLabel(providerId, modelId, t) || modelId;
    const providerVendorLabel = getShortProviderLabel(providerId, t);
    const pathKey = isLocal ? 'ai_status_path_local' : 'ai_status_path_cloud';

    strip.appendChild(el('p', 'ai-wizard-manage-label', t('ai_wizard_manage_title')));

    const row = el('div', 'ai-wizard-manage-row');

    const summary = el('div', 'ai-wizard-manage-summary');
    summary.append(
        el('span', 'ai-status-path', t(pathKey)),
        el('span', 'ai-status-path-sep', '·'),
        el('span', 'ai-status-vendor', providerVendorLabel),
        el('span', 'ai-status-path-sep', '·'),
        el('span', 'ai-wizard-manage-model', modelLabel)
    );
    row.appendChild(summary);

    const actions = el('div', 'ai-wizard-manage-actions');
    const manage = activeCallbacks?.manageConnection;

    if (isLocal && provider?.supportsUnload && !getAiLocalModelUnloaded() && manage?.onUnload) {
        const unload = document.createElement('button');
        unload.type = 'button';
        unload.className = 'btn-secondary ai-wizard-manage-btn';
        unload.textContent = t('ai_status_unload');
        unload.setAttribute('data-tooltip', t('ai_status_unload_hint'));
        unload.disabled = Boolean(state.probing);
        unload.addEventListener('click', async () => {
            unload.disabled = true;
            try {
                await manage.onUnload?.();
            } finally {
                if (activeState) renderWizard({ skipDraftSync: true });
            }
        });
        actions.appendChild(unload);
    }

    if (manage?.onDisconnect) {
        const disconnect = document.createElement('button');
        disconnect.type = 'button';
        disconnect.className = 'btn-secondary ai-wizard-manage-btn ai-wizard-manage-btn--danger';
        disconnect.textContent = t('ai_status_disconnect');
        disconnect.setAttribute('data-tooltip', t('ai_status_disconnect_hint'));
        disconnect.disabled = Boolean(state.probing);
        disconnect.addEventListener('click', async () => {
            disconnect.disabled = true;
            try {
                await manage.onDisconnect?.();
            } finally {
                // Disconnect closes the wizard; only re-render if still open.
                if (activeState && getAiConnected()) {
                    renderWizard({ skipDraftSync: true });
                }
            }
        });
        actions.appendChild(disconnect);
    }

    if (actions.childElementCount) row.appendChild(actions);
    strip.appendChild(row);

    if (isLocal && getAiLocalModelUnloaded()) {
        strip.appendChild(el('p', 'ai-wizard-manage-hint', t('ai_status_unloaded_hint')));
    }

    return strip;
}

/**
 * @param {ReturnType<typeof createInitialState>} state
 * @param {'cloud'|'local'} path
 */
function applyPath(state, path) {
    if (state.path === path) return;
    stashApiKeyDraft(state);
    state.path = path;
    const first = path === 'local' ? listLocalProviders()[0] : listCloudProviders()[0];
    if (first) {
        state.providerId = first.id;
        state.modelId =
            path === 'local'
                ? first.id === 'ollama'
                    ? ollamaModelForRamTier(state.localRamTier || 'light')
                    : ''
                : getRecommendedModelId(first.id);
        loadApiKeyDraft(state, first.id);
        state.apiKeyVisible = false;
        state.baseUrlDraft =
            path === 'local'
                ? first.defaultBaseUrl || LMSTUDIO_DEFAULT_BASE
                : first.id === 'openai_compatible'
                  ? (getAiProvider() === 'openai_compatible' ? getAiBaseUrl() : '') || first.defaultBaseUrl || ''
                  : first.defaultBaseUrl || '';
    }
    state.customModel = '';
    state.oauthStatus = '';
    state.openRouterCapOpen = false;
    state.openRouterManualOpen = !canUseOpenRouterOAuth();
    state.liveModels = [];
    state.doctorSteps = [];
    state.lastError = '';
    state.lastErrorCode = '';
    state.localReachability = 'unknown';
    state.showGetKey = false;
}

/** Local AI cannot run on a phone or tablet, so the install steps are replaced by a short note. */
function buildHandheldLocalNote() {
    const wrap = el('div', 'brand-tip-block ai-wizard-host-tip ai-wizard-host-tip--dense');
    const group = el('div', 'brand-tip-group brand-tip-group--horizontal');
    const bubble = el('div', 'brand-tip-bubble ai-wizard-guide-bubble');
    bubble.appendChild(el('p', 'ai-wizard-guide-lead', t('ai_wizard_guide_local_handheld')));
    group.appendChild(bubble);
    wrap.appendChild(group);
    return wrap;
}

/** @param {ReturnType<typeof createInitialState>} state */
function buildStep2(state) {
    const wrap = el('div', 'ai-wizard-step');
    const providers = state.path === 'local' ? listLocalProviders() : listCloudProviders();
    const provider = getProvider(state.providerId) || providers[0];

    const form = el('div', 'ai-wizard-form');

    if (state.path === 'local') {
        if (isHandheldDevice()) {
            form.appendChild(buildHandheldLocalNote());
            wrap.appendChild(form);
            return wrap;
        }
        if (!provider || (provider.id !== 'lmstudio' && provider.id !== 'ollama')) {
            state.providerId = listLocalProviders()[0]?.id || 'lmstudio';
        }
        const activeLocal = getProvider(state.providerId);
        form.appendChild(buildLocalAppChooser(state));
        if (state.providerId === 'lmstudio') {
            form.appendChild(buildLmStudioProviderGuide(state, activeLocal));
        } else {
            form.appendChild(buildLocalProviderGuide(state, activeLocal));
        }
        wrap.appendChild(form);
        return wrap;
    }

    form.appendChild(
        labeledSelect({
            id: 'ai-wizard-provider',
            label: t('ai_wizard_provider_label'),
            value: state.providerId,
            options: buildProviderOptions(state.path, state.providerId),
            onChange: (id) => {
                syncDraftFromDom(state);
                stashApiKeyDraft(state);
                state.providerId = id;
                state.modelId = getRecommendedModelId(id);
                state.customModel = '';
                loadApiKeyDraft(state, id);
                state.apiKeyVisible = false;
                state.oauthStatus = '';
                state.openRouterManualOpen = !canUseOpenRouterOAuth();
                const nextProvider = getProvider(id);
                // Prefer a saved Other URL only when openai_compatible was saved; otherwise provider default.
                state.baseUrlDraft =
                    id === 'openai_compatible'
                        ? (getAiProvider() === 'openai_compatible' ? getAiBaseUrl() : '') || nextProvider?.defaultBaseUrl || ''
                        : nextProvider?.defaultBaseUrl || '';
                state.liveModels = [];
                state.doctorSteps = [];
                state.lastError = '';
                state.lastErrorCode = '';
                renderWizard({ skipDraftSync: true });
            }
        })
    );

    if (provider?.id === 'openrouter') {
        form.appendChild(buildOpenRouterStep2Section(state, provider));
    } else if (provider?.requiresApiKey) {
        if (provider.id === 'openai_compatible') {
            form.appendChild(
                fieldText(
                    'ai-wizard-base-url',
                    t('ai_wizard_base_url_label'),
                    state.baseUrlDraft || '',
                    'url',
                    null,
                    t('ai_wizard_base_url_placeholder')
                )
            );
            form.appendChild(help(t('ai_wizard_base_url_hint')));
        }
        form.appendChild(
            fieldText(
                'ai-wizard-api-key',
                t('ai_wizard_key_label'),
                state.apiKeyDraft,
                'secret',
                null,
                t('ai_wizard_key_placeholder'),
                {
                    revealed: Boolean(state.apiKeyVisible),
                    onRevealChange: (revealed) => {
                        state.apiKeyVisible = revealed;
                    }
                }
            )
        );
        form.appendChild(help(t('ai_wizard_cloud_confidentiality')));
        form.appendChild(buildCloudProviderGuide(provider));
    }

    wrap.appendChild(form);
    return wrap;
}

/**
 * Step 2 OpenRouter: 1-click PKCE sign-in, honest free-tier privacy notice,
 * collapsible 50->1,000 cap note, and collapsible manual API key fallback.
 * @param {ReturnType<typeof createInitialState>} state
 * @param {import('../core/ai/providers/types.js').AiProviderDefinition} provider
 */
function buildOpenRouterStep2Section(state, provider) {
    const section = el('div', 'ai-wizard-openrouter-step2');
    const hasKey = Boolean(String(state.apiKeyDraft || '').trim());
    const oauthSupported = canUseOpenRouterOAuth();

    const oauthBox = el('div', 'ai-wizard-oauth-box');
    if (oauthSupported) {
        const oauthBtn = document.createElement('button');
        oauthBtn.type = 'button';
        oauthBtn.id = 'ai-wizard-openrouter-oauth-btn';
        oauthBtn.className = hasKey
            ? 'btn-secondary ai-wizard-oauth-btn'
            : 'btn-modal-primary ai-wizard-oauth-btn';
        oauthBtn.textContent = state.oauthWaiting
            ? t('ai_wizard_openrouter_oauth_waiting')
            : t('ai_wizard_openrouter_oauth_cta');
        oauthBtn.disabled = Boolean(state.probing || state.oauthWaiting);
        oauthBtn.addEventListener('click', async () => {
            syncDraftFromDom(state);
            state.oauthWaiting = true;
            state.lastError = '';
            document.querySelector('#ai-setup-wizard-root .ai-wizard-footer-error')?.remove();
            oauthBtn.disabled = true;
            oauthBtn.textContent = t('ai_wizard_openrouter_oauth_waiting');
            const projectId = getState('currentProjectId');
            try {
                cancelOAuthPopup?.();
                cancelOAuthPopup = null;
                const handle = await startOpenRouterOAuthPopup({
                    remember: state.remember,
                    returnProjectId: projectId ?? null,
                    onBeforeRedirect: async () => {
                        if (!projectId) return;
                        try {
                            const { flushPendingEditorSaves } = await import('./editor.js');
                            await flushPendingEditorSaves();
                            const { saveProjectWorkingCopy } = await import('../core/projectStore.js');
                            await saveProjectWorkingCopy(projectId);
                        } catch {
                            /* Best-effort flush before same-tab fallback redirect. */
                        }
                    },
                    onComplete: (result) => {
                        cancelOAuthPopup = null;
                        if (activeState !== state) return;
                        state.oauthWaiting = false;
                        if (result.ok) {
                            const wasConnectedOpenRouter = getAiConnected() && getAiProvider() === 'openrouter';
                            setAiProvider('openrouter');
                            setAiApiKey(result.apiKey, {
                                remember: result.remember,
                                providerId: 'openrouter'
                            });
                            if (!wasConnectedOpenRouter || !getAiModel('openrouter')) {
                                setAiModel('openrouter/free', 'openrouter');
                            }
                            state.providerId = 'openrouter';
                            state.apiKeyDraft = result.apiKey;
                            state.apiKeyDrafts = {
                                ...(state.apiKeyDrafts || {}),
                                openrouter: result.apiKey
                            };
                            state.modelId = getAiModel('openrouter') || 'openrouter/free';
                            state.customModel = '';
                            state.oauthStatus = 'ok';
                            state.step = 3;
                            state.listingModels = true;
                            state.liveModels = [];
                            state.lastError = '';
                            renderWizard({ skipDraftSync: true });
                            void prefetchLiveModelsForStep3(state);
                            return;
                        }
                        state.oauthStatus = 'failed';
                        state.lastError = t('ai_wizard_openrouter_oauth_failed');
                        state.openRouterManualOpen = true;
                        renderWizard({ skipDraftSync: true });
                    },
                    onCancel: () => {
                        cancelOAuthPopup = null;
                        if (activeState !== state || !state.oauthWaiting) return;
                        state.oauthWaiting = false;
                        renderWizard({ skipDraftSync: true });
                    }
                });
                if (handle.mode === 'popup') {
                    cancelOAuthPopup = handle.cancel || null;
                }
            } catch (error) {
                cancelOAuthPopup = null;
                state.oauthWaiting = false;
                state.lastError =
                    (error instanceof Error && error.message) || t('ai_wizard_openrouter_oauth_failed');
                renderWizard({ skipDraftSync: true });
            }
        });
        oauthBox.appendChild(oauthBtn);
        if (hasKey) {
            oauthBox.appendChild(
                el('p', 'ai-wizard-oauth-status', t('ai_wizard_openrouter_key_present'))
            );
        } else {
            oauthBox.appendChild(help(t('ai_wizard_openrouter_oauth_hint')));
        }
    } else {
        oauthBox.appendChild(help(t('ai_wizard_openrouter_oauth_offline_note')));
    }
    section.appendChild(oauthBox);

    const privacy = el('div', 'ai-wizard-privacy-callout');
    privacy.setAttribute('role', 'note');
    privacy.appendChild(el('p', 'ai-wizard-privacy-title', t('ai_wizard_openrouter_privacy_title')));
    privacy.appendChild(el('p', 'ai-wizard-privacy-body', t('ai_wizard_openrouter_privacy_body')));
    const privacyLink = document.createElement('a');
    privacyLink.className = 'ai-wizard-guide-link';
    privacyLink.href = provider.privacyUrl || OPENROUTER_PRIVACY_URL;
    privacyLink.target = '_blank';
    privacyLink.rel = 'noopener noreferrer';
    privacyLink.textContent = t('ai_wizard_get_key_openrouter_privacy_link');
    privacy.appendChild(privacyLink);
    section.appendChild(privacy);

    const capDetails = document.createElement('details');
    capDetails.className = 'ai-wizard-details';
    capDetails.open = Boolean(state.openRouterCapOpen);
    capDetails.addEventListener('toggle', () => {
        state.openRouterCapOpen = capDetails.open;
    });
    const capSummary = document.createElement('summary');
    capSummary.textContent = t('ai_wizard_openrouter_free_cap_summary');
    capDetails.appendChild(capSummary);
    const capBody = el('div', 'ai-wizard-details-content');
    capBody.appendChild(el('p', 'ai-wizard-details-body', t('ai_wizard_openrouter_free_cap_body')));
    capDetails.appendChild(capBody);
    section.appendChild(capDetails);

    const manualDetails = document.createElement('details');
    manualDetails.className = 'ai-wizard-details';
    manualDetails.open = Boolean(state.openRouterManualOpen);
    manualDetails.addEventListener('toggle', () => {
        state.openRouterManualOpen = manualDetails.open;
        const nextBtn = document.querySelector('#ai-setup-wizard-root [data-wizard-next="true"]');
        if (nextBtn instanceof HTMLButtonElement && state.providerId === 'openrouter') {
            const hasKeyNow = Boolean(String(state.apiKeyDraft || '').trim());
            const shouldDisable =
                state.probing || (canUseOpenRouterOAuth() && !hasKeyNow && !manualDetails.open);
            nextBtn.disabled = shouldDisable;
        }
    });
    const manualSummary = document.createElement('summary');
    manualSummary.textContent = t('ai_wizard_openrouter_manual_toggle');
    manualDetails.appendChild(manualSummary);
    const manualBody = el('div', 'ai-wizard-details-content');
    manualBody.appendChild(
        fieldText(
            'ai-wizard-api-key',
            t('ai_wizard_key_label'),
            state.apiKeyDraft,
            'secret',
            null,
            t('ai_wizard_key_placeholder'),
            {
                revealed: Boolean(state.apiKeyVisible),
                onRevealChange: (revealed) => {
                    state.apiKeyVisible = revealed;
                }
            }
        )
    );
    const keysLink = document.createElement('a');
    keysLink.className = 'ai-wizard-guide-link';
    keysLink.href = provider.docsUrl || OPENROUTER_KEYS_URL;
    keysLink.target = '_blank';
    keysLink.rel = 'noopener noreferrer';
    keysLink.textContent = t('ai_wizard_get_key_openrouter_link');
    manualBody.appendChild(keysLink);
    manualDetails.appendChild(manualBody);
    section.appendChild(manualDetails);

    return section;
}

/** @param {ReturnType<typeof createInitialState>} state */
function buildStep3(state) {
    const wrap = el('div', 'ai-wizard-step');
    const form = el('div', 'ai-wizard-form');

    if (state.providerId === 'openrouter' && state.oauthStatus === 'ok') {
        const banner = el('div', 'ai-wizard-oauth-status', t('ai_wizard_openrouter_oauth_ready'));
        banner.setAttribute('role', 'status');
        form.appendChild(banner);
    }

    form.appendChild(buildModelFields(state));
    wrap.appendChild(form);

    if (state.lastError) {
        const failKey =
            state.path === 'local'
                ? localFailBubbleKey(state.lastErrorCode, state.providerId)
                : 'ai_wizard_fail_human_cloud';
        const showPull =
            state.path === 'local' &&
            state.providerId === 'ollama' &&
            state.lastErrorCode === 'model';
        wrap.appendChild(
            buildFailCallout(
                state.path === 'local' ? 'rafa_explicando' : 'pablo_explicando',
                failKey,
                showPull ? localPullCommand(state) : '',
                state.path !== 'local'
            )
        );
    } else {
        const tipKey =
            state.path === 'local'
                ? localStep3TipKey(state)
                : 'ai_wizard_step3_host_tip_cloud';
        const tip = buildHostTip(
            state.path === 'local' ? 'rafa_explicando' : 'pablo_explicando',
            tipKey,
            state.path !== 'local'
        );
        wrap.appendChild(tip);
        if (
            state.path === 'local' &&
            state.providerId === 'ollama' &&
            state.localReachability === 'empty'
        ) {
            wrap.appendChild(buildPullCommandRow(localPullCommand(state)));
        }
    }

    return wrap;
}

/**
 * Maps probe failure to wizard tip buckets: offline | model | load | cors.
 * Never says "Ollama not running" if Step 2 already proved it was up.
 * @param {'cloud'|'local'} path
 * @param {import('../core/ai/providers/types.js').AiProbeResult | null | undefined} probe
 * @param {{ priorReach?: string, priorModels?: string[] }} [ctx]
 * @returns {string}
 */
function mapWizardFailCode(path, probe, ctx = {}) {
    if (path !== 'local') return probe?.error?.code || '';

    const stage = probe?.stage || '';
    const code = probe?.error?.code || '';
    const probeModels = Array.isArray(probe?.models) ? probe.models : [];
    const priorModels = Array.isArray(ctx.priorModels) ? ctx.priorModels : [];
    const knewReachable =
        ctx.priorReach === 'ok' ||
        ctx.priorReach === 'empty' ||
        priorModels.length > 0 ||
        probeModels.length > 0;

    if (stage === 'model' || code === 'model') return 'model';
    if (stage === 'chat') {
        return code === 'cors' ? 'cors' : 'load';
    }
    // tags failed (or unknown stage): do not contradict a recent ready check
    if (knewReachable) {
        return code === 'cors' ? 'cors' : 'load';
    }
    return 'offline';
}

/**
 * @param {string} [errorCode]
 * @param {string} [providerId]
 * @returns {string}
 */
function localFailBubbleKey(errorCode, providerId = 'ollama') {
    if (providerId === 'lmstudio') {
        if (errorCode === 'model') return 'ai_wizard_fail_human_lmstudio_no_model';
        if (errorCode === 'load') return 'ai_wizard_fail_human_lmstudio_load';
        if (errorCode === 'cors') return 'ai_wizard_fail_human_lmstudio_cors';
        return 'ai_wizard_fail_human_lmstudio_offline';
    }
    if (errorCode === 'model') return 'ai_wizard_fail_human_local_no_model';
    if (errorCode === 'load') return 'ai_wizard_fail_human_local_load';
    if (errorCode === 'cors') return 'ai_wizard_fail_human_local_cors';
    return 'ai_wizard_fail_human_local_offline';
}

/**
 * @param {ReturnType<typeof createInitialState>} state
 * @returns {string}
 */
function localStep3TipKey(state) {
    if (state.providerId === 'lmstudio') {
        if (state.localReachability === 'offline') return 'ai_wizard_fail_human_lmstudio_offline';
        if (state.localReachability === 'empty') return 'ai_wizard_fail_human_lmstudio_no_model';
        return 'ai_wizard_step3_host_tip_lmstudio';
    }
    if (state.localReachability === 'offline') return 'ai_wizard_step3_host_tip_local_offline';
    if (state.localReachability === 'empty') return 'ai_wizard_step3_host_tip_local_no_model';
    return 'ai_wizard_step3_host_tip_local';
}

/**
 * Local app picker on Step 2: LM Studio (primary desktop) vs Ollama.
 * @param {ReturnType<typeof createInitialState>} state
 * @returns {HTMLElement}
 */
function buildLocalAppChooser(state) {
    const fieldset = document.createElement('fieldset');
    fieldset.className = 'ai-wizard-ram-chooser ai-wizard-local-app-chooser';
    const legend = document.createElement('legend');
    legend.textContent = t('ai_wizard_local_app_label');
    fieldset.appendChild(legend);

    /** @type {{ id: 'lmstudio'|'ollama', labelKey: string }[]} */
    const options = [
        { id: 'lmstudio', labelKey: 'ai_wizard_local_app_lmstudio' },
        { id: 'ollama', labelKey: 'ai_wizard_local_app_ollama' }
    ];

    for (const opt of options) {
        const selected = state.providerId === opt.id;
        const label = document.createElement('label');
        label.className = `ai-wizard-ram-option${selected ? ' is-selected' : ''}`;
        const input = document.createElement('input');
        input.type = 'radio';
        input.name = 'ai-wizard-local-app';
        input.value = opt.id;
        input.checked = selected;
        input.addEventListener('change', () => {
            if (!input.checked || state.providerId === opt.id) return;
            syncDraftFromDom(state);
            liveModelsFetchGen += 1;
            state.providerId = opt.id;
            const nextProvider = getProvider(opt.id);
            state.baseUrlDraft =
                nextProvider?.defaultBaseUrl ||
                (opt.id === 'lmstudio' ? LMSTUDIO_DEFAULT_BASE : OLLAMA_DEFAULT_BASE);
            state.modelId =
                opt.id === 'ollama' ? ollamaModelForRamTier(state.localRamTier || 'light') : '';
            state.customModel = '';
            state.liveModels = [];
            state.localReachability = 'unknown';
            state.lastError = '';
            state.lastErrorCode = '';
            renderWizard({ skipDraftSync: true });
        });
        label.appendChild(input);
        label.appendChild(el('span', 'ai-wizard-ram-option-text', t(opt.labelKey)));
        fieldset.appendChild(label);
    }

    return fieldset;
}

/**
 * Formatted available-model count with proper singular/plural EN/ES forms.
 * @param {number} count
 * @returns {string}
 */
function formatLocalAvailableModelsCount(count) {
    return tp('ai_wizard_guide_local_ready_models_count', count);
}

/**
 * Visual guide for LM Studio on Step 2 (zero terminal commands).
 * @param {ReturnType<typeof createInitialState>} state
 * @param {import('../core/ai/providers/types.js').AiProviderDefinition | null | undefined} provider
 * @returns {HTMLElement}
 */
function buildLmStudioProviderGuide(state, provider) {
    const wrap = el('div', 'brand-tip-block ai-wizard-host-tip ai-wizard-host-tip--dense');
    const group = el('div', 'brand-tip-group brand-tip-group--horizontal');
    const reach = state.localReachability || 'unknown';

    const bubble = el('div', 'brand-tip-bubble ai-wizard-guide-bubble');

    if (reach === 'ok') {
        bubble.appendChild(
            el(
                'p',
                'ai-wizard-guide-lead ai-wizard-guide-lead--ready',
                t('ai_wizard_guide_lmstudio_lead_ready')
            )
        );
        const points = el('ul', 'ai-wizard-guide-steps ai-wizard-guide-ready-points');
        const modelCount = Array.isArray(state.liveModels) ? state.liveModels.length : 0;
        if (modelCount > 0) {
            points.appendChild(el('li', '', formatLocalAvailableModelsCount(modelCount)));
        }
        points.appendChild(el('li', '', t('ai_wizard_guide_local_ready_next')));
        bubble.appendChild(points);
    } else if (reach === 'empty') {
        bubble.appendChild(el('p', 'ai-wizard-guide-lead', t('ai_wizard_guide_lmstudio_lead_empty')));
        const steps = el('ol', 'ai-wizard-guide-steps');
        steps.appendChild(el('li', '', t('ai_wizard_guide_lmstudio_empty_step1')));
        steps.appendChild(el('li', '', t('ai_wizard_guide_lmstudio_empty_step2')));
        steps.appendChild(el('li', '', t('ai_wizard_guide_lmstudio_empty_step3')));
        bubble.appendChild(steps);
    } else {
        bubble.appendChild(
            el(
                'p',
                'ai-wizard-guide-lead',
                reach === 'unknown'
                    ? t('ai_wizard_lmstudio_checking')
                    : t('ai_wizard_guide_lmstudio_lead_offline')
            )
        );
        if (reach === 'offline') {
            bubble.appendChild(el('p', 'ai-wizard-guide-web-why', t('ai_wizard_guide_lmstudio_why')));
            bubble.appendChild(
                el('p', 'ai-wizard-guide-how-header', t('ai_wizard_guide_local_how_header'))
            );
            const steps = el('ol', 'ai-wizard-guide-steps');
            const getLi = document.createElement('li');
            const getStrong = el('strong', 'ai-wizard-step-label', t('ai_wizard_guide_lmstudio_get_label'));
            getLi.append(getStrong, document.createTextNode(` ${t('ai_wizard_guide_lmstudio_get_before')}`));
            const link = document.createElement('a');
            link.className = 'ai-wizard-inline-download';
            link.href = provider?.docsUrl || LMSTUDIO_DOCS_URL;
            link.target = '_blank';
            link.rel = 'noopener noreferrer';
            link.textContent = t('ai_wizard_install_lmstudio_inline');
            getLi.append(link, document.createTextNode(t('ai_wizard_guide_lmstudio_get_after')));
            steps.appendChild(getLi);

            steps.appendChild(
                buildLabeledListItem(
                    t('ai_wizard_guide_lmstudio_model_label'),
                    t('ai_wizard_guide_lmstudio_model_body')
                )
            );
            steps.appendChild(
                buildLabeledListItem(
                    t('ai_wizard_guide_lmstudio_server_label'),
                    t('ai_wizard_guide_lmstudio_server_body')
                )
            );
            steps.appendChild(
                buildLabeledListItem(
                    t('ai_wizard_guide_local_web_check_label'),
                    t('ai_wizard_guide_local_web_check_again')
                )
            );
            bubble.appendChild(steps);

            if (isSafariBrowser() && isSecureHostedContext()) {
                bubble.appendChild(
                    el('p', 'ai-wizard-guide-web-browser-note', t('ai_wizard_guide_local_web_browser_note'))
                );
            }
        } else {
            const ctaWrap = el('div', 'ai-wizard-ollama-cta');
            const link = document.createElement('a');
            link.className = 'btn-secondary ai-wizard-guide-link';
            link.href = provider?.docsUrl || LMSTUDIO_DOCS_URL;
            link.target = '_blank';
            link.rel = 'noopener noreferrer';
            link.textContent = t('ai_wizard_install_lmstudio_inline');
            ctaWrap.appendChild(link);
            bubble.appendChild(ctaWrap);
        }
    }

    group.appendChild(bubble);
    wrap.appendChild(group);
    return wrap;
}

/**
 * Unified Rafa guide for local Step 2: reachability → open/download or pull model.
 * @param {ReturnType<typeof createInitialState>} state
 * @param {import('../core/ai/providers/types.js').AiProviderDefinition | null | undefined} provider
 */
function buildLocalProviderGuide(state, provider) {
    const wrap = el('div', 'brand-tip-block ai-wizard-host-tip ai-wizard-host-tip--dense');
    const group = el('div', 'brand-tip-group brand-tip-group--horizontal');
    const mac = isMacPlatform();
    const reach = state.localReachability || 'unknown';

    group.appendChild(
        createDecorativeCharacterImg('rafa_explicando', {
            // Rafa tip art already faces/points toward a right-side bubble; do not flip.
            className: 'brand-tip-img'
        })
    );

    const bubble = el('div', 'brand-tip-bubble ai-wizard-guide-bubble');

    if (reach === 'ok') {
        bubble.appendChild(
            el('p', 'ai-wizard-guide-lead ai-wizard-guide-lead--ready', t('ai_wizard_guide_local_lead_ready'))
        );
        const points = el('ul', 'ai-wizard-guide-steps ai-wizard-guide-ready-points');
        const modelCount = Array.isArray(state.liveModels) ? state.liveModels.length : 0;
        if (modelCount > 0) {
            points.appendChild(el('li', '', formatLocalAvailableModelsCount(modelCount)));
        }
        points.appendChild(el('li', '', t('ai_wizard_guide_local_ready_next')));
        bubble.appendChild(points);
    } else if (reach === 'empty') {
        bubble.appendChild(el('p', 'ai-wizard-guide-lead', t('ai_wizard_guide_local_lead_empty')));
        bubble.appendChild(buildLocalPullGuide(state, mac));
    } else {
        // offline or still checking: status only (cannot detect install-on-disk vs closed)
        const hostedWeb = isSecureHostedContext();
        bubble.appendChild(
            el(
                'p',
                'ai-wizard-guide-lead',
                reach === 'unknown'
                    ? t('ai_wizard_ollama_checking')
                    : hostedWeb
                      ? t('ai_wizard_guide_local_lead_offline_web')
                      : t('ai_wizard_guide_local_lead_offline')
            )
        );
        if (reach === 'offline') {
            if (hostedWeb) {
                bubble.appendChild(buildWebLocalOfflineGuide(provider, mac));
            } else {
                bubble.appendChild(el('p', 'ai-wizard-guide-how-header', t('ai_wizard_guide_local_how_header')));
                const steps = el('ol', 'ai-wizard-guide-steps');
                steps.appendChild(el('li', '', t('ai_wizard_guide_local_step1')));
                steps.appendChild(buildOfflineDownloadStep(provider));
                bubble.appendChild(steps);
            }
        } else {
            // Checking: optional download if they still need the app
            bubble.appendChild(buildOllamaInstallCta(provider));
        }
    }

    group.appendChild(bubble);
    wrap.appendChild(group);
    return wrap;
}

/**
 * Hosted HTTPS: calm permission recipe (OLLAMA_ORIGINS) so the website can reach loopback Ollama.
 * @param {import('../core/ai/providers/types.js').AiProviderDefinition | null | undefined} provider
 * @param {boolean} mac
 * @returns {HTMLElement}
 */
function buildWebLocalOfflineGuide(provider, mac) {
    const wrap = el('div', 'ai-wizard-web-offline-guide');
    wrap.appendChild(el('p', 'ai-wizard-guide-web-why', t('ai_wizard_guide_local_web_why')));
    wrap.appendChild(el('p', 'ai-wizard-guide-how-header', t('ai_wizard_guide_local_how_header')));

    const steps = el('ol', 'ai-wizard-guide-steps');
    steps.appendChild(buildWebGetOllamaStep(provider));

    const serveLi = buildLabeledListItem(
        t('ai_wizard_guide_local_web_serve_label'),
        mac ? t('ai_wizard_guide_local_web_serve_mac') : t('ai_wizard_guide_local_web_serve_win')
    );
    const serveBlock = el('div', 'ai-wizard-pull-guide ai-wizard-web-serve');
    const href = typeof location !== 'undefined' ? location.href : '';
    // Terminal help first (open it), then the stop+serve command to paste.
    const terminalHelp = buildOpenTerminalHelp(mac);
    terminalHelp.classList.add('ai-wizard-open-terminal--before-cmd');
    serveBlock.appendChild(terminalHelp);
    serveBlock.appendChild(
        buildPullCommandRow(buildOllamaOriginsServeCommand(href, { windows: !mac }))
    );
    serveBlock.appendChild(
        el(
            'p',
            'ai-wizard-paste-hint',
            mac ? t('ai_wizard_web_serve_paste_hint_mac') : t('ai_wizard_web_serve_paste_hint_win')
        )
    );
    serveBlock.appendChild(
        el(
            'p',
            'ai-wizard-web-serve-busy-hint',
            mac ? t('ai_wizard_web_serve_busy_hint_mac') : t('ai_wizard_web_serve_busy_hint_win')
        )
    );
    serveLi.appendChild(serveBlock);
    steps.appendChild(serveLi);

    steps.appendChild(
        buildLabeledListItem(
            t('ai_wizard_guide_local_web_check_label'),
            t('ai_wizard_guide_local_web_check_again')
        )
    );
    wrap.appendChild(steps);

    if (isSafariBrowser()) {
        wrap.appendChild(el('p', 'ai-wizard-guide-web-browser-note', t('ai_wizard_guide_local_web_browser_note')));
    }

    return wrap;
}

/**
 * @param {string} label
 * @param {string} body
 * @returns {HTMLLIElement}
 */
function buildLabeledListItem(label, body) {
    const li = document.createElement('li');
    const strong = document.createElement('strong');
    strong.className = 'ai-wizard-step-label';
    strong.textContent = label;
    li.appendChild(strong);
    li.appendChild(document.createTextNode(` ${body}`));
    return li;
}

/**
 * Web offline step 1: Get Ollama + download link.
 * @param {import('../core/ai/providers/types.js').AiProviderDefinition | null | undefined} provider
 * @returns {HTMLLIElement}
 */
function buildWebGetOllamaStep(provider) {
    const li = document.createElement('li');
    const strong = document.createElement('strong');
    strong.className = 'ai-wizard-step-label';
    strong.textContent = t('ai_wizard_guide_local_web_get_label');
    li.appendChild(strong);
    li.appendChild(document.createTextNode(` ${t('ai_wizard_guide_local_web_get_before')}`));
    const link = document.createElement('a');
    link.className = 'ai-wizard-inline-download';
    link.href = provider?.docsUrl || 'https://ollama.com/download';
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.textContent = t('ai_wizard_install_local_inline');
    li.appendChild(link);
    li.appendChild(document.createTextNode(t('ai_wizard_guide_local_web_get_after')));
    return li;
}

/**
 * Offline step 2: inline Download Ollama link (no separate bottom CTA).
 * @param {import('../core/ai/providers/types.js').AiProviderDefinition | null | undefined} provider
 * @returns {HTMLLIElement}
 */
function buildOfflineDownloadStep(provider) {
    const li = document.createElement('li');
    li.appendChild(document.createTextNode(t('ai_wizard_guide_local_step2_before')));
    const link = document.createElement('a');
    link.className = 'ai-wizard-inline-download';
    link.href = provider?.docsUrl || 'https://ollama.com/download';
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.textContent = t('ai_wizard_install_local_inline');
    li.appendChild(link);
    li.appendChild(document.createTextNode(t('ai_wizard_guide_local_step2_after')));
    return li;
}

/**
 * Empty (running, no models): pick model → command → paste + Terminal help.
 * @param {ReturnType<typeof createInitialState>} state
 * @param {boolean} mac
 * @returns {HTMLElement}
 */
function buildLocalPullGuide(state, mac) {
    const wrap = el('div', 'ai-wizard-pull-guide');
    wrap.appendChild(buildLocalModelPickChooser(state));
    wrap.appendChild(
        el(
            'p',
            'ai-wizard-pull-run-label',
            mac ? t('ai_wizard_pull_run_label_mac') : t('ai_wizard_pull_run_label_win')
        )
    );
    wrap.appendChild(buildPullCommandRow(localPullCommand(state)));
    const after = el('div', 'ai-wizard-pull-after');
    after.appendChild(
        el(
            'p',
            'ai-wizard-paste-hint',
            mac ? t('ai_wizard_paste_hint_mac') : t('ai_wizard_paste_hint_win')
        )
    );
    after.appendChild(buildOpenTerminalHelp(mac));
    wrap.appendChild(after);
    return wrap;
}

/**
 * Download link when still checking for Ollama.
 * @param {import('../core/ai/providers/types.js').AiProviderDefinition | null | undefined} provider
 * @returns {HTMLElement}
 */
function buildOllamaInstallCta(provider) {
    const docsUrl = provider?.docsUrl || 'https://ollama.com/download';
    const wrap = el('div', 'ai-wizard-ollama-cta');
    const link = document.createElement('a');
    link.className = 'btn-secondary ai-wizard-guide-link';
    link.href = docsUrl;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.textContent = t('ai_wizard_install_local_link');
    wrap.appendChild(link);
    return wrap;
}

/**
 * @param {ReturnType<typeof createInitialState>} state
 * @returns {string}
 */
function localPullCommand(state) {
    return ollamaPullCommand(ollamaModelForRamTier(state.localRamTier || 'light'));
}

/**
 * E2B vs E4B pick before showing the pull command (offline / empty only).
 * @param {ReturnType<typeof createInitialState>} state
 * @returns {HTMLElement}
 */
function buildLocalModelPickChooser(state) {
    const fieldset = document.createElement('fieldset');
    fieldset.className = 'ai-wizard-ram-chooser';
    const legend = document.createElement('legend');
    legend.textContent = t('ai_wizard_local_ram_label');
    fieldset.appendChild(legend);

    /** @type {{ value: 'light'|'quality', labelKey: string }[]} */
    const options = [
        { value: 'light', labelKey: 'ai_wizard_local_ram_light' },
        { value: 'quality', labelKey: 'ai_wizard_local_ram_quality' }
    ];

    for (const opt of options) {
        const selected = (state.localRamTier || 'light') === opt.value;
        const label = document.createElement('label');
        label.className = `ai-wizard-ram-option${selected ? ' is-selected' : ''}`;
        const input = document.createElement('input');
        input.type = 'radio';
        input.name = 'ai-wizard-local-ram';
        input.value = opt.value;
        input.checked = selected;
        input.addEventListener('change', () => {
            if (!input.checked) return;
            state.localRamTier = opt.value;
            state.modelId = ollamaModelForRamTier(opt.value);
            state.customModel = '';
            renderWizard();
        });
        label.appendChild(input);
        const text = el('span', 'ai-wizard-ram-option-text', t(opt.labelKey));
        label.appendChild(text);
        fieldset.appendChild(label);
    }

    return fieldset;
}

/**
 * OS-specific “how do I open Terminal?” as a standard Traduversia tooltip (hover/focus).
 * @param {boolean} mac
 * @returns {HTMLElement}
 */
function buildOpenTerminalHelp(mac) {
    const wrap = el('div', 'ai-wizard-open-terminal');
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'ai-wizard-open-terminal-toggle';
    const label = mac
        ? t('ai_wizard_open_terminal_toggle_mac')
        : t('ai_wizard_open_terminal_toggle_win');
    const tip = mac ? t('ai_wizard_open_terminal_mac') : t('ai_wizard_open_terminal_win');
    btn.textContent = label;
    btn.setAttribute('data-tooltip', tip);
    btn.setAttribute('aria-label', `${label}. ${tip}`);
    wrap.appendChild(btn);
    return wrap;
}

/**
 * Monospace pull command + one-click Copy (friendly for non-technical users).
 * @param {string} command
 * @returns {HTMLElement}
 */
function buildPullCommandRow(command) {
    const row = el('div', 'ai-wizard-pull-row');
    const code = el('code', 'ai-wizard-pull-code', command);
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'btn-secondary ai-wizard-copy-btn';
    btn.textContent = t('ai_wizard_copy_command');
    btn.setAttribute('aria-label', t('ai_wizard_copy_command_aria'));
    btn.addEventListener('click', () => {
        void copyTextToClipboard(command, btn);
    });
    row.appendChild(code);
    row.appendChild(btn);
    return row;
}

/**
 * @param {string} text
 * @param {HTMLButtonElement} [feedbackBtn]
 * @returns {Promise<boolean>}
 */
async function copyTextToClipboard(text, feedbackBtn) {
    try {
        if (navigator.clipboard?.writeText) {
            await navigator.clipboard.writeText(text);
        } else {
            const area = document.createElement('textarea');
            area.value = text;
            area.setAttribute('readonly', '');
            area.style.position = 'fixed';
            area.style.left = '-9999px';
            document.body.appendChild(area);
            area.select();
            document.execCommand('copy');
            area.remove();
        }
        if (feedbackBtn) {
            const original = t('ai_wizard_copy_command');
            const originalAria = t('ai_wizard_copy_command_aria');
            feedbackBtn.classList.add('is-copied');
            feedbackBtn.textContent = t('ai_wizard_copied_button');
            feedbackBtn.setAttribute('aria-label', t('ai_wizard_copied_toast'));
            feedbackBtn.disabled = true;
            window.setTimeout(() => {
                feedbackBtn.classList.remove('is-copied');
                feedbackBtn.textContent = original;
                feedbackBtn.setAttribute('aria-label', originalAria);
                feedbackBtn.disabled = false;
            }, 2000);
        }
        return true;
    } catch {
        setInlineNotice(
            document.getElementById('ai-setup-wizard-root'),
            t('ai_wizard_copy_failed_toast')
        );
        return false;
    }
}

/**
 * Unified Pablo guide for cloud Step 2: what a key is, how to get it, privacy.
 * @param {import('../core/ai/providers/types.js').AiProviderDefinition} provider
 */
function buildCloudProviderGuide(provider) {
    const wrap = el('div', 'brand-tip-block ai-wizard-host-tip');
    const group = el('div', 'brand-tip-group brand-tip-group--horizontal');

    group.appendChild(
        createDecorativeCharacterImg('pablo_explicando', {
            className: 'brand-tip-img brand-tip-img--face-end',
            width: 160,
            height: 280
        })
    );

    const bubble = el('div', 'brand-tip-bubble ai-wizard-guide-bubble');
    bubble.appendChild(el('p', 'ai-wizard-guide-lead', t('ai_wizard_guide_what_is_key')));
    if (provider.id === 'gemini' || provider.id === 'openai_compatible') {
        bubble.appendChild(el('p', 'ai-wizard-guide-web-why', t('ai_wizard_cloud_free_key_note')));
    }
    bubble.appendChild(el('p', 'ai-wizard-guide-how-header', t('ai_wizard_guide_how_header')));

    const steps = el('ol', 'ai-wizard-guide-steps');
    const prefix = getKeyGuidePrefix(provider.id);
    for (let i = 1; i <= 3; i++) {
        const li = document.createElement('li');
        li.textContent = t(`${prefix}_step${i}`);
        steps.appendChild(li);
    }
    bubble.appendChild(steps);

    if (provider.docsUrl) {
        const link = document.createElement('a');
        link.className = 'btn-secondary ai-wizard-guide-link';
        link.href = provider.docsUrl;
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        link.textContent = t(getKeyLinkKey(provider.id));
        bubble.appendChild(link);
    }

    group.appendChild(bubble);
    wrap.appendChild(group);
    return wrap;
}

/** @param {ReturnType<typeof createInitialState>} state */
function buildFooter(state) {
    const actions = el('div', 'modal-actions ai-wizard-modal-actions');

    const cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.className = 'btn-modal-neutral';
    cancel.textContent = t('cancel_button');
    cancel.disabled = state.probing;
    cancel.addEventListener('click', () => dismissWizard());
    actions.appendChild(cancel);

    const end = el('div', 'ai-wizard-modal-actions-end');

    if (state.lastError && state.step === 2) {
        end.appendChild(el('p', 'ai-wizard-footer-error', state.lastError));
    }

    if (state.probing) {
        end.appendChild(el('p', 'ai-wizard-footer-hint', t('ai_wizard_testing_hint')));
    }

    const buttonRow = el('div', 'ai-wizard-modal-actions-end-row');

    if (state.step > 1) {
        const back = document.createElement('button');
        back.type = 'button';
        back.className = 'btn-modal-neutral';
        back.textContent = t('ai_wizard_back');
        back.disabled = state.probing;
        back.addEventListener('click', () => {
            syncDraftFromDom(state);
            state.step -= 1;
            state.lastError = '';
            // Re-check Ollama when returning to Step 2 so a flaky Step 3 fetch
            // does not stick as "offline" / install UI.
            if (state.step === 2 && state.path === 'local') {
                liveModelsFetchGen += 1;
                state.listingModels = false;
                state.localReachability = 'unknown';
            }
            renderWizard();
        });
        buttonRow.appendChild(back);
    }

    if (state.step < 3) {
        const localNeedsRecheck =
            state.step === 2 &&
            state.path === 'local' &&
            (state.localReachability === 'offline' ||
                (state.providerId === 'lmstudio' && state.localReachability === 'empty'));
        const localBlocked =
            state.step === 2 && state.path === 'local' && !localStep2CanContinue(state);

        if (localNeedsRecheck) {
            if (state.providerId !== 'lmstudio' && !isSecureHostedContext()) {
                end.appendChild(el('p', 'ai-wizard-footer-hint', t('ai_wizard_local_check_hint')));
            }
            const checkAgain = document.createElement('button');
            checkAgain.type = 'button';
            checkAgain.className = 'btn-modal-primary';
            checkAgain.textContent = t('ai_wizard_check_again');
            checkAgain.disabled = state.probing;
            checkAgain.addEventListener('click', () => {
                recheckLocalReachabilityOnStep2(state);
            });
            buttonRow.appendChild(checkAgain);
        } else {
            const isOpenRouterWithoutKey =
                state.step === 2 &&
                state.providerId === 'openrouter' &&
                canUseOpenRouterOAuth() &&
                !String(state.apiKeyDraft || '').trim();
            const openRouterNeedsChoice = isOpenRouterWithoutKey && !state.openRouterManualOpen;
            const next = document.createElement('button');
            next.type = 'button';
            next.dataset.wizardNext = 'true';
            next.className = isOpenRouterWithoutKey ? 'btn-modal-neutral' : 'btn-modal-primary';
            next.textContent = t('ai_wizard_continue');
            next.disabled = state.probing || localBlocked || openRouterNeedsChoice;
            next.addEventListener('click', () => {
                syncDraftFromDom(state);
                if (state.step === 2) {
                    const provider = getProvider(state.providerId);
                    if (provider?.requiresApiKey && !String(state.apiKeyDraft || '').trim()) {
                        state.lastError = t('ai_wizard_api_key_required');
                        if (provider.id === 'openrouter') {
                            state.openRouterManualOpen = true;
                        }
                        renderWizard();
                        queueMicrotask(() => document.getElementById('ai-wizard-api-key')?.focus());
                        return;
                    }
                    if (
                        provider?.id === 'openai_compatible' &&
                        !String(state.baseUrlDraft || '').trim()
                    ) {
                        state.lastError = t('ai_wizard_base_url_required');
                        renderWizard();
                        queueMicrotask(() => document.getElementById('ai-wizard-base-url')?.focus());
                        return;
                    }
                    if (state.path === 'local' && !localStep2CanContinue(state)) {
                        return;
                    }
                }
                state.lastError = '';
                state.step += 1;
                if (state.step === 3) {
                    state.listingModels = true;
                    if (state.path !== 'local') state.liveModels = [];
                    if (state.path === 'local') {
                        if (state.providerId === 'lmstudio') {
                            const firstLive = Array.isArray(state.liveModels)
                                ? state.liveModels[0]
                                : '';
                            if (!state.modelId || state.modelId === CUSTOM_MODEL_VALUE) {
                                state.modelId = firstLive || '';
                            } else if (firstLive && !state.liveModels.includes(state.modelId)) {
                                state.modelId = firstLive;
                            }
                        } else {
                            state.modelId = ollamaModelForRamTier(state.localRamTier || 'light');
                        }
                        state.customModel = '';
                    }
                    renderWizard();
                    void prefetchLiveModelsForStep3(state);
                    return;
                }
                if (state.step === 2 && state.path === 'local') {
                    state.localReachability = 'unknown';
                }
                renderWizard();
            });
            buttonRow.appendChild(next);
        }
    } else {
        const localOfflineOnStep3 =
            state.path === 'local' &&
            (state.localReachability === 'offline' || state.localReachability === 'unknown');
        const testBtn = document.createElement('button');
        testBtn.type = 'button';
        testBtn.className = 'btn-modal-primary';
        testBtn.textContent = state.probing ? t('ai_wizard_testing') : t('ai_wizard_test_connection');
        testBtn.disabled = state.probing || localOfflineOnStep3;
        testBtn.addEventListener('click', () => {
            if (
                state.path === 'local' &&
                (state.localReachability === 'offline' || state.localReachability === 'unknown')
            ) {
                return;
            }
            void handleTestConnection(state);
        });
        buttonRow.appendChild(testBtn);
    }

    end.appendChild(buttonRow);
    actions.appendChild(end);
    return actions;
}

function buildProviderOptions(path, selectedId) {
    const providers = path === 'local' ? listLocalProviders() : listCloudProviders();
    const options = providers.map((p) => ({
        value: p.id,
        label: providerOptionLabel(p)
    }));
    if (path === 'cloud') {
        const compat = getProvider('openai_compatible');
        options.push({
            value: 'openai_compatible',
            label: compat ? providerOptionLabel(compat) : t('ai_provider_openai_compatible')
        });
    }
    if (selectedId && !options.some((o) => o.value === selectedId)) {
        const p = getProvider(selectedId);
        if (p) options.unshift({ value: p.id, label: providerOptionLabel(p) });
    }
    return options;
}

/**
 * @param {import('../core/ai/providers/types.js').AiProviderDefinition} provider
 */
function providerOptionLabel(provider) {
    const optionKey = `ai_wizard_provider_option_${provider.id}`;
    const labeled = t(optionKey);
    if (labeled && labeled !== optionKey) return labeled;
    return t(provider.displayNameKey) || provider.displayName;
}

/** @param {string} providerId */
function getKeyGuidePrefix(providerId) {
    if (
        providerId === 'gemini' ||
        providerId === 'openai' ||
        providerId === 'anthropic' ||
        providerId === 'openai_compatible'
    ) {
        return `ai_wizard_get_key_${providerId}`;
    }
    return 'ai_wizard_get_key_generic';
}

/** @param {string} providerId */
function getKeyLinkKey(providerId) {
    if (providerId === 'gemini') return 'ai_wizard_get_key_gemini_link';
    if (providerId === 'openai') return 'ai_wizard_get_key_openai_link';
    if (providerId === 'anthropic') return 'ai_wizard_get_key_anthropic_link';
    if (providerId === 'openai_compatible') return 'ai_wizard_get_key_openai_compatible_link';
    return 'ai_wizard_get_key_generic_link';
}

/** @param {ReturnType<typeof createInitialState>} state */
function buildModelFields(state) {
    const wrap = el('div', 'ai-wizard-model-block');
    const promoted = promoteListedModelSelection(
        state.providerId,
        state.liveModels,
        state.modelId,
        state.customModel
    );
    state.modelId = promoted.modelId;
    state.customModel = promoted.customModel;

    const pin = state.modelId === CUSTOM_MODEL_VALUE ? '' : state.modelId;
    const options = buildModelSelectOptions(state.providerId, state.liveModels, pin).map((m) => ({
        value: m.id,
        label: formatModelOptionLabel(m, t, state.providerId)
    }));

    wrap.appendChild(
        labeledSelect({
            id: 'ai-wizard-model',
            label: t('ai_wizard_model_label'),
            value: state.modelId,
            options,
            onChange: (value) => {
                syncDraftFromDom(state);
                state.modelId = value;
                if (value !== CUSTOM_MODEL_VALUE) state.customModel = '';
                renderWizard();
            }
        })
    );

    if (state.modelId === CUSTOM_MODEL_VALUE) {
        wrap.appendChild(
            fieldText(
                'ai-wizard-model-custom',
                t('ai_wizard_custom_model_label'),
                state.customModel || '',
                'text',
                null,
                t('ai_wizard_custom_model_hint')
            )
        );
    }

    if (state.listingModels) {
        const loadingKey =
            state.providerId === 'lmstudio'
                ? 'ai_wizard_models_loading_lmstudio'
                : state.path === 'local'
                  ? 'ai_wizard_models_loading_local'
                  : 'ai_wizard_models_loading';
        wrap.appendChild(help(t(loadingKey)));
    } else if (state.liveModels.length) {
        const listedKey =
            state.providerId === 'lmstudio'
                ? 'ai_wizard_models_from_lmstudio'
                : state.path === 'local'
                  ? 'ai_wizard_models_from_ollama'
                  : 'ai_wizard_models_from_provider';
        wrap.appendChild(help(t(listedKey)));
    }

    if (state.providerId === 'openrouter') {
        const selectedModel =
            state.modelId === CUSTOM_MODEL_VALUE ? String(state.customModel || '').trim() : state.modelId;
        if (selectedModel === 'openrouter/free' || /:free$/i.test(selectedModel)) {
            const note = el('div', 'ai-wizard-privacy-callout ai-wizard-privacy-callout--compact');
            note.setAttribute('role', 'note');
            note.appendChild(el('p', 'ai-wizard-privacy-body', t('ai_wizard_openrouter_step3_free_warn')));
            wrap.appendChild(note);
        }
    }

    return wrap;
}

function buildPathCard({ id, selected, title, bullets, pose, flipX, onClick }) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `ai-path-card${selected ? ' is-selected' : ''}`;
    btn.dataset.path = id;
    btn.setAttribute('aria-pressed', selected ? 'true' : 'false');
    if (selected) btn.setAttribute('data-initial-focus', '');
    btn.addEventListener('click', onClick);

    const layout = el('span', 'ai-path-card-layout');
    void pose;
    void flipX;

    const textCol = el('span', 'ai-path-card-text');
    textCol.appendChild(el('span', 'ai-path-card-title', title));

    if (bullets?.length) {
        const list = document.createElement('ul');
        list.className = 'ai-path-card-bullets';
        for (const text of bullets) {
            const item = document.createElement('li');
            item.textContent = text;
            list.appendChild(item);
        }
        textCol.appendChild(list);
    }

    layout.appendChild(textCol);
    btn.appendChild(layout);
    return btn;
}

/**
 * Step 2–3 host tip: speech-bubble pattern; full tip mascot size (same as path cards).
 * @param {import('./brandCharacters.js').BrandPose} pose
 * @param {string} bubbleKey
 * @param {boolean} [faceEnd] Flip so the character looks at the bubble (LTR).
 */
function buildHostTip(pose, bubbleKey, faceEnd = true) {
    return buildTipCharacterBlock({
        bubbleKey,
        pose,
        className: 'brand-tip-block ai-wizard-host-tip',
        layout: 'horizontal',
        characterSide: 'start',
        faceEnd
    });
}

/**
 * Step 3 fail: Rafa/Pablo tip + optional pull command (no technical dump).
 * @param {import('./brandCharacters.js').BrandPose} pose
 * @param {string} bubbleKey
 * @param {string} [pullCommand] When set, show pull + Copy under the tip.
 * @param {boolean} [faceEnd] Flip art toward a right-side bubble (Pablo only; Rafa stays unflipped).
 */
function buildFailCallout(pose, bubbleKey, pullCommand = '', faceEnd = true) {
    const wrap = el('div', 'ai-wizard-fail-wrap');
    wrap.appendChild(
        buildTipCharacterBlock({
            bubbleKey,
            pose,
            className: 'brand-tip-block ai-wizard-host-tip',
            layout: 'horizontal',
            characterSide: 'start',
            faceEnd
        })
    );
    if (pullCommand) wrap.appendChild(buildPullCommandRow(pullCommand));
    return wrap;
}

function labeledSelect({ id, label, hint, value, options, onChange }) {
    const wrap = el('div', 'settings-field');
    const labelRow = el('div', 'ai-field-label-row');
    const lab = el('label', '', label);
    lab.setAttribute('for', id);
    labelRow.appendChild(lab);
    if (hint) labelRow.appendChild(hintButton(hint));
    wrap.appendChild(labelRow);

    wrap.appendChild(
        createListPicker({
            id,
            value,
            options,
            ariaLabel: label,
            onChange,
            className: 'list-picker--wizard'
        })
    );
    return wrap;
}

/**
 * @param {string} id
 * @param {string} labelText
 * @param {string} value
 * @param {string} [type]
 * @param {HTMLElement|null} [hint]
 * @param {string} [placeholder]
 * @param {{ revealed?: boolean, onRevealChange?: (revealed: boolean) => void }} [secretOptions]
 */
function fieldText(id, labelText, value, type, hint, placeholder, secretOptions) {
    const wrap = el('div', 'settings-field');
    const labelRow = el('div', 'ai-field-label-row');
    const label = el('label', '', labelText);
    label.setAttribute('for', id);
    labelRow.appendChild(label);
    if (hint) labelRow.appendChild(hintButton(hint));
    wrap.appendChild(labelRow);

    const input = document.createElement('input');
    // API keys / secrets: avoid type=password so Chrome does not offer to save a login.
    const isSecret = type === 'secret' || type === 'password';
    input.type = isSecret ? 'text' : type || 'text';
    input.id = id;
    input.name = isSecret ? `lv-secret-${id}` : id;
    input.value = value || '';
    input.autocomplete = 'off';
    input.spellcheck = false;
    input.setAttribute('autocapitalize', 'off');
    input.setAttribute('autocorrect', 'off');
    if (isSecret) {
        input.classList.add('ai-secret-input');
        input.setAttribute('data-lpignore', 'true');
        input.setAttribute('data-1p-ignore', 'true');
        input.setAttribute('data-bwignore', 'true');
        input.setAttribute('data-form-type', 'other');
        input.setAttribute('role', 'textbox');
        const revealed = Boolean(secretOptions?.revealed);
        if (revealed) input.classList.add('is-revealed');

        const row = el('div', 'ai-secret-input-row');
        const toggle = document.createElement('button');
        toggle.type = 'button';
        toggle.className = 'ai-secret-toggle';
        toggle.setAttribute('aria-pressed', revealed ? 'true' : 'false');
        toggle.setAttribute(
            'aria-label',
            revealed ? t('ai_wizard_key_hide') : t('ai_wizard_key_show')
        );
        toggle.innerHTML = revealed ? EYE_OFF_ICON_SVG : EYE_ICON_SVG;
        toggle.addEventListener('click', (event) => {
            event.preventDefault();
            event.stopPropagation();
            const next = !input.classList.contains('is-revealed');
            input.classList.toggle('is-revealed', next);
            toggle.setAttribute('aria-pressed', next ? 'true' : 'false');
            toggle.setAttribute(
                'aria-label',
                next ? t('ai_wizard_key_hide') : t('ai_wizard_key_show')
            );
            toggle.innerHTML = next ? EYE_OFF_ICON_SVG : EYE_ICON_SVG;
            secretOptions?.onRevealChange?.(next);
        });
        row.append(input, toggle);
        wrap.appendChild(row);
        if (placeholder) input.placeholder = placeholder;
        return wrap;
    }
    if (placeholder) input.placeholder = placeholder;
    wrap.appendChild(input);
    return wrap;
}

function checkboxField(id, labelText, checked) {
    const wrap = el('div', 'settings-field ai-wizard-check');
    const label = document.createElement('label');
    label.className = 'filter-toggle';
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.id = id;
    input.checked = Boolean(checked);
    label.append(input, document.createTextNode(` ${labelText}`));
    wrap.appendChild(label);
    return wrap;
}

function hintButton(text) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'ai-hint-btn';
    btn.setAttribute('data-tooltip', text);
    btn.setAttribute('aria-label', text);
    btn.innerHTML = INFO_ICON_SVG;
    btn.addEventListener('click', (event) => {
        event.preventDefault();
        event.stopPropagation();
    });
    return btn;
}

function help(text) {
    return el('p', 'settings-help', text);
}

function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
}
