// Inline AI suggestion box: segment-anchored Translate / Alternatives (AI mode).

import { t, tp } from '../core/i18n.js';
import { getState } from '../core/state.js';
import {
    isAiReady,
    getAiLocalModelUnloaded,
    setAiLocalModelUnloaded
} from '../core/aiSettings.js';
import { getProjectAiPreferences } from '../core/projectStore.js';
import { hashForAiMeta } from '../core/ai/segmentTranslate.js';
import {
    applyAiCandidateToActiveSegment,
    runSegmentAi,
    runSegmentAssist
} from './aiSegmentActions.js';
import {
    subscribeAiJobLock,
    isCurrentAiJobLocked
} from '../core/ai/aiJobLockStore.js';
import { formatShortcut, defaultShortcutConfig } from '../core/shortcutRegistry.js';
import { renderInlineTokens, getEditorTagProfile, extractTags } from '../core/inlineTokens.js';
import { parseExplainSections, shouldShowTagsSection } from './aiExplainFormat.js';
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
import { buildTipCharacterBlock } from './brandCharacters.js';
import { isFocusOnEditorChrome, restoreSegmentTargetFocus } from './editorFocus.js';

const OPEN_DEBOUNCE_MS = 250;
const STILL_THINKING_MS = 10000;
const ASSIST_TIMEOUT_MS = 60000;
const BOX_ID = 'ai-suggestion-box';

/** @type {HTMLElement|null} */
let boxEl = null;
/** @type {HTMLElement|null} */
let anchorRow = null;
/** @type {{ source: string, blockId: number, sentenceIndex: number, segmentId: number|null, validated: boolean } | null} */
let activeSegment = null;

/** @type {import('./aiSegmentActions.js').AiCandidateCard[]} */
let candidates = [];
/** @type {object|null} */
let lastAiMeta = null;
/** @type {ReturnType<import('../core/ai/segmentTranslate.js').summarizeContextPack> | null} */
let lastSummary = null;

let busy = false;
let busyMode = '';
let lastError = '';
/** @type {''|'translate'|'alternatives'|'shorten'|'refine'|'explain'} */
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
/** When a rAF is queued, false means the frame should do a full (open/resize) layout. */
let rafFollowRow = true;
/** Placement chosen on first open; kept until close (scroll/resize/draft must not flip). */
/** @type {'below'|'above'|null} */
let lockedPlacement = null;
/** @type {ResizeObserver|null} */
let editorResizeObserver = null;
let inited = false;
let boxOpen = false;

/**
 * @typedef {{
 *   candidates: import('./aiSegmentActions.js').AiCandidateCard[],
 *   aiMeta: object|null,
 *   summary: ReturnType<import('../core/ai/segmentTranslate.js').summarizeContextPack>|null,
 *   charCountContext?: { previous: number, limit: number }|null
 * }} SuggestionCacheEntry
 */

/** @type {number|null} Preserved Shorten max across re-renders. */
let shortenMaxDraft = null;

/**
 * @typedef {{
 *   candidates: import('./aiSegmentActions.js').AiCandidateCard[],
 *   aiMeta: object|null,
 *   summary: ReturnType<import('../core/ai/segmentTranslate.js').summarizeContextPack>|null,
 *   shortenMaxDraft: number|null
 * }} ShortenUndoSnapshot
 */

/** @type {ShortenUndoSnapshot|null} */
let preShortenSnapshot = null;

/** @type {{ previous: number, limit: number }|null} */
let charCountContext = null;

/** One-shot Explain answer for the open box (not applied). */
let explainText = '';
/** Explain-only error; stays under the draft, not in the translate live slot. */
let explainError = '';
let refineDraft = '';

/** @type {Map<string, SuggestionCacheEntry>} */
const sessionCache = new Map();

/**
 * @returns {boolean}
 */
export function isSuggestionBoxBusy() {
    return busy;
}

/**
 * @returns {boolean}
 */
export function isSuggestionBoxOpen() {
    return boxOpen;
}

/** One-time wiring for the floating suggestion box. */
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

/**
 * Opens the box for a segment row (or toggles closed if already open on that row).
 * @param {HTMLElement} row
 * @param {{ forceTranslateAgain?: boolean, skipToggle?: boolean }} [options]
 */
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
        await runTranslate('translate', { bypassCache: true });
        return;
    }

    const cacheKey = await buildCacheKeyForActive();
    const cached = cacheKey ? sessionCache.get(cacheKey) : null;
    if (cached) {
        candidates = cached.candidates.slice();
        lastAiMeta = cached.aiMeta;
        lastSummary = cached.summary;
        lastError = '';
        lastFailedAction = '';
        busy = false;
        busyMode = '';
        shortenMaxDraft = null;
        preShortenSnapshot = null;
        charCountContext = cached.charCountContext
            ? { previous: cached.charCountContext.previous, limit: cached.charCountContext.limit }
            : null;
        explainText = '';
        explainError = '';
        refineDraft = '';
        renderBoxBody();
        emitBusyChange();
        return;
    }

    clearOpenDebounce();
    busy = true;
    busyMode = 'translate';
    lastError = '';
    lastFailedAction = '';
    candidates = [];
    lastAiMeta = null;
    lastSummary = null;
    preShortenSnapshot = null;
    charCountContext = null;
    explainText = '';
    explainError = '';
    refineDraft = '';
    renderBoxBody();
    emitBusyChange();

    openDebounceTimer = setTimeout(() => {
        openDebounceTimer = null;
        void runTranslate('translate', { bypassCache: false });
    }, OPEN_DEBOUNCE_MS);
}

/**
 * Closes the box and aborts any in-flight translate.
 * @param {{ keepBusyAbort?: boolean }} [options]
 */
export function closeSuggestionBox(options = {}) {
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
    lastError = '';
    lastFailedAction = '';
    // Keep candidates in session cache; clear working set so closed-box Apply no-ops.
    candidates = [];
    lastAiMeta = null;
    lastSummary = null;
    shortenMaxDraft = null;
    preShortenSnapshot = null;
    charCountContext = null;
    explainText = '';
    explainError = '';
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
    if (options.keepBusyAbort === false) {
        /* already aborted above */
    }
}

/**
 * Closes when the editor focuses a different segment.
 * @param {{ blockId?: number, sentenceIndex?: number, segmentId?: number|null }} next
 */
export function closeSuggestionBoxIfSegmentChanged(next) {
    if (!boxOpen || !activeSegment) return;
    const same =
        activeSegment.segmentId === (next?.segmentId != null ? Number(next.segmentId) : null) &&
        activeSegment.blockId === Number(next?.blockId) &&
        activeSegment.sentenceIndex === Number(next?.sentenceIndex);
    if (!same) closeSuggestionBox();
}

/**
 * Shortcut entry: open (or Translate again if already open on the active row).
 */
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

/**
 * Applies the Nth OK candidate while the box is open, then closes.
 * @param {number} index 0-based among offerable candidates
 * @returns {Promise<boolean>}
 */
export async function applyAiCandidateAtIndex(index) {
    if (!boxOpen || busy || isCurrentAiJobLocked()) return false;
    const offerable = candidates.filter((card) => card.ok);
    const card = offerable[index];
    if (!card?.ok) return false;

    const applied = await applyAiCandidateToActiveSegment(card.text, lastAiMeta);
    if (applied) {
        closeSuggestionBox();
    }
    return applied;
}

/**
 * Syncs body class used for CSS trigger visibility.
 * @param {boolean} [connected]
 */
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
        const candidates = existing.querySelector('#ai-suggestion-candidates');
        const footer = existing.querySelector('#ai-suggestion-footer');
        const nudge = existing.querySelector('#ai-suggestion-nudge');
        let explainSlot = existing.querySelector('#ai-suggestion-explain-slot');
        if (!explainSlot && candidates) {
            explainSlot = document.createElement('div');
            explainSlot.id = 'ai-suggestion-explain-slot';
            explainSlot.className = 'ai-suggestion-explain-slot';
            candidates.after(explainSlot);
        }
        if (
            footer instanceof HTMLElement &&
            nudge instanceof HTMLElement &&
            (nudge.compareDocumentPosition(footer) & Node.DOCUMENT_POSITION_FOLLOWING)
        ) {
            nudge.before(footer);
        }
        existing.querySelector('#ai-suggestion-hitl')?.remove();
        boxEl = existing;
        bindBoxClicks(boxEl);
        return boxEl;
    }

    const el = document.createElement('div');
    el.id = BOX_ID;
    el.className = 'ai-suggestion-box is-hidden';
    el.setAttribute('hidden', '');
    el.setAttribute('role', 'region');
    el.setAttribute('aria-label', t('ai_suggestion_region_aria'));
    el.innerHTML = `
      <div class="ai-suggestion-header">
        <h3 class="ai-suggestion-title"></h3>
        <button type="button" class="btn-icon ai-suggestion-close" data-ai-suggestion-action="close" aria-label=""></button>
      </div>
      <div class="ai-suggestion-body">
        <div class="ai-suggestion-live" id="ai-suggestion-live"></div>
        <div class="ai-suggestion-candidates" id="ai-suggestion-candidates"></div>
        <div class="ai-suggestion-explain-slot" id="ai-suggestion-explain-slot"></div>
        <div class="ai-suggestion-footer" id="ai-suggestion-footer"></div>
        <div class="ai-suggestion-nudge" id="ai-suggestion-nudge"></div>
      </div>
      <div class="ai-suggestion-caret" aria-hidden="true"></div>
    `;
    document.body.appendChild(el);
    boxEl = el;
    bindBoxClicks(el);
    return el;
}

/**
 * @param {HTMLElement} host
 */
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
            return;
        }
        if (action === 'apply') {
            const index = Number(
                actionEl.closest('[data-candidate-index]')?.getAttribute('data-candidate-index')
            );
            void applyAiCandidateAtIndex(Number.isFinite(index) ? index : 0);
            return;
        }
        if (action === 'alternatives') {
            void runTranslate('alternatives', { bypassCache: true });
            return;
        }
        if (action === 'shorten') {
            void runShorten();
            return;
        }
        if (action === 'undo-shorten') {
            undoLastShorten();
            return;
        }
        if (action === 'shorten-dec') {
            stepShortenMax(-1);
            return;
        }
        if (action === 'shorten-inc') {
            stepShortenMax(1);
            return;
        }
        if (action === 'explain') {
            void runExplain();
            return;
        }
        if (action === 'refine-send') {
            void runRefine();
            return;
        }
        if (action === 'retry') {
            void retryLastFailedAction();
            return;
        }
    });

    host.addEventListener('input', (event) => {
        const target = event.target;
        if (target instanceof HTMLInputElement && target.id === 'ai-suggestion-shorten-max') {
            const digits = target.value.replace(/[^\d]/g, '');
            if (target.value !== digits) target.value = digits;
            const n = Number(digits);
            shortenMaxDraft = Number.isFinite(n) && n > 0 ? Math.floor(n) : null;
            return;
        }
        if (target instanceof HTMLInputElement && target.id === 'ai-suggestion-refine') {
            refineDraft = target.value;
        }
    });

    host.addEventListener('focusin', (event) => {
        const target = event.target;
        if (!(target instanceof HTMLInputElement) || target.id !== 'ai-suggestion-shorten-max') return;
        target.select();
    });

    host.addEventListener('keydown', (event) => {
        if (event.key !== 'Enter') return;
        const target = event.target;
        if (target instanceof HTMLInputElement && target.id === 'ai-suggestion-shorten-max') {
            event.preventDefault();
            void runShorten();
            return;
        }
        if (target instanceof HTMLInputElement && target.id === 'ai-suggestion-refine') {
            event.preventDefault();
            void runRefine();
        }
    });
}

function showBox() {
    const el = ensureBoxElement();
    const title = el.querySelector('.ai-suggestion-title');
    if (title) title.textContent = t('ai_suggestion_title');
    const closeBtn = el.querySelector('.ai-suggestion-close');
    if (closeBtn instanceof HTMLButtonElement) {
        closeBtn.setAttribute('aria-label', t('ai_suggestion_close_aria'));
        closeBtn.innerHTML =
            '<svg viewBox="0 0 24 24" aria-hidden="true"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>';
    }
    el.setAttribute('aria-label', t('ai_suggestion_region_aria'));
    el.classList.remove('is-hidden');
    el.removeAttribute('hidden');
    renderBoxBody();
}

function hideBox() {
    if (!boxEl) return;
    boxEl.classList.add('is-hidden');
    boxEl.setAttribute('hidden', '');
    boxEl.classList.remove('is-placement-above', 'is-placement-below', 'is-offscreen', 'is-compact');
}

/**
 * @param {HTMLElement} row
 * @param {boolean} expanded
 */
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

/**
 * @param {AbortController} controller
 */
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

/**
 * @returns {string}
 */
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

/**
 * @param {'translate'|'alternatives'} mode
 * @param {{ bypassCache?: boolean }} [options]
 */
async function runTranslate(mode, options = {}) {
    clearOpenDebounce();
    if (!boxOpen || !activeSegment?.source?.trim()) return;
    if (isCurrentAiJobLocked()) return;
    if (busy && abortController) {
        abortController.abort();
        abortController = null;
    }

    busy = true;
    busyMode = mode;
    lastError = '';
    lastFailedAction = '';
    preShortenSnapshot = null;
    charCountContext = null;
    explainText = '';
    explainError = '';
    refineDraft = '';
    if (mode === 'translate' || options.bypassCache) {
        candidates = [];
    }
    abortController = new AbortController();
    armAssistTimeout(abortController);
    renderBoxBody();
    emitBusyChange();

    const result = await runSegmentAi({
        mode,
        source: activeSegment.source,
        blockId: activeSegment.blockId,
        sentenceIndex: activeSegment.sentenceIndex,
        signal: abortController.signal,
        onSoftRetry: () => {
            busyMode = 'retry';
            renderBoxBody();
        }
    });

    if (!boxOpen) return;

    const timeoutCopy = timedOutMessage();
    clearAssistTimeout();
    busy = false;
    busyMode = '';
    abortController = null;

    if (result.summary) lastSummary = result.summary;
    lastAiMeta = result.aiMeta;
    candidates = result.candidates || [];

    if (!result.ok) {
        if (result.errorKey === 'ai_error_aborted') {
            lastError = timeoutCopy;
        } else {
            lastError = t(result.errorKey || 'ai_error_provider_failed');
        }
        lastFailedAction = mode;
    } else {
        lastError = '';
        lastFailedAction = '';
        if (getAiLocalModelUnloaded()) {
            setAiLocalModelUnloaded(false);
            document.getElementById('ai-status-unloaded-hint')?.remove();
        }
        shortenMaxDraft = null;
        charCountContext = null;
        const key = await buildCacheKeyForActive();
        if (key) {
            sessionCache.set(key, {
                candidates: candidates.slice(),
                aiMeta: lastAiMeta,
                summary: lastSummary,
                charCountContext: null
            });
        }
    }

    renderBoxBody();
    emitBusyChange();
    scheduleReposition();
}

/**
 * Shortens the current box suggestion (sandbox), not the target cell.
 * Counts the full string including markup; retries once if still over the limit.
 */
async function runShorten() {
    if (!boxOpen || busy || isCurrentAiJobLocked()) return;
    const offerable = candidates.filter((card) => card.ok);
    const primary = offerable[0];
    if (!primary?.text?.trim()) return;

    const input = boxEl?.querySelector('#ai-suggestion-shorten-max');
    let maxChars =
        input instanceof HTMLInputElement && Number(input.value) > 0
            ? Math.floor(Number(input.value))
            : shortenMaxDraft || suggestShortenLimit(primary.text.length);
    maxChars = Math.max(1, maxChars);
    const previousShortenMax = shortenMaxDraft;
    shortenMaxDraft = maxChars;

    clearOpenDebounce();
    if (abortController) {
        abortController.abort();
        abortController = null;
    }

    const snapshot = {
        candidates: candidates.map((card) => ({ ...card })),
        aiMeta: lastAiMeta,
        summary: lastSummary,
        shortenMaxDraft: previousShortenMax
    };

    busy = true;
    busyMode = 'shorten';
    lastError = '';
    lastFailedAction = '';
    abortController = new AbortController();
    const signal = abortController.signal;
    armAssistTimeout(abortController);
    renderBoxBody();
    emitBusyChange();

    try {
        let result = await runSegmentAssist({
            source: activeSegment.source,
            blockId: activeSegment.blockId,
            sentenceIndex: activeSegment.sentenceIndex,
            currentTarget: primary.text,
            userMessage: t('ai_assist_shorten_seed', { n: maxChars }),
            signal,
            expectRewrite: true
        });

        if (!boxOpen) return;

        if (!result.ok && result.errorKey === 'ai_error_validation_failed' && !signal.aborted) {
            busyMode = 'retry';
            renderBoxBody();
            const tagRetry = await runSegmentAssist({
                source: activeSegment.source,
                blockId: activeSegment.blockId,
                sentenceIndex: activeSegment.sentenceIndex,
                currentTarget: primary.text,
                userMessage: t('ai_assist_shorten_tags_retry', { n: maxChars }),
                signal,
                expectRewrite: true
            });
            if (!boxOpen) return;
            result = tagRetry;
        }

        if (!result.ok) {
            if (result.errorKey === 'ai_error_aborted') {
                lastError = timedOutMessage();
            } else {
                lastError = t(
                    result.errorKey === 'ai_error_unreachable' ||
                        result.errorKey === 'ai_error_validation_failed'
                        ? 'ai_suggestion_shorten_failed'
                        : result.errorKey || 'ai_suggestion_shorten_failed'
                );
            }
            lastFailedAction = 'shorten';
            return;
        }

        let reply = result.reply;
        if (!reply || !String(reply.text || '').trim()) {
            lastError = t('ai_assist_empty_reply');
            lastFailedAction = 'shorten';
            return;
        }

        if (String(reply.text).length > maxChars && !signal.aborted) {
            busyMode = 'shorten-retry';
            renderBoxBody();
            const retry = await runSegmentAssist({
                source: activeSegment.source,
                blockId: activeSegment.blockId,
                sentenceIndex: activeSegment.sentenceIndex,
                currentTarget: reply.text,
                userMessage: t('ai_assist_shorten_retry', {
                    got: String(reply.text).length,
                    n: maxChars
                }),
                signal,
                expectRewrite: true
            });
            if (!boxOpen) return;
            if (retry.ok && retry.reply && String(retry.reply.text || '').trim()) {
                result = retry;
                reply = retry.reply;
            }
        }

        lastError = '';
        lastFailedAction = '';
        lastAiMeta = result.aiMeta;
        if (result.summary) lastSummary = result.summary;
        preShortenSnapshot = snapshot;
        charCountContext = { previous: primary.text.length, limit: maxChars };
        candidates = [{ text: reply.text, ok: true, issues: reply.issues || [] }];
        shortenMaxDraft = suggestShortenLimit(reply.text.length);

        if (getAiLocalModelUnloaded()) {
            setAiLocalModelUnloaded(false);
            document.getElementById('ai-status-unloaded-hint')?.remove();
        }

        const key = await buildCacheKeyForActive();
        if (key) {
            sessionCache.set(key, {
                candidates: candidates.slice(),
                aiMeta: lastAiMeta,
                summary: lastSummary,
                charCountContext: { ...charCountContext }
            });
        }
    } catch (err) {
        if (boxOpen && !signal.aborted) {
            lastError = t('ai_suggestion_shorten_failed');
            lastFailedAction = 'shorten';
        }
    } finally {
        if (abortController?.signal === signal) {
            abortController = null;
        }
        clearAssistTimeout();
        busy = false;
        busyMode = '';
        if (boxOpen) {
            renderBoxBody();
            emitBusyChange();
            scheduleReposition();
        }
    }
}

function undoLastShorten() {
    if (!boxOpen || busy || !preShortenSnapshot) return;
    candidates = preShortenSnapshot.candidates.map((card) => ({ ...card }));
    lastAiMeta = preShortenSnapshot.aiMeta;
    lastSummary = preShortenSnapshot.summary;
    shortenMaxDraft = preShortenSnapshot.shortenMaxDraft;
    preShortenSnapshot = null;
    charCountContext = null;
    lastError = '';
    renderBoxBody();
    scheduleReposition();
    void persistOpenSuggestionCache();
}

async function persistOpenSuggestionCache() {
    const key = await buildCacheKeyForActive();
    if (!key) return;
    sessionCache.set(key, {
        candidates: candidates.slice(),
        aiMeta: lastAiMeta,
        summary: lastSummary,
        charCountContext: charCountContext ? { ...charCountContext } : null
    });
}

async function runExplain() {
    if (!boxOpen || busy || isCurrentAiJobLocked()) return;
    if (!activeSegment?.source?.trim()) return;

    clearOpenDebounce();
    if (abortController) {
        abortController.abort();
        abortController = null;
    }

    busy = true;
    busyMode = 'explain';
    lastError = '';
    lastFailedAction = '';
    explainError = '';
    abortController = new AbortController();
    const signal = abortController.signal;
    armAssistTimeout(abortController);
    renderBoxBody();
    emitBusyChange();

    try {
        const result = await runSegmentAssist({
            source: activeSegment.source,
            blockId: activeSegment.blockId,
            sentenceIndex: activeSegment.sentenceIndex,
            currentTarget: candidates.find((card) => card.ok)?.text || '',
            userMessage: t('ai_assist_preset_explain_msg'),
            signal
        });

        if (!boxOpen) return;
        if (!result.ok) {
            if (result.errorKey === 'ai_error_aborted') {
                explainError = timedOutMessage();
            } else {
                explainError = result.errorDetail || t(result.errorKey || 'ai_error_provider_failed');
            }
            lastFailedAction = 'explain';
            return;
        }
        const text = String(result.reply?.text || '').trim();
        if (!text) {
            explainError = t('ai_assist_empty_reply');
            lastFailedAction = 'explain';
            return;
        }
        explainError = '';
        lastFailedAction = '';
        explainText = text;
    } catch {
        if (boxOpen && !signal.aborted) {
            explainError = t('ai_error_provider_failed');
            lastFailedAction = 'explain';
        }
    } finally {
        if (abortController?.signal === signal) abortController = null;
        clearAssistTimeout();
        busy = false;
        busyMode = '';
        if (boxOpen) {
            renderBoxBody();
            emitBusyChange();
            scheduleReposition();
        }
    }
}

async function runRefine() {
    if (!boxOpen || busy || isCurrentAiJobLocked()) return;
    const offerable = candidates.filter((card) => card.ok);
    const primary = offerable[0];
    if (!primary?.text?.trim()) return;

    const input = boxEl?.querySelector('#ai-suggestion-refine');
    const message = (
        input instanceof HTMLInputElement ? input.value : refineDraft
    ).trim();
    if (!message) {
        lastError = t('ai_assist_empty_request');
        lastFailedAction = '';
        renderBoxBody();
        return;
    }

    const snapshot = {
        candidates: candidates.map((card) => ({ ...card })),
        aiMeta: lastAiMeta,
        summary: lastSummary,
        shortenMaxDraft
    };

    clearOpenDebounce();
    if (abortController) {
        abortController.abort();
        abortController = null;
    }

    busy = true;
    busyMode = 'refine';
    lastError = '';
    lastFailedAction = '';
    abortController = new AbortController();
    const signal = abortController.signal;
    armAssistTimeout(abortController);
    renderBoxBody();
    emitBusyChange();

    try {
        const result = await runSegmentAssist({
            source: activeSegment.source,
            blockId: activeSegment.blockId,
            sentenceIndex: activeSegment.sentenceIndex,
            currentTarget: primary.text,
            userMessage: message,
            signal,
            expectRewrite: true
        });

        if (!boxOpen) return;
        if (!result.ok) {
            if (result.errorKey === 'ai_error_aborted') {
                lastError = timedOutMessage();
            } else {
                lastError = result.errorDetail || t(result.errorKey || 'ai_error_provider_failed');
            }
            lastFailedAction = 'refine';
            return;
        }
        const reply = result.reply;
        if (!reply || !String(reply.text || '').trim()) {
            lastError = t('ai_assist_empty_reply');
            lastFailedAction = 'refine';
            return;
        }

        lastError = '';
        lastFailedAction = '';
        lastAiMeta = result.aiMeta;
        if (result.summary) lastSummary = result.summary;
        preShortenSnapshot = snapshot;
        charCountContext = { previous: primary.text.length, limit: null };
        candidates = [{ text: reply.text, ok: true, issues: reply.issues || [] }];
        refineDraft = '';
        await persistOpenSuggestionCache();
    } catch {
        if (boxOpen && !signal.aborted) {
            lastError = t('ai_error_provider_failed');
            lastFailedAction = 'refine';
        }
    } finally {
        if (abortController?.signal === signal) abortController = null;
        clearAssistTimeout();
        busy = false;
        busyMode = '';
        if (boxOpen) {
            renderBoxBody();
            emitBusyChange();
            scheduleReposition();
        }
    }
}

/**
 * Re-runs the action that last failed (Translate, Shorten, Refine, or Explain).
 */
function retryLastFailedAction() {
    if (!boxOpen || busy || isCurrentAiJobLocked()) return;
    if (lastFailedAction === 'alternatives') {
        void runTranslate('alternatives', { bypassCache: true });
        return;
    }
    if (lastFailedAction === 'shorten') {
        void runShorten();
        return;
    }
    if (lastFailedAction === 'refine') {
        void runRefine();
        return;
    }
    if (lastFailedAction === 'explain') {
        void runExplain();
        return;
    }
    void runTranslate('translate', { bypassCache: true });
}

function renderBoxBody() {
    if (!boxEl || !boxOpen) return;

    const focusWasInBox = boxEl.contains(document.activeElement);

    const live = boxEl.querySelector('#ai-suggestion-live');
    const candidatesHost = boxEl.querySelector('#ai-suggestion-candidates');
    const explainSlot = boxEl.querySelector('#ai-suggestion-explain-slot');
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
    if (explainSlot instanceof HTMLElement) explainSlot.replaceChildren();
    if (nudge instanceof HTMLElement) nudge.replaceChildren();

    const explainBusy = busy && busyMode === 'explain';
    const hasDraft = candidates.some((card) => card.ok);
    const showWaitCoach =
        busy &&
        !explainBusy &&
        (busyMode === 'translate' || (busyMode === 'retry' && !hasDraft));
    if (busy && !explainBusy) {
        let busyKey = 'ai_segment_busy_translate';
        if (stillThinking) busyKey = 'ai_suggestion_still_thinking';
        else if (busyMode === 'alternatives') busyKey = 'ai_segment_busy_try_other';
        else if (busyMode === 'retry') busyKey = 'ai_segment_busy_retry';
        else if (busyMode === 'shorten') busyKey = 'ai_suggestion_busy_shorten';
        else if (busyMode === 'shorten-retry') busyKey = 'ai_suggestion_busy_shorten_retry';
        else if (busyMode === 'refine') busyKey = 'ai_suggestion_busy_refine';
        live.appendChild(createBusyRow(busyKey, { coach: showWaitCoach }));
    } else if (lastError && !explainBusy) {
        const canRetry = Boolean(lastFailedAction) && lastFailedAction !== 'explain';
        if (canRetry) {
            live.appendChild(createErrorRow(lastError, { primary: !hasDraft }));
        } else {
            const err = document.createElement('p');
            err.className = 'ai-wizard-error';
            err.textContent = lastError;
            live.appendChild(err);
        }
    }

    if (explainSlot instanceof HTMLElement) {
        if (explainBusy) {
            explainSlot.appendChild(
                createBusyRow(
                    stillThinking ? 'ai_suggestion_still_thinking' : 'ai_suggestion_busy_explain'
                )
            );
        } else if (explainText) {
            explainSlot.appendChild(createExplainCard(explainText));
        } else if (explainError) {
            if (lastFailedAction === 'explain') {
                explainSlot.appendChild(createErrorRow(explainError, { primary: false }));
            } else {
                const err = document.createElement('p');
                err.className = 'ai-wizard-error';
                err.textContent = explainError;
                explainSlot.appendChild(err);
            }
        }
    }

    const offerable = candidates.filter((card) => card.ok);
    const single = offerable.length === 1;

    offerable.forEach((card, index) => {
        const wrap = document.createElement('article');
        wrap.className = `ai-candidate-card${single ? ' ai-candidate-card--solo' : ''}`;
        wrap.setAttribute('data-candidate-index', String(index));

        const count = String(card.text || '').length;
        const countMeta = suggestionCharCountMeta(count, charCountContext || {});
        const chars = document.createElement('span');
        chars.className = `ai-suggestion-chars${single ? ' ai-suggestion-chars--inline' : ''}${
            countMeta.overLimit ? ' is-over' : ''
        }`;
        chars.textContent = formatSuggestionChars(countMeta);

        if (!single) {
            const head = document.createElement('div');
            head.className = 'ai-suggestion-choice-head';
            head.appendChild(elP('ai-candidate-version', t('ai_candidate_suggestion', { n: index + 1 })));
            head.appendChild(chars);
            if (!busy && !isCurrentAiJobLocked()) {
                head.appendChild(
                    createApplyButton(index, 'btn-primary ai-candidate-apply ai-suggestion-apply-compact', {
                        showShortcut: false
                    })
                );
            }
            wrap.appendChild(head);
            wrap.appendChild(createSuggestionPreview(card.text));
        } else {
            const draftRow = document.createElement('div');
            draftRow.className = 'ai-suggestion-draft-row';
            const preview = createSuggestionPreview(card.text);
            preview.appendChild(document.createTextNode(' '));
            preview.appendChild(chars);
            draftRow.appendChild(preview);
            const explainBtn = document.createElement('button');
            explainBtn.type = 'button';
            explainBtn.className = 'btn-secondary ai-suggestion-explain-btn';
            explainBtn.setAttribute('data-ai-suggestion-action', 'explain');
            explainBtn.textContent = t('ai_suggestion_explain');
            explainBtn.disabled = busy || isCurrentAiJobLocked();
            draftRow.appendChild(explainBtn);
            wrap.appendChild(draftRow);
        }

        if (card.issues?.length) {
            const warnings = card.issues.filter((i) => i.severity === 'warning');
            if (warnings.length) {
                const issueText = warnings
                    .map((i) =>
                        t(`ai_issue_${i.code}`) !== `ai_issue_${i.code}` ? t(`ai_issue_${i.code}`) : i.code
                    )
                    .join(' · ');
                wrap.appendChild(elP('ai-candidate-issues', issueText));
            }
        }

        candidatesHost.appendChild(wrap);
    });

    if (nudge instanceof HTMLElement && single && offerable.length) {
        paintNudgeRow(nudge, busy || isCurrentAiJobLocked());
    }
    if (offerable.length && !isCurrentAiJobLocked() && (!busy || explainBusy)) {
        paintFooterToolbar(footer, offerable, single, explainBusy);
    }

    scheduleReposition({ followRow: busy });

    if (
        focusWasInBox &&
        (isFocusOnEditorChrome() || !boxEl.contains(document.activeElement))
    ) {
        restoreSegmentTargetFocus(anchorRow);
    }
}

function elP(className, text) {
    const node = document.createElement('p');
    node.className = className;
    node.textContent = text;
    return node;
}

/**
 * @param {string} text
 * @returns {HTMLElement}
 */
function createExplainCard(text) {
    const explain = document.createElement('div');
    explain.className = 'ai-suggestion-explain';
    const heading = document.createElement('p');
    heading.className = 'ai-suggestion-explain-label';
    heading.textContent = t('ai_suggestion_about_source');
    explain.appendChild(heading);

    const sections = parseExplainSections(text);
    const hasSourceTags = Boolean(
        activeSegment?.source && extractTags(activeSegment.source, getEditorTagProfile()).length
    );
    const visible = sections.filter((section) => {
        if (section.id === 'tags') return shouldShowTagsSection(section, hasSourceTags);
        return Boolean(section.body);
    });

    if (!visible.length || visible.every((section) => section.id === 'body')) {
        const body = document.createElement('p');
        body.className = 'ai-suggestion-explain-text';
        body.textContent = text;
        explain.appendChild(body);
        return explain;
    }

    const list = document.createElement('dl');
    list.className = 'ai-suggestion-explain-sections';
    for (const section of visible) {
        if (section.id === 'body') continue;
        const block = document.createElement('div');
        block.className = `ai-suggestion-explain-block${
            section.id === 'tags' ? ' ai-suggestion-explain-block--tags' : ''
        }`;
        const dt = document.createElement('dt');
        dt.textContent = t(`ai_suggestion_explain_${section.id}`);
        const dd = document.createElement('dd');
        if (section.id === 'tags') {
            const lines = section.body.split(/\n/).map((line) => line.trim()).filter(Boolean);
            lines.forEach((line) => {
                const row = document.createElement('p');
                row.className = 'ai-suggestion-explain-tag-line';
                row.innerHTML = renderInlineTokens(line, getEditorTagProfile(), {
                    showSpaces: false
                });
                dd.appendChild(row);
            });
        } else {
            dd.textContent = section.body;
        }
        block.append(dt, dd);
        list.appendChild(block);
    }
    explain.appendChild(list);
    return explain;
}

/**
 * @param {string} messageKey
 * @param {{ coach?: boolean }} [options]
 * @returns {HTMLElement}
 */
function createBusyRow(messageKey, options = {}) {
    const row = document.createElement('div');
    row.className = 'ai-suggestion-busy';
    row.setAttribute('role', 'status');
    row.setAttribute('aria-live', 'polite');
    row.setAttribute('aria-label', t('ai_segment_busy_aria'));

    const status = document.createElement('div');
    status.className = 'ai-suggestion-busy-status';
    status.appendChild(createAiBusySpinner());

    const copy = document.createElement('div');
    copy.className = 'ai-suggestion-busy-copy';
    const help = document.createElement('p');
    help.className = 'settings-help';
    help.textContent = t(messageKey);
    copy.appendChild(help);

    if (options.coach) {
        const fallback = document.createElement('p');
        fallback.className = 'ai-suggestion-busy-coach';
        fallback.textContent = t('ai_working_coach_bubble');
        copy.appendChild(fallback);
        row.classList.add('ai-suggestion-busy--with-coach');
    }

    status.appendChild(copy);
    row.appendChild(status);

    if (options.coach) {
        row.appendChild(
            buildTipCharacterBlock({
                bubbleKey: 'ai_working_coach_bubble',
                className: 'brand-tip-block ai-suggestion-wait-coach',
                layout: 'horizontal'
            })
        );
    }
    return row;
}

/**
 * @param {string} message
 * @param {{ primary?: boolean }} [options]
 * @returns {HTMLElement}
 */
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

/**
 * @param {HTMLElement} host
 * @param {boolean} [disabled]
 */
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
    send.disabled = disabled;
    row.appendChild(send);
    host.appendChild(row);
}

/**
 * Footer: Undo + Shorten on the left; More suggestions + Apply on the right (solo).
 * Multi-card: More suggestions only.
 * @param {HTMLElement} footer
 * @param {import('./aiSegmentActions.js').AiCandidateCard[]} offerable
 * @param {boolean} single
 * @param {boolean} [disabled]
 */
function paintFooterToolbar(footer, offerable, single, disabled = false) {
    const row = document.createElement('div');
    row.className = 'ai-suggestion-toolbar';

    const left = document.createElement('div');
    left.className = 'ai-suggestion-toolbar-left';

    if (single) {
        if (preShortenSnapshot) left.appendChild(createUndoShortenButton());
        left.appendChild(buildShortenGroup(offerable[0]));
    }

    const tryOther = document.createElement('button');
    tryOther.type = 'button';
    tryOther.className = 'btn-secondary ai-try-other-drafts';
    tryOther.setAttribute('data-ai-suggestion-action', 'alternatives');
    tryOther.textContent = t('ai_suggestion_show_other');

    if (single) {
        const right = document.createElement('div');
        right.className = 'ai-suggestion-toolbar-right';
        right.appendChild(tryOther);
        right.appendChild(
            createApplyButton(0, 'btn-primary ai-candidate-apply ai-suggestion-apply-main', {
                showShortcut: false
            })
        );
        row.appendChild(left);
        row.appendChild(right);
    } else {
        left.appendChild(tryOther);
        row.appendChild(left);
    }

    footer.appendChild(row);
    if (disabled) {
        footer.querySelectorAll('button, input').forEach((node) => {
            node.disabled = true;
        });
    }
}

function createUndoShortenButton() {
    const undo = document.createElement('button');
    undo.type = 'button';
    undo.className = 'btn-secondary';
    undo.setAttribute('data-ai-suggestion-action', 'undo-shorten');
    undo.setAttribute('aria-label', t('ai_suggestion_undo_aria'));
    undo.textContent = t('ai_suggestion_undo');
    return undo;
}

/**
 * Full-string count (markup included), with optional was/limit parentheticals.
 * @param {{ count: number, previous: number|null, limit: number|null, overLimit: boolean }} meta
 * @returns {string}
 */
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

/**
 * @param {number} index
 * @param {string} className
 * @param {{ showShortcut?: boolean }} [options]
 * @returns {HTMLButtonElement}
 */
function createApplyButton(index, className, options = {}) {
    const showShortcut = options.showShortcut !== false;
    const apply = document.createElement('button');
    apply.type = 'button';
    apply.className = className;
    apply.setAttribute('data-ai-suggestion-action', 'apply');
    apply.setAttribute('data-candidate-index', String(index));
    apply.appendChild(document.createTextNode(t('ai_candidate_apply')));
    if (index < 3) {
        const actionId = `applyAiCandidate${index + 1}`;
        const shortcut = formatShortcut(defaultShortcutConfig[actionId]);
        if (shortcut) {
            apply.setAttribute('aria-keyshortcuts', shortcut);
            apply.setAttribute(
                'data-tooltip',
                t('tooltip_with_shortcut', { action: t('ai_candidate_apply'), shortcut })
            );
            if (showShortcut) {
                const hint = document.createElement('span');
                hint.className = 'ai-candidate-apply-shortcut';
                hint.textContent = shortcut;
                apply.appendChild(hint);
            }
        }
    }
    return apply;
}

/**
 * Read-only suggestion preview with the same green tag chips as the editor.
 * @param {string} [text]
 * @returns {HTMLElement}
 */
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

/**
 * @param {import('./aiSegmentActions.js').AiCandidateCard} [primary]
 * @returns {HTMLElement}
 */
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

    stepper.appendChild(dec);
    stepper.appendChild(maxInput);
    stepper.appendChild(inc);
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

/**
 * @param {number} delta
 */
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

/**
 * @param {HTMLElement} row
 * @returns {{ trigger: DOMRect|null, targetCol: DOMRect|null, count: DOMRect|null }}
 */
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

/**
 * @param {{ followRow?: boolean }} [options]
 */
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

    const waitOrError = !candidates.some((card) => card.ok);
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

/**
 * @param {MouseEvent} event
 */
function onDocumentClick(event) {
    if (!boxOpen) return;
    const target = event.target;
    if (!(target instanceof Node)) return;
    if (boxEl?.contains(target)) return;
    if (anchorRow?.contains(target)) return;
    if (target instanceof Element && target.closest('[data-action="open-ai-suggestion"]')) return;
    closeSuggestionBox();
}

/**
 * @param {KeyboardEvent} event
 */
function onDocumentKeydown(event) {
    if (!boxOpen || event.key !== 'Escape') return;
    if (document.querySelector('.modal:not([hidden])')) return;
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
