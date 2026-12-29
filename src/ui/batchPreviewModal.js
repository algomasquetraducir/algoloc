// src/ui/batchPreviewModal.js
// Shared Before -> After checkbox preview modal used by Replace… and Batch AI Rewrite.

import { getState } from '../core/state.js';
import { getDb } from '../core/db.js';
import { t, tp } from '../core/i18n.js';
import { buildSplitWordDiffHtml, escapeHtml } from '../core/feedbackDiff.js';
import { renderInlineTokens, extractPlainTextFromElement, getEditorTagProfile } from '../core/inlineTokens.js';
import { updateSegmentTarget, writeTargetToDocumentBlocks } from '../core/projectStore.js';
import { syncAiMetaUserEdited, normalizeAiMeta } from '../core/ai/aiProvenance.js';
import { captureSegmentUndoSnap, rememberChangedRows } from './editorBatchUndo.js';
import { pushToUndoStack } from '../core/state.js';
import { getTargetEditorRenderOptions } from './tagEditor.js';
import { updateStatsDisplay } from './stats.js';
import { showAutosaveSaving, showAutosaveSaved } from './autosave.js';
import { applyAiDraftDatasets, maybeUnvalidateOnEdit, refreshAiDraftBadge } from './segmentInsert.js';

/** @type {Array<object>} */
let currentItems = [];
/** @type {Set<number>} */
let selectedSegmentIds = new Set();
let currentOptions = {
    markAsAiDraft: false,
    applyLabelKey: 'batch_preview_apply_btn',
    onApplied: null
};
let eventsBound = false;

/**
 * Updates AI provenance when literal/regex Replace modifies an AI-assisted row.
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

function refreshRowCharCount(row) {
    const targetBox = row.querySelector('.text-box.target-editor');
    const countEl = row.querySelector('.segment-meta-target .char-count');
    if (targetBox && countEl) {
        countEl.textContent = String(extractPlainTextFromElement(targetBox, getEditorTagProfile()).length);
    }
}

/**
 * Applies checked preview rows in ONE single undoable batch, updating DOM, Dexie,
 * documentBlocks, AI provenance, stats, filters, and Live Preview.
 * @param {Array<{ segmentId: number, blockId: number, sentenceIndex: number, before: string, after: string, aiMeta?: object|null }>} selectedItems
 * @param {{ markAsAiDraft?: boolean }} [options]
 * @returns {Promise<number>}
 */
export async function applyBatchSegmentChanges(selectedItems, { markAsAiDraft = false } = {}) {
    const list = Array.isArray(selectedItems) ? selectedItems : [];
    if (!list.length) return 0;

    const container = document.getElementById('editor-container');
    if (!container) return 0;

    const profile = getEditorTagProfile();
    const targetRenderOptions = getTargetEditorRenderOptions();
    /** @type {Array<{ row: HTMLElement, before: ReturnType<typeof captureSegmentUndoSnap> }>} */
    const undoPairs = [];
    let pushedUndo = false;
    let appliedCount = 0;

    for (const item of list) {
        const row = container.querySelector(`.segment-row[data-segment-id="${item.segmentId}"]`);
        if (!(row instanceof HTMLElement)) continue;
        const targetBox = row.querySelector('.text-box.target-editor');
        if (!targetBox) continue;

        const nextPlain = String(item.after ?? '');
        const currentPlain = extractPlainTextFromElement(targetBox, profile);
        if (nextPlain === currentPlain) continue;

        if (!pushedUndo) {
            pushToUndoStack();
            showAutosaveSaving();
            pushedUndo = true;
        }

        undoPairs.push({ row, before: captureSegmentUndoSnap(row) });

        targetBox.innerHTML = renderInlineTokens(nextPlain, profile, targetRenderOptions);
        row.dataset.targetPlain = nextPlain;
        row.dataset.lastPersistedPlain = nextPlain;

        /** @type {{ validated: boolean, aiDraft?: boolean, aiMeta?: object|null }} */
        let dbOptions;

        if (markAsAiDraft) {
            row.dataset.validated = 'false';
            delete row.dataset.validatedTargetPlain;
            row.querySelector('.status-check')?.classList.remove('validated');
            row.querySelector('[data-action="toggle-validate"]')?.setAttribute('aria-pressed', 'false');

            const nextMeta = normalizeAiMeta({
                ...(item.aiMeta || {}),
                origin: item.aiMeta?.origin || 'rewrite',
                generatedTarget: nextPlain,
                priorTarget: String(item.before ?? currentPlain),
                userEdited: false
            });
            applyAiDraftDatasets(row, true, nextMeta);
            refreshAiDraftBadge(row);
            dbOptions = { validated: false, aiDraft: true, aiMeta: nextMeta };
        } else {
            maybeUnvalidateOnEdit(row);
            const aiOptions = await buildReplaceAiOptions(row, nextPlain);
            if (aiOptions.aiMeta !== undefined || aiOptions.aiDraft === false) {
                applyAiDraftDatasets(row, Boolean(aiOptions.aiDraft ?? row.dataset.aiDraft === 'true'), aiOptions.aiMeta);
                refreshAiDraftBadge(row);
            }
            dbOptions = {
                validated: row.dataset.validated === 'true',
                ...aiOptions
            };
        }

        await updateSegmentTarget(Number(item.segmentId), nextPlain, dbOptions);
        writeTargetToDocumentBlocks(
            getState('documentBlocks'),
            Number(item.blockId),
            Number(item.sentenceIndex),
            nextPlain,
            { validated: dbOptions.validated }
        );
        refreshRowCharCount(row);
        appliedCount += 1;
    }

    if (appliedCount > 0) {
        rememberChangedRows(undoPairs);
        updateStatsDisplay();
        const { applyEditorFilters } = await import('./editorFilter.js');
        applyEditorFilters();
        showAutosaveSaved();
        import('./previewPanel.js').then((mod) => mod.refreshPreviewBulkTargets()).catch(() => {});
    }

    return appliedCount;
}

function syncSelectionControls() {
    const selectAll = document.getElementById('batchPreviewSelectAll');
    const applyBtn = document.getElementById('batchPreviewApplyBtn');
    const total = currentItems.length;
    const count = selectedSegmentIds.size;

    if (selectAll instanceof HTMLInputElement) {
        selectAll.checked = total > 0 && count === total;
        selectAll.indeterminate = count > 0 && count < total;
    }
    if (applyBtn instanceof HTMLButtonElement) {
        applyBtn.disabled = count === 0;
        applyBtn.textContent = count > 0
            ? tp('batch_preview_apply_count', count)
            : t(currentOptions.applyLabelKey || 'batch_preview_apply_btn');
    }
}

function renderRows() {
    const body = document.getElementById('batchPreviewBody');
    if (!body) return;

    body.innerHTML = currentItems.map((item) => {
        const checked = selectedSegmentIds.has(Number(item.segmentId)) ? 'checked' : '';
        const { beforeHtml, afterHtml } = buildSplitWordDiffHtml(item.before, item.after);
        const validatedBadge = item.validated
            ? ` <span class="batch-preview-validated-pill">${escapeHtml(t('batch_preview_validated_badge'))}</span>`
            : '';
        const rowAria = escapeHtml(t('batch_preview_row_checkbox_aria', { id: item.displayId || item.segmentId }));
        return `
          <tr data-segment-id="${item.segmentId}" class="${checked ? '' : 'is-unchecked'}">
            <td class="batch-preview-col-check">
              <input type="checkbox" data-batch-check="${item.segmentId}" aria-label="${rowAria}" ${checked}>
            </td>
            <td class="batch-preview-col-id">${escapeHtml(item.displayId || item.segmentId)}${validatedBadge}</td>
            <td class="batch-preview-col-diff"><div class="batch-preview-diff-text">${beforeHtml}</div></td>
            <td class="batch-preview-col-diff"><div class="batch-preview-diff-text">${afterHtml}</div></td>
          </tr>
        `;
    }).join('');

    syncSelectionControls();
}

export function closeBatchPreviewModal() {
    const modal = document.getElementById('batchPreviewModal');
    if (!modal) return;
    modal.classList.add('hidden');
}

async function handleApply() {
    const selected = currentItems.filter((item) => selectedSegmentIds.has(Number(item.segmentId)));
    const { markAsAiDraft, onApplied } = currentOptions;
    closeBatchPreviewModal();
    if (!selected.length) return;
    const appliedCount = await applyBatchSegmentChanges(selected, { markAsAiDraft });
    if (typeof onApplied === 'function') {
        onApplied(appliedCount);
    }
}

function bindEventsOnce() {
    if (eventsBound) return;
    eventsBound = true;

    const modal = document.getElementById('batchPreviewModal');
    const closeBtn = document.getElementById('batchPreviewCloseBtn');
    const cancelBtn = document.getElementById('batchPreviewCancelBtn');
    const applyBtn = document.getElementById('batchPreviewApplyBtn');
    const selectAll = document.getElementById('batchPreviewSelectAll');
    const body = document.getElementById('batchPreviewBody');

    closeBtn?.addEventListener('click', closeBatchPreviewModal);
    cancelBtn?.addEventListener('click', closeBatchPreviewModal);
    applyBtn?.addEventListener('click', () => void handleApply());

    selectAll?.addEventListener('change', () => {
        if (!(selectAll instanceof HTMLInputElement)) return;
        selectedSegmentIds = selectAll.checked
            ? new Set(currentItems.map((item) => Number(item.segmentId)))
            : new Set();
        renderRows();
    });

    body?.addEventListener('change', (event) => {
        const input = event.target;
        if (!(input instanceof HTMLInputElement) || !input.matches('[data-batch-check]')) return;
        const id = Number(input.dataset.batchCheck);
        if (input.checked) selectedSegmentIds.add(id);
        else selectedSegmentIds.delete(id);
        input.closest('tr')?.classList.toggle('is-unchecked', !input.checked);
        syncSelectionControls();
    });

    modal?.addEventListener('click', (event) => {
        if (event.target === modal) closeBatchPreviewModal();
    });

    document.addEventListener('keydown', (event) => {
        if (event.key !== 'Escape') return;
        if (!modal || modal.classList.contains('hidden')) return;
        event.preventDefault();
        closeBatchPreviewModal();
    });
}

/**
 * Opens the shared Before -> After checkbox preview modal.
 * @param {{
 *   title: string,
 *   summary: string,
 *   note?: string,
 *   items: Array<object>,
 *   applyLabelKey?: string,
 *   markAsAiDraft?: boolean,
 *   onApplied?: (count: number) => void
 * }} options
 */
export function openBatchPreviewModal({
    title,
    summary,
    note = '',
    items,
    applyLabelKey = 'batch_preview_apply_btn',
    markAsAiDraft = false,
    onApplied = null
}) {
    bindEventsOnce();
    const modal = document.getElementById('batchPreviewModal');
    if (!modal || !Array.isArray(items) || !items.length) return;

    currentItems = items;
    selectedSegmentIds = new Set(items.map((item) => Number(item.segmentId)));
    currentOptions = { markAsAiDraft, applyLabelKey, onApplied };

    const titleEl = document.getElementById('batchPreviewTitle');
    const summaryEl = document.getElementById('batchPreviewSummary');
    const noteEl = document.getElementById('batchPreviewNote');

    if (titleEl) titleEl.textContent = title;
    if (summaryEl) summaryEl.textContent = summary;
    if (noteEl) {
        noteEl.textContent = note;
        noteEl.hidden = !note;
    }

    renderRows();
    modal.classList.remove('hidden');
}
