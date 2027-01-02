// One undo step for replace-all and propagate.

import { extractPlainTextFromElement, getEditorTagProfile } from '../core/inlineTokens.js';
import { notePlainWithoutUndo, recordBatchEdit } from '../core/segmentUndo.js';
import { getEditorSegmentById } from './editorStore.js';

/**
 * @param {HTMLElement} row
 */
export function captureSegmentUndoSnap(row) {
    const targetBox = row?.querySelector('.text-box.target-editor');
    const plain = targetBox
        ? extractPlainTextFromElement(targetBox, getEditorTagProfile())
        : (row?.dataset.targetPlain || '');
    const segId = Number(row?.dataset.segmentId);
    const rec = Number.isFinite(segId) && segId > 0 ? getEditorSegmentById(segId) : null;
    const aiDraft = row?.dataset.aiDraft === 'true';
    return {
        plain,
        validated: row?.dataset.validated === 'true',
        propagatedFrom: row?.dataset.propagatedFrom || '',
        propagationLocked: row?.dataset.propagationLocked === 'true',
        aiDraft,
        aiMeta: aiDraft && rec?.aiMeta ? { ...rec.aiMeta } : null
    };
}

/**
 * Captures an undo snapshot directly from an in-memory segment store record.
 * @param {object} seg
 */
export function captureSegmentUndoSnapFromRecord(seg) {
    const aiDraft = Boolean(seg?.aiDraft);
    return {
        plain: String(seg?.target ?? ''),
        validated: Boolean(seg?.validated),
        propagatedFrom: String(seg?.propagatedFrom || ''),
        propagationLocked: Boolean(seg?.propagationLocked),
        aiDraft,
        aiMeta: aiDraft && seg?.aiMeta ? { ...seg.aiMeta } : null
    };
}

/**
 * Records one undo step for rows whose snapshot changed.
 * @param {{ row: HTMLElement, before: ReturnType<typeof captureSegmentUndoSnap> }[]} pairs
 */
export function rememberChangedRows(pairs) {
    const changes = [];
    for (const pair of pairs) {
        if (!pair?.row) continue;
        const after = captureSegmentUndoSnap(pair.row);
        const before = pair.before;
        if (
            before.plain === after.plain
            && before.validated === after.validated
            && before.propagatedFrom === after.propagatedFrom
            && before.propagationLocked === after.propagationLocked
            && before.aiDraft === after.aiDraft
        ) {
            continue;
        }
        const segmentId = Number(pair.row.dataset.segmentId);
        if (!segmentId) continue;
        changes.push({ segmentId, before, after });
    }
    recordBatchEdit(changes);
    for (const change of changes) {
        const row = pairs.find((pair) => Number(pair?.row?.dataset.segmentId) === change.segmentId)?.row;
        const targetBox = row?.querySelector('.text-box.target-editor');
        notePlainWithoutUndo(targetBox, change.after.plain, change.segmentId);
    }
}

/**
 * Records one undo step from before/after snapshots keyed by segmentId
 * (works for both mounted and virtualized off-screen segments).
 * @param {Array<{ segmentId: number, before: ReturnType<typeof captureSegmentUndoSnap>, after: ReturnType<typeof captureSegmentUndoSnap>, targetBox?: HTMLElement|null }>} items
 */
export function rememberChangedRecords(items) {
    const changes = [];
    for (const item of items || []) {
        const segmentId = Number(item?.segmentId);
        if (!segmentId || !item.before || !item.after) continue;
        const { before, after } = item;
        if (
            before.plain === after.plain
            && before.validated === after.validated
            && before.propagatedFrom === after.propagatedFrom
            && before.propagationLocked === after.propagationLocked
            && before.aiDraft === after.aiDraft
        ) {
            continue;
        }
        changes.push({ segmentId, before, after });
    }
    recordBatchEdit(changes);
    for (const change of changes) {
        const match = items.find((item) => Number(item?.segmentId) === change.segmentId);
        notePlainWithoutUndo(match?.targetBox || null, change.after.plain, change.segmentId);
    }
}
