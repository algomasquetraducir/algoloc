// tests/keyboardSelectionHarness.js
// Shared helpers for keyboard caret/selection QA (Node jsdom + browser harness).

import {
    renderInlineTokens,
    extractPlainTextFromElement,
    setCanonicalCaretOffset,
    setCanonicalSelectionAnchorFocus,
    getCanonicalSelectionOffsets,
    getCanonicalOffsetAtBoundary,
    advanceCanonicalOffset
} from '../src/core/inlineTokens.js';
import {
    OFFICE_TAG_PROFILE,
    PO_TAG_PROFILE,
    HTML_TAG_PROFILE
} from '../src/core/tags/tagProfiles.js';

/** @typedef {{ id: string, label: string, plain: string, profile: import('../src/core/tags/tagProfiles.js').TagProfile, showSpaces?: boolean }} KeyboardFixture */

/** Representative strings for keyboard caret/selection QA. */
export const KEYBOARD_FIXTURES = /** @type {KeyboardFixture[]} */ ([
    {
        id: 'office-bold-padding',
        label: 'Office bold with spaces (ponencia)',
        plain: '<b> ORADOR INVITADO </b>',
        profile: OFFICE_TAG_PROFILE,
        showSpaces: true
    },
    {
        id: 'office-inline',
        label: 'Office inline bold',
        plain: 'A <b>bold</b> word.',
        profile: OFFICE_TAG_PROFILE
    },
    {
        id: 'game-colors',
        label: 'Game color tags',
        plain: '{hero} sees <color=red>danger</color>, <color=cyan>hope</color>.',
        profile: PO_TAG_PROFILE
    },
    {
        id: 'game-nested',
        label: 'Nested color stack',
        plain: 'Stack <color=red>red <color=yellow>yellow</color> red</color> with {var}.',
        profile: PO_TAG_PROFILE
    },
    {
        id: 'whitespace-mix',
        label: 'Spaces + NBSP + tab',
        plain: 'Double  space\tand\u00A0NBSP.',
        profile: PO_TAG_PROFILE,
        showSpaces: true
    },
    {
        id: 'html-format',
        label: 'HTML formatting',
        plain: 'Read <strong>carefully</strong> and <a href="/docs">open</a>.',
        profile: HTML_TAG_PROFILE
    }
]);

/**
 * Mounts a contenteditable target editor for harness tests.
 * @param {string} plain
 * @param {import('../src/core/tags/tagProfiles.js').TagProfile} profile
 * @param {{ showSpaces?: boolean }} [options]
 * @returns {HTMLDivElement}
 */
export function mountKeyboardEditor(plain, profile, options = {}) {
    const div = document.createElement('div');
    div.className = 'text-box target-editor';
    div.contentEditable = 'true';
    div.spellcheck = false;
    div.innerHTML = renderInlineTokens(plain, profile, {
        showSpaces: options.showSpaces === true
    });
    document.body.appendChild(div);
    return div;
}

/**
 * Reads caret offset from the live DOM selection (browser harness).
 * @param {HTMLElement} element
 * @param {import('../src/core/tags/tagProfiles.js').TagProfile} profile
 * @returns {number}
 */
export function readCaretOffset(element, profile) {
    const { start, end } = getCanonicalSelectionOffsets(element, profile);
    return start === end ? start : end;
}

/**
 * Reads anchor/focus from the live DOM selection (browser harness).
 * @param {HTMLElement} element
 * @param {import('../src/core/tags/tagProfiles.js').TagProfile} profile
 * @returns {{ anchor: number, focus: number, collapsed: boolean }}
 */
export function readSelectionOffsets(element, profile) {
    const sel = element.ownerDocument.defaultView?.getSelection?.();
    if (sel?.rangeCount && element.contains(sel.anchorNode)) {
        return {
            anchor: getCanonicalOffsetAtBoundary(
                element,
                sel.anchorNode,
                sel.anchorOffset,
                profile
            ),
            focus: getCanonicalOffsetAtBoundary(
                element,
                sel.focusNode,
                sel.focusOffset,
                profile
            ),
            collapsed: sel.isCollapsed
        };
    }

    const { start, end } = getCanonicalSelectionOffsets(element, profile);
    return { anchor: start, focus: end, collapsed: start === end };
}

/**
 * Moves the caret one canonical step from a known offset (deterministic; Node + browser).
 * @param {HTMLElement} element
 * @param {import('../src/core/tags/tagProfiles.js').TagProfile} profile
 * @param {number} offset
 * @param {number} delta -1 or +1
 * @returns {number} New caret offset
 */
export function stepCaretFrom(element, profile, offset, delta) {
    const next = advanceCanonicalOffset(element, offset, delta, profile);
    setCanonicalCaretOffset(element, next, profile);
    return next;
}

/**
 * Extends selection one canonical step from a fixed anchor (deterministic).
 * @param {HTMLElement} element
 * @param {import('../src/core/tags/tagProfiles.js').TagProfile} profile
 * @param {number} anchor
 * @param {number} focus
 * @param {number} delta -1 or +1
 * @returns {{ focus: number, selected: string }}
 */
export function stepSelectionExtend(element, profile, anchor, focus, delta) {
    const plain = extractPlainTextFromElement(element, profile);
    const nextFocus = advanceCanonicalOffset(element, focus, delta, profile);
    setCanonicalSelectionAnchorFocus(element, anchor, nextFocus, profile);
    const start = Math.min(anchor, nextFocus);
    const end = Math.max(anchor, nextFocus);
    return {
        focus: nextFocus,
        selected: plain.slice(start, end)
    };
}

/**
 * Walks the caret across the full plain text one canonical offset at a time.
 * @param {HTMLElement} element
 * @param {import('../src/core/tags/tagProfiles.js').TagProfile} profile
 * @param {number} direction 1 = forward, -1 = backward
 * @returns {number[]} Visited offsets
 */
export function walkCaretSteps(element, profile, direction) {
    const plain = extractPlainTextFromElement(element, profile);
    let offset = direction > 0 ? 0 : plain.length;
    setCanonicalCaretOffset(element, offset, profile);
    const steps = [offset];

    while (true) {
        const next = advanceCanonicalOffset(element, offset, direction, profile);
        if (next === offset) break;
        offset = next;
        setCanonicalCaretOffset(element, offset, profile);
        steps.push(offset);
    }

    return steps;
}

/**
 * Extends selection from anchor one step at a time; returns selected plain slices.
 * @param {HTMLElement} element
 * @param {import('../src/core/tags/tagProfiles.js').TagProfile} profile
 * @param {number} anchor
 * @param {number} steps
 * @param {number} delta
 * @returns {string[]}
 */
export function walkSelectionExtend(element, profile, anchor, steps, delta) {
    setCanonicalCaretOffset(element, anchor, profile);
    const plain = extractPlainTextFromElement(element, profile);
    const slices = [''];
    let focus = anchor;

    for (let i = 0; i < steps; i += 1) {
        const result = stepSelectionExtend(element, profile, anchor, focus, delta);
        focus = result.focus;
        slices.push(result.selected);
        if (focus === (delta > 0 ? plain.length : 0)) break;
    }

    return slices;
}
