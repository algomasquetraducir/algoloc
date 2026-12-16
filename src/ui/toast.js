// src/ui/toast.js
// Non-blocking toast notifications (import success, settings saved, etc.).

const DEFAULT_DURATION_MS = 2500;
let hideTimer = null;

/**
 * Shows a brief toast message; auto-dismisses after a few seconds.
 * @param {string} message
 * @param {{ durationMs?: number }} [options]
 */
export function showToast(message, { durationMs = DEFAULT_DURATION_MS } = {}) {
    const container = document.getElementById('toast-container');
    const toast = document.getElementById('app-toast');
    const textEl = document.getElementById('app-toast-text');
    if (!container || !toast || !textEl) return;

    clearTimeout(hideTimer);
    textEl.textContent = message;
    container.classList.remove('hidden');
    toast.classList.remove('is-hiding');
    toast.classList.add('is-visible');

    hideTimer = setTimeout(() => {
        toast.classList.add('is-hiding');
        toast.classList.remove('is-visible');
        setTimeout(() => {
            container.classList.add('hidden');
            toast.classList.remove('is-hiding');
        }, 220);
    }, durationMs);
}

/** Ensures the toast container exists (markup lives in index.html). */
export function initToast() {
    document.getElementById('toast-container')?.classList.add('hidden');
}
