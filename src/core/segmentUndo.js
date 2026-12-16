// src/core/segmentUndo.js
// Per-target-editor undo/redo of canonical plain text (contenteditable history is unreliable).

const MAX_STEPS = 40;
const MAX_BATCHES = 15;

let clock = 0;

function nextSeq() {
    clock += 1;
    return clock;
}

/**
 * @typedef {{ plain: string, seq: number, undoneAt?: number }} HistoryStep
 * @typedef {{
 *   segmentId: number,
 *   before: SegmentSnapshot,
 *   after: SegmentSnapshot
 * }} BatchChange
 * @typedef {{
 *   plain: string,
 *   validated: boolean,
 *   propagatedFrom: string,
 *   propagationLocked: boolean
 * }} SegmentSnapshot
 * @typedef {{ seq: number, undoneAt?: number, changes: BatchChange[] }} BatchStep
 */

/** @type {WeakMap<HTMLElement, { undo: HistoryStep[], redo: HistoryStep[], lastCommitted: string, committedSeq: number }>} */
const histories = new WeakMap();

/** @type {BatchStep[]} */
const batchUndo = [];
/** @type {BatchStep[]} */
const batchRedo = [];

/**
 * @param {HTMLElement} targetBox
 * @returns {{ undo: string[], redo: string[], lastCommitted: string }}
 */
function getHistory(targetBox) {
    let entry = histories.get(targetBox);
    if (!entry) {
        entry = { undo: [], redo: [], lastCommitted: '', committedSeq: 0 };
        histories.set(targetBox, entry);
    }
    return entry;
}

/**
 * Seeds history when a target gains focus (baseline for the first undo).
 * @param {HTMLElement} targetBox
 * @param {string} plain
 */
export function seedSegmentUndoBaseline(targetBox, plain) {
    if (!targetBox) return;
    const entry = getHistory(targetBox);
    entry.lastCommitted = String(plain ?? '');
    // Keep existing stacks when re-focusing the same box mid-session.
}

/**
 * Records a new canonical plain value after an edit (or programmatic change).
 * @param {HTMLElement} targetBox
 * @param {string} plain
 */
export function recordSegmentEdit(targetBox, plain) {
    if (!targetBox) return;
    const next = String(plain ?? '');
    const entry = getHistory(targetBox);
    if (entry.lastCommitted === next) return;
    if (entry.lastCommitted !== undefined && entry.lastCommitted !== '') {
        entry.undo.push({ plain: entry.lastCommitted, seq: entry.committedSeq });
        if (entry.undo.length > MAX_STEPS) entry.undo.shift();
    } else if (entry.lastCommitted === '' && next !== '') {
        entry.undo.push({ plain: '', seq: entry.committedSeq });
        if (entry.undo.length > MAX_STEPS) entry.undo.shift();
    }
    entry.lastCommitted = next;
    entry.committedSeq = nextSeq();
    entry.redo.length = 0;
    batchRedo.length = 0;
}

/**
 * @param {HTMLElement} targetBox
 * @returns {string|null} Previous plain text, or null when nothing to undo
 */
export function undoSegmentEdit(targetBox) {
    if (!targetBox) return null;
    const entry = getHistory(targetBox);
    if (!entry.undo.length) return null;
    const previous = entry.undo.pop();
    entry.redo.push({ plain: entry.lastCommitted, seq: entry.committedSeq, undoneAt: nextSeq() });
    if (entry.redo.length > MAX_STEPS) entry.redo.shift();
    entry.lastCommitted = previous.plain;
    entry.committedSeq = previous.seq;
    return previous.plain;
}

/**
 * @param {HTMLElement} targetBox
 * @returns {string|null} Redone plain text, or null when nothing to redo
 */
export function redoSegmentEdit(targetBox) {
    if (!targetBox) return null;
    const entry = getHistory(targetBox);
    if (!entry.redo.length) return null;
    const next = entry.redo.pop();
    entry.undo.push({ plain: entry.lastCommitted, seq: entry.committedSeq });
    if (entry.undo.length > MAX_STEPS) entry.undo.shift();
    entry.lastCommitted = next.plain;
    entry.committedSeq = next.seq;
    return next.plain;
}

/**
 * Clears history for a target (e.g. after full row re-render from Dexie).
 * @param {HTMLElement} targetBox
 */
export function clearSegmentUndo(targetBox) {
    if (!targetBox) return;
    histories.delete(targetBox);
}

/**
 * Points a target at a plain value without pushing a local undo step.
 * Used when a batch (replace or propagate) already owns that step.
 * @param {HTMLElement} targetBox
 * @param {string} plain
 */
export function notePlainWithoutUndo(targetBox, plain) {
    if (!targetBox) return;
    const entry = getHistory(targetBox);
    entry.lastCommitted = String(plain ?? '');
    entry.committedSeq = nextSeq();
    entry.redo.length = 0;
}

/** @param {HTMLElement} targetBox */
function topLocalUndoSeq(targetBox) {
    if (!targetBox) return 0;
    const entry = histories.get(targetBox);
    const top = entry?.undo?.[entry.undo.length - 1];
    return top?.seq || 0;
}

/** @param {HTMLElement} targetBox */
function topLocalRedoUndoneAt(targetBox) {
    if (!targetBox) return 0;
    const entry = histories.get(targetBox);
    const top = entry?.redo?.[entry.redo.length - 1];
    return top?.undoneAt || 0;
}

/**
 * One undo step that covers several segments (replace in view, propagate).
 * @param {BatchChange[]} changes
 */
export function recordBatchEdit(changes) {
    const list = (changes || []).filter((change) => change && change.segmentId);
    if (!list.length) return;
    batchUndo.push({ seq: nextSeq(), changes: list });
    if (batchUndo.length > MAX_BATCHES) batchUndo.shift();
    batchRedo.length = 0;
}

/** @param {HTMLElement|null|undefined} targetBox */
export function newerUndoIsBatch(targetBox) {
    const batch = batchUndo[batchUndo.length - 1];
    if (!batch) return false;
    return batch.seq > topLocalUndoSeq(targetBox);
}

/** @returns {BatchStep|null} */
export function undoBatchEdit() {
    const batch = batchUndo.pop();
    if (!batch) return null;
    batch.undoneAt = nextSeq();
    batchRedo.push(batch);
    if (batchRedo.length > MAX_BATCHES) batchRedo.shift();
    return batch;
}

/** @param {HTMLElement|null|undefined} targetBox */
export function newerRedoIsBatch(targetBox) {
    const batch = batchRedo[batchRedo.length - 1];
    if (!batch) return false;
    return (batch.undoneAt || 0) > topLocalRedoUndoneAt(targetBox);
}

/** @returns {BatchStep|null} */
export function redoBatchEdit() {
    const batch = batchRedo.pop();
    if (!batch) return null;
    batchUndo.push(batch);
    return batch;
}

/** Drops batch history when a new file is rendered. */
export function clearBatchHistory() {
    batchUndo.length = 0;
    batchRedo.length = 0;
}
