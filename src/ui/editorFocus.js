// Restores the segment target when a removed control dumps focus onto the logo.

/**
 * True when focus is on the document body or the header brand link.
 * Browsers land here after a focused button is hidden or removed.
 * @param {EventTarget|null} [el]
 * @returns {boolean}
 */
export function isFocusOnEditorChrome(el = document.activeElement) {
    if (el == null || el === document.body || el === document.documentElement) return true;
    if (!(el instanceof Element)) return true;
    return Boolean(el.closest('#brand-return-link, a.brand-link'));
}

/**
 * Focuses the translation field on a segment row when it is editable.
 * @param {HTMLElement|null|undefined} row
 * @param {{ preventScroll?: boolean }} [options]
 * @returns {boolean}
 */
export function focusSegmentTarget(row, options = {}) {
    if (!(row instanceof HTMLElement) || !row.isConnected) return false;
    if (document.body.classList.contains('ai-job-locked')) return false;
    const target = row.querySelector('.text-box.target-editor');
    if (!(target instanceof HTMLElement)) return false;
    if (target.getAttribute('contenteditable') === 'false') return false;
    target.focus({ preventScroll: options.preventScroll !== false });
    return document.activeElement === target || target.contains(document.activeElement);
}

/**
 * Clears a dumped logo/body focus when there is no segment to return to.
 * @returns {boolean}
 */
export function blurEditorChromeIfDumped() {
    const el = document.activeElement;
    if (!isFocusOnEditorChrome(el)) return false;
    if (el instanceof HTMLElement && el !== document.body && el !== document.documentElement) {
        el.blur();
    }
    return true;
}

/**
 * Puts keyboard focus back on a segment target, or blurs the logo if none is usable.
 * @param {HTMLElement|null|undefined} row
 * @returns {boolean}
 */
export function restoreSegmentTargetFocus(row) {
    const liveRow =
        row instanceof HTMLElement && row.isConnected
            ? row
            : document.querySelector('#editor-container .segment-row.state-active');
    if (focusSegmentTarget(liveRow)) return true;
    blurEditorChromeIfDumped();
    return false;
}
