// Exact ordered literal inline-token comparison for AI drafts.
// Unlike tagSignaturesMatch() (kind+name only), this requires full token strings
// so XLIFF ids/attributes and multiplicity survive.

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
 * True when source and candidate have the same ordered literal inline tokens.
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
    for (let i = 0; i < a.length; i++) {
        if (a[i] !== b[i]) return false;
    }
    return true;
}
