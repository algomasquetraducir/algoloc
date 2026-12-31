// src/ui/rowCharCount.js
// Shared segment `.char-count` helper (keeps markup stripping and limit badges consistent without circular imports).

import { t } from '../core/i18n.js';
import { extractPlainTextFromElement, getEditorTagProfile } from '../core/inlineTokens.js';
import {
    buildLimitTooltipText,
    countVisibleChars,
    evaluateLengthLimit,
    formatCharCountReadout,
    normalizeLengthLimit
} from '../core/lengthLimits.js';

/**
 * Parses a row's serialized length limit from `row.dataset.lengthLimit`.
 * @param {HTMLElement} row
 * @returns {import('../core/lengthLimits.js').SegmentLengthLimit | null}
 */
export function readRowLengthLimit(row) {
    const raw = row?.dataset?.lengthLimit;
    if (!raw) return null;
    try {
        return normalizeLengthLimit(JSON.parse(raw));
    } catch {
        return null;
    }
}

/**
 * Updates `.char-count` readout, tooltip, and amber state on a segment row.
 * @param {HTMLElement} row
 * @param {string} plain
 */
export function applyRowCharCount(row, plain) {
    const countEl = row?.querySelector('.segment-meta-target .char-count');
    if (!countEl) return;
    const profile = getEditorTagProfile();
    const limit = readRowLengthLimit(row);
    if (!limit) {
        countEl.textContent = String(countVisibleChars(plain, profile));
        countEl.classList.remove('is-limit-active', 'is-limit-exceeded');
        countEl.removeAttribute('data-tooltip');
        return;
    }
    const evaluation = evaluateLengthLimit(plain, limit, profile);
    if (!evaluation) {
        countEl.textContent = String(countVisibleChars(plain, profile));
        countEl.classList.remove('is-limit-active', 'is-limit-exceeded');
        countEl.removeAttribute('data-tooltip');
        return;
    }
    countEl.textContent = formatCharCountReadout(evaluation);
    countEl.classList.add('is-limit-active');
    countEl.classList.toggle('is-limit-exceeded', evaluation.exceeded);
    countEl.setAttribute('data-tooltip', buildLimitTooltipText(evaluation, t));
}

/**
 * Updates the target character count label on a segment row.
 * @param {HTMLElement} row
 */
export function refreshRowCharCount(row) {
    const targetBox = row?.querySelector('.text-box.target-editor');
    if (targetBox) {
        applyRowCharCount(row, extractPlainTextFromElement(targetBox, getEditorTagProfile()));
    }
}
