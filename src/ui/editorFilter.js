// src/ui/editorFilter.js
// Client-side search/replace and view filtering for prototype segment rows.

import { getState } from '../core/state.js';
import { isCurrentAiJobLocked } from '../core/ai/aiJobLockStore.js';
import { getDb } from '../core/db.js';
import { t, tp } from '../core/i18n.js';
import {
    getAllEditorSegments,
    getVisibleEditorSegments,
    isSegmentRecordAiEdited,
    flushMountedTargetToStore
} from './editorStore.js';
import { setFilteredEditorItems } from './editor.js';
import {
    extractPlainTextFromElement,
    getEditorTagProfile
} from '../core/inlineTokens.js';
import { setInlineNotice } from './inlineNotice.js';
import { refreshRowCharCount } from './rowCharCount.js';
import {
    REPETITIONS_VIEW_FILTER,
    QA_ISSUES_VIEW_FILTER,
    AI_DRAFTS_VIEW_FILTER,
    AI_UNTOUCHED_VIEW_FILTER,
    AI_EDITED_VIEW_FILTER,
    segmentMatchesFilters
} from '../core/editorFilterUtils.js';
import { compileSafeRegex, planReplacePreview } from '../core/regexReplace.js';
import { buildRegexDraftPrompt, parseRegexDraftResponse, wouldWipeWholeSegments } from '../core/ai/regexDraft.js';
import { getAiCredentials, getAiProvider, isAiReady } from '../core/aiSettings.js';
import { sendChat } from '../core/ai/providers/registry.js';
import { openBatchPreviewModal } from './batchPreviewModal.js';

function isViewAiVisible() {
    try {
        if (typeof localStorage !== 'undefined') {
            return localStorage.getItem('algoloc_view_ai') !== '0';
        }
    } catch {
        /* ignore restricted storage */
    }
    return true;
}
import { getSegmentIdsWithQaIssues } from '../core/qaState.js';
import { fetchProjectFiles, fetchProjectSegments } from '../core/projectStore.js';
import { getTagProfileForFormat } from '../core/tags/tagProfiles.js';
import { switchProjectFile } from '../core/fileManager.js';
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

/**
 * Reads current filter controls from the editor toolbar.
 * @returns {{ query: string, searchSource: boolean, searchTarget: boolean, viewFilter: string, caseSensitive: boolean, useRegex: boolean }}
 */
export function readFilterControls() {
    return {
        query: document.getElementById('editor-search-input')?.value.trim() || '',
        searchSource: document.getElementById('editor-search-source')?.checked ?? true,
        searchTarget: document.getElementById('editor-search-target')?.checked ?? true,
        viewFilter: document.getElementById('editor-view-filter')?.value || 'all',
        caseSensitive: document.getElementById('editor-search-case')?.checked ?? false,
        useRegex: document.getElementById('editor-search-regex')?.checked ?? false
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
    const needNote = Boolean(filters.query) || filters.viewFilter === 'comments';
    const note = needNote
        ? (row.querySelector('[data-note-input]')?.value || row.dataset.savedNote || '')
        : '';
    return segmentMatchesFilters({
        source: row.dataset.sourcePlain || '',
        target: row.dataset.targetPlain || '',
        validated: row.dataset.validated === 'true',
        // Rows store data-has-comment; keep hasNote as a legacy alias.
        hasNote: row.dataset.hasComment === 'true' || row.dataset.hasNote === 'true',
        hasReviewComment: reviewCommentSegmentIds.has(Number(row.dataset.segmentId)),
        note,
        repeatCount: Number(row.dataset.repeatCount) || 0,
        segmentId: Number.isFinite(Number(row.dataset.segmentId)) ? Number(row.dataset.segmentId) : undefined,
        aiDraft: row.dataset.aiDraft === 'true',
        aiUserEdited: isRowAiEdited(row)
    }, filters);
}

/** Updates the visible-segment count label when the view is scoped. */
function updateVisibleCount(visibleCount, totalCount) {
    const countEl = document.getElementById('editor-sr-visible-count');
    const container = document.getElementById('editor-container');
    if (!countEl || !container) return;

    let total = totalCount;
    let visible = visibleCount;
    if (!Number.isInteger(total) || !Number.isInteger(visible)) {
        const wraps = container.querySelectorAll('.segment-row-wrap');
        total = wraps.length;
        if (!isEditorViewScoped()) {
            visible = total;
        } else {
            visible = 0;
            wraps.forEach((wrap) => {
                if (!wrap.classList.contains('is-filter-hidden')) visible++;
            });
        }
    }

    if (!isEditorViewScoped()) {
        countEl.classList.add('is-hidden');
        countEl.textContent = '';
        syncFilterEmptyHint(total, total);
        return;
    }

    countEl.textContent = formatMessage(t('editor_sr_visible_count'), {
        visible,
        total
    });
    countEl.classList.remove('is-hidden');
    syncFilterEmptyHint(visible, total);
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

/** Displays a calm inline notice at the bottom of #sr-widget (never shifts the search input row). */
function setSrNotice(message, { tone = 'error' } = {}) {
    setInlineNotice(document.getElementById('sr-widget'), message, { position: 'append', tone });
}

/** Enables or disables Replace… and updates its label + inline regex notice. */
function syncReplaceButtonState() {
    const replaceBtn = document.getElementById('editor-replace-in-view-btn');
    const { query, useRegex, caseSensitive, viewFilter } = readFilterControls();

    if (replaceBtn) {
        const isFiltered = viewFilter !== 'all' || Boolean(query);
        const labelKey = isFiltered ? 'editor_sr_replace_visible_btn' : 'editor_sr_replace_btn';
        replaceBtn.textContent = t(labelKey);
    }

    if (useRegex && query) {
        const check = compileSafeRegex(query, { caseSensitive, global: true });
        if (!check.ok) {
            if (replaceBtn) replaceBtn.disabled = true;
            const errKey = check.errorCode === 'unsafe' || check.errorCode === 'too_long'
                ? 'editor_sr_regex_unsafe'
                : 'editor_sr_regex_invalid';
            setSrNotice(t(errKey));
            return;
        }
    }

    if (replaceBtn) replaceBtn.disabled = !query;
    setSrNotice('');
}

/**
 * Shows the quiet "Draft with AI" link ONLY when Regex is checked and Local AI is ready + visible.
 */
export function syncAiRegexHelperVisibility() {
    const aiBtn = document.getElementById('editor-sr-ai-regex-btn');
    const aiRow = document.getElementById('sr-ai-regex-row');
    const useRegex = document.getElementById('editor-search-regex')?.checked ?? false;
    const allowed = Boolean(useRegex && isAiReady() && isViewAiVisible());

    if (aiBtn) {
        aiBtn.hidden = !allowed;
        aiBtn.classList.toggle('is-hidden', !allowed);
        if (!allowed) aiBtn.setAttribute('aria-expanded', 'false');
    }
    if (!allowed && aiRow) {
        aiRow.hidden = true;
        aiRow.classList.add('is-hidden');
    }
}

/** Shows or hides the clear-filter control. */
function syncClearFilterButton() {
    const clearBtn = document.getElementById('editor-search-clear');
    const searchInput = document.getElementById('editor-search-input');
    if (!clearBtn || !searchInput) return;
    clearBtn.classList.toggle('is-hidden', !searchInput.value);
}

/**
 * Fast path for single-row edits: avoids scanning all segment rows on every keystroke
 * when no filter/search can change visibility or AI draft triage counts.
 * @param {HTMLElement | null | undefined} row
 */
export function refreshEditorFiltersForEditedRow(row) {
    if (!row) {
        applyEditorFilters();
        return;
    }
    const scoped = isEditorViewScoped();
    const isAiRow = row.dataset?.aiDraft === 'true';
    if (!scoped && !isAiRow) {
        return;
    }
    if (scoped && !isAiRow && row.contains(document.activeElement)) {
        return;
    }
    applyEditorFilters();
}

/**
 * Hides non-matching segment rows and context headers with no visible segments.
 * Uses the in-memory editorStore when hydrated (virtualized mode) and falls back
 * to direct DOM rows for standalone unit-test harnesses.
 */
export function applyEditorFilters() {
    const container = document.getElementById('editor-container');
    if (!container) return;

    const filters = {
        ...readFilterControls(),
        qaIssueSegmentIds: getSegmentIdsWithQaIssues(getState('currentFileId')),
        matchReviewComments: document.body.dataset.review === 'on'
    };
    const storeSegments = getAllEditorSegments();

    if (storeSegments.length > 0) {
        flushMountedTargetToStore();
        // Keep a non-match visible ONLY while the caret is physically inside that row
        // (never keep a previously-active row stuck in view when focus is in the search box).
        const editingSegmentId = Number(document.activeElement?.closest?.('.segment-row')?.dataset?.segmentId) || null;
        let hasAiDrafts = false;
        let nextUntouched = 0;
        let nextEdited = 0;
        let visibleCount = 0;
        /** @type {Array<object>} */
        const visibleItems = [];
        let pendingHeader = null;

        for (let i = 0; i < storeSegments.length; i++) {
            const seg = storeSegments[i];
            if (seg.aiDraft) {
                hasAiDrafts = true;
                if (isSegmentRecordAiEdited(seg)) nextEdited += 1;
                else nextUntouched += 1;
            }
            const editingHere = editingSegmentId != null && seg.id === editingSegmentId;
            const visible = segmentMatchesFilters({
                source: seg.source || '',
                target: seg.target || '',
                validated: Boolean(seg.validated),
                hasNote: Boolean(seg.note && seg.note.trim()),
                hasReviewComment: reviewCommentSegmentIds.has(seg.id),
                note: seg.note || '',
                repeatCount: seg.repeatCount || 0,
                segmentId: seg.id,
                aiDraft: Boolean(seg.aiDraft),
                aiUserEdited: isSegmentRecordAiEdited(seg)
            }, filters) || editingHere;

            if (!pendingHeader || pendingHeader.blockId !== seg.blockId) {
                pendingHeader = {
                    type: 'header',
                    key: `hdr-${seg.blockId}`,
                    blockId: seg.blockId,
                    label: seg.contextLabel || `block-${seg.blockId}`,
                    emitted: false
                };
            }

            if (visible) {
                visibleCount += 1;
                if (!pendingHeader.emitted) {
                    visibleItems.push({
                        type: 'header',
                        key: pendingHeader.key,
                        blockId: pendingHeader.blockId,
                        label: pendingHeader.label
                    });
                    pendingHeader.emitted = true;
                }
                visibleItems.push({
                    type: 'segment',
                    key: `seg-${seg.id}`,
                    segmentId: seg.id,
                    displayId: seg.displayId,
                    blockId: seg.blockId,
                    sentenceIndex: seg.sentenceIndex,
                    isLastInBlock: seg.isLastInBlock
                });
            }
        }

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

        setFilteredEditorItems(visibleItems);

        updateVisibleCount(visibleCount, storeSegments.length);
        syncReplaceButtonState();
        syncAiRegexHelperVisibility();
        syncCrossFileSearchChrome();
        import('./qaPanel.js').then((mod) => mod.syncQaAiVisibility?.()).catch(() => {});
        syncClearFilterButton();
        syncSearchFieldsHint();
        return;
    }

    const activeRow = document.activeElement?.closest?.('.segment-row') || null;
    const rows = container.querySelectorAll('.segment-row');
    let hasAiDrafts = false;
    let nextUntouched = 0;
    let nextEdited = 0;
    let visibleCount = 0;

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
        const editingHere = row === activeRow;
        const visible = rowMatchesFilters(row, filters) || editingHere;
        if (visible) visibleCount += 1;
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

    updateVisibleCount(visibleCount, rows.length);
    syncReplaceButtonState();
    syncAiRegexHelperVisibility();
    syncCrossFileSearchChrome();
    import('./qaPanel.js').then((mod) => mod.syncQaAiVisibility?.()).catch(() => {});
    syncClearFilterButton();
    syncSearchFieldsHint();
}

let crossFileSearchSeq = 0;

function syncCrossFileSearchChrome() {
    const files = getState('projectFiles') || [];
    const isMulti = files.length >= 2;
    const allFilesWrap = document.getElementById('editor-replace-all-files-wrap');
    const allFilesInput = document.getElementById('editor-replace-all-files');
    const allFilesLabel = document.getElementById('editor-replace-all-files-label');
    if (allFilesWrap) {
        allFilesWrap.classList.toggle('is-hidden', !isMulti);
        allFilesWrap.hidden = !isMulti;
    }
    if (!isMulti && allFilesInput && 'checked' in allFilesInput) {
        allFilesInput.checked = false;
    }
    if (allFilesLabel && isMulti) {
        allFilesLabel.textContent = t('editor_sr_all_files', { count: files.length });
    }

    const strip = document.getElementById('editor-cross-file-strip');
    const linksHost = document.getElementById('editor-cross-file-links');
    if (!strip || !linksHost) return;

    const filters = readFilterControls();
    if (!isMulti || !filters.query) {
        strip.classList.add('is-hidden');
        strip.hidden = true;
        linksHost.replaceChildren();
        return;
    }

    const seq = ++crossFileSearchSeq;
    const projectId = getState('currentProjectId');
    const activeFileId = Number(getState('currentFileId'));
    if (!projectId) return;

    void (async () => {
        const allSegs = await fetchProjectSegments(projectId, { allFiles: true });
        if (seq !== crossFileSearchSeq) return;
        const countByFile = new Map();
        for (const seg of allSegs) {
            const fid = Number(seg.fileId);
            if (!fid || fid === activeFileId) continue;
            if (segmentMatchesFilters({
                source: seg.source || '',
                target: seg.target || '',
                validated: Boolean(seg.validated),
                note: seg.note || '',
                contextLabel: seg.contextLabel || ''
            }, {
                ...filters,
                viewFilter: 'all'
            })) {
                countByFile.set(fid, (countByFile.get(fid) || 0) + 1);
            }
        }

        const matches = files
            .filter((f) => countByFile.has(Number(f.id)))
            .map((f) => ({ id: Number(f.id), path: f.relativePath || f.fileName, count: countByFile.get(Number(f.id)) }));

        if (!matches.length) {
            strip.classList.add('is-hidden');
            strip.hidden = true;
            linksHost.replaceChildren();
            return;
        }

        strip.classList.remove('is-hidden');
        strip.hidden = false;
        const nodes = [];
        matches.forEach((m) => {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'editor-cross-file-link';
            btn.dataset.jumpFileId = String(m.id);
            btn.textContent = `${m.path} (${m.count})`;
            btn.addEventListener('click', () => {
                void switchProjectFile(m.id, { preserveSearch: true });
            });
            nodes.push(btn);
        });
        linksHost.replaceChildren(...nodes);
    })();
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

/** @type {AbortController|null} */
let aiRegexAbort = null;

/** Collects visible rows from editorStore (or DOM fallback) for Replace preview planning. */
function collectVisiblePreviewRows() {
    if (getAllEditorSegments().length > 0) {
        return getVisibleEditorSegments().map((seg) => ({
            segmentId: seg.id,
            displayId: String(seg.displayId || seg.id),
            blockId: seg.blockId,
            sentenceIndex: seg.sentenceIndex,
            target: seg.target || '',
            validated: Boolean(seg.validated),
            contextLabel: seg.contextLabel || ''
        })).filter((item) => item.segmentId > 0);
    }

    const container = document.getElementById('editor-container');
    const rows = Array.from(
        container?.querySelectorAll('.segment-row-wrap:not(.is-filter-hidden) .segment-row')
        || container?.querySelectorAll('.segment-row:not(.is-filter-hidden)')
        || []
    );
    const profile = getEditorTagProfile();
    return rows.map((row) => {
        const targetBox = row.querySelector('.text-box.target-editor');
        const target = targetBox
            ? extractPlainTextFromElement(targetBox, profile)
            : (row.dataset.targetPlain || '');
        return {
            segmentId: Number(row.dataset.segmentId),
            displayId: row.dataset.displayId || row.dataset.segmentId || '',
            blockId: Number(row.dataset.blockId),
            sentenceIndex: Number(row.dataset.sentenceIndex),
            target,
            validated: row.dataset.validated === 'true',
            contextLabel: row.dataset.contextLabel || ''
        };
    }).filter((item) => item.segmentId > 0);
}

/** Plans Replace (literal or tag-safe regex) and opens the shared Before -> After preview modal. */
async function runReplaceInView() {
    if (isCurrentAiJobLocked()) return;
    const replaceInput = document.getElementById('editor-replace-input');
    const filters = readFilterControls();
    const query = filters.query;
    if (!query) return;

    const replacement = replaceInput?.value ?? '';
    const projectFiles = getState('projectFiles') || [];
    const allFilesCheckbox = document.getElementById('editor-replace-all-files');
    const useAllFiles = Boolean(
        projectFiles.length >= 2 &&
        allFilesCheckbox instanceof HTMLInputElement &&
        allFilesCheckbox.checked
    );

    if (useAllFiles) {
        const projectId = getState('currentProjectId');
        const files = await fetchProjectFiles(projectId);
        const combinedItems = [];
        let matchedCount = 0;

        for (const file of files) {
            const segs = await fetchProjectSegments(projectId, { fileId: file.id });
            const rows = segs.map((seg, idx) => ({
                segmentId: Number(seg.id),
                displayId: String(idx + 1),
                blockId: Number(seg.blockId),
                sentenceIndex: Number(seg.sentenceIndex),
                target: seg.target || '',
                validated: Boolean(seg.validated),
                contextLabel: seg.contextLabel || ''
            }));
            const plan = planReplacePreview(rows, {
                query,
                replacement,
                caseSensitive: filters.caseSensitive,
                useRegex: filters.useRegex,
                profile: getTagProfileForFormat(file.format)
            });
            if (!plan.ok) {
                const errKey = plan.errorCode === 'unsafe' || plan.errorCode === 'too_long'
                    ? 'editor_sr_regex_unsafe'
                    : 'editor_sr_regex_invalid';
                setSrNotice(t(errKey));
                return;
            }
            matchedCount += plan.matchedCount;
            const filePath = file.relativePath || file.fileName;
            for (const item of plan.items) {
                combinedItems.push({ ...item, fileId: Number(file.id), filePath });
            }
        }

        if (!combinedItems.length) {
            setSrNotice(t(matchedCount > 0 ? 'editor_sr_ai_regex_no_changes' : 'editor_sr_replace_no_matches'), { tone: 'info' });
            return;
        }

        setSrNotice('');
        const summaryKey = filters.useRegex
            ? 'batch_preview_replace_regex_summary'
            : 'batch_preview_replace_summary';
        openBatchPreviewModal({
            title: t('batch_preview_title'),
            summary: tp(summaryKey, combinedItems.length, { find: query, replace: replacement }),
            note: t('batch_preview_replace_note'),
            items: combinedItems,
            markAsAiDraft: false
        });
        return;
    }

    const rows = collectVisiblePreviewRows();
    if (rows.length === 0) {
        setSrNotice(t('editor_sr_replace_no_matches'), { tone: 'info' });
        return;
    }

    const plan = planReplacePreview(rows, {
        query,
        replacement,
        caseSensitive: filters.caseSensitive,
        useRegex: filters.useRegex,
        profile: getEditorTagProfile()
    });

    if (!plan.ok) {
        const errKey = plan.errorCode === 'unsafe' || plan.errorCode === 'too_long'
            ? 'editor_sr_regex_unsafe'
            : 'editor_sr_regex_invalid';
        setSrNotice(t(errKey));
        return;
    }

    if (plan.items.length === 0) {
        const msgKey = plan.matchedCount > 0
            ? 'editor_sr_ai_regex_no_changes'
            : 'editor_sr_replace_no_matches';
        setSrNotice(t(msgKey), { tone: 'info' });
        return;
    }

    setSrNotice('');
    const summaryKey = filters.useRegex
        ? 'batch_preview_replace_regex_summary'
        : 'batch_preview_replace_summary';
    openBatchPreviewModal({
        title: t('batch_preview_title'),
        summary: tp(summaryKey, plan.items.length, {
            find: query,
            replace: replacement
        }),
        note: t('batch_preview_replace_note'),
        items: plan.items,
        markAsAiDraft: false
    });
}

function syncAiRegexDraftButtonState() {
    const input = document.getElementById('editor-sr-ai-regex-input');
    const draftBtn = document.getElementById('editor-sr-ai-regex-draft-btn');
    if (!(draftBtn instanceof HTMLButtonElement)) return;
    const hasText = input instanceof HTMLInputElement && input.value.trim().length > 0;
    draftBtn.disabled = !hasText || Boolean(aiRegexAbort);
}

function setAiRegexRowOpen(open) {
    const aiRow = document.getElementById('sr-ai-regex-row');
    const aiBtn = document.getElementById('editor-sr-ai-regex-btn');
    const input = document.getElementById('editor-sr-ai-regex-input');
    if (!aiRow || !aiBtn) return;
    aiRow.hidden = !open;
    aiRow.classList.toggle('is-hidden', !open);
    aiBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
    if (open && input instanceof HTMLInputElement) {
        syncAiRegexDraftButtonState();
        input.focus();
    } else {
        if (aiRegexAbort) {
            aiRegexAbort.abort();
            aiRegexAbort = null;
            syncAiRegexDraftButtonState();
        }
        syncReplaceButtonState();
    }
}

const AI_REGEX_TIMEOUT_MS = 20000;

async function handleAiRegexDraft() {
    if (isCurrentAiJobLocked()) return;
    const input = document.getElementById('editor-sr-ai-regex-input');
    const draftBtn = document.getElementById('editor-sr-ai-regex-draft-btn');
    if (!(input instanceof HTMLInputElement) || !(draftBtn instanceof HTMLButtonElement)) return;

    const description = input.value.trim();
    if (!description) {
        input.focus();
        return;
    }
    if (!isAiReady() || !isViewAiVisible()) return;

    const providerId = getAiProvider();
    const creds = getAiCredentials(providerId);
    const projectId = getState('currentProjectId');
    const project = projectId ? await getDb().projects.get(projectId) : null;
    const visibleRows = collectVisiblePreviewRows();
    const sampleTargets = visibleRows
        .map((r) => r.target)
        .filter((s) => s.trim().length > 0)
        .slice(0, 5);

    const prompt = buildRegexDraftPrompt({
        description,
        sampleTargets,
        targetLang: project?.targetLang || '',
        model: creds.model
    });

    if (aiRegexAbort) aiRegexAbort.abort();
    aiRegexAbort = new AbortController();
    const timeoutId = setTimeout(() => aiRegexAbort?.abort(), AI_REGEX_TIMEOUT_MS);
    const origLabel = draftBtn.textContent;
    draftBtn.disabled = true;
    draftBtn.innerHTML = `<span class="inline-spinner" aria-hidden="true"></span> ${t('editor_sr_ai_regex_drafting')}`;
    setSrNotice('');

    try {
        const res = await sendChat(providerId, creds, {
            messages: prompt.messages,
            model: creds.model,
            temperature: 0.1,
            signal: aiRegexAbort.signal
        });
        const parsed = parseRegexDraftResponse(res?.text || '');
        if (!parsed.ok) {
            setSrNotice(t('editor_sr_ai_regex_failed'));
            return;
        }

        // Check wipe safeguard BEFORE touching Search/Replace inputs.
        const plan = planReplacePreview(visibleRows, {
            query: parsed.find,
            replacement: parsed.replace,
            caseSensitive: parsed.caseSensitive,
            useRegex: true,
            profile: getEditorTagProfile()
        });
        if (!plan.ok) {
            setSrNotice(t('editor_sr_ai_regex_failed'));
            return;
        }
        if (wouldWipeWholeSegments(plan.items)) {
            setSrNotice(t('editor_sr_ai_regex_wipe_blocked'));
            return;
        }

        const searchInput = document.getElementById('editor-search-input');
        const replaceInput = document.getElementById('editor-replace-input');
        const caseBox = document.getElementById('editor-search-case');
        const regexBox = document.getElementById('editor-search-regex');
        if (searchInput instanceof HTMLInputElement) searchInput.value = parsed.find;
        if (replaceInput instanceof HTMLInputElement) replaceInput.value = parsed.replace;
        if (caseBox instanceof HTMLInputElement) caseBox.checked = parsed.caseSensitive;
        if (regexBox instanceof HTMLInputElement) regexBox.checked = true;

        ensureReplaceRowOpen();
        applyEditorFilters();

        if (plan.items.length > 0) {
            setAiRegexRowOpen(false);
            openBatchPreviewModal({
                title: t('batch_preview_title'),
                summary: tp('batch_preview_replace_regex_summary', plan.items.length, {
                    find: parsed.find,
                    replace: parsed.replace
                }),
                note: t('batch_preview_replace_note'),
                items: plan.items,
                markAsAiDraft: false
            });
        } else if (plan.matchedCount > 0) {
            setSrNotice(t('editor_sr_ai_regex_no_changes'), { tone: 'info' });
        } else {
            setSrNotice(t('editor_sr_ai_regex_no_matches'), { tone: 'info' });
        }
    } catch (err) {
        if (err?.name !== 'AbortError') {
            setSrNotice(t('editor_sr_ai_regex_failed'));
        }
    } finally {
        clearTimeout(timeoutId);
        aiRegexAbort = null;
        draftBtn.textContent = origLabel || t('editor_sr_ai_regex_draft_btn');
        syncAiRegexDraftButtonState();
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
    const searchRegex = document.getElementById('editor-search-regex');
    const aiRegexBtn = document.getElementById('editor-sr-ai-regex-btn');
    const aiRegexInput = document.getElementById('editor-sr-ai-regex-input');
    const aiRegexDraftBtn = document.getElementById('editor-sr-ai-regex-draft-btn');
    const aiRegexCloseBtn = document.getElementById('editor-sr-ai-regex-close-btn');
    replaceSelectWithListPicker(document.getElementById('editor-view-filter'), {
        className: 'list-picker--view-filter',
        ariaLabel: t('editor_view_label')
    });
    const viewFilter = document.getElementById('editor-view-filter');
    const replaceBtn = document.getElementById('editor-replace-in-view-btn');
    const replaceInput = document.getElementById('editor-replace-input');
    const clearBtn = document.getElementById('editor-search-clear');

    const SEARCH_DEBOUNCE_MS = 120;
    let searchDebounceTimer = null;
    const clearSearchDebounce = () => {
        if (searchDebounceTimer) {
            clearTimeout(searchDebounceTimer);
            searchDebounceTimer = null;
        }
    };

    const onFilterChange = () => {
        clearSearchDebounce();
        applyEditorFilters();
    };

    const onSearchInput = () => {
        syncClearFilterButton();
        clearSearchDebounce();
        if (!searchInput?.value) {
            applyEditorFilters();
            return;
        }
        searchDebounceTimer = setTimeout(() => {
            searchDebounceTimer = null;
            applyEditorFilters();
        }, SEARCH_DEBOUNCE_MS);
    };

    const onViewFilterChange = async () => {
        clearSearchDebounce();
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

    searchInput?.addEventListener('input', onSearchInput);
    searchSource?.addEventListener('change', onFilterChange);
    searchTarget?.addEventListener('change', onFilterChange);
    searchCase?.addEventListener('change', onFilterChange);
    searchRegex?.addEventListener('change', onFilterChange);
    viewFilter?.addEventListener('change', onViewFilterChange);

    aiRegexBtn?.addEventListener('click', () => {
        const aiRow = document.getElementById('sr-ai-regex-row');
        setAiRegexRowOpen(Boolean(aiRow?.classList.contains('is-hidden')));
    });
    aiRegexCloseBtn?.addEventListener('click', () => setAiRegexRowOpen(false));
    aiRegexDraftBtn?.addEventListener('click', () => void handleAiRegexDraft());
    aiRegexInput?.addEventListener('input', () => {
        syncAiRegexDraftButtonState();
        syncReplaceButtonState();
    });
    aiRegexInput?.addEventListener('keydown', (event) => {
        if (event.key === 'Enter') {
            event.preventDefault();
            if (event.isComposing || event.keyCode === 229) return;
            if (!aiRegexDraftBtn?.disabled) void handleAiRegexDraft();
        } else if (event.key === 'Escape') {
            event.preventDefault();
            setAiRegexRowOpen(false);
        }
    });
    document.addEventListener('algoloc:ai-connected-change', syncAiRegexHelperVisibility);
    document.addEventListener('algoloc:view-ai-change', syncAiRegexHelperVisibility);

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
        clearSearchDebounce();
        if (searchInput) {
            searchInput.value = '';
            searchInput.focus();
        }
        applyEditorFilters();
    });

    replaceBtn?.addEventListener('click', () => {
        runReplaceInView();
    });

    refreshViewFilterOptions();
    syncReplaceButtonState();
    syncAiRegexHelperVisibility();
    syncAiRegexDraftButtonState();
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
