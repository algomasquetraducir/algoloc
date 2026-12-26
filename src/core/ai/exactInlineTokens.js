// Exact literal inline-token comparison for AI drafts.
// Compares multiset counts of full literal token strings so target languages can
// naturally reorder formatted phrases while XLIFF ids/attributes and multiplicity survive.
// Proper LIFO nesting and non-empty pairs are enforced separately by validateTagIntegrity().

import { extractTags } from '../inlineTokens.js';
import { DEFAULT_TAG_PROFILE } from '../tags/tagProfiles.js';

/**
 * Ordered list of exact literal inline tokens (full match strings).
 * @param {string} text
 * @param {import('../tags/tagProfiles.js').TagProfile} [profile]
 * @returns {string[]}
 */
export function listExactInlineTokens(text, profile = DEFAULT_TAG_PROFILE) {
    return extractTags(String(text ?? ''), profile).map((tag) => tag.token);
}

/**
 * True when source and candidate contain the exact same multiset of literal inline tokens.
 * Empty/absent tags on both sides match.
 * @param {string} sourceText
 * @param {string} candidateText
 * @param {import('../tags/tagProfiles.js').TagProfile} [profile]
 * @returns {boolean}
 */
export function exactInlineTokensMatch(sourceText, candidateText, profile = DEFAULT_TAG_PROFILE) {
    const a = listExactInlineTokens(sourceText, profile);
    const b = listExactInlineTokens(candidateText, profile);
    if (a.length !== b.length) return false;
    if (a.length === 0) return true;

    /** @type {Map<string, number>} */
    const counts = new Map();
    for (const token of a) {
        counts.set(token, (counts.get(token) || 0) + 1);
    }
    for (const token of b) {
        const remaining = counts.get(token) || 0;
        if (remaining <= 0) return false;
        counts.set(token, remaining - 1);
    }
    return true;
}
