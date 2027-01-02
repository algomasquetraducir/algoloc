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
 * Makes modal windows draggable by their header.
 * @param {HTMLElement} modalElement 
 */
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