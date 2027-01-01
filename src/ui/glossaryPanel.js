// src/ui/glossaryPanel.js
// Renders the glossary sidebar panel from Dexie with segment-aware term lookup.

import { getState, setState } from '../core/state.js';
import { t } from '../core/i18n.js';
import { showMessage } from '../core/fileManager.js';
import { hiddenForeignLangNote, showResourceImportToast, showResourceLangMismatchToast } from './importToast.js';
import {
    fetchAllGlossaryEntries,
    isGlossaryPanelActive,
    countMainGlossaryEntries,
    importTbxContent,
    importCsvContent,
    filterGlossaryEntriesByLangPair,
    findTermsInSource,
    rankGlossaryResults,
    searchGlossaryEntries,
    resolveGlossaryLangPair
} from '../core/glossaryStore.js';
import {
    resolveResourceImportOrigin,
    isGlossaryImportFile
} from '../core/resourceImport.js';
import { langPairsEqual } from '../core/tmStore.js';
import { insertIntoActiveSegment } from './segmentInsert.js';
import { getActiveEditorSegment } from './editorStore.js';
import { formatPartOfSpeech } from './glossaryPosLabel.js';
import { openAddTermModal } from './addTermModal.js';
import { refreshActiveSegmentGlossaryHighlights } from './glossaryHighlight.js';
import { getInsertShortcutLabel } from './shortcutTooltips.js';
import { ensureEmptyTmGlossary } from '../core/resourceSession.js';
import { bindPanelFileDrop } from './resourcePanelDrop.js';
import { syncTmGlossarySplit } from './resizers.js';
import { flashResourceUnsupportedDrop, clearResourceUnsupportedDrop } from './resourceDropReject.js';
import { buildResourceEmptyState } from './brandCharacters.js';

const INFO_ICON_SVG =
    '<svg class="icon-info" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="10"></circle><line x1="12" y1="16" x2="12" y2="12"></line><line x1="12" y1="8" x2="12.01" y2="8"></line></svg>';

/**
 * Compact (i) on the Main glossary badge.
 * @returns {string}
 */
function buildMainHintButton() {
    const text = escapeHtml(t('glossary_main_hint'));
    return `<button type="button" class="db-main-hint" data-i18n-tooltip="glossary_main_hint" data-tooltip="${text}" aria-label="${text}">${INFO_ICON_SVG}</button>`;
}

let panelEventsBound = false;
/** @type {string} */
let activeSourceText = '';

/**
 * Reads the active segment source from the editor DOM.
 * @returns {string}
 */
function getActiveSegmentSourcePlain() {
    const domSource = document.querySelector('#editor-container .segment-row.state-active')?.dataset.sourcePlain;
    if (domSource !== undefined) return domSource;
    return getActiveEditorSegment()?.source || '';
}

/**
 * @param {string} text
 * @returns {string}
 */
function escapeHtml(text) {
    return String(text)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}

async function resolveDefaultLangPair() {
    return resolveGlossaryLangPair(getState('currentProjectId'));
}

/**
 * @param {object} entry
 * @param {number} shortcutIndex
 * @returns {string}
 */
function buildTermCardHtml(entry, shortcutIndex) {
    const posHtml = entry.pos
        ? `<span class="pos-tag">${escapeHtml(formatPartOfSpeech(entry.pos))}</span>`
        : '';
    const defHtml = entry.definition
        ? `<div class="term-def">${escapeHtml(entry.definition)}</div>`
        : '';
    const notesHtml = entry.notes
        ? `<div class="term-notes">${escapeHtml(entry.notes)}</div>`
        : '';
    const hasTarget = Boolean(String(entry.target || '').trim());
    const insertLabel = t('glossary_insert_term');
    const insertShortcut = getInsertShortcutLabel('glossary', shortcutIndex);
    const insertTooltip = insertShortcut
        ? t('tooltip_with_shortcut', { action: insertLabel, shortcut: insertShortcut })
        : insertLabel;

    return `
      <div class="term-result" data-glossary-id="${entry.id}">
        <div class="term-header">
          <div class="term-source">${escapeHtml(entry.term)} ${posHtml}</div>
          ${hasTarget ? `<button type="button" class="btn-apply" data-action="insert-glossary" data-insert-kind="glossary" data-insert-index="${shortcutIndex}" data-insert-text="${escapeHtml(entry.target)}" data-tooltip="${escapeHtml(insertTooltip)}" aria-label="${escapeHtml(insertTooltip)}">
            ${escapeHtml(insertLabel)}
          </button>` : ''}
        </div>
        <div class="term-target${hasTarget ? '' : ' is-empty'}">${escapeHtml(hasTarget ? entry.target : t('rw_no_target'))}</div>
        ${defHtml}
        ${notesHtml}
      </div>`;
}

function toggleGlossaryViews(hasData) {
    document.getElementById('glossary-results')?.classList.toggle('is-hidden', !hasData);
    document.getElementById('glos-actions')?.classList.toggle('is-hidden', !hasData);
}

/** @returns {HTMLElement} */
function buildGlossaryWorkingEmpty() {
    const empty = buildResourceEmptyState({
        bubbleKey: 'glossary_empty_bubble',
        pose: 'rafa_explicando',
        faceEnd: true
    });
    const cta = document.createElement('button');
    cta.type = 'button';
    cta.className = 'btn-secondary btn-panel-action glossary-empty-extract-btn';
    cta.setAttribute('data-action', 'open-term-extract');
    cta.setAttribute('data-i18n', 'glossary_empty_extract_cta');
    cta.setAttribute('data-i18n-tooltip', 'glossary_empty_extract_tooltip');
    cta.setAttribute('data-tooltip', t('glossary_empty_extract_tooltip'));
    cta.textContent = t('glossary_empty_extract_cta');
    const dropCard = empty.querySelector('.resource-empty-drop');
    (dropCard || empty).appendChild(cta);
    return empty;
}

/**
 * @param {string} [sourceText]
 */
export async function renderGlossaryPanel(sourceText = activeSourceText) {
    try {
        await renderGlossaryPanelBody(sourceText);
    } finally {
        syncTmGlossarySplit();
        document.dispatchEvent(new CustomEvent('algoloc-glossary-changed'));
    }
}

/**
 * @param {string} [sourceText]
 */
async function renderGlossaryPanelBody(sourceText = activeSourceText) {
    activeSourceText = sourceText || '';

    if (getState('currentProjectId') && !(await isGlossaryPanelActive())) {
        await ensureEmptyTmGlossary();
    }

    const hasData = await isGlossaryPanelActive();
    toggleGlossaryViews(hasData);

    if (!hasData) {
        setState({ currentGlossaryLatestResults: [], termsFoundInActiveSegment: new Set() });
        void refreshActiveSegmentGlossaryHighlights();
        return;
    }

    const resultsEl = document.getElementById('glossary-results');
    if (!resultsEl) return;

    const allEntries = await fetchAllGlossaryEntries();
    const langPair = await resolveDefaultLangPair();
    const filteredEntries = filterGlossaryEntriesByLangPair(allEntries, langPair);
    const { foundTerms } = findTermsInSource(filteredEntries, activeSourceText, {
        sourceLang: langPair.sourceLang
    });
    const results = rankGlossaryResults(filteredEntries, activeSourceText, {
        sourceLang: langPair.sourceLang
    });

    setState({
        currentGlossaryLatestResults: results.map((e) => ({
            tgtTerm: e.target,
            srcTerm: e.term,
            pos: e.pos,
            definition: e.definition,
            notes: e.notes
        })),
        termsFoundInActiveSegment: foundTerms
    });

    if (filteredEntries.length === 0) {
        const hiddenNote = hiddenForeignLangNote('glossary', allEntries, langPair);
        if (hiddenNote) {
            resultsEl.innerHTML = `<p class="panel-hint">${escapeHtml(hiddenNote)}</p>`;
            return;
        }
        resultsEl.replaceChildren(buildGlossaryWorkingEmpty());
        return;
    }

    if (!activeSourceText.trim()) {
        resultsEl.innerHTML = `<p class="panel-hint">${escapeHtml(t('glossary_focus_segment_hint'))}</p>`;
        return;
    }

    if (results.length === 0) {
        resultsEl.innerHTML = `<p class="panel-hint">${escapeHtml(t('glossary_no_match_found'))}</p>`;
        return;
    }

    resultsEl.innerHTML = buildGlossaryCardsHtml(results);
    void refreshActiveSegmentGlossaryHighlights();
}

/**
 * Origin-grouped term cards. The main badge shows only when a reference
 * glossary is in the same list.
 * @param {Array<object>} results
 * @returns {string}
 */
function buildGlossaryCardsHtml(results) {
    const grouped = groupGlossaryByOrigin(results);
    const hasReference = grouped.some((group) => !group.isMain);
    let html = '';
    let shortcutIndex = 0;

    grouped.forEach((group) => {
        if (group.isMain && hasReference) {
            html += `
              <div class="db-header">
                <div class="db-main-badge">
                  ${escapeHtml(t('glossary_main_badge'))}
                  ${buildMainHintButton()}
                </div>
              </div>`;
        } else if (!group.isMain) {
            const refLabel = `${t('glossary_reference_badge_prefix')} (${group.origin})`;
            html += `
              <div class="db-header">
                <div class="db-ref-badge">${escapeHtml(refLabel)}</div>
              </div>`;
        }

        group.entries.forEach((entry) => {
            if (String(entry.target || '').trim()) shortcutIndex += 1;
            html += buildTermCardHtml(entry, shortcutIndex);
        });
    });

    return html;
}

/**
 * @param {Array<object>} entries
 * @returns {Array<{ origin: string, isMain: boolean, entries: Array<object> }>}
 */
function groupGlossaryByOrigin(entries) {
    const groups = new Map();

    entries.forEach((entry) => {
        const origin = entry.origin || 'Main';
        if (!groups.has(origin)) groups.set(origin, []);
        groups.get(origin).push(entry);
    });

    const sorted = [...groups.entries()].sort((a, b) => {
        if (a[0] === 'Main') return -1;
        if (b[0] === 'Main') return 1;
        return a[0].localeCompare(b[0]);
    });

    return sorted.map(([origin, groupEntries]) => ({
        origin,
        isMain: origin === 'Main',
        entries: groupEntries
    }));
}

/**
 * Lookup cards for the tab-level TM/glossary search. Empty string omits the group.
 * @param {string} query
 * @returns {Promise<string>}
 */
export async function buildGlossaryLookupHtml(query) {
    const trimmed = query.trim();
    if (!trimmed) return '';

    const allEntries = await fetchAllGlossaryEntries();
    const langPair = await resolveDefaultLangPair();
    const results = searchGlossaryEntries(allEntries, trimmed, langPair);
    if (results.length === 0) return '';
    return buildGlossaryCardsHtml(results);
}

/**
 * @param {string} sourceText
 */
export function refreshGlossaryPanelForSegment(sourceText) {
    return renderGlossaryPanel(sourceText);
}

/**
 * @param {File} file
 * @param {{ origin?: 'Main' | 'Reference' }} [options]
 */
async function handleGlossaryFile(file, { origin = 'Main' } = {}) {
    if (!file) return;
    if (!isGlossaryImportFile(file)) {
        flashResourceUnsupportedDrop('glossary', file);
        return;
    }

    clearResourceUnsupportedDrop('glossary');

    const ext = file.name.split('.').pop()?.toLowerCase();
    const langs = await resolveGlossaryLangPair(getState('currentProjectId'));
    const mainCount = await countMainGlossaryEntries();
    const resolved = resolveResourceImportOrigin(origin, mainCount);

    try {
        const content = await file.text();
        let count = 0;
        /** @type {Array<{ term: string, target: string }>} */
        let duplicates = [];
        /** @type {{ sourceLang: string, targetLang: string } | null} */
        let filePair = null;

        if (ext === 'csv') {
            const imported = await importCsvContent(content, {
                sourceLang: langs.sourceLang,
                targetLang: langs.targetLang,
                origin: resolved.origin
            });
            count = imported.count;
            duplicates = imported.duplicates || [];
        } else {
            const imported = await importTbxContent(content, {
                origin: resolved.origin,
                fileName: file.name
            });
            count = imported.count;
            duplicates = imported.duplicates || [];
            filePair = {
                sourceLang: imported.sourceLang,
                targetLang: imported.targetLang
            };
        }

        if (duplicates.length) {
            document.dispatchEvent(new CustomEvent('algoloc-glossary-import-dupes', { detail: duplicates }));
        }

        showResourceImportToast('glossary', {
            origin: resolved.origin,
            count,
            fileName: file.name,
            divertedToReference: resolved.divertedToReference
        });

        if (filePair && getState('currentProjectId') && !langPairsEqual(filePair, langs)) {
            showResourceLangMismatchToast('glossary', {
                filePair,
                projectPair: langs
            });
        }

        await renderGlossaryPanel(getActiveSegmentSourcePlain());
    } catch (error) {
        showMessage(error.message || t('error_loading_tbx_file'));
    }
}

/**
 * Opens the add-term modal and refreshes the glossary panel after saving.
 * @param {{ source?: string, target?: string }} [prefill]
 */
export function openGlossaryAddTermModal(prefill) {
    openAddTermModal(async () => {
        await renderGlossaryPanel(getActiveSegmentSourcePlain());
    }, prefill);
}

/** Wires glossary panel UI, empty-state extraction link, panel drop, and delegated insert actions. */
export function initGlossaryPanel() {
    if (panelEventsBound) return;
    panelEventsBound = true;

    const panel = document.getElementById('panel-glossary');
    const glossaryContent = document.getElementById('glossary-content');
    const glossaryFileInput = document.getElementById('glossaryFileInput');
    const glossaryReferenceFileInput = document.getElementById('glossaryReferenceFileInput');
    const addTermBtn = document.getElementById('btn-glos-add-term');

    addTermBtn?.addEventListener('mousedown', (event) => {
        // Keep active editor text selection intact until click opens the modal.
        event.preventDefault();
    });
    addTermBtn?.addEventListener('click', () => {
        openGlossaryAddTermModal();
    });

    document.getElementById('btn-glos-add-reference')?.addEventListener('click', () => {
        glossaryReferenceFileInput?.click();
    });

    bindPanelFileDrop(panel, {
        isAcceptable: isGlossaryImportFile,
        onFile: (file) => handleGlossaryFile(file, { origin: 'Main' }),
        onReject: (file) => flashResourceUnsupportedDrop('glossary', file)
    });

    glossaryFileInput?.addEventListener('change', async (event) => {
        const file = event.target.files?.[0];
        await handleGlossaryFile(file, { origin: 'Main' });
        event.target.value = '';
    });

    glossaryReferenceFileInput?.addEventListener('change', async (event) => {
        const file = event.target.files?.[0];
        await handleGlossaryFile(file, { origin: 'Reference' });
        event.target.value = '';
    });

    glossaryContent?.addEventListener('click', async (event) => {
        if (event.target.closest('[data-action="open-term-extract"]')) {
            event.preventDefault();
            event.stopPropagation();
            const { openGlossaryTermExtraction } = await import('./resourceWindow.js');
            await openGlossaryTermExtraction();
            return;
        }

        if (event.target.closest('.resource-empty-drop')) {
            event.preventDefault();
            glossaryFileInput?.click();
            return;
        }

        if (event.target.closest('.db-main-hint')) {
            event.preventDefault();
            return;
        }

        const btn = event.target.closest('[data-action="insert-glossary"]');
        if (!btn) return;

        event.preventDefault();
        const text = btn.getAttribute('data-insert-text') || '';
        await insertIntoActiveSegment(text, { mode: 'insert' });
    });

    renderGlossaryPanel();
}
