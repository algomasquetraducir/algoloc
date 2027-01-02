// src/ui/interface.js

import { getState, setState, resetProjectState } from '../core/state.js';
import {
    t,
    updateUIStrings,
    getAvailableLocales,
    getResolvedLangCode
} from '../core/i18n.js';
import { saveUiLanguage } from '../core/localePrefs.js';
import { getListPickerRoot, setListPickerOptions } from './listPicker.js';
import { syncDocumentTitle } from './pageTitle.js';
import { loadFile } from '../core/fileManager.js';
import { renderTranslations } from './editor.js';

/**
 * Updates the disabled/enabled state of top menu buttons based on current project loaded.
 * Also hides the drop zone visual once a document is loaded (it's only useful
 * as a call-to-action when no document is open).
 *
 * Bug history: this used to only toggle the `hidden` class on the save
 * button, leaving the `disabled` attribute set from setInitialEmptyState().
 * The button would be visible but its click handler would not fire because
 * disabled buttons ignore clicks. Fix: also toggle the `disabled` attribute
 * so the click handler is re-enabled the moment a file is loaded.
 */
export function updateSaveButtonsState() {
    const { documentBlocks } = getState();
    const hasEntries = documentBlocks.length > 0;

    const saveBtn = document.getElementById('saveBtn');
    const saveMenuItem = document.getElementById('saveFileBtn');
    const dropZoneVisual = document.getElementById('dropZoneVisual');

    if (saveBtn) {
        saveBtn.classList.toggle('hidden', !hasEntries);
        if (hasEntries) {
            saveBtn.removeAttribute('disabled');
        } else {
            saveBtn.setAttribute('disabled', 'disabled');
        }
    }
    if (saveMenuItem) saveMenuItem.classList.toggle('disabled-link', !hasEntries);
    if (dropZoneVisual) dropZoneVisual.classList.toggle('is-collapsed', hasEntries);
}

/**
 * Updates the visual styling of top utility buttons (Terminology, TM, AI) if their sidebars are open.
 */
export function updateUtilityButtonStates() {
    const terminologySidebar = document.getElementById('terminologySidebar');
    const tmSidebar = document.getElementById('translationMemorySidebar');
    const aiSidebar = document.getElementById('aiSidebar');

    const terminologyBtn = document.getElementById('terminologyBtn');
    const tmBtn = document.getElementById('tmBtn');
    const aiBtn = document.getElementById('aiBtn');

    if (terminologyBtn && terminologySidebar) {
        terminologyBtn.classList.toggle('utility-btn-active', terminologySidebar.classList.contains('show-sidebar'));
    }
    if (tmBtn && tmSidebar) {
        tmBtn.classList.toggle('utility-btn-active', tmSidebar.classList.contains('show-sidebar'));
    }
    if (aiBtn && aiSidebar) {
        aiBtn.classList.toggle('utility-btn-active', aiSidebar.classList.contains('show-sidebar'));
    }
}

/**
 * Dynamically adjusts the main central column padding when sidebars are opened.
 */
export function updateMainContentOffset() {
    const terminologySidebar = document.getElementById('terminologySidebar');
    const translationMemorySidebar = document.getElementById('translationMemorySidebar');
    const aiSidebar = document.getElementById('aiSidebar');
    const centralColumn = document.getElementById('central-column');
    
    if (!centralColumn) return;

    const isTerminologyOpen = terminologySidebar && terminologySidebar.classList.contains('show-sidebar');
    const isTranslationMemoryOpen = translationMemorySidebar && translationMemorySidebar.classList.contains('show-sidebar');
    const isAiOpen = aiSidebar && aiSidebar.classList.contains('show-sidebar');
                
    centralColumn.classList.remove('left-sidebar-active', 'right-sidebar-active');

    if (isTerminologyOpen) {
        centralColumn.classList.add('left-sidebar-active');
        document.documentElement.style.setProperty('--terminology-sidebar-width', terminologySidebar.offsetWidth + 'px');
    }
    if (isTranslationMemoryOpen || isAiOpen) {
        centralColumn.classList.add('right-sidebar-active');
        const width = isTranslationMemoryOpen ? translationMemorySidebar.offsetWidth : aiSidebar.offsetWidth;
        document.documentElement.style.setProperty('--translation-memory-sidebar-width', width + 'px');
    }
}

/**
 * Initializes generic drag and drop functionality for the main drop area.
 */
export function initDragAndDrop() {
    const dropArea = document.getElementById('dropArea');
    const dropZoneVisual = document.getElementById('dropZoneVisual');
    if (!dropArea) return;

    dropArea.addEventListener('dragover', (event) => {
        event.preventDefault();
        event.stopPropagation();
        dropArea.classList.add('border-red-500');
    });

    dropArea.addEventListener('dragleave', (event) => {
        event.preventDefault();
        event.stopPropagation();
        if (!dropArea.contains(event.relatedTarget)) {
            dropArea.classList.remove('border-red-500');
        }
    });

    if (dropZoneVisual) {
        dropZoneVisual.addEventListener('click', () => {
            document.getElementById('sourceFile')?.click();
        });
    }

    dropArea.addEventListener('drop', async (event) => {
        event.preventDefault();
        event.stopPropagation();
        dropArea.classList.remove('border-red-500');

        const files = event.dataTransfer.files;
        if (files.length > 0) {
            await loadFile(files[0]);
        }
    });
}

/**
 * Makes modal windows draggable by their header.
 * @param {HTMLElement} modalElement 
 */
/**
 * Initializes drag-to-resize for all sidebar panels using their .resizer handles.
 */
export function initSidebarResizers() {
    document.querySelectorAll('.terminology-sidebar, .translation-memory-sidebar, .ai-sidebar').forEach(sidebar => {
        const isLeftSidebar = sidebar.classList.contains('terminology-sidebar');
        const minWidth = 260;
        const maxWidth = window.innerWidth * 0.8;

        sidebar.querySelectorAll('.resizer').forEach(handle => {
            handle.addEventListener('mousedown', (e) => {
                e.preventDefault();
                e.stopPropagation();

                const startX = e.clientX;
                const startY = e.clientY;
                const startWidth = sidebar.offsetWidth;
                const startHeight = sidebar.offsetHeight;
                const cursor = getComputedStyle(handle).cursor;
                const isHorizontal = cursor.includes('ew-resize') || cursor.includes('nesw') || cursor.includes('nwse');
                const isVertical = cursor.includes('ns-resize') || cursor.includes('nesw') || cursor.includes('nwse');

                function onMouseMove(ev) {
                    const dx = ev.clientX - startX;
                    const dy = ev.clientY - startY;

                    if (isHorizontal) {
                        let newWidth;
                        if (isLeftSidebar) {
                            // Left sidebar: drag right edge (dx adds to width)
                            newWidth = Math.min(maxWidth, Math.max(minWidth, startWidth + dx));
                        } else {
                            // Right sidebar: drag left edge (-dx adds to width)
                            newWidth = Math.min(maxWidth, Math.max(minWidth, startWidth - dx));
                        }
                        sidebar.style.width = newWidth + 'px';
                    }

                    if (isVertical) {
                        const newHeight = Math.min(window.innerHeight * 0.9, Math.max(200, startHeight + dy));
                        sidebar.style.height = newHeight + 'px';
                    }

                    updateMainContentOffset();
                }

                function onMouseUp() {
                    document.removeEventListener('mousemove', onMouseMove);
                    document.removeEventListener('mouseup', onMouseUp);
                    document.body.style.cursor = '';
                    document.body.style.userSelect = '';
                }

                document.body.style.cursor = cursor;
                document.body.style.userSelect = 'none';
                document.addEventListener('mousemove', onMouseMove);
                document.addEventListener('mouseup', onMouseUp);
            });
        });
    });
}

export function makeModalDraggable(modalElement) {
    if (!modalElement) return;

    const handle = modalElement.querySelector('h2'); 
    const content = modalElement.querySelector('.modal-content');
    let pos1 = 0, pos2 = 0, pos3 = 0, pos4 = 0;

    if (handle && content) {
        handle.style.cursor = 'move';
        handle.onmousedown = dragMouseDown;
    }

    function dragMouseDown(e) {
        e = e || window.event;
        e.preventDefault();
        pos3 = e.clientX;
        pos4 = e.clientY;
        document.onmouseup = closeDragElement;
        document.onmousemove = elementDrag;
    }

    function elementDrag(e) {
        e = e || window.event;
        e.preventDefault();
        pos1 = pos3 - e.clientX;
        pos2 = pos4 - e.clientY;
        pos3 = e.clientX;
        pos4 = e.clientY;
        content.style.top = (content.offsetTop - pos2) + "px";
        content.style.left = (content.offsetLeft - pos1) + "px";
    }

    function closeDragElement() {
        document.onmouseup = null;
        document.onmousemove = null;
    }
}

/**
 * Populates header and Settings UI language pickers from discovered + custom locales.
 * @param {string} [selectedId]
 */
export function syncLanguagePickers(selectedId) {
    const active = selectedId || getState('currentLanguage') || 'en';
    const options = getAvailableLocales().map((loc) => ({
        value: loc.id,
        label: loc.isCustom
            ? t('settings_custom_locale_option_badge', { name: loc.name })
            : loc.name
    }));

    ['ui-language-selector', 'settingsUiLanguage'].forEach((elId) => {
        const host = document.getElementById(elId);
        if (!host) return;
        const root = getListPickerRoot(host);
        if (root) {
            setListPickerOptions(root, options);
            root.value = active;
        } else if (host.tagName === 'SELECT') {
            host.innerHTML = '';
            options.forEach((opt) => {
                const optionEl = document.createElement('option');
                optionEl.value = opt.value;
                optionEl.textContent = opt.label;
                host.appendChild(optionEl);
            });
            host.value = active;
        }
    });
}

/**
 * Changes the global UI language and re-renders text.
 * @param {string} lang - Built-in locale code (e.g. 'en', 'es') or 'custom'.
 */
export function setLanguage(lang) {
    const available = getAvailableLocales();
    const match = available.find((loc) => loc.id === lang) || available[0];
    const resolvedId = match ? match.id : 'en';

    setState({ currentLanguage: resolvedId });
    saveUiLanguage(resolvedId);
    document.documentElement.lang = getResolvedLangCode(resolvedId);

    syncLanguagePickers(resolvedId);

    const langEnBtn = document.getElementById('langEnBtn');
    const langEsBtn = document.getElementById('langEsBtn');
    
    if (langEnBtn && langEsBtn) {
        langEnBtn.classList.remove('active-lang');
        langEsBtn.classList.remove('active-lang');
        langEnBtn.style.backgroundColor = 'var(--color-medium-gray)';
        langEnBtn.style.color = 'var(--color-dark)';
        langEsBtn.style.backgroundColor = 'var(--color-medium-gray)';
        langEsBtn.style.color = 'var(--color-dark)';

        if (resolvedId === 'en') {
            langEnBtn.classList.add('active-lang');
            langEnBtn.style.backgroundColor = 'var(--color-dark)';
            langEnBtn.style.color = 'var(--color-white)';
        } else {
            langEsBtn.classList.add('active-lang');
            langEsBtn.style.backgroundColor = 'var(--color-dark)';
            langEsBtn.style.color = 'var(--color-white)';
        }
    }

    updateUIStrings();
    syncDocumentTitle();
    import('./stats.js').then((mod) => mod.updateStatsDisplay()).catch(() => {});
    import('./settings.js')
        .then((mod) => {
            mod.refreshSettingsCustomLocaleStatus();
            mod.refreshSettingsModalLanguage();
        })
        .catch(() => {});
    import('./screenshotRoom.js').then((mod) => mod.refreshScreenshotLanguage()).catch(() => {});
    import('./appInit.js').then((mod) => mod.refreshUpdateNoticeLanguage()).catch(() => {});
    import('./charCountDialog.js').then((mod) => mod.refreshCharCountCopy()).catch(() => {});
    import('./shortcutTooltips.js').then((mod) => mod.refreshShortcutDisplays()).catch(() => {});
    // Re-render complex components if necessary
    const { documentBlocks } = getState();
    const rendered = documentBlocks && documentBlocks.length > 0 ? renderTranslations() : null;
    import('./editorFilter.js').then((mod) => mod.refreshViewFilterOptions()).catch(() => {});
    Promise.resolve(rendered)
        .catch(() => {})
        .finally(() => {
            Promise.all([
                import('./qaPanel.js'),
                import('../core/qaState.js')
            ])
                .then(([qaMod, qaStateMod]) => {
                    qaMod.refreshQaPanelLanguage();
                    if (qaStateMod.hasQaRun()) {
                        return qaMod.runQaChecksFull();
                    }
                    return undefined;
                })
                .catch(() => {});
            import('./tmPanel.js').then((mod) => mod.renderTmPanel()).catch(() => {});
            import('./glossaryPanel.js').then((mod) => mod.renderGlossaryPanel()).catch(() => {});
            import('./aiPanel.js').then((mod) => mod.refreshAiPanel()).catch(() => {});
        });
    import('./projectRecents.js').then((mod) => mod.renderProjectRecents()).catch(() => {});
    import('./stats.js').then((mod) => mod.updateStatsDisplay()).catch(() => {});
    import('./fileSwitcher.js').then((mod) => {
        mod.refreshFileSwitcher?.();
        mod.renderEndOfFileBar?.();
    }).catch(() => {});
    import('./export.js').then((mod) => mod.updateExportMenuState?.()).catch(() => {});
    import('./editorFilter.js').then((mod) => mod.applyEditorFilters?.()).catch(() => {});
    import('./projectLangPairUi.js').then((mod) => mod.refreshDropLangAria()).catch(() => {});
    import('./resourceWindow.js').then((mod) => mod.refreshResourceWindowLanguage()).catch(() => {});
    document.dispatchEvent(new CustomEvent('algoloc-language-changed', { detail: { lang: resolvedId } }));
}