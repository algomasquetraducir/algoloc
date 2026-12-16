// One undo step for replace-all and propagate.

import { extractPlainTextFromElement, getEditorTagProfile } from '../core/inlineTokens.js';
import { notePlainWithoutUndo, recordBatchEdit } from '../core/segmentUndo.js';

/**
 * @param {HTMLElement} row
 */
export function captureSegmentUndoSnap(row) {
    const targetBox = row?.querySelector('.text-box.target-editor');
    const plain = targetBox
        ? extractPlainTextFromElement(targetBox, getEditorTagProfile())
        : (row?.dataset.targetPlain || '');
    return {
        plain,
        validated: row?.dataset.validated === 'true',
        propagatedFrom: row?.dataset.propagatedFrom || '',
        propagationLocked: row?.dataset.propagationLocked === 'true'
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
        notePlainWithoutUndo(targetBox, change.after.plain);
    }
}
