// src/ui/addTermModal.js
// Minimalist add-term modal — saves new rows to Dexie glossary.

import { t } from '../core/i18n.js';
import { showMessage } from '../core/fileManager.js';
import { buildLangPair } from '../core/tmStore.js';
import {
    addGlossaryEntry,
    saveGlossaryConfig,
    isGlossaryPanelActive,
    resolveGlossaryLangPair
} from '../core/glossaryStore.js';
import { getListPickerRoot, replaceSelectWithListPicker, setListPickerOptions } from './listPicker.js';
import { readSelectedTermFromEditor } from '../core/editorSelection.js';

let modalEventsBound = false;
/** @type {(() => void) | null} */
let onSavedCallback = null;
/** @type {HTMLElement | null} */
let previouslyFocusedElement = null;

function refreshAddTermPosPicker() {
    const posSelect = document.getElementById('addTermPos');
    const picker = getListPickerRoot(posSelect);
    if (!picker) return;
    picker.querySelector('.list-picker-trigger')?.setAttribute('aria-label', t('add_term_pos_label'));
    setListPickerOptions(picker, [
        { value: 'noun', labelKey: 'add_term_pos_noun', label: t('add_term_pos_noun') },
        { value: 'verb', labelKey: 'add_term_pos_verb', label: t('add_term_pos_verb') },
        { value: 'adj', labelKey: 'add_term_pos_adj', label: t('add_term_pos_adj') },
        { value: 'adv', labelKey: 'add_term_pos_adv', label: t('add_term_pos_adv') }
    ]);
}

/**
 * Opens the add-term modal, prefilling any selected editor term when omitted.
 * @param {() => void} [onSaved] Called after a term is saved.
 * @param {{ source?: string, target?: string }} [prefill] Optional explicit prefill values.
 */
export function openAddTermModal(onSaved, prefill) {
    onSavedCallback = onSaved || null;

    const modal = document.getElementById('addTermModal');
    const sourceInput = document.getElementById('addTermSource');
    const targetInput = document.getElementById('addTermTarget');
    const posInput = document.getElementById('addTermPos');
    const definitionInput = document.getElementById('addTermDefinition');
    const notesInput = document.getElementById('addTermNotes');

    const active = document.activeElement;
    previouslyFocusedElement = active
        && typeof active.focus === 'function'
        && !modal?.contains(active)
        ? /** @type {HTMLElement} */ (active)
        : null;

    let sourceVal = '';
    let targetVal = '';
    if (prefill && typeof prefill === 'object') {
        sourceVal = String(prefill.source || '').trim();
        targetVal = String(prefill.target || '').trim();
    } else {
        const selected = readSelectedTermFromEditor();
        if (selected.side === 'source') sourceVal = selected.text;
        else if (selected.side === 'target') targetVal = selected.text;
    }

    refreshAddTermPosPicker();
    void import('./shortcutTooltips.js').then((mod) => mod.refreshAddTermShortcutHint()).catch(() => {});
    if (sourceInput) sourceInput.value = sourceVal;
    if (targetInput) targetInput.value = targetVal;
    if (posInput) posInput.value = 'noun';
    if (definitionInput) definitionInput.value = '';
    if (notesInput) notesInput.value = '';

    modal?.classList.remove('hidden');
    if (sourceVal && !targetVal) {
        targetInput?.focus();
    } else {
        sourceInput?.focus();
    }
}

function closeAddTermModal() {
    document.getElementById('addTermModal')?.classList.add('hidden');
    onSavedCallback = null;
    const restoreEl = previouslyFocusedElement;
    previouslyFocusedElement = null;
    if (restoreEl?.isConnected && typeof restoreEl.focus === 'function') {
        try {
            restoreEl.focus();
        } catch {
            // Focus target may no longer be focusable.
        }
    }
}

async function saveTermFromModal() {
    const term = document.getElementById('addTermSource')?.value.trim() || '';
    const target = document.getElementById('addTermTarget')?.value.trim() || '';
    const pos = document.getElementById('addTermPos')?.value || 'noun';
    const definition = document.getElementById('addTermDefinition')?.value.trim() || '';
    const notes = document.getElementById('addTermNotes')?.value.trim() || '';

    if (!term || !target) {
        showMessage(t('both_terms_required'));
        return;
    }

    const active = await isGlossaryPanelActive();
    const langs = await resolveGlossaryLangPair();

    if (!active) {
        saveGlossaryConfig({
            sourceLang: langs.sourceLang,
            targetLang: langs.targetLang,
            emptyActive: false
        });
    }

    const langPair = buildLangPair(langs.sourceLang, langs.targetLang);

    await addGlossaryEntry({
        term,
        target,
        pos,
        definition,
        notes,
        langPair,
        origin: 'Main'
    });
    document.dispatchEvent(new CustomEvent('algoloc-glossary-changed'));

    if (onSavedCallback) {
        await onSavedCallback();
    }
    onSavedCallback = null;
    closeAddTermModal();
}

/** Wires add-term modal buttons. */
export function initAddTermModal() {
    if (modalEventsBound) return;
    modalEventsBound = true;

    replaceSelectWithListPicker(document.getElementById('addTermPos'), {
        ariaLabel: t('add_term_pos_label')
    });

    document.getElementById('addTermCloseBtn')?.addEventListener('click', closeAddTermModal);
    document.getElementById('addTermCancelBtn')?.addEventListener('click', closeAddTermModal);
    document.getElementById('addTermSaveBtn')?.addEventListener('click', saveTermFromModal);

    document.getElementById('addTermModal')?.addEventListener('keydown', (event) => {
        if (event.isComposing || document.querySelector('.list-picker.is-open')) return;
        if (event.key === 'Escape') {
            event.preventDefault();
            closeAddTermModal();
            return;
        }
        if (event.key === 'Enter') {
            const isPrimarySubmit = event.ctrlKey || event.metaKey;
            const isFieldEnter = !event.shiftKey && !event.altKey
                && (event.target?.id === 'addTermSource' || event.target?.id === 'addTermTarget');
            if (isPrimarySubmit || isFieldEnter) {
                event.preventDefault();
                void saveTermFromModal();
            }
        }
    });
}
