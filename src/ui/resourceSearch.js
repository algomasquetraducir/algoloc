// src/ui/resourceSearch.js
// TM/Glossary tab search: field above both panes; overlay covers the live split while typing.

import { t } from '../core/i18n.js';
import { buildTmLookupHtml, insertTmMatchTarget } from './tmPanel.js';
import { buildGlossaryLookupHtml } from './glossaryPanel.js';
import { insertIntoActiveSegment } from './segmentInsert.js';

let searchActive = false;
/** @type {ReturnType<typeof setTimeout> | null} */
let debounceTimer = null;
let renderGeneration = 0;
let eventsBound = false;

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

/** @returns {{ bar: HTMLElement | null, view: HTMLElement | null, input: HTMLInputElement | null, clearBtn: HTMLButtonElement | null, results: HTMLElement | null, splitPanels: Array<HTMLElement | null> }} */
function getEls() {
    return {
        bar: document.querySelector('#tab-tm-glos .tm-glos-search-bar'),
        view: document.getElementById('tm-glos-search-view'),
        input: document.getElementById('tm-glos-search-input'),
        clearBtn: document.getElementById('tm-glos-search-clear'),
        results: document.getElementById('tm-glos-search-results'),
        splitPanels: [
            document.getElementById('panel-tm'),
            document.getElementById('resizer-h'),
            document.getElementById('panel-glossary')
        ]
    };
}

function syncResourceSearchClear() {
    const { input, clearBtn } = getEls();
    if (!clearBtn) return;
    clearBtn.classList.toggle('is-hidden', !(input?.value || '').trim());
}

/**
 * @param {boolean} inert
 */
function setSplitInert(inert) {
    getEls().splitPanels.forEach((el) => {
        if (!el) return;
        if (inert) el.setAttribute('inert', '');
        else el.removeAttribute('inert');
    });
}

/**
 * @param {string} query
 */
async function renderCombined(query) {
    const { results } = getEls();
    if (!results) return;

    const generation = ++renderGeneration;
    const trimmed = query.trim();
    if (!trimmed) return;

    const [tmHtml, glossaryHtml] = await Promise.all([
        buildTmLookupHtml(trimmed),
        buildGlossaryLookupHtml(trimmed)
    ]);
    if (generation !== renderGeneration) return;

    if (!tmHtml && !glossaryHtml) {
        results.innerHTML = `<p class="panel-hint">${escapeHtml(t('tm_glossary_search_no_matches'))}</p>`;
        return;
    }

    let html = '';
    if (tmHtml) {
        html += `<section class="tm-glos-search-section"><h3 class="tm-glos-search-heading">${escapeHtml(t('editor_panel_tm_title'))}</h3>${tmHtml}</section>`;
    }
    if (glossaryHtml) {
        html += `<section class="tm-glos-search-section"><h3 class="tm-glos-search-heading">${escapeHtml(t('editor_panel_glossary_title'))}</h3>${glossaryHtml}</section>`;
    }
    results.innerHTML = html;
}

/**
 * @param {boolean} active
 * @param {{ clearInput?: boolean }} [options]
 */
function setResourceSearchOpen(active, options = {}) {
    const { view, input, results } = getEls();
    searchActive = active;

    if (view) {
        view.classList.toggle('is-active', active);
        view.hidden = !active;
        view.setAttribute('aria-hidden', active ? 'false' : 'true');
    }
    setSplitInert(active);

    if (active) {
        void renderCombined(input?.value || '');
        return;
    }

    if (options.clearInput && input) input.value = '';
    if (results) results.innerHTML = '';
    clearTimeout(debounceTimer);
    syncResourceSearchClear();
}

/**
 * Switches to the TM/Glossary tab (if needed) and focuses the search field.
 * No-op when the editor header is hidden (home / mode picker).
 * @returns {Promise<boolean>}
 */
export async function focusTmGlossarySearch() {
    const headerArea = document.getElementById('editor-header-area');
    const input = document.getElementById('tm-glos-search-input');
    if (!input || headerArea?.classList.contains('is-hidden')) return false;

    const { activateEditorTab } = await import('./editorShell.js');
    activateEditorTab('tm-glossary');
    input.focus();
    input.select();
    return true;
}

/**
 * Clears the field and restores the live TM/glossary split.
 */
export function closeResourceSearch() {
    const { input } = getEls();
    if (!searchActive && !(input?.value || '').trim()) return;
    setResourceSearchOpen(false, { clearInput: true });
}

/**
 * Closes search when leaving the TM/Glossary tab.
 * @param {string} tabId
 */
export function syncResourceSearchForTab(tabId) {
    if (tabId !== 'tm-glossary') closeResourceSearch();
}

/**
 * @param {string} query
 */
function scheduleQuery(query) {
    clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => {
        if (!query.trim()) {
            setResourceSearchOpen(false);
            return;
        }
        if (!searchActive) setResourceSearchOpen(true);
        else void renderCombined(query);
    }, 200);
}

/**
 * @param {KeyboardEvent} event
 */
function onSearchKeydown(event) {
    if (event.key !== 'Escape') return;
    if (!document.getElementById('messageBox')?.classList.contains('hidden')) return;

    const { bar, input } = getEls();
    const activeEl = document.activeElement;
    const inSearch = (bar && activeEl && bar.contains(activeEl))
        || (searchActive && getEls().view?.contains(activeEl));
    if (!inSearch && activeEl !== input) return;
    if (!searchActive && !(input?.value || '').trim()) return;

    event.preventDefault();
    event.stopPropagation();
    closeResourceSearch();
    input?.focus();
}

/** Wires the TM/Glossary tab search field. */
export function initResourceSearch() {
    if (eventsBound) return;
    eventsBound = true;

    const { input, results, clearBtn } = getEls();

    input?.addEventListener('input', (event) => {
        syncResourceSearchClear();
        scheduleQuery(event.target.value);
    });

    clearBtn?.addEventListener('click', (event) => {
        event.preventDefault();
        closeResourceSearch();
        input?.focus();
    });

    results?.addEventListener('click', async (event) => {
        const target = event.target;
        if (!(target instanceof Element)) return;

        const tmBtn = target.closest('[data-action="insert-tm"]');
        if (tmBtn) {
            event.preventDefault();
            const fullTarget = tmBtn.getAttribute('data-insert-text') || '';
            const tmSource = tmBtn.getAttribute('data-tm-source') || '';
            await insertTmMatchTarget(fullTarget, tmSource);
            return;
        }

        const glossaryBtn = target.closest('[data-action="insert-glossary"]');
        if (!glossaryBtn) return;

        event.preventDefault();
        const text = glossaryBtn.getAttribute('data-insert-text') || '';
        await insertIntoActiveSegment(text, { mode: 'insert' });
    });

    document.addEventListener('keydown', onSearchKeydown, true);
}
