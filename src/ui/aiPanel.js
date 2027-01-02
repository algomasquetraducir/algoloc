// src/ui/aiPanel.js
// 100% local-first AI right-pane:
// - Disconnected: 1-click inline Browser AI (WebGPU) setup (E2B Fast / E4B Higher quality)
//   and quiet LM Studio entry under Advanced.
// - Connected: live RAM status (when active), project setup, pre-translate
//   (deep-reasoning toggle hidden on WebGPU), retry failed segments, and Voice card.

import { t, tp } from '../core/i18n.js';
import { getState } from '../core/state.js';
import { getDb } from '../core/db.js';
import { getDefaultLangPair } from '../core/langDefaults.js';
import {
    getAiBaseUrl,
    getAiCredentials,
    getAiModel,
    getAiProvider,
    getAiBatchDeepReasoning,
    setAiBatchDeepReasoning,
    setAiModel,
    setAiProvider,
    setAiConnected,
    isAiReady
} from '../core/aiSettings.js';
import { sendChat } from '../core/ai/providers/registry.js';
import {
    sampleDocumentForContextBrief,
    buildContextBriefPrompt,
    cleanContextBriefDraft,
    mergeContextBriefIntoNotes
} from '../core/ai/contextBrief.js';
import { getLocalAiServerLabel } from '../core/ai/providers/lmstudio.js';
import {
    WEBGPU_DEFAULT_MODEL,
    WEBGPU_MODELS,
    WEBGPU_ENGINE_STATE_EVENT,
    ensureWebGpuEngine,
    getWebGpuEngineState,
    getWebGpuModelSpec,
    unloadWebGpuEngine,
    listCachedWebGpuModels
} from '../core/ai/providers/webgpu.js';
import { detectWebGpuCapability, checkStorageQuotaForModel } from '../core/ai/webgpuSupport.js';
import {
    formatStorageBytes,
    LOCAL_STORAGE_CHANGED_EVENT
} from '../core/localModelStorage.js';
import { getFriendlyModelLabel, getShortProviderLabel } from '../core/ai/modelCatalog.js';
import {
    fetchProjectSegments,
    getProjectAiPreferences,
    patchProjectAiPreferences
} from '../core/projectStore.js';
import {
    startPretranslateJob,
    pausePretranslateJob,
    resumePretranslateJob,
    stopPretranslateJob,
    retryFailedPretranslateItems,
    getPretranslateProgressSnapshot,
    recoverAiJobOnLoad
} from '../core/ai/aiJobRunner.js';
import {
    subscribeAiJobLock,
    isCurrentAiJobLocked
} from '../core/ai/aiJobLockStore.js';
import { showAiInlineError } from './inlineNotice.js';
import { confirmAsync } from '../core/fileManager.js';
import { refreshAiJobLockUi } from './aiJobLockUi.js';
import {
    closeSuggestionBox,
    syncAiSuggestionTriggers,
    translateActiveSegmentWithAi as openSuggestionBox,
    applyAiCandidateAtIndex as applySuggestionAtIndex
} from './aiSuggestionBox.js';
import { openLmStudioModal } from './lmStudioModal.js';
import { el, createInfoHintButton, createAiBusySpinner } from './aiDomHelpers.js';
import { refreshEditorShortcutTooltips } from './shortcutTooltips.js';
import { isVoiceSupportedOrigin } from '../core/voice/voicePrefs.js';
import { hideTooltip } from './tooltip.js';
import { openBatchRewriteModal, isBatchRewriteRunning } from './batchRewriteModal.js';

const VOICE_TIP_DISMISSED_KEY = 'algoloc_ai_voice_tip_dismissed';

function isVoiceTipDismissed() {
    try {
        return typeof localStorage !== 'undefined' && localStorage.getItem(VOICE_TIP_DISMISSED_KEY) === '1';
    } catch {
        return false;
    }
}

function dismissVoiceTip() {
    try {
        if (typeof localStorage !== 'undefined') {
            localStorage.setItem(VOICE_TIP_DISMISSED_KEY, '1');
        }
    } catch {
        /* ignore private-mode storage restrictions */
    }
}

/** @type {import('../core/ai/aiProvenance.js').AiProjectPreferences} */
let prefsCache = {};
/** @type {string|null} */
let preservedProjectInstructions = null;
/** @type {number|null} */
let lastProjectId = null;

/** @type {import('../core/ai/webgpuSupport.js').WebGpuCapability|null} */
let cachedCapability = null;
/** @type {Set<string>} */
let cachedModelUrls = new Set();
let selectedWebGpuModel = WEBGPU_DEFAULT_MODEL;
let switchingModel = false;

/** @type {{ active: boolean, pct: number|null, phase: 'downloading'|'warming'|'initializing', error: string }} */
let downloadState = {
    active: false,
    pct: null,
    phase: 'downloading',
    error: ''
};
/** @type {AbortController|null} */
let downloadAbort = null;
let probeGen = 0;

/** @type {{ status: 'idle'|'loading'|'ready'|'error', draft: string, sampleCount: number, error: string }} */
let briefState = {
    status: 'idle',
    draft: '',
    sampleCount: 0,
    error: ''
};
/** @type {AbortController|null} */
let briefAbort = null;

function resetBriefState() {
    if (briefAbort) {
        briefAbort.abort();
        briefAbort = null;
    }
    briefState = { status: 'idle', draft: '', sampleCount: 0, error: '' };
}

/**
 * Refreshes the AI tab body from current connection + project state.
 */
export function refreshAiPanel() {
    const body = document.getElementById('ai-panel-body');
    if (!body) return;

    const currentProjectId = getState('currentProjectId') ?? null;
    if (currentProjectId !== lastProjectId) {
        preservedProjectInstructions = null;
        prefsCache = {};
        lastProjectId = currentProjectId;
        resetBriefState();
    } else {
        const existingNotes = document.getElementById('ai-project-instructions');
        if (existingNotes instanceof HTMLTextAreaElement) {
            preservedProjectInstructions = existingNotes.value;
            prefsCache = {
                ...prefsCache,
                projectInstructions: existingNotes.value
            };
        }
    }

    body.replaceChildren();
    body.removeAttribute('hidden');

    syncAiSuggestionTriggers(isAiReady());
    import('./qaPanel.js').then((mod) => mod.syncQaAiVisibility?.()).catch(() => {});
    refreshEditorShortcutTooltips();

    if (!isAiReady() || switchingModel) {
        body.appendChild(buildInlineSetup());
        void probeCapabilityAndCache();
        return;
    }

    body.appendChild(buildStatusBlock());

    const projectId = getState('currentProjectId');
    if (!projectId) {
        body.appendChild(buildEmptyFile());
        return;
    }

    body.appendChild(buildReadyBlock());
    void hydratePrefsAndContext();
    queueMicrotask(() => {
        void import('./editor.js').then(({ ensureFirstSegmentActive }) => {
            ensureFirstSegmentActive();
        });
    });
}

async function probeCapabilityAndCache() {
    const myGen = ++probeGen;
    const [cap, list] = await Promise.all([
        detectWebGpuCapability(),
        listCachedWebGpuModels()
    ]);
    if (myGen !== probeGen) return;
    cachedCapability = cap;
    cachedModelUrls = new Set(list.map((m) => String(m.url || m.key || '')));
    if (!isAiReady() || switchingModel) {
        updateSetupDynamicSections();
    }
}

function updateSetupDynamicSections() {
    const body = document.getElementById('ai-panel-body');
    if (!body || (isAiReady() && !switchingModel) || downloadState.active) return;
    const next = buildInlineSetup();
    body.replaceChildren(next);
}

/** Wires AI tab controls. */
export function initAiPanel() {
    const panel = document.getElementById('ai-panel');
    panel?.addEventListener('click', (event) => {
        const target = event.target;
        if (!(target instanceof Element)) return;

        if (target.closest('[data-ai-action="enable-webgpu"]')) {
            void handleDownloadAndEnable();
            return;
        }
        if (target.closest('[data-ai-action="cancel-download"]')) {
            downloadAbort?.abort();
            return;
        }
        if (target.closest('[data-ai-action="open-lmstudio"]')) {
            openLmStudioModal({
                onConnected: () => {
                    switchingModel = false;
                    refreshAiPanel();
                }
            });
            return;
        }
        if (target.closest('[data-ai-action="switch-model"]')) {
            selectedWebGpuModel = getAiModel('webgpu') || WEBGPU_DEFAULT_MODEL;
            switchingModel = true;
            downloadState.error = '';
            refreshAiPanel();
            return;
        }
        if (target.closest('[data-ai-action="cancel-switch"]')) {
            switchingModel = false;
            downloadState.error = '';
            refreshAiPanel();
            return;
        }
        if (target.closest('[data-ai-action="unload"]')) {
            void handleUnloadWebGpu();
            return;
        }
        if (target.closest('[data-ai-action="disconnect"]')) {
            void handleDisconnectAi();
            return;
        }
        if (target.closest('[data-ai-action="pretranslate"]')) {
            void handlePretranslateClick();
            return;
        }
        if (target.closest('[data-ai-action="batch-rewrite"]')) {
            openBatchRewriteModal();
            return;
        }
        if (target.closest('[data-ai-action="draft-brief"]')) {
            void handleDraftContextBrief();
            return;
        }
        if (target.closest('[data-ai-action="brief-cancel"]')) {
            resetBriefState();
            renderBriefHost();
            return;
        }
        if (target.closest('[data-ai-action="brief-discard"]')) {
            resetBriefState();
            renderBriefHost();
            return;
        }
        if (target.closest('[data-ai-action="brief-apply-replace"]')) {
            void applyContextBrief('replace');
            return;
        }
        if (target.closest('[data-ai-action="brief-apply-append"]')) {
            void applyContextBrief('append');
            return;
        }
        if (target.closest('[data-ai-action="job-pause"]')) {
            pausePretranslateJob();
            void refreshJobBlock();
            return;
        }
        if (target.closest('[data-ai-action="job-resume"]')) {
            void resumePretranslateJob().then(() => refreshJobBlock());
            return;
        }
        if (target.closest('[data-ai-action="job-stop"]')) {
            void handleStopJob();
            return;
        }
        if (target.closest('[data-ai-action="dismiss-voice-tip"]')) {
            dismissVoiceTip();
            hideTooltip();
            target.closest('.ai-voice-block')?.remove();
            return;
        }
        if (target.closest('[data-ai-action="job-retry"]')) {
            void retryFailedPretranslateItems().then((r) => {
                if (!r.ok) showAiInlineError(t(r.errorKey || 'ai_error_provider_failed'));
                void refreshJobBlock();
            });
        }
    });

    panel?.addEventListener('change', (event) => {
        const target = event.target;
        if (target instanceof HTMLInputElement && target.name === 'ai-webgpu-model') {
            selectedWebGpuModel = target.value;
            downloadState.error = '';
            updateEnableButtonLabel();
            panel.querySelectorAll('.ai-model-card').forEach((card) => {
                const input = card.querySelector('input[type="radio"]');
                card.classList.toggle('is-selected', Boolean(input instanceof HTMLInputElement && input.checked));
            });
        }
    });

    panel?.addEventListener('input', (event) => {
        const target = event.target;
        if (target instanceof HTMLTextAreaElement && target.id === 'ai-brief-preview') {
            briefState.draft = target.value;
        }
    });

    panel?.addEventListener('focusout', (event) => {
        const target = event.target;
        if (target instanceof HTMLTextAreaElement && target.id === 'ai-project-instructions') {
            void savePrefs({ projectInstructions: target.value });
        }
    });

    document.addEventListener(WEBGPU_ENGINE_STATE_EVENT, () => {
        if (isAiReady() && getAiProvider() === 'webgpu' && !switchingModel) {
            updateRamStateBadge();
        }
    });

    document.addEventListener(LOCAL_STORAGE_CHANGED_EVENT, () => {
        cachedModelUrls = new Set();
        refreshAiPanel();
    });

    subscribeAiJobLock(() => {
        void refreshJobBlock();
    });

    document.addEventListener('algoloc:batch-rewrite-state', () => {
        void refreshJobBlock();
    });

    void recoverAiJobOnLoad().then(() => {
        refreshAiPanel();
        void refreshAiJobLockUi();
    });

    refreshAiPanel();
}

/** Alias kept for older callers. */
export function refreshAiPanelSettings() {
    refreshAiPanel();
}

/** Kept for editor.js; segment assist lives in the suggestion box. */
export function refreshAiPanelForSegment() {
    /* no-op */
}

export async function translateActiveSegmentWithAi() {
    await openSuggestionBox();
}

/**
 * Applies the primary OK candidate from the open suggestion box.
 * @param {number} index
 * @returns {Promise<boolean>}
 */
export async function applyAiCandidateAtIndex(index) {
    return applySuggestionAtIndex(index);
}

function isModelCached(modelId) {
    const spec = getWebGpuModelSpec(modelId);
    for (const url of cachedModelUrls) {
        if (url === spec.url || url.includes(spec.url)) return true;
    }
    return false;
}

function isSelectedModelAlreadyActive() {
    return Boolean(
        switchingModel &&
        isAiReady() &&
        getAiProvider() === 'webgpu' &&
        getAiModel('webgpu') === selectedWebGpuModel
    );
}

function updateEnableButtonLabel() {
    const btn = document.getElementById('ai-webgpu-enable-btn');
    if (!(btn instanceof HTMLButtonElement)) return;
    btn.hidden = isSelectedModelAlreadyActive();
    btn.textContent = isModelCached(selectedWebGpuModel)
        ? t('ai_webgpu_enable_cached_cta')
        : t('ai_webgpu_download_enable_cta');
}

function updateDownloadProgressUi() {
    const label = document.getElementById('ai-download-status');
    const bar = document.getElementById('ai-download-progress');
    if (label) {
        if (downloadState.phase === 'warming') {
            label.textContent = t('ai_webgpu_status_warming');
        } else if (downloadState.phase === 'initializing') {
            label.textContent = t('ai_webgpu_status_initializing');
        } else if (downloadState.pct != null && downloadState.pct > 0) {
            label.textContent = t('ai_webgpu_status_downloading', { pct: String(downloadState.pct) });
        } else {
            label.textContent = t('ai_webgpu_status_starting');
        }
    }
    if (bar instanceof HTMLProgressElement) {
        if (downloadState.phase === 'downloading' && downloadState.pct != null && downloadState.pct > 0) {
            bar.value = Math.min(100, Math.max(0, downloadState.pct));
        } else {
            // Indeterminate while fetching metadata, reading disk cache, or compiling shaders.
            bar.removeAttribute('value');
        }
    }
}

async function handleDownloadAndEnable() {
    if (downloadState.active) return;

    const spec = getWebGpuModelSpec(selectedWebGpuModel);
    const alreadyCached = isModelCached(spec.id);

    if (!alreadyCached) {
        const quota = await checkStorageQuotaForModel(spec.sizeBytes);
        if (!quota.ok && quota.availableBytes != null) {
            const lang = document.documentElement.lang || 'en';
            downloadState.error = t('ai_webgpu_error_quota_space', {
                needed: formatStorageBytes(spec.sizeBytes, lang),
                available: formatStorageBytes(quota.availableBytes, lang)
            });
            refreshAiPanel();
            return;
        }
    }

    downloadAbort = new AbortController();
    downloadState = {
        active: true,
        pct: alreadyCached ? null : 0,
        phase: alreadyCached ? 'warming' : 'downloading',
        error: ''
    };
    refreshAiPanel();

    try {
        await ensureWebGpuEngine(spec.id, {
            signal: downloadAbort.signal,
            onProgress: (update) => {
                downloadState.pct = update.pct;
                downloadState.phase = update.phase;
                updateDownloadProgressUi();
            }
        });
        downloadAbort = null;
        downloadState = { active: false, pct: null, phase: 'downloading', error: '' };
        switchingModel = false;
        cachedModelUrls.add(spec.url);
        setAiProvider('webgpu');
        setAiModel(spec.id, 'webgpu');
        setAiConnected(true);
        document.dispatchEvent(new CustomEvent('algoloc:ai-connected-change'));
        refreshAiPanel();
    } catch (err) {
        const aborted = err?.name === 'AbortError' || downloadAbort?.signal?.aborted;
        downloadAbort = null;
        downloadState.active = false;
        if (aborted) {
            downloadState.error = '';
        } else if (err?.code === 'quota') {
            downloadState.error = t('ai_webgpu_error_quota');
        } else if (err?.code === 'device_lost') {
            downloadState.error = t('ai_webgpu_error_device_lost');
        } else {
            downloadState.error = t('ai_webgpu_error_download');
        }
        refreshAiPanel();
    }
}

const WEBGPU_TIER_COPY = Object.freeze({
    fast: { tierKey: 'ai_webgpu_tier_fast', metaKey: 'ai_webgpu_meta_e2b', infoKey: 'ai_webgpu_info_e2b' },
    quality: { tierKey: 'ai_webgpu_tier_quality', metaKey: 'ai_webgpu_meta_e4b', infoKey: 'ai_webgpu_info_e4b' },
    highest: { tierKey: 'ai_webgpu_tier_highest', metaKey: 'ai_webgpu_meta_12b', infoKey: 'ai_webgpu_info_12b' }
});

function getWebGpuTierCopy(tier) {
    return WEBGPU_TIER_COPY[tier] || WEBGPU_TIER_COPY.quality;
}

function buildInlineSetup() {
    const wrap = el('div', 'ai-setup-card');

    if (switchingModel) {
        wrap.appendChild(el('h3', 'ai-setup-title', t('ai_switch_model_title')));
    }

    const cap = cachedCapability;
    if (cap && !cap.supported) {
        wrap.appendChild(buildUnsupportedNotice(cap.reason));
        wrap.appendChild(buildQuietSecondaryLinks({ emphasizeLmStudio: true }));
        return wrap;
    }

    wrap.appendChild(el('p', 'ai-setup-lead', t('ai_setup_lead')));

    if (cap?.fallbackAdapter) {
        const warn = el('div', 'ai-notice ai-notice--warn', t('ai_webgpu_fallback_adapter_warn'));
        warn.setAttribute('role', 'status');
        wrap.appendChild(warn);
    }

    const fieldset = document.createElement('fieldset');
    fieldset.className = 'ai-model-fieldset';
    fieldset.disabled = downloadState.active;

    const legend = document.createElement('legend');
    legend.className = 'visually-hidden';
    legend.textContent = t('ai_model_picker_legend');
    fieldset.appendChild(legend);

    for (const model of WEBGPU_MODELS) {
        const isSelected = model.id === selectedWebGpuModel;
        const cached = isModelCached(model.id);
        const inputId = `ai-webgpu-opt-${model.id}`;

        const card = el('div', `ai-model-card${isSelected ? ' is-selected' : ''}`);
        card.addEventListener('click', (event) => {
            if (downloadState.active) return;
            const target = event.target;
            if (target instanceof Element && target.closest('.ai-hint-btn')) return;
            const radio = card.querySelector('input[type="radio"]');
            if (radio instanceof HTMLInputElement && !radio.checked) {
                radio.checked = true;
                radio.dispatchEvent(new Event('change', { bubbles: true }));
            }
        });

        const input = document.createElement('input');
        input.type = 'radio';
        input.id = inputId;
        input.name = 'ai-webgpu-model';
        input.value = model.id;
        input.checked = isSelected;
        input.className = 'ai-model-radio';

        const copy = document.createElement('label');
        copy.className = 'ai-model-copy';
        copy.setAttribute('for', inputId);
        const head = el('span', 'ai-model-head');
        const tierCopy = getWebGpuTierCopy(model.tier);
        const tierText = t(tierCopy.tierKey);
        head.appendChild(el('span', 'ai-model-name', tierText));
        if (cached) {
            head.appendChild(el('span', 'ai-model-badge', t('ai_webgpu_cached_badge')));
        }
        copy.appendChild(head);

        copy.appendChild(el('span', 'ai-model-meta', t(tierCopy.metaKey)));

        const infoBtn = createInfoHintButton(t(tierCopy.infoKey));
        infoBtn.classList.add('ai-model-info-btn');

        card.append(input, copy, infoBtn);
        fieldset.appendChild(card);
    }
    wrap.appendChild(fieldset);

    if (downloadState.active) {
        const progressBox = el('div', 'ai-download-box');
        const status = el('p', 'ai-download-status');
        status.id = 'ai-download-status';
        status.setAttribute('role', 'status');
        status.setAttribute('aria-live', 'polite');

        const progress = document.createElement('progress');
        progress.id = 'ai-download-progress';
        progress.className = 'ai-download-progress';
        progress.max = 100;
        progress.setAttribute('aria-label', t('ai_webgpu_progress_aria'));

        const cancelBtn = document.createElement('button');
        cancelBtn.type = 'button';
        cancelBtn.className = 'btn-secondary btn-full-width';
        cancelBtn.dataset.aiAction = 'cancel-download';
        cancelBtn.textContent = t('cancel_button');

        progressBox.append(status, progress, cancelBtn);
        wrap.appendChild(progressBox);
        queueMicrotask(() => updateDownloadProgressUi());
    } else {
        if (downloadState.error) {
            const err = el('p', 'ai-inline-error', downloadState.error);
            err.setAttribute('role', 'alert');
            wrap.appendChild(err);
        }

        const cta = document.createElement('button');
        cta.type = 'button';
        cta.id = 'ai-webgpu-enable-btn';
        cta.className = 'btn-primary btn-full-width';
        cta.dataset.aiAction = 'enable-webgpu';
        cta.hidden = isSelectedModelAlreadyActive();
        cta.textContent = isModelCached(selectedWebGpuModel)
            ? t('ai_webgpu_enable_cached_cta')
            : t('ai_webgpu_download_enable_cta');
        wrap.appendChild(cta);

        if (switchingModel) {
            const cancelSwitch = document.createElement('button');
            cancelSwitch.type = 'button';
            cancelSwitch.className = 'btn-secondary btn-full-width';
            cancelSwitch.dataset.aiAction = 'cancel-switch';
            cancelSwitch.textContent = t('cancel_button');
            wrap.appendChild(cancelSwitch);
        }
    }

    wrap.appendChild(buildQuietSecondaryLinks({ emphasizeLmStudio: false }));
    return wrap;
}

function buildUnsupportedNotice(reason) {
    const msgKey = reason === 'file_protocol'
        ? 'ai_webgpu_unsupported_file'
        : reason === 'no_adapter'
          ? 'ai_webgpu_unsupported_gpu'
          : 'ai_webgpu_unsupported_browser';
    const box = el('div', 'ai-notice');
    box.setAttribute('role', 'status');
    box.appendChild(el('p', 'ai-notice-title', t('ai_webgpu_unsupported_title')));
    box.appendChild(el('p', 'ai-notice-body', t(msgKey)));
    return box;
}

function buildQuietSecondaryLinks({ emphasizeLmStudio }) {
    const group = el('div', 'ai-secondary-links');
    if (!emphasizeLmStudio) {
        group.appendChild(el('p', 'ai-secondary-heading', t('ai_other_options_heading')));
    }

    const lmBtn = document.createElement('button');
    lmBtn.type = 'button';
    lmBtn.className = emphasizeLmStudio ? 'btn-primary btn-full-width' : 'ai-quiet-link';
    lmBtn.dataset.aiAction = 'open-lmstudio';
    lmBtn.textContent = emphasizeLmStudio
        ? t('ai_lmstudio_connect_cta')
        : t('ai_use_lmstudio_link');

    group.appendChild(lmBtn);
    return group;
}

function ramBadgeState() {
    const engine = getWebGpuEngineState();
    if (engine.state === 'warming') return { visible: true, cls: 'is-warming', key: 'ai_ram_state_waking' };
    if (engine.state === 'ready') return { visible: true, cls: 'is-loaded', key: 'ai_ram_state_loaded' };
    return { visible: false, cls: '', key: '' };
}

function updateRamStateBadge() {
    const badge = document.getElementById('ai-ram-state-badge');
    const unloadBtn = document.getElementById('ai-unload-ram-btn');
    const engine = getWebGpuEngineState();
    if (badge) {
        const info = ramBadgeState();
        badge.hidden = !info.visible;
        if (info.visible) {
            badge.className = `ai-ram-badge ${info.cls}`;
            badge.textContent = t(info.key);
        }
    }
    if (unloadBtn instanceof HTMLButtonElement) {
        unloadBtn.hidden = engine.state !== 'ready';
    }
}

function buildStatusBlock() {
    const wrap = el('div', 'ai-status-card');
    const providerId = getAiProvider();
    const isWebGpu = providerId === 'webgpu';
    const modelId = getAiModel(providerId);
    const modelLabel = getFriendlyModelLabel(providerId, modelId, t) || modelId;
    const vendorLabel = isWebGpu
        ? getShortProviderLabel(providerId, t)
        : getLocalAiServerLabel(getAiBaseUrl(providerId));

    const top = el('div', 'ai-status-top');
    const heading = el('span', 'ai-status-heading');
    const summaryText = modelLabel ? `${vendorLabel} · ${modelLabel}` : vendorLabel;
    heading.appendChild(el('span', 'ai-status-summary', summaryText));
    if (isWebGpu) {
        const spec = getWebGpuModelSpec(modelId);
        const infoBtn = createInfoHintButton(t(getWebGpuTierCopy(spec.tier).infoKey));
        infoBtn.classList.add('ai-model-info-btn');
        heading.appendChild(infoBtn);
    }
    top.appendChild(heading);

    if (isWebGpu) {
        const ram = ramBadgeState();
        const badge = el('span', `ai-ram-badge ${ram.cls}`, ram.visible ? t(ram.key) : '');
        badge.id = 'ai-ram-state-badge';
        badge.hidden = !ram.visible;
        top.appendChild(badge);
    } else {
        top.appendChild(el('span', 'ai-ram-badge is-loaded', t('ai_ram_state_loaded')));
    }
    wrap.appendChild(top);

    const links = el('div', 'ai-status-links');
    if (isWebGpu) {
        const unloadBtn = document.createElement('button');
        unloadBtn.type = 'button';
        unloadBtn.id = 'ai-unload-ram-btn';
        unloadBtn.className = 'ai-quiet-link ai-status-link';
        unloadBtn.dataset.aiAction = 'unload';
        unloadBtn.textContent = t('ai_unload_ram_btn');
        unloadBtn.hidden = getWebGpuEngineState().state !== 'ready';

        const switchBtn = document.createElement('button');
        switchBtn.type = 'button';
        switchBtn.className = 'ai-quiet-link ai-status-link';
        switchBtn.dataset.aiAction = 'switch-model';
        switchBtn.textContent = t('ai_switch_model_btn');

        links.append(unloadBtn, switchBtn);
    } else {
        const changeBtn = document.createElement('button');
        changeBtn.type = 'button';
        changeBtn.className = 'ai-quiet-link ai-status-link';
        changeBtn.dataset.aiAction = 'open-lmstudio';
        changeBtn.textContent = t('ai_status_change');

        const disconnectBtn = document.createElement('button');
        disconnectBtn.type = 'button';
        disconnectBtn.className = 'ai-quiet-link ai-status-link';
        disconnectBtn.dataset.aiAction = 'disconnect';
        disconnectBtn.textContent = t('ai_status_disconnect');

        links.append(changeBtn, disconnectBtn);
    }
    wrap.appendChild(links);

    return wrap;
}

async function handleUnloadWebGpu() {
    if (getAiProvider() !== 'webgpu') return;
    await unloadWebGpuEngine();
    updateRamStateBadge();
}

async function handleDisconnectAi() {
    if (!isAiReady()) return;

    resetBriefState();
    await unloadWebGpuEngine();
    setAiConnected(false);
    closeSuggestionBox();
    syncAiSuggestionTriggers(false);
    import('./qaPanel.js').then((mod) => mod.syncQaAiVisibility?.()).catch(() => {});
    document.dispatchEvent(new CustomEvent('algoloc:ai-connected-change'));
    refreshAiPanel();
}

async function hydratePrefsAndContext() {
    const fromDb = await getProjectAiPreferences();
    const instructions =
        preservedProjectInstructions != null
            ? preservedProjectInstructions
            : fromDb.projectInstructions || '';
    preservedProjectInstructions = null;

    prefsCache = {
        ...fromDb,
        projectInstructions: instructions
    };

    const notes = document.getElementById('ai-project-instructions');
    if (notes instanceof HTMLTextAreaElement) {
        notes.value = instructions;
    }
}

async function savePrefs(patch) {
    prefsCache = await patchProjectAiPreferences(patch);
}

function buildReadyBlock() {
    const wrap = el('div', 'ai-ready-block');
    wrap.appendChild(buildInstructionsBlock());

    const fileActions = el('div', 'ai-file-actions');
    // Hide the "Deep reasoning" batch toggle on WebGPU (always fast non-thinking sequential calls).
    if (getAiProvider() === 'lmstudio') {
        fileActions.appendChild(buildBatchReasoningBlock());
    }

    const pre = document.createElement('button');
    pre.type = 'button';
    pre.className = 'btn-secondary btn-full-width';
    pre.id = 'ai-pretranslate-btn';
    pre.dataset.aiAction = 'pretranslate';
    pre.textContent = t('ai_pretranslate_cta');
    pre.setAttribute('aria-label', t('ai_pretranslate_cta'));
    const locked = isCurrentAiJobLocked();
    pre.disabled = locked;
    if (locked) pre.setAttribute('aria-disabled', 'true');
    fileActions.appendChild(pre);

    const preNote = el('p', 'settings-help ai-pretranslate-note', t('ai_pretranslate_unvalidated_note'));
    fileActions.appendChild(preNote);

    const rewriteBtn = document.createElement('button');
    rewriteBtn.type = 'button';
    rewriteBtn.id = 'ai-batch-rewrite-btn';
    rewriteBtn.dataset.aiAction = 'batch-rewrite';
    rewriteBtn.textContent = t('ai_batch_rewrite_btn');
    rewriteBtn.className = 'ai-quiet-link ai-batch-rewrite-link';
    rewriteBtn.hidden = true;
    fileActions.appendChild(rewriteBtn);

    const jobHost = el('div', 'ai-job-block');
    jobHost.id = 'ai-job-block';
    fileActions.appendChild(jobHost);

    if (isVoiceSupportedOrigin() && !isVoiceTipDismissed()) {
        fileActions.appendChild(buildAiVoiceTipBlock());
    }

    wrap.appendChild(fileActions);

    queueMicrotask(() => {
        syncAiBatchRewriteTrigger();
        void refreshJobBlock();
    });

    return wrap;
}

function buildBatchReasoningBlock() {
    const wrap = el('div', 'ai-batch-reasoning-block');
    const row = el('div', 'ai-batch-reasoning-row');

    const label = document.createElement('label');
    label.className = 'filter-toggle ai-batch-reasoning-toggle';
    label.setAttribute('for', 'ai-batch-deep-reasoning');

    const input = document.createElement('input');
    input.type = 'checkbox';
    input.id = 'ai-batch-deep-reasoning';
    input.checked = getAiBatchDeepReasoning();
    input.addEventListener('change', () => {
        setAiBatchDeepReasoning(input.checked);
    });

    const text = el('span', '', t('ai_pretranslate_deep_reasoning_label'));
    label.append(input, text);

    const hint = createInfoHintButton(t('ai_pretranslate_deep_reasoning_help'));
    hint.id = 'ai-batch-deep-reasoning-hint';

    row.append(label, hint);
    wrap.appendChild(row);
    return wrap;
}

const AI_VOICE_CARD_ICON_SVG =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z"></path><path d="M19 10v2a7 7 0 0 1-14 0v-2"></path><line x1="12" y1="19" x2="12" y2="23"></line><line x1="8" y1="23" x2="16" y2="23"></line></svg>';

function buildAiVoiceTipBlock() {
    const wrap = el('div', 'ai-voice-block');
    const card = el('div', 'ai-voice-card');

    const header = el('div', 'ai-voice-card-header');
    const icon = el('span', 'ai-voice-card-icon');
    icon.setAttribute('aria-hidden', 'true');
    icon.innerHTML = AI_VOICE_CARD_ICON_SVG;
    const title = el('span', 'ai-voice-card-title', t('ai_panel_voice_title'));
    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'ai-voice-card-close';
    closeBtn.dataset.aiAction = 'dismiss-voice-tip';
    closeBtn.textContent = '×';
    const dismissLabel = t('ai_panel_voice_dismiss_aria');
    closeBtn.setAttribute('aria-label', dismissLabel);
    closeBtn.setAttribute('data-tooltip', dismissLabel);
    header.append(icon, title, closeBtn);

    const body = el('p', 'ai-voice-card-body', t('ai_panel_voice_hint'));
    const privacy = el('p', 'ai-voice-card-privacy', t('ai_panel_voice_privacy'));

    card.append(header, body, privacy);
    wrap.appendChild(card);
    return wrap;
}

async function handlePretranslateClick() {
    if (isCurrentAiJobLocked()) {
        showAiInlineError(t('ai_error_job_locked'));
        return;
    }
    await flushLiveProjectNotes();
    const result = await startPretranslateJob();
    if (!result.ok) {
        showAiInlineError(t(result.errorKey || 'ai_error_provider_failed'));
        return;
    }
    void refreshJobBlock();
    void refreshAiJobLockUi();
}

async function handleStopJob() {
    const ok = await confirmAsync(t('ai_job_stop_confirm'), {
        primaryLabel: t('ai_job_stop'),
        secondaryLabel: t('ai_job_stop_keep_going')
    });
    if (!ok) return;
    const result = await stopPretranslateJob();
    if (result && result.ok === false) {
        showAiInlineError(t(result.errorKey || 'ai_job_stop_failed'));
    }
    void refreshJobBlock();
    void refreshAiJobLockUi();
}

async function refreshJobBlock() {
    const host = document.getElementById('ai-job-block');
    if (!host) return;
    host.replaceChildren();

    const snap = await getPretranslateProgressSnapshot();
    const locked = isCurrentAiJobLocked() || isBatchRewriteRunning();
    const preBtn = document.getElementById('ai-pretranslate-btn');
    if (preBtn instanceof HTMLButtonElement) {
        preBtn.disabled = locked;
        preBtn.toggleAttribute('aria-disabled', locked);
    }
    syncAiBatchRewriteTrigger();
    const briefBtn = document.getElementById('ai-draft-brief-btn');
    if (briefBtn instanceof HTMLButtonElement) {
        const disableBrief = locked || briefState.status === 'loading';
        briefBtn.disabled = disableBrief;
        briefBtn.toggleAttribute('aria-disabled', disableBrief);
    }

    if (isCurrentAiJobLocked()) return;
    if (snap && snap.status === 'cancelled') return;

    const currentProjectId = getState('currentProjectId');
    const hasFailed = Boolean(
        snap &&
        currentProjectId &&
        snap.projectId === currentProjectId &&
        snap.status === 'completed' &&
        snap.failed > 0
    );
    if (!hasFailed) return;

    host.appendChild(el('h3', 'ai-section-title', t('ai_section_job')));
    host.appendChild(el('p', 'settings-help', t('ai_job_failed_summary')));
    host.appendChild(
        el('p', 'settings-help', t('ai_job_failed_count').replace('{count}', String(snap.failed)))
    );
    const actions = el('div', 'ai-segment-actions');
    actions.appendChild(jobBtn('job-retry', t('ai_job_retry_failed'), 'btn-secondary'));
    host.appendChild(actions);
}

function jobBtn(action, label, className) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = className;
    btn.dataset.aiAction = action;
    btn.textContent = label;
    return btn;
}

function buildInstructionsBlock() {
    const wrap = el('section', 'ai-project-setup');

    const header = el('div', 'ai-project-notes-header');
    const instrLabel = el('label', 'ai-project-notes-label', t('ai_project_notes_label'));
    instrLabel.setAttribute('for', 'ai-project-instructions');
    header.appendChild(instrLabel);

    const briefBtn = document.createElement('button');
    briefBtn.type = 'button';
    briefBtn.id = 'ai-draft-brief-btn';
    briefBtn.className = 'ai-brief-trigger';
    briefBtn.dataset.aiAction = 'draft-brief';
    briefBtn.textContent = t('ai_brief_draft_btn');
    const briefTip = t('ai_brief_draft_tooltip');
    briefBtn.setAttribute('data-tooltip', briefTip);
    const disableBrief = isCurrentAiJobLocked() || briefState.status === 'loading';
    briefBtn.disabled = disableBrief;
    if (disableBrief) briefBtn.setAttribute('aria-disabled', 'true');
    header.appendChild(briefBtn);

    wrap.appendChild(header);

    const textarea = document.createElement('textarea');
    textarea.id = 'ai-project-instructions';
    textarea.className = 'ai-project-notes-input';
    textarea.rows = 3;
    textarea.value = prefsCache.projectInstructions || '';
    textarea.placeholder = t('ai_project_instructions_placeholder');
    wrap.appendChild(textarea);

    const briefHost = el('div', 'ai-brief-host');
    briefHost.id = 'ai-brief-host';
    wrap.appendChild(briefHost);
    queueMicrotask(() => renderBriefHost());

    return wrap;
}

function renderBriefHost() {
    const host = document.getElementById('ai-brief-host');
    if (!host) return;
    host.replaceChildren();

    const briefBtn = document.getElementById('ai-draft-brief-btn');
    if (briefBtn instanceof HTMLButtonElement) {
        const disableBrief = isCurrentAiJobLocked() || briefState.status === 'loading';
        briefBtn.disabled = disableBrief;
        briefBtn.toggleAttribute('aria-disabled', disableBrief);
    }

    if (briefState.status === 'idle') {
        host.hidden = true;
        return;
    }
    host.hidden = false;

    if (briefState.status === 'loading') {
        const card = el('div', 'ai-brief-card is-loading');
        const statusRow = el('div', 'ai-brief-status-row');
        statusRow.appendChild(createAiBusySpinner());
        const statusText = el('span', 'ai-brief-status-text', t('ai_brief_loading'));
        statusText.setAttribute('role', 'status');
        statusText.setAttribute('aria-live', 'polite');
        statusRow.appendChild(statusText);

        const cancelBtn = document.createElement('button');
        cancelBtn.type = 'button';
        cancelBtn.className = 'ai-brief-action-btn';
        cancelBtn.dataset.aiAction = 'brief-cancel';
        cancelBtn.textContent = t('cancel_button');

        card.append(statusRow, cancelBtn);
        host.appendChild(card);
        return;
    }

    if (briefState.status === 'error') {
        const card = el('div', 'ai-brief-card is-error');
        const err = el('p', 'ai-inline-error ai-brief-error-text', briefState.error || t('ai_brief_error_failed'));
        err.setAttribute('role', 'alert');

        const actions = el('div', 'ai-brief-actions');
        const retryBtn = document.createElement('button');
        retryBtn.type = 'button';
        retryBtn.className = 'ai-brief-action-btn';
        retryBtn.dataset.aiAction = 'draft-brief';
        retryBtn.textContent = t('ai_brief_retry_btn');

        const discardBtn = document.createElement('button');
        discardBtn.type = 'button';
        discardBtn.className = 'ai-brief-action-btn';
        discardBtn.dataset.aiAction = 'brief-discard';
        discardBtn.textContent = t('ai_brief_discard_btn');

        actions.append(retryBtn, discardBtn);
        card.append(err, actions);
        host.appendChild(card);
        return;
    }

    // status === 'ready'
    const card = el('div', 'ai-brief-card');
    const head = el('div', 'ai-brief-card-head');
    head.appendChild(el('span', 'ai-brief-card-title', t('ai_brief_preview_title')));
    if (briefState.sampleCount > 0) {
        head.appendChild(
            el(
                'span',
                'ai-brief-card-meta',
                tp('ai_brief_sample_count', briefState.sampleCount, { count: briefState.sampleCount })
            )
        );
    }

    const preview = document.createElement('textarea');
    preview.id = 'ai-brief-preview';
    preview.className = 'ai-brief-preview-input';
    preview.rows = 5;
    preview.value = briefState.draft;
    preview.setAttribute('aria-label', t('ai_brief_preview_aria'));

    const existingNotes = document.getElementById('ai-project-instructions');
    const hasExistingNotes = Boolean(
        existingNotes instanceof HTMLTextAreaElement && existingNotes.value.trim()
    );

    const actions = el('div', 'ai-brief-actions');
    if (hasExistingNotes) {
        const appendBtn = document.createElement('button');
        appendBtn.type = 'button';
        appendBtn.className = 'ai-brief-action-btn is-primary';
        appendBtn.dataset.aiAction = 'brief-apply-append';
        appendBtn.textContent = t('ai_brief_append_btn');

        const replaceBtn = document.createElement('button');
        replaceBtn.type = 'button';
        replaceBtn.className = 'ai-brief-action-btn';
        replaceBtn.dataset.aiAction = 'brief-apply-replace';
        replaceBtn.textContent = t('ai_brief_replace_btn');

        actions.append(appendBtn, replaceBtn);
    } else {
        const useBtn = document.createElement('button');
        useBtn.type = 'button';
        useBtn.className = 'ai-brief-action-btn is-primary';
        useBtn.dataset.aiAction = 'brief-apply-replace';
        useBtn.textContent = t('ai_brief_use_btn');
        actions.appendChild(useBtn);
    }

    const discardBtn = document.createElement('button');
    discardBtn.type = 'button';
    discardBtn.className = 'ai-brief-action-btn';
    discardBtn.dataset.aiAction = 'brief-discard';
    discardBtn.textContent = t('ai_brief_discard_btn');
    actions.appendChild(discardBtn);

    card.append(head, preview, actions);
    host.appendChild(card);
}

async function handleDraftContextBrief() {
    if (!isAiReady() || isCurrentAiJobLocked() || briefState.status === 'loading') return;
    const projectId = getState('currentProjectId');
    if (!projectId) return;

    resetBriefState();
    briefAbort = new AbortController();
    const signal = briefAbort.signal;
    briefState = { status: 'loading', draft: '', sampleCount: 0, error: '' };
    renderBriefHost();

    try {
        const [project, segments] = await Promise.all([
            getDb().projects.get(projectId),
            fetchProjectSegments(projectId)
        ]);
        if (signal.aborted || projectId !== getState('currentProjectId')) return;

        const defaults = getDefaultLangPair();
        const liveBlocks = getState('documentBlocks');
        const documentBlocks = Array.isArray(liveBlocks) && liveBlocks.length
            ? liveBlocks
            : project?.documentBlocks || [];

        const sample = sampleDocumentForContextBrief({
            fileName: project?.fileName || getState('currentFileName') || '',
            format: project?.format || getState('currentFileType') || '',
            sourceLang: project?.sourceLang || defaults.sourceLang,
            targetLang: project?.targetLang || defaults.targetLang,
            segments,
            documentBlocks
        });

        if (!sample.sampledSegments.length) {
            briefState = { status: 'error', draft: '', sampleCount: 0, error: t('ai_brief_error_empty_file') };
            renderBriefHost();
            return;
        }

        const providerId = getAiProvider();
        const creds = getAiCredentials(providerId);
        const uiLang = document.documentElement.lang || 'en';
        const prompt = buildContextBriefPrompt({
            sample,
            uiLang,
            model: creds.model
        });

        const response = await sendChat(providerId, creds, {
            messages: prompt.messages,
            model: creds.model,
            temperature: 0.25,
            signal
        });
        if (signal.aborted || projectId !== getState('currentProjectId')) return;

        const cleaned = cleanContextBriefDraft(String(response?.text ?? ''));
        if (!cleaned) {
            briefState = { status: 'error', draft: '', sampleCount: sample.sampledSegments.length, error: t('ai_brief_error_failed') };
            renderBriefHost();
            return;
        }

        briefAbort = null;
        briefState = {
            status: 'ready',
            draft: cleaned,
            sampleCount: sample.sampledSegments.length,
            error: ''
        };
        renderBriefHost();
        const preview = document.getElementById('ai-brief-preview');
        if (preview instanceof HTMLTextAreaElement) {
            preview.scrollTop = 0;
            preview.focus({ preventScroll: true });
            preview.setSelectionRange(0, 0);
            preview.scrollTop = 0;
        }
    } catch (err) {
        if (signal.aborted || err?.name === 'AbortError' || projectId !== getState('currentProjectId')) {
            return;
        }
        briefAbort = null;
        briefState = {
            status: 'error',
            draft: '',
            sampleCount: 0,
            error: t('ai_brief_error_failed')
        };
        renderBriefHost();
    }
}

async function applyContextBrief(mode) {
    const preview = document.getElementById('ai-brief-preview');
    const draft = (preview instanceof HTMLTextAreaElement ? preview.value : briefState.draft).trim();
    if (!draft) {
        resetBriefState();
        renderBriefHost();
        return;
    }

    const notes = document.getElementById('ai-project-instructions');
    const existing = notes instanceof HTMLTextAreaElement
        ? notes.value
        : prefsCache.projectInstructions || '';
    const nextValue = mergeContextBriefIntoNotes(existing, draft, mode);

    if (notes instanceof HTMLTextAreaElement) {
        notes.value = nextValue;
    }
    preservedProjectInstructions = nextValue;
    await savePrefs({ projectInstructions: nextValue });

    resetBriefState();
    renderBriefHost();
    if (notes instanceof HTMLTextAreaElement) {
        notes.focus();
    }
}

async function flushLiveProjectNotes() {
    const notes = document.getElementById('ai-project-instructions');
    if (!(notes instanceof HTMLTextAreaElement)) return;
    if (notes.value === (prefsCache.projectInstructions || '')) return;
    await savePrefs({ projectInstructions: notes.value });
}

function buildEmptyFile() {
    const wrap = el('div', 'ai-empty-state');
    wrap.appendChild(el('p', 'settings-help', t('ai_empty_file_lead')));
    return wrap;
}

/**
 * Updates the adaptive "Rewrite translated segments…" trigger in place without
 * re-rendering `#ai-panel-body` (so `Notes for AI` never loses focus).
 * - 0 translated rows: hidden completely
 * - Mix of empty + translated rows: quiet link below Pre-translate
 * - 0 empty rows remaining: promoted secondary button
 */
export function syncAiBatchRewriteTrigger() {
    const btn = document.getElementById('ai-batch-rewrite-btn');
    if (!(btn instanceof HTMLButtonElement)) return;

    const blocks = getState('documentBlocks');
    let translatedCount = 0;
    let emptyCount = 0;
    if (Array.isArray(blocks)) {
        for (const block of blocks) {
            if (!block || block.isHeader) continue;
            for (const seg of block.sentenceSegments || []) {
                const hasSource = String(seg?.original ?? '').trim().length > 0;
                if (!hasSource) continue;
                const hasTarget = String(seg?.translation ?? '').trim().length > 0;
                if (hasTarget) translatedCount += 1;
                else emptyCount += 1;
            }
        }
    }

    if (translatedCount === 0) {
        btn.hidden = true;
        return;
    }

    btn.hidden = false;
    const promote = emptyCount === 0;
    btn.className = promote
        ? 'btn-secondary btn-full-width ai-batch-rewrite-promoted'
        : 'ai-quiet-link ai-batch-rewrite-link';
    const locked = isCurrentAiJobLocked() || isBatchRewriteRunning();
    btn.disabled = locked;
    btn.toggleAttribute('aria-disabled', locked);
}
