// src/ui/autosave.js
// Explicit-milestone autosave badge (silent drafts do not update the badge).
// "Saving…" appears only when a save takes longer than SAVING_SHOW_DELAY_MS to avoid blink on fast local writes.

/** Delay before showing "Saving…" — skips the badge toggle when Dexie completes quickly. */
const SAVING_SHOW_DELAY_MS = 400;

let pendingSaveCount = 0;
let savingDelayTimer = null;
let savingUiVisible = false;

/**
 * @param {HTMLElement} badge
 */
function applySavingUi(badge) {
    badge.classList.remove('is-saved');
    badge.classList.add('is-saving');
    badge.querySelector('.autosave-state-saving')?.classList.remove('is-hidden');
    badge.querySelector('.autosave-state-saving')?.setAttribute('aria-hidden', 'false');
    badge.querySelector('.autosave-state-saved')?.classList.add('is-hidden');
    badge.querySelector('.autosave-state-saved')?.setAttribute('aria-hidden', 'true');
}

/**
 * @param {HTMLElement} badge
 */
function applySavedUi(badge) {
    badge.classList.remove('is-saving');
    badge.classList.add('is-saved');
    badge.querySelector('.autosave-state-saving')?.classList.add('is-hidden');
    badge.querySelector('.autosave-state-saving')?.setAttribute('aria-hidden', 'true');
    badge.querySelector('.autosave-state-saved')?.classList.remove('is-hidden');
    badge.querySelector('.autosave-state-saved')?.setAttribute('aria-hidden', 'false');
}

function cancelSavingDelay() {
    if (savingDelayTimer !== null) {
        clearTimeout(savingDelayTimer);
        savingDelayTimer = null;
    }
}

function scheduleSavingUi() {
    if (savingUiVisible || savingDelayTimer !== null) return;

    savingDelayTimer = setTimeout(() => {
        savingDelayTimer = null;
        if (pendingSaveCount <= 0) return;

        const badge = document.getElementById('autosave-badge');
        if (!badge) return;

        savingUiVisible = true;
        applySavingUi(badge);
    }, SAVING_SHOW_DELAY_MS);
}

/**
 * Marks the start of an explicit save. The "Saving…" state is shown only if the
 * operation is still running after {@link SAVING_SHOW_DELAY_MS}.
 */
export function showAutosaveSaving() {
    pendingSaveCount += 1;
    scheduleSavingUi();
}

/** True while a Dexie working-copy write has started and not yet finished. */
export function isAutosavePending() {
    return pendingSaveCount > 0;
}

/**
 * Marks an explicit save as complete. If "Saving…" never appeared, the badge
 * stays on "Saved in this browser" with no visual flicker.
 */
export function showAutosaveSaved() {
    pendingSaveCount = Math.max(0, pendingSaveCount - 1);

    if (pendingSaveCount > 0) return;

    if (!savingUiVisible) {
        cancelSavingDelay();
        return;
    }

    const badge = document.getElementById('autosave-badge');
    if (!badge) return;

    savingUiVisible = false;
    applySavedUi(badge);
}
