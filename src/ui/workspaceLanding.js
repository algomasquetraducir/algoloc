// src/ui/workspaceLanding.js
// Workspace landing: About modal.

import { makeModalDraggable } from './interface.js';

function initAboutModal() {
    const aboutModal = document.getElementById('aboutModal');
    const openBtn = document.getElementById('workspace-about-btn');
    const closeBtn = document.getElementById('aboutCloseBtn');

    const openAbout = () => aboutModal?.classList.remove('hidden');
    openBtn?.addEventListener('click', openAbout);
    document.getElementById('editor-about-btn')?.addEventListener('click', (event) => {
        event.preventDefault();
        openAbout();
    });

    const closeAbout = () => aboutModal?.classList.add('hidden');

    closeBtn?.addEventListener('click', closeAbout);

    document.addEventListener('keydown', (event) => {
        if (event.key !== 'Escape') return;
        if (!aboutModal || aboutModal.classList.contains('hidden')) return;
        event.preventDefault();
        closeAbout();
    });

    makeModalDraggable(aboutModal);
}

/** Wires landing-page interactions (bubbles, About). Changelog stays in appInit. */
export function initWorkspaceLandingUI() {
    initAboutModal();
}
