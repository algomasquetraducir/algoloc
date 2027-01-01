// src/ui/resourceDropReject.js
// Wrong-type drop on TM / glossary: shake like the idle drop zone, Pablo or Rafa explains.

import { t } from '../core/i18n.js';
import { buildTipCharacterBlock } from './brandCharacters.js';

const REJECT_COPY_MS = 4500;
const LEGACY_REJECT_COPY_MS = 7000;
const REJECT_SHAKE_MS = 500;

/** @type {Record<'tm'|'glossary', { copyTimer: ReturnType<typeof setTimeout> | null, shakeTimer: ReturnType<typeof setTimeout> | null }>} */
const rejectTimers = {
    tm: { copyTimer: null, shakeTimer: null },
    glossary: { copyTimer: null, shakeTimer: null }
};

/**
 * @param {'tm'|'glossary'} kind
 * @param {File | { name?: string } | null} [file]
 * @returns {string}
 */
export function resourceUnsupportedMessage(kind, file = null) {
    const name = String(file?.name || '').toLowerCase();
    if (kind === 'tm' && name.endsWith('.sdltm')) {
        return t('editor_drop_legacy_sdltm');
    }
    return t(kind === 'tm' ? 'tm_drop_unsupported' : 'glossary_drop_unsupported');
}

/**
 * @param {'tm'|'glossary'} kind
 * @returns {HTMLElement | null}
 */
function panelEl(kind) {
    return document.getElementById(kind === 'tm' ? 'panel-tm' : 'panel-glossary');
}

/**
 * @param {'tm'|'glossary'} kind
 * @returns {HTMLElement | null}
 */
function contentEl(kind) {
    return document.getElementById(kind === 'tm' ? 'tm-content' : 'glossary-content');
}

/**
 * @param {HTMLElement | null} el
 */
function playShake(el) {
    if (!el) return;
    el.classList.remove('is-drop-reject');
    void el.offsetWidth;
    el.classList.add('is-drop-reject');
}

/**
 * @param {'tm'|'glossary'} kind
 */
function restoreEmptyCopy(kind) {
    const panel = panelEl(kind);
    const bubble = panel?.querySelector('.resource-empty .brand-tip-bubble-body');
    const bubbleKey = bubble?.getAttribute('data-i18n');
    if (bubble && bubbleKey) {
        bubble.textContent = t(bubbleKey);
        bubble.removeAttribute('aria-live');
    }
}

/**
 * @param {'tm'|'glossary'} kind
 */
function removeFilledOverlay(kind) {
    contentEl(kind)?.querySelector('.resource-reject-overlay')?.remove();
}

/**
 * @param {'tm'|'glossary'} kind
 */
export function clearResourceUnsupportedDrop(kind) {
    const timers = rejectTimers[kind];
    if (timers.copyTimer) {
        clearTimeout(timers.copyTimer);
        timers.copyTimer = null;
    }
    if (timers.shakeTimer) {
        clearTimeout(timers.shakeTimer);
        timers.shakeTimer = null;
    }
    restoreEmptyCopy(kind);
    removeFilledOverlay(kind);
    panelEl(kind)?.classList.remove('is-drop-reject');
    panelEl(kind)?.querySelector('.resource-empty-drop')?.classList.remove('is-drop-reject');
    contentEl(kind)?.classList.remove('is-drop-reject');
}

/**
 * @param {'tm'|'glossary'} kind
 * @param {string} message
 */
function showFilledRejectTip(kind, message) {
    const content = contentEl(kind);
    if (!content) return;
    removeFilledOverlay(kind);

    const overlay = document.createElement('div');
    overlay.className = 'resource-reject-overlay';
    overlay.setAttribute('aria-live', 'polite');

    const tip = buildTipCharacterBlock({
        bubbleKey: kind === 'tm' ? 'tm_drop_unsupported' : 'glossary_drop_unsupported',
        pose: kind === 'tm' ? 'pablo_explicando' : 'rafa_explicando',
        className: 'brand-tip-block resource-empty-tip',
        layout: 'vertical',
        faceEnd: kind === 'glossary'
    });
    const body = tip.querySelector('.brand-tip-bubble-body');
    if (body) {
        body.textContent = message;
        body.removeAttribute('data-i18n');
    }
    overlay.appendChild(tip);
    content.appendChild(overlay);
}

/**
 * Wrong-type drop: shake the target and let Pablo (TM) or Rafa (glossary) explain.
 * @param {'tm'|'glossary'} kind
 * @param {File | { name?: string } | null} [file]
 */
export function flashResourceUnsupportedDrop(kind, file) {
    const panel = panelEl(kind);
    if (!panel) return;

    const message = resourceUnsupportedMessage(kind, file);
    const isSdltm = kind === 'tm' && String(file?.name || '').toLowerCase().endsWith('.sdltm');
    const emptyDrop = panel.querySelector('.resource-empty-drop');
    const content = contentEl(kind);

    clearResourceUnsupportedDrop(kind);

    if (emptyDrop) {
        const bubble = panel.querySelector('.resource-empty .brand-tip-bubble-body');
        if (bubble) {
            bubble.textContent = message;
            bubble.setAttribute('aria-live', 'polite');
        }
        playShake(emptyDrop);
        rejectTimers[kind].shakeTimer = setTimeout(() => {
            rejectTimers[kind].shakeTimer = null;
            emptyDrop.classList.remove('is-drop-reject');
        }, REJECT_SHAKE_MS);
    } else {
        showFilledRejectTip(kind, message);
        playShake(content);
        rejectTimers[kind].shakeTimer = setTimeout(() => {
            rejectTimers[kind].shakeTimer = null;
            content?.classList.remove('is-drop-reject');
        }, REJECT_SHAKE_MS);
    }

    rejectTimers[kind].copyTimer = setTimeout(() => {
        rejectTimers[kind].copyTimer = null;
        restoreEmptyCopy(kind);
        removeFilledOverlay(kind);
    }, isSdltm ? LEGACY_REJECT_COPY_MS : REJECT_COPY_MS);
}
