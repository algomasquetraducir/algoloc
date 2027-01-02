// src/core/qaChecks.js
// Pure QA check engine (Node-testable, no DOM).

import { findTermOccurrences } from './glossaryMatch.js';
import { extractTags } from './inlineTokens.js';
import { compileTokenPattern } from './tags/tagProfiles.js';
import { tagSignaturesMatch } from './tmStore.js';
import { DEFAULT_TAG_PROFILE } from './tags/tagProfiles.js';
import { isCheckEnabled, QA_CHECK_IDS, loadQaPrefs } from './qaPrefs.js';
import { evaluateLengthLimit } from './lengthLimits.js';

/**
 * @typedef {import('./qaPrefs.js').QaCheckId} QaCheckId
 */

/**
 * @typedef {object} QaSegmentInput
 * @property {number} id
 * @property {number} [blockId]
 * @property {number} [sentenceIndex]
 * @property {string} [source]
 * @property {string} [target]
 * @property {string} [contextLabel]
 * @property {import('./lengthLimits.js').SegmentLengthLimit|null} [lengthLimit]
 */

/**
 * @typedef {object} QaRunContext
 * @property {import('./tags/tagProfiles.js').TagProfile} [tagProfile]
 * @property {Array<object>} [glossaryEntries]
 * @property {string} [sourceLang]
 * @property {Record<QaCheckId, boolean>} [enabledChecks]
 */

/**
 * @typedef {object} QaIssue
 * @property {QaCheckId} checkId
 * @property {'warning'} severity
 * @property {number} segmentId
 * @property {string} messageKey
 * @property {Record<string, string>} [messageVars]
 */

/**
 * @param {string} text
 * @returns {string[]}
 */
export function extractDigitBlocks(text) {
    return (String(text ?? '').match(/\d+/g) || []).filter(Boolean);
}

/**
 * @param {string} text
 * @param {import('./tags/tagProfiles.js').TagProfile} profile
 * @returns {string}
 */
export function stripInlineTokens(text, profile = DEFAULT_TAG_PROFILE) {
    const pattern = compileTokenPattern(profile);
    return String(text ?? '').replace(pattern, '');
}

/**
 * @param {string} text
 * @returns {'none'|'space'|'nbsp'}
 */
export function leadingWhitespaceKind(text) {
    const source = String(text ?? '');
    if (!source.length) return 'none';
    if (source[0] === ' ') return 'space';
    if (source[0] === '\u00A0') return 'nbsp';
    return 'none';
}

/**
 * @param {string} text
 * @returns {'none'|'space'|'nbsp'}
 */
export function trailingWhitespaceKind(text) {
    const source = String(text ?? '');
    if (!source.length) return 'none';
    const last = source[source.length - 1];
    if (last === ' ') return 'space';
    if (last === '\u00A0') return 'nbsp';
    return 'none';
}

/**
 * @param {string} haystack
 * @param {string} needle
 * @returns {boolean}
 */
function targetContainsGlossaryTerm(haystack, needle) {
    if (!needle?.trim()) return true;
    const escaped = needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`\\b${escaped}\\b`, 'i').test(haystack);
}

/**
 * @param {string} source
 * @param {string} target
 * @param {import('./tags/tagProfiles.js').TagProfile} profile
 * @returns {string}
 */
export function getTagMismatchDetail(source, target, profile = DEFAULT_TAG_PROFILE) {
    const sourceTags = extractTags(source, profile);
    const targetTags = extractTags(target, profile);

    for (let i = 0; i < sourceTags.length; i += 1) {
        const expected = `${sourceTags[i].kind}:${sourceTags[i].tagName}`;
        const actual = targetTags[i] ? `${targetTags[i].kind}:${targetTags[i].tagName}` : '';
        if (expected !== actual) {
            if (!targetTags[i]) {
                return sourceTags[i].token;
            }
            return sourceTags[i].token;
        }
    }

    if (targetTags.length > sourceTags.length && targetTags[sourceTags.length]) {
        return targetTags[sourceTags.length].token;
    }

    return '';
}

/**
 * @param {QaSegmentInput} segment
 * @param {QaRunContext} context
 * @returns {QaIssue[]}
 */
export function runQaOnSegment(segment, context = {}) {
    const profile = context.tagProfile ?? DEFAULT_TAG_PROFILE;
    const enabled = context.enabledChecks ?? loadQaPrefs();
    const source = String(segment.source ?? '');
    const target = String(segment.target ?? '');
    const segmentId = segment.id;
    const issues = [];

    if (isCheckEnabled('empty_target', enabled) && !target.trim()) {
        issues.push({
            checkId: 'empty_target',
            severity: 'warning',
            segmentId,
            messageKey: 'qa_issue_empty_target',
            messageVars: { detail: '' }
        });
    }

    // An empty target is one issue. Tag, glossary, and number checks would
    // otherwise fire on the source alone and double-count the same segment.
    if (!target.trim()) return issues;

    if (isCheckEnabled('tag_mismatch', enabled) && source.trim() && !tagSignaturesMatch(source, target, profile)) {
        const detail = getTagMismatchDetail(source, target, profile);
        issues.push({
            checkId: 'tag_mismatch',
            severity: 'warning',
            segmentId,
            messageKey: 'qa_issue_tag_mismatch',
            messageVars: { detail }
        });
    }

    if (isCheckEnabled('glossary_target', enabled) && context.glossaryEntries?.length && source.trim()) {
        const occurrences = findTermOccurrences(context.glossaryEntries, source, {
            sourceLang: context.sourceLang
        });

        const reported = new Set();
        occurrences.forEach((occ) => {
            const glossaryTarget = occ.entry?.target || '';
            const sourceTerm = occ.matchedText || occ.entry?.term || '';
            if (!glossaryTarget.trim() || targetContainsGlossaryTerm(target, glossaryTarget)) return;

            const key = `${sourceTerm}|${glossaryTarget}`;
            if (reported.has(key)) return;
            reported.add(key);

            issues.push({
                checkId: 'glossary_target',
                severity: 'warning',
                segmentId,
                messageKey: 'qa_issue_glossary_target',
                messageVars: { term: sourceTerm, target: glossaryTarget }
            });
        });
    }

    if (isCheckEnabled('number_mismatch', enabled) && source.trim()) {
        const blocks = extractDigitBlocks(source);
        const targetDigitStream = extractDigitBlocks(target).join('');
        blocks.forEach((block) => {
            if (!targetDigitStream.includes(block)) {
                issues.push({
                    checkId: 'number_mismatch',
                    severity: 'warning',
                    segmentId,
                    messageKey: 'qa_issue_number_mismatch',
                    messageVars: { detail: block }
                });
            }
        });
    }

    if (isCheckEnabled('whitespace_edge', enabled) && source.trim()) {
        const sourceLead = leadingWhitespaceKind(source);
        const targetLead = leadingWhitespaceKind(target);
        if (sourceLead !== targetLead) {
            issues.push({
                checkId: 'whitespace_edge',
                severity: 'warning',
                segmentId,
                messageKey: 'qa_issue_whitespace_leading',
                messageVars: { detail: sourceLead === 'none' ? 'none' : sourceLead }
            });
        }

        const sourceTrail = trailingWhitespaceKind(source);
        const targetTrail = trailingWhitespaceKind(target);
        if (sourceTrail !== targetTrail) {
            issues.push({
                checkId: 'whitespace_edge',
                severity: 'warning',
                segmentId,
                messageKey: 'qa_issue_whitespace_trailing',
                messageVars: { detail: sourceTrail === 'none' ? 'none' : sourceTrail }
            });
        }
    }

    if (isCheckEnabled('double_space', enabled) && target.trim()) {
        const plainTarget = stripInlineTokens(target, profile);
        if (/ {2,}/.test(plainTarget)) {
            issues.push({
                checkId: 'double_space',
                severity: 'warning',
                segmentId,
                messageKey: 'qa_issue_double_space',
                messageVars: { detail: '' }
            });
        }
    }

    if (isCheckEnabled('length_limit', enabled) && segment.lengthLimit && target.trim()) {
        const evaluation = evaluateLengthLimit(target, segment.lengthLimit, profile);
        if (evaluation) {
            if (evaluation.exceedsLineChars && evaluation.limit.maxCharsPerLine) {
                issues.push({
                    checkId: 'length_limit',
                    severity: 'warning',
                    segmentId,
                    messageKey: 'qa_issue_length_limit_line_chars',
                    messageVars: {
                        count: String(evaluation.longestLine),
                        max: String(evaluation.limit.maxCharsPerLine)
                    }
                });
            } else if (evaluation.exceedsTotal && evaluation.limit.maxChars) {
                issues.push({
                    checkId: 'length_limit',
                    severity: 'warning',
                    segmentId,
                    messageKey: 'qa_issue_length_limit_chars',
                    messageVars: {
                        count: String(evaluation.totalChars),
                        max: String(evaluation.limit.maxChars)
                    }
                });
            }
            if (evaluation.exceedsLines && evaluation.limit.maxLines) {
                issues.push({
                    checkId: 'length_limit',
                    severity: 'warning',
                    segmentId,
                    messageKey: 'qa_issue_length_limit_lines',
                    messageVars: {
                        count: String(evaluation.lineCount),
                        max: String(evaluation.limit.maxLines)
                    }
                });
            }
        }
    }

    return issues;
}

/**
 * @param {QaSegmentInput[]} segments
 * @param {QaRunContext} [context]
 * @returns {QaIssue[]}
 */
export function runQaOnSegments(segments, context = {}) {
    if (!Array.isArray(segments)) return [];
    const issues = segments.flatMap((segment) => runQaOnSegment(segment, context));
    const enabled = context.enabledChecks ?? loadQaPrefs();

    if (isCheckEnabled('inconsistency', enabled)) {
        /** @type {Map<string, { segments: QaSegmentInput[], targets: Set<string> }>} */
        const bySource = new Map();
        for (const seg of segments) {
            const src = String(seg?.source ?? '').trim();
            const tgt = String(seg?.target ?? '').trim();
            if (!src || !tgt) continue;
            let group = bySource.get(src);
            if (!group) {
                group = { segments: [], targets: new Set() };
                bySource.set(src, group);
            }
            group.segments.push(seg);
            group.targets.add(tgt);
        }
        for (const group of bySource.values()) {
            if (group.targets.size < 2) continue;
            const count = String(group.targets.size);
            for (const seg of group.segments) {
                issues.push({
                    checkId: 'inconsistency',
                    severity: 'warning',
                    segmentId: seg.id,
                    messageKey: 'qa_issue_inconsistency',
                    messageVars: { count }
                });
            }
        }
    }

    return issues;
}

/**
 * @param {QaIssue[]} issues
 * @returns {Record<QaCheckId, number>}
 */
export function countIssuesByCheck(issues) {
    /** @type {Record<QaCheckId, number>} */
    const counts = Object.fromEntries(QA_CHECK_IDS.map((id) => [id, 0]));
    issues.forEach((issue) => {
        if (counts[issue.checkId] != null) {
            counts[issue.checkId] += 1;
        }
    });
    return counts;
}

/**
 * @param {QaIssue[]} issues
 * @returns {Set<number>}
 */
export function segmentIdsWithIssues(issues) {
    return new Set(issues.map((issue) => issue.segmentId));
}
