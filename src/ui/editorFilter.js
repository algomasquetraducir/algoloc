// src/ui/editorFilter.js
// Client-side search/replace and view filtering for prototype segment rows.

import { getState, pushToUndoStack } from '../core/state.js';
import { getDb } from '../core/db.js';
import { captureSegmentUndoSnap, rememberChangedRows } from './editorBatchUndo.js';
import { t, tp } from '../core/i18n.js';
import { writeTargetToDocumentBlocks, updateSegmentTarget } from '../core/projectStore.js';
import {
    renderInlineTokens,
    extractPlainTextFromElement,
    getEditorTagProfile
} from '../core/inlineTokens.js';
import { getTargetEditorRenderOptions } from './tagEditor.js';
import { updateStatsDisplay } from './stats.js';
import { showAutosaveSaving, showAutosaveSaved } from './autosave.js';
import { applyAiDraftDatasets, maybeUnvalidateOnEdit, refreshAiDraftBadge } from './segmentInsert.js';
import { setInlineNotice } from './inlineNotice.js';
import { syncAiMetaUserEdited, normalizeAiMeta } from '../core/ai/aiProvenance.js';
import {
    REPETITIONS_VIEW_FILTER,
    QA_ISSUES_VIEW_FILTER,
    AI_DRAFTS_VIEW_FILTER,
    AI_UNTOUCHED_VIEW_FILTER,
    AI_EDITED_VIEW_FILTER,
    textContains,
    replaceAllInText,
    replaceAllOutsideTags,
    segmentMatchesFilters
} from '../core/editorFilterUtils.js';
import { getSegmentIdsWithQaIssues } from '../core/qaState.js';
import {
    getListPickerRoot,
    replaceSelectWithListPicker,
    setListPickerOptions
} from './listPicker.js';

export {
    textContains,
    replaceAllInText,
    replaceAllOutsideTags,
    segmentMatchesFilters,
    AI_DRAFTS_VIEW_FILTER,
    AI_UNTOUCHED_VIEW_FILTER,
    AI_EDITED_VIEW_FILTER
} from '../core/editorFilterUtils.js';

function labeledViewOption(value, labelKey) {
    return { value, labelKey, label: t(labelKey) };
}

let viewFilterHasRepetitions = false;
let viewFilterHasQaIssues = false;
let qaIssueCount = 0;
let viewFilterHasAiDrafts = false;
let aiUntouchedCount = 0;
let aiEditedCount = 0;
/** @type {Set<number>} */
let reviewCommentSegmentIds = new Set();

/**
 * True when an AI-assisted row's target has diverged from `aiMeta.generatedTarget`.
 * @param {HTMLElement} row
 * @returns {boolean}
 */
export function isRowAiEdited(row) {
    if (row?.dataset?.aiDraft !== 'true') return false;
    if (row.dataset.aiUserEdited === 'true') return true;
    if (row.dataset.aiGeneratedTarget !== undefined) {
        return (row.dataset.targetPlain || '') !== (row.dataset.aiGeneratedTarget || '');
    }
    return false;
}

/**
 * Segments that have a review comment. "With comments" uses this in review mode.
 * @param {Iterable<number>} ids
 */
export function setReviewCommentSegmentIds(ids) {
    reviewCommentSegmentIds = new Set(ids);
    applyEditorFilters();
}

/** @returns {HTMLElement|null} */
function getViewFilterPicker() {
    return getListPickerRoot(document.getElementById('editor-view-filter'));
}

function buildViewFilterOptions() {
    const options = [
        labeledViewOption('all', 'editor_view_all'),
        labeledViewOption('empty', 'editor_view_empty'),
        labeledViewOption('draft', 'editor_view_draft'),
        labeledViewOption('validated', 'editor_view_validated'),
        labeledViewOption(
            'comments',
            document.body.dataset.review === 'on' ? 'editor_view_comments' : 'editor_view_notes'
        )
    ];
    if (viewFilterHasAiDrafts) {
        options.push(labeledViewOption(AI_DRAFTS_VIEW_FILTER, 'editor_view_ai_drafts'));
        if (aiUntouchedCount > 0) {
            options.push({
                value: AI_UNTOUCHED_VIEW_FILTER,
                labelKey: 'editor_view_ai_untouched_count',
                label: tp('editor_view_ai_untouched_count', aiUntouchedCount)
            });
        }
        if (aiEditedCount > 0) {
            options.push({
                value: AI_EDITED_VIEW_FILTER,
                labelKey: 'editor_view_ai_edited_count',
                label: tp('editor_view_ai_edited_count', aiEditedCount)
            });
        }
    }
    if (viewFilterHasRepetitions) {
        options.push(labeledViewOption(REPETITIONS_VIEW_FILTER, 'editor_view_repetitions'));
    }
    if (viewFilterHasQaIssues) {
        const label = tp('editor_view_qa_issues_count', qaIssueCount);
        options.push({ value: QA_ISSUES_VIEW_FILTER, labelKey: 'editor_view_qa_issues', label });
    }
    return options;
}

export function refreshViewFilterOptions() {
    const picker = getViewFilterPicker();
    if (!picker) return;
    setListPickerOptions(picker, buildViewFilterOptions());
}

/** @param {string} template @param {Record<string, string | number>} vars */
function formatMessage(template, vars) {
    return Object.entries(vars).reduce(
        (text, [key, value]) => text.replace(`{${key}}`, String(value)),
        template
    );
}

/** Updates the target character count label on a segment row. */
function refreshRowCharCount(row) {
    const targetBox = row.querySelector('.text-box.target-editor');
    const countEl = row.querySelector('.segment-meta-target .char-count');
    if (targetBox && countEl) {
        countEl.textContent = String(extractPlainTextFromElement(targetBox, getEditorTagProfile()).length);
    }
}

/**
 * Reads current filter controls from the editor toolbar.
 * @returns {{ query: string, searchSource: boolean, searchTarget: boolean, viewFilter: string, caseSensitive: boolean }}
 */
export function readFilterControls() {
    return {
        query: document.getElementById('editor-search-input')?.value.trim() || '',
        searchSource: document.getElementById('editor-search-source')?.checked ?? true,
        searchTarget: document.getElementById('editor-search-target')?.checked ?? true,
        viewFilter: document.getElementById('editor-view-filter')?.value || 'all',
        caseSensitive: document.getElementById('editor-search-case')?.checked ?? false
    };
}

/** True when the view filter or search box limits which segment rows are visible. */
export function isEditorViewScoped() {
    const { viewFilter, query } = readFilterControls();
    return viewFilter !== 'all' || Boolean(query);
}

/**
 * @param {HTMLElement} row
 * @param {{ query: string, searchSource: boolean, searchTarget: boolean, viewFilter: string, caseSensitive: boolean }} filters
 * @returns {boolean}
 */
function rowMatchesFilters(row, filters) {
    return segmentMatchesFilters({
        source: row.dataset.sourcePlain || '',
        target: row.dataset.targetPlain || '',
        validated: row.dataset.validated === 'true',
        // Rows store data-has-comment; keep hasNote as a legacy alias.
        hasNote: row.dataset.hasComment === 'true' || row.dataset.hasNote === 'true',
        hasReviewComment: reviewCommentSegmentIds.has(Number(row.dataset.segmentId)),
        note: row.querySelector('[data-note-input]')?.value || row.dataset.savedNote || '',
        repeatCount: Number(row.dataset.repeatCount) || 0,
        segmentId: Number.isFinite(Number(row.dataset.segmentId)) ? Number(row.dataset.segmentId) : undefined,
        aiDraft: row.dataset.aiDraft === 'true',
        aiUserEdited: isRowAiEdited(row)
    }, filters);
}

/** Updates the visible-segment count label when the view is scoped. */
function updateVisibleCount() {
    const countEl = document.getElementById('editor-sr-visible-count');
    const container = document.getElementById('editor-container');
    if (!countEl || !container) return;

    const wraps = container.querySelectorAll('.segment-row-wrap');
    if (!isEditorViewScoped()) {
        countEl.classList.add('is-hidden');
        countEl.textContent = '';
        syncFilterEmptyHint(wraps.length, wraps.length);
        return;
    }

    let visible = 0;
    wraps.forEach((wrap) => {
        if (!wrap.classList.contains('is-filter-hidden')) visible++;
    });

    countEl.textContent = formatMessage(t('editor_sr_visible_count'), {
        visible,
        total: wraps.length
    });
    countEl.classList.remove('is-hidden');
    syncFilterEmptyHint(visible, wraps.length);
}

/** Hint when both Source and Target search boxes are off. */
function syncSearchFieldsHint() {
    const hint = document.getElementById('editor-sr-fields-hint');
    if (!hint) return;
    const { searchSource, searchTarget } = readFilterControls();
    hint.classList.toggle('is-hidden', searchSource || searchTarget);
}

/**
 * Empty-list copy when a scoped view matches nothing.
 * @param {number} visibleCount
 * @param {number} total
 */
function syncFilterEmptyHint(visibleCount, total) {
    const container = document.getElementById('editor-container');
    if (!container) return;

    const show = isEditorViewScoped() && visibleCount === 0 && total > 0;
    let hint = document.getElementById('editor-filter-empty');
    if (!show) {
        if (hint) {
            hint.classList.add('is-hidden');
            hint.hidden = true;
        }
        return;
    }

    if (!hint) {
        hint = document.createElement('p');
        hint.id = 'editor-filter-empty';
        hint.className = 'editor-filter-empty';
        hint.setAttribute('role', 'status');
        hint.dataset.i18n = 'editor_sr_no_matches';
        container.appendChild(hint);
    } else if (hint.parentElement !== container) {
        container.appendChild(hint);
    }

    hint.textContent = t('editor_sr_no_matches');
    hint.classList.remove('is-hidden');
    hint.hidden = false;
}

/** Enables or disables Replace in view based on whether a filter query is set. */
function syncReplaceButtonState() {
    const replaceBtn = document.getElementById('editor-replace-in-view-btn');
    const { query } = readFilterControls();
    if (replaceBtn) replaceBtn.disabled = !query;
}

/** Shows or hides the clear-filter control. */
function syncClearFilterButton() {
    const clearBtn = document.getElementById('editor-search-clear');
    const searchInput = document.getElementById('editor-search-input');
    if (!clearBtn || !searchInput) return;
    clearBtn.classList.toggle('is-hidden', !searchInput.value);
}

/**
 * Hides non-matching segment rows and context headers with no visible segments.
 */
export function applyEditorFilters() {
    const container = document.getElementById('editor-container');
    if (!container) return;

    const filters = {
        ...readFilterControls(),
        qaIssueSegmentIds: getSegmentIdsWithQaIssues(),
        matchReviewComments: document.body.dataset.review === 'on'
    };
    const rows = container.querySelectorAll('.segment-row');
    let hasAiDrafts = false;
    let nextUntouched = 0;
    let nextEdited = 0;

    rows.forEach((row) => {
        if (row.dataset.aiDraft === 'true') {
            hasAiDrafts = true;
            if (isRowAiEdited(row)) nextEdited += 1;
            else nextUntouched += 1;
        }
        const wrap = row.closest('.segment-row-wrap');
        // A non-match stays only while the caret is in that row (Empty/Draft
        // would otherwise hide the segment mid-edit). Search and view filters
        // hide every other non-match, including the active row.
        const editingHere = row.contains(document.activeElement);
        const visible = rowMatchesFilters(row, filters) || editingHere;
        if (wrap) {
            wrap.classList.toggle('is-filter-hidden', !visible);
        } else {
            row.classList.toggle('is-filter-hidden', !visible);
        }
    });

    container.querySelectorAll('.context-header').forEach((header) => {
        let sibling = header.nextElementSibling;
        let hasVisible = false;

        while (sibling && !sibling.classList.contains('context-header')) {
            if (sibling.classList.contains('segment-row-wrap') && !sibling.classList.contains('is-filter-hidden')) {
                hasVisible = true;
                break;
            }
            if (sibling.classList.contains('segment-row') && !sibling.classList.contains('is-filter-hidden')) {
                hasVisible = true;
                break;
            }
            sibling = sibling.nextElementSibling;
        }

        header.classList.toggle('is-filter-hidden', !hasVisible);
    });

    if (
        hasAiDrafts !== viewFilterHasAiDrafts ||
        nextUntouched !== aiUntouchedCount ||
        nextEdited !== aiEditedCount
    ) {
        if (syncAiViewFilterOptions({ hasAiDrafts, untouchedCount: nextUntouched, editedCount: nextEdited })) {
            applyEditorFilters();
            return;
        }
    }

    updateVisibleCount();
    syncReplaceButtonState();
    syncClearFilterButton();
    syncSearchFieldsHint();
}

/**
 * Shows or hides the Repetitions view-filter option based on project content.
 * @param {boolean} hasRepetitions
 */
export function syncRepetitionsViewFilterOption(hasRepetitions) {
    viewFilterHasRepetitions = hasRepetitions;
    const picker = getViewFilterPicker();
    if (!picker) return;

    const wasRepetitions = picker.value === REPETITIONS_VIEW_FILTER;
    refreshViewFilterOptions();
    if (!hasRepetitions && wasRepetitions) {
        picker.value = 'all';
    }
}

/**
 * Shows or hides AI triage view-filter options and updates their plural counts.
 * @param {{ hasAiDrafts: boolean, untouchedCount?: number, editedCount?: number }} counts
 * @returns {boolean} True when the picker was reset to All and filters should re-apply.
 */
export function syncAiViewFilterOptions({ hasAiDrafts, untouchedCount = 0, editedCount = 0 }) {
    viewFilterHasAiDrafts = Boolean(hasAiDrafts);
    aiUntouchedCount = viewFilterHasAiDrafts ? Math.max(0, Number(untouchedCount) || 0) : 0;
    aiEditedCount = viewFilterHasAiDrafts ? Math.max(0, Number(editedCount) || 0) : 0;
    const picker = getViewFilterPicker();
    if (!picker) return false;

    const current = picker.value;
    const invalidAll = !viewFilterHasAiDrafts && (
        current === AI_DRAFTS_VIEW_FILTER ||
        current === AI_UNTOUCHED_VIEW_FILTER ||
        current === AI_EDITED_VIEW_FILTER
    );
    const invalidUntouched = current === AI_UNTOUCHED_VIEW_FILTER && aiUntouchedCount === 0;
    const invalidEdited = current === AI_EDITED_VIEW_FILTER && aiEditedCount === 0;

    refreshViewFilterOptions();
    if (invalidAll || invalidUntouched || invalidEdited) {
        picker.value = 'all';
        return true;
    }
    return false;
}

/**
 * Shows or hides the AI drafts view-filter option when any draft exists.
 * @param {boolean} hasAiDrafts
 * @returns {boolean} True when the picker was reset to All and filters should re-apply.
 */
export function syncAiDraftsViewFilterOption(hasAiDrafts) {
    return syncAiViewFilterOptions({
        hasAiDrafts,
        untouchedCount: hasAiDrafts ? aiUntouchedCount : 0,
        editedCount: hasAiDrafts ? aiEditedCount : 0
    });
}

/**
 * Shows or hides the QA issues view-filter option after a QA run.
 * @param {boolean} hasIssues
 * @param {number} [count]
 */
export function syncQaIssuesViewFilterOption(hasIssues, count = 0) {
    viewFilterHasQaIssues = hasIssues;
    qaIssueCount = hasIssues ? Number(count) || 0 : 0;
    const picker = getViewFilterPicker();
    if (!picker) return;

    const wasQaIssues = picker.value === QA_ISSUES_VIEW_FILTER;
    refreshViewFilterOptions();
    if (!hasIssues && wasQaIssues) {
        picker.value = 'all';
        applyEditorFilters();
    }
}

/**
 * Updates a segment row's plain-text data attributes after an edit.
 * @param {HTMLElement} row
 */
export function syncRowFilterData(row) {
    const targetBox = row.querySelector('.text-box.target-editor');
    if (!targetBox) return;

    const plain = extractPlainTextFromElement(targetBox, getEditorTagProfile());
    row.dataset.targetPlain = plain;
}

/**
 * Computes AI provenance updates when Find & Replace modifies an AI-assisted row.
 * @param {HTMLElement} row
 * @param {string} nextPlain
 * @returns {Promise<{ aiDraft?: boolean, aiMeta?: object|null }>}
 */
async function buildReplaceAiOptions(row, nextPlain) {
    if (row.dataset.aiDraft !== 'true') return {};
    if (!String(nextPlain ?? '').trim()) {
        return { aiDraft: false, aiMeta: null };
    }
    const segmentId = Number(row.dataset.segmentId);
    if (!segmentId) return {};
    try {
        const segment = await getDb().segments.get(segmentId);
        if (!segment?.aiDraft) return {};
        const synced = syncAiMetaUserEdited(segment.aiMeta, nextPlain);
        if (!synced) return { aiDraft: true };
        return { aiDraft: true, aiMeta: synced };
    } catch {
        const generated = row.dataset.aiGeneratedTarget;
        if (generated === undefined) return { aiDraft: true };
        const userEdited = nextPlain !== generated;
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

/** Replaces all matches outside inline tags in visible segment target fields. */
async function runReplaceInView() {
    const replaceInput = document.getElementById('editor-replace-input');
    const filters = readFilterControls();
    const query = filters.query;

    if (!query) return;

    const replacement = replaceInput?.value ?? '';
    const container = document.getElementById('editor-container');
    const rows = Array.from(
        container?.querySelectorAll('.segment-row-wrap:not(.is-filter-hidden) .segment-row')
        || container?.querySelectorAll('.segment-row:not(.is-filter-hidden)')
        || []
    );

    if (rows.length === 0) return;

    const profile = getEditorTagProfile();
    const targetRenderOptions = getTargetEditorRenderOptions();
    let pushedUndo = false;
    let replacedCount = 0;
    /** @type {{ row: HTMLElement, before: ReturnType<typeof captureSegmentUndoSnap> }[]} */
    const undoPairs = [];

    for (const row of rows) {
        const segmentId = Number(row.dataset.segmentId);
        const blockId = Number(row.dataset.blockId);
        const sentenceIndex = Number(row.dataset.sentenceIndex);
        const targetBox = row.querySelector('.text-box.target-editor');
        if (!targetBox) continue;

        const plain = extractPlainTextFromElement(targetBox, profile);
        if (!textContains(plain, query, filters.caseSensitive)) continue;

        const newText = replaceAllOutsideTags(plain, query, replacement, filters.caseSensitive, profile);
        if (newText === plain) continue;

        if (!pushedUndo) {
            pushToUndoStack();
            showAutosaveSaving();
            pushedUndo = true;
        }

        undoPairs.push({ row, before: captureSegmentUndoSnap(row) });

        targetBox.innerHTML = renderInlineTokens(newText, profile, targetRenderOptions);
        row.dataset.targetPlain = newText;

        maybeUnvalidateOnEdit(row);
        const aiOptions = await buildReplaceAiOptions(row, newText);
        if (aiOptions.aiMeta !== undefined || aiOptions.aiDraft === false) {
            applyAiDraftDatasets(row, Boolean(aiOptions.aiDraft ?? row.dataset.aiDraft === 'true'), aiOptions.aiMeta);
            refreshAiDraftBadge(row);
        }

        const validated = row.dataset.validated === 'true';
        await updateSegmentTarget(segmentId, newText, { validated, ...aiOptions });
        writeTargetToDocumentBlocks(getState('documentBlocks'), blockId, sentenceIndex, newText, { validated });
        refreshRowCharCount(row);
        replacedCount++;
    }

    if (replacedCount > 0) {
        rememberChangedRows(undoPairs);
        updateStatsDisplay();
        applyEditorFilters();
        showAutosaveSaved();
        import('./previewPanel.js').then((mod) => mod.refreshPreviewBulkTargets()).catch(() => {});
    }

    const replaceHost = document.getElementById('sr-widget');
    if (replacedCount === 0) {
        setInlineNotice(replaceHost, t('editor_sr_replace_no_matches'));
    } else {
        setInlineNotice(replaceHost, '');
    }
}

/** Opens the replace row if it is collapsed. */
function ensureReplaceRowOpen() {
    const replaceRow = document.getElementById('replace-row');
    const btnToggle = document.getElementById('btn-toggle-replace');
    if (!replaceRow?.classList.contains('is-open')) {
        replaceRow?.classList.add('is-open');
        btnToggle?.classList.add('open');
    }
}

/** Wires search/replace widget and view filter to segment row visibility. */
export function initEditorFilterUI() {
    const searchInput = document.getElementById('editor-search-input');
    const searchSource = document.getElementById('editor-search-source');
    const searchTarget = document.getElementById('editor-search-target');
    const searchCase = document.getElementById('editor-search-case');
    replaceSelectWithListPicker(document.getElementById('editor-view-filter'), {
        className: 'list-picker--view-filter'
    });
    const viewFilter = document.getElementById('editor-view-filter');
    const replaceBtn = document.getElementById('editor-replace-in-view-btn');
    const replaceInput = document.getElementById('editor-replace-input');
    const clearBtn = document.getElementById('editor-search-clear');

    const onFilterChange = () => {
        applyEditorFilters();
    };

    const onViewFilterChange = async () => {
        if (viewFilter?.value === QA_ISSUES_VIEW_FILTER) {
            const countEl = document.getElementById('editor-sr-visible-count');
            if (countEl) {
                countEl.textContent = t('editor_qa_checking');
                countEl.classList.remove('is-hidden');
            }
            const { ensureQaForViewFilter } = await import('./qaPanel.js');
            await ensureQaForViewFilter();
        }
        applyEditorFilters();
    };

    searchInput?.addEventListener('input', onFilterChange);
    searchSource?.addEventListener('change', onFilterChange);
    searchTarget?.addEventListener('change', onFilterChange);
    searchCase?.addEventListener('change', onFilterChange);
    viewFilter?.addEventListener('change', onViewFilterChange);

    searchInput?.addEventListener('keydown', (event) => {
        if (event.key !== 'Tab' || event.shiftKey) return;
        event.preventDefault();
        ensureReplaceRowOpen();
        replaceInput?.focus();
    });

    replaceInput?.addEventListener('keydown', (event) => {
        if (event.key === 'Enter') {
            event.preventDefault();
            if (!replaceBtn?.disabled) void runReplaceInView();
            return;
        }
        if (event.key !== 'Tab') return;
        if (event.shiftKey) {
            event.preventDefault();
            searchInput?.focus();
            return;
        }
        event.preventDefault();
        replaceBtn?.focus();
    });

    clearBtn?.addEventListener('click', () => {
        if (searchInput) {
            searchInput.value = '';
            searchInput.focus();
        }
        applyEditorFilters();
    });

    replaceBtn?.addEventListener('click', () => {
        void runReplaceInView();
    });

    refreshViewFilterOptions();
    syncReplaceButtonState();
    syncClearFilterButton();
    syncSearchFieldsHint();
}

/** Focuses the editor keyword filter input (⌘F on Mac, Ctrl+F on Windows/Linux). */
export function focusEditorFilterInput() {
    const searchInput = document.getElementById('editor-search-input');
    const headerArea = document.getElementById('editor-header-area');
    if (!searchInput || headerArea?.classList.contains('is-hidden')) return false;

    searchInput.focus();
    searchInput.select();
    return true;
}
