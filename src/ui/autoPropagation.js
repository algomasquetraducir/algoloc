// src/ui/autoPropagation.js
// Applies identical-source propagation after validation or manual trigger (DOM + Dexie).

import { t, tp } from '../core/i18n.js';
import { showConfirm, showMessage } from '../core/fileManager.js';
import { buildSegmentKey, planAutoPropagation } from '../core/autoPropagation.js';
import { resolveTmContextKey } from '../core/tmContext.js';
import { extractPlainTextFromElement, getEditorTagProfile } from '../core/inlineTokens.js';
import { writeTargetToSegmentRow, captureValidatedTargetPlain, releaseSegmentFromLink, applyAiDraftDatasets, refreshAiDraftBadge } from './segmentInsert.js';
import {
    updateSegmentTarget,
    updateSegmentPropagation,
    updateSegmentValidated,
    writeTargetToDocumentBlocks
} from '../core/projectStore.js';
import { getState } from '../core/state.js';
import { updateStatsDisplay } from './stats.js';
import { applyEditorFilters } from './editorFilter.js';
import {
    captureSegmentUndoSnap,
    captureSegmentUndoSnapFromRecord,
    rememberChangedRecords
} from './editorBatchUndo.js';
import {
    getAllEditorSegments,
    updateEditorSegmentRecord,
    flushMountedTargetToStore
} from './editorStore.js';

/** @typedef {'propagate' | 'propagate_family' | 'validate_only'} ValidatePropagationChoice */

/**
 * @param {HTMLElement} row
 * @returns {string}
 */
function readRowTargetPlain(row) {
    const targetBox = row.querySelector('.text-box.target-editor');
    if (targetBox) {
        return extractPlainTextFromElement(targetBox, getEditorTagProfile());
    }
    return row.dataset.targetPlain || '';
}

/**
 * @returns {{ segments: Array<object>, rowByKey: Map<string, HTMLElement>, recordByKey: Map<string, object> }}
 */
function buildSegmentsFromStoreOrDom() {
    const storeSegments = getAllEditorSegments();
    const rowByKey = new Map();
    const recordByKey = new Map();
    const blocks = getState('documentBlocks');

    document.querySelectorAll('#editor-container .segment-row').forEach((row) => {
        rowByKey.set(buildSegmentKey(row.dataset.blockId, row.dataset.sentenceIndex), row);
    });

    if (storeSegments.length > 0) {
        flushMountedTargetToStore();
        const segments = storeSegments.map((seg) => {
            const key = buildSegmentKey(seg.blockId, seg.sentenceIndex);
            recordByKey.set(key, seg);
            return {
                key,
                segmentId: seg.id,
                sourcePlain: seg.source || '',
                targetPlain: seg.target || '',
                validated: Boolean(seg.validated),
                propagationLocked: Boolean(seg.propagationLocked),
                propagatedFrom: seg.propagatedFrom || '',
                contextKey: resolveTmContextKey(
                    { blockId: seg.blockId, sentenceIndex: seg.sentenceIndex, contextLabel: seg.contextLabel || '' },
                    blocks
                )
            };
        });
        return { segments, rowByKey, recordByKey };
    }

    const rows = [...document.querySelectorAll('#editor-container .segment-row')];
    const segments = rows.map((row) => {
        const blockId = Number(row.dataset.blockId);
        const sentenceIndex = Number(row.dataset.sentenceIndex);
        const key = buildSegmentKey(row.dataset.blockId, row.dataset.sentenceIndex);
        rowByKey.set(key, row);
        return {
            key,
            segmentId: Number(row.dataset.segmentId) || 0,
            sourcePlain: row.dataset.sourcePlain || '',
            targetPlain: readRowTargetPlain(row),
            validated: row.dataset.validated === 'true',
            propagationLocked: row.dataset.propagationLocked === 'true',
            propagatedFrom: row.dataset.propagatedFrom || '',
            contextKey: resolveTmContextKey(
                { blockId, sentenceIndex, contextLabel: row.dataset.contextLabel || '' },
                blocks
            )
        };
    });

    return { segments, rowByKey, recordByKey };
}

/**
 * Resolves the canonical context key for one DOM segment row.
 * @param {HTMLElement} row
 * @returns {string}
 */
function resolveRowContextKey(row) {
    return resolveTmContextKey(
        {
            blockId: Number(row.dataset.blockId),
            sentenceIndex: Number(row.dataset.sentenceIndex),
            contextLabel: row.dataset.contextLabel || ''
        },
        getState('documentBlocks')
    );
}

/**
 * Marks a segment validated in DOM, Dexie, and documentBlocks (no TM commit / no re-propagation).
 * @param {HTMLElement} row
 */
async function markSegmentValidated(row) {
    if (!row || row.dataset.validated === 'true') return;

    const segmentId = Number(row.dataset.segmentId);
    const blockId = Number(row.dataset.blockId);
    const sentenceIndex = Number(row.dataset.sentenceIndex);
    if (!segmentId) return;

    const targetPlain = readRowTargetPlain(row);
    row.dataset.validated = 'true';
    row.querySelector('.status-check')?.classList.add('validated');
    row.querySelector('[data-action="toggle-validate"]')?.setAttribute('aria-pressed', 'true');
    captureValidatedTargetPlain(row);
    applyAiDraftDatasets(row, false, null);
    refreshAiDraftBadge(row);
    updateEditorSegmentRecord(segmentId, {
        validated: true,
        validatedTargetPlain: targetPlain,
        aiDraft: false,
        aiMeta: null
    });

    await updateSegmentValidated(segmentId, true);

    writeTargetToDocumentBlocks(getState('documentBlocks'), blockId, sentenceIndex, targetPlain, {
        validated: true
    });
}

/**
 * @param {Map<string, HTMLElement>} rowByKey
 * @param {Map<string, object>} recordByKey
 * @param {string} key
 * @param {string} translationText
 * @param {string} sourceKey
 * @param {{ validateAfterFill?: boolean }} [options]
 */
async function applyPropagationToKey(rowByKey, recordByKey, key, translationText, sourceKey, { validateAfterFill = false } = {}) {
    const row = rowByKey.get(key);
    const rec = recordByKey.get(key);

    if (row) {
        await writeTargetToSegmentRow(row, translationText, { propagatedFrom: sourceKey });
        row.dataset.propagationLocked = 'false';
        if (validateAfterFill) {
            await markSegmentValidated(row);
        }
        return;
    }

    if (!rec) return;
    const nextText = String(translationText ?? '');
    const validated = validateAfterFill ? true : Boolean(rec.validated);
    updateEditorSegmentRecord(rec.id, {
        target: nextText,
        lastPersistedPlain: nextText,
        validated,
        validatedTargetPlain: validated ? nextText : rec.validatedTargetPlain,
        propagatedFrom: sourceKey,
        propagationLocked: false,
        ...(validateAfterFill ? { aiDraft: false, aiMeta: null } : {})
    });
    await updateSegmentTarget(rec.id, nextText, {
        validated,
        silent: true,
        ...(validateAfterFill ? { aiDraft: false, aiMeta: null } : {})
    });
    await updateSegmentPropagation(rec.id, {
        propagatedFrom: sourceKey,
        propagationLocked: false,
        silent: true
    });
    writeTargetToDocumentBlocks(getState('documentBlocks'), rec.blockId, rec.sentenceIndex, nextText, {
        validated
    });
}

/**
 * Yes/No (or Cancel) confirm for a propagate overwrite.
 * @param {string} message
 * @param {{ secondaryLabel?: string }} [options]
 * @returns {Promise<boolean>}
 */
function confirmPropagation(message, { secondaryLabel } = {}) {
    return new Promise((resolve) => {
        showConfirm(message, () => resolve(true), () => resolve(false), {
            secondaryLabel
        });
    });
}

/**
 * Two-button choice shown right before validate: propagate to linked segments or only this one.
 * @param {string} message
 * @param {string} primaryLabel
 * @param {string} secondaryLabel
 * @returns {Promise<'propagate' | 'validate_only'>}
 */
function showValidatePropagationChoice(message, primaryLabel, secondaryLabel) {
    return new Promise((resolve) => {
        showConfirm(
            message,
            () => resolve('propagate'),
            () => resolve('validate_only'),
            { primaryLabel, secondaryLabel, character: 'pablo', equalChoice: true }
        );
    });
}

/**
 * Handles the status-column propagate icon (and its shortcut).
 * Linked children unlink immediately; sources (and unlinked repeats) propagate.
 * @param {HTMLElement} row
 */
export async function handlePropagateButtonClick(row) {
    if (!row) return;

    const propagateBtn = row.querySelector('.status-propagate-btn');
    if (row.dataset.propagatedFrom || propagateBtn?.dataset.propagateMode === 'unlink') {
        await releaseSegmentFromLink(row);
        updateStatsDisplay();
        applyEditorFilters();
        return;
    }

    // Every repeat already matches: the icon's tooltip says so, nothing to do.
    if (row.querySelector('.status-propagate-btn.is-synced')) return;

    await runPropagationFromRow(row, { manual: true });
}

/**
 * Reads the target text of the propagation source row a child is linked to.
 * @param {string} propagatedFrom
 * @param {Map<string, HTMLElement>} rowByKey
 * @param {Array<{ key: string, targetPlain: string }>} segments
 * @returns {string}
 */
function readChainReferenceTarget(propagatedFrom, rowByKey, segments) {
    const parentRow = rowByKey.get(propagatedFrom);
    if (parentRow) {
        return readRowTargetPlain(parentRow);
    }
    const parentSeg = segments.find((segment) => segment.key === propagatedFrom);
    return parentSeg?.targetPlain ?? '';
}

/**
 * Prompts before validate when linked repetitions would be affected.
 * Empty repeats are filled silently — no dialog unless filled segments would change.
 * @param {HTMLElement} sourceRow
 * @returns {Promise<ValidatePropagationChoice>}
 */
export async function confirmBeforeValidatePropagation(sourceRow) {
    const sourcePlain = sourceRow.dataset.sourcePlain || '';
    const translationText = readRowTargetPlain(sourceRow);
    const sourceKey = buildSegmentKey(sourceRow.dataset.blockId, sourceRow.dataset.sentenceIndex);
    const propagatedFrom = sourceRow.dataset.propagatedFrom || '';

    if (!String(translationText ?? '').trim()) {
        return 'validate_only';
    }

    const { segments, rowByKey } = buildSegmentsFromStoreOrDom();
    const primaryLabel = t('editor_validate_propagate_linked_button');
    const secondaryLabel = t('editor_validate_only_this_button');
    const normalizedTranslation = String(translationText ?? '').trim();

    const sourceContextKey = resolveRowContextKey(sourceRow);

    if (propagatedFrom) {
        const familyPlan = planAutoPropagation(segments, sourcePlain, sourceKey, translationText, {
            familyKey: propagatedFrom,
            guardContextKey: true,
            sourceContextKey
        });
        const familyFilledCount = familyPlan.connectedKeys.length;
        const chainTarget = readChainReferenceTarget(propagatedFrom, rowByKey, segments);
        const editedAwayFromChain = normalizedTranslation !== String(chainTarget ?? '').trim();

        if (familyFilledCount > 0 || editedAwayFromChain) {
            const message = familyFilledCount > 0
                ? tp('editor_validate_linked_child_confirm', familyFilledCount)
                : t('editor_validate_linked_child_solo_confirm');
            const choice = await showValidatePropagationChoice(message, primaryLabel, secondaryLabel);
            return choice === 'propagate' ? 'propagate_family' : 'validate_only';
        }

        return 'propagate';
    }

    const plan = planAutoPropagation(segments, sourcePlain, sourceKey, translationText, {
        guardContextKey: true,
        sourceContextKey
    });
    const linkedFilledCount = plan.connectedKeys.length;

    if (linkedFilledCount > 0) {
        const message = tp('editor_validate_linked_update_confirm', linkedFilledCount);
        const choice = await showValidatePropagationChoice(message, primaryLabel, secondaryLabel);
        return choice === 'propagate' ? 'propagate' : 'validate_only';
    }

    return 'propagate';
}

/**
 * Propagates the row target to identical-source siblings.
 * @param {HTMLElement} sourceRow
 * @param {{ manual?: boolean, validatePropagatedFills?: boolean, applyLinked?: boolean, applyPopulated?: boolean, familyKey?: string }} [options]
 */
export async function runPropagationFromRow(sourceRow, {
    manual = false,
    validatePropagatedFills = false,
    applyLinked = true,
    applyPopulated = true,
    familyKey = ''
} = {}) {
    if (!sourceRow) return;

    const sourcePlain = sourceRow.dataset.sourcePlain || '';
    const translationText = readRowTargetPlain(sourceRow);
    const sourceKey = buildSegmentKey(sourceRow.dataset.blockId, sourceRow.dataset.sentenceIndex);

    if (!String(translationText ?? '').trim()) {
        if (manual) {
            showMessage(t('editor_propagate_empty_target'));
        }
        return;
    }

    const { segments, rowByKey, recordByKey } = buildSegmentsFromStoreOrDom();
    const undoBeforeByKey = new Map();
    for (const seg of segments) {
        const rec = recordByKey.get(seg.key);
        const row = rowByKey.get(seg.key);
        undoBeforeByKey.set(
            seg.key,
            rec ? captureSegmentUndoSnapFromRecord(rec) : (row ? captureSegmentUndoSnap(row) : null)
        );
    }

    const planOptions = {
        includeLocked: manual,
        includeValidated: manual,
        guardContextKey: !manual,
        sourceContextKey: resolveRowContextKey(sourceRow)
    };
    if (familyKey) {
        planOptions.familyKey = familyKey;
    }

    const { emptyKeys, connectedKeys, populated, lockedPopulated } = planAutoPropagation(
        segments,
        sourcePlain,
        sourceKey,
        translationText,
        planOptions
    );

    if (emptyKeys.length === 0 && connectedKeys.length === 0 && populated.length === 0 && lockedPopulated.length === 0) {
        // Manual runs include locked and validated repeats, so an empty plan means
        // every repeat already matches; the synced icon already shows that.
        return;
    }

    const fillOptions = { validateAfterFill: validatePropagatedFills };
    const touchedKeys = new Set();

    if (applyLinked) {
        for (const key of emptyKeys) {
            await applyPropagationToKey(rowByKey, recordByKey, key, translationText, sourceKey, fillOptions);
            touchedKeys.add(key);
        }

        for (const key of connectedKeys) {
            await applyPropagationToKey(rowByKey, recordByKey, key, translationText, sourceKey, fillOptions);
            touchedKeys.add(key);
        }
    }

    if (applyPopulated && populated.length > 0) {
        const message = tp('editor_auto_propagate_overwrite_confirm', populated.length);
        const confirmed = await confirmPropagation(message);
        if (confirmed) {
            for (const item of populated) {
                await applyPropagationToKey(rowByKey, recordByKey, item.key, translationText, sourceKey, fillOptions);
                touchedKeys.add(item.key);
            }
        }
    }

    if (lockedPopulated.length > 0) {
        const message = tp('editor_propagate_locked_confirm', lockedPopulated.length);
        const confirmed = await confirmPropagation(message, { secondaryLabel: t('no_button') });
        if (confirmed) {
            for (const item of lockedPopulated) {
                await applyPropagationToKey(rowByKey, recordByKey, item.key, translationText, sourceKey, fillOptions);
                touchedKeys.add(item.key);
            }
        }
    }

    const undoRecords = [];
    for (const key of touchedKeys) {
        const before = undoBeforeByKey.get(key);
        const rec = recordByKey.get(key);
        const row = rowByKey.get(key);
        if (!before) continue;
        const segmentId = rec?.id || Number(row?.dataset?.segmentId) || 0;
        if (!segmentId) continue;
        const after = rec ? captureSegmentUndoSnapFromRecord(rec) : (row ? captureSegmentUndoSnap(row) : before);
        undoRecords.push({
            segmentId,
            before,
            after,
            targetBox: row?.querySelector?.('.text-box.target-editor') || null
        });
    }
    rememberChangedRecords(undoRecords);
    updateStatsDisplay();
    applyEditorFilters();
    import('./previewPanel.js').then((mod) => mod.refreshPreviewBulkTargets()).catch(() => {});
}

/**
 * Applies propagation after the user validates, respecting their pre-validate choice.
 * @param {HTMLElement} sourceRow
 * @param {ValidatePropagationChoice} choice
 */
export async function runValidatePropagationFromRow(sourceRow, choice) {
    if (choice === 'validate_only') {
        await releaseSegmentFromLink(sourceRow);
        return;
    }

    const familyKey = choice === 'propagate_family' ? (sourceRow.dataset.propagatedFrom || '') : '';

    await runPropagationFromRow(sourceRow, {
        manual: false,
        validatePropagatedFills: true,
        applyLinked: true,
        applyPopulated: true,
        familyKey
    });
}

/** Auto-propagate on validate — also validates silently filled repeats. */
export async function runAutoPropagationFromRow(sourceRow) {
    return runPropagationFromRow(sourceRow, { manual: false, validatePropagatedFills: true });
}
