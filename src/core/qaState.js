// src/core/qaState.js
// In-memory QA run cache (shared by panel and editor view filter).

import { isCheckEnabled, loadQaPrefs } from './qaPrefs.js';

/** @type {Array<import('./qaChecks.js').QaIssue & { fileId?: number, filePath?: string }>} */
let lastQaIssues = [];

/** @type {Set<number>} */
let segmentIdsWithQaIssues = new Set();

/** @type {Map<number, object>} */
let segmentById = new Map();

/** @type {Map<number, number>} */
let segmentDisplayIndexById = new Map();

/** @type {'file'|'all'} */
let lastQaScope = 'file';

/** True after the user (or QA issues filter) has run checks at least once this session. */
let qaHasRun = false;

/** @returns {boolean} */
export function hasQaRun() {
    return qaHasRun;
}

/** @returns {'file'|'all'} */
export function getLastQaScope() {
    return lastQaScope;
}

/**
 * @param {Array<import('./qaChecks.js').QaIssue & { fileId?: number, filePath?: string }>} issues
 * @param {Array<object>} [segments]
 * @param {{ scope?: 'file'|'all', displayIndexById?: Map<number, number> }} [options]
 */
export function setQaRunResults(issues, segments = [], options = {}) {
    qaHasRun = true;
    lastQaScope = options.scope === 'all' ? 'all' : 'file';
    lastQaIssues = issues;
    segmentIdsWithQaIssues = new Set(issues.map((issue) => issue.segmentId));
    if (segments.length) {
        segmentById = new Map(segments.map((seg) => [seg.id, seg]));
        if (options.displayIndexById instanceof Map) {
            segmentDisplayIndexById = new Map(options.displayIndexById);
        } else {
            segmentDisplayIndexById = new Map(
                segments.map((seg, idx) => [Number(seg.id), idx + 1])
            );
        }
    }
}

/**
 * Returns the 1-based document display index for a segment from the last QA run.
 * @param {number} segmentId
 * @returns {number|undefined}
 */
export function getQaSegmentDisplayIndex(segmentId) {
    return segmentDisplayIndexById.get(Number(segmentId));
}

/** @returns {Array<import('./qaChecks.js').QaIssue & { fileId?: number, filePath?: string }>} */
export function getLastQaIssues() {
    return lastQaIssues;
}

/**
 * Returns segment IDs with QA issues, optionally scoped to one `fileId`.
 * @param {number|null} [fileId]
 * @returns {Set<number>}
 */
export function getSegmentIdsWithQaIssues(fileId = null) {
    if (!qaHasRun) return new Set();
    const fid = Number(fileId);
    if (!Number.isFinite(fid) || fid <= 0) return segmentIdsWithQaIssues;
    const scoped = new Set();
    for (const issue of lastQaIssues) {
        const issueFid = Number(issue.fileId);
        if (!Number.isFinite(issueFid) || issueFid <= 0 || issueFid === fid) {
            scoped.add(issue.segmentId);
        }
    }
    return scoped;
}

/**
 * @param {number} segmentId
 * @returns {object|undefined}
 */
export function getQaSegmentById(segmentId) {
    return segmentById.get(segmentId);
}

/**
 * Issues for one segment (respects enabled check toggles).
 * @param {number} segmentId
 * @param {{ enabledChecks?: Record<string, boolean> }} [context]
 * @returns {import('./qaChecks.js').QaIssue[]}
 */
export function getQaIssuesForSegment(segmentId, context = {}) {
    if (!qaHasRun) return [];
    const enabled = context.enabledChecks ?? loadQaPrefs();
    return lastQaIssues.filter(
        (issue) => issue.segmentId === segmentId && isCheckEnabled(issue.checkId, enabled)
    );
}

export function clearQaState() {
    qaHasRun = false;
    lastQaScope = 'file';
    lastQaIssues = [];
    segmentIdsWithQaIssues = new Set();
    segmentById = new Map();
    segmentDisplayIndexById = new Map();
}
