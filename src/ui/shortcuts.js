// src/ui/shortcuts.js
import { getState } from '../core/state.js';
import { t } from '../core/i18n.js';
import { showMessage, showConfirm } from '../core/fileManager.js';
import { isCurrentAiJobLocked } from '../core/ai/aiJobLockStore.js';
import { setInlineNotice } from './inlineNotice.js';
import {
    goToNextTranslation,
    goToPreviousTranslation,
    setTranslationEditableState,
    getCurrentFocusedSegment,
    toggleSegmentCommentOnActiveRow,
    copySourceToTarget,
    getSegmentRowForEditorAction
} from './editor.js';
import { insertIntoActiveSegment } from './segmentInsert.js';
import { insertTmMatchTarget } from './tmPanel.js';
import { handlePropagateButtonClick } from './autoPropagation.js';
import { focusEditorFilterInput } from './editorFilter.js';
import { focusTmGlossarySearch } from './resourceSearch.js';
import { readSelectedTermFromEditor } from '../core/editorSelection.js';
import {
    SHORTCUT_STORAGE_KEY,
    LEGACY_SHORTCUT_STORAGE_KEY,
    defaultShortcutConfig,
    formatShortcut,
    formatFixedShortcut,
    shortcutEventMatches,
    detectShortcutConflicts,
    mergeShortcutConfig,
    getShortcutsByCategory,
    bindingFromKeyboardEvent,
    usesCommandKeyOnCatAction,
    bindingNeedsModifier,
    isGlobalShortcutEvent,
    fixedShortcutReference,
    shortcutSectionKeys,
    isMacPlatform,
    getShortcutLabelKey
} from '../core/shortcutRegistry.js';

/** @type {Record<string, import('../core/shortcutRegistry.js').ShortcutBinding>} */
let shortcutConfig = {};
/** @type {Record<string, import('../core/shortcutRegistry.js').ShortcutBinding>} */
let tempShortcutConfig = {};

/** @type {string|null} */
let recordingAction = null;
/** @type {(() => void)|null} */
let recordingKeyHandler = null;
let globalShortcutsPaused = false;

/** Config snapshot when the shortcuts modal was opened or last saved in this session. */
let shortcutsModalBaseline = {};

function shortcutsConfigsEqual(a, b) {
    return JSON.stringify(a) === JSON.stringify(b);
}

function hasUnsavedShortcutEdits() {
    return !shortcutsConfigsEqual(tempShortcutConfig, shortcutsModalBaseline);
}

function discardShortcutEditsAndClose() {
    tempShortcutConfig = JSON.parse(JSON.stringify(shortcutsModalBaseline));
    shortcutConfig = JSON.parse(JSON.stringify(shortcutsModalBaseline));
    notifyShortcutsChanged();
    closeShortcutsModal();
}

function requestCloseShortcutsModal() {
    if (!hasUnsavedShortcutEdits()) {
        closeShortcutsModal();
        return;
    }

    showConfirm(
        t('shortcuts_discard_confirm'),
        () => {
            saveShortcutsFromModal({ closeAfterSave: true });
        },
        () => {
            discardShortcutEditsAndClose();
        },
        {
            primaryLabel: t('save_button'),
            secondaryLabel: t('dont_save_button')
        }
    );
}

function notifyShortcutsChanged() {
    document.dispatchEvent(new CustomEvent('algoloc-shortcuts-changed'));
}

/** @returns {Record<string, import('../core/shortcutRegistry.js').ShortcutBinding>} */
export function getShortcutConfig() {
    return shortcutConfig;
}

/**
 * @param {string} action
 * @returns {string}
 */
export function getFormattedShortcut(action) {
    const binding = shortcutConfig[action];
    if (!binding) return '';
    return formatShortcut(binding);
}

/** Loads saved shortcuts from localStorage, falling back to defaults. */
export function loadShortcuts() {
    let savedShortcuts = localStorage.getItem(SHORTCUT_STORAGE_KEY);
    if (!savedShortcuts) {
        savedShortcuts = localStorage.getItem(LEGACY_SHORTCUT_STORAGE_KEY);
        if (savedShortcuts) {
            localStorage.setItem(SHORTCUT_STORAGE_KEY, savedShortcuts);
            localStorage.removeItem(LEGACY_SHORTCUT_STORAGE_KEY);
        }
    }

    shortcutConfig = mergeShortcutConfig(savedShortcuts);
}

/** Opens the keyboard shortcuts modal. */
export function openShortcutsModal() {
    stopRecording();
    shortcutsModalBaseline = JSON.parse(JSON.stringify(shortcutConfig));
    tempShortcutConfig = JSON.parse(JSON.stringify(shortcutConfig));
    renderShortcutsUI();
    document.getElementById('shortcutsModal')?.classList.remove('hidden');
}

function updateShortcutsModalChrome() {
    const dirty = hasUnsavedShortcutEdits();
    const badge = document.getElementById('shortcutsUnsavedBadge');
    const saveBtn = document.getElementById('saveShortcutsBtn');

    if (badge) {
        badge.textContent = t('shortcuts_unsaved_hint');
        badge.classList.toggle('is-hidden', !dirty);
    }

    if (saveBtn) {
        saveBtn.disabled = !dirty;
    }
}

function closeShortcutsModal() {
    stopRecording();
    document.getElementById('shortcutsModal')?.classList.add('hidden');
}

function applyLiveShortcutPreview(config) {
    shortcutConfig = JSON.parse(JSON.stringify(config));
    notifyShortcutsChanged();
}

function setRecordingBannerVisible(visible) {
    const banner = document.getElementById('shortcutsRecordingBanner');
    const slot = document.querySelector('.shortcuts-modal-feedback');
    if (!banner) return;
    banner.classList.toggle('is-hidden', !visible);
    banner.setAttribute('aria-hidden', visible ? 'false' : 'true');
    slot?.classList.toggle('is-active', visible);
}

function stopRecording() {
    if (recordingKeyHandler) {
        document.removeEventListener('keydown', recordingKeyHandler, true);
        recordingKeyHandler = null;
    }

    if (recordingAction) {
        const row = document.querySelector(`.shortcuts-row[data-action="${recordingAction}"]`);
        row?.classList.remove('is-recording');
        const warning = row?.querySelector('.shortcut-mac-warning');
        warning?.classList.add('is-hidden');
    }

    recordingAction = null;
    globalShortcutsPaused = false;
    setRecordingBannerVisible(false);
    setInlineNotice(document.querySelector('#shortcutsModal .shortcuts-modal-content'), '');
    document.querySelectorAll('.shortcuts-row .shortcut-edit-btn').forEach((btn) => {
        btn.disabled = false;
    });
}

/**
 * @param {string} action
 */
function startRecording(action) {
    stopRecording();
    recordingAction = action;
    globalShortcutsPaused = true;

    const row = document.querySelector(`.shortcuts-row[data-action="${action}"]`);
    if (!row) return;

    row.classList.add('is-recording');
    const display = row.querySelector('.shortcut-key-display');
    if (display) {
        display.textContent = t('shortcuts_press_keys');
        display.classList.add('is-listening');
    }

    const editBtn = row.querySelector('.shortcut-edit-btn');
    if (editBtn) {
        editBtn.textContent = t('shortcuts_recording_cancel');
        editBtn.setAttribute('data-mode', 'cancel');
    }

    document.querySelectorAll('.shortcuts-row .shortcut-edit-btn').forEach((btn) => {
        if (btn !== editBtn) btn.disabled = true;
    });

    setRecordingBannerVisible(true);

    recordingKeyHandler = (event) => {
        event.preventDefault();
        event.stopPropagation();

        if (event.key === 'Escape') {
            stopRecording();
            renderShortcutsUI();
            return;
        }

        const binding = bindingFromKeyboardEvent(event);
        if (!binding) {
            if (display) display.textContent = t('shortcuts_press_keys');
            return;
        }

        if (bindingNeedsModifier(binding)) {
            setInlineNotice(
                document.querySelector('#shortcutsModal .shortcuts-modal-content'),
                t('shortcuts_needs_modifier')
            );
            return;
        }

        tempShortcutConfig[action] = binding;

        if (usesCommandKeyOnCatAction(binding)) {
            const warning = row.querySelector('.shortcut-mac-warning');
            warning?.classList.remove('is-hidden');
        }

        if (display) {
            display.textContent = formatShortcut(binding);
            display.classList.remove('is-listening');
            display.classList.add('is-captured');
            window.setTimeout(() => display.classList.remove('is-captured'), 300);
        }

        stopRecording();
        renderShortcutsUI();
    };

    document.addEventListener('keydown', recordingKeyHandler, true);
}

function buildShortcutRow(action) {
    const config = tempShortcutConfig[action];
    const row = document.createElement('div');
    row.className = 'shortcuts-row';
    row.dataset.action = action;

    const label = document.createElement('span');
    label.className = 'shortcuts-row-label';
    label.textContent = t(getShortcutLabelKey(action)) || action;

    const controls = document.createElement('div');
    controls.className = 'shortcuts-row-controls';

    const display = document.createElement('span');
    display.className = 'shortcut-key-display';
    display.textContent = formatShortcut(config);
    display.setAttribute('aria-live', 'polite');

    const warning = document.createElement('span');
    warning.className = 'shortcut-mac-warning is-hidden';
    warning.textContent = t('shortcuts_mac_cmd_warning');

    const editBtn = document.createElement('button');
    editBtn.type = 'button';
    editBtn.className = 'shortcut-edit-btn btn-modal-secondary';
    editBtn.textContent = t('edit_shortcut_btn');
    editBtn.dataset.action = action;
    editBtn.addEventListener('click', () => {
        if (editBtn.getAttribute('data-mode') === 'cancel') {
            stopRecording();
            renderShortcutsUI();
            return;
        }
        startRecording(action);
    });

    controls.appendChild(display);
    controls.appendChild(warning);
    controls.appendChild(editBtn);
    row.appendChild(label);
    row.appendChild(controls);
    return row;
}

/** Renders the shortcuts editor modal content. */
function renderShortcutsUI() {
    const shortcutsEditor = document.getElementById('shortcutsEditor');
    if (!shortcutsEditor) return;

    shortcutsEditor.innerHTML = '';

    const isTouchOnly = Boolean(window.matchMedia?.('(hover: none) and (pointer: coarse)').matches);

    if (isMacPlatform() && !isTouchOnly) {
        const platformBadge = document.createElement('p');
        platformBadge.className = 'shortcuts-platform-hint';
        platformBadge.textContent = t('shortcuts_platform_mac_hint');
        shortcutsEditor.appendChild(platformBadge);
    }

    if (isTouchOnly) {
        const touchHint = document.createElement('p');
        touchHint.className = 'shortcuts-platform-hint';
        touchHint.textContent = t('shortcuts_touch_hint');
        shortcutsEditor.appendChild(touchHint);
    }

    getShortcutsByCategory().forEach(({ category, actions }) => {
        const section = document.createElement('section');
        section.className = 'shortcuts-section';

        const heading = document.createElement('h3');
        heading.className = 'shortcuts-section-title';
        heading.textContent = t(shortcutSectionKeys[category]);
        section.appendChild(heading);

        if (category === 'validation') {
            const callout = document.createElement('p');
            callout.className = 'shortcuts-validation-callout';
            callout.textContent = t('shortcuts_validate_callout', {
                shortcut: formatShortcut(tempShortcutConfig.validateAndNext)
            });
            section.appendChild(callout);
        }

        actions.forEach((action) => {
            section.appendChild(buildShortcutRow(action));
        });

        shortcutsEditor.appendChild(section);
    });

    const refSection = document.createElement('section');
    refSection.className = 'shortcuts-section shortcuts-section-reference';

    const refHeading = document.createElement('h3');
    refHeading.className = 'shortcuts-section-title';
    refHeading.textContent = t('shortcuts_section_reference');
    refSection.appendChild(refHeading);

    const refHint = document.createElement('p');
    refHint.className = 'shortcuts-reference-hint';
    refHint.textContent = isMacPlatform() && !isTouchOnly
        ? t('shortcuts_reference_mac_hint')
        : t('shortcuts_reference_hint');
    refSection.appendChild(refHint);

    fixedShortcutReference.forEach(({ labelKey, bindingKey }) => {
        const row = document.createElement('div');
        row.className = 'shortcuts-row shortcuts-row-readonly';

        const label = document.createElement('span');
        label.className = 'shortcuts-row-label';
        label.textContent = t(labelKey);

        const display = document.createElement('span');
        display.className = 'shortcut-key-display';
        display.textContent = formatFixedShortcut(bindingKey);

        row.appendChild(label);
        row.appendChild(display);
        refSection.appendChild(row);
    });

    shortcutsEditor.appendChild(refSection);
    updateShortcutsModalChrome();
}

function getCurrentFocusedIndex() {
    return getCurrentFocusedSegment();
}

function canOpenGlossaryAddTerm() {
    const headerArea = document.getElementById('editor-header-area');
    if (!headerArea || headerArea.classList.contains('is-hidden')) return false;
    if (document.getElementById('editor-app')?.classList.contains('screenshot-room-open')) return false;
    if (isBlockingModalOpen()) return false;
    return true;
}

function triggerAddGlossaryTermShortcut() {
    if (!canOpenGlossaryAddTerm()) return false;
    const selection = readSelectedTermFromEditor();
    const prefill = {
        source: selection.side === 'source' ? selection.text : '',
        target: selection.side === 'target' ? selection.text : ''
    };
    void import('./glossaryPanel.js').then((mod) => mod.openGlossaryAddTermModal(prefill));
    return true;
}

async function handleShortcutAction(action) {
    if (action === 'focusEditorFilter') {
        focusEditorFilterInput();
        return;
    }

    if (action === 'focusTmGlossarySearch') {
        await focusTmGlossarySearch();
        return;
    }

    if (action === 'addGlossaryTerm') {
        triggerAddGlossaryTermShortcut();
        return;
    }

    if (action === 'copyOriginal') {
        if (isCurrentAiJobLocked()) return;
        const row = getSegmentRowForEditorAction();
        if (row) await copySourceToTarget(row);
        return;
    }

    if (action === 'propagateRepeats') {
        if (isCurrentAiJobLocked()) return;
        const row = getSegmentRowForEditorAction();
        if (row && !row.querySelector('.status-propagate-btn[disabled]')) {
            await handlePropagateButtonClick(row);
        }
        return;
    }

    if (action === 'toggleSegmentComment') {
        toggleSegmentCommentOnActiveRow();
        return;
    }

    if (action === 'addFeedback') {
        import('./feedbackPanel.js').then((mod) => mod.openFeedbackFormForActiveSegment());
        return;
    }

    if (action === 'aiTranslateSegment') {
        const row = getSegmentRowForEditorAction();
        if (row) {
            const { refreshAiPanelForSegment } = await import('./aiPanel.js');
            refreshAiPanelForSegment(row.dataset.sourcePlain || '', {
                blockId: Number(row.dataset.blockId),
                sentenceIndex: Number(row.dataset.sentenceIndex),
                segmentId: Number(row.dataset.segmentId),
                validated: row.dataset.validated === 'true'
            });
            const { translateActiveSegmentWithAi } = await import('./aiSuggestionBox.js');
            await translateActiveSegmentWithAi();
        }
        return;
    }

    if (action.startsWith('applyAiCandidate')) {
        const index = parseInt(action.slice(-1), 10) - 1;
        if (!Number.isFinite(index) || index < 0) return;
        const { applyAiCandidateAtIndex } = await import('./aiSuggestionBox.js');
        await applyAiCandidateAtIndex(index);
        return;
    }

    if (action === 'toggleVoiceInput') {
        const { toggleVoiceInputForActiveSegment } = await import('./voiceInput.js');
        await toggleVoiceInputForActiveSegment();
        return;
    }

    if (action === 'togglePreview') {
        const { togglePreviewDrawer } = await import('./previewPanel.js');
        togglePreviewDrawer();
        return;
    }

    if (action === 'prevFile' || action === 'nextFile') {
        const { switchToAdjacentFile } = await import('./fileSwitcher.js');
        await switchToAdjacentFile(action === 'prevFile' ? -1 : 1);
        return;
    }

    const currentFocused = getCurrentFocusedIndex();
    if (!currentFocused) return;

    if (action.startsWith('insertTMMatch') || action.startsWith('insertGlossaryTerm')) {
        const isTM = action.startsWith('insertTMMatch');
        const items = isTM ? getState('currentTMLatestSearchResults') : getState('currentGlossaryLatestResults');
        const index = parseInt(action.slice(-1), 10) - 1;

        if (items.length > index) {
            const itemToInsert = items[index];
            if (isTM) {
                insertTmMatchTarget(itemToInsert.tgtText, itemToInsert.srcText);
            } else {
                insertIntoActiveSegment(itemToInsert.tgtTerm, { mode: 'insert' });
            }
        } else {
            showMessage(t(isTM ? 'tm_no_match_found' : 'glossary_no_match_found'));
        }
        return;
    }

    switch (action) {
        case 'validateAndNext':
            if (isCurrentAiJobLocked()) break;
            if (currentFocused) {
                await setTranslationEditableState(currentFocused.entryIndex, currentFocused.segmentIndex, false);
                goToNextTranslation(currentFocused.entryIndex, currentFocused.segmentIndex, {
                    skipValidated: true
                });
            }
            break;
        case 'nextSegment':
            if (currentFocused) goToNextTranslation(currentFocused.entryIndex, currentFocused.segmentIndex);
            break;
        case 'prevSegment':
            if (currentFocused) goToPreviousTranslation(currentFocused.entryIndex, currentFocused.segmentIndex);
            break;
        default:
            break;
    }
}

function isBlockingModalOpen() {
    const modalIds = [
        'shortcutsModal',
        'messageBox',
        'saveProjectModal',
        'addTermModal',
        'settingsModal',
        'textInputModal',
        'changelogModal',
        'aboutModal',
        'charCountModal',
        'lmStudioModal',
        'sheetColumnModal',
        'batchPreviewModal',
        'batchRewriteModal',
        'projectStatsModal',
        'pseudoExportModal'
    ];
    return modalIds.some((id) => !document.getElementById(id)?.classList.contains('hidden'));
}

/**
 * @param {KeyboardEvent} event
 * @param {Element|null} activeElement
 * @returns {boolean}
 */
function shouldHandleGlobalShortcut(event, activeElement) {
    if (globalShortcutsPaused) return false;
    if (activeElement?.closest('[data-note-input]')) return false;

    const inFilterInput = activeElement?.matches?.('#editor-search-input, #editor-replace-input');
    if (inFilterInput && !isGlobalShortcutEvent(event)) return false;

    if (isBlockingModalOpen() && activeElement?.closest('.modal')) return false;

    return true;
}

function saveShortcutsFromModal({ closeAfterSave = false } = {}) {
    if (!hasUnsavedShortcutEdits()) {
        if (closeAfterSave) closeShortcutsModal();
        return true;
    }

    const conflicts = detectShortcutConflicts(tempShortcutConfig);
    if (conflicts.length > 0) {
        const labels = conflicts[0].actions.map((action) => t(getShortcutLabelKey(action))).join(', ');
        setInlineNotice(
            document.querySelector('#shortcutsModal .shortcuts-modal-content'),
            t('shortcuts_conflict_error', { actions: labels })
        );
        return false;
    }

    shortcutConfig = JSON.parse(JSON.stringify(tempShortcutConfig));
    localStorage.setItem(SHORTCUT_STORAGE_KEY, JSON.stringify(shortcutConfig));
    shortcutsModalBaseline = JSON.parse(JSON.stringify(shortcutConfig));
    notifyShortcutsChanged();
    updateShortcutsModalChrome();
    if (closeAfterSave) closeShortcutsModal();
    return true;
}

/** Wires shortcut editor UI and global keydown listener. */
export function initShortcutsUI() {
    loadShortcuts();

    document.getElementById('shortcutsDismissBtn')?.addEventListener('click', requestCloseShortcutsModal);

    document.getElementById('saveShortcutsBtn')?.addEventListener('click', saveShortcutsFromModal);

    document.getElementById('resetShortcutsBtn')?.addEventListener('click', () => {
        if (shortcutsConfigsEqual(tempShortcutConfig, defaultShortcutConfig)) {
            return;
        }
        tempShortcutConfig = JSON.parse(JSON.stringify(defaultShortcutConfig));
        applyLiveShortcutPreview(tempShortcutConfig);
        stopRecording();
        renderShortcutsUI();
    });

    document.getElementById('exportShortcutsBtn')?.addEventListener('click', () => {
        const blob = new Blob([JSON.stringify(shortcutConfig, null, 2)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const anchor = document.createElement('a');
        anchor.href = url;
        anchor.download = 'algoloc_shortcuts.json';
        document.body.appendChild(anchor);
        anchor.click();
        document.body.removeChild(anchor);
        URL.revokeObjectURL(url);
    });

    document.getElementById('importShortcutsBtn')?.addEventListener('click', () => {
        document.getElementById('importShortcutsInput')?.click();
    });

    document.getElementById('importShortcutsInput')?.addEventListener('change', (event) => {
        const file = event.target.files[0];
        if (!file) return;

        const reader = new FileReader();
        reader.onload = (loadEvent) => {
            try {
                const importedConfig = JSON.parse(loadEvent.target.result);
                if (typeof importedConfig === 'object' && importedConfig.validateAndNext) {
                    tempShortcutConfig = mergeShortcutConfig(JSON.stringify(importedConfig));
                    applyLiveShortcutPreview(tempShortcutConfig);
                    stopRecording();
                    renderShortcutsUI();
                } else {
                    throw new Error('Invalid format');
                }
            } catch {
                setInlineNotice(
                    document.querySelector('#shortcutsModal .shortcuts-modal-content'),
                    t('error_loading_shortcuts')
                );
            } finally {
                event.target.value = '';
            }
        };
        reader.readAsText(file);
    });

    document.addEventListener('keydown', (event) => {
        if (event.key !== 'Escape') return;
        const modal = document.getElementById('shortcutsModal');
        if (!modal || modal.classList.contains('hidden')) return;
        if (recordingAction) return;
        if (!document.getElementById('messageBox')?.classList.contains('hidden')) return;

        event.preventDefault();
        event.stopPropagation();
        requestCloseShortcutsModal();
    }, true);

    document.addEventListener('keydown', (event) => {
        const activeElement = document.activeElement;
        if (!shouldHandleGlobalShortcut(event, activeElement)) return;

        for (const action of Object.keys(shortcutConfig)) {
            const config = shortcutConfig[action];
            if (!shortcutEventMatches(event, config)) continue;

            if (action === 'focusEditorFilter') {
                event.preventDefault();
                event.stopPropagation();
                focusEditorFilterInput();
                return;
            }

            if (action === 'focusTmGlossarySearch') {
                event.preventDefault();
                event.stopPropagation();
                void focusTmGlossarySearch();
                return;
            }

            if (action === 'addGlossaryTerm') {
                if (!triggerAddGlossaryTermShortcut()) return;
                event.preventDefault();
                event.stopPropagation();
                return;
            }

            event.preventDefault();
            event.stopPropagation();
            void handleShortcutAction(action);
            return;
        }
    }, true);
}
