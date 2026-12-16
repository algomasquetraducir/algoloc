// src/core/editorInputGuard.js
// Guards for IME / dead-key / accent composition so the editor must not rebuild
// the contenteditable DOM mid-sequence (that freezes ´ instead of producing é).

/**
 * Spacing dead-key / accent characters that often appear alone before the base
 * letter on Western layouts (Spanish ´e → é, Portuguese ~a → ã, etc.).
 * Intentionally excludes ASCII apostrophe/quote — too common as final characters.
 */
const SPACING_DIACRITIC_KEYS = new Set([
    '\u00B4', // ´ ACUTE ACCENT
    '\u0060', // ` GRAVE ACCENT
    '\u005E', // ^ CIRCUMFLEX ACCENT
    '\u007E', // ~ TILDE
    '\u00A8', // ¨ DIAERESIS
    '\u00B8', // ¸ CEDILLA
    '\u00AF', // ¯ MACRON
    '\u02C6', // ˆ MODIFIER LETTER CIRCUMFLEX
    '\u02C7', // ˇ CARON
    '\u02D8', // ˘ BREVE
    '\u02D9', // ˙ DOT ABOVE
    '\u02DA', // ˚ RING ABOVE
    '\u02DB', // ˛ OGONEK
    '\u02DC', // ˜ SMALL TILDE
    '\u02DD' // ˝ DOUBLE ACUTE
]);

/**
 * True while the browser reports an active composition (IME or dead-key session).
 * @param {Event|null|undefined} event — typically InputEvent / BeforeInputEvent
 * @returns {boolean}
 */
export function isCompositionInputEvent(event) {
    if (!event) return false;
    if (event.isComposing === true) return true;
    const type = String(/** @type {{ inputType?: string }} */ (event).inputType || '');
    return type === 'insertCompositionText'
        || type === 'deleteCompositionText'
        || type === 'insertFromComposition';
}

/**
 * True for a combining mark or a spacing dead-key accent glyph.
 * @param {string} ch — one code point
 * @returns {boolean}
 */
export function isPendingDiacriticChar(ch) {
    if (!ch) return false;
    try {
        if (/\p{M}/u.test(ch)) return true;
    } catch {
        // Unicode property escapes unavailable — fall through to the explicit set.
    }
    return SPACING_DIACRITIC_KEYS.has(ch);
}

/**
 * True when the character immediately before the caret looks like an unfinished
 * dead-key / combining sequence (safe to defer DOM re-projection).
 * @param {string} plain
 * @param {number} caretOffset
 * @returns {boolean}
 */
export function caretLooksLikePendingDiacritic(plain, caretOffset) {
    if (!plain || caretOffset <= 0 || caretOffset > plain.length) return false;
    const before = [...plain.slice(0, caretOffset)].pop();
    return isPendingDiacriticChar(before ?? '');
}

/**
 * True for OS/browser autocorrect that rewrites pure whitespace — e.g. macOS
 * "Add period with double-space" arriving as insertReplacementText '. '.
 * Word-level spellcheck corrections replace non-whitespace text and must stay
 * allowed. ZWSP caret sinks inside the replaced range are ignored.
 * @param {string} inputType
 * @param {string} insertedText — event.data or dataTransfer text
 * @param {string} replacedText — text content of the event target ranges
 * @returns {boolean}
 */
export function isWhitespaceAutocorrectEvent(inputType, insertedText, replacedText) {
    if (inputType !== 'insertReplacementText') return false;

    const replaced = String(replacedText ?? '').replace(/\u200B/g, '');
    if (replaced) return replaced.trim() === '';

    // Replaced range unavailable: block only the known period-substitution shape.
    return /^\.\s?$/.test(String(insertedText ?? ''));
}

/**
 * Whether show-spaces / inline projection must leave the live DOM alone.
 * @param {Event|null|undefined} event
 * @param {boolean} isTrackedComposing — target is in the editor composing set
 * @param {string} plain
 * @param {number} caretOffset
 * @returns {boolean}
 */
export function shouldDeferEditorDomProjection(event, isTrackedComposing, plain, caretOffset) {
    if (isTrackedComposing) return true;
    if (isCompositionInputEvent(event)) return true;
    if (caretLooksLikePendingDiacritic(plain, caretOffset)) return true;
    return false;
}
