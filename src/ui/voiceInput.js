// src/ui/voiceInput.js
// Opt-in local voice input controller: mic capture, calm floating pill, Dictate & AI Voice-Edit.

import { t } from '../core/i18n.js';
import { getState } from '../core/state.js';
import { getDb } from '../core/db.js';
import { getDefaultLangPair } from '../core/langDefaults.js';
import { isAiReady } from '../core/aiSettings.js';
import { WEBGPU_ENGINE_STATE_EVENT, getWebGpuEngineState } from '../core/ai/providers/webgpu.js';
import { isCurrentAiJobLocked } from '../core/ai/aiJobLockStore.js';
import { hideTooltip } from './tooltip.js';
import { seedSegmentUndoBaseline, recordSegmentEdit } from '../core/segmentUndo.js';
import {
    extractPlainTextFromElement,
    getEditorTagProfile,
    getCanonicalSelectionOffsets,
    setCanonicalCaretOffset
} from '../core/inlineTokens.js';
import {
    isVoiceEnabled,
    hasVoiceBeenSetUp,
    markVoiceSetUp,
    getVoiceLangPref,
    setVoiceModePref,
    resolveDefaultVoiceModeForTarget,
    resolveWhisperLanguage,
    isVoiceSupportedOrigin,
    VOICE_PREFS_CHANGED_EVENT
} from '../core/voice/voicePrefs.js';
import { createDoubleShiftDetector } from '../core/voice/doubleShift.js';
import { buildDictatedTargetText, truncateHeardText } from '../core/voice/voiceFormat.js';
import {
    ensureWhisperPipeline,
    createMicRecorder,
    transcribeAudioFloat32,
    isWhisperPipelineReady,
    hasCachedWhisperModel
} from '../core/voice/whisperBrowser.js';
import { runSegmentVoiceEdit } from './aiSegmentActions.js';
import { insertIntoActiveSegment } from './segmentInsert.js';
import { showToast } from './toast.js';
import { getSegmentRowForEditorAction, activateSegmentRow } from './editor.js';

export { buildDictatedTargetText, truncateHeardText };

/** @typedef {'idle'|'confirm'|'loading'|'ready'|'listening'|'transcribing'|'applying'} VoiceState */

const MODAL_BLOCKERS = [
    'shortcutsModal',
    'messageBox',
    'saveProjectModal',
    'addTermModal',
    'settingsModal',
    'textInputModal',
    'changelogModal',
    'aboutModal',
    'charCountModal',
    'lmStudioModal',
    'sheetColumnModal',
    'batchPreviewModal',
    'batchRewriteModal',
    'projectStatsModal',
    'pseudoExportModal'
];

/** True when AI voice post-editing is both connected and visible via View > AI. */
function isAiVoiceEditAvailable() {
    return isAiReady() && document.body.classList.contains('view-ai-on');
}

/** @type {VoiceState} */
let voiceState = 'idle';
/** @type {'ai_edit' | 'dictate'} */
let sessionVoiceMode = 'ai_edit';
/** @type {HTMLElement | null} */
let activeRow = null;
/** @type {{ start: number, end: number } | null} */
let savedCaret = null;
/** Remembers the last caret/selection offset inside each target segment across mic clicks. */
const lastCaretByBox = new WeakMap();
/** @type {ReturnType<typeof createMicRecorder> | null} */
let activeRecorder = null;
/** @type {AbortController | null} */
let activeAbort = null;
/** Incremented on every cancel/reset to invalidate stale async work. */
let sessionGen = 0;
let loadPct = 0;
let sawModelDownload = false;
/** @type {'first' | 'cached'} */
let loadingMode = 'first';

/** @type {HTMLElement | null} */
let pillEl = null;
/** @type {HTMLElement | null} */
let liveRegionEl = null;
let listenersBound = false;

function recordActiveTargetCaret() {
    const sel = typeof window.getSelection === 'function' ? window.getSelection() : null;
    if (!sel || sel.rangeCount === 0) return;
    const anchor = sel.anchorNode instanceof Element ? sel.anchorNode : sel.anchorNode?.parentElement;
    const targetBox = anchor?.closest?.('#editor-container .text-box.target-editor');
    if (!(targetBox instanceof HTMLElement)) return;
    const offsets = getCanonicalSelectionOffsets(targetBox, getEditorTagProfile());
    lastCaretByBox.set(targetBox, offsets);
}

function updateMeterLevel(level) {
    if (!pillEl || pillEl.hasAttribute('hidden')) return;
    const clamped = Math.min(1, Math.max(0, Number(level) || 0));
    pillEl.style.setProperty('--voice-level', clamped.toFixed(3));
}

function buildApplyTooltip() {
    return t('voice_apply_tooltip');
}

function getLoadingStatusText() {
    if (loadingMode === 'cached') {
        return t('voice_status_loading_cached');
    }
    if (sawModelDownload && loadPct > 0) {
        return t('voice_status_loading', { pct: String(loadPct) });
    }
    return t('voice_status_loading_first');
}

function updateLoadingProgressUi() {
    if (!pillEl || pillEl.hasAttribute('hidden') || voiceState !== 'loading') return;
    const labelEl = pillEl.querySelector('.voice-pill-label');
    if (labelEl) {
        labelEl.textContent = getLoadingStatusText();
    }
    const track = pillEl.querySelector('.voice-pill-progress-track');
    const fill = pillEl.querySelector('.voice-pill-progress-fill');
    if (!track || !fill) {
        renderPill();
        return;
    }
    if (loadPct > 0) {
        const clamped = Math.max(0, Math.min(100, loadPct));
        track.classList.remove('is-indeterminate');
        track.setAttribute('aria-valuenow', String(clamped));
        fill.style.setProperty('--voice-progress', `${clamped}%`);
    } else {
        track.classList.add('is-indeterminate');
        track.removeAttribute('aria-valuenow');
        fill.style.removeProperty('--voice-progress');
    }
}

function ensureLiveRegion() {
    if (liveRegionEl && document.body.contains(liveRegionEl)) return liveRegionEl;
    const node = document.createElement('div');
    node.id = 'voice-live-announcer';
    node.className = 'visually-hidden';
    node.setAttribute('aria-live', 'polite');
    node.setAttribute('aria-atomic', 'true');
    document.body.appendChild(node);
    liveRegionEl = node;
    return node;
}

function announceVoiceState(message) {
    if (!message) return;
    const region = ensureLiveRegion();
    if (region.textContent !== message) {
        region.textContent = message;
    }
}

function isBlockingModalOpen() {
    return MODAL_BLOCKERS.some((id) => !document.getElementById(id)?.classList.contains('hidden'));
}

function canTriggerVoiceFromKeyboard(activeEl) {
    if (!isVoiceEnabled()) return false;
    const editorApp = document.getElementById('editor-app');
    const editorContainer = document.getElementById('editor-container');
    if (!editorApp || editorApp.hasAttribute('hidden')) return false;
    if (!editorContainer || editorContainer.classList.contains('is-hidden')) return false;
    if (isBlockingModalOpen()) return false;
    if (
        activeEl?.closest?.(
            '[data-note-input], #editor-search-input, #editor-replace-input, #tm-glos-search-input, #ai-project-instructions'
        )
    ) {
        return false;
    }
    return true;
}

function ensurePillElement() {
    if (pillEl && document.body.contains(pillEl)) return pillEl;
    const el = document.createElement('div');
    el.id = 'voice-input-pill';
    el.className = 'voice-pill is-hidden';
    el.setAttribute('role', 'region');
    el.setAttribute('aria-label', t('voice_pill_aria'));
    el.setAttribute('hidden', '');

    el.addEventListener('click', (event) => {
        const target = event.target instanceof Element ? event.target.closest('button') : null;
        if (!target) return;

        const action = target.dataset.voiceAction;
        if (action === 'confirm-download') {
            void confirmAndDownloadModel();
        } else if (action === 'start-listening') {
            void startListeningFromReady();
        } else if (action === 'stop') {
            void stopAndApplyVoiceInput();
        } else if (action === 'cancel') {
            cancelVoiceInput();
        } else if (action === 'mode-ai') {
            sessionVoiceMode = 'ai_edit';
            setVoiceModePref('ai_edit');
            renderPill();
        } else if (action === 'mode-dictate') {
            sessionVoiceMode = 'dictate';
            setVoiceModePref('dictate');
            renderPill();
        }
    });

    document.body.appendChild(el);
    pillEl = el;
    return el;
}

function syncRowMicVisuals() {
    document.querySelectorAll('#editor-container .segment-row.is-voice-active').forEach((row) => {
        if (row !== activeRow || voiceState === 'idle') {
            row.classList.remove('is-voice-active');
        }
    });
    document.querySelectorAll('#editor-container [data-action="toggle-voice-input"]').forEach((btn) => {
        const row = btn.closest('.segment-row');
        const active = Boolean(activeRow && row === activeRow && voiceState !== 'idle');
        btn.classList.toggle('is-recording', active && voiceState === 'listening');
        btn.classList.toggle('is-busy', active && voiceState !== 'listening');
        btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
}

function positionPill() {
    if (!pillEl || pillEl.hasAttribute('hidden') || !activeRow || !document.body.contains(activeRow)) {
        return;
    }

    const anchor =
        activeRow.querySelector('.segment-col.segment-target') ||
        activeRow.querySelector('.text-box.target-editor') ||
        activeRow;
    const rect = anchor.getBoundingClientRect();
    const vw = window.innerWidth || document.documentElement.clientWidth || 1024;
    const vh = window.innerHeight || document.documentElement.clientHeight || 768;

    const pillRect = pillEl.getBoundingClientRect();
    const pillWidth = Math.max(240, pillRect.width || 320);
    const pillHeight = Math.max(48, pillRect.height || 64);
    const margin = 12;

    let left = rect.right - pillWidth;
    if (left < margin) left = rect.left;
    left = Math.max(margin, Math.min(vw - pillWidth - margin, left));

    const spaceBelow = vh - rect.bottom;
    let top = spaceBelow >= pillHeight + 16 ? rect.bottom + 8 : rect.top - pillHeight - 8;
    top = Math.max(margin, Math.min(vh - pillHeight - margin, top));

    pillEl.style.left = `${Math.round(left)}px`;
    pillEl.style.top = `${Math.round(top)}px`;
}

function createActionButton(action, label, className) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = className;
    btn.dataset.voiceAction = action;
    btn.textContent = label;
    return btn;
}

function renderPill() {
    const el = ensurePillElement();
    el.setAttribute('aria-label', t('voice_pill_aria'));
    syncRowMicVisuals();

    if (voiceState === 'idle' || !activeRow) {
        hideTooltip();
        el.style.removeProperty('--voice-level');
        el.classList.remove('is-wide-card');
        el.classList.add('is-hidden');
        el.setAttribute('hidden', '');
        el.replaceChildren();
        return;
    }

    el.classList.remove('is-hidden');
    el.classList.toggle(
        'is-wide-card',
        voiceState === 'confirm' || voiceState === 'loading' || voiceState === 'ready'
    );
    el.removeAttribute('hidden');
    el.replaceChildren();

    const header = document.createElement('div');
    header.className = 'voice-pill-main';

    const statusWrap = document.createElement('div');
    statusWrap.className = 'voice-pill-status';

    const indicator = document.createElement('span');
    if (voiceState === 'listening') {
        indicator.className = 'voice-pill-dot is-listening';
    } else if (voiceState === 'confirm' || voiceState === 'ready') {
        indicator.className = 'voice-pill-dot is-ready';
    } else {
        indicator.className = 'voice-pill-spinner';
    }
    indicator.setAttribute('aria-hidden', 'true');
    statusWrap.appendChild(indicator);

    const statusText = document.createElement('span');
    statusText.className = 'voice-pill-label';

    if (voiceState === 'confirm') {
        statusText.textContent = t('voice_confirm_title');
    } else if (voiceState === 'loading') {
        statusText.textContent = getLoadingStatusText();
    } else if (voiceState === 'ready') {
        statusText.textContent = t('voice_ready_title');
    } else if (voiceState === 'listening') {
        statusText.textContent = t('voice_status_listening');
    } else if (voiceState === 'transcribing') {
        statusText.textContent = t('voice_status_transcribing');
    } else if (voiceState === 'applying') {
        statusText.textContent = getWebGpuEngineState().state === 'warming'
            ? t('ai_webgpu_status_warming')
            : t('voice_status_applying');
    }

    statusWrap.appendChild(statusText);
    if (voiceState === 'listening') {
        const meter = document.createElement('span');
        meter.className = 'voice-meter';
        meter.setAttribute('aria-hidden', 'true');
        for (let i = 0; i < 5; i += 1) {
            const bar = document.createElement('span');
            bar.className = 'voice-meter-bar';
            meter.appendChild(bar);
        }
        statusWrap.appendChild(meter);
    }
    header.appendChild(statusWrap);

    const controls = document.createElement('div');
    controls.className = 'voice-pill-actions';

    if (voiceState === 'confirm') {
        controls.appendChild(
            createActionButton('confirm-download', t('voice_confirm_btn'), 'voice-pill-btn voice-pill-btn--primary')
        );
    } else if (voiceState === 'ready') {
        controls.appendChild(
            createActionButton('start-listening', t('voice_ready_start_btn'), 'voice-pill-btn voice-pill-btn--primary')
        );
    } else if (voiceState === 'listening') {
        const hasSource = Boolean(String(activeRow.dataset.sourcePlain || '').trim());
        if (isAiVoiceEditAvailable() && hasSource) {
            const mode = sessionVoiceMode;
            const modeGroup = document.createElement('div');
            modeGroup.className = 'voice-pill-modes';
            modeGroup.setAttribute('role', 'group');
            modeGroup.setAttribute('aria-label', t('voice_mode_group_aria'));

            const aiBtn = createActionButton(
                'mode-ai',
                t('voice_mode_ai_edit'),
                `voice-pill-mode-btn${mode === 'ai_edit' ? ' is-active' : ''}`
            );
            aiBtn.setAttribute('aria-pressed', mode === 'ai_edit' ? 'true' : 'false');
            aiBtn.setAttribute('data-tooltip', t('voice_mode_ai_tooltip'));

            const dictBtn = createActionButton(
                'mode-dictate',
                t('voice_mode_dictate'),
                `voice-pill-mode-btn${mode === 'dictate' ? ' is-active' : ''}`
            );
            dictBtn.setAttribute('aria-pressed', mode === 'dictate' ? 'true' : 'false');
            dictBtn.setAttribute('data-tooltip', t('voice_mode_dictate_tooltip'));

            modeGroup.append(aiBtn, dictBtn);
            controls.appendChild(modeGroup);
        }

        const applyBtn = createActionButton(
            'stop',
            t('voice_stop_btn'),
            'voice-pill-btn voice-pill-btn--primary'
        );
        applyBtn.setAttribute('data-tooltip', buildApplyTooltip());
        controls.appendChild(applyBtn);
    }

    const cancelBtn = createActionButton(
        'cancel',
        t('voice_cancel_btn'),
        'voice-pill-btn voice-pill-btn--ghost'
    );
    cancelBtn.setAttribute('data-tooltip', t('voice_cancel_tooltip'));
    controls.appendChild(cancelBtn);

    header.appendChild(controls);
    el.appendChild(header);

    if (voiceState === 'confirm') {
        const note = document.createElement('div');
        note.className = 'voice-pill-note';
        note.textContent = t('voice_confirm_note');
        el.appendChild(note);
    } else if (voiceState === 'loading') {
        const track = document.createElement('div');
        track.className = 'voice-pill-progress-track';
        track.setAttribute('role', 'progressbar');
        track.setAttribute('aria-valuemin', '0');
        track.setAttribute('aria-valuemax', '100');
        const fill = document.createElement('div');
        fill.className = 'voice-pill-progress-fill';
        if (loadPct > 0) {
            const clamped = Math.max(0, Math.min(100, loadPct));
            track.setAttribute('aria-valuenow', String(clamped));
            fill.style.setProperty('--voice-progress', `${clamped}%`);
        } else {
            track.classList.add('is-indeterminate');
        }
        track.appendChild(fill);
        el.appendChild(track);
        if (loadingMode === 'first') {
            const note = document.createElement('div');
            note.className = 'voice-pill-note';
            note.textContent = t('voice_loading_edu_note');
            el.appendChild(note);
        }
    } else if (voiceState === 'ready') {
        const note = document.createElement('div');
        note.className = 'voice-pill-note';
        note.textContent = t('voice_ready_note');
        el.appendChild(note);
    } else if (voiceState === 'listening') {
        const hint = document.createElement('div');
        hint.className = 'voice-pill-hint';
        hint.textContent = t('voice_hint_keys');
        el.appendChild(hint);
    }

    positionPill();
}

function classifyMicError(err) {
    const name = String(err?.name || err?.message || '');
    if (name === 'NotAllowedError' || name === 'PermissionDeniedError' || name === 'SecurityError') {
        return 'voice_error_mic_denied';
    }
    if (name === 'NotFoundError' || name === 'DevicesNotFoundError' || name === 'mic_unavailable') {
        return 'voice_error_no_mic';
    }
    return 'voice_error_mic_denied';
}

async function resolveProjectTargetLanguage() {
    const projectId = getState('currentProjectId');
    if (projectId) {
        try {
            const project = await getDb().projects.get(projectId);
            if (project?.targetLang) return project.targetLang;
        } catch {
            /* fall back to global defaults */
        }
    }
    return getDefaultLangPair().targetLang || 'en';
}

function resetSession() {
    sessionGen += 1;
    if (activeRecorder) {
        activeRecorder.cancel();
        activeRecorder = null;
    }
    if (activeAbort) {
        activeAbort.abort();
        activeAbort = null;
    }
    const prevRow = activeRow;
    const caretToRestore = savedCaret;
    voiceState = 'idle';
    sessionVoiceMode = 'ai_edit';
    activeRow = null;
    savedCaret = null;
    loadPct = 0;
    sawModelDownload = false;
    loadingMode = 'first';
    renderPill();
    if (prevRow && document.body.contains(prevRow)) {
        const box = prevRow.querySelector('.text-box.target-editor');
        if (box instanceof HTMLElement) {
            box.focus();
            if (caretToRestore) {
                setCanonicalCaretOffset(box, caretToRestore.end, getEditorTagProfile());
            }
        }
    }
}

async function startListeningNow(myGen) {
    if (myGen !== sessionGen) return;

    const recorder = createMicRecorder({
        onLevel: updateMeterLevel,
        onMaxDuration: () => {
            if (myGen === sessionGen && voiceState === 'listening') {
                void stopAndApplyVoiceInput();
            }
        }
    });
    activeRecorder = recorder;

    try {
        await recorder.start();
    } catch (err) {
        if (myGen !== sessionGen) {
            recorder.cancel();
            return;
        }
        activeRecorder = null;
        resetSession();
        showToast(t(classifyMicError(err)), { durationMs: 4500 });
        return;
    }

    if (myGen !== sessionGen) {
        recorder.cancel();
        return;
    }

    voiceState = 'listening';
    announceVoiceState(t('voice_status_listening'));
    renderPill();
}

async function loadModelAndProceed(myGen, { cached }) {
    loadingMode = cached ? 'cached' : 'first';
    loadPct = 0;
    sawModelDownload = false;
    voiceState = 'loading';
    announceVoiceState(
        t(loadingMode === 'cached' ? 'voice_status_loading_cached' : 'voice_status_loading_first')
    );
    renderPill();

    try {
        await ensureWhisperPipeline({
            onProgress: ({ pct, cached: isCached, downloading }) => {
                if (myGen !== sessionGen) return;
                const isFirstDownload = loadingMode === 'first' && Boolean(downloading || (!isCached && pct !== null && pct < 100));
                let changed = false;
                if (isFirstDownload && !sawModelDownload) {
                    sawModelDownload = true;
                    changed = true;
                }
                if (pct !== null && pct !== loadPct) {
                    loadPct = pct;
                    changed = true;
                }
                if (changed) {
                    updateLoadingProgressUi();
                }
            }
        });
    } catch {
        if (myGen !== sessionGen) return;
        resetSession();
        showToast(t('voice_error_model_load'), { durationMs: 4200 });
        return;
    }

    if (myGen !== sessionGen) return;
    markVoiceSetUp();

    if (cached) {
        await startListeningNow(myGen);
    } else {
        voiceState = 'ready';
        announceVoiceState(t('voice_ready_title'));
        renderPill();
    }
}

async function confirmAndDownloadModel() {
    if (voiceState !== 'confirm' || !activeRow) return;
    await loadModelAndProceed(sessionGen, { cached: false });
}

async function startListeningFromReady() {
    if (voiceState !== 'ready' || !activeRow) return;
    await startListeningNow(sessionGen);
}

/**
 * Starts listening on the given segment row (asks confirmation before the one-time download).
 * @param {HTMLElement} row
 */
export async function startVoiceInputForRow(row) {
    if (!row || !isVoiceEnabled()) return;
    if (voiceState !== 'idle') return;

    if (!isVoiceSupportedOrigin()) {
        showToast(t('voice_error_offline_file'), { durationMs: 4200 });
        return;
    }
    if (isCurrentAiJobLocked()) {
        showToast(t('voice_error_job_locked'), { durationMs: 3500 });
        return;
    }

    const targetBox = row.querySelector('.text-box.target-editor');
    if (!(targetBox instanceof HTMLElement)) return;

    const profile = getEditorTagProfile();
    const initialPlain = extractPlainTextFromElement(targetBox, profile);
    sessionVoiceMode = isAiVoiceEditAvailable()
        ? resolveDefaultVoiceModeForTarget(initialPlain)
        : 'dictate';
    const sel = typeof window.getSelection === 'function' ? window.getSelection() : null;
    const anchor = sel && sel.rangeCount > 0
        ? (sel.anchorNode instanceof Element ? sel.anchorNode : sel.anchorNode?.parentElement)
        : null;
    const hasLiveSelection = Boolean(anchor && targetBox.contains(anchor));
    if (hasLiveSelection) {
        savedCaret = getCanonicalSelectionOffsets(targetBox, profile);
        lastCaretByBox.set(targetBox, savedCaret);
    } else if (lastCaretByBox.has(targetBox)) {
        savedCaret = lastCaretByBox.get(targetBox) || null;
    } else {
        const plainLen = initialPlain.length;
        savedCaret = { start: plainLen, end: plainLen };
    }

    activateSegmentRow(row);

    const myGen = ++sessionGen;
    activeRow = row;
    row.classList.add('is-voice-active');

    loadPct = 0;
    sawModelDownload = false;

    if (isWhisperPipelineReady()) {
        await startListeningNow(myGen);
        return;
    }

    const cached = await hasCachedWhisperModel();
    if (myGen !== sessionGen) return;

    if (cached) {
        markVoiceSetUp();
        await loadModelAndProceed(myGen, { cached: true });
        return;
    }

    voiceState = 'confirm';
    announceVoiceState(t('voice_confirm_title'));
    renderPill();
}

/**
 * Stops recording, transcribes audio locally, and applies Dictate or AI Voice-Edit.
 */
export async function stopAndApplyVoiceInput() {
    if (voiceState !== 'listening' || !activeRecorder || !activeRow) return;

    const myGen = sessionGen;
    const row = activeRow;
    const recorder = activeRecorder;
    const caretSnapshot = savedCaret;
    activeRecorder = null;

    voiceState = 'transcribing';
    announceVoiceState(t('voice_status_transcribing'));
    renderPill();

    let float32Audio;
    try {
        float32Audio = await recorder.stop();
    } catch {
        if (myGen !== sessionGen) return;
        resetSession();
        showToast(t('voice_toast_nothing_heard'), { durationMs: 3200 });
        return;
    }

    if (myGen !== sessionGen) return;

    if (!float32Audio || float32Audio.length === 0) {
        resetSession();
        showToast(t('voice_toast_nothing_heard'), { durationMs: 3200 });
        return;
    }

    let transcript = '';
    try {
        const targetLang = await resolveProjectTargetLanguage();
        const language = resolveWhisperLanguage(getVoiceLangPref(), targetLang);
        transcript = await transcribeAudioFloat32(float32Audio, { language });
    } catch {
        if (myGen !== sessionGen) return;
        resetSession();
        showToast(t('voice_error_model_load'), { durationMs: 4200 });
        return;
    }

    if (myGen !== sessionGen) return;

    if (!transcript) {
        resetSession();
        showToast(t('voice_toast_nothing_heard'), { durationMs: 3200 });
        return;
    }

    const targetBox = row.querySelector('.text-box.target-editor');
    if (!(targetBox instanceof HTMLElement)) {
        resetSession();
        return;
    }

    activateSegmentRow(row);
    const profile = getEditorTagProfile();
    const priorPlain = extractPlainTextFromElement(targetBox, profile);
    seedSegmentUndoBaseline(targetBox, priorPlain);

    const source = String(row.dataset.sourcePlain || '');
    const hasSource = Boolean(source.trim());
    const useAiEdit = isAiVoiceEditAvailable() && hasSource && sessionVoiceMode === 'ai_edit';

    if (!useAiEdit) {
        const start = caretSnapshot ? Math.min(caretSnapshot.start, priorPlain.length) : priorPlain.length;
        const end = caretSnapshot ? Math.min(caretSnapshot.end, priorPlain.length) : priorPlain.length;
        const { nextText, caretOffset } = buildDictatedTargetText(priorPlain, start, end, transcript);

        const applied = await insertIntoActiveSegment(nextText, {
            mode: 'replace',
            aiDraft: false
        });
        if (myGen !== sessionGen) return;

        resetSession();
        if (applied) {
            recordSegmentEdit(targetBox, nextText);
            setCanonicalCaretOffset(targetBox, caretOffset, profile);
            lastCaretByBox.set(targetBox, { start: caretOffset, end: caretOffset });
        }
        return;
    }

    voiceState = 'applying';
    announceVoiceState(t('voice_status_applying'));
    renderPill();

    const controller = new AbortController();
    activeAbort = controller;

    const result = await runSegmentVoiceEdit({
        source,
        blockId: Number(row.dataset.blockId),
        sentenceIndex: Number(row.dataset.sentenceIndex),
        currentTarget: priorPlain,
        spokenText: transcript,
        signal: controller.signal
    });

    if (myGen !== sessionGen) return;
    activeAbort = null;

    if (!result.ok || !result.text.trim()) {
        resetSession();
        showToast(t(result.errorKey || 'voice_error_ai_failed'), { durationMs: 7500 });
        return;
    }

    const applied = await insertIntoActiveSegment(result.text, {
        mode: 'replace',
        aiDraft: false,
        forceUnvalidated: true
    });

    if (myGen !== sessionGen) return;
    resetSession();

    if (applied) {
        recordSegmentEdit(targetBox, result.text);
        setCanonicalCaretOffset(targetBox, result.text.length, profile);
        lastCaretByBox.set(targetBox, { start: result.text.length, end: result.text.length });
    }
}

/** Cancels any active loading, listening, or AI-applying voice session. */
export function cancelVoiceInput() {
    if (voiceState === 'idle') return;
    resetSession();
}

/**
 * Toggles voice input for a specific segment row (click on mic icon or shortcut).
 * @param {HTMLElement | null} row
 */
export async function toggleVoiceInputForRow(row) {
    if (!row) return;
    if (voiceState === 'listening' && activeRow === row) {
        await stopAndApplyVoiceInput();
        return;
    }
    if (voiceState !== 'idle') {
        cancelVoiceInput();
        return;
    }
    await startVoiceInputForRow(row);
}

/**
 * Toggles voice input for the active/focused segment.
 */
export async function toggleVoiceInputForActiveSegment() {
    if (!isVoiceEnabled()) return;
    if (voiceState === 'listening') {
        await stopAndApplyVoiceInput();
        return;
    }
    if (voiceState !== 'idle') {
        cancelVoiceInput();
        return;
    }
    const row = getSegmentRowForEditorAction();
    if (row) {
        await startVoiceInputForRow(row);
    }
}

/**
 * Installs global Voice keyboard handlers (Double-tap Shift, Enter to apply, Esc to cancel)
 * and cleans up active recording if Voice is turned off or window unloads.
 */
export function initVoiceInput() {
    if (listenersBound) return;
    document.addEventListener(WEBGPU_ENGINE_STATE_EVENT, () => {
        if (voiceState === 'applying') {
            renderPill();
        }
    });

    listenersBound = true;

    void hasCachedWhisperModel().then((cached) => {
        if (cached) markVoiceSetUp();
    });

    const doubleShift = createDoubleShiftDetector({
        onTrigger: () => {
            if (voiceState === 'listening') {
                void stopAndApplyVoiceInput();
                return;
            }
            if (voiceState === 'ready') {
                void startListeningFromReady();
                return;
            }
            if (voiceState !== 'idle') return;
            if (!canTriggerVoiceFromKeyboard(document.activeElement)) return;
            if (!isWhisperPipelineReady() && !hasVoiceBeenSetUp()) return;
            void toggleVoiceInputForActiveSegment();
        }
    });

    document.addEventListener('keydown', (event) => {
        const isPlainEnter =
            event.key === 'Enter' &&
            !event.ctrlKey &&
            !event.metaKey &&
            !event.altKey &&
            !event.shiftKey;

        if (voiceState === 'listening') {
            if (isPlainEnter) {
                event.preventDefault();
                event.stopPropagation();
                void stopAndApplyVoiceInput();
                return;
            }
            if (event.key === 'Escape') {
                event.preventDefault();
                event.stopPropagation();
                cancelVoiceInput();
                return;
            }
        } else if (voiceState === 'confirm' && isPlainEnter) {
            event.preventDefault();
            event.stopPropagation();
            void confirmAndDownloadModel();
            return;
        } else if (voiceState === 'ready' && isPlainEnter) {
            event.preventDefault();
            event.stopPropagation();
            void startListeningFromReady();
            return;
        } else if (voiceState !== 'idle' && event.key === 'Escape') {
            event.preventDefault();
            event.stopPropagation();
            cancelVoiceInput();
            return;
        }

        if (!canTriggerVoiceFromKeyboard(document.activeElement)) {
            doubleShift.reset();
            return;
        }
        doubleShift.handleKeyDown(event);
    }, true);

    document.addEventListener('keyup', (event) => {
        if (!canTriggerVoiceFromKeyboard(document.activeElement)) {
            doubleShift.reset();
            return;
        }
        doubleShift.handleKeyUp(event);
    }, true);

    document.addEventListener(VOICE_PREFS_CHANGED_EVENT, () => {
        if (!isVoiceEnabled() && voiceState !== 'idle') {
            cancelVoiceInput();
        }
    });

    document.addEventListener('algoloc-language-changed', () => {
        if (voiceState !== 'idle') {
            renderPill();
        }
    });

    document.addEventListener('selectionchange', recordActiveTargetCaret);
    document.addEventListener('keyup', recordActiveTargetCaret, true);
    document.addEventListener('mouseup', recordActiveTargetCaret, true);

    window.addEventListener('blur', () => doubleShift.reset());
    window.addEventListener('resize', () => positionPill());
    window.addEventListener('scroll', () => positionPill(), true);
    window.addEventListener('pagehide', () => cancelVoiceInput());
}
