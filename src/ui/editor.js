// src/ui/editor.js
// Prototype segment list: renders Dexie segments, handles edit/validate/autosave.

import { getState, setState, pushToUndoStack } from '../core/state.js';
import { isCurrentAiJobLocked } from '../core/ai/aiJobLockStore.js';
import { t } from '../core/i18n.js';
import { showToast } from './toast.js';
import { calculateTranslationStats } from './stats.js';
import {
    fetchProjectSegments,
    writeTargetToDocumentBlocks,
    updateSegmentTarget,
    updateSegmentValidated,
    updateSegmentNote,
    normalizeSegmentNote,
    getBlockIdForEntryIndex,
    getEntryIndexForBlockId
} from '../core/projectStore.js';
import { buildSegmentKey } from '../core/autoPropagation.js';
import {
    renderInlineTokens,
    renderJoinSuffixRail,
    extractPlainTextFromElement,
    refreshInlineTokensInElement,
    getEditorTagProfile,
    ensureLabelColonSpacing,
    collapseSpacesAroundTabs,
    decorateWhitespaceLive,
    repairLeakedTextInVisWhitespace,
    getCanonicalSelectionOffsets,
    setCanonicalCaretOffset,
    syncShowSpacesProjection,
    syncCaretTailSentinel,
    caretNeedsCanonicalDelete,
    deleteCanonicalAroundCaret
} from '../core/inlineTokens.js';
import {
    seedSegmentUndoBaseline,
    recordSegmentEdit,
    undoSegmentEdit,
    redoSegmentEdit,
    notePlainWithoutUndo,
    newerUndoIsBatch,
    undoBatchEdit,
    newerRedoIsBatch,
    redoBatchEdit,
    clearBatchHistory
} from '../core/segmentUndo.js';
import { createEditorVirtualList } from '../core/editorVirtualList.js';
import {
    hydrateEditorStore,
    clearEditorStore,
    getAllEditorSegments,
    getEditorSegmentById,
    getEditorSegmentByKey,
    getEditorRepeatCounts,
    getEditorLinkedSourceKeys,
    getEditorSyncedSources,
    getFilteredItems,
    setFilteredItems,
    updateEditorSegmentRecord,
    setActiveSegmentId,
    getActiveSegmentId,
    getActiveEditorSegment,
    updateEditorSegmentAi,
    flushMountedTargetToStore
} from './editorStore.js';
import { extractJoinSuffix, extractDisplayJoinSuffix, resolveJoinSuffix } from '../core/segmentation.js';
import { getEditorRenderOptions } from '../core/tagDisplayPrefs.js';
import {
    bindTagEditorEvents,
    buildFormatToolbarHtml,
    refreshFormatToolbarVisibility,
    seedFormatTagsOnFocus,
    refreshFormatToolbarActiveState,
    getSourceEditorRenderOptions,
    getTargetEditorRenderOptions,
    releasePinnedTargetSelection,
    rerenderAllSegmentTags
} from './tagEditor.js';
import { updateStatsDisplay } from './stats.js';
import { updateExportMenuState } from './export.js';
import { showAutosaveSaving, showAutosaveSaved } from './autosave.js';
import {
    applyEditorFilters,
    refreshEditorFiltersForEditedRow,
    isEditorViewScoped,
    syncRepetitionsViewFilterOption,
    syncAiDraftsViewFilterOption
} from './editorFilter.js';
import { commitSegmentToMainTm, resolveTmLangPair } from '../core/tmStore.js';
import { buildSegmentNeighbors } from '../core/tmContext.js';
import { refreshTmPanelForSegment } from './tmPanel.js';
import { refreshGlossaryPanelForSegment } from './glossaryPanel.js';
import { refreshAiPanelForSegment } from './aiPanel.js';
import {
    refreshActiveSegmentGlossaryHighlights,
    onSegmentRowDeactivated,
    bindGlossaryHighlightEvents
} from './glossaryHighlight.js';
import { hideGlossaryTooltip } from './glossaryTooltip.js';
import { runValidatePropagationFromRow, runPropagationFromRow, confirmBeforeValidatePropagation, handlePropagateButtonClick } from './autoPropagation.js';
import {
    buildStatusCornerHtml,
    refreshSegmentStatusCorner,
    maybeUnvalidateOnEdit,
    captureValidatedTargetPlain,
    applyAiDraftDatasets,
    buildAiBadgeButtonHtml,
    refreshAiDraftBadge,
    refreshOpenAiDiffPanel,
    toggleAiDiffPanel,
    resolveSegmentStatusText,
    syncSegmentStatusA11y
} from './segmentInsert.js';
import { scheduleSegmentAnnouncement, resetSegmentAnnouncer } from './segmentAnnouncer.js';
import { syncAiMetaUserEdited, normalizeAiMeta } from '../core/ai/aiProvenance.js';
import { getDb } from '../core/db.js';
import { runSafe, ErrorContext, handleAppError } from '../core/errorBoundary.js';
import { eventTargetElement } from '../core/utils/dom.js';
import { isFocusOnEditorChrome, restoreSegmentTargetFocus } from './editorFocus.js';
import {
    shouldDeferEditorDomProjection,
    isCompositionInputEvent,
    isWhitespaceAutocorrectEvent
} from '../core/editorInputGuard.js';
import { countVisibleChars, normalizeLengthLimit } from '../core/lengthLimits.js';
import { applyRowCharCount, refreshRowCharCount } from './rowCharCount.js';

export { refreshRowCharCount };

const SILENT_SAVE_MS = 500;
const WHITESPACE_DECORATE_MS = 100;
const VIRTUAL_ITEM_GAP_PX = 8;

const virtualList = createEditorVirtualList();
/** @type {Map<string, HTMLElement>} */
let mountedNodes = new Map();
/** @type {HTMLElement|null} */
let topSpacerEl = null;
/** @type {HTMLElement|null} */
let bottomSpacerEl = null;
/** @type {ResizeObserver|null} */
let rowResizeObserver = null;
/** @type {ResizeObserver|null} */
let containerResizeObserver = null;
/** @type {number|null} */
let scrollRafId = null;
let suppressScrollAnchor = false;
let scrollbarDragging = false;
let currentViewportTopItemIndex = 0;
let mountedStartIndex = 0;
let mountedEndIndex = -1;
/** @type {object|null} */
let currentRenderCtx = null;

/** @type {Map<number, ReturnType<typeof setTimeout>>} */
const silentSaveTimers = new Map();

/** @type {Map<number, ReturnType<typeof setTimeout>>} */
const noteSaveTimers = new Map();

/** @type {Map<HTMLElement, ReturnType<typeof setTimeout>>} */
const whitespaceDecorateTimers = new Map();

/** Targets with an active IME / dead-key composition session. */
/** @type {WeakSet<HTMLElement>} */
const composingTargets = new WeakSet();

/**
 * Targets waiting for the base letter after a spacing dead-key (´ then e → é)
 * when the browser did not open a formal composition session.
 * @type {WeakSet<HTMLElement>}
 */
const pendingDiacriticTargets = new WeakSet();

let displaySegmentCounter = 0;
let editorEventsBound = false;
/** @type {number|null} */
let lastRenderedProjectId = null;

const NOTE_ICON_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"></path></svg>';
const COPY_ICON_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path></svg>';
const AI_SUGGEST_ICON_SVG =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3c0 4.5-4.5 9-9 9 4.5 0 9 4.5 9 9 0-4.5 4.5-9 9-9-4.5 0-9-4.5-9-9z"></path></svg>';
const VOICE_ICON_SVG =
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z"></path><path d="M19 10v2a7 7 0 0 1-14 0v-2"></path><line x1="12" y1="19" x2="12" y2="23"></line><line x1="8" y1="23" x2="16" y2="23"></line></svg>';
const CHECK_ICON_SVG = '<svg class="status-check" viewBox="0 0 24 24" aria-hidden="true"><polyline points="20 6 9 17 4 12"></polyline></svg>';

/**
 * Exposed for tagEditor clipboard/drag handlers to trigger debounced save.
 * @param {HTMLElement} row
 */
export function scheduleSilentSaveFromTagEditor(row) {
    scheduleSilentSave(row);
}

/**
 * @param {number} segmentId
 * @returns {HTMLElement|null}
 */
export function getSegmentRowById(segmentId) {
    return document.querySelector(`.segment-row[data-segment-id="${segmentId}"]`);
}

/**
 * Refreshes cached tag/display render options (e.g. after toggling Show spaces or language).
 */
export function refreshEditorRenderContext() {
    currentRenderCtx = {
        profile: getEditorTagProfile(),
        renderOptions: getEditorRenderOptions(),
        sourceRenderOptions: getSourceEditorRenderOptions(),
        targetRenderOptions: getTargetEditorRenderOptions(),
        formatToolbarHtml: buildFormatToolbarHtml(),
        fuzzyLabel: t('editor_import_fuzzy')
    };
}

/**
 * Returns true if a mounted wrapper must remain in the DOM even when scrolled out of range.
 * Protects active, focused, IME-composing, diacritic-pending, and voice-active rows.
 * @param {HTMLElement} wrap
 * @returns {boolean}
 */
function isWrapperPinned(wrap) {
    const row = wrap.classList.contains('segment-row') ? wrap : wrap.querySelector('.segment-row');
    if (!row) return false;
    const segId = Number(row.dataset.segmentId);
    if (segId > 0 && segId === getActiveSegmentId()) return true;
    if (row.classList.contains('state-active')) return true;
    if (row.classList.contains('is-voice-active')) return true;
    const activeEl = document.activeElement;
    if (activeEl && wrap.contains(activeEl)) return true;
    const targetBox = row.querySelector('.text-box.target-editor');
    if (targetBox && (composingTargets.has(targetBox) || pendingDiacriticTargets.has(targetBox))) return true;
    return false;
}

/**
 * Flushes any pending debounced target/note save on a row before unmounting it.
 * @param {HTMLElement} wrap
 */
function flushWrapperBeforeUnmount(wrap) {
    const row = wrap.classList.contains('segment-row') ? wrap : wrap.querySelector('.segment-row');
    if (!row) return;
    const segId = Number(row.dataset.segmentId);
    if (!segId) return;
    if (silentSaveTimers.has(segId)) {
        const targetBox = row.querySelector('.text-box.target-editor');
        if (targetBox) {
            const plain = extractPlainTextFromElement(targetBox, getEditorTagProfile());
            row.dataset.targetPlain = plain;
            updateEditorSegmentRecord(segId, { target: plain });
        }
        void persistTargetNow(row);
    }
    if (noteSaveTimers.has(segId)) {
        const textarea = row.querySelector('[data-note-input]');
        if (textarea) {
            updateEditorSegmentRecord(segId, { note: normalizeSegmentNote(textarea.value) });
        }
        void persistNoteNow(row);
    }
}

function ensureSpacerElements(container) {
    if (!topSpacerEl || topSpacerEl.parentElement !== container) {
        topSpacerEl = document.createElement('div');
        topSpacerEl.className = 'editor-virtual-spacer';
        topSpacerEl.dataset.spacer = 'top';
        topSpacerEl.setAttribute('aria-hidden', 'true');
    }
    if (!bottomSpacerEl || bottomSpacerEl.parentElement !== container) {
        bottomSpacerEl = document.createElement('div');
        bottomSpacerEl.className = 'editor-virtual-spacer';
        bottomSpacerEl.dataset.spacer = 'bottom';
        bottomSpacerEl.setAttribute('aria-hidden', 'true');
    }
}

function initVirtualObservers(container) {
    if (!rowResizeObserver && typeof ResizeObserver !== 'undefined') {
        rowResizeObserver = new ResizeObserver((entries) => {
            if (!container.isConnected) return;
            let anchorDelta = 0;
            for (const entry of entries) {
                const el = entry.target;
                if (!(el instanceof HTMLElement)) continue;
                if (el.classList.contains('is-virtual-pinned-offscreen')) continue;
                const key = el.dataset.virtualKey;
                if (!key) continue;
                const rect = el.getBoundingClientRect();
                const height = rect.height > 0 ? rect.height + VIRTUAL_ITEM_GAP_PX : 0;
                if (height <= 0) continue;
                anchorDelta += virtualList.updateMeasuredHeightByKey(key, height, {
                    viewportTopItemIndex: currentViewportTopItemIndex,
                    suppressAnchor: suppressScrollAnchor || scrollbarDragging
                });
            }
            if (anchorDelta !== 0 && !suppressScrollAnchor && !scrollbarDragging) {
                container.scrollTop = Math.max(0, container.scrollTop + anchorDelta);
            }
            updateVirtualSpacers();
        });
    }
    if (!containerResizeObserver && typeof ResizeObserver !== 'undefined') {
        containerResizeObserver = new ResizeObserver(() => {
            if (!container.isConnected || container.classList.contains('is-hidden')) return;
            renderVirtualWindow();
        });
        containerResizeObserver.observe(container);
    }
}

function updateVirtualSpacers() {
    if (!topSpacerEl || !bottomSpacerEl) return;
    const container = document.getElementById('editor-container');
    const items = virtualList.getItems();
    if (!items.length || mountedEndIndex < mountedStartIndex) {
        topSpacerEl.hidden = true;
        topSpacerEl.style.height = '';
        bottomSpacerEl.hidden = true;
        bottomSpacerEl.style.height = '';
        return;
    }

    const totalHeight = virtualList.getTotalHeight();
    const clampedStart = Math.max(0, Math.min(mountedStartIndex, items.length - 1));
    const clampedEnd = Math.max(clampedStart, Math.min(mountedEndIndex, items.length - 1));
    const rawTopPx = virtualList.getItemTop(clampedStart);
    const rawBottomPx = Math.max(0, totalHeight - virtualList.getItemTop(clampedEnd + 1));

    const topPx = rawTopPx > 0 ? Math.max(0, Math.round(rawTopPx - VIRTUAL_ITEM_GAP_PX)) : 0;
    const bottomPx = rawBottomPx > 0 ? Math.max(0, Math.round(rawBottomPx - VIRTUAL_ITEM_GAP_PX)) : 0;
    topSpacerEl.hidden = topPx <= 0;
    topSpacerEl.style.height = topPx > 0 ? `${topPx}px` : '';
    bottomSpacerEl.hidden = bottomPx <= 0;
    bottomSpacerEl.style.height = bottomPx > 0 ? `${bottomPx}px` : '';

    // If height changes pushed the live scroll position outside the mounted slice, schedule a re-window.
    const scrollTop = container?.scrollTop || 0;
    const viewportHeight = container?.clientHeight || 0;
    const liveRange = virtualList.computeVisibleRange({ scrollTop, viewportHeight });
    currentViewportTopItemIndex = liveRange.viewportTopItemIndex;
    if (liveRange.startIndex < mountedStartIndex || liveRange.endIndex > mountedEndIndex) {
        if (scrollRafId == null) {
            const schedule = typeof requestAnimationFrame === 'function'
                ? requestAnimationFrame
                : (cb) => setTimeout(cb, 16);
            scrollRafId = schedule(() => {
                scrollRafId = null;
                renderVirtualWindow();
            });
        }
    }
}

function buildContextHeaderNode(item) {
    const contextHeader = document.createElement('div');
    contextHeader.className = 'context-header';
    contextHeader.dataset.blockId = String(item.blockId);
    contextHeader.dataset.virtualKey = item.key;
    contextHeader.innerHTML = `
      <span class="context-badge">${escapeHtml(item.label || `block-${item.blockId}`)}</span>
      <div class="context-line"></div>
    `;
    return contextHeader;
}

/**
 * Reconciles the currently visible virtual window into #editor-container.
 * Reuses already-mounted DOM nodes keyed by `item.key` and keeps pinned rows alive.
 */
export function renderVirtualWindow() {
    const container = document.getElementById('editor-container');
    if (!container) return;

    const items = virtualList.getItems();
    if (items.length === 0) {
        for (const el of mountedNodes.values()) {
            flushWrapperBeforeUnmount(el);
            rowResizeObserver?.unobserve(el);
            el.remove();
        }
        mountedNodes.clear();
        mountedStartIndex = 0;
        mountedEndIndex = -1;
        if (topSpacerEl) topSpacerEl.hidden = true;
        if (bottomSpacerEl) bottomSpacerEl.hidden = true;
        return;
    }

    ensureSpacerElements(container);
    initVirtualObservers(container);

    const scrollTop = container.scrollTop || 0;
    const viewportHeight = container.clientHeight || 0;
    const range = virtualList.computeVisibleRange({ scrollTop, viewportHeight });
    currentViewportTopItemIndex = range.viewportTopItemIndex;
    mountedStartIndex = range.startIndex;
    mountedEndIndex = range.endIndex;

    if (!currentRenderCtx) refreshEditorRenderContext();
    const repeatCounts = getEditorRepeatCounts();
    const linkedSourceKeys = getEditorLinkedSourceKeys();
    const syncedSources = getEditorSyncedSources();
    const activeSegId = getActiveSegmentId();

    /** @type {Set<string>} */
    const nextVisibleKeys = new Set();
    /** @type {HTMLElement[]} */
    const orderedVisibleNodes = [];

    for (let i = range.startIndex; i <= range.endIndex; i++) {
        const item = items[i];
        if (!item) continue;
        nextVisibleKeys.add(item.key);
        let el = mountedNodes.get(item.key);
        if (!el) {
            if (item.type === 'header') {
                el = buildContextHeaderNode(item);
            } else {
                const seg = getEditorSegmentById(item.segmentId);
                if (!seg) continue;
                el = buildSegmentRow(
                    seg,
                    item.displayId,
                    item.isLastInBlock,
                    repeatCounts.get(seg.source || '') || 0,
                    linkedSourceKeys,
                    syncedSources,
                    currentRenderCtx
                );
                el.dataset.virtualKey = item.key;
                if (activeSegId && seg.id === activeSegId) {
                    el.querySelector('.segment-row')?.classList.add('state-active');
                }
            }
            mountedNodes.set(item.key, el);
            rowResizeObserver?.observe(el);
        } else if (el.classList.contains('is-virtual-pinned-offscreen')) {
            el.classList.remove('is-virtual-pinned-offscreen');
            el.style.top = '';
        }
        orderedVisibleNodes.push(el);
    }

    /** @type {HTMLElement[]} */
    const pinnedOffscreenNodes = [];
    for (const [key, el] of [...mountedNodes.entries()]) {
        if (nextVisibleKeys.has(key)) continue;
        if (isWrapperPinned(el)) {
            const idx = virtualList.findItemIndexByKey(key);
            if (idx >= 0) {
                el.classList.add('is-virtual-pinned-offscreen');
                el.style.top = `${Math.round(virtualList.getItemTop(idx))}px`;
                pinnedOffscreenNodes.push(el);
                continue;
            }
        }
        flushWrapperBeforeUnmount(el);
        rowResizeObserver?.unobserve(el);
        el.remove();
        mountedNodes.delete(key);
    }

    const topPx = range.topSpacerPx > 0 ? Math.max(0, Math.round(range.topSpacerPx - VIRTUAL_ITEM_GAP_PX)) : 0;
    const bottomPx = range.bottomSpacerPx > 0 ? Math.max(0, Math.round(range.bottomSpacerPx - VIRTUAL_ITEM_GAP_PX)) : 0;
    topSpacerEl.hidden = topPx <= 0;
    topSpacerEl.style.height = topPx > 0 ? `${topPx}px` : '';
    bottomSpacerEl.hidden = bottomPx <= 0;
    bottomSpacerEl.style.height = bottomPx > 0 ? `${bottomPx}px` : '';

    // Keep #editor-filter-empty preserved if present at the end.
    const emptyHint = document.getElementById('editor-filter-empty');

    // Insert elements in exact order with minimal DOM churn.
    // Never call insertBefore() on an already-connected node containing document.activeElement:
    // Chromium detaches/reattaches the element and dumps focus + IME to document.body.
    const activeEl = document.activeElement;
    const isFocusedInside = (node) => Boolean(activeEl && node instanceof HTMLElement && node.contains(activeEl));
    const desiredSequence = [topSpacerEl, ...orderedVisibleNodes, bottomSpacerEl, ...pinnedOffscreenNodes];
    if (emptyHint && emptyHint.parentElement === container) {
        desiredSequence.push(emptyHint);
    }

    let cursor = container.firstChild;
    for (const node of desiredSequence) {
        if (cursor === node) {
            cursor = cursor.nextSibling;
            continue;
        }
        if (node.parentElement === container && isFocusedInside(node)) {
            continue;
        }
        // Also never displace the focused node that happens to sit at `cursor`
        if (cursor && isFocusedInside(cursor)) {
            cursor = cursor.nextSibling;
        }
        if (cursor === node) {
            cursor = cursor.nextSibling;
            continue;
        }
        container.insertBefore(node, cursor);
    }
}

/**
 * Replaces the virtual list items (called by editorFilter.js after filtering).
 * @param {Array<object>} items
 */
export function setFilteredEditorItems(items) {
    setFilteredItems(items);
    virtualList.setItems(items);
    const container = document.getElementById('editor-container');
    const activeId = getActiveSegmentId();
    const activeIdx = (container && activeId != null)
        ? virtualList.findItemIndexBySegmentId(activeId)
        : -1;

    suppressScrollAnchor = activeIdx >= 0;
    renderVirtualWindow();
    if (container && activeIdx >= 0) {
        const vh = container.clientHeight || 0;
        const curTop = container.scrollTop || 0;
        const nearestTop = virtualList.getItemScrollOffset(activeIdx, vh, 'nearest', curTop);
        if (nearestTop !== curTop) {
            const targetTop = virtualList.getItemScrollOffset(activeIdx, vh, 'center', curTop);
            // Set scrollTop AFTER renderVirtualWindow() expands scrollHeight so Chromium doesn't clamp to 0.
            container.scrollTop = targetTop;
            renderVirtualWindow();
        }
        suppressScrollAnchor = false;
    }
}

/**
 * Clears cached row measurements and re-renders the current window.
 */
export function resetVirtualMeasurements() {
    virtualList.clearMeasuredHeights();
    renderVirtualWindow();
}

const QA_FLASH_MS = 2000;
/** @type {ReturnType<typeof setTimeout> | null} */
let qaFlashTimer = null;

/**
 * Ensures a segment row is mounted in the virtual window (clearing active filters
 * if the segment is hidden by them) and scrolls to it cleanly.
 * @param {number} segmentId
 * @param {{ flash?: boolean, align?: 'center'|'nearest'|'start', focus?: boolean }} [options]
 * @returns {HTMLElement|null}
 */
export function ensureSegmentMountedAndVisible(segmentId, { flash = false, align = 'center', focus = true } = {}) {
    const seg = getEditorSegmentById(segmentId);
    const container = document.getElementById('editor-container');
    if (!seg || !container) return null;

    let itemIndex = virtualList.findItemIndexBySegmentId(seg.id);
    if (itemIndex < 0) {
        // Segment is hidden by active search/view filter: clear filter so navigation succeeds.
        const searchInput = document.getElementById('editor-search-input');
        const viewFilter = document.getElementById('editor-view-filter');
        if (searchInput) searchInput.value = '';
        if (viewFilter) viewFilter.value = 'all';
        applyEditorFilters();
        showToast(t('editor_nav_filter_cleared', { num: seg.displayId }));
        itemIndex = virtualList.findItemIndexBySegmentId(seg.id);
    }

    if (itemIndex < 0) return null;

    suppressScrollAnchor = true;
    const targetScroll = virtualList.getItemScrollOffset(
        itemIndex,
        container.clientHeight || 0,
        align,
        container.scrollTop || 0
    );
    container.scrollTop = targetScroll;
    renderVirtualWindow();

    const row = getSegmentRowById(seg.id);
    if (!row) {
        suppressScrollAnchor = false;
        return null;
    }

    const wrap = row.closest('.segment-row-wrap');
    if (wrap?.classList.contains('is-virtual-pinned-offscreen')) {
        wrap.classList.remove('is-virtual-pinned-offscreen');
        wrap.style.top = '';
    }

    activateSegmentRow(row);
    const targetBox = row.querySelector('.text-box.target-editor');
    if (focus && targetBox) {
        targetBox.focus({ preventScroll: true });
    }

    if (typeof requestAnimationFrame === 'function') {
        requestAnimationFrame(() => {
            if (row.isConnected && typeof row.scrollIntoView === 'function') {
                row.scrollIntoView({ behavior: 'smooth', block: align });
            }
            suppressScrollAnchor = false;
        });
    } else {
        suppressScrollAnchor = false;
    }

    if (flash) {
        row.classList.add('qa-issue-flash');
        if (qaFlashTimer) clearTimeout(qaFlashTimer);
        qaFlashTimer = setTimeout(() => {
            row.classList.remove('qa-issue-flash');
            qaFlashTimer = null;
        }, QA_FLASH_MS);
    }

    return row;
}

/**
 * Focuses a segment by Dexie id and optionally flashes the row (QA navigation).
 * @param {number} segmentId
 * @param {{ flash?: boolean }} [options]
 */
export function navigateToSegmentById(segmentId, { flash = false } = {}) {
    ensureSegmentMountedAndVisible(segmentId, { flash, align: 'center', focus: true });
}

/**
 * Clears debounced silent-save timers (e.g. before full re-render).
 */
function clearSilentSaveTimers() {
    silentSaveTimers.forEach((timer) => clearTimeout(timer));
    silentSaveTimers.clear();
    noteSaveTimers.forEach((timer) => clearTimeout(timer));
    noteSaveTimers.clear();
}

/** Runs edit side effects (unvalidate + fast single-row filter refresh). */
function handleSegmentEditSideEffects(row) {
    maybeUnvalidateOnEdit(row);
    refreshEditorFiltersForEditedRow(row);
}

/**
 * Schedules a silent Dexie + documentBlocks write for a segment target edit.
 * @param {HTMLElement} row
 * @param {{ skipSideEffects?: boolean }} [options]
 */
function scheduleSilentSave(row, options = {}) {
    const segmentId = Number(row.dataset.segmentId);
    const blockId = Number(row.dataset.blockId);
    const sentenceIndex = Number(row.dataset.sentenceIndex);
    const targetBox = row.querySelector('.text-box.target-editor');
    if (!targetBox || !segmentId) return;

    if (!options.skipSideEffects) {
        handleSegmentEditSideEffects(row);
    }

    const existing = silentSaveTimers.get(segmentId);
    if (existing) clearTimeout(existing);

    silentSaveTimers.set(
        segmentId,
        setTimeout(async () => {
            silentSaveTimers.delete(segmentId);
            maybeUnvalidateOnEdit(row);
            const plain = extractPlainTextFromElement(targetBox, getEditorTagProfile());
            const validated = row.dataset.validated === 'true';
            const aiOptions = await buildAiDraftSaveOptions(row, plain);

            await updateSegmentTarget(segmentId, plain, {
                validated,
                silent: true,
                ...aiOptions
            });
            writeTargetToDocumentBlocks(getState('documentBlocks'), blockId, sentenceIndex, plain, { validated });
            row.dataset.targetPlain = plain;
            row.dataset.lastPersistedPlain = plain;
            updateEditorSegmentRecord(segmentId, {
                target: plain,
                lastPersistedPlain: plain,
                validated,
                ...(aiOptions.aiMeta !== undefined || aiOptions.aiDraft === false
                    ? { aiDraft: Boolean(aiOptions.aiDraft ?? row.dataset.aiDraft === 'true'), aiMeta: aiOptions.aiMeta ?? null }
                    : {})
            });
            if (aiOptions.aiMeta !== undefined || aiOptions.aiDraft === false) {
                applyAiDraftDatasets(row, Boolean(aiOptions.aiDraft ?? row.dataset.aiDraft === 'true'), aiOptions.aiMeta);
                refreshAiDraftBadge(row);
            } else if (row.dataset.aiDraft === 'true') {
                refreshAiDraftBadge(row);
            }
            updateStatsDisplay();
            const entryIdx = getEntryIndexForBlockId(getState('documentBlocks'), blockId);
            if (entryIdx >= 0) {
                import('./previewPanel.js')
                    .then((module) => module.schedulePreviewSegmentPatch(entryIdx, sentenceIndex))
                    .catch(() => {});
            }
            import('./qaPanel.js').then((module) => module.scheduleQaRefreshIfActive());
            import('./feedbackPanel.js').then((module) => module.scheduleFeedbackRefreshIfActive());
        }, SILENT_SAVE_MS)
    );
}

/**
 * Immediately persists target text (used after copy-source and explicit actions).
 * @param {HTMLElement} row
 */
async function persistTargetNow(row, { showBadge = false } = {}) {
    const segmentId = Number(row.dataset.segmentId);
    const blockId = Number(row.dataset.blockId);
    const sentenceIndex = Number(row.dataset.sentenceIndex);
    const targetBox = row.querySelector('.text-box.target-editor');
    if (!targetBox || !segmentId) return;

    const pending = silentSaveTimers.get(segmentId);
    if (pending) {
        clearTimeout(pending);
        silentSaveTimers.delete(segmentId);
    }

    const plain = extractPlainTextFromElement(targetBox, getEditorTagProfile());
    const validated = row.dataset.validated === 'true';
    const aiOptions = await buildAiDraftSaveOptions(row, plain);

    handleSegmentEditSideEffects(row);

    if (showBadge) showAutosaveSaving();

    await updateSegmentTarget(segmentId, plain, { validated, silent: !showBadge, ...aiOptions });
    writeTargetToDocumentBlocks(getState('documentBlocks'), blockId, sentenceIndex, plain, { validated });
    row.dataset.targetPlain = plain;
    row.dataset.lastPersistedPlain = plain;
    updateEditorSegmentRecord(segmentId, {
        target: plain,
        lastPersistedPlain: plain,
        validated,
        ...(aiOptions.aiMeta !== undefined || aiOptions.aiDraft === false
            ? { aiDraft: Boolean(aiOptions.aiDraft ?? row.dataset.aiDraft === 'true'), aiMeta: aiOptions.aiMeta ?? null }
            : {})
    });
    if (aiOptions.aiMeta !== undefined || aiOptions.aiDraft === false) {
        applyAiDraftDatasets(row, Boolean(aiOptions.aiDraft ?? row.dataset.aiDraft === 'true'), aiOptions.aiMeta);
    }
    refreshSegmentStatusCorner(row);
    refreshAiDraftBadge(row);
    refreshRowCharCount(row);
    updateStatsDisplay();
    const entryIdx = getEntryIndexForBlockId(getState('documentBlocks'), blockId);
    if (entryIdx >= 0) {
        import('./previewPanel.js')
            .then((module) => module.schedulePreviewSegmentPatch(entryIdx, sentenceIndex))
            .catch(() => {});
    }

    if (showBadge) showAutosaveSaved();
    import('./feedbackPanel.js').then((module) => module.scheduleFeedbackRefreshIfActive());
}

/**
 * When editing an AI draft, persist userEdited from target vs generatedTarget.
 * @param {HTMLElement} row
 * @param {string} plain
 * @returns {Promise<{ aiDraft?: boolean, aiMeta?: object|null }>}
 */
async function buildAiDraftSaveOptions(row, plain) {
    if (row.dataset.aiDraft !== 'true') return {};
    if (!String(plain ?? '').trim()) {
        return { aiDraft: false, aiMeta: null };
    }

    const segmentId = Number(row.dataset.segmentId);
    if (!segmentId) return {};

    try {
        const segment = await getDb().segments.get(segmentId);
        if (!segment?.aiDraft) return {};
        const synced = syncAiMetaUserEdited(segment.aiMeta, plain);
        if (!synced) return { aiDraft: true };
        applyAiDraftDatasets(row, true, synced);
        return { aiDraft: true, aiMeta: synced };
    } catch {
        // Fallback without Dexie (tests / early boot).
        const generated = row.dataset.aiGeneratedTarget;
        if (generated === undefined) return { aiDraft: true };
        const userEdited = plain !== generated;
        row.dataset.aiUserEdited = userEdited ? 'true' : 'false';
        return {
            aiDraft: true,
            aiMeta: normalizeAiMeta({
                runId: row.dataset.aiRunId,
                generatedTarget: generated,
                priorTarget: row.dataset.aiPriorTarget ?? '',
                userEdited
            })
        };
    }
}

/**
 * Builds the segment comment panel HTML for a row.
 * Comments autosave; there is no Add/Save/Delete chrome.
 * @param {string} savedNote
 * @returns {string}
 */
function buildNotePanelHtml(savedNote) {
    const escapedNote = escapeHtml(savedNote);
    const hasSavedNote = savedNote.trim().length > 0;
    const panelHiddenClass = hasSavedNote ? '' : ' is-hidden';

    return `
      <div class="segment-note-area${panelHiddenClass}" data-note-panel>
        <textarea class="segment-note-input" rows="2" data-note-input data-i18n-placeholder="editor_segment_comment_placeholder" placeholder="${t('editor_segment_comment_placeholder')}">${escapedNote}</textarea>
      </div>`;
}

/**
 * @param {HTMLElement} row
 * @returns {string}
 */
function readNoteDraft(row) {
    return normalizeSegmentNote(row.querySelector('[data-note-input]')?.value || '');
}

/**
 * @param {HTMLElement} row
 * @returns {boolean}
 */
function rowHasCommentText(row) {
    return readNoteDraft(row).length > 0;
}

/**
 * @param {HTMLElement} row
 * @returns {boolean}
 */
function isNotePanelOpen(row) {
    const panel = row.querySelector('[data-note-panel]');
    return Boolean(panel && !panel.classList.contains('is-hidden'));
}

/**
 * Lime icon while the panel is open or the segment has comment text.
 * @param {HTMLElement} row
 */
function syncNoteRowState(row) {
    const hasComment = rowHasCommentText(row);
    row.dataset.hasComment = hasComment ? 'true' : 'false';
    row.querySelector('[data-action="toggle-note"]')?.classList.toggle(
        'active-comment',
        hasComment || isNotePanelOpen(row)
    );
}

/**
 * @param {HTMLElement} row
 * @param {boolean} visible
 */
function setNotePanelVisible(row, visible) {
    const panel = row.querySelector('[data-note-panel]');
    if (!panel) return;

    panel.classList.toggle('is-hidden', !visible);
    row.querySelector('[data-action="toggle-note"]')?.setAttribute('aria-expanded', visible ? 'true' : 'false');
    if (visible) {
        delete row.dataset.noteCollapsed;
    } else {
        row.dataset.noteCollapsed = 'true';
    }
    syncNoteRowState(row);
}

/**
 * Closes empty comment panels on other rows. Panels with text stay open.
 * @param {HTMLElement} [exceptRow]
 */
function collapseEmptyComposePanels(exceptRow = null) {
    document.querySelectorAll('#editor-container .segment-row').forEach((row) => {
        if (row === exceptRow) return;
        if (!isNotePanelOpen(row) && !isNoteDirty(row)) return;
        void persistNoteNow(row).then(() => {
            if (row === exceptRow || rowHasCommentText(row)) {
                syncNoteRowState(row);
                return;
            }
            setNotePanelVisible(row, false);
        });
    });
}

/**
 * @param {HTMLElement} row
 * @returns {boolean}
 */
function isNoteDirty(row) {
    const textarea = row.querySelector('[data-note-input]');
    if (!textarea) return false;
    const saved = row.dataset.savedNote || '';
    return normalizeSegmentNote(textarea.value) !== normalizeSegmentNote(saved);
}

/**
 * Opens or closes the note panel on a segment row.
 * @param {HTMLElement} row
 */
function toggleNotePanel(row) {
    const panel = row.querySelector('[data-note-panel]');
    if (!panel) return;

    if (panel.classList.contains('is-hidden')) {
        collapseEmptyComposePanels(row);
        setNotePanelVisible(row, true);
        row.querySelector('[data-note-input]')?.focus();
        return;
    }

    void persistNoteNow(row).then(() => {
        setNotePanelVisible(row, false);
    });
}

/**
 * Toggles the comment panel on the currently active segment (keyboard shortcut).
 */
export function toggleSegmentCommentOnActiveRow() {
    const row = getSegmentRowForEditorAction();
    if (!row) return;
    toggleNotePanel(row);
}

/** @deprecated Alias for toggleSegmentCommentOnActiveRow */
export function toggleSegmentNoteOnActiveRow() {
    toggleSegmentCommentOnActiveRow();
}

/**
 * Writes the current comment draft to Dexie (empty draft removes the comment).
 * @param {HTMLElement} row
 */
async function persistNoteNow(row) {
    const segmentId = Number(row.dataset.segmentId);
    const textarea = row.querySelector('[data-note-input]');
    if (!textarea || !segmentId) return;

    const pending = noteSaveTimers.get(segmentId);
    if (pending) {
        clearTimeout(pending);
        noteSaveTimers.delete(segmentId);
    }

    if (!isNoteDirty(row)) {
        syncNoteRowState(row);
        return;
    }

    const note = normalizeSegmentNote(textarea.value);
    await updateSegmentNote(segmentId, note);
    row.dataset.savedNote = note;
    textarea.value = note;
    updateEditorSegmentRecord(segmentId, { note });
    syncNoteRowState(row);
    applyEditorFilters();
}

/**
 * Debounced comment write, same cadence as target autosave.
 * @param {HTMLElement} row
 */
function scheduleSilentNoteSave(row) {
    const segmentId = Number(row.dataset.segmentId);
    if (!segmentId) return;

    const noteTextarea = row.querySelector('[data-note-input]');
    if (noteTextarea) {
        updateEditorSegmentRecord(segmentId, { note: normalizeSegmentNote(noteTextarea.value) });
    }
    syncNoteRowState(row);
    applyEditorFilters();

    const existing = noteSaveTimers.get(segmentId);
    if (existing) clearTimeout(existing);

    noteSaveTimers.set(
        segmentId,
        setTimeout(() => {
            noteSaveTimers.delete(segmentId);
            void persistNoteNow(row);
        }, SILENT_SAVE_MS)
    );
}

/**
 * Flushes in-flight comment writes before a full re-render.
 */
async function flushPendingNoteSaves() {
    const rows = [...noteSaveTimers.keys()]
        .map((segmentId) => getSegmentRowById(segmentId))
        .filter(Boolean);
    noteSaveTimers.forEach((timer) => clearTimeout(timer));
    noteSaveTimers.clear();
    await Promise.all(rows.map((row) => persistNoteNow(row)));
}

/**
 * Flushes debounced target + note saves so leave-home / replace-file cannot drop drafts.
 * Safe to call when nothing is pending.
 */
export async function flushPendingEditorSaves() {
    const targetRows = [...silentSaveTimers.keys()]
        .map((segmentId) => getSegmentRowById(segmentId))
        .filter(Boolean);
    silentSaveTimers.forEach((timer) => clearTimeout(timer));
    silentSaveTimers.clear();
    await Promise.all(targetRows.map((row) => persistTargetNow(row)));
    await flushPendingNoteSaves();
}

/**
 * @param {string} text
 * @returns {string}
 */
function escapeHtml(text) {
    return String(text)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}

/**
 * @param {object} seg
 * @param {number} displayId
 * @param {boolean} [isLastInBlock=false]
 * @param {number} [repeatCount=0]
 * @param {Set<string>} [linkedSourceKeys]
 * @param {Set<string>} [syncedSources]
 * @param {object|null} [renderCtx=null]
 * @returns {HTMLElement}
 */
function buildSegmentRow(seg, displayId, isLastInBlock = false, repeatCount = 0, linkedSourceKeys = null, syncedSources = null, renderCtx = null) {
    const row = document.createElement('div');
    const validated = Boolean(seg.validated);
    const savedNote = seg.note || '';
    const hasNote = savedNote.trim().length > 0;
    const sourcePlain = seg.source || '';
    const targetPlain = seg.target || '';
    const propagatedFrom = seg.propagatedFrom || '';
    const propagationLocked = Boolean(seg.propagationLocked);
    const joinSuffix = isLastInBlock ? '' : resolveJoinSuffix(sourcePlain, seg.joinSuffix || '');
    const displayJoinSuffix = isLastInBlock ? '' : extractDisplayJoinSuffix(sourcePlain);
    const segmentKey = buildSegmentKey(seg.blockId, seg.sentenceIndex);
    const isLinkedFamily = Boolean(linkedSourceKeys?.has(segmentKey));

    row.className = 'segment-row';
    if (/\s@[\w-]+$/.test(seg.contextLabel || '')) {
        row.classList.add('is-attribute-value');
    }
    row.dataset.segmentId = String(seg.id);
    row.dataset.displayId = String(displayId);
    row.dataset.blockId = String(seg.blockId);
    row.dataset.sentenceIndex = String(seg.sentenceIndex);
    row.dataset.contextLabel = seg.contextLabel || '';
    row.dataset.sourcePlain = sourcePlain;
    row.dataset.sourceEmpty = sourcePlain.trim() ? 'false' : 'true';
    row.dataset.targetPlain = targetPlain;
    row.dataset.lastPersistedPlain = targetPlain;
    row.dataset.joinSuffix = joinSuffix;
    row.dataset.displayJoinSuffix = displayJoinSuffix;
    row.dataset.validated = validated ? 'true' : 'false';
    if (validated) {
        row.dataset.validatedTargetPlain = targetPlain;
    }
    row.dataset.propagatedFrom = propagatedFrom;
    row.dataset.propagationLocked = propagationLocked ? 'true' : 'false';
    row.dataset.repeatCount = String(repeatCount);
    row.dataset.savedNote = savedNote;
    row.dataset.hasComment = hasNote ? 'true' : 'false';
    row.dataset.aiDraft = seg.aiDraft ? 'true' : 'false';
    const normalizedLimit = normalizeLengthLimit(seg.lengthLimit);
    if (normalizedLimit) {
        row.dataset.lengthLimit = JSON.stringify(normalizedLimit);
    }
    applyAiDraftDatasets(row, Boolean(seg.aiDraft), normalizeAiMeta(seg.aiMeta));

    const fuzzyLabel = renderCtx ? renderCtx.fuzzyLabel : t('editor_import_fuzzy');
    const importFuzzyBadge = seg.importFuzzy
        ? `<div class="import-fuzzy-corner import-fuzzy-75">${fuzzyLabel}</div>`
        : '';

    const statusCorner = buildStatusCornerHtml({
        importFuzzy: Boolean(seg.importFuzzy),
        propagatedFrom,
        repeatCount,
        targetPlain,
        isLinkedFamily,
        isSynced: Boolean(syncedSources?.has(sourcePlain))
    });

    const noteIconClass = hasNote ? 'btn-icon active-comment' : 'btn-icon';

    const profile = renderCtx ? renderCtx.profile : getEditorTagProfile();
    const renderOptions = renderCtx ? renderCtx.renderOptions : getEditorRenderOptions();
    const sourceRenderOptions = renderCtx ? renderCtx.sourceRenderOptions : getSourceEditorRenderOptions();
    const targetRenderOptions = renderCtx ? renderCtx.targetRenderOptions : getTargetEditorRenderOptions();
    const formatToolbarHtml = renderCtx ? renderCtx.formatToolbarHtml : buildFormatToolbarHtml();

    const aiEdited =
        Boolean(seg.aiDraft) &&
        (Boolean(seg.aiMeta?.userEdited) ||
            (seg.aiMeta?.generatedTarget !== undefined &&
                targetPlain !== String(seg.aiMeta.generatedTarget)));
    const hasAiOriginal = seg.aiMeta?.generatedTarget !== undefined;
    const aiCornerHtml = seg.aiDraft
        ? buildAiBadgeButtonHtml({
            segmentId: seg.id,
            edited: aiEdited,
            validated,
            expanded: false,
            hasOriginal: hasAiOriginal
        })
        : '';
    // Only AI in that corner when an AI draft is present (hide import Fuzzy).
    const fuzzyForStatus = seg.aiDraft ? '' : importFuzzyBadge;

    const targetAriaLabel = t('editor_target_textbox_aria', { num: displayId });
    const segmentStatusSr = resolveSegmentStatusText(validated, targetPlain);

    row.innerHTML = `
      <div class="segment-id"><span class="segment-id-num">${displayId}</span></div>
      <div class="segment-main-wrapper">
        <div class="segment-content">
          <div class="segment-col segment-source">
            <div class="text-box source-readonly" id="seg-src-${seg.id}">${renderInlineTokens(sourcePlain, profile, sourceRenderOptions)}</div>
            <div class="segment-meta segment-meta-source">
              <div class="char-count">${countVisibleChars(sourcePlain, profile)}</div>
            </div>
          </div>
          <div class="segment-col segment-target">
            <div class="target-cell">
              <div class="text-box target-editor" contenteditable="true" role="textbox" aria-multiline="true" aria-label="${escapeHtml(targetAriaLabel)}" aria-describedby="seg-src-${seg.id} seg-status-${seg.id}" spellcheck="true" autocorrect="off" autocapitalize="off">${renderInlineTokens(targetPlain, profile, targetRenderOptions)}</div>
              ${renderJoinSuffixRail(displayJoinSuffix, renderOptions.showSpaces)}
            </div>
            <div class="segment-meta segment-meta-target">
              <div class="action-icons-group">
                ${formatToolbarHtml}
                <button type="button" class="${noteIconClass}" data-action="toggle-note" data-segment-id="${seg.id}" aria-expanded="${hasNote ? 'true' : 'false'}" data-i18n-tooltip="editor_tooltip_segment_comment">
                  ${NOTE_ICON_SVG}
                </button>
                <button type="button" class="btn-icon" data-action="copy-source" data-segment-id="${seg.id}" data-i18n-tooltip="editor_tooltip_copy_source">
                  ${COPY_ICON_SVG}
                </button>
                <button type="button" class="btn-icon btn-icon-voice" data-action="toggle-voice-input" data-segment-id="${seg.id}" aria-pressed="false" data-i18n-tooltip="editor_tooltip_voice">
                  ${VOICE_ICON_SVG}
                </button>
                <button type="button" class="btn-icon btn-icon-ai" data-action="open-ai-suggestion" data-segment-id="${seg.id}" aria-expanded="false" data-i18n-tooltip="editor_tooltip_ai_suggestion">
                  ${AI_SUGGEST_ICON_SVG}
                </button>
              </div>
              <div class="char-count">${countVisibleChars(targetPlain, profile)}</div>
            </div>
          </div>
        </div>
        ${buildNotePanelHtml(savedNote)}
      </div>
      <div class="segment-status${seg.aiDraft ? ' has-ai-draft-corner' : ''}">
        <span class="visually-hidden" id="seg-status-${seg.id}" data-segment-status-sr>${escapeHtml(segmentStatusSr)}</span>
        ${aiCornerHtml}
        ${fuzzyForStatus}
        <div class="status-actions">
          ${statusCorner}
          <button type="button" class="status-check-btn" data-action="toggle-validate" data-segment-id="${seg.id}" data-i18n-tooltip="editor_tooltip_validate" aria-pressed="${validated}">
            ${CHECK_ICON_SVG.replace('class="status-check"', `class="status-check${validated ? ' validated' : ''}"`)}
          </button>
        </div>
      </div>
    `;

    if (seg.aiDraft) {
        row.classList.add('is-ai-draft', 'has-ai-draft-corner');
        if (aiEdited) row.classList.add('is-ai-draft-edited');
    }

    if (normalizedLimit) {
        applyRowCharCount(row, targetPlain);
    }

    const wrap = document.createElement('div');
    wrap.className = 'segment-row-wrap';
    wrap.appendChild(row);
    return wrap;
}

/**
 * @param {HTMLElement|null} activeRow
 * @returns {{ blockId: string, sentenceIndex: string } | null}
 */
function snapshotSegmentRestoreSel(activeRow) {
    if (activeRow instanceof HTMLElement) {
        return {
            blockId: String(activeRow.dataset.blockId || ''),
            sentenceIndex: String(activeRow.dataset.sentenceIndex || '')
        };
    }
    const { lastFocusedSegment, documentBlocks } = getState();
    if (!lastFocusedSegment) return null;
    const blockId = getBlockIdForEntryIndex(documentBlocks, lastFocusedSegment.entryIndex);
    if (blockId < 0) return null;
    return {
        blockId: String(blockId),
        sentenceIndex: String(lastFocusedSegment.segmentIndex)
    };
}

/**
 * Renders all segments for the current project from Dexie into #editor-container.
 */
export async function renderSegments() {
    const { currentProjectId } = getState();
    const container = document.getElementById('editor-container');
    if (!container) return;

    await flushPendingNoteSaves();
    clearSilentSaveTimers();
    import('./aiSuggestionBox.js')
        .then((mod) => mod.closeSuggestionBox())
        .catch(() => {});

    clearBatchHistory();

    if (!currentProjectId) {
        for (const el of mountedNodes.values()) {
            rowResizeObserver?.unobserve(el);
            el.remove();
        }
        mountedNodes.clear();
        clearEditorStore();
        virtualList.setItems([]);
        virtualList.clearMeasuredHeights();
        container.innerHTML = '';
        topSpacerEl = null;
        bottomSpacerEl = null;
        displaySegmentCounter = 0;
        lastRenderedProjectId = null;
        resetSegmentAnnouncer();
        import('./qaPanel.js').then((module) => module.resetQaCache());
        syncRepetitionsViewFilterOption(false);
        syncAiDraftsViewFilterOption(false);
        return;
    }

    try {
        const isNewProject = currentProjectId !== lastRenderedProjectId;
        if (isNewProject) resetSegmentAnnouncer();
        const segments = await fetchProjectSegments(currentProjectId);
        displaySegmentCounter = segments.length;
        if (isNewProject) {
            import('./qaPanel.js').then((module) => module.resetQaCache());
        }

        const restoreSel = isNewProject
            ? null
            : snapshotSegmentRestoreSel(
                  document.querySelector('#editor-container .segment-row.state-active')
              );
        const shouldRestoreFocus =
            isFocusOnEditorChrome() ||
            (document.activeElement instanceof Element &&
                Boolean(
                    document.activeElement.closest(
                        '#editor-container, #ai-suggestion-box, #ai-job-lock-banner'
                    )
                ));

        if (segments.length === 0) {
            for (const el of mountedNodes.values()) {
                rowResizeObserver?.unobserve(el);
                el.remove();
            }
            mountedNodes.clear();
            clearEditorStore();
            virtualList.setItems([]);
            container.innerHTML = '';
            topSpacerEl = null;
            bottomSpacerEl = null;
            syncRepetitionsViewFilterOption(false);
            syncAiDraftsViewFilterOption(false);
            return;
        }

        // Clear previously mounted DOM nodes before hydrating the new snapshot.
        for (const el of mountedNodes.values()) {
            rowResizeObserver?.unobserve(el);
            el.remove();
        }
        mountedNodes.clear();
        container.innerHTML = '';
        topSpacerEl = null;
        bottomSpacerEl = null;

        hydrateEditorStore(segments);
        const repeatCounts = getEditorRepeatCounts();
        syncRepetitionsViewFilterOption([...repeatCounts.values()].some((count) => count >= 2));
        refreshEditorRenderContext();
        virtualList.clearMeasuredHeights();
        virtualList.setItems(getFilteredItems());

        lastRenderedProjectId = currentProjectId;
        if (isNewProject) {
            container.scrollTop = 0;
        }

        bindEditorContainerEvents();
        bindGlossaryHighlightEvents();
        bindTagEditorEvents(container);
        refreshFormatToolbarVisibility();
        applyEditorFilters();
        updateStatsDisplay();
        updateExportMenuState();
        import('./qaPanel.js').then((module) => module.syncQaRunButtonState());
        import('./feedbackPanel.js').then((module) => module.syncFeedbackRowIndicators());

        import('./interface.js').then((module) => module.updateSaveButtonsState());

        const restoreRecord = restoreSel
            ? getEditorSegmentByKey(restoreSel.blockId, restoreSel.sentenceIndex)
            : null;
        let activeRow = null;
        if (restoreRecord) {
            activeRow = ensureSegmentMountedAndVisible(restoreRecord.id, {
                align: 'nearest',
                focus: false
            });
        } else {
            activeRow = document.querySelector('#editor-container .segment-row.state-active');
        }
        if (
            shouldRestoreFocus &&
            activeRow instanceof HTMLElement &&
            !document.body.classList.contains('ai-job-locked')
        ) {
            restoreSegmentTargetFocus(activeRow);
        }
        if (activeRow) {
            void refreshActiveSegmentGlossaryHighlights();
        }

        import('./shortcutTooltips.js').then((module) => module.refreshEditorShortcutTooltips());
    } catch (error) {
        await handleAppError(error, ErrorContext.RENDER);
    }
}

/** Legacy alias — re-renders prototype segment rows from Dexie. */
export function renderTranslations() {
    return renderSegments();
}

/**
 * Refreshes TM/glossary panels for the currently active segment row.
 */
function refreshPanelsForActiveSegment() {
    const active = document.querySelector('#editor-container .segment-row.state-active');
    if (!active) {
        refreshTmPanelForSegment('');
        refreshGlossaryPanelForSegment('');
        hideGlossaryTooltip();
        refreshAiPanelForSegment('');
        import('./aiSuggestionBox.js')
            .then((mod) => mod.closeSuggestionBoxIfSegmentChanged({}))
            .catch(() => {});
        return Promise.resolve();
    }

    const blockId = Number(active.dataset.blockId);
    const sentenceIndex = Number(active.dataset.sentenceIndex);
    const sourcePlain = active.dataset.sourcePlain || '';
    const segmentId = Number(active.dataset.segmentId);
    const validated = active.dataset.validated === 'true';
    const tmPromise = refreshTmPanelForSegment(sourcePlain, { blockId, sentenceIndex });
    const glossaryPromise = refreshGlossaryPanelForSegment(sourcePlain);
    refreshAiPanelForSegment(sourcePlain, { blockId, sentenceIndex, segmentId, validated });
    import('./aiSuggestionBox.js')
        .then((mod) =>
            mod.closeSuggestionBoxIfSegmentChanged({ blockId, sentenceIndex, segmentId })
        )
        .catch(() => {});
    import('./feedbackPanel.js').then((module) => module.scheduleFeedbackRefreshIfActive());
    return Promise.allSettled([tmPromise, glossaryPromise]);
}

/**
 * Activates a segment row and stores focus context in global state.
 * @param {HTMLElement} row
 */
export function activateSegmentRow(row) {
    if (!row?.classList) return;

    const wasActive = row.classList.contains('state-active');

    document.querySelectorAll('#editor-container .segment-row.state-active').forEach((activeRow) => {
        if (activeRow !== row) {
            onSegmentRowDeactivated(activeRow);
        }
        activeRow.classList.remove('state-active');
    });
    row.classList.add('state-active');
    setActiveSegmentId(Number(row.dataset.segmentId));

    if (!wasActive) {
        collapseEmptyComposePanels(row);
    }

    const blockId = Number(row.dataset.blockId);
    const sentenceIndex = Number(row.dataset.sentenceIndex);
    const entryIndex = getEntryIndexForBlockId(getState('documentBlocks'), blockId);

    setState({
        lastFocusedSegment: entryIndex >= 0 ? { entryIndex, segmentIndex: sentenceIndex } : null
    });

    if (entryIndex >= 0) {
        import('./previewPanel.js')
            .then((module) => module.syncPreviewActiveSegment(entryIndex, sentenceIndex))
            .catch(() => {});
    }

    hideGlossaryTooltip();
    const panelsReady = refreshPanelsForActiveSegment();
    if (!wasActive) {
        void scheduleSegmentAnnouncement(segmentRowKey(row), panelsReady);
    }
    import('./qaPanel.js').then((module) => module.syncQaRowIndicators()).catch(() => {});
    // Focus moves onto the new target after this returns. Re-apply then so a
    // row you just left can drop out of the current segment filter.
    queueMicrotask(() => {
        if (isEditorViewScoped()) applyEditorFilters();
    });
    void refreshActiveSegmentGlossaryHighlights();
    refreshFormatToolbarActiveState(row);
}

/**
 * Clicking the source, id, or target padding focuses the translation field.
 * Leaves buttons, tags, comments, and a source text selection alone.
 * @param {MouseEvent} event
 */
function focusTargetFromSegmentRowClick(event) {
    if (document.body.classList.contains('ai-job-locked')) return;

    const el = eventTargetElement(event.target);
    if (!el) return;
    if (el.closest('button, textarea, input, select, a, [data-note-panel], [data-note-input]')) return;
    if (el.closest('.inline-tag, .inline-var')) return;
    if (el.closest('.text-box.target-editor')) return;

    const row = el.closest('#editor-container .segment-row');
    if (!row) return;

    const sourceBox = row.querySelector('.text-box.source-readonly');
    const sel = window.getSelection();
    if (
        sel &&
        !sel.isCollapsed &&
        sourceBox &&
        (sourceBox.contains(sel.anchorNode) || sourceBox.contains(sel.focusNode))
    ) {
        return;
    }

    const targetBox = row.querySelector('.text-box.target-editor');
    if (!targetBox || targetBox.getAttribute('contenteditable') === 'false') return;

    activateSegmentRow(row);
    targetBox.focus();
}

/**
 * Resolves the segment row for editor shortcuts and chrome actions.
 * Uses the active row, focused target, or any focused element inside a segment row.
 * @returns {HTMLElement|null}
 */
export function getSegmentRowForEditorAction() {
    const rowFromFocusWithin = document.querySelector(
        '#editor-container .segment-row:has(.text-box.target-editor:focus-within)'
    );
    if (rowFromFocusWithin) {
        activateSegmentRow(rowFromFocusWithin);
        return rowFromFocusWithin;
    }

    const targetBox = document.activeElement?.closest?.('.text-box.target-editor');
    const rowFromTarget = targetBox?.closest?.('.segment-row');
    if (rowFromTarget) {
        activateSegmentRow(rowFromTarget);
        return rowFromTarget;
    }

    const rowFromFocus = document.activeElement?.closest?.('#editor-container .segment-row');
    if (rowFromFocus) {
        activateSegmentRow(rowFromFocus);
        return rowFromFocus;
    }

    const activeRow = document.querySelector('#editor-container .segment-row.state-active');
    if (activeRow) return activeRow;

    const { lastFocusedSegment, documentBlocks } = getState();
    if (lastFocusedSegment) {
        const blockId = getBlockIdForEntryIndex(documentBlocks, lastFocusedSegment.entryIndex);
        if (blockId >= 0) {
            const seg = getEditorSegmentByKey(blockId, lastFocusedSegment.segmentIndex);
            if (seg) {
                return ensureSegmentMountedAndVisible(seg.id, { align: 'nearest', focus: false });
            }
            const row = document.querySelector(
                `#editor-container .segment-row[data-block-id="${blockId}"][data-sentence-index="${lastFocusedSegment.segmentIndex}"]`
            );
            if (row) {
                activateSegmentRow(row);
                return row;
            }
        }
    }

    return null;
}

/**
 * Toggles validation on a segment (explicit milestone save).
 * @param {HTMLElement} row
 */
async function toggleSegmentValidation(row) {
    if (isCurrentAiJobLocked()) return;
    const segmentId = Number(row.dataset.segmentId);
    const turningOn = row.dataset.validated !== 'true';
    const checkIcon = row.querySelector('.status-check');
    const validateBtn = row.querySelector('[data-action="toggle-validate"]');

    if (!turningOn) {
        row.dataset.validated = 'false';
        delete row.dataset.validatedTargetPlain;
        checkIcon?.classList.remove('validated');
        validateBtn?.setAttribute('aria-pressed', 'false');
        updateEditorSegmentRecord(segmentId, { validated: false, validatedTargetPlain: '' });
        syncSegmentStatusA11y(row);
        refreshAiDraftBadge(row);

        showAutosaveSaving();

        const pending = silentSaveTimers.get(segmentId);
        if (pending) {
            clearTimeout(pending);
            silentSaveTimers.delete(segmentId);
        }

        await persistTargetNow(row);
        await updateSegmentValidated(segmentId, false);

        updateStatsDisplay();
        applyEditorFilters();
        showAutosaveSaved();
        return;
    }

    const pending = silentSaveTimers.get(segmentId);
    if (pending) {
        clearTimeout(pending);
        silentSaveTimers.delete(segmentId);
    }

    await persistTargetNow(row);

    const propagationChoice = await confirmBeforeValidatePropagation(row);

    row.dataset.validated = 'true';
    captureValidatedTargetPlain(row);
    updateEditorSegmentRecord(segmentId, {
        validated: true,
        validatedTargetPlain: row.dataset.validatedTargetPlain || row.dataset.targetPlain || ''
    });
    checkIcon?.classList.add('validated');
    validateBtn?.setAttribute('aria-pressed', 'true');
    syncSegmentStatusA11y(row);
    refreshAiDraftBadge(row);

    showAutosaveSaving();

    await updateSegmentValidated(segmentId, true);

    const sourcePlain = row.dataset.sourcePlain || '';
    const targetPlain = row.dataset.targetPlain || '';
    const blockId = Number(row.dataset.blockId);
    const sentenceIndex = Number(row.dataset.sentenceIndex);
    writeTargetToDocumentBlocks(getState('documentBlocks'), blockId, sentenceIndex, targetPlain, {
        validated: true
    });

    const { currentProjectId } = getState();
    const langPair = await resolveTmLangPair(currentProjectId);
    const segments = await fetchProjectSegments(currentProjectId);
    const { prevSource, nextSource, contextKey } = buildSegmentNeighbors(
        segments,
        blockId,
        sentenceIndex,
        getState('documentBlocks')
    );
    await commitSegmentToMainTm({
        source: sourcePlain,
        target: targetPlain,
        prevSource,
        nextSource,
        contextKey,
        ...langPair
    });
    await runValidatePropagationFromRow(row, propagationChoice);
    document.dispatchEvent(new CustomEvent('algoloc-tm-changed'));
    refreshPanelsForActiveSegment();

    updateStatsDisplay();
    applyEditorFilters();
    showAutosaveSaved();
}

/**
 * Copies source plain text into the target field (same path as the Copy source button).
 * @param {HTMLElement} row
 */
export async function copySourceToTarget(row) {
    if (isCurrentAiJobLocked()) return;
    let sourcePlain = row.dataset.sourcePlain || '';
    const joinSuffix = row.dataset.joinSuffix || '';
    if (joinSuffix && sourcePlain.endsWith(joinSuffix)) {
        sourcePlain = sourcePlain.slice(0, -joinSuffix.length);
    }
    const targetBox = row.querySelector('.text-box.target-editor');
    if (!targetBox) return;

    pushToUndoStack();
    const profile = getEditorTagProfile();
    const renderOptions = getTargetEditorRenderOptions();
    targetBox.innerHTML = renderInlineTokens(sourcePlain, profile, renderOptions);
    row.dataset.targetPlain = sourcePlain;
    updateEditorSegmentRecord(Number(row.dataset.segmentId), { target: sourcePlain });
    refreshRowCharCount(row);
    handleSegmentEditSideEffects(row);
    syncSegmentStatusA11y(row);
    await persistTargetNow(row, { showBadge: true });
    refreshSegmentStatusCorner(row);
    targetBox.focus();
    setCanonicalCaretOffset(targetBox, 0, profile);
}

/** Cancels a pending whitespace decoration for a target box. */
function cancelWhitespaceDecorate(targetBox) {
    const existing = whitespaceDecorateTimers.get(targetBox);
    if (!existing) return;
    clearTimeout(existing);
    whitespaceDecorateTimers.delete(targetBox);
}

/** Schedules idle whitespace projection so · markers stay aligned with canonical text.
 * Algorithm: docs/SHOW_SPACES.md — always full syncShowSpacesProjection, never partial wrap.
 * Never runs during IME / dead-key composition (would freeze ´ instead of é).
 */
function scheduleWhitespaceDecorate(targetBox) {
    if (composingTargets.has(targetBox) || pendingDiacriticTargets.has(targetBox)) return;

    cancelWhitespaceDecorate(targetBox);

    const timer = setTimeout(() => {
        whitespaceDecorateTimers.delete(targetBox);
        if (!targetBox.isConnected) return;
        if (composingTargets.has(targetBox) || pendingDiacriticTargets.has(targetBox)) return;
        if (targetBox !== document.activeElement && !targetBox.contains(document.activeElement)) return;

        const profile = getEditorTagProfile();
        const renderOptions = getTargetEditorRenderOptions();
        const sel = window.getSelection();
        const caretCollapsed = !sel || sel.isCollapsed;
        if (!caretCollapsed) return;

        const caretOffset = getCanonicalSelectionOffsets(targetBox, profile).end;
        const plain = extractPlainTextFromElement(targetBox, profile);
        if (shouldDeferEditorDomProjection(null, false, plain, caretOffset)) {
            pendingDiacriticTargets.add(targetBox);
            return;
        }
        syncShowSpacesProjection(targetBox, profile, { ...renderOptions, caretOffset });
    }, WHITESPACE_DECORATE_MS);

    whitespaceDecorateTimers.set(targetBox, timer);
}

/**
 * Applies show-spaces projection + autosave bookkeeping after composition finishes
 * or after a normal (non-deferred) edit.
 * @param {HTMLElement} targetBox
 * @param {HTMLElement} row
 * @param {{ caretOffset?: number, scheduleDecorate?: boolean }} [options]
 */
function commitTargetEditorProjection(targetBox, row, options = {}) {
    const profile = getEditorTagProfile();
    const renderOptions = getTargetEditorRenderOptions();
    const sel = window.getSelection();
    const caretCollapsed = !sel || sel.isCollapsed;

    repairLeakedTextInVisWhitespace(targetBox);
    let caretOffset = options.caretOffset ?? getCanonicalSelectionOffsets(targetBox, profile).end;
    const plain = extractPlainTextFromElement(targetBox, profile);
    if (options.skipUndoRecord !== true) {
        recordSegmentEdit(targetBox, plain, Number(row.dataset.segmentId));
    }
    row.dataset.targetPlain = plain;
    updateEditorSegmentRecord(Number(row.dataset.segmentId), { target: plain });
    refreshRowCharCount(row);
    handleSegmentEditSideEffects(row);
    refreshSegmentStatusCorner(row);
    syncSegmentStatusA11y(row);

    if (caretCollapsed) releasePinnedTargetSelection(targetBox);
    if (renderOptions.showSpaces && caretCollapsed) {
        syncShowSpacesProjection(targetBox, profile, { ...renderOptions, caretOffset });
    } else {
        syncCaretTailSentinel(targetBox, plain);
    }
    scheduleSilentSave(row, { skipSideEffects: true });
    if (options.scheduleDecorate !== false) {
        scheduleWhitespaceDecorate(targetBox);
    }
}

/**
 * Restores a canonical plain string into the active target (undo/redo).
 * @param {HTMLElement} targetBox
 * @param {HTMLElement} row
 * @param {string} plain
 */
export function applySegmentPlainFromHistory(targetBox, row, plain) {
    const profile = getEditorTagProfile();
    const renderOptions = getTargetEditorRenderOptions();
    const next = String(plain ?? '');
    targetBox.innerHTML = renderInlineTokens(next, profile, renderOptions);
    row.dataset.targetPlain = next;
    updateEditorSegmentRecord(Number(row.dataset.segmentId), { target: next });
    setCanonicalCaretOffset(targetBox, next.length, profile);
    releasePinnedTargetSelection(targetBox);
    refreshRowCharCount(row);
    handleSegmentEditSideEffects(row);
    refreshSegmentStatusCorner(row);
    syncSegmentStatusA11y(row);
    scheduleSilentSave(row, { skipSideEffects: true });
}

/**
 * Undoes the last edit in the focused target editor.
 * @param {HTMLElement} targetBox
 * @param {HTMLElement} row
 * @returns {boolean}
 */
export async function undoActiveTargetEdit(targetBox, row) {
    if (isCurrentAiJobLocked()) return false;
    const segId = Number(row?.dataset?.segmentId) || getActiveSegmentId();
    if (newerUndoIsBatch(targetBox, segId)) {
        const batch = undoBatchEdit();
        if (batch) {
            await restoreBatchEdit(batch, 'before');
            return true;
        }
    }
    const previous = undoSegmentEdit(targetBox, segId);
    if (previous === null) return false;
    applySegmentPlainFromHistory(targetBox, row, previous);
    return true;
}

/**
 * Redoes the last undone edit in the focused target editor.
 * @param {HTMLElement} targetBox
 * @param {HTMLElement} row
 * @returns {boolean}
 */
export async function redoActiveTargetEdit(targetBox, row) {
    if (isCurrentAiJobLocked()) return false;
    const segId = Number(row?.dataset?.segmentId) || getActiveSegmentId();
    if (newerRedoIsBatch(targetBox, segId)) {
        const batch = redoBatchEdit();
        if (batch) {
            await restoreBatchEdit(batch, 'after');
            return true;
        }
    }
    const next = redoSegmentEdit(targetBox, segId);
    if (next === null) return false;
    applySegmentPlainFromHistory(targetBox, row, next);
    return true;
}

/**
 * @param {import('../core/segmentUndo.js').BatchStep} batch
 * @param {'before' | 'after'} side
 */
async function restoreBatchEdit(batch, side) {
    const { writeTargetToSegmentRow } = await import('./segmentInsert.js');
    const { updateSegmentTarget, updateSegmentValidated, updateSegmentPropagation } = await import('../core/projectStore.js');

    const blocks = getState('documentBlocks');

    for (const change of batch.changes) {
        const segmentId = Number(change.segmentId);
        if (!segmentId) continue;
        const snap = side === 'before' ? change.before : change.after;
        const rec = getEditorSegmentById(segmentId);
        const row = document.querySelector(
            `#editor-container .segment-row[data-segment-id="${segmentId}"]`
        );

        const hasAiSnap = snap.aiDraft !== undefined;
        const restoredAiDraft = Boolean(snap.aiDraft);
        const restoredAiMeta = restoredAiDraft ? (snap.aiMeta ?? null) : null;

        if (rec) {
            updateEditorSegmentRecord(segmentId, {
                target: snap.plain,
                lastPersistedPlain: snap.plain,
                validated: snap.validated,
                validatedTargetPlain: snap.validated ? snap.plain : '',
                propagatedFrom: snap.propagatedFrom,
                propagationLocked: snap.propagationLocked
            });
            if (hasAiSnap) {
                updateEditorSegmentAi(segmentId, restoredAiDraft, restoredAiMeta);
            }
            writeTargetToDocumentBlocks(blocks, rec.blockId, rec.sentenceIndex, snap.plain, {
                validated: snap.validated
            });
        }

        if (row) {
            row.dataset.validated = snap.validated ? 'true' : 'false';
            row.querySelector('.status-check')?.classList.toggle('validated', snap.validated);
            row.querySelector('[data-action="toggle-validate"]')?.setAttribute(
                'aria-pressed',
                snap.validated ? 'true' : 'false'
            );
            if (!snap.validated) delete row.dataset.validatedTargetPlain;
            else row.dataset.validatedTargetPlain = snap.plain;

            await writeTargetToSegmentRow(row, snap.plain, { propagatedFrom: snap.propagatedFrom });
            if (hasAiSnap) {
                applyAiDraftDatasets(row, restoredAiDraft, restoredAiMeta);
                refreshAiDraftBadge(row);
                await updateSegmentTarget(segmentId, snap.plain, {
                    validated: snap.validated,
                    aiDraft: restoredAiDraft,
                    aiMeta: restoredAiMeta,
                    silent: true
                });
            }
            row.dataset.propagationLocked = snap.propagationLocked ? 'true' : 'false';
            await updateSegmentValidated(segmentId, snap.validated);
            await updateSegmentPropagation(segmentId, {
                propagatedFrom: snap.propagatedFrom,
                propagationLocked: snap.propagationLocked,
                silent: true
            });
            const targetBox = row.querySelector('.text-box.target-editor');
            notePlainWithoutUndo(targetBox, snap.plain, segmentId);
            refreshSegmentStatusCorner(row);
            syncSegmentStatusA11y(row);
            if (row.classList.contains('state-active') && targetBox) {
                setCanonicalCaretOffset(targetBox, snap.plain.length, getEditorTagProfile());
            }
        } else {
            await updateSegmentTarget(segmentId, snap.plain, {
                validated: snap.validated,
                ...(hasAiSnap ? { aiDraft: restoredAiDraft, aiMeta: restoredAiMeta } : {}),
                silent: true
            });
            await updateSegmentPropagation(segmentId, {
                propagatedFrom: snap.propagatedFrom,
                propagationLocked: snap.propagationLocked,
                silent: true
            });
            notePlainWithoutUndo(null, snap.plain, segmentId);
        }
    }

    updateStatsDisplay();
    applyEditorFilters();
    import('./qaPanel.js').then((module) => module.scheduleQaRefreshIfActive()).catch(() => {});
    import('./previewPanel.js').then((mod) => mod.refreshPreviewBulkTargets()).catch(() => {});
}

/** Single delegated interaction layer on #editor-container. */
export function bindEditorContainerEvents() {
    if (editorEventsBound) return;
    editorEventsBound = true;

    const container = document.getElementById('editor-container');
    if (!container) return;

    container.addEventListener('scroll', () => {
        if (scrollRafId != null) return;
        const schedule = typeof requestAnimationFrame === 'function'
            ? requestAnimationFrame
            : (cb) => setTimeout(cb, 16);
        scrollRafId = schedule(() => {
            scrollRafId = null;
            renderVirtualWindow();
        });
    }, { passive: true });

    container.addEventListener('pointerdown', (event) => {
        // Clicking the scrollbar track/thumb sets clientX past clientWidth.
        if (event.target === container && event.offsetX >= container.clientWidth) {
            scrollbarDragging = true;
        }
    });
    const endScrollbarDrag = () => {
        scrollbarDragging = false;
    };
    window.addEventListener('pointerup', endScrollbarDrag);
    window.addEventListener('pointercancel', endScrollbarDrag);

    document.addEventListener('algoloc-language-changed', () => {
        refreshEditorRenderContext();
        const rows = document.querySelectorAll('#editor-container .segment-row');
        if (!rows.length) return;
        rows.forEach((row) => {
            const displayId = row.dataset.displayId || row.querySelector('.segment-id-num')?.textContent || '';
            const targetBox = row.querySelector('.text-box.target-editor');
            if (targetBox && displayId) {
                targetBox.setAttribute('aria-label', t('editor_target_textbox_aria', { num: displayId }));
            }
            syncSegmentStatusA11y(row);
            if (row.dataset.aiDraft === 'true') {
                refreshAiDraftBadge(row);
                refreshOpenAiDiffPanel(row);
            }
        });
        rerenderAllSegmentTags();
        void refreshActiveSegmentGlossaryHighlights();
    });

    document.addEventListener('keydown', (event) => {
        if (event.defaultPrevented || event.altKey) return;
        const primary = event.metaKey || event.ctrlKey;
        if (!primary) return;
        const key = event.key.toLowerCase();
        const isUndo = key === 'z' && !event.shiftKey;
        const isRedo = (key === 'z' && event.shiftKey) || key === 'y';
        if (!isUndo && !isRedo) return;
        const target = event.target;
        if (target instanceof HTMLElement) {
            const tag = target.tagName;
            if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
            if (target.isContentEditable) return;
        }
        if (!document.getElementById('editor-container') || document.getElementById('editor-container').classList.contains('is-hidden')) return;
        event.preventDefault();
        const active = document.querySelector('#editor-container .segment-row.state-active');
        const targetBox = active?.querySelector('.text-box.target-editor');
        if (isRedo) void redoActiveTargetEdit(targetBox, active);
        else void undoActiveTargetEdit(targetBox, active);
    });

    container.addEventListener('mousedown', (event) => {
        if (eventTargetElement(event.target)?.closest('[data-action="toggle-voice-input"]')) {
            event.preventDefault();
            return;
        }
        const targetBox = eventTargetElement(event.target)?.closest('.text-box.target-editor');
        if (!targetBox) return;
        const row = targetBox.closest('.segment-row');
        if (row) activateSegmentRow(row);
    });

    container.addEventListener('compositionstart', (event) => {
        const targetBox = eventTargetElement(event.target)?.closest('.text-box.target-editor');
        if (!targetBox) return;
        composingTargets.add(targetBox);
        pendingDiacriticTargets.delete(targetBox);
        cancelWhitespaceDecorate(targetBox);
    });

    container.addEventListener('compositionend', (event) => {
        const targetBox = eventTargetElement(event.target)?.closest('.text-box.target-editor');
        if (!targetBox) return;
        composingTargets.delete(targetBox);
        pendingDiacriticTargets.delete(targetBox);
        const row = targetBox.closest('.segment-row');
        if (row) {
            commitTargetEditorProjection(targetBox, row);
        } else {
            scheduleWhitespaceDecorate(targetBox);
        }
    });

    container.addEventListener('focusin', (event) => {
        const noteInput = eventTargetElement(event.target)?.closest('[data-note-input]');
        if (noteInput) {
            const row = noteInput.closest('.segment-row');
            if (row) activateSegmentRow(row);
            return;
        }

        const targetBox = eventTargetElement(event.target)?.closest('.text-box.target-editor');
        if (!targetBox) return;
        const row = targetBox.closest('.segment-row');
        if (!row) return;

        activateSegmentRow(row);
        seedFormatTagsOnFocus(row, targetBox);
        seedSegmentUndoBaseline(
            targetBox,
            row.dataset.targetPlain || extractPlainTextFromElement(targetBox, getEditorTagProfile()),
            Number(row.dataset.segmentId)
        );
    });

    container.addEventListener('beforeinput', (event) => {
        const targetBox = eventTargetElement(event.target)?.closest('.text-box.target-editor');
        if (!targetBox) return;
        if (composingTargets.has(targetBox) || isCompositionInputEvent(event)) return;

        // OS / Edit-menu undo & redo (e.g. macOS Voice Control "Undo that") → canonical history.
        if (event.inputType === 'historyUndo' || event.inputType === 'historyRedo') {
            event.preventDefault();
            pendingDiacriticTargets.delete(targetBox);
            const row = targetBox.closest('.segment-row');
            if (row) {
                if (event.inputType === 'historyRedo') void redoActiveTargetEdit(targetBox, row);
                else void undoActiveTargetEdit(targetBox, row);
            }
            return;
        }

        // Enter / Shift+Enter → canonical newline (avoid <div>/<br> DOM that breaks chips).
        if (event.inputType === 'insertParagraph' || event.inputType === 'insertLineBreak') {
            event.preventDefault();
            pendingDiacriticTargets.delete(targetBox);
            const profile = getEditorTagProfile();
            const renderOptions = getTargetEditorRenderOptions();
            const row = targetBox.closest('.segment-row');
            const { start, end } = getCanonicalSelectionOffsets(targetBox, profile);
            let plain = extractPlainTextFromElement(targetBox, profile);
            const from = Math.min(start, end);
            const to = Math.max(start, end);
            plain = `${plain.slice(0, from)}\n${plain.slice(to)}`;
            targetBox.innerHTML = renderInlineTokens(plain, profile, renderOptions);
            setCanonicalCaretOffset(targetBox, from + 1, profile);
            if (row) {
                commitTargetEditorProjection(targetBox, row, { caretOffset: from + 1, scheduleDecorate: false });
            }
            return;
        }

        // OS autocorrect must never rewrite typed whitespace (macOS double-space
        // inserts a real "." via insertReplacementText). Spellcheck corrections
        // replace words, not whitespace, and pass through untouched.
        if (event.inputType === 'insertReplacementText') {
            const inserted = event.data
                ?? event.dataTransfer?.getData?.('text/plain')
                ?? '';
            let replaced = '';
            if (typeof event.getTargetRanges === 'function') {
                for (const staticRange of event.getTargetRanges()) {
                    try {
                        const range = document.createRange();
                        range.setStart(staticRange.startContainer, staticRange.startOffset);
                        range.setEnd(staticRange.endContainer, staticRange.endOffset);
                        replaced += range.toString();
                    } catch {
                        // Detached static range — ignore.
                    }
                }
            }
            if (isWhitespaceAutocorrectEvent(event.inputType, inserted, replaced)) {
                event.preventDefault();
            }
            return;
        }

        const isBackward = event.inputType === 'deleteContentBackward';
        const isForward = event.inputType === 'deleteContentForward';
        if (!isBackward && !isForward) return;

        const profile = getEditorTagProfile();
        const renderOptions = getTargetEditorRenderOptions();
        const sel = window.getSelection();
        const collapsed = !sel || sel.isCollapsed || !targetBox.contains(sel.anchorNode);

        // Empty / no-op deletes must never take over (and must never throw).
        const plainNow = extractPlainTextFromElement(targetBox, profile);
        if (!plainNow) return;
        if (collapsed) {
            const caret = getCanonicalSelectionOffsets(targetBox, profile).end;
            if (isBackward && caret <= 0) return;
            if (isForward && caret >= plainNow.length) {
                if (targetBox.querySelector('br[data-caret-tail="1"]')) {
                    event.preventDefault();
                }
                return;
            }
            if (!caretNeedsCanonicalDelete(targetBox)) return;
        } else if (!renderOptions.showSpaces) {
            return;
        }

        event.preventDefault();
        pendingDiacriticTargets.delete(targetBox);
        const row = targetBox.closest('.segment-row');
        let plain;
        try {
            plain = deleteCanonicalAroundCaret(
                targetBox,
                isBackward ? 'backward' : 'forward',
                profile,
                renderOptions
            );
        } catch (error) {
            console.error('Canonical delete failed', error);
            return;
        }
        if (plain === null) return;
        releasePinnedTargetSelection(targetBox);

        if (row) {
            const segId = Number(row.dataset.segmentId);
            recordSegmentEdit(targetBox, plain, segId);
            row.dataset.targetPlain = plain;
            updateEditorSegmentRecord(segId, { target: plain });
            refreshRowCharCount(row);
            handleSegmentEditSideEffects(row);
            refreshSegmentStatusCorner(row);
            syncSegmentStatusA11y(row);
            scheduleSilentSave(row);
        }
        scheduleWhitespaceDecorate(targetBox);
    });

    container.addEventListener('input', (event) => {
        const noteInput = eventTargetElement(event.target)?.closest('[data-note-input]');
        if (noteInput) {
            const row = noteInput.closest('.segment-row');
            if (row) scheduleSilentNoteSave(row);
            return;
        }

        const targetBox = eventTargetElement(event.target)?.closest('.text-box.target-editor');
        if (!targetBox) return;
        const row = targetBox.closest('.segment-row');
        if (!row) return;

        const profile = getEditorTagProfile();

        // Soft bookkeeping only — never rebuild DOM while accents/IME are in flight.
        // Re-projection mid-composition freezes dead keys (´ + e → literal ´ instead of é).
        if (
            composingTargets.has(targetBox)
            || isCompositionInputEvent(event)
        ) {
            cancelWhitespaceDecorate(targetBox);
            const livePlain = extractPlainTextFromElement(targetBox, profile);
            row.dataset.targetPlain = livePlain;
            refreshRowCharCount(row);
            return;
        }

        // Repair first so the measured caret reflects true document order.
        // No "space bump" heuristics: they over-advanced the caret when typing a
        // space right before an existing space (caret jumped past the old space).
        repairLeakedTextInVisWhitespace(targetBox);
        const caretOffset = getCanonicalSelectionOffsets(targetBox, profile).end;
        const plain = extractPlainTextFromElement(targetBox, profile);

        if (shouldDeferEditorDomProjection(event, false, plain, caretOffset)) {
            pendingDiacriticTargets.add(targetBox);
            cancelWhitespaceDecorate(targetBox);
            row.dataset.targetPlain = plain;
            refreshRowCharCount(row);
            handleSegmentEditSideEffects(row);
            refreshSegmentStatusCorner(row);
            // Do not autosave / project yet — wait for the base letter or blur.
            return;
        }

        pendingDiacriticTargets.delete(targetBox);
        commitTargetEditorProjection(targetBox, row, { caretOffset });
    });

    container.addEventListener('focusout', (event) => {
        const noteInput = eventTargetElement(event.target)?.closest('[data-note-input]');
        if (noteInput) {
            const row = noteInput.closest('.segment-row');
            if (row) void persistNoteNow(row);
            return;
        }

        const targetBox = eventTargetElement(event.target)?.closest('.text-box.target-editor');
        if (!targetBox) return;

        cancelWhitespaceDecorate(targetBox);
        composingTargets.delete(targetBox);
        pendingDiacriticTargets.delete(targetBox);

        const row = targetBox.closest('.segment-row');
        const profile = getEditorTagProfile();
        const renderOptions = getTargetEditorRenderOptions();
        refreshInlineTokensInElement(targetBox, profile, renderOptions);
        if (row) {
            let canonical = extractPlainTextFromElement(targetBox, profile);
            canonical = ensureLabelColonSpacing(
                row.dataset.sourcePlain || '',
                canonical,
                profile,
                row.dataset.joinSuffix || ''
            );
            canonical = collapseSpacesAroundTabs(canonical);
            if (canonical !== row.dataset.targetPlain) {
                targetBox.innerHTML = renderInlineTokens(canonical, profile, renderOptions);
            }
            row.dataset.targetPlain = canonical;
            updateEditorSegmentRecord(Number(row.dataset.segmentId), { target: canonical });
        }
    });

    container.addEventListener('keydown', (event) => {
        if (event.key === 'Escape') {
            const diffPanel = eventTargetElement(event.target)?.closest('[data-ai-diff-panel]');
            if (diffPanel) {
                event.preventDefault();
                event.stopPropagation();
                const row = diffPanel.closest('.segment-row');
                if (row) {
                    toggleAiDiffPanel(row, false);
                    row.querySelector('[data-action="toggle-ai-diff"]')?.focus();
                }
                return;
            }
        }
        const noteInput = eventTargetElement(event.target)?.closest('[data-note-input]');
        if (noteInput && event.ctrlKey && event.key === 'Enter') {
            event.preventDefault();
            event.stopPropagation();
            const row = noteInput.closest('.segment-row');
            if (row) void persistNoteNow(row);
        }
    });

    container.addEventListener('click', async (event) => {
        const actionEl = eventTargetElement(event.target)?.closest('[data-action]');
        if (!actionEl) {
            focusTargetFromSegmentRowClick(event);
            return;
        }

        const row = actionEl.closest('.segment-row');
        if (!row) return;

        const action = actionEl.dataset.action;

        if (action === 'toggle-ai-diff') {
            event.preventDefault();
            event.stopPropagation();
            toggleAiDiffPanel(row);
            return;
        }

        if (action === 'close-ai-diff') {
            event.preventDefault();
            event.stopPropagation();
            toggleAiDiffPanel(row, false);
            row.querySelector('[data-action="toggle-ai-diff"]')?.focus();
            return;
        }

        if (action === 'toggle-validate') {
            event.preventDefault();
            void runSafe(() => toggleSegmentValidation(row), ErrorContext.RENDER);
            return;
        }

        if (action === 'copy-source') {
            event.preventDefault();
            activateSegmentRow(row);
            void runSafe(() => copySourceToTarget(row), ErrorContext.RENDER);
            return;
        }

        if (action === 'propagate-repeats') {
            event.preventDefault();
            void runSafe(() => handlePropagateButtonClick(row), ErrorContext.RENDER);
            return;
        }

        if (action === 'toggle-note') {
            event.preventDefault();
            event.stopPropagation();
            activateSegmentRow(row);
            toggleNotePanel(row);
            return;
        }

        if (action === 'toggle-voice-input') {
            event.preventDefault();
            event.stopPropagation();
            activateSegmentRow(row);
            void runSafe(async () => {
                const { toggleVoiceInputForRow } = await import('./voiceInput.js');
                await toggleVoiceInputForRow(row);
            }, ErrorContext.GLOBAL);
            return;
        }

        if (action === 'open-ai-suggestion') {
            event.preventDefault();
            event.stopPropagation();
            activateSegmentRow(row);
            void runSafe(async () => {
                const { openSuggestionBoxForRow } = await import('./aiSuggestionBox.js');
                await openSuggestionBoxForRow(row);
            }, ErrorContext.GLOBAL);
        }
    });
}

/**
 * Focuses a segment by documentBlocks indices (legacy navigation API).
 * @param {number} entryIndex
 * @param {number} segmentIndex
 */
export function navigateToTranslation(entryIndex, segmentIndex) {
    const blockId = getBlockIdForEntryIndex(getState('documentBlocks'), entryIndex);
    if (blockId < 0) return;

    const seg = getEditorSegmentByKey(blockId, segmentIndex);
    if (seg) {
        ensureSegmentMountedAndVisible(seg.id, { align: 'center', focus: true });
        return;
    }

    const row = document.querySelector(
        `.segment-row[data-block-id="${blockId}"][data-sentence-index="${segmentIndex}"]`
    );
    const targetBox = row?.querySelector('.text-box.target-editor');

    if (targetBox) {
        activateSegmentRow(row);
        targetBox.focus();
        row.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
}

/**
 * @returns {{ entryIndex: number, segmentIndex: number } | null}
 */
export function getFirstEditableSegment() {
    const { documentBlocks } = getState();
    for (let i = 0; i < documentBlocks.length; i++) {
        const entry = documentBlocks[i];
        if (!entry.isHeader && entry.sentenceSegments?.length > 0) {
            return { entryIndex: i, segmentIndex: 0 };
        }
    }
    return null;
}

/**
 * Activates the first visible editor segment when none is active.
 * Used by the AI panel so Translate/Alternatives have a focused row.
 * @returns {boolean} True when a segment is (or was already) active.
 */
export function ensureFirstSegmentActive() {
    const currentActiveId = getActiveSegmentId();
    if (currentActiveId && getEditorSegmentById(currentActiveId)) {
        return true;
    }
    if (document.querySelector('#editor-container .segment-row.state-active')) {
        return true;
    }
    const items = getFilteredItems();
    for (const item of items) {
        if (item?.type !== 'segment') continue;
        const row = ensureSegmentMountedAndVisible(item.segmentId, { align: 'nearest', focus: false });
        if (row) return true;
    }
    for (const row of getSegmentRowsInDocumentOrder()) {
        if (!isRowNavigable(row)) continue;
        activateSegmentRow(row);
        return true;
    }
    return false;
}

/**
 * @returns {{ entryIndex: number, segmentIndex: number } | null}
 */
export function getCurrentFocusedSegment() {
    const activeRec = getActiveEditorSegment();
    if (activeRec) {
        const entryIndex = getEntryIndexForBlockId(getState('documentBlocks'), activeRec.blockId);
        if (entryIndex >= 0) return { entryIndex, segmentIndex: activeRec.sentenceIndex };
    }
    const active = document.querySelector('#editor-container .segment-row.state-active');
    if (!active) return null;

    const blockId = Number(active.dataset.blockId);
    const sentenceIndex = Number(active.dataset.sentenceIndex);
    const entryIndex = getEntryIndexForBlockId(getState('documentBlocks'), blockId);

    if (entryIndex < 0) return null;
    return { entryIndex, segmentIndex: sentenceIndex };
}

/** @returns {HTMLElement[]} */
function getSegmentRowsInDocumentOrder() {
    return Array.from(document.querySelectorAll('#editor-container .segment-row'));
}

/** @returns {Array<import('./editorStore.js').EditorSegmentRecord>} */
function getNavigableStoreSegments() {
    const items = getFilteredItems();
    if (!items.length) return [];
    const out = [];
    for (let i = 0; i < items.length; i++) {
        const item = items[i];
        if (item?.type !== 'segment') continue;
        const seg = getEditorSegmentById(item.segmentId);
        if (seg) out.push(seg);
    }
    return out;
}

/** @param {HTMLElement} row */
function segmentRowKey(row) {
    return `${row.dataset.blockId}-${row.dataset.sentenceIndex}`;
}

/** @param {HTMLElement} row */
function navigateToSegmentRow(row) {
    navigateToTranslation(
        getEntryIndexForBlockId(getState('documentBlocks'), Number(row.dataset.blockId)),
        Number(row.dataset.sentenceIndex)
    );
}

/**
 * @param {HTMLElement} row
 * @param {{ skipValidated?: boolean }} options
 */
function isRowNavigable(row, { skipValidated = false } = {}) {
    const wrap = row.closest('.segment-row-wrap');
    if (wrap?.classList.contains('is-filter-hidden')) return false;
    if (row.classList.contains('is-filter-hidden')) return false;
    if (skipValidated && row.dataset.validated === 'true') return false;
    return true;
}

/**
 * @param {string | null} currentKey
 * @param {{ skipValidated?: boolean, allowWrap?: boolean }} options
 * @returns {import('./editorStore.js').EditorSegmentRecord | null}
 */
function findNextNavigableSegment(currentKey, { skipValidated = false, allowWrap = false } = {}) {
    const segments = getNavigableStoreSegments();

    let pastCurrent = !currentKey;
    for (const seg of segments) {
        const key = `${seg.blockId}-${seg.sentenceIndex}`;
        if (currentKey && !pastCurrent) {
            if (key === currentKey) pastCurrent = true;
            continue;
        }
        if (skipValidated && seg.validated) continue;
        return seg;
    }

    if (!allowWrap || !skipValidated) return null;

    for (const seg of segments) {
        const key = `${seg.blockId}-${seg.sentenceIndex}`;
        if (currentKey && key === currentKey) break;
        if (skipValidated && seg.validated) continue;
        return seg;
    }

    return null;
}

function areAllSegmentsValidated() {
    const stats = calculateTranslationStats(getState('documentBlocks'));
    return stats.totalSegments > 0 && stats.translatedSegments === stats.totalSegments;
}

/** Context-aware feedback when there is no next segment to focus. */
function showEndOfNavigationMessage() {
    if (!areAllSegmentsValidated()) {
        const unvalidatedSeg = findNextNavigableSegment(null, { skipValidated: true, allowWrap: true });
        if (unvalidatedSeg) {
            ensureSegmentMountedAndVisible(unvalidatedSeg.id, { align: 'center', focus: true });
            return;
        }
    }

    if (areAllSegmentsValidated()) {
        return;
    }

    if (isEditorViewScoped()) {
        showToast(t('editor_nav_filter_exhausted'));
        return;
    }

    showToast(t('reached_last'));
}

/** Advances focus to the next segment row (optionally skipping validated, with wrap for workflow navigation). */
export function goToNextTranslation(currentEntryIndex, currentSegmentIndex, { skipValidated = false } = {}) {
    const blockId = getBlockIdForEntryIndex(getState('documentBlocks'), currentEntryIndex);
    const currentKey = blockId >= 0 ? `${blockId}-${currentSegmentIndex}` : null;

    const nextSeg = findNextNavigableSegment(currentKey, {
        skipValidated,
        allowWrap: skipValidated
    });

    if (nextSeg) {
        ensureSegmentMountedAndVisible(nextSeg.id, { align: 'center', focus: true });
        return;
    }

    showEndOfNavigationMessage();
}

/** Moves focus to the previous visible segment row. */
export function goToPreviousTranslation(currentEntryIndex, currentSegmentIndex) {
    const blockId = getBlockIdForEntryIndex(getState('documentBlocks'), currentEntryIndex);
    const currentKey = `${blockId}-${currentSegmentIndex}`;

    let previousNavigable = null;
    for (const seg of getNavigableStoreSegments()) {
        const key = `${seg.blockId}-${seg.sentenceIndex}`;
        if (key === currentKey) {
            if (previousNavigable) {
                ensureSegmentMountedAndVisible(previousNavigable.id, { align: 'center', focus: true });
                return;
            }
            showToast(t('reached_first'));
            return;
        }
        previousNavigable = seg;
    }

    showToast(t('reached_first'));
}

/** Legacy API — validation is toggled via the status check in the new editor. */
export async function setTranslationEditableState(entryIndex, segmentIndex, isEditable) {
    const blockId = getBlockIdForEntryIndex(getState('documentBlocks'), entryIndex);
    const row = document.querySelector(
        `.segment-row[data-block-id="${blockId}"][data-sentence-index="${segmentIndex}"]`
    );

    if (!row) return;

    if (isEditable) {
        navigateToTranslation(entryIndex, segmentIndex);
        return;
    }

    handleSegmentEditSideEffects(row);

    if (row.dataset.validated !== 'true') {
        await toggleSegmentValidation(row);
    }
}

// Legacy no-ops kept for modules that still import them
export function autoResizeTextarea() {}
export function updateCharCount() {}
