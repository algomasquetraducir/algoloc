// src/core/feedbackDiff.js
// Tag-safe previous→current diff HTML for Review Feedback.

import { diffArrays, diffChars, diffWordsWithSpace } from 'diff';

/**
 * @param {string} text
 * @returns {string}
 */
export function escapeHtml(text) {
    return String(text ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}

/**
 * True when the string likely contains inline markup / placeholders.
 * @param {string} text
 * @returns {boolean}
 */
export function textHasInlineMarkup(text) {
    return /<\/?[a-zA-Z@#]|\{[^}]+\}|%\([^)]+\)[a-zA-Z]?|%\w+|\$\{[^}]+\}/.test(String(text ?? ''));
}

/**
 * Splits text so tags/placeholders stay atomic for array diff.
 * @param {string} text
 * @returns {string[]}
 */
export function tokenizeForReviewDiff(text) {
    const source = String(text ?? '');
    if (!source) return [''];

    const re =
        /(<\/?[a-zA-Z][^>\s]*(?:\s[^>]*)?>|\{[^}]+\}|%\([^)]+\)[a-zA-Z]?|%[0-9$]*[a-zA-Z@]|\$\{[^}]+\})/g;
    const parts = [];
    let last = 0;
    let match = re.exec(source);
    while (match) {
        if (match.index > last) {
            parts.push(source.slice(last, match.index));
        }
        parts.push(match[0]);
        last = match.index + match[0].length;
        match = re.exec(source);
    }
    if (last < source.length) {
        parts.push(source.slice(last));
    }
    return parts.length ? parts : [source];
}

/**
 * @param {string} token
 * @returns {boolean}
 */
function isMarkupToken(token) {
    const value = String(token ?? '');
    return /^(<\/?[a-zA-Z]|\{|%\(|%[0-9$]*[a-zA-Z@]|\$\{)/.test(value);
}

/**
 * @param {{ value: string|string[] }} part
 * @returns {string}
 */
function partValue(part) {
    return Array.isArray(part.value) ? part.value.join('') : String(part.value ?? '');
}

/**
 * @param {{ value: string|string[] }} part
 * @returns {boolean}
 */
function partIsPlainTextOnly(part) {
    const tokens = Array.isArray(part.value) ? part.value : [part.value];
    return tokens.every((token) => !isMarkupToken(String(token ?? '')));
}

/**
 * When array-diff replaces a whole plain-text run (common with tags nearby),
 * refine that pair with character-level diff so a one-letter edit does not
 * paint the entire phrase as deleted + inserted.
 * @param {Array<{ added?: boolean, removed?: boolean, value: string|string[] }>} parts
 * @returns {Array<{ added?: boolean, removed?: boolean, value: string|string[] }>}
 */
export function refineTaggedDiffParts(parts) {
    const refined = [];
    for (let i = 0; i < parts.length; i += 1) {
        const current = parts[i];
        const next = parts[i + 1];
        if (
            current?.removed &&
            next?.added &&
            partIsPlainTextOnly(current) &&
            partIsPlainTextOnly(next)
        ) {
            refined.push(...diffChars(partValue(current), partValue(next)));
            i += 1;
            continue;
        }
        refined.push(current);
    }
    return refined;
}

/**
 * @param {Array<{ added?: boolean, removed?: boolean, value: string|string[] }>} parts
 * @returns {string}
 */
function partsToHtml(parts) {
    return parts
        .map((part) => {
            const value = partValue(part);
            const escaped = escapeHtml(value);
            if (part.added) return `<ins class="diff-ins">${escaped}</ins>`;
            if (part.removed) return `<del class="diff-del">${escaped}</del>`;
            return escaped;
        })
        .join('');
}

/**
 * Builds HTML highlighting word-level changes from previous -> current while
 * keeping inline tags/placeholders atomic (used by the AI comparison drawer).
 * @param {string} previous
 * @param {string} current
 * @returns {string}
 */
export function buildWordDiffHtml(previous, current) {
    const prev = String(previous ?? '');
    const next = String(current ?? '');

    if (prev === next) {
        return escapeHtml(next);
    }

    if (textHasInlineMarkup(prev) || textHasInlineMarkup(next)) {
        const parts = diffArrays(tokenizeForReviewDiff(prev), tokenizeForReviewDiff(next));
        const refined = [];
        for (let i = 0; i < parts.length; i += 1) {
            const currentPart = parts[i];
            const nextPart = parts[i + 1];
            if (
                currentPart?.removed &&
                nextPart?.added &&
                partIsPlainTextOnly(currentPart) &&
                partIsPlainTextOnly(nextPart)
            ) {
                refined.push(...diffWordsWithSpace(partValue(currentPart), partValue(nextPart)));
                i += 1;
                continue;
            }
            refined.push(currentPart);
        }
        return partsToHtml(refined);
    }

    return partsToHtml(diffWordsWithSpace(prev, next));
}

/**
 * Computes two separate tag-safe word-diff HTML strings for a clean
 * Before -> After preview table:
 * - `beforeHtml`: unchanged text + `<del class="diff-del">` removals only
 * - `afterHtml`: unchanged text + `<ins class="diff-ins">` additions only
 * @param {string} previous
 * @param {string} current
 * @returns {{ beforeHtml: string, afterHtml: string }}
 */
export function buildSplitWordDiffHtml(previous, current) {
    const prev = String(previous ?? '');
    const next = String(current ?? '');

    if (prev === next) {
        const escaped = escapeHtml(next);
        return { beforeHtml: escaped, afterHtml: escaped };
    }

    let parts;
    if (textHasInlineMarkup(prev) || textHasInlineMarkup(next)) {
        const raw = diffArrays(tokenizeForReviewDiff(prev), tokenizeForReviewDiff(next));
        parts = [];
        for (let i = 0; i < raw.length; i += 1) {
            const currentPart = raw[i];
            const nextPart = raw[i + 1];
            if (
                currentPart?.removed &&
                nextPart?.added &&
                partIsPlainTextOnly(currentPart) &&
                partIsPlainTextOnly(nextPart)
            ) {
                parts.push(...diffWordsWithSpace(partValue(currentPart), partValue(nextPart)));
                i += 1;
                continue;
            }
            parts.push(currentPart);
        }
    } else {
        parts = diffWordsWithSpace(prev, next);
    }

    let beforeHtml = '';
    let afterHtml = '';
    for (const part of parts) {
        const escaped = escapeHtml(partValue(part));
        if (part.removed) {
            beforeHtml += `<del class="diff-del">${escaped}</del>`;
        } else if (part.added) {
            afterHtml += `<ins class="diff-ins">${escaped}</ins>`;
        } else {
            beforeHtml += escaped;
            afterHtml += escaped;
        }
    }

    return { beforeHtml, afterHtml };
}

/**
 * Builds HTML highlighting changes from previous → current without shattering tags.
 * @param {string} previous
 * @param {string} current
 * @returns {string}
 */
export function buildReviewDiffHtml(previous, current) {
    const prev = String(previous ?? '');
    const next = String(current ?? '');

    if (prev === next) {
        return escapeHtml(next);
    }

    if (textHasInlineMarkup(prev) || textHasInlineMarkup(next)) {
        const parts = diffArrays(tokenizeForReviewDiff(prev), tokenizeForReviewDiff(next));
        return partsToHtml(refineTaggedDiffParts(parts));
    }

    return partsToHtml(diffChars(prev, next));
}
