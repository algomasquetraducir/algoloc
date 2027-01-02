// src/core/qaState.js
// In-memory QA run cache (shared by panel and editor view filter).

import { isCheckEnabled, loadQaPrefs } from './qaPrefs.js';

/** @type {import('./qaChecks.js').QaIssue[]} */
let lastQaIssues = [];

/** @type {Set<number>} */
let segmentIdsWithQaIssues = new Set();

/** @type {Map<number, object>} */
let segmentById = new Map();

/** @type {Map<number, number>} */
let segmentDisplayIndexById = new Map();

/** True after the user (or QA issues filter) has run checks at least once this session. */
let qaHasRun = false;

/** @returns {boolean} */
export function hasQaRun() {
    return qaHasRun;
}

/**
 * @param {import('./qaChecks.js').QaIssue[]} issues
 * @param {Array<object>} [segments]
 */
export function setQaRunResults(issues, segments = []) {
    qaHasRun = true;
    lastQaIssues = issues;
    segmentIdsWithQaIssues = new Set(issues.map((issue) => issue.segmentId));
    if (segments.length) {
        segmentById = new Map(segments.map((seg) => [seg.id, seg]));
        segmentDisplayIndexById = new Map(
            segments.map((seg, idx) => [Number(seg.id), idx + 1])
        );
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

/** @returns {import('./qaChecks.js').QaIssue[]} */
export function getLastQaIssues() {
    return lastQaIssues;
}

/** @returns {Set<number>} */
export function getSegmentIdsWithQaIssues() {
    if (!qaHasRun) return new Set();
    return segmentIdsWithQaIssues;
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
    lastQaIssues = [];
    segmentIdsWithQaIssues = new Set();
    segmentById = new Map();
    segmentDisplayIndexById = new Map();
}
