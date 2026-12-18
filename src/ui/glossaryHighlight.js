// src/ui/glossaryHighlight.js
// Applies glossary term highlights to the active segment source column.

import { t } from '../core/i18n.js';
import { getState } from '../core/state.js';
import {
    fetchAllGlossaryEntries,
    filterGlossaryEntriesByLangPair,
    isGlossaryPanelActive,
    resolveGlossaryLangPair
} from '../core/glossaryStore.js';
import {
    findTermSpansInSource,
    renderSourceWithGlossaryHighlights
} from '../core/glossaryMatch.js';
import {
    renderInlineTokens,
    getEditorTagProfile
} from '../core/inlineTokens.js';
import { getSourceEditorRenderOptions } from './tagEditor.js';
import { insertIntoActiveSegment } from './segmentInsert.js';

export { resolveGlossaryLangPair };

/** @type {Map<number, object>} */
const glossaryEntryById = new Map();

let highlightEventsBound = false;

/**
 * @param {number|string} id
 * @returns {object|undefined}
 */
export function getGlossaryEntryById(id) {
    return glossaryEntryById.get(Number(id));
}

/**
 * Restores plain source rendering (no glossary marks) on a segment row.
 * @param {HTMLElement} row
 */
export function clearGlossaryHighlightsFromRow(row) {
    if (!row) return;

    const sourceBox = row.querySelector('.text-box.source-readonly');
    if (!sourceBox) return;

    const sourcePlain = row.dataset.sourcePlain || '';
    const profile = getEditorTagProfile();
    sourceBox.innerHTML = renderInlineTokens(sourcePlain, profile, getSourceEditorRenderOptions());
}

/**
 * Paints glossary hits in the active row source box.
 * @param {HTMLElement} row
 * @param {Array<object>} entries
 * @param {{ sourceLang?: string }} [options]
 */
export function applyGlossaryHighlightsToRow(row, entries, { sourceLang } = {}) {
    if (!row) return;

    const sourceBox = row.querySelector('.text-box.source-readonly');
    if (!sourceBox) return;

    const sourcePlain = row.dataset.sourcePlain || '';
    if (!sourcePlain.trim() || !entries.length) {
        clearGlossaryHighlightsFromRow(row);
        return;
    }

    glossaryEntryById.clear();
    entries.forEach((entry) => {
        if (entry.id != null) {
            glossaryEntryById.set(entry.id, entry);
        }
    });

    const spans = findTermSpansInSource(entries, sourcePlain, { sourceLang });
    if (!spans.length) {
        clearGlossaryHighlightsFromRow(row);
        return;
    }

    const profile = getEditorTagProfile();
    const sourceOptions = getSourceEditorRenderOptions();

    sourceBox.innerHTML = renderSourceWithGlossaryHighlights(sourcePlain, spans, profile, {
        showSpaces: sourceOptions.showSpaces,
        chipAriaLabel: sourceOptions.chipAriaLabel,
        buildChipAriaLabel: sourceOptions.buildChipAriaLabel,
        chipTitle: sourceOptions.chipTitle,
        buildHitAriaLabel: (entry, matchedText) =>
            t('glossary_term_hit_aria')
                .replace('{term}', matchedText)
                .replace('{target}', entry.target || '')
    });
}

/**
 * Refreshes glossary highlights on the currently active segment row.
 */
export async function refreshActiveSegmentGlossaryHighlights() {
    const active = document.querySelector('#editor-container .segment-row.state-active');
    if (!active) return;

    const hasGlossary = await isGlossaryPanelActive();
    if (!hasGlossary) {
        clearGlossaryHighlightsFromRow(active);
        return;
    }

    const allEntries = await fetchAllGlossaryEntries();
    const langPair = await resolveGlossaryLangPair();
    const filtered = filterGlossaryEntriesByLangPair(allEntries, langPair);
    applyGlossaryHighlightsToRow(active, filtered, { sourceLang: langPair.sourceLang });
}

/**
 * Wires delegated click handling for glossary hits in the editor.
 */
export function bindGlossaryHighlightEvents() {
    if (highlightEventsBound) return;
    highlightEventsBound = true;

    const container = document.getElementById('editor-container');
    if (!container) return;

    container.addEventListener('click', (event) => {
        const hit = event.target.closest?.('.glossary-term-hit');
        if (!hit || !container.contains(hit)) return;

        event.preventDefault();
        const text = hit.getAttribute('data-insert-text') || '';
        if (!text) return;

        void insertIntoActiveSegment(text, { mode: 'insert' });
    });
}

/**
 * Clears highlights on a deactivated segment row.
 * @param {HTMLElement} row
 */
export function onSegmentRowDeactivated(row) {
    clearGlossaryHighlightsFromRow(row);
}
