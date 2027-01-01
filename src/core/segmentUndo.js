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

/** Project-scoped undo histories keyed by Dexie segmentId so virtualized unmount keeps history. */
/** @type {Map<number, { undo: HistoryStep[], redo: HistoryStep[], lastCommitted: string, committedSeq: number }>} */
const historiesBySegmentId = new Map();

/** @type {BatchStep[]} */
const batchUndo = [];
/** @type {BatchStep[]} */
const batchRedo = [];

/**
 * Resolves a numeric segmentId from an explicit id or a target editor element.
 * @param {HTMLElement|null|undefined} targetBox
 * @param {number|null|undefined} [explicitId]
 * @returns {number}
 */
function resolveSegmentId(targetBox, explicitId) {
    if (Number.isFinite(Number(explicitId)) && Number(explicitId) > 0) {
        return Number(explicitId);
    }
    const raw = targetBox?.closest?.('.segment-row')?.dataset?.segmentId;
    const parsed = Number(raw);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

/**
 * @param {HTMLElement|null|undefined} targetBox
 * @param {number|null|undefined} [segmentId]
 * @returns {{ undo: HistoryStep[], redo: HistoryStep[], lastCommitted: string, committedSeq: number } | null}
 */
function peekHistory(targetBox, segmentId) {
    const id = resolveSegmentId(targetBox, segmentId);
    if (id > 0) return historiesBySegmentId.get(id) || null;
    if (targetBox) return histories.get(targetBox) || null;
    return null;
}

/**
 * @param {HTMLElement|null|undefined} targetBox
 * @param {number|null|undefined} [segmentId]
 * @returns {{ undo: HistoryStep[], redo: HistoryStep[], lastCommitted: string, committedSeq: number } | null}
 */
function getHistory(targetBox, segmentId) {
    const id = resolveSegmentId(targetBox, segmentId);
    if (id > 0) {
        let entry = historiesBySegmentId.get(id);
        if (!entry) {
            entry = { undo: [], redo: [], lastCommitted: '', committedSeq: 0 };
            historiesBySegmentId.set(id, entry);
        }
        return entry;
    }
    if (!targetBox) return null;
    let entry = histories.get(targetBox);
    if (!entry) {
        entry = { undo: [], redo: [], lastCommitted: '', committedSeq: 0 };
        histories.set(targetBox, entry);
    }
    return entry;
}

/**
 * Seeds history when a target gains focus (baseline for the first undo).
 * @param {HTMLElement|null|undefined} targetBox
 * @param {string} plain
 * @param {number|null|undefined} [segmentId]
 */
export function seedSegmentUndoBaseline(targetBox, plain, segmentId) {
    const entry = getHistory(targetBox, segmentId);
    if (!entry) return;
    entry.lastCommitted = String(plain ?? '');
    // Keep existing stacks when re-focusing the same segment mid-session.
}

/**
 * Records a new canonical plain value after an edit (or programmatic change).
 * @param {HTMLElement|null|undefined} targetBox
 * @param {string} plain
 * @param {number|null|undefined} [segmentId]
 */
export function recordSegmentEdit(targetBox, plain, segmentId) {
    const entry = getHistory(targetBox, segmentId);
    if (!entry) return;
    const next = String(plain ?? '');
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
 * @param {HTMLElement|null|undefined} targetBox
 * @param {number|null|undefined} [segmentId]
 * @returns {string|null} Previous plain text, or null when nothing to undo
 */
export function undoSegmentEdit(targetBox, segmentId) {
    const entry = getHistory(targetBox, segmentId);
    if (!entry || !entry.undo.length) return null;
    const previous = entry.undo.pop();
    entry.redo.push({ plain: entry.lastCommitted, seq: entry.committedSeq, undoneAt: nextSeq() });
    if (entry.redo.length > MAX_STEPS) entry.redo.shift();
    entry.lastCommitted = previous.plain;
    entry.committedSeq = previous.seq;
    return previous.plain;
}

/**
 * @param {HTMLElement|null|undefined} targetBox
 * @param {number|null|undefined} [segmentId]
 * @returns {string|null} Redone plain text, or null when nothing to redo
 */
export function redoSegmentEdit(targetBox, segmentId) {
    const entry = getHistory(targetBox, segmentId);
    if (!entry || !entry.redo.length) return null;
    const next = entry.redo.pop();
    entry.undo.push({ plain: entry.lastCommitted, seq: entry.committedSeq });
    if (entry.undo.length > MAX_STEPS) entry.undo.shift();
    entry.lastCommitted = next.plain;
    entry.committedSeq = next.seq;
    return next.plain;
}

/**
 * Clears history for a target (e.g. after full row re-render from Dexie).
 * @param {HTMLElement|null|undefined} targetBox
 * @param {number|null|undefined} [segmentId]
 */
export function clearSegmentUndo(targetBox, segmentId) {
    const id = resolveSegmentId(targetBox, segmentId);
    if (id > 0) historiesBySegmentId.delete(id);
    if (targetBox) histories.delete(targetBox);
}

/**
 * Points a target at a plain value without pushing a local undo step.
 * Used when a batch (replace or propagate) already owns that step.
 * @param {HTMLElement|null|undefined} targetBox
 * @param {string} plain
 * @param {number|null|undefined} [segmentId]
 */
export function notePlainWithoutUndo(targetBox, plain, segmentId) {
    const entry = getHistory(targetBox, segmentId);
    if (!entry) return;
    entry.lastCommitted = String(plain ?? '');
    entry.committedSeq = nextSeq();
    entry.redo.length = 0;
}

/** @param {HTMLElement|null|undefined} targetBox @param {number|null|undefined} [segmentId] */
function topLocalUndoSeq(targetBox, segmentId) {
    const entry = peekHistory(targetBox, segmentId);
    const top = entry?.undo?.[entry.undo.length - 1];
    return top?.seq || 0;
}

/** @param {HTMLElement|null|undefined} targetBox @param {number|null|undefined} [segmentId] */
function topLocalRedoUndoneAt(targetBox, segmentId) {
    const entry = peekHistory(targetBox, segmentId);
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

/** @param {HTMLElement|null|undefined} targetBox @param {number|null|undefined} [segmentId] */
export function newerUndoIsBatch(targetBox, segmentId) {
    const batch = batchUndo[batchUndo.length - 1];
    if (!batch) return false;
    return batch.seq > topLocalUndoSeq(targetBox, segmentId);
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

/** @param {HTMLElement|null|undefined} targetBox @param {number|null|undefined} [segmentId] */
export function newerRedoIsBatch(targetBox, segmentId) {
    const batch = batchRedo[batchRedo.length - 1];
    if (!batch) return false;
    return (batch.undoneAt || 0) > topLocalRedoUndoneAt(targetBox, segmentId);
}

/** @returns {BatchStep|null} */
export function redoBatchEdit() {
    const batch = batchRedo.pop();
    if (!batch) return null;
    batchUndo.push(batch);
    return batch;
}

/** Drops batch history and segment-id undo stacks when a new file is rendered. */
export function clearBatchHistory() {
    batchUndo.length = 0;
    batchRedo.length = 0;
    historiesBySegmentId.clear();
}
