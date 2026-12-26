// src/ui/aiSuggestionBox.js
// Inline single-card AI suggestion box with live token streaming (real inline tag chips),
// "Another version" + Previous/Next history, Shorten, and Refine.

import { t, tp } from '../core/i18n.js';
import { getState } from '../core/state.js';
import {
    isAiReady,
    getAiLocalModelUnloaded,
    setAiLocalModelUnloaded
} from '../core/aiSettings.js';
import { WEBGPU_ENGINE_STATE_EVENT, getWebGpuEngineState } from '../core/ai/providers/webgpu.js';
import { getProjectAiPreferences } from '../core/projectStore.js';
import { hashForAiMeta } from '../core/ai/segmentTranslate.js';
import {
    applyAiCandidateToActiveSegment,
    runSegmentAi,
    runSegmentRewrite
} from './aiSegmentActions.js';
import {
    subscribeAiJobLock,
    isCurrentAiJobLocked
} from '../core/ai/aiJobLockStore.js';
import { formatShortcut, defaultShortcutConfig } from '../core/shortcutRegistry.js';
import { renderInlineTokens, getEditorTagProfile } from '../core/inlineTokens.js';
import { getTargetEditorRenderOptions } from './tagEditor.js';
import {
    computeSuggestionBoxRect,
    buildSuggestionCacheKey,
    suggestShortenLimit,
    suggestionCharCountMeta,
    AI_SUGGESTION_MIN_WIDTH,
    AI_SUGGESTION_COMPACT_MIN_WIDTH,
    AI_SUGGESTION_PLACEMENT_HEIGHT
} from './aiSuggestionGeometry.js';
import { createAiBusySpinner } from './aiDomHelpers.js';
import { isFocusOnEditorChrome, restoreSegmentTargetFocus } from './editorFocus.js';

const OPEN_DEBOUNCE_MS = 180;
const STILL_THINKING_MS = 10000;
const ASSIST_TIMEOUT_MS = 60000;
const BOX_ID = 'ai-suggestion-box';

/** @type {HTMLElement|null} */
let boxEl = null;
/** @type {HTMLElement|null} */
let anchorRow = null;
/** @type {{ source: string, blockId: number, sentenceIndex: number, segmentId: number|null, validated: boolean } | null} */
let activeSegment = null;

/**
 * @typedef {{
 *   text: string,
 *   issues: import('../core/ai/aiValidate.js').AiValidateIssue[],
 *   aiMeta: object|null,
 *   charCountContext: { previous: number, limit: number|null }|null
 * }} DraftHistoryItem
 */

/** @type {DraftHistoryItem[]} */
let draftHistory = [];
let historyIndex = -1;

let busy = false;
/** @type {''|'translate'|'variant'|'retry'|'shorten'|'shorten-retry'|'refine'} */
let busyMode = '';
let warmingEngine = false;
let lastError = '';
/** @type {''|'translate'|'variant'|'shorten'|'refine'} */
let lastFailedAction = '';
/** @type {AbortController|null} */
let abortController = null;
/** @type {ReturnType<typeof setTimeout>|null} */
let assistTimeoutTimer = null;
let assistTimedOut = false;
/** @type {ReturnType<typeof setTimeout>|null} */
let stillThinkingTimer = null;
let stillThinking = false;
/** @type {ReturnType<typeof setTimeout>|null} */
let openDebounceTimer = null;
/** @type {number|null} */
let rafPos = null;
let rafFollowRow = true;
/** @type {'below'|'above'|null} */
let lockedPlacement = null;
/** @type {ResizeObserver|null} */
let editorResizeObserver = null;
let inited = false;
let boxOpen = false;

/** @type {number|null} */
let shortenMaxDraft = null;
let refineDraft = '';

/** @type {Map<string, { history: DraftHistoryItem[], index: number, summary: any }>} */
const sessionCache = new Map();

function currentDraft() {
    if (historyIndex >= 0 && historyIndex < draftHistory.length) {
        return draftHistory[historyIndex];
    }
    return null;
}

export function isSuggestionBoxBusy() {
    return busy;
}

export function isSuggestionBoxOpen() {
    return boxOpen;
}

export function initAiSuggestionBox() {
    if (inited) return;
    inited = true;

    ensureBoxElement();

    document.addEventListener('click', onDocumentClick, true);
    document.addEventListener('keydown', onDocumentKeydown, true);
    window.addEventListener('resize', () => scheduleReposition({ followRow: false }));

    const editor = document.getElementById('editor-container');
    editor?.addEventListener('scroll', () => scheduleReposition({ followRow: true }), {
        passive: true
    });

    const center =
        document.querySelector('.editor-center-column') ||
        document.querySelector('.workspace-main') ||
        editor?.parentElement;
    if (center && typeof ResizeObserver !== 'undefined') {
        editorResizeObserver = new ResizeObserver(() => scheduleReposition({ followRow: false }));
        editorResizeObserver.observe(center);
    }

    document.addEventListener(WEBGPU_ENGINE_STATE_EVENT, (event) => {
        if (!boxOpen || !busy) return;
        const st = event?.detail?.state;
        const nextWarm = st === 'warming';
        if (nextWarm !== warmingEngine) {
            warmingEngine = nextWarm;
            renderBoxBody();
        }
    });

    subscribeAiJobLock(() => {
        if (isCurrentAiJobLocked() && boxOpen) {
            closeSuggestionBox();
        } else {
            renderBoxBody();
        }
    });

    document.addEventListener('algoloc:ai-connected-change', () => {
        if (!isAiReady() && boxOpen) closeSuggestionBox();
    });
}

export async function openSuggestionBoxForRow(row, options = {}) {
    if (!(row instanceof HTMLElement)) return;
    if (!canOpenSuggestionBox()) return;
    if (isCurrentAiJobLocked()) return;

    const source = String(row.dataset.sourcePlain || '').trim();
    if (!source) return;

    const sameRow =
        boxOpen &&
        anchorRow === row &&
        Number(row.dataset.segmentId) === activeSegment?.segmentId;

    if (sameRow && !options.forceTranslateAgain && !options.skipToggle) {
        closeSuggestionBox();
        return;
    }

    if (boxOpen && anchorRow && anchorRow !== row) {
        closeSuggestionBox({ keepBusyAbort: false });
    }

    anchorRow = row;
    activeSegment = {
        source: row.dataset.sourcePlain || '',
        blockId: Number(row.dataset.blockId),
        sentenceIndex: Number(row.dataset.sentenceIndex),
        segmentId: row.dataset.segmentId != null ? Number(row.dataset.segmentId) : null,
        validated: row.dataset.validated === 'true'
    };

    boxOpen = true;
    setTriggerExpanded(row, true);
    showBox();
    repositionBox();
    row.querySelector('[data-action="open-ai-suggestion"]')?.blur();

    if (options.forceTranslateAgain) {
        await runTranslate({ bypassCache: true });
        return;
    }

    const cacheKey = await buildCacheKeyForActive();
    const cached = cacheKey ? sessionCache.get(cacheKey) : null;
    if (cached && cached.history.length) {
        draftHistory = cached.history.map((item) => ({ ...item }));
        historyIndex = Math.min(Math.max(0, cached.index), draftHistory.length - 1);
        lastError = '';
        lastFailedAction = '';
        busy = false;
        busyMode = '';
        shortenMaxDraft = null;
        refineDraft = '';
        renderBoxBody();
        emitBusyChange();
        return;
    }

    clearOpenDebounce();
    busy = true;
    busyMode = 'translate';
    warmingEngine = getWebGpuEngineState().state === 'warming';
    lastError = '';
    lastFailedAction = '';
    draftHistory = [];
    historyIndex = -1;
    refineDraft = '';
    renderBoxBody();
    emitBusyChange();

    openDebounceTimer = setTimeout(() => {
        openDebounceTimer = null;
        void runTranslate({ bypassCache: false });
    }, OPEN_DEBOUNCE_MS);
}

export function closeSuggestionBox() {
    const row = anchorRow;
    const active = document.activeElement;
    const restoreTarget =
        Boolean(boxEl && active instanceof Node && boxEl.contains(active)) ||
        isFocusOnEditorChrome(active);

    clearOpenDebounce();
    clearAssistTimeout();
    if (abortController) {
        abortController.abort();
        abortController = null;
    }
    busy = false;
    busyMode = '';
    warmingEngine = false;
    lastError = '';
    lastFailedAction = '';
    draftHistory = [];
    historyIndex = -1;
    shortenMaxDraft = null;
    refineDraft = '';

    if (anchorRow) setTriggerExpanded(anchorRow, false);
    anchorRow = null;
    activeSegment = null;
    boxOpen = false;
    lockedPlacement = null;
    hideBox();
    emitBusyChange();
    if (restoreTarget) {
        queueMicrotask(() => restoreSegmentTargetFocus(row));
    }
}

export function closeSuggestionBoxIfSegmentChanged(next) {
    if (!boxOpen || !activeSegment) return;
    const same =
        activeSegment.segmentId === (next?.segmentId != null ? Number(next.segmentId) : null) &&
        activeSegment.blockId === Number(next?.blockId) &&
        activeSegment.sentenceIndex === Number(next?.sentenceIndex);
    if (!same) closeSuggestionBox();
}

export async function translateActiveSegmentWithAi() {
    if (!canOpenSuggestionBox()) return;
    const row =
        document.querySelector('#editor-container .segment-row.state-active') ||
        document.querySelector('#editor-container .segment-row:has(.text-box.target-editor:focus-within)');
    if (!(row instanceof HTMLElement)) return;

    const alreadyOpenOnRow =
        boxOpen &&
        anchorRow === row &&
        Number(row.dataset.segmentId) === activeSegment?.segmentId;

    if (alreadyOpenOnRow) {
        await openSuggestionBoxForRow(row, { forceTranslateAgain: true, skipToggle: true });
        return;
    }
    await openSuggestionBoxForRow(row, { skipToggle: true });
}

export async function applyAiCandidateAtIndex(index = 0) {
    if (index !== 0) return false;
    if (!boxOpen || busy || isCurrentAiJobLocked()) return false;
    const draft = currentDraft();
    if (!draft?.text) return false;

    const applied = await applyAiCandidateToActiveSegment(draft.text, draft.aiMeta);
    if (applied) {
        closeSuggestionBox();
    }
    return applied;
}

export function syncAiSuggestionTriggers(connected) {
    const ready = connected != null ? connected : isAiReady();
    document.body.classList.toggle('is-ai-connected', ready);
    if (!ready && boxOpen) closeSuggestionBox();
    if (!document.body.classList.contains('view-ai-on') && boxOpen) closeSuggestionBox();
}

function canOpenSuggestionBox() {
    return (
        isAiReady() &&
        document.body.classList.contains('view-ai-on') &&
        Boolean(getState('currentProjectId'))
    );
}

function ensureBoxElement() {
    if (boxEl) return boxEl;
    const existing = document.getElementById(BOX_ID);
    if (existing instanceof HTMLElement) {
        boxEl = existing;
        bindBoxClicks(boxEl);
        return boxEl;
    }

    const host = document.createElement('div');
    host.id = BOX_ID;
    host.className = 'ai-suggestion-box is-hidden';
    host.setAttribute('hidden', '');
    host.setAttribute('role', 'region');
    host.setAttribute('aria-label', t('ai_suggestion_region_aria'));
    host.innerHTML = `
      <div class="ai-suggestion-header">
        <h3 class="ai-suggestion-title"></h3>
        <button type="button" class="btn-icon ai-suggestion-close" data-ai-suggestion-action="close" aria-label=""></button>
      </div>
      <div class="ai-suggestion-body">
        <div class="ai-suggestion-live" id="ai-suggestion-live"></div>
        <div class="ai-suggestion-candidates" id="ai-suggestion-candidates"></div>
        <div class="ai-suggestion-nudge" id="ai-suggestion-nudge"></div>
        <div class="ai-suggestion-footer" id="ai-suggestion-footer"></div>
      </div>
      <div class="ai-suggestion-caret" aria-hidden="true"></div>
    `;
    document.body.appendChild(host);
    boxEl = host;
    bindBoxClicks(host);
    return host;
}

function bindBoxClicks(host) {
    host.addEventListener('click', (event) => {
        const target = event.target;
        if (!(target instanceof Element)) return;
        const actionEl = target.closest('[data-ai-suggestion-action]');
        if (!actionEl) return;
        event.preventDefault();
        event.stopPropagation();
        const action = actionEl.getAttribute('data-ai-suggestion-action');

        if (action === 'close') {
            closeSuggestionBox();
        } else if (action === 'cancel-stream') {
            abortController?.abort();
        } else if (action === 'apply') {
            void applyAiCandidateAtIndex(0);
        } else if (action === 'another-version') {
            void runTranslate({ variant: true, bypassCache: true });
        } else if (action === 'history-prev') {
            stepHistory(-1);
        } else if (action === 'history-next') {
            stepHistory(1);
        } else if (action === 'shorten') {
            void runShorten();
        } else if (action === 'shorten-dec') {
            stepShortenMax(-1);
        } else if (action === 'shorten-inc') {
            stepShortenMax(1);
        } else if (action === 'refine-send') {
            void runRefine();
        } else if (action === 'retry') {
            void retryLastFailedAction();
        }
    });

    host.addEventListener('input', (event) => {
        const target = event.target;
        if (target instanceof HTMLInputElement && target.id === 'ai-suggestion-shorten-max') {
            const digits = target.value.replace(/[^\d]/g, '');
            if (target.value !== digits) target.value = digits;
            const n = Number(digits);
            shortenMaxDraft = Number.isFinite(n) && n > 0 ? Math.floor(n) : null;
        } else if (target instanceof HTMLInputElement && target.id === 'ai-suggestion-refine') {
            refineDraft = target.value;
            const hasText = Boolean(refineDraft.trim());
            const sendBtn = boxEl?.querySelector('[data-ai-suggestion-action="refine-send"]');
            if (sendBtn instanceof HTMLButtonElement) {
                sendBtn.disabled = busy || isCurrentAiJobLocked() || !hasText;
            }
            if (hasText && lastError === t('ai_assist_empty_request')) {
                lastError = '';
                renderBoxBody();
                const refocused = boxEl?.querySelector('#ai-suggestion-refine');
                if (refocused instanceof HTMLInputElement) {
                    refocused.focus();
                    const end = refocused.value.length;
                    refocused.setSelectionRange(end, end);
                }
            }
        }
    });

    host.addEventListener('focusin', (event) => {
        const target = event.target;
        if (target instanceof HTMLInputElement && target.id === 'ai-suggestion-shorten-max') {
            target.select();
        }
    });

    host.addEventListener('keydown', (event) => {
        if (event.key !== 'Enter') return;
        const target = event.target;
        if (target instanceof HTMLInputElement && target.id === 'ai-suggestion-shorten-max') {
            event.preventDefault();
            void runShorten();
        } else if (target instanceof HTMLInputElement && target.id === 'ai-suggestion-refine') {
            event.preventDefault();
            void runRefine();
        }
    });
}

function stepHistory(delta) {
    if (busy || draftHistory.length <= 1) return;
    const next = Math.min(draftHistory.length - 1, Math.max(0, historyIndex + delta));
    if (next === historyIndex) return;
    historyIndex = next;
    shortenMaxDraft = null;
    lastError = '';
    renderBoxBody();
    void persistOpenSuggestionCache();
}

function pushDraftHistory(entry) {
    // Discard any forward entries when branching from an earlier version.
    if (historyIndex < draftHistory.length - 1) {
        draftHistory = draftHistory.slice(0, historyIndex + 1);
    }
    draftHistory.push(entry);
    historyIndex = draftHistory.length - 1;
}

function showBox() {
    const host = ensureBoxElement();
    const title = host.querySelector('.ai-suggestion-title');
    if (title) title.textContent = t('ai_suggestion_title');
    const closeBtn = host.querySelector('.ai-suggestion-close');
    if (closeBtn instanceof HTMLButtonElement) {
        closeBtn.setAttribute('aria-label', t('ai_suggestion_close_aria'));
        closeBtn.innerHTML =
            '<svg viewBox="0 0 24 24" aria-hidden="true"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>';
    }
    host.setAttribute('aria-label', t('ai_suggestion_region_aria'));
    host.classList.remove('is-hidden');
    host.removeAttribute('hidden');
    renderBoxBody();
}

function hideBox() {
    if (!boxEl) return;
    boxEl.classList.add('is-hidden');
    boxEl.setAttribute('hidden', '');
    boxEl.classList.remove('is-placement-above', 'is-placement-below', 'is-offscreen', 'is-compact');
}

function setTriggerExpanded(row, expanded) {
    const btn = row.querySelector('[data-action="open-ai-suggestion"]');
    if (!(btn instanceof HTMLButtonElement)) return;
    btn.setAttribute('aria-expanded', expanded ? 'true' : 'false');
    btn.classList.toggle('is-open', expanded);
}

function clearOpenDebounce() {
    if (openDebounceTimer) {
        clearTimeout(openDebounceTimer);
        openDebounceTimer = null;
    }
}

function clearAssistTimeout() {
    if (assistTimeoutTimer) {
        clearTimeout(assistTimeoutTimer);
        assistTimeoutTimer = null;
    }
    if (stillThinkingTimer) {
        clearTimeout(stillThinkingTimer);
        stillThinkingTimer = null;
    }
    assistTimedOut = false;
    stillThinking = false;
}

function armAssistTimeout(controller) {
    clearAssistTimeout();
    stillThinkingTimer = setTimeout(() => {
        stillThinking = true;
        stillThinkingTimer = null;
        if (boxOpen && busy) renderBoxBody();
    }, STILL_THINKING_MS);
    assistTimeoutTimer = setTimeout(() => {
        assistTimedOut = true;
        assistTimeoutTimer = null;
        controller.abort();
    }, ASSIST_TIMEOUT_MS);
}

function timedOutMessage() {
    return assistTimedOut ? t('ai_suggestion_timeout') : '';
}

async function buildCacheKeyForActive() {
    if (!activeSegment || !Number.isFinite(activeSegment.blockId)) return null;
    const prefs = await getProjectAiPreferences();
    const notesField = document.getElementById('ai-project-instructions');
    const projectInstructions =
        notesField instanceof HTMLTextAreaElement
            ? notesField.value
            : prefs.projectInstructions || '';
    const instructionHash = hashForAiMeta(`${prefs.stylePreset || ''}\n${projectInstructions}`);
    const sourceHash = hashForAiMeta(activeSegment.source || '');
    return buildSuggestionCacheKey({
        blockId: activeSegment.blockId,
        sentenceIndex: activeSegment.sentenceIndex,
        instructionHash,
        sourceHash
    });
}

async function runTranslate(options = {}) {
    clearOpenDebounce();
    if (!boxOpen || !activeSegment?.source?.trim()) return;
    if (isCurrentAiJobLocked()) return;
    if (busy && abortController) {
        abortController.abort();
        abortController = null;
    }

    const isVariant = Boolean(options.variant && currentDraft()?.text);
    const previousDraftText = isVariant ? currentDraft().text : '';

    busy = true;
    busyMode = isVariant ? 'variant' : 'translate';
    warmingEngine = getWebGpuEngineState().state === 'warming';
    lastError = '';
    lastFailedAction = '';
    if (!isVariant) {
        draftHistory = [];
        historyIndex = -1;
        refineDraft = '';
    }

    abortController = new AbortController();
    const signal = abortController.signal;
    armAssistTimeout(abortController);
    renderBoxBody();
    emitBusyChange();

    const result = await runSegmentAi({
        source: activeSegment.source,
        blockId: activeSegment.blockId,
        sentenceIndex: activeSegment.sentenceIndex,
        variantOf: previousDraftText || undefined,
        avoidDrafts: isVariant ? draftHistory.map((d) => d.text).filter(Boolean) : undefined,
        temperature: isVariant ? 0.5 : 0.2,
        signal,
        onStreamPreview: () => {
            if (!boxOpen || signal.aborted || !warmingEngine) return;
            warmingEngine = false;
            renderBoxBody();
        },
        onSoftRetry: () => {
            if (!boxOpen || signal.aborted) return;
            busyMode = 'retry';
            renderBoxBody();
        }
    });

    if (!boxOpen || signal !== abortController?.signal) return;

    const timeoutCopy = timedOutMessage();
    clearAssistTimeout();
    busy = false;
    busyMode = '';
    warmingEngine = false;
    abortController = null;

    if (!result.ok || !result.candidates?.length || !result.candidates[0].ok) {
        lastError = result.errorKey === 'ai_error_aborted'
            ? timeoutCopy
            : t(result.errorKey || 'ai_error_provider_failed');
        lastFailedAction = isVariant ? 'variant' : 'translate';
    } else {
        const card = result.candidates[0];
        lastError = '';
        lastFailedAction = '';
        if (getAiLocalModelUnloaded()) {
            setAiLocalModelUnloaded(false);
        }
        pushDraftHistory({
            text: card.text,
            issues: card.issues || [],
            aiMeta: result.aiMeta,
            charCountContext: null
        });
        shortenMaxDraft = null;
        await persistOpenSuggestionCache();
    }

    renderBoxBody();
    emitBusyChange();
    scheduleReposition();
}

async function runShorten() {
    if (!boxOpen || busy || isCurrentAiJobLocked()) return;
    const primary = currentDraft();
    if (!primary?.text?.trim()) return;

    const input = boxEl?.querySelector('#ai-suggestion-shorten-max');
    let maxChars =
        input instanceof HTMLInputElement && Number(input.value) > 0
            ? Math.floor(Number(input.value))
            : shortenMaxDraft || suggestShortenLimit(primary.text.length);
    maxChars = Math.max(1, maxChars);
    shortenMaxDraft = maxChars;

    busy = true;
    busyMode = 'shorten';
    warmingEngine = getWebGpuEngineState().state === 'warming';
    lastError = '';
    lastFailedAction = '';
    abortController = new AbortController();
    const signal = abortController.signal;
    armAssistTimeout(abortController);
    renderBoxBody();
    emitBusyChange();

    try {
        let result = await runSegmentRewrite({
            source: activeSegment.source,
            blockId: activeSegment.blockId,
            sentenceIndex: activeSegment.sentenceIndex,
            currentTarget: primary.text,
            userMessage: t('ai_assist_shorten_seed', { n: maxChars }),
            signal,
            onStreamPreview: () => {
                if (!boxOpen || signal.aborted || !warmingEngine) return;
                warmingEngine = false;
                renderBoxBody();
            }
        });

        if (!boxOpen || signal !== abortController?.signal) return;

        if (!result.ok && result.errorKey === 'ai_error_validation_failed' && !signal.aborted) {
            busyMode = 'shorten-retry';
            renderBoxBody();
            result = await runSegmentRewrite({
                source: activeSegment.source,
                blockId: activeSegment.blockId,
                sentenceIndex: activeSegment.sentenceIndex,
                currentTarget: primary.text,
                userMessage: t('ai_assist_shorten_tags_retry', { n: maxChars }),
                signal,
                onStreamPreview: () => {
                    if (!boxOpen || signal.aborted || !warmingEngine) return;
                    warmingEngine = false;
                    renderBoxBody();
                }
            });
            if (!boxOpen || signal !== abortController?.signal) return;
        }

        if (!result.ok || !result.text.trim()) {
            lastError = result.errorKey === 'ai_error_aborted'
                ? timedOutMessage()
                : t(result.errorKey || 'ai_suggestion_shorten_failed');
            lastFailedAction = 'shorten';
            return;
        }

        if (result.text.length > maxChars && !signal.aborted) {
            busyMode = 'shorten-retry';
            renderBoxBody();
            const retry = await runSegmentRewrite({
                source: activeSegment.source,
                blockId: activeSegment.blockId,
                sentenceIndex: activeSegment.sentenceIndex,
                currentTarget: result.text,
                userMessage: t('ai_assist_shorten_retry', {
                    got: result.text.length,
                    n: maxChars
                }),
                signal,
                onStreamPreview: () => {
                    if (!boxOpen || signal.aborted || !warmingEngine) return;
                    warmingEngine = false;
                    renderBoxBody();
                }
            });
            if (!boxOpen || signal !== abortController?.signal) return;
            if (retry.ok && retry.text.trim()) result = retry;
        }

        lastError = '';
        lastFailedAction = '';
        pushDraftHistory({
            text: result.text,
            issues: result.issues || [],
            aiMeta: result.aiMeta,
            charCountContext: { previous: primary.text.length, limit: maxChars }
        });
        shortenMaxDraft = suggestShortenLimit(result.text.length);
        await persistOpenSuggestionCache();
    } finally {
        if (abortController?.signal === signal) {
            abortController = null;
        }
        clearAssistTimeout();
        busy = false;
        busyMode = '';
        warmingEngine = false;
        if (boxOpen) {
            renderBoxBody();
            emitBusyChange();
            scheduleReposition();
        }
    }
}

async function runRefine() {
    if (!boxOpen || busy || isCurrentAiJobLocked()) return;
    const primary = currentDraft();
    if (!primary?.text?.trim()) return;

    const input = boxEl?.querySelector('#ai-suggestion-refine');
    const message = (input instanceof HTMLInputElement ? input.value : refineDraft).trim();
    if (!message) {
        lastError = t('ai_assist_empty_request');
        lastFailedAction = '';
        renderBoxBody();
        const refocused = boxEl?.querySelector('#ai-suggestion-refine');
        if (refocused instanceof HTMLInputElement) refocused.focus();
        return;
    }

    busy = true;
    busyMode = 'refine';
    warmingEngine = getWebGpuEngineState().state === 'warming';
    lastError = '';
    lastFailedAction = '';
    abortController = new AbortController();
    const signal = abortController.signal;
    armAssistTimeout(abortController);
    renderBoxBody();
    emitBusyChange();

    try {
        const result = await runSegmentRewrite({
            source: activeSegment.source,
            blockId: activeSegment.blockId,
            sentenceIndex: activeSegment.sentenceIndex,
            currentTarget: primary.text,
            userMessage: message,
            signal,
            onStreamPreview: () => {
                if (!boxOpen || signal.aborted || !warmingEngine) return;
                warmingEngine = false;
                renderBoxBody();
            }
        });

        if (!boxOpen || signal !== abortController?.signal) return;
        if (!result.ok || !result.text.trim()) {
            lastError = result.errorKey === 'ai_error_aborted'
                ? timedOutMessage()
                : t(result.errorKey || 'ai_error_provider_failed');
            lastFailedAction = 'refine';
            return;
        }

        lastError = '';
        lastFailedAction = '';
        pushDraftHistory({
            text: result.text,
            issues: result.issues || [],
            aiMeta: result.aiMeta,
            charCountContext: { previous: primary.text.length, limit: null }
        });
        refineDraft = '';
        await persistOpenSuggestionCache();
    } finally {
        if (abortController?.signal === signal) abortController = null;
        clearAssistTimeout();
        busy = false;
        busyMode = '';
        warmingEngine = false;
        if (boxOpen) {
            renderBoxBody();
            emitBusyChange();
            scheduleReposition();
        }
    }
}

function retryLastFailedAction() {
    if (!boxOpen || busy || isCurrentAiJobLocked()) return;
    if (lastFailedAction === 'variant') void runTranslate({ variant: true, bypassCache: true });
    else if (lastFailedAction === 'shorten') void runShorten();
    else if (lastFailedAction === 'refine') void runRefine();
    else void runTranslate({ bypassCache: true });
}

async function persistOpenSuggestionCache() {
    const key = await buildCacheKeyForActive();
    if (!key) return;
    sessionCache.set(key, {
        history: draftHistory.map((item) => ({ ...item })),
        index: historyIndex,
        summary: null
    });
}

function renderBoxBody() {
    if (!boxEl || !boxOpen) return;

    const focusWasInBox = boxEl.contains(document.activeElement);
    const live = boxEl.querySelector('#ai-suggestion-live');
    const candidatesHost = boxEl.querySelector('#ai-suggestion-candidates');
    const nudge = boxEl.querySelector('#ai-suggestion-nudge');
    const footer = boxEl.querySelector('#ai-suggestion-footer');
    if (
        !(live instanceof HTMLElement) ||
        !(candidatesHost instanceof HTMLElement) ||
        !(footer instanceof HTMLElement)
    ) {
        return;
    }

    live.replaceChildren();
    candidatesHost.replaceChildren();
    footer.replaceChildren();
    if (nudge instanceof HTMLElement) nudge.replaceChildren();

    const draft = currentDraft();

    if (busy) {
        let busyKey = 'ai_segment_busy_translate';
        if (warmingEngine) busyKey = 'ai_webgpu_status_warming';
        else if (stillThinking) busyKey = 'ai_suggestion_still_thinking';
        else if (busyMode === 'variant') busyKey = 'ai_segment_busy_another_version';
        else if (busyMode === 'retry') busyKey = 'ai_segment_busy_retry';
        else if (busyMode === 'shorten') busyKey = 'ai_suggestion_busy_shorten';
        else if (busyMode === 'shorten-retry') busyKey = 'ai_suggestion_busy_shorten_retry';
        else if (busyMode === 'refine') busyKey = 'ai_suggestion_busy_refine';
        live.appendChild(createBusyRow(busyKey, { showCancel: true }));
    } else if (lastError) {
        if (lastFailedAction) {
            live.appendChild(createErrorRow(lastError, { primary: !draft }));
        } else {
            const err = document.createElement('p');
            err.className = 'ai-wizard-error';
            err.textContent = lastError;
            live.appendChild(err);
        }
    }

    // Single finalized validated suggestion card (no mid-stream layout jump)
    if (draft) {
        const wrap = document.createElement('article');
        wrap.className = 'ai-candidate-card ai-candidate-card--solo';
        wrap.setAttribute('data-candidate-index', '0');

        const count = String(draft.text || '').length;
        const countMeta = suggestionCharCountMeta(count, draft.charCountContext || {});
        const chars = document.createElement('span');
        chars.className = `ai-suggestion-chars ai-suggestion-chars--inline${
            countMeta.overLimit ? ' is-over' : ''
        }`;
        chars.textContent = formatSuggestionChars(countMeta);

        const draftRow = document.createElement('div');
        draftRow.className = 'ai-suggestion-draft-row';
        const preview = createSuggestionPreview(draft.text);
        preview.appendChild(document.createTextNode(' '));
        preview.appendChild(chars);
        draftRow.appendChild(preview);
        wrap.appendChild(draftRow);

        const warnings = (draft.issues || []).filter((i) => i.severity === 'warning');
        if (warnings.length) {
            const issueText = warnings
                .map((i) =>
                    t(`ai_issue_${i.code}`) !== `ai_issue_${i.code}` ? t(`ai_issue_${i.code}`) : i.code
                )
                .join(' · ');
            const warnEl = document.createElement('p');
            warnEl.className = 'ai-candidate-issues';
            warnEl.textContent = issueText;
            wrap.appendChild(warnEl);
        }

        candidatesHost.appendChild(wrap);
    }

    if (nudge instanceof HTMLElement && draft) {
        paintNudgeRow(nudge, busy || isCurrentAiJobLocked());
    }
    if (draft && !isCurrentAiJobLocked()) {
        paintFooterToolbar(footer, draft, busy);
    }

    scheduleReposition({ followRow: busy });

    if (focusWasInBox && (isFocusOnEditorChrome() || !boxEl.contains(document.activeElement))) {
        restoreSegmentTargetFocus(anchorRow);
    }
}

function createBusyRow(messageKey, options = {}) {
    const row = document.createElement('div');
    row.className = 'ai-suggestion-busy';
    row.setAttribute('role', 'status');
    row.setAttribute('aria-live', 'polite');

    const status = document.createElement('div');
    status.className = 'ai-suggestion-busy-status';
    status.appendChild(createAiBusySpinner());
    const help = document.createElement('p');
    help.className = 'settings-help';
    help.textContent = t(messageKey);
    status.appendChild(help);
    row.appendChild(status);

    if (options.showCancel) {
        const cancel = document.createElement('button');
        cancel.type = 'button';
        cancel.className = 'btn-secondary ai-suggestion-cancel-btn';
        cancel.setAttribute('data-ai-suggestion-action', 'cancel-stream');
        cancel.textContent = t('cancel_button');
        row.appendChild(cancel);
    }

    return row;
}

function createErrorRow(message, options = {}) {
    const row = document.createElement('div');
    row.className = 'ai-suggestion-error-row';

    const err = document.createElement('p');
    err.className = 'ai-wizard-error';
    err.setAttribute('role', 'alert');
    err.textContent = message;

    const retry = document.createElement('button');
    retry.type = 'button';
    retry.className = options.primary ? 'btn-primary' : 'btn-secondary';
    retry.setAttribute('data-ai-suggestion-action', 'retry');
    retry.textContent = t('ai_suggestion_retry');
    retry.setAttribute('aria-label', t('ai_suggestion_retry_aria'));
    retry.disabled = busy || isCurrentAiJobLocked();

    row.append(err, retry);
    return row;
}

function paintNudgeRow(host, disabled = false) {
    const row = document.createElement('div');
    row.className = 'ai-suggestion-refine-row';

    const prefix = document.createElement('span');
    prefix.className = 'ai-suggestion-refine-prefix';
    prefix.id = 'ai-suggestion-refine-prefix';
    prefix.textContent = t('ai_suggestion_refine_prefix');
    row.appendChild(prefix);

    const field = document.createElement('input');
    field.type = 'text';
    field.id = 'ai-suggestion-refine';
    field.className = 'ai-suggestion-refine-input';
    field.value = refineDraft;
    field.placeholder = t('ai_suggestion_refine_placeholder');
    field.setAttribute('aria-labelledby', 'ai-suggestion-refine-prefix');
    field.setAttribute('aria-label', t('ai_suggestion_refine_aria'));
    field.disabled = disabled;
    row.appendChild(field);

    const send = document.createElement('button');
    send.type = 'button';
    send.className = 'btn-secondary';
    send.setAttribute('data-ai-suggestion-action', 'refine-send');
    send.textContent = t('ai_suggestion_refine_send');
    send.disabled = disabled || !refineDraft.trim();
    row.appendChild(send);
    host.appendChild(row);
}

function paintFooterToolbar(footer, draft, disabled = false) {
    const row = document.createElement('div');
    row.className = 'ai-suggestion-toolbar';

    const left = document.createElement('div');
    left.className = 'ai-suggestion-toolbar-left';
    left.appendChild(buildShortenGroup(draft));

    const right = document.createElement('div');
    right.className = 'ai-suggestion-toolbar-right';

    if (draftHistory.length > 1) {
        const nav = document.createElement('div');
        nav.className = 'ai-suggestion-history-nav';
        const prevBtn = document.createElement('button');
        prevBtn.type = 'button';
        prevBtn.className = 'btn-secondary ai-suggestion-history-btn';
        prevBtn.setAttribute('data-ai-suggestion-action', 'history-prev');
        prevBtn.textContent = t('ai_suggestion_prev');
        prevBtn.disabled = historyIndex <= 0;

        const nextBtn = document.createElement('button');
        nextBtn.type = 'button';
        nextBtn.className = 'btn-secondary ai-suggestion-history-btn';
        nextBtn.setAttribute('data-ai-suggestion-action', 'history-next');
        nextBtn.textContent = t('ai_suggestion_next');
        nextBtn.disabled = historyIndex >= draftHistory.length - 1;

        nav.append(prevBtn, nextBtn);
        right.appendChild(nav);
    }

    const anotherBtn = document.createElement('button');
    anotherBtn.type = 'button';
    anotherBtn.className = 'btn-secondary ai-another-version-btn';
    anotherBtn.setAttribute('data-ai-suggestion-action', 'another-version');
    anotherBtn.textContent = t('ai_suggestion_another_version');
    right.appendChild(anotherBtn);

    right.appendChild(createApplyButton());
    row.append(left, right);
    footer.appendChild(row);

    if (disabled) {
        footer.querySelectorAll('button, input').forEach((node) => {
            node.disabled = true;
        });
    }
}

function formatSuggestionChars(meta) {
    const base = tp('ai_assist_suggestion_chars', meta.count);
    if (meta.overLimit && meta.previous != null) {
        return `(${base}, ${t('ai_suggestion_chars_was_limit_paren', {
            previous: meta.previous,
            limit: meta.limit
        })})`;
    }
    if (meta.overLimit) {
        return `(${base}, ${t('ai_suggestion_chars_limit_paren', { limit: meta.limit })})`;
    }
    if (meta.previous != null) {
        return `(${base}, ${t('ai_suggestion_chars_was_paren', { previous: meta.previous })})`;
    }
    return `(${base})`;
}

function createApplyButton() {
    const apply = document.createElement('button');
    apply.type = 'button';
    apply.className = 'btn-primary ai-candidate-apply ai-suggestion-apply-main';
    apply.setAttribute('data-ai-suggestion-action', 'apply');
    apply.setAttribute('data-candidate-index', '0');
    apply.textContent = t('ai_candidate_apply');
    const shortcut = formatShortcut(defaultShortcutConfig.applyAiCandidate1);
    if (shortcut) {
        apply.setAttribute('aria-keyshortcuts', shortcut);
        apply.setAttribute(
            'data-tooltip',
            t('tooltip_with_shortcut', { action: t('ai_candidate_apply'), shortcut })
        );
    }
    return apply;
}

function createSuggestionPreview(text) {
    const preview = document.createElement('div');
    preview.className = 'ai-candidate-text ai-suggestion-preview';
    const plain = String(text || '');
    if (!plain.trim()) {
        preview.textContent = t('ai_candidate_empty');
        return preview;
    }
    preview.innerHTML = renderInlineTokens(plain, getEditorTagProfile(), getTargetEditorRenderOptions());
    return preview;
}

function buildShortenGroup(primary) {
    const group = document.createElement('div');
    group.className = 'ai-suggestion-shorten';
    group.setAttribute('role', 'group');
    group.setAttribute('aria-label', t('ai_suggestion_shorten_group_aria'));

    const prefix = document.createElement('span');
    prefix.className = 'ai-suggestion-shorten-prefix';
    prefix.id = 'ai-suggestion-shorten-prefix';
    prefix.textContent = t('ai_suggestion_shorten_to');
    group.appendChild(prefix);

    const primaryLen = String(primary?.text || '').length;
    const defaultMax = suggestShortenLimit(primaryLen);
    if (shortenMaxDraft == null || shortenMaxDraft > primaryLen) {
        shortenMaxDraft = defaultMax;
    }

    const stepper = document.createElement('div');
    stepper.className = 'ai-suggestion-stepper';

    const dec = document.createElement('button');
    dec.type = 'button';
    dec.className = 'ai-suggestion-stepper-btn';
    dec.setAttribute('data-ai-suggestion-action', 'shorten-dec');
    dec.setAttribute('aria-label', t('ai_suggestion_shorten_decrease_aria'));
    dec.textContent = '−';

    const maxInput = document.createElement('input');
    maxInput.type = 'text';
    maxInput.inputMode = 'numeric';
    maxInput.autocomplete = 'off';
    maxInput.spellcheck = false;
    maxInput.id = 'ai-suggestion-shorten-max';
    maxInput.className = 'ai-suggestion-shorten-input';
    maxInput.value = String(shortenMaxDraft);
    maxInput.setAttribute('aria-labelledby', 'ai-suggestion-shorten-prefix ai-suggestion-shorten-unit');
    maxInput.setAttribute('aria-label', t('ai_suggestion_shorten_max_aria'));

    const inc = document.createElement('button');
    inc.type = 'button';
    inc.className = 'ai-suggestion-stepper-btn';
    inc.setAttribute('data-ai-suggestion-action', 'shorten-inc');
    inc.setAttribute('aria-label', t('ai_suggestion_shorten_increase_aria'));
    inc.textContent = '+';

    stepper.append(dec, maxInput, inc);
    group.appendChild(stepper);

    const unit = document.createElement('span');
    unit.className = 'ai-suggestion-shorten-unit';
    unit.id = 'ai-suggestion-shorten-unit';
    unit.textContent = t('ai_suggestion_shorten_unit');
    group.appendChild(unit);

    const shortenBtn = document.createElement('button');
    shortenBtn.type = 'button';
    shortenBtn.className = 'btn-secondary ai-suggestion-shorten-btn';
    shortenBtn.setAttribute('data-ai-suggestion-action', 'shorten');
    shortenBtn.textContent = t('ai_suggestion_shorten');
    group.appendChild(shortenBtn);

    return group;
}

function stepShortenMax(delta) {
    const input = boxEl?.querySelector('#ai-suggestion-shorten-max');
    const current =
        input instanceof HTMLInputElement && Number(input.value) > 0
            ? Math.floor(Number(input.value))
            : shortenMaxDraft || 1;
    const next = Math.max(1, current + delta);
    shortenMaxDraft = next;
    if (input instanceof HTMLInputElement) {
        input.value = String(next);
        input.focus();
        input.select();
    }
}

function measureAnchorRects(row) {
    return {
        trigger: row.querySelector('[data-action="open-ai-suggestion"]')?.getBoundingClientRect() || null,
        targetCol:
            row.querySelector('.text-box.target-editor')?.getBoundingClientRect() ||
            row.querySelector('.segment-col.segment-target')?.getBoundingClientRect() ||
            null,
        count: row.querySelector('.segment-meta-target .char-count')?.getBoundingClientRect() || null
    };
}

function scheduleReposition(options = {}) {
    if (!boxOpen) return;
    const followRow = options.followRow === true;
    if (rafPos != null) {
        if (!followRow) rafFollowRow = false;
        return;
    }
    rafFollowRow = followRow;
    rafPos = requestAnimationFrame(() => {
        rafPos = null;
        repositionBox({ followRow: rafFollowRow });
    });
}

function repositionBox(options = {}) {
    if (!boxOpen || !boxEl || !anchorRow) return;
    if (!document.body.contains(anchorRow)) {
        closeSuggestionBox();
        return;
    }

    const editor = document.getElementById('editor-container');
    if (!editor) return;

    const followRow = Boolean(options.followRow);
    const anchorRects = measureAnchorRects(anchorRow);
    const boxRect = boxEl.getBoundingClientRect();
    const estimatedHeight = Math.max(boxRect.height || 0, 160);
    const hasLock = lockedPlacement === 'above' || lockedPlacement === 'below';

    const waitOrError = !currentDraft();
    boxEl.classList.toggle('is-compact', waitOrError);
    const widthFloor = waitOrError ? AI_SUGGESTION_COMPACT_MIN_WIDTH : AI_SUGGESTION_MIN_WIDTH;
    const geoInput = {
        anchorRect: anchorRow.getBoundingClientRect(),
        editorRect: editor.getBoundingClientRect(),
        triggerRect: anchorRects.trigger || undefined,
        targetColRect: anchorRects.targetCol || undefined,
        countRect: anchorRects.count || undefined,
        boxSize: { width: boxRect.width || widthFloor, height: estimatedHeight },
        viewport: { width: window.innerWidth, height: window.innerHeight },
        followRow,
        lockPlacement: hasLock ? lockedPlacement : undefined,
        minWidth: widthFloor,
        compact: waitOrError,
        placementHeight: hasLock ? undefined : AI_SUGGESTION_PLACEMENT_HEIGHT
    };

    let geo = computeSuggestionBoxRect(geoInput);
    if (!hasLock) lockedPlacement = geo.placement;

    if (!followRow && geo.scrollDelta && Math.abs(geo.scrollDelta) > 1) {
        editor.scrollTop += geo.scrollDelta;
        const nextRects = measureAnchorRects(anchorRow);
        geo = computeSuggestionBoxRect({
            ...geoInput,
            followRow: false,
            lockPlacement: lockedPlacement || undefined,
            boxSize: { width: boxRect.width || widthFloor, height: estimatedHeight },
            anchorRect: anchorRow.getBoundingClientRect(),
            editorRect: editor.getBoundingClientRect(),
            triggerRect: nextRects.trigger || undefined,
            targetColRect: nextRects.targetCol || undefined,
            countRect: nextRects.count || undefined
        });
    }

    boxEl.style.left = `${Math.round(geo.left)}px`;
    boxEl.style.top = `${Math.round(geo.top)}px`;
    boxEl.style.width = `${Math.round(geo.width)}px`;
    boxEl.style.maxHeight = `${Math.round(geo.maxHeight)}px`;
    boxEl.style.setProperty('--ai-suggestion-caret-left', `${Math.round(geo.caretOffset)}px`);
    boxEl.classList.toggle('is-placement-above', geo.placement === 'above');
    boxEl.classList.toggle('is-placement-below', geo.placement === 'below');
    boxEl.classList.toggle('is-offscreen', geo.offscreen);
}

function onDocumentClick(event) {
    if (!boxOpen) return;
    const target = event.target;
    if (!(target instanceof Node)) return;
    if (boxEl?.contains(target)) return;
    if (anchorRow?.contains(target)) return;
    if (target instanceof Element && target.closest('[data-action="open-ai-suggestion"]')) return;
    closeSuggestionBox();
}

function onDocumentKeydown(event) {
    if (!boxOpen || event.key !== 'Escape') return;
    if (document.querySelector('.modal:not(.hidden), .modal:not([hidden])')) return;
    event.preventDefault();
    closeSuggestionBox();
}

function emitBusyChange() {
    document.dispatchEvent(
        new CustomEvent('algoloc:ai-busy-change', {
            detail: { busy: busy || Boolean(openDebounceTimer) }
        })
    );
}
