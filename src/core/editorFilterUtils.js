// src/core/editorFilterUtils.js
// Pure search/filter/replace helpers for the editor toolbar (testable without DOM).

export const REPETITIONS_VIEW_FILTER = 'repetitions';
export const COMMENTS_VIEW_FILTER = 'comments';
export const QA_ISSUES_VIEW_FILTER = 'qa_issues';
export const AI_DRAFTS_VIEW_FILTER = 'ai_drafts';

/**
 * @param {string} haystack
 * @param {string} needle
 * @param {boolean} caseSensitive
 */
export function textContains(haystack, needle, caseSensitive) {
    if (!needle) return true;
    if (caseSensitive) return haystack.includes(needle);
    return haystack.toLowerCase().includes(needle.toLowerCase());
}

/**
 * @param {string} text
 * @param {string} query
 * @param {string} replacement
 * @param {boolean} caseSensitive
 */
export function replaceAllInText(text, query, replacement, caseSensitive) {
    const escaped = query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const flags = caseSensitive ? 'g' : 'gi';
    return text.split(new RegExp(escaped, flags)).join(replacement);
}

/**
 * @param {{ source?: string, target?: string, note?: string, validated?: boolean, hasNote?: boolean, hasReviewComment?: boolean, repeatCount?: number, segmentId?: number, aiDraft?: boolean }} segmentData
 * @param {{ query: string, searchSource: boolean, searchTarget: boolean, viewFilter: string, caseSensitive: boolean, qaIssueSegmentIds?: Set<number>, matchReviewComments?: boolean }} filters
 */
export function segmentMatchesFilters(segmentData, filters) {
    const source = segmentData.source ?? '';
    const target = segmentData.target ?? '';
    const note = segmentData.note ?? '';
    const validated = segmentData.validated ?? false;
    const hasNote = segmentData.hasNote ?? false;
    const repeatCount = segmentData.repeatCount ?? 0;
    const segmentId = segmentData.segmentId;
    const aiDraft = segmentData.aiDraft ?? false;
    const hasTarget = target.trim().length > 0;

    if (filters.viewFilter === 'empty' && hasTarget) return false;
    if (filters.viewFilter === 'draft' && (validated || !hasTarget)) return false;
    if (filters.viewFilter === 'validated' && !validated) return false;
    if (filters.viewFilter === COMMENTS_VIEW_FILTER) {
        const hasReviewComment = segmentData.hasReviewComment ?? false;
        if (filters.matchReviewComments) {
            if (!hasReviewComment) return false;
        } else if (!hasNote) return false;
    }
    if (filters.viewFilter === REPETITIONS_VIEW_FILTER && repeatCount < 2) return false;
    if (filters.viewFilter === AI_DRAFTS_VIEW_FILTER && !aiDraft) return false;
    if (filters.viewFilter === QA_ISSUES_VIEW_FILTER) {
        if (segmentId == null || !filters.qaIssueSegmentIds?.has(segmentId)) return false;
    }

    if (!filters.query) return true;

    const sourceMatch = filters.searchSource && textContains(source, filters.query, filters.caseSensitive);
    const targetMatch = filters.searchTarget && textContains(target, filters.query, filters.caseSensitive);
    const noteMatch = textContains(note, filters.query, filters.caseSensitive);
    if (!filters.searchSource && !filters.searchTarget) {
        return noteMatch;
    }
    return sourceMatch || targetMatch || noteMatch;
}
