// src/core/feedbackStore.js
// Dexie CRUD for constructive review Feedback items.

import { getDb } from './db.js';
import {
    normalizeFeedbackCategory,
    normalizeFeedbackComment,
    normalizeFeedbackSeverity,
    FEEDBACK_DEFAULT_CATEGORY,
    FEEDBACK_DEFAULT_SEVERITY,
    compareFeedbackSeverityDesc
} from './feedbackTaxonomy.js';

/**
 * @typedef {object} FeedbackItem
 * @property {number} [id]
 * @property {number} projectId
 * @property {number} segmentId
 * @property {string} category
 * @property {string} severity
 * @property {string} comment
 * @property {number} createdAt
 * @property {number} updatedAt
 */

/**
 * @param {Partial<FeedbackItem>} input
 * @returns {{ category: string, severity: string, comment: string }|null}
 */
export function normalizeFeedbackFields(input) {
    const category =
        normalizeFeedbackCategory(input?.category) || FEEDBACK_DEFAULT_CATEGORY;
    // Kudos has no severity in the UI; store preferential as a stable placeholder.
    const severity =
        category === 'kudos'
            ? 'preferential'
            : normalizeFeedbackSeverity(input?.severity) || FEEDBACK_DEFAULT_SEVERITY;
    const comment = normalizeFeedbackComment(input?.comment);
    if (!comment) return null;
    return { category, severity, comment };
}

/**
 * @param {number} projectId
 * @returns {Promise<FeedbackItem[]>}
 */
export async function fetchProjectFeedback(projectId) {
    if (!projectId) return [];
    const rows = await getDb().feedback.where('projectId').equals(projectId).toArray();
    return rows.sort((a, b) => {
        const severityCmp = compareFeedbackSeverityDesc(a.severity, b.severity);
        if (severityCmp !== 0) return severityCmp;
        return (b.createdAt || 0) - (a.createdAt || 0);
    });
}

/**
 * @param {number} segmentId
 * @returns {Promise<FeedbackItem[]>}
 */
export async function fetchSegmentFeedback(segmentId) {
    if (!segmentId) return [];
    const rows = await getDb().feedback.where('segmentId').equals(segmentId).toArray();
    return rows.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
}

/**
 * @param {number} projectId
 * @returns {Promise<Map<number, number>>} segmentId → count
 */
export async function countFeedbackBySegment(projectId) {
    const map = new Map();
    if (!projectId) return map;
    const rows = await getDb().feedback.where('projectId').equals(projectId).toArray();
    rows.forEach((row) => {
        const id = Number(row.segmentId);
        map.set(id, (map.get(id) || 0) + 1);
    });
    return map;
}

/**
 * @param {number} projectId
 * @returns {Promise<{ total: number, bySeverity: Record<string, number>, byCategory: Record<string, number>, kudos: number, segmentIds: Set<number> }>}
 */
export async function summarizeProjectFeedback(projectId) {
    const rows = await fetchProjectFeedback(projectId);
    const bySeverity = {};
    const byCategory = {};
    const segmentIds = new Set();
    let kudos = 0;

    rows.forEach((row) => {
        bySeverity[row.severity] = (bySeverity[row.severity] || 0) + 1;
        byCategory[row.category] = (byCategory[row.category] || 0) + 1;
        if (row.category === 'kudos') kudos += 1;
        segmentIds.add(Number(row.segmentId));
    });

    return {
        total: rows.length,
        bySeverity,
        byCategory,
        kudos,
        segmentIds
    };
}

/**
 * @param {{ projectId: number, segmentId: number, category?: string, severity?: string, comment?: string }} input
 * @returns {Promise<number|null>} new id
 */
export async function addFeedbackItem(input) {
    const fields = normalizeFeedbackFields(input);
    if (!fields || !input?.projectId || !input?.segmentId) return null;

    const now = Date.now();
    const id = await getDb().feedback.add({
        projectId: Number(input.projectId),
        segmentId: Number(input.segmentId),
        category: fields.category,
        severity: fields.severity,
        comment: fields.comment,
        createdAt: now,
        updatedAt: now
    });

    await getDb().projects.update(Number(input.projectId), { lastModified: now });
    return id;
}

/**
 * @param {number} feedbackId
 * @param {{ category?: string, severity?: string, comment?: string }} patch
 * @returns {Promise<boolean>}
 */
export async function updateFeedbackItem(feedbackId, patch) {
    const existing = await getDb().feedback.get(feedbackId);
    if (!existing) return false;

    const fields = normalizeFeedbackFields({
        category: patch.category ?? existing.category,
        severity: patch.severity ?? existing.severity,
        comment: patch.comment ?? existing.comment
    });
    if (!fields) return false;

    const now = Date.now();
    await getDb().feedback.update(feedbackId, {
        ...fields,
        updatedAt: now
    });
    await getDb().projects.update(existing.projectId, { lastModified: now });
    return true;
}

/**
 * @param {number} feedbackId
 * @returns {Promise<boolean>}
 */
export async function deleteFeedbackItem(feedbackId) {
    const existing = await getDb().feedback.get(feedbackId);
    if (!existing) return false;
    await getDb().feedback.delete(feedbackId);
    await getDb().projects.update(existing.projectId, { lastModified: Date.now() });
    return true;
}

/**
 * Clears all feedback for a project (used when clearing active project).
 * @param {number} [projectId]
 */
export async function clearProjectFeedback(projectId) {
    const db = getDb();
    if (projectId) {
        await db.feedback.where('projectId').equals(projectId).delete();
        return;
    }
    await db.feedback.clear();
}

/**
 * Maps Dexie feedback rows to portable export objects (blockId + sentenceIndex).
 * @param {FeedbackItem[]} items
 * @param {Array<{ id: number, blockId: number, sentenceIndex: number }>} segments
 * @returns {Array<object>}
 */
export function feedbackItemsForAlgolocExport(items, segments) {
    const byId = new Map((segments || []).map((seg) => [Number(seg.id), seg]));
    return (items || [])
        .map((item) => {
            const seg = byId.get(Number(item.segmentId));
            if (!seg) return null;
            return {
                blockId: seg.blockId,
                sentenceIndex: seg.sentenceIndex,
                category: item.category,
                severity: item.severity,
                comment: item.comment,
                createdAt: item.createdAt,
                updatedAt: item.updatedAt
            };
        })
        .filter(Boolean);
}

/**
 * Restores portable feedback rows after segments were bulk-added with new ids.
 * @param {number} projectId
 * @param {Array<object>} exportedItems
 * @param {Array<{ id: number, blockId: number, sentenceIndex: number }>} segments
 */
export async function restoreFeedbackFromExport(projectId, exportedItems, segments) {
    await clearProjectFeedback(projectId);
    if (!exportedItems?.length || !segments?.length) return;

    const keyOf = (blockId, sentenceIndex) => `${blockId}:${sentenceIndex}`;
    const idByKey = new Map(
        segments.map((seg) => [keyOf(seg.blockId, seg.sentenceIndex), Number(seg.id)])
    );

    const now = Date.now();
    const rows = exportedItems
        .map((item) => {
            const segmentId = idByKey.get(keyOf(item.blockId, item.sentenceIndex));
            const fields = normalizeFeedbackFields(item);
            if (!segmentId || !fields) return null;
            return {
                projectId,
                segmentId,
                category: fields.category,
                severity: fields.severity,
                comment: fields.comment,
                createdAt: Number(item.createdAt) || now,
                updatedAt: Number(item.updatedAt) || now
            };
        })
        .filter(Boolean);

    if (rows.length) {
        await getDb().feedback.bulkAdd(rows);
    }
}

/**
 * Normalizes reviewPreviousTarget for persistence.
 * `null` = never captured; `''` = captured while the target was empty.
 * @param {unknown} value
 * @returns {string|null}
 */
export function normalizeReviewPreviousTarget(value) {
    if (value == null) return null;
    return String(value);
}

/**
 * True after Review mode has captured a one-shot previous target (including empty).
 * @param {unknown} value
 * @returns {boolean}
 */
export function hasCapturedReviewPrevious(value) {
    return value != null;
}

/**
 * True when the target was changed during constructive review (one-shot previous captured and differs).
 * @param {{ reviewPreviousTarget?: string|null, target?: string }|null|undefined} seg
 * @returns {boolean}
 */
export function segmentTargetChangedInReview(seg) {
    if (!hasCapturedReviewPrevious(seg?.reviewPreviousTarget)) return false;
    return String(seg.reviewPreviousTarget) !== String(seg?.target ?? '');
}
