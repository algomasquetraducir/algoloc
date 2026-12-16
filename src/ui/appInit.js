// src/ui/appInit.js
import { populateIsoLanguagesDatalist } from '../data/isoLanguages.js';
import { initShortcutsUI } from './shortcuts.js';
import { initEditorShell } from './editorShell.js';
import { initAddTermModal } from './addTermModal.js';
import { initResourceWindows } from './resourceWindow.js';
import { initScreenshotRoom } from './screenshotRoom.js';
import { initCharCountDialog } from './charCountDialog.js';
import { initToast } from './toast.js';
import { initTooltip } from './tooltip.js';
import { initGlossaryTooltip } from './glossaryTooltip.js';
import { initModalFocusTrap } from './modalFocus.js';
import { refreshShortcutDisplays } from './shortcutTooltips.js';
import { makeModalDraggable } from './interface.js';
import { initWorkspaceLandingUI } from './workspaceLanding.js';
import changelogText from '../../CHANGELOG.md?raw';

function initChangelogUI() {
    const changelogModal = document.getElementById('changelogModal');
    const changelogContent = document.getElementById('changelogContent');

    const closeChangelog = () => changelogModal?.classList.add('hidden');

    const openChangelog = () => {
        if (changelogContent) {
            changelogContent.textContent = changelogText.trim();
        }
        changelogModal?.classList.remove('hidden');
    };

    document.getElementById('workspace-changelog-btn')?.addEventListener('click', openChangelog);
    document.getElementById('editor-changelog-btn')?.addEventListener('click', (event) => {
        event.preventDefault();
        openChangelog();
    });

    document.getElementById('changelogCloseBtn')?.addEventListener('click', closeChangelog);

    document.addEventListener('keydown', (event) => {
        if (event.key !== 'Escape') return;
        if (!changelogModal || changelogModal.classList.contains('hidden')) return;
        event.preventDefault();
        closeChangelog();
    });
}

/** Initializes all secondary UI modules after core bootstrapping. */
export async function initAppUI() {
    populateIsoLanguagesDatalist();
    initEditorShell();
    initShortcutsUI();
    document.addEventListener('algoloc-shortcuts-changed', () => {
        refreshShortcutDisplays();
    });
    refreshShortcutDisplays();
    initChangelogUI();
    initWorkspaceLandingUI();
    initToast();
    initTooltip();
    initGlossaryTooltip();
    initModalFocusTrap();

    makeModalDraggable(document.getElementById('changelogModal'));
    makeModalDraggable(document.getElementById('shortcutsModal'));
    makeModalDraggable(document.getElementById('settingsModal'));
    makeModalDraggable(document.getElementById('addTermModal'));
    makeModalDraggable(document.getElementById('aiSetupWizardModal'));
    initResourceWindows();
    initScreenshotRoom();
    initCharCountDialog();
}
