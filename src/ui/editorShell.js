// src/ui/editorShell.js
// Translation-mode editor shell: top bar, drop zone, search/filter chrome, side panels.

import tryExampleHtml from '../../samples/try-example.html?raw';
import { getState } from '../core/state.js';
import { loadFile, showConfirm } from '../core/fileManager.js';
import { filesFromDataTransfer, openStartFiles } from './openStartFiles.js';
import { t } from '../core/i18n.js';
import { returnToStart } from './app.js';
import { initEditorResizers } from './resizers.js';
import { initSettingsUI } from './settings.js';
import { initEditorFilterUI } from './editorFilter.js';
import { initTmPanel, renderTmPanel } from './tmPanel.js';
import { initGlossaryPanel, renderGlossaryPanel } from './glossaryPanel.js';
import { initResourceSearch, syncResourceSearchForTab } from './resourceSearch.js';
import { initQaPanel } from './qaPanel.js';
import { initAddTermModal } from './addTermModal.js';
import { initExportUI } from './export.js';
import { openShortcutsModal } from './shortcuts.js';
import { initAiPanel } from './aiPanel.js';
import { initAiSuggestionBox } from './aiSuggestionBox.js';
import { initFeedbackPanel } from './feedbackPanel.js';
import { initAiJobLockUi } from './aiJobLockUi.js';
import { initDropZoneCharacters } from './editorView.js';
import { initFormatChips } from './formatChips.js';
import { initProjectLangPairUi } from './projectLangPairUi.js';
import { initProjectRecents, putAwayCurrentProject } from './projectRecents.js';
import { closeScreenshotRoom } from './screenshotRoom.js';
import { isProjectDownloaded } from '../core/projectDownload.js';

/** Maps tab ids to their content panel element ids. */
const TAB_CONTENT_IDS = {
    'tm-glossary': 'tab-tm-glos',
    'qa': 'tab-qa',
    'ai': 'tab-ai',
    'feedback': 'tab-feedback'
};

/**
 * Switches right-pane tabs between TM/Glossary, AI, Feedback, and QA.
 * Exported so TM/glossary search can jump to this tab before focusing the field.
 * @param {'tm-glossary' | 'qa' | 'ai' | 'feedback'} tabId
 */
export function activateEditorTab(tabId) {
    const tabButtons = document.querySelectorAll('#editor-app [data-editor-tab]');

    tabButtons.forEach((button) => {
        const id = button.getAttribute('data-editor-tab');
        const isActive = id === tabId;
        button.classList.toggle('active', isActive);
        button.setAttribute('aria-selected', isActive ? 'true' : 'false');
    });

    Object.entries(TAB_CONTENT_IDS).forEach(([id, contentId]) => {
        const panel = document.getElementById(contentId);
        if (panel) panel.classList.toggle('is-hidden', id !== tabId);
    });

    if (tabId === 'tm-glossary' && getState('currentProjectId')) {
        void renderTmPanel();
        void renderGlossaryPanel();
    }
    if (tabId === 'ai') {
        import('./aiPanel.js').then((mod) => mod.refreshAiPanel()).catch(() => {});
    }
    if (tabId === 'feedback') {
        import('./feedbackPanel.js').then((mod) => mod.refreshFeedbackPanel()).catch(() => {});
    }

    syncResourceSearchForTab(tabId);
}

/**
 * Lets the View menu decide which tabs show. Falls back to Memory and glossary
 * when the active tab is hidden.
 */
export function syncEditorTabs() {
    const active = document.querySelector('#editor-app [data-editor-tab].active');
    if (!active || active.hidden) activateEditorTab('tm-glossary');

    import('./feedbackPanel.js').then((mod) => mod.syncFeedbackRowIndicators()).catch(() => {});
    import('./viewMenu.js').then((mod) => mod.applyViewChrome()).catch(() => {});
}

/** Updates replace chevron tooltip and aria-expanded from open state. */
function syncReplaceToggleTooltip() {
    const btn = document.getElementById('btn-toggle-replace');
    if (!btn) return;
    const isOpen = btn.classList.contains('open');
    const label = t(isOpen ? 'editor_sr_hide_replace' : 'editor_sr_show_replace');
    btn.setAttribute('data-tooltip', label);
    btn.setAttribute('aria-label', label);
    btn.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
}

/** Toggles the replace row inside the search/replace widget. */
function initSearchReplaceWidget() {
    const btnToggleReplace = document.getElementById('btn-toggle-replace');
    const replaceRow = document.getElementById('replace-row');

    btnToggleReplace?.addEventListener('click', () => {
        btnToggleReplace.classList.toggle('open');
        replaceRow?.classList.toggle('is-open');
        syncReplaceToggleTooltip();
    });

    syncReplaceToggleTooltip();
    document.addEventListener('algoloc-shortcuts-changed', syncReplaceToggleTooltip);
}

/** True while the screenshot room is the screen in front of the drop card. */
function screenshotRoomIsOpen() {
    const room = document.getElementById('screenshot-room');
    return room instanceof HTMLElement && !room.hidden;
}

/** Pops a pushed SPA view entry after leaving an editor project or screenshot room. */
function popViewHistoryEntry() {
    const stateView = window.history.state?.algolocView;
    if (
        (stateView === 'editor' || stateView === 'screenshots') &&
        typeof window.history?.back === 'function'
    ) {
        window.history.back();
    }
}

/** Returns to the drop card, confirming when a text file is open. */
function initBrandReturnLink() {
    document.getElementById('brand-return-link')?.addEventListener('click', (event) => {
        event.preventDefault();
        const { documentBlocks, currentProjectId } = getState();
        const hasProject = Array.isArray(documentBlocks) && documentBlocks.length > 0;

        if (hasProject) {
            const confirmKey = isProjectDownloaded(currentProjectId)
                ? 'editor_return_confirm'
                : 'editor_return_confirm_save';
            showConfirm(
                t(confirmKey),
                () => {
                    void putAwayCurrentProject().then(() => {
                        if (screenshotRoomIsOpen()) closeScreenshotRoom({ fromHistory: true });
                        returnToStart();
                        popViewHistoryEntry();
                    });
                },
                undefined,
                {
                    title: t('editor_return_confirm_title'),
                    primaryLabel: t('editor_return_confirm_button')
                }
            );
            return;
        }

        if (screenshotRoomIsOpen()) closeScreenshotRoom({ fromHistory: true });
        returnToStart();
        popViewHistoryEntry();
    });
}

/** Opens the short HTML page written for the start screen. */
async function openTryExample() {
    const file = new File([tryExampleHtml], 'example.html', { type: 'text/html' });
    await loadFile(file);
}

/**
 * Drop zone: a document opens the editor. Named screenshot pairs open the screenshot room.
 */
function initDropZone() {
    const dropZone = document.getElementById('main-drop-zone');
    const dropContainer = document.getElementById('drop-zone-container');
    const fileInput = document.getElementById('sourceFile');
    const filesPane = document.getElementById('drop-mode-files');
    const lqaPane = document.getElementById('drop-mode-lqa');
    const modePrompt = document.getElementById('drop-mode-prompt');
    const modeToggle = document.getElementById('drop-mode-toggle');

    const openFilePicker = () => fileInput?.click();
    const openScreenshotPicker = () => document.getElementById('screenshotFilesInput')?.click();

    const setDropMode = (mode) => {
        const isLqa = mode === 'lqa';
        if (dropZone) dropZone.dataset.dropMode = isLqa ? 'lqa' : 'files';
        if (filesPane) filesPane.hidden = isLqa;
        if (lqaPane) lqaPane.hidden = !isLqa;
        const promptKey = isLqa ? 'editor_drop_files_switch_prompt' : 'editor_drop_lqa_switch_prompt';
        const ctaKey = isLqa ? 'editor_drop_files_switch_cta' : 'editor_drop_lqa_switch_cta';
        if (modePrompt) {
            modePrompt.setAttribute('data-i18n', promptKey);
            modePrompt.textContent = t(promptKey);
        }
        if (modeToggle) {
            modeToggle.setAttribute('data-i18n', ctaKey);
            modeToggle.textContent = t(ctaKey);
        }
        const shotNote = document.getElementById('drop-shot-note');
        if (shotNote) {
            shotNote.hidden = true;
            shotNote.textContent = '';
        }
    };

    modeToggle?.addEventListener('click', (event) => {
        const nextMode = dropZone?.dataset.dropMode === 'lqa' ? 'files' : 'lqa';
        setDropMode(nextMode);
        if (event.detail > 0) modeToggle.blur();
    });

    const handleFile = async (fileList) => {
        await openStartFiles(fileList);
        if (fileInput) fileInput.value = '';
    };

    dropZone?.addEventListener('click', (event) => {
        if (dropZone.dataset.dropMode === 'lqa') {
            if (event.target.closest('.drop-lqa-folder-row, #drop-lqa-example-slot, .drop-lqa-pairing, button')) return;
            openScreenshotPicker();
            return;
        }
        if (event.target.closest('#drop-example-slot, .format-chip')) return;
        openFilePicker();
    });

    document.getElementById('drop-example-slot')?.addEventListener('click', (event) => {
        event.stopPropagation();
        if (event.target.closest('#drop-sample-link')) return;
        void openTryExample();
    });

    document.getElementById('drop-sample-link')?.addEventListener('click', (event) => {
        event.preventDefault();
        event.stopPropagation();
        void openTryExample();
    });

    document.getElementById('drop-zone-hero')?.addEventListener('keydown', (event) => {
        if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            openFilePicker();
        }
    });

    document.getElementById('drop-lqa-hero')?.addEventListener('keydown', (event) => {
        if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            openScreenshotPicker();
        }
    });

    const preventDefaults = (event) => {
        event.preventDefault();
        event.stopPropagation();
    };

    dropContainer?.addEventListener('dragenter', preventDefaults);
    dropContainer?.addEventListener('dragover', (event) => {
        preventDefaults(event);
        dropZone?.classList.add('drag-over');
    });
    dropContainer?.addEventListener('dragleave', (event) => {
        if (!dropContainer.contains(event.relatedTarget)) {
            dropZone?.classList.remove('drag-over');
        }
    });
    dropContainer?.addEventListener('drop', async (event) => {
        preventDefaults(event);
        dropZone?.classList.remove('drag-over');
        const files = await filesFromDataTransfer(event.dataTransfer);
        void handleFile(files);
    });
}

/** Wires File menu load action to the hidden file input. */
function initFileMenu() {
    document.getElementById('editor-load-file-btn')?.addEventListener('click', (event) => {
        event.preventDefault();
        document.getElementById('sourceFile')?.click();
    });
}

/**
 * Click-to-open editor menu dropdowns (File, Settings) and menu actions.
 * Hover-only menus are unreliable when moving the pointer to a menu item.
 */
function initEditorMenus() {
    const menuBar = document.querySelector('#editor-app .menu-bar');
    if (!menuBar) return;

    menuBar.querySelectorAll('.dropdown > .menu-btn').forEach((button) => {
        button.addEventListener('click', (event) => {
            event.preventDefault();
            event.stopPropagation();
            const dropdown = button.closest('.dropdown');
            if (!dropdown) return;

            const willOpen = !dropdown.classList.contains('is-open');
            menuBar.querySelectorAll('.dropdown.is-open').forEach((el) => el.classList.remove('is-open'));
            if (willOpen) dropdown.classList.add('is-open');
        });
    });

    document.addEventListener('click', (event) => {
        if (event.target.closest('#editor-app .menu-bar .dropdown')) return;
        menuBar.querySelectorAll('.dropdown.is-open').forEach((el) => el.classList.remove('is-open'));
    });

    const closeMenus = () => {
        menuBar.querySelectorAll('.dropdown.is-open').forEach((el) => el.classList.remove('is-open'));
    };

    document.getElementById('editor-open-shortcuts-btn')?.addEventListener('click', (event) => {
        event.preventDefault();
        event.stopPropagation();
        closeMenus();
        openShortcutsModal();
    });

    menuBar.querySelectorAll('.dropdown-content button.menu-item, .dropdown-content a:not(.menu-check-item)').forEach((item) => {
        if (item.id === 'editor-open-shortcuts-btn') return;
        item.addEventListener('click', (event) => {
            if (item.classList.contains('menu-item-disabled')) return;
            event.stopPropagation();
            closeMenus();
        });
    });
}

/** Binds right-pane tab header buttons. */
function initEditorTabs() {
    document.querySelectorAll('#editor-app [data-editor-tab]').forEach((button) => {
        button.addEventListener('click', () => {
            const tabId = button.getAttribute('data-editor-tab');
            if (tabId && TAB_CONTENT_IDS[tabId]) {
                activateEditorTab(tabId);
            }
        });
    });
}

/** Initializes the editor shell (layout chrome + segment filter widget). */
export function initEditorShell() {
    initEditorResizers();
    initSettingsUI();
    initSearchReplaceWidget();
    initEditorFilterUI();
    initTmPanel();
    initGlossaryPanel();
    initResourceSearch();
    initQaPanel();
    initAddTermModal();
    initExportUI();
    initBrandReturnLink();
    initDropZone();
    initFormatChips();
    initFileMenu();
    initEditorMenus();
    initEditorTabs();
    initAiPanel();
    initAiSuggestionBox();
    initAiJobLockUi();
    initFeedbackPanel();
    initDropZoneCharacters();
    initProjectLangPairUi();
    initProjectRecents();

    syncEditorTabs();
}
