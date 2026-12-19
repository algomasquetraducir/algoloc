// src/ui/aiPanel.js
// AI right-pane: connection, project setup, pre-translate. Segment work lives in the suggestion box.

import { t } from '../core/i18n.js';
import { getState } from '../core/state.js';
import {
    getAiModel,
    getAiProvider,
    getAiBaseUrl,
    getAiApiKey,
    getAiConnected,
    getAiBatchDeepReasoning,
    setAiBatchDeepReasoning,
    getAiLocalModelUnloaded,
    setAiLocalModelUnloaded,
    setAiApiKey,
    setAiConnected,
    setAiModel,
    setAiProvider,
    clearAiApiKey,
    isAiReady,
    isNewerModelHintDismissed,
    dismissNewerModelHint
} from '../core/aiSettings.js';
import { getProvider, resolveProviderClass } from '../core/ai/providers/registry.js';
import { consumeOpenRouterOAuthCallback } from '../core/ai/openrouterAuth.js';
import {
    getShortModelLabel,
    getShortProviderLabel,
    getNewerDefaultOffer
} from '../core/ai/modelCatalog.js';
import { unloadOllamaModel } from '../core/ai/providers/ollama.js';
import {
    getProjectAiPreferences,
    patchProjectAiPreferences
} from '../core/projectStore.js';
import { openAiSetupWizardModal, closeAiSetupWizardModal } from './aiSetupWizard.js';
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
import { confirmAsync, showConfirm } from '../core/fileManager.js';
import { refreshAiJobLockUi } from './aiJobLockUi.js';
import { revertAiDraftsForRun } from '../core/ai/aiRevert.js';
import { AI_DRAFTS_VIEW_FILTER } from '../core/editorFilterUtils.js';
import { buildTipCharacterBlock } from './brandCharacters.js';
import { createListPicker } from './listPicker.js';
import {
    AI_INSTRUCTION_PRESETS,
    getInstructionPreset,
    resolveInstructionPresetId
} from '../core/ai/instructionPresets.js';
import {
    closeSuggestionBox,
    syncAiSuggestionTriggers,
    translateActiveSegmentWithAi as openSuggestionBox,
    applyAiCandidateAtIndex as applySuggestionAtIndex
} from './aiSuggestionBox.js';
import { el, createInfoHintButton } from './aiDomHelpers.js';
import { refreshEditorShortcutTooltips } from './shortcutTooltips.js';
import { isVoiceSupportedOrigin } from '../core/voice/voicePrefs.js';

/** @type {import('../core/ai/aiProvenance.js').AiProjectPreferences} */
let prefsCache = {};

/** @type {string|null} Unsaved project notes captured before a full panel rebuild. */
let preservedProjectInstructions = null;

/** Cancels an in-flight newer-model list when the panel rebuilds. */
let newerModelCheckGen = 0;

/**
 * Refreshes the AI tab body from current connection + project state.
 */
export function refreshAiPanel() {
    const body = document.getElementById('ai-panel-body');
    if (!body) return;

    newerModelCheckGen += 1;

    const existingNotes = document.getElementById('ai-project-instructions');
    if (existingNotes instanceof HTMLTextAreaElement) {
        preservedProjectInstructions = existingNotes.value;
        prefsCache = {
            ...prefsCache,
            projectInstructions: existingNotes.value
        };
    }

    body.replaceChildren();
    body.removeAttribute('hidden');

    syncAiSuggestionTriggers(isAiReady());
    refreshEditorShortcutTooltips();

    if (!isAiReady()) {
        body.appendChild(buildEmptyConnect());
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

/** Wires AI tab controls. */
export function initAiPanel() {
    const openBtn = document.getElementById('ai-open-wizard-btn');
    openBtn?.addEventListener('click', () => openAiSetupWizard());

    document.getElementById('ai-panel')?.addEventListener('click', (event) => {
        const target = event.target;
        if (!(target instanceof Element)) return;
        if (target.closest('#ai-open-wizard-btn') || target.closest('[data-ai-action="connect"]')) {
            openAiSetupWizard();
            return;
        }
        if (target.closest('[data-ai-action="change"]')) {
            openAiSetupWizard();
            return;
        }
        if (target.closest('[data-ai-action="apply-newer-model"]')) {
            const btn = target.closest('[data-ai-action="apply-newer-model"]');
            if (btn instanceof HTMLElement) {
                const providerId = btn.dataset.provider || getAiProvider();
                const recommendedId = String(btn.dataset.recommended || '').trim();
                if (recommendedId) {
                    setAiModel(recommendedId, providerId);
                    setAiConnected(true);
                }
            }
            refreshAiPanel();
            return;
        }
        if (target.closest('[data-ai-action="dismiss-newer-model"]')) {
            const btn = target.closest('[data-ai-action="dismiss-newer-model"]');
            if (btn instanceof HTMLElement) {
                dismissNewerModelHint(
                    btn.dataset.provider || '',
                    btn.dataset.current || '',
                    btn.dataset.recommended || ''
                );
            }
            document.getElementById('ai-status-newer-hint')?.remove();
            document.getElementById('ai-status-change')?.removeAttribute('hidden');
            return;
        }
        if (target.closest('[data-ai-action="pretranslate"]')) {
            void handlePretranslateClick();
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
        if (target.closest('[data-ai-action="job-retry"]')) {
            void retryFailedPretranslateItems().then((r) => {
                if (!r.ok) showAiInlineError(t(r.errorKey || 'ai_error_provider_failed'));
                void refreshJobBlock();
            });
            return;
        }
        if (target.closest('[data-ai-action="review-drafts"]')) {
            void import('./editorFilter.js').then((mod) => {
                mod.syncAiDraftsViewFilterOption(true);
                const select = document.getElementById('editor-view-filter');
                if (select) {
                    select.value = AI_DRAFTS_VIEW_FILTER;
                    select.dispatchEvent(new Event('change'));
                }
            });
            return;
        }
        if (target.closest('[data-ai-action="revert-run"]')) {
            void handleRevertRun();
            return;
        }
    });

    document.getElementById('ai-panel')?.addEventListener('focusout', (event) => {
        const target = event.target;
        if (target instanceof HTMLTextAreaElement && target.id === 'ai-project-instructions') {
            void savePrefs({ projectInstructions: target.value });
        }
    });

    subscribeAiJobLock(() => {
        void refreshJobBlock();
    });

    void recoverAiJobOnLoad().then(() => {
        refreshAiPanel();
        void refreshAiJobLockUi();
    });

    refreshAiPanel();
}

/** Alias used by older scaffold callers. */
export function refreshAiPanelSettings() {
    refreshAiPanel();
}

/**
 * Kept for editor.js; segment assist now lives in the inline suggestion box.
 */
export function refreshAiPanelForSegment() {
    /* no-op */
}

export async function translateActiveSegmentWithAi() {
    await openSuggestionBox();
}

/**
 * Applies the Nth OK candidate from the open suggestion box.
 * @param {number} index
 * @returns {Promise<boolean>}
 */
export async function applyAiCandidateAtIndex(index) {
    return applySuggestionAtIndex(index);
}

function openAiSetupWizard(options = {}) {
    openAiSetupWizardModal({
        ...options,
        onConnected: () => {
            refreshAiPanel();
        },
        onCancel: () => {
            refreshAiPanel();
        },
        manageConnection: isAiReady()
            ? {
                  onUnload: () => handleUnloadLocalModel(),
                  onDisconnect: () => handleDisconnectAi()
              }
            : null
    });
}

/**
 * Completes an OpenRouter OAuth PKCE redirect on boot, restoring any open project
 * and opening the AI wizard directly on Step 3 (or Step 2 with an error if it failed).
 */
export async function handleOpenRouterOAuthReturn() {
    const result = await consumeOpenRouterOAuthCallback();
    if (!result.handled) return;

    if (result.returnProjectId != null) {
        try {
            const { hydrateStoredProject } = await import('../core/fileManager.js');
            await hydrateStoredProject(result.returnProjectId);
        } catch {
            /* Non-fatal: user can reopen from Recents. */
        }
    }

    try {
        const { activateEditorTab } = await import('./editorShell.js');
        activateEditorTab('ai');
    } catch {
        /* Editor shell optional in unit tests. */
    }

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
        refreshAiPanel();
        openAiSetupWizard({
            initialStep: 3,
            initialProviderId: 'openrouter',
            oauthStatus: 'ok'
        });
        return;
    }

    setAiProvider('openrouter');
    refreshAiPanel();
    openAiSetupWizard({
        initialStep: 2,
        initialProviderId: 'openrouter',
        oauthStatus: 'failed'
    });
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
    syncContentTypePicker();
}

async function savePrefs(patch) {
    prefsCache = await patchProjectAiPreferences(patch);
}

function buildReadyBlock() {
    const wrap = el('div', 'ai-ready-block');

    wrap.appendChild(buildInstructionsBlock());

    const fileActions = el('div', 'ai-file-actions');
    fileActions.appendChild(buildBatchReasoningBlock());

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

    const jobHost = el('div', 'ai-job-block');
    jobHost.id = 'ai-job-block';
    fileActions.appendChild(jobHost);
    if (isVoiceSupportedOrigin()) {
        fileActions.appendChild(buildAiVoiceTipBlock());
    }
    wrap.appendChild(fileActions);

    queueMicrotask(() => {
        void refreshJobBlock();
    });

    return wrap;
}

/**
 * Optional deeper-reasoning toggle for batch pre-translation only (keeps interactive drafts fast).
 * @returns {HTMLElement}
 */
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

/**
 * Compact calm Voice editing card inside the connected AI panel.
 * @returns {HTMLElement}
 */
function buildAiVoiceTipBlock() {
    const wrap = el('div', 'ai-voice-block');
    const card = el('div', 'ai-voice-card');

    const header = el('div', 'ai-voice-card-header');
    const icon = el('span', 'ai-voice-card-icon');
    icon.setAttribute('aria-hidden', 'true');
    icon.innerHTML = AI_VOICE_CARD_ICON_SVG;
    const title = el('span', 'ai-voice-card-title', t('ai_panel_voice_title'));
    header.append(icon, title);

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
    const preBtn = document.getElementById('ai-pretranslate-btn');
    if (preBtn instanceof HTMLButtonElement) {
        const locked = isCurrentAiJobLocked();
        preBtn.disabled = locked;
        preBtn.toggleAttribute('aria-disabled', locked);
    }

    // Live status lives in the editor banner; panel only shows post-job recovery.
    if (!snap || isCurrentAiJobLocked()) return;
    if (snap.status === 'cancelled') return;
    if (snap.status !== 'completed' || !(snap.failed > 0)) return;

    host.appendChild(el('h3', 'ai-section-title', t('ai_section_job')));
    host.appendChild(el('p', 'settings-help', t('ai_job_failed_summary')));
    host.appendChild(
        el('p', 'settings-help', t('ai_job_failed_count').replace('{count}', String(snap.failed)))
    );
    const actions = el('div', 'ai-segment-actions');
    actions.appendChild(jobBtn('job-retry', t('ai_job_retry_failed'), 'btn-secondary'));
    actions.appendChild(jobBtn('review-drafts', t('ai_job_review_drafts'), 'btn-secondary'));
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

async function handleRevertRun() {
    if (isCurrentAiJobLocked()) return;
    const snap = await getPretranslateProgressSnapshot();
    const runId = snap?.runId;
    const projectId = snap?.projectId || getState('currentProjectId');
    if (!runId || !projectId) {
        showAiInlineError(t('ai_error_no_job'));
        return;
    }

    const confirmed = await new Promise((resolve) => {
        showConfirm(
            t('ai_job_revert_run_confirm'),
            () => resolve(true),
            () => resolve(false),
            {
                primaryLabel: t('ai_job_revert_run'),
                secondaryLabel: t('cancel_button'),
                character: 'rafa'
            }
        );
    });
    if (!confirmed) return;

    await revertAiDraftsForRun(projectId, runId);
    try {
        const { renderSegments } = await import('./editor.js');
        await renderSegments();
        const { updateStatsDisplay } = await import('./stats.js');
        updateStatsDisplay();
        const { applyEditorFilters } = await import('./editorFilter.js');
        applyEditorFilters();
    } catch {
        /* UI optional */
    }

    refreshAiPanel();
}

function buildInstructionsBlock() {
    const wrap = el('section', 'ai-project-setup');

    const typeField = el('div', 'ai-content-type-field');
    const typeLabel = el('label', 'ai-project-notes-label', t('ai_content_type_label'));
    typeLabel.setAttribute('for', 'ai-content-type');
    typeField.appendChild(typeLabel);

    const presetId = resolveInstructionPresetId(prefsCache.stylePreset);
    const pickerRow = el('div', 'ai-picker-row');
    const picker = createListPicker({
        id: 'ai-content-type',
        value: presetId,
        options: AI_INSTRUCTION_PRESETS.map((p) => ({
            value: p.id,
            label: t(p.labelKey)
        })),
        ariaLabel: t('ai_content_type_label'),
        className: 'list-picker--ai-content',
        onChange: (value) => {
            void savePrefs({ stylePreset: value });
            syncContentTypeHint(value);
            closeSuggestionBox();
        }
    });
    const hint = createInfoHintButton(contentTypeHintText(presetId));
    hint.id = 'ai-content-type-hint';
    pickerRow.append(picker, hint);
    typeField.appendChild(pickerRow);
    wrap.appendChild(typeField);

    const instrLabel = el('label', 'ai-project-notes-label', t('ai_project_notes_label'));
    instrLabel.setAttribute('for', 'ai-project-instructions');
    wrap.appendChild(instrLabel);

    const textarea = document.createElement('textarea');
    textarea.id = 'ai-project-instructions';
    textarea.className = 'ai-project-notes-input';
    textarea.rows = 3;
    textarea.value = prefsCache.projectInstructions || '';
    textarea.placeholder = t('ai_project_instructions_placeholder');
    wrap.appendChild(textarea);

    return wrap;
}

/**
 * @param {string} [presetId]
 * @returns {string}
 */
function contentTypeHintText(presetId) {
    const preset = getInstructionPreset(presetId);
    return t(preset.instructionKey);
}

/**
 * @param {string} [presetId]
 */
function syncContentTypeHint(presetId) {
    const hint = document.getElementById('ai-content-type-hint');
    if (!(hint instanceof HTMLButtonElement)) return;
    const text = contentTypeHintText(presetId);
    hint.setAttribute('data-tooltip', text);
    hint.setAttribute('aria-label', text);
}

function syncContentTypePicker() {
    const picker = document.getElementById('ai-content-type')?.closest('.list-picker');
    const id = resolveInstructionPresetId(prefsCache.stylePreset);
    if (picker) picker.value = id;
    syncContentTypeHint(id);
}

async function flushLiveProjectNotes() {
    const notes = document.getElementById('ai-project-instructions');
    if (!(notes instanceof HTMLTextAreaElement)) return;
    if (notes.value === (prefsCache.projectInstructions || '')) return;
    await savePrefs({ projectInstructions: notes.value });
}

/**
 * Quiet cloud check: if a newer Flash / Sonnet / Opus / OpenAI tier is live,
 * show a one-line notice. Does not change the saved model. Local skips.
 * @param {HTMLElement} slot
 */
async function fillNewerCloudModelHint(slot) {
    const gen = ++newerModelCheckGen;
    if (!(slot instanceof HTMLElement)) return;
    if (!document.body?.classList.contains('view-ai-on')) return;

    const providerId = getAiProvider();
    const providerClass = resolveProviderClass(providerId, getAiBaseUrl());
    if (providerClass !== 'cloud') return;
    if (providerId !== 'gemini' && providerId !== 'anthropic' && providerId !== 'openai') return;

    const provider = getProvider(providerId);
    if (!provider?.listModels) return;

    const currentId = getAiModel() || provider.defaultModel || '';
    if (!currentId) return;

    try {
        const models = await provider.listModels(
            {
                apiKey: getAiApiKey(providerId),
                baseUrl: getAiBaseUrl(),
                model: currentId
            },
            {}
        );
        if (gen !== newerModelCheckGen || !slot.isConnected) return;
        const live = Array.isArray(models) ? models : [];
        const offer = getNewerDefaultOffer(providerId, currentId, live);
        if (!offer) return;
        const recommendedId = offer.recommendedId;
        if (!recommendedId || isNewerModelHintDismissed(providerId, currentId, recommendedId)) {
            return;
        }
        slot.replaceChildren(buildNewerModelHint(providerId, currentId, recommendedId));
        slot
            .closest('.ai-status-block')
            ?.querySelector('#ai-status-change')
            ?.setAttribute('hidden', '');
    } catch {
        // Stay quiet: a failed list must not nag or toast.
    }
}

/**
 * @param {string} providerId
 * @param {string} currentId
 * @param {string} recommendedId
 * @returns {HTMLDivElement}
 */
function buildNewerModelHint(providerId, currentId, recommendedId) {
    const card = el('div', 'ai-status-newer-card');
    card.id = 'ai-status-newer-hint';
    card.setAttribute('role', 'status');
    const modelLabel = getShortModelLabel(providerId, recommendedId, t) || recommendedId;
    const copy = el(
        'p',
        'ai-status-newer-copy',
        t('ai_status_newer_model', { model: modelLabel })
    );
    const actions = el('div', 'ai-status-newer-actions');
    const dismiss = document.createElement('button');
    dismiss.type = 'button';
    dismiss.className = 'btn-secondary ai-status-newer-dismiss';
    dismiss.dataset.aiAction = 'dismiss-newer-model';
    dismiss.dataset.provider = providerId;
    dismiss.dataset.current = currentId;
    dismiss.dataset.recommended = recommendedId;
    dismiss.textContent = t('ai_status_newer_model_dismiss');
    dismiss.setAttribute('aria-label', t('ai_status_newer_model_dismiss_aria'));
    const change = document.createElement('button');
    change.type = 'button';
    change.className = 'btn-primary ai-status-newer-apply';
    change.dataset.aiAction = 'apply-newer-model';
    change.dataset.provider = providerId;
    change.dataset.current = currentId;
    change.dataset.recommended = recommendedId;
    change.textContent = t('ai_status_newer_model_apply');
    change.setAttribute(
        'aria-label',
        t('ai_status_newer_model_apply_aria', { model: modelLabel })
    );
    actions.append(dismiss, change);
    card.append(copy, actions);
    return card;
}

function buildStatusBlock() {
    const wrap = el('div', 'ai-status-block');
    const provider = getProvider(getAiProvider());
    const providerId = getAiProvider();
    const providerClass = resolveProviderClass(providerId, getAiBaseUrl());
    const isLocal = providerClass === 'local';

    const modelId = getAiModel() || provider?.defaultModel || '';
    const modelLabel = getShortModelLabel(providerId, modelId, t) || modelId;
    const providerVendorLabel = getShortProviderLabel(providerId, t);
    const pathKey = isLocal ? 'ai_status_path_local' : 'ai_status_path_cloud';
    const line = el('div', 'ai-status-line');

    const pathRow = el('span', 'ai-status-path-row');
    pathRow.append(
        el('span', 'ai-status-path', t(pathKey)),
        el('span', 'ai-status-path-sep', '·'),
        el('span', 'ai-status-vendor', providerVendorLabel)
    );
    const providerLabel = el('span', 'ai-status-provider');
    providerLabel.append(pathRow, el('span', 'ai-status-model', modelLabel));
    line.appendChild(providerLabel);

    const change = document.createElement('button');
    change.type = 'button';
    change.id = 'ai-status-change';
    change.className = 'btn-secondary ai-status-change';
    change.dataset.aiAction = 'change';
    change.textContent = t('ai_status_change');
    line.appendChild(change);
    wrap.appendChild(line);

    const newerSlot = el('div', 'ai-status-newer-slot');
    wrap.appendChild(newerSlot);
    void fillNewerCloudModelHint(newerSlot);

    if (isLocal && getAiLocalModelUnloaded()) {
        const hint = el('p', 'settings-help ai-status-unloaded-hint', t('ai_status_unloaded_hint'));
        hint.id = 'ai-status-unloaded-hint';
        wrap.appendChild(hint);
    } else if (providerId === 'lmstudio') {
        const hint = el('p', 'settings-help ai-status-unloaded-hint', t('ai_status_local_eject_hint'));
        hint.id = 'ai-status-local-eject-hint';
        wrap.appendChild(hint);
    }

    return wrap;
}

/**
 * Asks Ollama to unload the connected model from RAM (installed file stays).
 * No confirm dialog: the panel shows the unloaded state.
 */
async function handleUnloadLocalModel() {
    const providerId = getAiProvider();
    const provider = getProvider(providerId);
    const providerClass = resolveProviderClass(providerId, getAiBaseUrl());
    if (providerClass !== 'local' || !provider?.supportsUnload) return;
    if (getAiLocalModelUnloaded()) return;

    const model = getAiModel() || provider?.defaultModel || '';
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 20000);
    try {
        await unloadOllamaModel(
            {
                baseUrl: getAiBaseUrl() || provider?.defaultBaseUrl,
                model
            },
            { signal: controller.signal }
        );
        setAiLocalModelUnloaded(true);
        refreshAiPanel();
    } catch {
        showAiInlineError(t('ai_status_unload_failed_toast'));
    } finally {
        clearTimeout(timer);
    }
}

/**
 * Fully disconnects AI (cloud or local). Requires set-up again via Connect.
 * Local also best-effort unloads the model from memory.
 */
async function handleDisconnectAi() {
    if (!isAiReady()) return;

    const providerId = getAiProvider();
    const provider = getProvider(providerId);
    const providerClass = resolveProviderClass(providerId, getAiBaseUrl());
    const isLocal = providerClass === 'local';
    const supportsUnload = Boolean(provider?.supportsUnload);
    const stillInMemory = isLocal && supportsUnload && !getAiLocalModelUnloaded();
    // Only mention clearing memory when the local runner supports unload and it is still loaded.
    const confirmKey = !isLocal
        ? 'ai_status_disconnect_confirm_cloud'
        : supportsUnload
          ? stillInMemory
              ? 'ai_status_disconnect_confirm_local'
              : 'ai_status_disconnect_confirm_cloud'
          : 'ai_status_disconnect_confirm_local_no_unload';

    const confirmed = await new Promise((resolve) => {
        showConfirm(t(confirmKey), () => resolve(true), () => resolve(false), {
            primaryLabel: t('ai_status_disconnect'),
            secondaryLabel: t('cancel_button'),
            character: 'rafa'
        });
    });
    if (!confirmed) return;

    if (stillInMemory) {
        const provider = getProvider(providerId);
        const model = getAiModel() || provider?.defaultModel || '';
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 12000);
        try {
            await unloadOllamaModel(
                {
                    baseUrl: getAiBaseUrl() || provider?.defaultBaseUrl,
                    model
                },
                { signal: controller.signal }
            );
        } catch {
            /* Still disconnect even if unload fails. */
        } finally {
            clearTimeout(timer);
        }
    }

    clearAiApiKey();
    setAiModel('', providerId);
    setAiLocalModelUnloaded(false);
    setAiConnected(false);
    closeSuggestionBox();
    syncAiSuggestionTriggers(false);
    document.dispatchEvent(new CustomEvent('algoloc:ai-connected-change'));
    closeAiSetupWizardModal({ silent: true });
    refreshAiPanel();
}

function buildEmptyConnect() {
    const wrap = el('div', 'ai-empty-state');

    wrap.appendChild(el('p', 'mode-panel-lead', t('ai_empty_connect_title')));

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'btn-primary btn-full-width';
    btn.id = 'ai-open-wizard-btn';
    btn.dataset.aiAction = 'connect';
    btn.textContent = t('ai_empty_connect_cta');
    wrap.appendChild(btn);

    wrap.appendChild(
        buildTipCharacterBlock({
            bubbleKey: 'ai_empty_connect_bubble',
            className: 'brand-tip-block ai-empty-character'
        })
    );
    return wrap;
}

function buildEmptyFile() {
    const wrap = el('div', 'ai-empty-state');
    const providerClass = resolveProviderClass(getAiProvider(), getAiBaseUrl());
    const isLocal = providerClass === 'local';
    const unloaded = isLocal && getAiLocalModelUnloaded();
    wrap.appendChild(
        buildTipCharacterBlock({
            bubbleKey: unloaded ? 'ai_empty_file_bubble_unloaded' : 'ai_empty_file_bubble',
            className: 'brand-tip-block ai-empty-character ai-empty-character--peer',
            layout: 'horizontal'
        })
    );
    return wrap;
}

