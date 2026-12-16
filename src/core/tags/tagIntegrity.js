// Pre-export tag balance checks and conservative auto-repair per tag profile.

import { extractTags } from '../inlineTokens.js';
import { getTagProfileForFormat } from './tagProfiles.js';
import { repairCanonicalNesting } from '../parsers/_officeRuns.js';

/** @typedef {'unclosed' | 'orphan_close' | 'mismatched_close'} TagIssueKind */

/**
 * @typedef {Object} TagIssue
 * @property {TagIssueKind} kind
 * @property {string} [token]
 * @property {string} [tagName]
 */

/**
 * @typedef {Object} TagIntegrityResult
 * @property {boolean} valid
 * @property {TagIssue[]} issues
 */

const PAIRED_KINDS = new Set(['tag-open', 'format-open', 'tag-close', 'format-close']);

/**
 * @param {import('./tagProfiles.js').TagProfile} profile
 * @returns {import('./tagProfiles.js').TagProfile}
 */
function resolveProfile(profile) {
    return profile ?? getTagProfileForFormat('');
}

/**
 * Validates paired / self-closing inline tokens in canonical text.
 * @param {string} text
 * @param {import('./tagProfiles.js').TagProfile} [profile]
 * @returns {TagIntegrityResult}
 */
export function validateTagIntegrity(text, profile) {
    const resolved = resolveProfile(profile);
    const tags = extractTags(String(text ?? ''), resolved);
    /** @type {TagIssue[]} */
    const issues = [];
    /** @type {string[]} */
    const stack = [];

    for (const tag of tags) {
        if (tag.kind === 'self-closing' || tag.kind === 'var') {
            continue;
        }

        if (tag.kind === 'tag-open' || tag.kind === 'format-open') {
            stack.push(tag.tagName || '');
            continue;
        }

        if (tag.kind === 'tag-close' || tag.kind === 'format-close') {
            const name = tag.tagName || '';
            if (!stack.length) {
                issues.push({ kind: 'orphan_close', token: tag.token, tagName: name });
                continue;
            }

            const top = stack[stack.length - 1];
            if (top === name) {
                stack.pop();
            } else {
                issues.push({ kind: 'mismatched_close', token: tag.token, tagName: name });
                while (stack.length && stack[stack.length - 1] !== name) {
                    stack.pop();
                }
                if (stack.length && stack[stack.length - 1] === name) {
                    stack.pop();
                }
            }
        }
    }

    for (const name of stack) {
        issues.push({ kind: 'unclosed', tagName: name });
    }

    return { valid: issues.length === 0, issues };
}

/**
 * Repairs unclosed paired tags by appending closers (Office/HTML format + PO structural).
 * Orphan closers are left unchanged — validate still reports them until manual fix.
 * @param {string} text
 * @param {import('./tagProfiles.js').TagProfile} [profile]
 * @returns {string}
 */
export function repairTagIntegrity(text, profile) {
    const resolved = resolveProfile(profile);
    let result = String(text ?? '');

    if (resolved.id === 'office' || resolved.supportsFormatting) {
        result = repairCanonicalNesting(result);
    }

    const tags = extractTags(result, resolved);
    /** @type {string[]} */
    const stack = [];

    for (const tag of tags) {
        if (tag.kind === 'self-closing' || tag.kind === 'var') {
            continue;
        }
        if (tag.kind === 'tag-open' || tag.kind === 'format-open') {
            stack.push(tag.tagName || '');
            continue;
        }
        if (tag.kind === 'tag-close' || tag.kind === 'format-close') {
            const name = tag.tagName || '';
            while (stack.length && stack[stack.length - 1] !== name) {
                stack.pop();
            }
            if (stack.length) {
                stack.pop();
            }
        }
    }

    while (stack.length) {
        const name = stack.pop();
        result += `</${name}>`;
    }

    return result;
}

/**
 * @param {Array<object>} documentBlocks
 * @param {string} [format]
 * @returns {{ issueCount: number, entries: Array<{ blockIndex: number, sentenceIndex: number, field: 'source'|'target', issues: TagIssue[] }> }}
 */
export function auditDocumentTagIntegrity(documentBlocks, format) {
    const profile = getTagProfileForFormat(format);
    /** @type {Array<{ blockIndex: number, sentenceIndex: number, field: 'source'|'target', issues: TagIssue[] }>} */
    const entries = [];

    if (!Array.isArray(documentBlocks)) {
        return { issueCount: 0, entries };
    }

    let blockIndex = 0;
    for (const block of documentBlocks) {
        if (!block || block.isHeader) continue;

        const segments = block.sentenceSegments || [];
        segments.forEach((seg, sentenceIndex) => {
            for (const field of /** @type {const} */ (['source', 'target'])) {
                const text = field === 'source'
                    ? (seg.original ?? '')
                    : (seg.translation ?? '');
                if (!text) continue;

                const { issues } = validateTagIntegrity(text, profile);
                if (issues.length) {
                    entries.push({ blockIndex, sentenceIndex, field, issues });
                }
            }
        });

        blockIndex += 1;
    }

    return { issueCount: entries.length, entries };
}

/**
 * Applies tag repair to all segment sources/targets in document blocks (mutates blocks).
 * @param {Array<object>} documentBlocks
 * @param {string} [format]
 * @returns {number} number of segment fields repaired
 */
export function repairDocumentTagIntegrity(documentBlocks, format) {
    const profile = getTagProfileForFormat(format);
    if (!Array.isArray(documentBlocks)) return 0;

    let repairedCount = 0;

    for (const block of documentBlocks) {
        if (!block || block.isHeader) continue;

        for (const seg of block.sentenceSegments || []) {
            for (const field of /** @type {const} */ (['original', 'translation'])) {
                const before = seg[field] ?? '';
                if (!before) continue;

                const after = repairTagIntegrity(before, profile);
                if (after !== before) {
                    seg[field] = after;
                    repairedCount += 1;
                }
            }
        }
    }

    return repairedCount;
}
