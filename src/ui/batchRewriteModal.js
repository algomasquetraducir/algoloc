// src/ui/batchRewriteModal.js
// Calm 2-stage modal for Batch AI Rewrite (Setup -> Progress -> shared Preview modal).

import { t, tp } from '../core/i18n.js';
import { getAiProvider, isAiReady } from '../core/aiSettings.js';
import { resolveProviderClass } from '../core/ai/providers/registry.js';
import { estimateSoftTimeBand } from '../core/ai/aiJobPlan.js';
import { isCurrentAiJobLocked } from '../core/ai/aiJobLockStore.js';
import {
    BATCH_REWRITE_IDEAS,
    selectBatchRewriteTargets,
    runBatchRewriteQueue
} from '../core/ai/batchRewrite.js';
import { extractPlainTextFromElement, getEditorTagProfile } from '../core/inlineTokens.js';
import { runSegmentRewrite } from './aiSegmentActions.js';
import { isEditorViewScoped } from './editorFilter.js';
import { openBatchPreviewModal } from './batchPreviewModal.js';
import { el } from './aiDomHelpers.js';
import {
    getAllEditorSegments,
    getVisibleSegmentIds,
    flushMountedTargetToStore
} from './editorStore.js';

let running = false;
/** @type {AbortController|null} */
let activeAbort = null;
let eventsBound = false;

/** @type {'visible'|'all'} */
let scopeMode = 'all';
let includeValidated = false;
let instructionText = '';
let inlineError = '';

/** @type {Array<{ id: number, displayId: string, blockId: number, sentenceIndex: number, source: string, target: string, validated: boolean, contextLabel: string }>} */
let snapshotSegments = [];
/** @type {Set<number>} */
let snapshotVisibleIds = new Set();
let editorScoped = false;

export function isBatchRewriteRunning() {
    return running;
}

function readDomSegments() {
    const storeSegments = getAllEditorSegments();
    if (storeSegments.length > 0) {
        flushMountedTargetToStore();
        const visibleIds = new Set(getVisibleSegmentIds());
        const segments = storeSegments.map((seg) => ({
            id: seg.id,
            displayId: String(seg.displayId || seg.id),
            blockId: seg.blockId,
            sentenceIndex: seg.sentenceIndex,
            source: seg.source || '',
            target: seg.target || '',
            validated: Boolean(seg.validated),
            contextLabel: seg.contextLabel || ''
        }));
        return { segments, visibleIds };
    }

    const profile = getEditorTagProfile();
    const rows = [...document.querySelectorAll('#editor-container .segment-row')];
    const segments = [];
    const visibleIds = new Set();

    for (const row of rows) {
        if (!(row instanceof HTMLElement)) continue;
        const id = Number(row.dataset.segmentId);
        if (!id) continue;
        const targetBox = row.querySelector('.text-box.target-editor');
        const target = targetBox
            ? extractPlainTextFromElement(targetBox, profile)
            : (row.dataset.targetPlain || '');
        const seg = {
            id,
            displayId: row.dataset.displayId || String(id),
            blockId: Number(row.dataset.blockId),
            sentenceIndex: Number(row.dataset.sentenceIndex),
            source: row.dataset.sourcePlain || '',
            target,
            validated: row.dataset.validated === 'true',
            contextLabel: row.dataset.contextLabel || ''
        };
        segments.push(seg);
        const wrap = row.closest('.segment-row-wrap') || row;
        if (!wrap.classList.contains('is-filter-hidden')) {
            visibleIds.add(id);
        }
    }

    return { segments, visibleIds };
}

function formatEtaText(count) {
    const providerClass = resolveProviderClass(getAiProvider());
    const band = estimateSoftTimeBand(count, providerClass);
    return t('ai_batch_rewrite_eta_note', {
        min: band.minMinutes,
        max: band.maxMinutes
    });
}

function currentSelection() {
    return selectBatchRewriteTargets(snapshotSegments, {
        visibleSegmentIds: editorScoped ? snapshotVisibleIds : null,
        scopeMode: editorScoped ? scopeMode : 'all',
        includeValidated
    });
}

function renderSetupStage() {
    const body = document.getElementById('batchRewriteBody');
    const actions = document.getElementById('batchRewriteActions');
    if (!body || !actions) return;

    body.replaceChildren();
    actions.replaceChildren();

    const sel = currentSelection();

    const field = el('div', 'modal-field');
    const label = document.createElement('label');
    label.setAttribute('for', 'batchRewriteInstruction');
    label.textContent = t('ai_batch_rewrite_prompt_label');

    const textarea = document.createElement('textarea');
    textarea.id = 'batchRewriteInstruction';
    textarea.className = 'batch-rewrite-textarea';
    textarea.rows = 3;
    textarea.value = instructionText;
    textarea.placeholder = t('ai_batch_rewrite_prompt_placeholder');
    textarea.setAttribute('data-initial-focus', '');
    textarea.addEventListener('input', () => {
        instructionText = textarea.value;
        inlineError = '';
        updateStartButtonState();
    });

    field.append(label, textarea);
    body.appendChild(field);

    // Quick starter ideas (compact pills).
    const ideasWrap = el('div', 'batch-rewrite-ideas');
    const ideasLabel = el('span', 'batch-rewrite-ideas-label', t('ai_batch_rewrite_ideas_label'));
    ideasWrap.appendChild(ideasLabel);
    for (const idea of BATCH_REWRITE_IDEAS) {
        const chip = document.createElement('button');
        chip.type = 'button';
        chip.className = 'batch-rewrite-chip';
        chip.textContent = t(idea.labelKey);
        chip.addEventListener('click', () => {
            instructionText = t(idea.promptKey);
            textarea.value = instructionText;
            inlineError = '';
            textarea.focus();
            updateStartButtonState();
        });
        ideasWrap.appendChild(chip);
    }
    body.appendChild(ideasWrap);

    // Conditional scope selector (ONLY shown when a search/view filter is active).
    if (editorScoped) {
        const scopeWrap = el('fieldset', 'batch-rewrite-scope');
        const legend = el('legend', 'visually-hidden', t('ai_batch_rewrite_scope_aria'));
        scopeWrap.appendChild(legend);

        const makeRadio = (value, text) => {
            const lbl = el('label', 'batch-rewrite-radio-label');
            const input = document.createElement('input');
            input.type = 'radio';
            input.name = 'batch-rewrite-scope';
            input.value = value;
            input.checked = scopeMode === value;
            input.addEventListener('change', () => {
                if (!input.checked) return;
                scopeMode = value;
                renderSetupStage();
            });
            lbl.append(input, el('span', '', text));
            return lbl;
        };

        scopeWrap.append(
            makeRadio('visible', tp('ai_batch_rewrite_scope_visible', sel.visibleTranslatedCount)),
            makeRadio('all', tp('ai_batch_rewrite_scope_all', sel.allTranslatedCount))
        );
        body.appendChild(scopeWrap);
    } else {
        const summaryText = includeValidated && sel.validatedCount > 0
            ? tp('ai_batch_rewrite_target_summary_mixed', sel.targets.length, {
                  drafts: sel.draftCount,
                  validated: sel.validatedCount
              })
            : tp('ai_batch_rewrite_target_summary', sel.targets.length);
        body.appendChild(el('p', 'batch-rewrite-count-line', summaryText));
    }

    // Smart validated handling: no dead-end when all rows are already validated.
    if (sel.allValidated) {
        body.appendChild(
            el('p', 'batch-rewrite-note', tp('ai_batch_rewrite_all_validated_note', sel.validatedCount))
        );
    } else if (sel.validatedCount > 0) {
        const checkLabel = el('label', 'batch-rewrite-check-label');
        const checkbox = document.createElement('input');
        checkbox.type = 'checkbox';
        checkbox.id = 'batchRewriteIncludeValidated';
        checkbox.checked = includeValidated;
        checkbox.addEventListener('change', () => {
            includeValidated = checkbox.checked;
            renderSetupStage();
        });
        const span = el('span', '', tp('ai_batch_rewrite_include_validated', sel.validatedCount));
        checkLabel.append(checkbox, span);
        body.appendChild(checkLabel);
        if (includeValidated) {
            body.appendChild(
                el('p', 'batch-rewrite-note', t('ai_batch_rewrite_validated_unconfirm_note'))
            );
        }
    }

    if (sel.targets.length > 0) {
        body.appendChild(el('p', 'batch-rewrite-eta', formatEtaText(sel.targets.length)));
    } else {
        body.appendChild(el('p', 'batch-rewrite-note', t('ai_batch_rewrite_no_targets')));
    }

    if (inlineError) {
        const err = el('p', 'ai-inline-error', inlineError);
        err.setAttribute('role', 'alert');
        body.appendChild(err);
    }

    const cancelBtn = document.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.className = 'btn-modal-neutral';
    cancelBtn.textContent = t('cancel_button');
    cancelBtn.addEventListener('click', closeBatchRewriteModal);

    const startBtn = document.createElement('button');
    startBtn.type = 'button';
    startBtn.id = 'batchRewriteStartBtn';
    startBtn.className = 'btn-modal-primary';
    startBtn.textContent = t('ai_batch_rewrite_start_btn');
    startBtn.disabled = sel.targets.length === 0 || !instructionText.trim();
    startBtn.addEventListener('click', () => void startRewriteRun());

    actions.append(cancelBtn, startBtn);
}

function updateStartButtonState() {
    const startBtn = document.getElementById('batchRewriteStartBtn');
    if (!(startBtn instanceof HTMLButtonElement)) return;
    const sel = currentSelection();
    startBtn.disabled = sel.targets.length === 0 || !instructionText.trim();
}

function renderProgressStage(stats) {
    const body = document.getElementById('batchRewriteBody');
    const actions = document.getElementById('batchRewriteActions');
    if (!body || !actions) return;

    const statusLine = document.getElementById('batchRewriteStatusLine');
    const progressEl = document.getElementById('batchRewriteProgress');
    const countsEl = document.getElementById('batchRewriteCounts');

    const currentNum = Math.min(stats.processed + 1, Math.max(stats.total, 1));
    const statusText = t('ai_batch_rewrite_progress_status', {
        current: currentNum,
        total: stats.total
    });
    const countsText = t('ai_batch_rewrite_progress_counts', {
        changed: stats.changed,
        unchanged: stats.unchanged,
        skipped: stats.skipped
    });

    if (statusLine && progressEl instanceof HTMLProgressElement && countsEl) {
        statusLine.textContent = statusText;
        progressEl.max = Math.max(stats.total, 1);
        progressEl.value = stats.processed;
        countsEl.textContent = countsText;
        return;
    }

    body.replaceChildren();
    actions.replaceChildren();

    const row = el('div', 'batch-rewrite-progress-head');
    const spinner = el('span', 'inline-spinner');
    spinner.setAttribute('aria-hidden', 'true');
    const status = el('span', '', statusText);
    status.id = 'batchRewriteStatusLine';
    status.setAttribute('role', 'status');
    status.setAttribute('aria-live', 'polite');
    row.append(spinner, status);

    const progress = document.createElement('progress');
    progress.id = 'batchRewriteProgress';
    progress.className = 'ai-download-progress batch-rewrite-progress';
    progress.max = Math.max(stats.total, 1);
    progress.value = stats.processed;

    const counts = el('p', 'batch-rewrite-counts', countsText);
    counts.id = 'batchRewriteCounts';

    body.append(row, progress, counts);

    const stopBtn = document.createElement('button');
    stopBtn.type = 'button';
    stopBtn.className = 'btn-modal-neutral';
    stopBtn.textContent = t('ai_batch_rewrite_stop_review_btn');
    stopBtn.addEventListener('click', () => {
        stopBtn.disabled = true;
        activeAbort?.abort();
    });
    actions.appendChild(stopBtn);
}

function renderEmptyResultStage(result) {
    const body = document.getElementById('batchRewriteBody');
    const actions = document.getElementById('batchRewriteActions');
    if (!body || !actions) return;

    body.replaceChildren();
    actions.replaceChildren();

    const msgKey = result.skipped > 0 && result.unchanged === 0
        ? 'ai_batch_rewrite_all_skipped'
        : 'ai_batch_rewrite_no_changes';
    body.appendChild(el('p', 'batch-rewrite-count-line', t(msgKey)));
    body.appendChild(
        el(
            'p',
            'batch-rewrite-counts',
            t('ai_batch_rewrite_progress_counts', {
                changed: result.changed,
                unchanged: result.unchanged,
                skipped: result.skipped
            })
        )
    );

    const backBtn = document.createElement('button');
    backBtn.type = 'button';
    backBtn.className = 'btn-modal-neutral';
    backBtn.textContent = t('ai_batch_rewrite_back_btn');
    backBtn.addEventListener('click', () => renderSetupStage());

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'btn-modal-primary';
    closeBtn.textContent = t('close_btn');
    closeBtn.addEventListener('click', closeBatchRewriteModal);

    actions.append(backBtn, closeBtn);
}

function notifyRunStateChanged() {
    document.dispatchEvent(new CustomEvent('algoloc:batch-rewrite-state', { detail: { running } }));
}

async function startRewriteRun() {
    if (running) return;
    const cleanInstruction = instructionText.trim();
    if (!cleanInstruction) {
        inlineError = t('ai_assist_empty_request');
        renderSetupStage();
        return;
    }
    if (!isAiReady()) {
        inlineError = t('ai_error_not_connected');
        renderSetupStage();
        return;
    }
    if (isCurrentAiJobLocked()) {
        inlineError = t('ai_error_job_locked');
        renderSetupStage();
        return;
    }

    const sel = currentSelection();
    if (!sel.targets.length) return;

    running = true;
    activeAbort = new AbortController();
    notifyRunStateChanged();
    renderProgressStage({ processed: 0, total: sel.targets.length, changed: 0, unchanged: 0, skipped: 0 });

    let result;
    try {
        result = await runBatchRewriteQueue({
            targets: sel.targets,
            instruction: cleanInstruction,
            signal: activeAbort.signal,
            rewriteSegment: (seg, wrapped, signal) =>
                runSegmentRewrite({
                    source: seg.source,
                    blockId: seg.blockId,
                    sentenceIndex: seg.sentenceIndex,
                    currentTarget: seg.target,
                    userMessage: wrapped,
                    signal
                }),
            onProgress: (stats) => renderProgressStage(stats)
        });
    } finally {
        running = false;
        activeAbort = null;
        notifyRunStateChanged();
    }

    if (!result.proposals.length) {
        renderEmptyResultStage(result);
        return;
    }

    closeBatchRewriteModal({ force: true });
    const summaryKey = result.stopped
        ? 'ai_batch_rewrite_preview_summary_stopped'
        : 'ai_batch_rewrite_preview_summary';
    openBatchPreviewModal({
        title: t('ai_batch_rewrite_preview_title'),
        summary: tp(summaryKey, result.proposals.length, {
            checked: result.processed,
            total: result.total
        }),
        note: t('ai_batch_rewrite_preview_note'),
        items: result.proposals,
        markAsAiDraft: true
    });
}

export function closeBatchRewriteModal({ force = false } = {}) {
    if (running && !force) {
        activeAbort?.abort();
        return;
    }
    const modal = document.getElementById('batchRewriteModal');
    if (modal) modal.classList.add('hidden');
}

function bindEventsOnce() {
    if (eventsBound) return;
    eventsBound = true;

    const modal = document.getElementById('batchRewriteModal');
    const closeBtn = document.getElementById('batchRewriteCloseBtn');
    closeBtn?.addEventListener('click', () => closeBatchRewriteModal());
    modal?.addEventListener('click', (event) => {
        if (event.target === modal && !running) closeBatchRewriteModal();
    });
    document.addEventListener('keydown', (event) => {
        if (event.key !== 'Escape') return;
        if (!modal || modal.classList.contains('hidden')) return;
        event.preventDefault();
        closeBatchRewriteModal();
    });
}

/**
 * Opens the calm Batch AI Rewrite modal for translated segments in the active file.
 */
export function openBatchRewriteModal() {
    if (!isAiReady() || isCurrentAiJobLocked()) return;
    bindEventsOnce();
    const modal = document.getElementById('batchRewriteModal');
    if (!modal) return;

    const { segments, visibleIds } = readDomSegments();
    snapshotSegments = segments;
    snapshotVisibleIds = visibleIds;
    editorScoped = isEditorViewScoped();
    scopeMode = editorScoped ? 'visible' : 'all';
    includeValidated = false;
    inlineError = '';

    renderSetupStage();
    modal.classList.remove('hidden');
}
