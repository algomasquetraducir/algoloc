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
import { initVoiceInput } from './voiceInput.js';
import { refreshShortcutDisplays } from './shortcutTooltips.js';
import { makeModalDraggable } from './interface.js';
import { initWorkspaceLandingUI } from './workspaceLanding.js';
import { t } from '../core/i18n.js';
import { hideTooltip } from './tooltip.js';
import { APP_VERSION, resolveUpdateNoticeState, markVersionSeen } from '../core/updateNotice.js';
import changelogText from '../../CHANGELOG.md?raw';

let updatePending = false;

function applyUpdateNoticeUI() {
    const changelogBtn = document.getElementById('workspace-changelog-btn');
    const versionBtn = document.getElementById('workspace-version-btn');
    const tip = updatePending && APP_VERSION
        ? t('workspace_updated_tooltip', { version: `v${APP_VERSION}` })
        : t('workspace_changelog_tooltip');

    [changelogBtn, versionBtn].forEach((btn) => {
        if (!btn) return;
        btn.classList.toggle('has-update', updatePending);
        btn.setAttribute('data-tooltip', tip);
        if (btn === versionBtn) btn.setAttribute('aria-label', tip);
    });
}

/** Reapplies localized update-notice tooltip after UI language changes. */
export function refreshUpdateNoticeLanguage() {
    applyUpdateNoticeUI();
}

function initChangelogUI() {
    const changelogModal = document.getElementById('changelogModal');
    const changelogContent = document.getElementById('changelogContent');

    updatePending = resolveUpdateNoticeState(APP_VERSION).hasUpdate;
    applyUpdateNoticeUI();

    const closeChangelog = () => changelogModal?.classList.add('hidden');

    const openChangelog = () => {
        if (changelogContent) {
            changelogContent.textContent = changelogText.trim();
        }
        changelogModal?.classList.remove('hidden');
        if (updatePending) {
            markVersionSeen(APP_VERSION);
            updatePending = false;
            applyUpdateNoticeUI();
            hideTooltip();
        }
    };

    document.getElementById('workspace-changelog-btn')?.addEventListener('click', openChangelog);
    document.getElementById('workspace-version-btn')?.addEventListener('click', openChangelog);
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
    initVoiceInput();

    makeModalDraggable(document.getElementById('changelogModal'));
    makeModalDraggable(document.getElementById('shortcutsModal'));
    makeModalDraggable(document.getElementById('settingsModal'));
    makeModalDraggable(document.getElementById('addTermModal'));
    makeModalDraggable(document.getElementById('aiSetupWizardModal'));
    initResourceWindows();
    initScreenshotRoom();
    initCharCountDialog();
}
