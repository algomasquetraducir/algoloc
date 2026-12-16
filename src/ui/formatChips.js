// Supported-files chips. Hover keeps a note open so the sample line can be clicked.

import { START_SAMPLES } from './startSamples.js';

/** @type {boolean} */
let wired = false;

function hideNotes(except) {
    document.querySelectorAll('.format-note').forEach((note) => {
        if (note === except) return;
        note.hidden = true;
        note.closest('.format-chip')?.querySelector('.format-group')?.setAttribute('aria-expanded', 'false');
    });
}

/**
 * @param {HTMLElement} chip
 * @param {boolean} open
 */
function setNote(chip, open) {
    const note = chip.querySelector('.format-note');
    const button = chip.querySelector('.format-group');
    if (!note || !button) return;
    if (open) hideNotes(note);
    note.hidden = !open;
    button.setAttribute('aria-expanded', open ? 'true' : 'false');
}

/**
 * @param {string} id
 */
async function openSample(id) {
    const open = START_SAMPLES[id];
    if (!open) return;
    hideNotes();
    await open();
}

/** Wires the Supported files notes. Safe to call once. */
export function initFormatChips() {
    if (wired) return;
    wired = true;

    document.querySelectorAll('.format-chip').forEach((chip) => {
        const id = chip.getAttribute('data-format-chip') || '';
        const button = chip.querySelector('.format-group');
        if (!(button instanceof HTMLButtonElement)) return;

        chip.addEventListener('pointerenter', () => setNote(chip, true));
        chip.addEventListener('pointerleave', (event) => {
            const next = event.relatedTarget;
            if (next instanceof Node && chip.contains(next)) return;
            setNote(chip, false);
        });
        chip.addEventListener('focusin', () => setNote(chip, true));
        chip.addEventListener('focusout', (event) => {
            const next = event.relatedTarget;
            if (next instanceof Node && chip.contains(next)) return;
            setNote(chip, false);
        });

        button.addEventListener('pointerdown', () => {
            const note = chip.querySelector('.format-note');
            chip.dataset.noteWasOpen = note && !note.hidden ? '1' : '0';
        });
        button.addEventListener('click', (event) => {
            event.preventDefault();
            event.stopPropagation();
            const fromKeyboard = event.detail === 0;
            const note = chip.querySelector('.format-note');
            const alreadyOpen = fromKeyboard ? note && !note.hidden : chip.dataset.noteWasOpen === '1';
            if (!alreadyOpen) {
                setNote(chip, true);
                return;
            }
            void openSample(id);
        });
    });

    document.querySelectorAll('[data-format-sample]').forEach((button) => {
        button.addEventListener('click', (event) => {
            event.preventDefault();
            event.stopPropagation();
            const id = button.getAttribute('data-format-sample') || '';
            void openSample(id);
        });
    });

    document.addEventListener('keydown', (event) => {
        if (event.key !== 'Escape') return;
        hideNotes();
    });
}
