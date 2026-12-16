// src/ui/app.js
// Boots the editor shell. Old ?mode= links are stripped and ignored.

import { getState } from '../core/state.js';
import { ensureEmptyTmGlossary } from '../core/resourceSession.js';
import { syncEditorTabs } from './editorShell.js';
import { initViewMenu } from './viewMenu.js';
import { syncDocumentTitle } from './pageTitle.js';

/** Drops a leftover ?mode= without adding a history entry. */
function stripModeParam() {
    const url = new URL(window.location.href);
    if (!url.searchParams.has('mode')) return;
    url.searchParams.delete('mode');
    window.history.replaceState({}, '', url.pathname + url.search + url.hash);
}

/** Shows the editor shell. The start screen is the drop card inside it. */
export function applyRoute() {
    document.getElementById('workspace-selection')?.setAttribute('hidden', '');
    document.getElementById('editor-app')?.removeAttribute('hidden');
    delete document.body.dataset.mode;
    syncDocumentTitle();
    syncEditorTabs();

    import('./aiSuggestionBox.js')
        .then((mod) => mod.syncAiSuggestionTriggers())
        .catch(() => {});

    if (getState('currentProjectId')) void restoreTmGlossaryForOpenProject();
}

/**
 * Ensures working-empty Main TM/glossary when a project is still open.
 * Does not wipe Dexie units or terms.
 */
async function restoreTmGlossaryForOpenProject() {
    if (!getState('currentProjectId')) return;
    await ensureEmptyTmGlossary();
    const { renderTmPanel } = await import('./tmPanel.js');
    const { renderGlossaryPanel } = await import('./glossaryPanel.js');
    await renderTmPanel();
    await renderGlossaryPanel();
}

/** Returns to the drop card after the wordmark. Strips a leftover ?mode=. */
export function returnToStart() {
    stripModeParam();
    applyRoute();
}

/** Reveals the app shell after bootstrapping (hides the boot splash). */
export function markAppReady() {
    document.documentElement.classList.add('app-ready');
    document.getElementById('app-boot')?.setAttribute('aria-busy', 'false');
}

/** Syncs SPA UI when the user presses browser Back/Forward. */
async function handlePopState() {
    const stateView = window.history.state?.algolocView || '';
    const screenshotRoom = document.getElementById('screenshot-room');
    if (screenshotRoom && !screenshotRoom.hidden && stateView !== 'screenshots') {
        const { closeScreenshotRoom } = await import('./screenshotRoom.js');
        closeScreenshotRoom({ fromHistory: true });
    }
    const dropZone = document.getElementById('drop-zone-container');
    const editorVisible = Boolean(dropZone && dropZone.classList.contains('is-hidden'));
    const hasOpenProject =
        editorVisible &&
        Array.isArray(getState('documentBlocks')) &&
        getState('documentBlocks').length > 0;
    if (hasOpenProject && stateView !== 'editor') {
        const { putAwayCurrentProject } = await import('./projectRecents.js');
        await putAwayCurrentProject();
    }
    stripModeParam();
    applyRoute();
}

/** Strips old mode links and shows the editor shell. */
export function initAppRouter() {
    stripModeParam();
    applyRoute();

    window.addEventListener('popstate', () => {
        void handlePopState();
    });

    initViewMenu();
}
