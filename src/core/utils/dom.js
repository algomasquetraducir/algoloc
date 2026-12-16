// src/core/utils/dom.js
// DOM helpers for delegated event handlers.

/**
 * Resolves an event target to an Element for `.closest()` lookups.
 * Clicks and selections inside contenteditable often target Text nodes.
 * @param {EventTarget|null} target
 * @returns {Element|null}
 */
export function eventTargetElement(target) {
    if (target instanceof Element) return target;
    if (target instanceof Text) return target.parentElement;
    return null;
}
