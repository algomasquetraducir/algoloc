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

let modalEventsBound = false;
/** @type {(() => void) | null} */
let onSavedCallback = null;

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
 * Opens the add-term modal.
 * @param {() => void} [onSaved] Called after a term is saved.
 */
export function openAddTermModal(onSaved) {
    onSavedCallback = onSaved || null;

    const modal = document.getElementById('addTermModal');
    const sourceInput = document.getElementById('addTermSource');
    const targetInput = document.getElementById('addTermTarget');
    const posInput = document.getElementById('addTermPos');
    const definitionInput = document.getElementById('addTermDefinition');
    const notesInput = document.getElementById('addTermNotes');

    refreshAddTermPosPicker();
    if (sourceInput) sourceInput.value = '';
    if (targetInput) targetInput.value = '';
    if (posInput) posInput.value = 'noun';
    if (definitionInput) definitionInput.value = '';
    if (notesInput) notesInput.value = '';

    modal?.classList.remove('hidden');
    sourceInput?.focus();
}

function closeAddTermModal() {
    document.getElementById('addTermModal')?.classList.add('hidden');
    onSavedCallback = null;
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
        if (event.key === 'Escape') {
            if (document.querySelector('.list-picker.is-open')) return;
            event.preventDefault();
            closeAddTermModal();
        }
    });
}
