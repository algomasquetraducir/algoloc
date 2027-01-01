// src/ui/editorStore.js
// Canonical in-memory segment store for the virtualized editor.
// Keeps mounted and off-screen rows in sync with Dexie and documentBlocks.

import {
    buildSourceRepeatCounts,
    buildLinkedFamilySourceKeys,
    buildSyncedRepeatSources,
    buildSegmentKey,
    isRepeatGroupInSync
} from '../core/autoPropagation.js';
import { extractPlainTextFromElement, getEditorTagProfile } from '../core/inlineTokens.js';
import { normalizeAiMeta } from '../core/ai/aiProvenance.js';
import { normalizeLengthLimit } from '../core/lengthLimits.js';

/**
 * @typedef {object} EditorSegmentRecord
 * @property {number} id
 * @property {number} displayId
 * @property {number} blockId
 * @property {number} sentenceIndex
 * @property {boolean} isLastInBlock
 * @property {string} contextLabel
 * @property {string} source
 * @property {string} target
 * @property {string} lastPersistedPlain
 * @property {string} validatedTargetPlain
 * @property {string} joinSuffix
 * @property {boolean} validated
 * @property {boolean} importFuzzy
 * @property {string} propagatedFrom
 * @property {boolean} propagationLocked
 * @property {number} repeatCount
 * @property {string} note
 * @property {boolean} aiDraft
 * @property {object|null} aiMeta
 * @property {object|null} lengthLimit
 * @property {boolean} hasReviewComment
 */

/** @type {EditorSegmentRecord[]} */
let allSegments = [];
/** @type {Map<number, EditorSegmentRecord>} */
let byId = new Map();
/** @type {Map<string, EditorSegmentRecord>} */
let byBlockSentence = new Map();
/** @type {Map<string, EditorSegmentRecord[]>} */
let bySource = new Map();
/** @type {Map<string, number>} */
let repeatCounts = new Map();
/** @type {Set<string>} */
let linkedSourceKeys = new Set();
/** @type {Set<string>} */
let syncedSources = new Set();
/** @type {Array<{ type: 'header'|'segment', key: string, blockId: number, label?: string, segmentId?: number, displayId?: number, sentenceIndex?: number, isLastInBlock?: boolean }>} */
let filteredItems = [];
/** @type {Set<number>} */
let visibleSegmentIds = new Set();
/** @type {number|null} */
let activeSegmentId = null;

/**
 * Hydrates the store from Dexie segment rows for the active project.
 * @param {Array<object>} segments
 * @returns {EditorSegmentRecord[]}
 */
export function hydrateEditorStore(segments) {
    const list = Array.isArray(segments) ? segments : [];
    const counts = buildSourceRepeatCounts(list);
    const linked = buildLinkedFamilySourceKeys(list);
    const synced = buildSyncedRepeatSources(list);

    allSegments = [];
    byId = new Map();
    byBlockSentence = new Map();
    bySource = new Map();
    repeatCounts = counts;
    linkedSourceKeys = linked;
    syncedSources = synced;
    activeSegmentId = null;

    for (let i = 0; i < list.length; i++) {
        const seg = list[i];
        const source = String(seg.source ?? '');
        const target = String(seg.target ?? '');
        const validated = Boolean(seg.validated);
        const isLastInBlock = i === list.length - 1 || list[i + 1].blockId !== seg.blockId;
        const record = {
            id: Number(seg.id),
            displayId: i + 1,
            blockId: Number(seg.blockId),
            sentenceIndex: Number(seg.sentenceIndex),
            isLastInBlock,
            contextLabel: String(seg.contextLabel || ''),
            source,
            target,
            lastPersistedPlain: target,
            validatedTargetPlain: validated ? target : '',
            joinSuffix: String(seg.joinSuffix || ''),
            validated,
            importFuzzy: Boolean(seg.importFuzzy),
            propagatedFrom: String(seg.propagatedFrom || ''),
            propagationLocked: Boolean(seg.propagationLocked),
            repeatCount: counts.get(source) || 0,
            note: String(seg.note || ''),
            aiDraft: Boolean(seg.aiDraft),
            aiMeta: normalizeAiMeta(seg.aiMeta),
            lengthLimit: normalizeLengthLimit(seg.lengthLimit) || null,
            hasReviewComment: false
        };
        allSegments.push(record);
        if (Number.isFinite(record.id) && record.id > 0) {
            byId.set(record.id, record);
        }
        byBlockSentence.set(buildSegmentKey(record.blockId, record.sentenceIndex), record);
        let group = bySource.get(source);
        if (!group) {
            group = [];
            bySource.set(source, group);
        }
        group.push(record);
    }

    setFilteredItems(buildAllItems(allSegments));
    return allSegments;
}

/**
 * Clears the in-memory store (e.g. closing project / landing screen).
 */
export function clearEditorStore() {
    allSegments = [];
    byId = new Map();
    byBlockSentence = new Map();
    bySource = new Map();
    repeatCounts = new Map();
    linkedSourceKeys = new Set();
    syncedSources = new Set();
    filteredItems = [];
    visibleSegmentIds = new Set();
    activeSegmentId = null;
}

/**
 * Builds an interleaved header + segment item array for a list of segment records.
 * @param {EditorSegmentRecord[]} segments
 */
export function buildAllItems(segments) {
    const items = [];
    let prevBlockId = null;
    for (let i = 0; i < segments.length; i++) {
        const seg = segments[i];
        if (seg.blockId !== prevBlockId) {
            items.push({
                type: 'header',
                key: `hdr-${seg.blockId}`,
                blockId: seg.blockId,
                label: seg.contextLabel || `block-${seg.blockId}`
            });
            prevBlockId = seg.blockId;
        }
        items.push({
            type: 'segment',
            key: `seg-${seg.id}`,
            segmentId: seg.id,
            displayId: seg.displayId,
            blockId: seg.blockId,
            sentenceIndex: seg.sentenceIndex,
            isLastInBlock: seg.isLastInBlock
        });
    }
    return items;
}

/** @returns {EditorSegmentRecord[]} */
export function getAllEditorSegments() {
    return allSegments;
}

/** @param {number} segmentId @returns {EditorSegmentRecord|null} */
export function getEditorSegmentById(segmentId) {
    return byId.get(Number(segmentId)) || null;
}

/**
 * @param {number|string} blockId
 * @param {number|string} sentenceIndex
 * @returns {EditorSegmentRecord|null}
 */
export function getEditorSegmentByKey(blockId, sentenceIndex) {
    return byBlockSentence.get(buildSegmentKey(blockId, sentenceIndex)) || null;
}

/** @returns {Map<string, number>} */
export function getEditorRepeatCounts() {
    return repeatCounts;
}

/** @returns {Set<string>} */
export function getEditorLinkedSourceKeys() {
    return linkedSourceKeys;
}

/** @returns {Set<string>} */
export function getEditorSyncedSources() {
    return syncedSources;
}

/**
 * Recomputes sync + link state for a single source group in O(groupSize).
 * @param {string} sourcePlain
 * @returns {{ group: EditorSegmentRecord[], isSynced: boolean, linkedHeads: Set<string> }}
 */
export function refreshSourceGroupState(sourcePlain) {
    const group = bySource.get(String(sourcePlain ?? '')) || [];
    if (group.length < 2) {
        return { group, isSynced: false, linkedHeads: new Set() };
    }
    const isSynced = isRepeatGroupInSync(group.map((seg) => seg.target || ''));
    if (isSynced) syncedSources.add(sourcePlain);
    else syncedSources.delete(sourcePlain);

    const linkedHeads = new Set();
    for (const seg of group) {
        if (seg.propagatedFrom) linkedHeads.add(seg.propagatedFrom);
    }
    for (const seg of group) {
        const key = buildSegmentKey(seg.blockId, seg.sentenceIndex);
        if (!seg.propagatedFrom && linkedHeads.has(key)) {
            linkedSourceKeys.add(key);
        } else {
            linkedSourceKeys.delete(key);
        }
    }
    return { group, isSynced, linkedHeads };
}

/** @returns {EditorSegmentRecord[]} */
export function getSourceGroupSegments(sourcePlain) {
    return bySource.get(String(sourcePlain ?? '')) || [];
}

/**
 * Applies a partial update to an in-memory segment record.
 * @param {number} segmentId
 * @param {Partial<EditorSegmentRecord>} patch
 * @returns {EditorSegmentRecord|null}
 */
export function updateEditorSegmentRecord(segmentId, patch) {
    const rec = byId.get(Number(segmentId));
    if (!rec || !patch) return null;
    const prevTarget = rec.target;
    const prevPropagatedFrom = rec.propagatedFrom;
    Object.assign(rec, patch);
    if (patch.aiMeta !== undefined) {
        rec.aiMeta = normalizeAiMeta(patch.aiMeta);
    }
    if (
        (patch.target !== undefined && patch.target !== prevTarget) ||
        (patch.propagatedFrom !== undefined && patch.propagatedFrom !== prevPropagatedFrom)
    ) {
        refreshSourceGroupState(rec.source);
    }
    return rec;
}

/**
 * Flushes live plain text from any mounted active/focused target editor into the store
 * so store-backed filters, propagation, and previews always see uncommitted keystrokes.
 */
export function flushMountedTargetToStore() {
    if (typeof document === 'undefined') return;
    const active = document.querySelector('#editor-container .segment-row.state-active');
    if (!active) return;
    const id = Number(active.dataset.segmentId);
    const rec = byId.get(id);
    if (!rec) return;
    const targetBox = active.querySelector('.text-box.target-editor');
    if (targetBox) {
        const live = extractPlainTextFromElement(targetBox, getEditorTagProfile());
        if (live !== rec.target) {
            rec.target = live;
            active.dataset.targetPlain = live;
            refreshSourceGroupState(rec.source);
        }
    }
    const noteInput = active.querySelector('[data-note-input]');
    if (noteInput && noteInput.value !== undefined) {
        rec.note = noteInput.value;
    }
}

/** @param {Array<object>} items */
export function setFilteredItems(items) {
    filteredItems = Array.isArray(items) ? items : [];
    visibleSegmentIds = new Set();
    for (let i = 0; i < filteredItems.length; i++) {
        const item = filteredItems[i];
        if (item?.type === 'segment' && Number.isFinite(item.segmentId)) {
            visibleSegmentIds.add(item.segmentId);
        }
    }
}

/** @returns {Array<object>} */
export function getFilteredItems() {
    return filteredItems;
}

/** @returns {Set<number>} */
export function getVisibleSegmentIds() {
    return visibleSegmentIds;
}

/** @returns {EditorSegmentRecord[]} */
export function getVisibleEditorSegments() {
    flushMountedTargetToStore();
    const out = [];
    for (let i = 0; i < filteredItems.length; i++) {
        const item = filteredItems[i];
        if (item?.type === 'segment') {
            const rec = byId.get(item.segmentId);
            if (rec) out.push(rec);
        }
    }
    return out;
}

/** @param {number|null} segmentId */
export function setActiveSegmentId(segmentId) {
    const parsed = Number(segmentId);
    activeSegmentId = Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

/** @returns {number|null} */
export function getActiveSegmentId() {
    return activeSegmentId;
}

/** @returns {EditorSegmentRecord|null} */
export function getActiveEditorSegment() {
    if (activeSegmentId != null) {
        const rec = byId.get(activeSegmentId);
        if (rec) return rec;
    }
    if (typeof document !== 'undefined') {
        const el = document.querySelector('#editor-container .segment-row.state-active');
        const id = Number(el?.dataset?.segmentId);
        if (Number.isFinite(id) && id > 0) {
            return byId.get(id) || null;
        }
    }
    return null;
}

/**
 * Syncs a segment's AI draft metadata into the store record.
 * @param {number} segmentId
 * @param {boolean} aiDraft
 * @param {object|null} [aiMeta]
 */
export function updateEditorSegmentAi(segmentId, aiDraft, aiMeta = null) {
    const rec = byId.get(Number(segmentId));
    if (!rec) return;
    rec.aiDraft = Boolean(aiDraft);
    rec.aiMeta = aiDraft ? normalizeAiMeta(aiMeta) : null;
}

/**
 * True when an AI-assisted record's target has diverged from `aiMeta.generatedTarget`.
 * @param {EditorSegmentRecord|null|undefined} rec
 * @returns {boolean}
 */
export function isSegmentRecordAiEdited(rec) {
    if (!rec?.aiDraft) return false;
    if (rec.aiMeta?.userEdited) return true;
    if (rec.aiMeta?.generatedTarget !== undefined) {
        return (rec.target || '') !== String(rec.aiMeta.generatedTarget ?? '');
    }
    return false;
}
