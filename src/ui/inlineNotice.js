// Persistent inline error. Toasts stay for brief navigation nudges.

/**
 * @param {ParentNode|null|undefined} host
 * @param {string} message Empty clears the notice.
 */
export function setInlineNotice(host, message) {
    if (!host) return;
    const text = String(message || '').trim();
    const existing = host.querySelector(':scope > [data-inline-notice]');
    if (!text) {
        existing?.remove();
        return;
    }
    const note = existing || document.createElement('p');
    note.className = 'inline-notice';
    note.dataset.inlineNotice = '';
    note.setAttribute('role', 'alert');
    note.textContent = text;
    if (!existing) host.prepend(note);
}

/** @param {string} message */
export function showAiInlineError(message) {
    setInlineNotice(document.querySelector('#ai-panel .mode-panel-body'), message);
}

/** @param {string} message */
export function showFeedbackInlineError(message) {
    setInlineNotice(document.querySelector('#feedback-panel .mode-panel-body'), message);
}
