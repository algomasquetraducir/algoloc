// Persistent inline notice/error with optional dismiss button. Toasts stay for brief navigation nudges.

import { t } from '../core/i18n.js';

/**
 * @param {ParentNode|null|undefined} host
 * @param {string} message Empty clears the notice.
 * @param {{ position?: 'prepend'|'append', tone?: 'error'|'info', dismissible?: boolean }} [options]
 */
export function setInlineNotice(host, message, options = {}) {
    if (!host) return;
    const text = String(message || '').trim();
    const existing = host.querySelector(':scope > [data-inline-notice]');
    if (!text) {
        existing?.remove();
        return;
    }
    const position = options.position === 'append' ? 'append' : 'prepend';
    const isInfo = options.tone === 'info';
    const dismissible = Boolean(options.dismissible);
    const note = existing || document.createElement('p');
    note.className = [
        'inline-notice',
        isInfo ? 'is-info' : '',
        dismissible ? 'is-dismissible' : ''
    ].filter(Boolean).join(' ');
    note.dataset.inlineNotice = '';
    if (isInfo) {
        note.setAttribute('role', 'status');
        note.setAttribute('aria-live', 'polite');
    } else {
        note.setAttribute('role', 'alert');
        note.removeAttribute('aria-live');
    }

    if (dismissible) {
        const textSpan = document.createElement('span');
        textSpan.className = 'inline-notice-text';
        textSpan.textContent = text;
        const closeBtn = document.createElement('button');
        closeBtn.type = 'button';
        closeBtn.className = 'inline-notice-dismiss';
        closeBtn.setAttribute('aria-label', t('close_btn'));
        closeBtn.textContent = '×';
        closeBtn.addEventListener('click', () => note.remove());
        note.replaceChildren(textSpan, closeBtn);
    } else {
        note.textContent = text;
    }

    if (position === 'append') {
        if (!existing || host.lastElementChild !== note) host.append(note);
    } else if (!existing || host.firstElementChild !== note) {
        host.prepend(note);
    }
}

/** @param {string} message */
export function showAiInlineError(message) {
    setInlineNotice(document.querySelector('#ai-panel .mode-panel-body'), message);
}

/** @param {string} message */
export function showFeedbackInlineError(message) {
    setInlineNotice(document.querySelector('#feedback-panel .mode-panel-body'), message);
}
