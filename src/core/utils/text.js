// src/core/utils/text.js

/**
 * Counts words in a given text string.
 * It trims whitespace and splits by spaces to get an accurate count.
 * * @param {string} text - The text to count words from.
 * @returns {number} The number of words.
 */
export function countWords(text) {
    if (!text) return 0;
    // Trim leading/trailing whitespace and split by one or more whitespace characters
    const words = text.trim().split(/\s+/);
    // Filter out empty strings that might result from multiple spaces
    return words.filter(word => word.length > 0).length;
}

/**
 * Truncates a file name for toast display, preserving the extension when possible.
 * @param {string} name
 * @param {number} [max]
 * @returns {string}
 */
export function truncateFileName(name, max = 28) {
    const baseName = String(name ?? '').split(/[/\\]/).pop() || '';
    if (baseName.length <= max) return baseName;

    const dot = baseName.lastIndexOf('.');
    if (dot > 0 && dot < baseName.length - 1) {
        const ext = baseName.slice(dot);
        const keep = max - ext.length - 1;
        if (keep >= 4) {
            return `${baseName.slice(0, keep)}…${ext}`;
        }
    }

    return `${baseName.slice(0, max - 1)}…`;
}

/** Letters, digits, underscore (Unicode-aware) — the double-click "word" class. */
const WORD_CHAR_RE = /[\p{L}\p{N}_]/u;

/**
 * Word range around a text offset for double-click selection.
 * Mirrors native behavior: a word-char click selects the whole word; a
 * whitespace click selects the whitespace run; anything else (punctuation,
 * tag token chars) selects the contiguous run of non-word non-space chars.
 * @param {string} plain
 * @param {number} offset Canonical offset (0..plain.length)
 * @returns {{ start: number, end: number }}
 */
export function wordRangeAtOffset(plain, offset) {
    const text = String(plain ?? '');
    const len = text.length;
    if (!len) return { start: 0, end: 0 };

    // Pick the character the user aimed at: the one at the offset, falling
    // back to the one before it at the end of the text or at a word end.
    let index = Math.max(0, Math.min(offset, len - 1));
    if (
        offset > 0
        && (offset >= len || (!WORD_CHAR_RE.test(text[offset]) && WORD_CHAR_RE.test(text[offset - 1])))
    ) {
        index = offset - 1;
    }

    const classOf = (ch) => {
        if (WORD_CHAR_RE.test(ch)) return 'word';
        if (/\s/.test(ch)) return 'space';
        return 'other';
    };
    const cls = classOf(text[index]);

    let start = index;
    let end = index + 1;
    while (start > 0 && classOf(text[start - 1]) === cls) start -= 1;
    while (end < len && classOf(text[end]) === cls) end += 1;

    return { start, end };
}

