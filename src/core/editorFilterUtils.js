// src/core/editorFilterUtils.js
// Pure search/filter/replace helpers for the editor toolbar (testable without DOM).

import { extractTags } from './inlineTokens.js';
import { DEFAULT_TAG_PROFILE } from './tags/tagProfiles.js';
import { compileSafeRegex } from './regexReplace.js';

export const REPETITIONS_VIEW_FILTER = 'repetitions';
export const COMMENTS_VIEW_FILTER = 'comments';
export const QA_ISSUES_VIEW_FILTER = 'qa_issues';
export const AI_DRAFTS_VIEW_FILTER = 'ai_drafts';
export const AI_UNTOUCHED_VIEW_FILTER = 'ai_untouched';
export const AI_EDITED_VIEW_FILTER = 'ai_edited';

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
 * Replaces matches only in non-tag text runs so inline tags/placeholders stay intact.
 * Queries containing `<`, `>`, `{`, or `}` fall back to literal `replaceAllInText` so
 * intentional tag/variable edits still work.
 * @param {string} text
 * @param {string} query
 * @param {string} replacement
 * @param {boolean} caseSensitive
 * @param {import('./tags/tagProfiles.js').TagProfile} [profile]
 * @returns {string}
 */
export function replaceAllOutsideTags(text, query, replacement, caseSensitive, profile = DEFAULT_TAG_PROFILE) {
    const source = String(text ?? '');
    if (!query || /[<>{}]/.test(query)) {
        return replaceAllInText(source, query, replacement, caseSensitive);
    }
    const tags = extractTags(source, profile);
    if (!tags.length) {
        return replaceAllInText(source, query, replacement, caseSensitive);
    }
    let out = '';
    let cursor = 0;
    for (const tag of tags) {
        if (tag.index > cursor) {
            out += replaceAllInText(source.slice(cursor, tag.index), query, replacement, caseSensitive);
        }
        out += tag.token;
        cursor = tag.index + tag.token.length;
    }
    if (cursor < source.length) {
        out += replaceAllInText(source.slice(cursor), query, replacement, caseSensitive);
    }
    return out;
}

/**
 * @param {{ source?: string, target?: string, note?: string, validated?: boolean, hasNote?: boolean, hasReviewComment?: boolean, repeatCount?: number, segmentId?: number, aiDraft?: boolean, aiUserEdited?: boolean }} segmentData
 * @param {{ query: string, searchSource: boolean, searchTarget: boolean, viewFilter: string, caseSensitive: boolean, useRegex?: boolean, qaIssueSegmentIds?: Set<number>, matchReviewComments?: boolean }} filters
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
    const aiUserEdited = segmentData.aiUserEdited ?? false;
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
    if (filters.viewFilter === AI_UNTOUCHED_VIEW_FILTER && (!aiDraft || aiUserEdited)) return false;
    if (filters.viewFilter === AI_EDITED_VIEW_FILTER && (!aiDraft || !aiUserEdited)) return false;
    if (filters.viewFilter === QA_ISSUES_VIEW_FILTER) {
        if (segmentId == null || !filters.qaIssueSegmentIds?.has(segmentId)) return false;
    }

    if (!filters.query) return true;

    const useRegex = Boolean(filters.useRegex);
    let matcher;
    if (useRegex) {
        const compiled = compileSafeRegex(filters.query, { caseSensitive: filters.caseSensitive, global: false });
        // Keep rows visible while the user finishes typing an invalid/unsafe regex.
        if (!compiled.ok) return true;
        matcher = (haystack) => compiled.regex.test(String(haystack ?? ''));
    } else {
        matcher = (haystack) => textContains(String(haystack ?? ''), filters.query, filters.caseSensitive);
    }

    const sourceMatch = filters.searchSource && matcher(source);
    const targetMatch = filters.searchTarget && matcher(target);
    const noteMatch = matcher(note);
    if (!filters.searchSource && !filters.searchTarget) {
        return noteMatch;
    }
    return sourceMatch || targetMatch || noteMatch;
}
