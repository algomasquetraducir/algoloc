// Persistent inline error. Toasts stay for brief navigation nudges.

/**
 * @param {ParentNode|null|undefined} host
 * @param {string} message Empty clears the notice.
 * @param {{ position?: 'prepend'|'append', tone?: 'error'|'info' }} [options]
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
    const note = existing || document.createElement('p');
    note.className = isInfo ? 'inline-notice is-info' : 'inline-notice';
    note.dataset.inlineNotice = '';
    if (isInfo) {
        note.setAttribute('role', 'status');
        note.setAttribute('aria-live', 'polite');
    } else {
        note.setAttribute('role', 'alert');
        note.removeAttribute('aria-live');
    }
    note.textContent = text;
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
