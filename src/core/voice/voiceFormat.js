// src/core/voice/voiceFormat.js
// Pure text formatting helpers for dictated segment insertion and feedback toasts.

const OPENING_PUNCT_BEFORE_CARET = new Set(['(', '[', '{', '«', '"', "'", '¿', '¡', '“', '‘']);

/**
 * Formats dictated insertion cleanly with smart spacing around existing target text.
 * @param {string} existingPlain
 * @param {number} insertStart
 * @param {number} insertEnd
 * @param {string} spokenText
 * @returns {{ nextText: string, caretOffset: number }}
 */
export function buildDictatedTargetText(existingPlain, insertStart, insertEnd, spokenText) {
    const base = String(existingPlain ?? '');
    const spoken = String(spokenText ?? '').trim();
    if (!spoken) return { nextText: base, caretOffset: Math.max(0, Math.min(base.length, Number(insertStart) || 0)) };

    const safeStart = Math.max(0, Math.min(base.length, Number(insertStart) || 0));
    const safeEnd = Math.max(safeStart, Math.min(base.length, Number(insertEnd) || safeStart));
    const before = base.slice(0, safeStart);
    const after = base.slice(safeEnd);

    let insert = spoken;
    if (before.length > 0) {
        const lastChar = before[before.length - 1];
        const needsLeadingSpace =
            !/\s/.test(lastChar) &&
            !OPENING_PUNCT_BEFORE_CARET.has(lastChar) &&
            !/^[,.;:!?%)\]}»”’]/.test(insert);
        if (needsLeadingSpace) {
            insert = ` ${insert}`;
        }
    }

    if (after.length > 0 && !/^\s/.test(after) && !/\s$/.test(insert)) {
        if (!/^[,.;:!?%)\]}»”’]/.test(after)) {
            insert = `${insert} `;
        }
    }

    const nextText = `${before}${insert}${after}`;
    return {
        nextText,
        caretOffset: before.length + insert.length
    };
}

/**
 * Truncates long heard speech cleanly for feedback toasts.
 * @param {string} text
 * @param {number} [maxLen]
 * @returns {string}
 */
export function truncateHeardText(text, maxLen = 60) {
    const clean = String(text ?? '').trim();
    if (clean.length <= maxLen) return clean;
    return `${clean.slice(0, Math.max(1, maxLen - 1)).trimEnd()}…`;
}
