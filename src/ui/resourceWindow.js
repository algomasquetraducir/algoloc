// Full-screen glossary and memory windows. The side pane stays a lookup.

import { getState } from '../core/state.js';
import { t, tp } from '../core/i18n.js';
import { syncDocumentTitle } from './pageTitle.js';
import { getDb, normalizeProjectId } from '../core/db.js';
import { fetchProjectSegments } from '../core/projectStore.js';
import { getAllEditorSegments, getActiveSegmentId, flushMountedTargetToStore } from './editorStore.js';
import {
    addGlossaryEntry,
    bulkAddGlossaryEntries,
    deleteGlossaryEntry,
    deleteGlossaryEntries,
    fetchAllGlossaryEntries,
    filterGlossaryEntriesByLangPair,
    resolveGlossaryLangPair,
    updateGlossaryEntry
} from '../core/glossaryStore.js';
import {
    buildLangPair,
    bulkAddTmEntries,
    deleteTmEntries,
    fetchAllTmEntries,
    matchesLangPair,
    parseTmxToRows,
    resolveTmLangPair,
    updateTmEntry
} from '../core/tmStore.js';
import { normalizeTmContextKey } from '../core/tmContext.js';
import { extractTermCandidates } from '../core/termExtract.js';
import { differentTranslationIds, exactCopyIdsToDrop } from '../core/memoryChecks.js';
import { formatStamp as formatStampShared } from '../core/utils/datetime.js';
import { extractPlainTextFromElement, getEditorTagProfile, renderInlineTokens } from '../core/inlineTokens.js';
import { isoLanguagesData } from '../data/isoLanguages.js';
import { formatPartOfSpeech } from './glossaryPosLabel.js';
import { replaceSelectWithListPicker } from './listPicker.js';
import { hiddenForeignLangNote } from './importToast.js';
import { showToast } from './toast.js';
import { getAiProvider, isAiReady } from '../core/aiSettings.js';

/** @type {'glossary'|'memory'|null} */
let kind = null;
let standalone = false;
let query = '';
let listFilter = 'all';
/** @type {number|null} */
let selectedId = null;
/** @type {'table'|'find'} */
let step = 'table';
let searchInSource = true;
let searchInTarget = true;
/** @type {'id'|'source'|'target'|'changed'|'origin'} */
let sortKey = 'id';
/** @type {'asc'|'desc'} */
let sortDir = 'asc';
let rowLimit = 200;
let creating = false;
/** Both managers edit in the open cell. */
let editing = false;
/** @type {'source'|'target'} */
let editField = 'target';
/** @type {Set<number>} */
let checkedIds = new Set();
let selectionDeleteArmed = false;
/** @type {{ source: string, target: string }|null} */
let memoryDraft = null;
/** @type {'row'|'source'|null} */
let focusAfterPaint = null;
const MEMORY_PAGE = 200;
let formDirty = false;
let deleteArmed = false;
let toolbarKind = null;
/** @type {string|null} */
let returnSegmentId = null;
let paintGen = 0;
/** @type {Array<{ term: string, count: number, suggestedTarget: string, definition?: string, alreadyInGlossary: boolean, evidenceCount?: number, evidenceTotal?: number, example?: string, score?: number, firstIndex?: number }>} */
let findCandidates = [];
/** @type {string} */
let findNote = '';
/** @type {'file'|'memory'|'tmx'|'paste'} */
let extractSource = 'file';
/** @type {'relevance'|'appearance'|'count'} */
let extractSort = 'relevance';
/** @type {string} */
let extractPaste = '';
/** @type {Array<{ source: string, target: string }>} */
let extractTmxPairs = [];
/** Session + Dexie hidden terms (lowercase). */
/** @type {Set<string>} */
let extractHidden = new Set();
/** @type {Set<number>} */
let extractChecked = new Set();
let extractShowHidden = false;
let extractAiBusy = false;
/** @type {AbortController|null} */
let extractAiAbort = null;
/** @type {{ done: number, total: number }} */
let extractAiProgress = { done: 0, total: 0 };
/** @type {Set<string>} */
let extractAiDraftedKeys = new Set();

function isLocalAiViewOnForExtract() {
    return document.body.classList.contains('view-ai-on');
}

function isLocalAiAvailableForExtract() {
    return isAiReady() && isLocalAiViewOnForExtract();
}

function abortExtractAiDraft() {
    if (extractAiAbort) {
        extractAiAbort.abort();
        extractAiAbort = null;
    }
    extractAiBusy = false;
    extractAiProgress = { done: 0, total: 0 };
}
/** @type {{ id: number, term: string, target: string, pos: string, definition: string, notes: string, forbidden: boolean }|null} */
let glossaryDraft = null;
/** @type {{ id: number, term: string, target: string }|null} */
let pendingDuplicate = null;
let allowDuplicate = false;
/** @type {string|null} */
let toolbarStep = null;
/** @type {{ source: string, target: string, pos: string, definition: string, notes: string, forbidden: boolean }|null} */
let addDraft = null;
let applyingRemote = false;
/** @type {BroadcastChannel|null} */
let resourceChannel = null;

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

function els() {
    return {
        root: document.getElementById('resource-window'),
        title: document.getElementById('resource-window-title'),
        toolbar: document.getElementById('resource-window-toolbar'),
        check: document.getElementById('resource-window-check'),
        body: document.getElementById('resource-window-body'),
        status: document.getElementById('resource-window-status')
    };
}

/**
 * @param {string} message
 */
function say(message) {
    const status = document.getElementById('resource-window-status');
    if (status) status.textContent = message || '';
}

/** A finished save, add, or delete. Keeps the count line clear of status text. */
function note(message) {
    say('');
    showToast(message);
}

/**
 * @returns {Promise<Array<{ source: string, target: string }>>}
 */
async function segmentPairs() {
    const storeSegments = getAllEditorSegments();
    if (storeSegments.length) {
        flushMountedTargetToStore();
        return storeSegments.map((segment) => ({
            source: segment.source || '',
            target: segment.target || ''
        }));
    }
    const rows = [...document.querySelectorAll('#editor-container .segment-row')];
    if (rows.length) {
        return rows.map((row) => ({
            source: row.dataset.sourcePlain || '',
            target: row.querySelector('.target-editor')?.innerText || ''
        }));
    }
    const projectId = getState('currentProjectId');
    if (!projectId) return [];
    const segments = await fetchProjectSegments(projectId);
    return segments.map((segment) => ({
        source: segment.source || '',
        target: segment.target || ''
    }));
}

/**
 * @param {string} value
 * @returns {string}
 */
function posOptions(value) {
    const options = [
        ['', t('rw_pos_blank')],
        ['noun', t('add_term_pos_noun')],
        ['verb', t('add_term_pos_verb')],
        ['adj', t('add_term_pos_adj')],
        ['adv', t('add_term_pos_adv')]
    ];
    if (value && !options.some(([code]) => code === value)) options.push([value, value]);
    return options
        .map(([code, label]) => `<option value="${escapeHtml(code)}"${code === value ? ' selected' : ''}>${escapeHtml(label)}</option>`)
        .join('');
}

/**
 * Search field with Source/Term and Target ticked by default, same idea as the editor search.
 * @param {string} placeholderKey
 * @param {string} sourceKey
 * @returns {string}
 */
function searchBar(placeholderKey, sourceKey) {
    const box = (which, key, on) => `
      <label class="rw-scope-opt"><input type="checkbox" data-rw-scope="${which}"${on ? ' checked' : ''}> <span>${escapeHtml(t(key))}</span></label>`;
    const clearLabel = t('rw_clear_search');
    const hasQuery = Boolean(query.trim());
    return `
      <div class="rw-searchbar">
        <input type="text" id="rw-search" class="rw-search" value="${escapeHtml(query)}" placeholder="${escapeHtml(t(placeholderKey))}" aria-label="${escapeHtml(t(placeholderKey))}" autocomplete="off">
        <button type="button" class="rw-search-clear${hasQuery ? '' : ' is-hidden'}" data-rw="clear-search" aria-label="${escapeHtml(clearLabel)}" data-i18n-tooltip="rw_clear_search" data-tooltip="${escapeHtml(clearLabel)}">×</button>
        ${box('source', sourceKey, searchInSource)}
        ${box('target', 'rw_col_target', searchInTarget)}
      </div>`;
}

/**
 * @param {string} hintKey
 * @returns {string}
 */
function scopeHint(hintKey) {
    return `<p class="rw-scope-hint"${searchInSource || searchInTarget ? ' hidden' : ''}>${escapeHtml(t(hintKey))}</p>`;
}

/**
 * @param {string} addKey
 * @param {string} addTipKey
 * @param {boolean} includeAdd
 * @returns {string}
 */
function managerActions(addKey, addTipKey, includeAdd, leading = '') {
    const importTip = kind === 'glossary' ? t('rw_import_tbx_tooltip') : t('rw_import_tmx_tooltip');
    const exportTip = kind === 'glossary' ? t('rw_export_tbx_tooltip') : t('rw_export_tmx_tooltip');
    const add = includeAdd
        ? `<button type="button" class="btn-secondary rw-btn" data-rw="new" aria-label="${escapeHtml(t(addKey))}" data-tooltip="${escapeHtml(t(addTipKey))}">${escapeHtml(t(addKey))}</button>`
        : '';
    return `
      <div class="rw-toolbar-actions">
        ${leading}
        <button type="button" class="btn-secondary rw-btn" data-rw="import" aria-label="${escapeHtml(t('rw_import'))}" data-tooltip="${escapeHtml(importTip)}">${escapeHtml(t('rw_import'))}</button>
        <button type="button" class="btn-secondary rw-btn" data-rw="export" aria-label="${escapeHtml(t('rw_export'))}" data-tooltip="${escapeHtml(exportTip)}">${escapeHtml(t('rw_export'))}</button>
        ${add}
      </div>`;
}

function glossaryToolbar() {
    const finding = step === 'find';
    const extract = finding
        ? `<button type="button" class="btn-secondary rw-btn" data-rw="extract" aria-label="${escapeHtml(t('rw_find_back'))}">${escapeHtml(t('rw_find_back'))}</button>`
        : `<button type="button" class="btn-secondary rw-btn" data-rw="extract" aria-label="${escapeHtml(t('rw_view_extract'))}" data-tooltip="${escapeHtml(t('rw_view_extract_tip'))}">${escapeHtml(t('rw_view_extract'))}</button>`;
    if (finding) return `<div class="rw-toolbar-actions">${extract}</div>`;
    return `
      ${searchBar('rw_glossary_search', 'rw_col_term')}
      ${managerActions('rw_new_term', 'rw_new_term_tooltip', true, extract)}
      ${scopeHint('rw_scope_need_term')}`;
}

function memoryToolbar() {
    return `
      ${searchBar('rw_memory_search', 'rw_col_source')}
      ${managerActions('rw_new_unit', 'rw_new_unit_tooltip', true)}
      ${scopeHint('rw_scope_need')}`;
}

function workshopName(next) {
    return `algoloc-${next}-${getState('currentProjectId')}`;
}

/**
 * Manage opens the workshop in its own tab. A blocked popup falls back to this tab.
 * @param {'glossary'|'memory'} next
 */
function openWorkshopTab(next) {
    const projectId = getState('currentProjectId');
    if (!projectId) return;
    if (window.location.protocol === 'file:') {
        void openResourceWindow(next);
        return;
    }
    const name = workshopName(next);
    if (window.name === name) return;
    const url = new URL(window.location.href);
    url.searchParams.set('room', next);
    url.searchParams.set('project', String(projectId));
    const opened = window.open('', name);
    if (!opened) {
        void openResourceWindow(next);
        return;
    }
    let same = false;
    try {
        const there = new URL(opened.location.href);
        same = there.searchParams.get('room') === next
            && Number(there.searchParams.get('project')) === Number(projectId);
    } catch {
        same = false;
    }
    if (!same) opened.location.href = url.toString();
    opened.focus();
}

function publishResourceChange(next) {
    if (applyingRemote || !next) return;
    const projectId = getState('currentProjectId');
    if (!projectId || !resourceChannel) return;
    resourceChannel.postMessage({ kind: next, projectId });
}

/**
 * @param {'glossary'|'memory'} next
 */
async function applyRemoteChange(next) {
    if (applyingRemote) return;
    applyingRemote = true;
    try {
        if (next === 'glossary') {
            const { renderGlossaryPanel } = await import('./glossaryPanel.js');
            await renderGlossaryPanel();
        } else {
            const { renderTmPanel } = await import('./tmPanel.js');
            await renderTmPanel();
        }
    } finally {
        applyingRemote = false;
    }
}

/**
 * @param {string} code
 * @returns {string}
 */
function languageName(code) {
    const entry = isoLanguagesData.find((lang) => lang.code === code);
    return entry?.name || code || '';
}

/** Bold editing line for the file; quieter language-pair line under it. No manager name. */
async function applyWindowTitle() {
    const title = document.getElementById('resource-window-title');
    if (!title) return;
    const projectId = getState('currentProjectId');
    const project = projectId ? await getDb().projects.get(projectId) : null;
    const fileName = project?.fileName || getState('currentFileName') || '';
    if (fileName && fileName !== 'translations' && fileName !== getState('currentFileName')) {
        const { setState } = await import('../core/state.js');
        setState({ currentFileName: fileName });
    }
    const langs = kind === 'glossary' ? await resolveGlossaryLangPair() : await resolveTmLangPair();
    const editing = fileName && fileName !== 'translations'
        ? t(kind === 'glossary' ? 'rw_glossary_editing' : 'rw_memory_editing', { file: fileName })
        : '';
    const pair = langs?.sourceLang && langs?.targetLang
        ? `${languageName(langs.sourceLang)} → ${languageName(langs.targetLang)}`
        : '';
    title.innerHTML = `${editing ? `<span class="rw-title-name">${escapeHtml(editing)}</span>` : ''}${pair ? `<span class="rw-title-file">${escapeHtml(pair)}</span>` : ''}`;
    syncDocumentTitle();
}

function writeBarActions() {
    const slot = document.getElementById('resource-window-actions');
    if (slot) slot.innerHTML = '';
}

async function writePair() {
    const pair = document.getElementById('rw-pair');
    if (!pair || !kind) return;
    const langs = kind === 'glossary'
        ? await resolveGlossaryLangPair()
        : await resolveTmLangPair();
    pair.textContent = langs?.sourceLang && langs?.targetLang
        ? `${langs.sourceLang} → ${langs.targetLang}`
        : '';
}

function ensureToolbar() {
    const { toolbar } = els();
    if (!toolbar) return;
    const stepKey = kind === 'glossary' ? step : 'table';
    if (toolbarKind !== kind || toolbarStep !== stepKey) {
        toolbarKind = kind;
        toolbarStep = stepKey;
        toolbar.innerHTML = kind === 'glossary' ? glossaryToolbar() : memoryToolbar();
    }
}

/**
 * @param {'glossary'|'memory'} next
 * @param {{ standalone?: boolean, initialStep?: 'table'|'find' }} [options]
 */
export async function openResourceWindow(next, options = {}) {
    if (!getState('currentProjectId')) return;
    const opening = kind !== next;
    const wantsFind = next === 'glossary' && options.initialStep === 'find';
    kind = next;
    standalone = Boolean(options.standalone);
    if (opening) {
        query = '';
        listFilter = 'all';
        selectedId = null;
        step = wantsFind ? 'find' : 'table';
        formDirty = false;
        deleteArmed = false;
        toolbarKind = null;
        findCandidates = [];
        findNote = '';
        extractSource = 'file';
        extractSort = 'relevance';
        extractPaste = '';
        extractTmxPairs = [];
        extractHidden = new Set();
        extractChecked = new Set();
        extractShowHidden = false;
        abortExtractAiDraft();
        extractAiDraftedKeys = new Set();
        glossaryDraft = null;
        pendingDuplicate = null;
        allowDuplicate = false;
        toolbarStep = null;
        searchInSource = true;
        searchInTarget = true;
        sortKey = next === 'glossary' ? 'term' : 'changed';
        sortDir = next === 'glossary' ? 'asc' : 'desc';
        rowLimit = MEMORY_PAGE;
        creating = false;
        editing = false;
        checkedIds = new Set();
        selectionDeleteArmed = false;
        memoryDraft = null;
        focusAfterPaint = null;
        say('');
        if (!standalone) {
            const activeId = getActiveSegmentId();
            returnSegmentId = activeId != null
                ? String(activeId)
                : (document.querySelector('#editor-container .segment-row.state-active')?.dataset.segmentId || null);
        }
    } else if (wantsFind) {
        step = 'find';
        extractShowHidden = false;
        creating = false;
        editing = false;
        formDirty = false;
        say('');
    }
    document.getElementById('workspace-selection')?.setAttribute('hidden', '');
    const editor = document.getElementById('editor-app');
    editor?.removeAttribute('hidden');
    editor?.classList.add('resource-window-open');
    syncDoorBack();
    const { root } = els();
    root?.classList.toggle('is-manager', kind === 'memory' || kind === 'glossary');
    await applyWindowTitle();
    syncDocumentTitle();
    writeBarActions();
    root?.removeAttribute('hidden');
    ensureToolbar();
    await writePair();
    if (wantsFind) {
        await loadFindCandidates();
    }
    await paintBody();
    if (!wantsFind) {
        document.getElementById('rw-search')?.focus();
    }
}

/**
 * Opens the Glossary manager directly on the Term extraction view.
 */
export async function openGlossaryTermExtraction() {
    return openResourceWindow('glossary', { initialStep: 'find' });
}

export function closeResourceWindow() {
    if (!kind) return;
    abortExtractAiDraft();
    if (standalone) {
        if (window.opener && !window.opener.closed) {
            window.opener.focus();
            window.close();
            return;
        }
        const url = new URL(window.location.href);
        url.searchParams.delete('room');
        url.searchParams.delete('project');
        window.location.assign(url.toString());
        return;
    }
    kind = null;
    toolbarKind = null;
    step = 'table';
    extractSort = 'relevance';
    document.getElementById('editor-app')?.classList.remove('resource-window-open');
    els().root?.classList.remove('is-manager');
    els().root?.setAttribute('hidden', '');
    if (returnSegmentId) {
        const segId = Number(returnSegmentId);
        if (Number.isFinite(segId) && segId > 0) {
            void import('./editor.js').then((mod) => mod.ensureSegmentMountedAndVisible(segId, { align: 'nearest', focus: true }));
        } else {
            const row = document.querySelector(`#editor-container .segment-row[data-segment-id="${CSS.escape(returnSegmentId)}"]`);
            row?.querySelector('.target-editor')?.focus();
        }
    }
}

function syncDoorBack() {
    const back = document.getElementById('resource-window-back');
    if (!back) return;
    const sameTab = standalone && !(window.opener && !window.opener.closed);
    back.hidden = standalone && !sameTab;
    back.textContent = sameTab ? t('rw_back_start') : t('rw_back');
}

export async function refreshResourceWindowLanguage() {
    if (!kind) return;
    toolbarKind = null;
    syncDoorBack();
    const { root } = els();
    root?.classList.toggle('is-manager', kind === 'memory' || kind === 'glossary');
    await applyWindowTitle();
    syncDocumentTitle();
    writeBarActions();
    ensureToolbar();
    void writePair();
    void paintBody();
}

/**
 * Opens the window when this tab was launched from Open in a new tab.
 */
export async function openRoomFromUrl() {
    const params = new URLSearchParams(window.location.search);
    const room = params.get('room');
    if (room !== 'glossary' && room !== 'memory') return;
    let projectId = Number(params.get('project'));
    let project = projectId ? await getDb().projects.get(projectId) : null;
    if (!project) {
        const recent = (await getDb().projects.orderBy('lastModified').reverse().toArray())
            .find((row) => row && row.format !== 'screenshots');
        if (recent) {
            project = recent;
            projectId = Number(recent.id);
        }
    }
    if (!project || !projectId) {
        params.delete('room');
        params.delete('project');
        const nextSearch = params.toString();
        window.history.replaceState({}, '', `${window.location.pathname}${nextSearch ? `?${nextSearch}` : ''}${window.location.hash}`);
        syncDocumentTitle();
        return;
    }
    const { setState } = await import('../core/state.js');
    const fileName = project?.fileName || '';
    setState({
        currentProjectId: projectId,
        currentFileType: project?.format || '',
        ...(fileName && fileName !== 'translations' ? { currentFileName: fileName } : {})
    });
    window.name = `algoloc-${room}-${projectId}`;
    const { updateExportMenuState } = await import('./export.js');
    updateExportMenuState();
    await openResourceWindow(room, { standalone: true });
}

function captureDrafts() {
    const add = document.getElementById('rw-add');
    if (add && (creating || formDirty)) {
        addDraft = {
            source: document.getElementById('rw-source')?.value || add.querySelector('[data-rw-field="source"]')?.value || '',
            target: document.getElementById('rw-target')?.value || add.querySelector('[data-rw-field="target"]')?.value || '',
            pos: add.querySelector('[data-rw-field="pos"]')?.value || '',
            definition: add.querySelector('[data-rw-field="def"]')?.value || '',
            notes: add.querySelector('[data-rw-field="notes"]')?.value || '',
            forbidden: Boolean(add.querySelector('[data-rw-field="forbidden"]')?.checked)
        };
    }
    document.querySelectorAll('[data-find-target]').forEach((input) => {
        const index = Number(input.getAttribute('data-find-target'));
        if (findCandidates[index]) findCandidates[index].suggestedTarget = input.value;
    });
    if (kind === 'memory' && (editing || creating || formDirty) && (document.getElementById('rw-source') || document.getElementById('rw-target') || document.getElementById('rw-context-key'))) {
        const source = readLive('rw-source');
        const target = readLive('rw-target');
        const contextKey = readLive('rw-context-key');
        memoryDraft = {
            source: source === null ? (memoryDraft?.source || '') : source,
            target: target === null ? (memoryDraft?.target || '') : target,
            contextKey: contextKey === null ? (memoryDraft?.contextKey ?? '') : contextKey
        };
        if (creating) {
            addDraft = {
                ...(addDraft || {}),
                source: memoryDraft.source,
                target: memoryDraft.target
            };
        }
    }
    const form = document.getElementById('rw-form');
    if (form && kind === 'glossary' && selectedId && (editing || formDirty)) mergeGlossaryDraft();
}

async function paintBody() {
    captureDrafts();
    const gen = ++paintGen;
    const { body, check } = els();
    if (!body || !kind) return;
    if (kind === 'glossary') await paintGlossary(body, check, gen);
    else await paintMemory(body, check, gen);
}

/**
 * @param {object} entry
 * @param {'term'|'source'} sourceKey
 * @returns {boolean}
 */
function matchesQuery(entry, sourceKey) {
    const needle = query.trim().toLowerCase();
    if (!needle) return true;
    if (!searchInSource && !searchInTarget) return false;
    const fields = [];
    if (searchInSource) fields.push(entry[sourceKey]);
    if (searchInTarget) fields.push(entry.target);
    return fields.some((value) => String(value || '').toLowerCase().includes(needle));
}

function glossaryMatchesQuery(entry) {
    return matchesQuery(entry, 'term');
}

/**
 * @param {object} entry
 * @returns {string}
 */
function glossaryWhen(entry) {
    const created = Number(entry.createdAt || 0);
    const updated = Number(entry.updatedAt || entry.createdAt || 0);
    if (!created && !updated) return '';
    const fmt = (stamp) => formatStamp(stamp);
    if (created && updated && updated - created > 60000) {
        return t('rw_added_changed', { added: fmt(created), changed: fmt(updated) });
    }
    return t('rw_added_on', { date: fmt(updated || created) });
}

/**
 * Date and time for manager stamps, e.g. "28 Sep, 14:11".
 * @param {number} stamp
 * @returns {string}
 */
function formatStamp(stamp) {
    return formatStampShared(stamp) || t('rw_none');
}

async function paintGlossary(body, check, gen) {
    const all = await fetchAllGlossaryEntries();
    const langPair = await resolveGlossaryLangPair();
    const entries = filterGlossaryEntriesByLangPair(all, langPair);
    if (gen !== paintGen) return;
    if (check) {
        check.innerHTML = '';
        check.hidden = true;
    }
    if (step === 'find') {
        body.innerHTML = findSectionHtml();
        mountManagerPickers(body);
        return;
    }

    // Storage is already per file; an "in this file" chip would only repeat the count.
    if (listFilter === 'file') listFilter = 'all';
    const noTargetIds = new Set(entries.filter((entry) => !String(entry.target || '').trim()).map((entry) => entry.id));
    const forbiddenIds = new Set(entries.filter((entry) => entry.status === 'forbidden').map((entry) => entry.id));
    const visible = sortEntries(entries.filter((entry) => {
        if (listFilter === 'empty' && !noTargetIds.has(entry.id)) return false;
        if (listFilter === 'forbidden' && !forbiddenIds.has(entry.id)) return false;
        return glossaryMatchesQuery(entry);
    }));
    const page = visible.slice(0, rowLimit);
    const scrollTop = body.querySelector('.rw-table-scroll')?.scrollTop || 0;
    const chips = [];
    const chip = (filter, count, pluralKey) => {
        if (!count) return;
        chips.push(`<button type="button" class="rw-chip" data-rw="filter" data-filter="${filter}" aria-pressed="${listFilter === filter ? 'true' : 'false'}">${escapeHtml(tp(pluralKey, count))}</button>`);
    };
    chip('empty', noTargetIds.size, 'rw_no_target_count');
    chip('forbidden', forbiddenIds.size, 'rw_forbidden_chip');
    const countLabel = tp('rw_terms', visible.length, {
        count: visible.length.toLocaleString(document.documentElement.lang || 'en')
    });
    const hiddenNote = !entries.length ? hiddenForeignLangNote('glossary', all, langPair) : '';
    const selected = entries.find((entry) => entry.id === selectedId) || null;
    if (!selected) selectedId = null;
    if (checkedIds.size) {
        const live = new Set(entries.map((entry) => entry.id));
        checkedIds.forEach((id) => {
            if (!live.has(id)) checkedIds.delete(id);
        });
    }
    const meta = `<div class="rw-meta"><p class="rw-count">${escapeHtml(countLabel)}</p>${chips.join('')}${glossarySortControl()}${selectionHtml('rw_delete_these_terms')}</div>`;

    body.innerHTML = `
      <div class="rw-manager is-table">
        <div class="rw-manager-main">
          ${entries.length || creating ? meta : ''}
          ${hiddenNote ? `<p class="rw-hint">${escapeHtml(hiddenNote)}</p>` : ''}
          ${!entries.length && !hiddenNote && !creating ? `<p class="rw-empty">${escapeHtml(t('rw_glossary_empty'))}</p>` : ''}
          ${entries.length && !visible.length && !creating ? `<p class="rw-hint">${escapeHtml(t('rw_none_in_view'))}</p>` : ''}
          ${creating && pendingDuplicate ? duplicateWarningHtml() : ''}
          ${(page.length || creating) ? glossaryTableHtml(page) : ''}
          ${visible.length > page.length ? `<button type="button" class="btn-secondary rw-btn rw-more" data-rw-body="more">${escapeHtml(t('rw_show_more'))}</button>` : ''}
        </div>
      </div>`;

    const scroller = body.querySelector('.rw-table-scroll');
    if (scroller) scroller.scrollTop = scrollTop;
    mountManagerPickers(body);
    bindColumnResize(body);
    ensureEditColumnFloor(body);
    focusPaintedField(body);
}

function mountManagerPickers(root) {
    root.querySelectorAll('select.rw-inline-control').forEach((select) => {
        replaceSelectWithListPicker(select, {
            className: 'list-picker--cell',
            ariaLabel: t('rw_col_pos')
        });
    });
    root.querySelectorAll('select[data-rw-sort], select[data-rw-extract-sort]').forEach((select) => {
        replaceSelectWithListPicker(select, {
            className: 'list-picker--sort'
        });
    });
}

/** Session-only column widths for the open manager table. @type {Record<string, number[]>} */
const savedColWidths = {};

const COLUMN_MIN_PX = 96;
/** Save + Delete + Cancel on one line (matches CSS `td.is-editing` floor). */
const COLUMN_EDIT_MIN_PX = 320;

/**
 * Floor while dragging: header label, or the open button row when that column is editing.
 * @param {HTMLTableElement} table
 * @param {number} colIndex
 * @returns {number}
 */
function columnResizeFloor(table, colIndex) {
    const heads = [...table.querySelectorAll('thead th')];
    const th = heads[colIndex];
    let floor = COLUMN_MIN_PX;
    const sortBtn = th?.querySelector('.rw-sort');
    if (sortBtn) {
        floor = Math.max(floor, Math.ceil(sortBtn.scrollWidth) + 16);
    }
    table.querySelectorAll(`tbody tr > :nth-child(${colIndex + 1})`).forEach((cell) => {
        if (!(cell instanceof HTMLElement)) return;
        const formActions = cell.querySelector('.rw-form-actions');
        const extractActions = cell.querySelector('.rw-extract-row-actions');
        if (formActions instanceof HTMLElement) {
            floor = Math.max(floor, Math.ceil(formActions.scrollWidth) + 28, COLUMN_EDIT_MIN_PX);
        } else if (extractActions instanceof HTMLElement) {
            floor = Math.max(floor, Math.ceil(extractActions.scrollWidth) + 28);
        } else if (cell.classList.contains('is-editing')) {
            floor = Math.max(floor, COLUMN_EDIT_MIN_PX);
        }
        const suggest = cell.querySelector('.rw-suggest');
        if (suggest instanceof HTMLElement) {
            floor = Math.max(floor, Math.ceil(suggest.scrollWidth) + 28);
        }
    });
    return floor;
}

/**
 * Opening a cell must not clip Save / Delete / Cancel. Closed columns may stay narrower.
 * @param {HTMLElement} root
 */
function ensureEditColumnFloor(root) {
    root.querySelectorAll('.rw-table').forEach((table) => {
        if (!(table instanceof HTMLTableElement)) return;
        const editing = table.querySelector('td.is-editing');
        if (!(editing instanceof HTMLElement) || !editing.parentElement) return;
        const heads = [...table.querySelectorAll('thead th')];
        const index = [...editing.parentElement.children].indexOf(editing);
        if (index < 0) return;
        const th = heads[index];
        if (!(th instanceof HTMLElement)) return;
        const floor = columnResizeFloor(table, index);
        const current = th.getBoundingClientRect().width;
        if (current >= floor - 0.5) return;
        table.style.tableLayout = 'fixed';
        th.style.width = `${floor}px`;
        th.style.minWidth = `${floor}px`;
        const key = table.classList.contains('rw-glossary-table') ? 'glossary' : 'memory';
        savedColWidths[key] = heads.map((cell) => Math.round(cell.getBoundingClientRect().width));
        savedColWidths[key][index] = floor;
    });
}

/**
 * Drag the edge between headers to resize. Sort clicks stay on the label button.
 * @param {HTMLElement} root
 */
function bindColumnResize(root) {
    root.querySelectorAll('.rw-table').forEach((table) => {
        const key = table.classList.contains('rw-glossary-table') ? 'glossary' : 'memory';
        const heads = [...table.querySelectorAll('thead th')];
        const saved = savedColWidths[key];
        if (saved?.length) {
            table.style.tableLayout = 'fixed';
            heads.forEach((th, index) => {
                if (th.classList.contains('rw-check-cell')) return;
                const width = saved[index];
                if (!width) return;
                th.style.width = `${width}px`;
                th.style.minWidth = `${width}px`;
            });
        }
        table.querySelectorAll('.rw-col-resize').forEach((handle) => {
            handle.addEventListener('pointerdown', (event) => {
                event.preventDefault();
                event.stopPropagation();
                const th = handle.closest('th');
                if (!th) return;
                const index = heads.indexOf(th);
                if (index < 0) return;
                const startX = event.clientX;
                const startW = th.getBoundingClientRect().width;
                const floor = columnResizeFloor(table, index);
                table.style.tableLayout = 'fixed';
                handle.classList.add('is-dragging');
                handle.setPointerCapture?.(event.pointerId);

                const onMove = (ev) => {
                    const next = Math.max(floor, Math.round(startW + (ev.clientX - startX)));
                    th.style.width = `${next}px`;
                    th.style.minWidth = `${next}px`;
                };
                const onUp = () => {
                    handle.classList.remove('is-dragging');
                    handle.releasePointerCapture?.(event.pointerId);
                    window.removeEventListener('pointermove', onMove);
                    window.removeEventListener('pointerup', onUp);
                    savedColWidths[key] = heads.map((cell) => Math.round(cell.getBoundingClientRect().width));
                };
                window.addEventListener('pointermove', onMove);
                window.addEventListener('pointerup', onUp);
            });
        });
    });
}

function suggestBlock(definition) {
    if (!isAiReady() || String(definition || '').trim()) return '';
    return `
      <div class="rw-suggest">
        <button type="button" class="btn-secondary rw-btn" data-rw-body="suggest">${escapeHtml(t('rw_suggest'))}</button>
      </div>`;
}

function duplicateWarningHtml() {
    if (!pendingDuplicate) return '';
    const text = pendingDuplicate.target
        ? t('rw_already', { term: pendingDuplicate.term, target: pendingDuplicate.target })
        : t('rw_already_empty', { term: pendingDuplicate.term });
    return `
      <p class="rw-dupe-warn" role="status">${escapeHtml(text)}
        <button type="button" class="rw-text-btn" data-rw-body="edit-existing" data-id="${pendingDuplicate.id}">${escapeHtml(t('rw_edit_that'))}</button>
        <button type="button" class="rw-text-btn" data-rw-body="add-anyway">${escapeHtml(t('rw_add_anyway'))}</button>
      </p>`;
}

/**
 * @param {Array<{ id?: string|number, source?: string }>} examples
 * @returns {string}
 */
function glossaryExamplesHtml(examples) {
    if (!examples.length) return '';
    const rows = examples.map((segment) => {
        const text = String(segment.source || '').replace(/\s+/g, ' ').trim();
        if (segment.id === undefined || segment.id === null || segment.id === '') {
            return `<p class="rw-example-text">${escapeHtml(text)}</p>`;
        }
        return `<button type="button" class="rw-example" data-rw-jump="${escapeHtml(String(segment.id))}" aria-label="${escapeHtml(text)}" data-tooltip="${escapeHtml(t('rw_go_segment'))}">${escapeHtml(text)}</button>`;
    }).join('');
    return `<div class="rw-examples"><p class="rw-context"><span>${escapeHtml(t('rw_examples'))}</span></p>${rows}</div>`;
}

/**
 * Visible candidates for the current Term extraction tab, in active sort order.
 * @returns {Array<object>}
 */
function getVisibleSortedCandidates() {
    const visible = findCandidates.filter((candidate) => {
        const key = String(candidate.term || '').trim().toLowerCase();
        const hidden = extractHidden.has(key);
        return extractShowHidden ? hidden : !hidden;
    });
    if (!extractShowHidden && visible.length > 1) {
        if (extractSort === 'appearance') {
            visible.sort((a, b) => (a.firstIndex ?? 0) - (b.firstIndex ?? 0) || a.term.localeCompare(b.term));
        } else if (extractSort === 'count') {
            visible.sort((a, b) => (b.count || 0) - (a.count || 0) || (b.score || 0) - (a.score || 0) || a.term.localeCompare(b.term));
        }
    }
    return visible;
}

/**
 * Asks the active Local AI provider for empty extract targets. Editable only; nothing is saved.
 */
async function suggestExtractTargets() {
    if (!isLocalAiAvailableForExtract() || extractAiBusy) return;
    const checkedUnfilled = [...extractChecked].filter((index) => {
        const candidate = findCandidates[index];
        return candidate && !candidate.alreadyInGlossary && !String(candidate.suggestedTarget || '').trim();
    });
    const visibleUnfilled = getVisibleSortedCandidates()
        .filter((candidate) => !candidate.alreadyInGlossary && !String(candidate.suggestedTarget || '').trim())
        .map((candidate) => findCandidates.indexOf(candidate))
        .filter((index) => index >= 0);
    const indexes = checkedUnfilled.length ? checkedUnfilled : visibleUnfilled;
    if (!indexes.length) return;

    extractAiAbort = new AbortController();
    const signal = extractAiAbort.signal;
    extractAiBusy = true;
    extractAiProgress = { done: 0, total: indexes.length };
    say(t('glossary_extract_ai_draft_busy', { done: 0, total: indexes.length }));
    await paintBody();

    try {
        const { draftTermTargetsWithLocalAi } = await import('../core/ai/termDraft.js');
        const { getProjectAiPreferences } = await import('../core/projectStore.js');
        const langs = await resolveGlossaryLangPair();
        const prefs = await getProjectAiPreferences(getState('currentProjectId')).catch(() => ({}));
        const result = await draftTermTargetsWithLocalAi({
            candidates: indexes.map((index) => ({
                index,
                term: findCandidates[index].term,
                example: findCandidates[index].example || ''
            })),
            sourceLang: langs?.sourceLang || '',
            targetLang: langs?.targetLang || '',
            projectInstructions: prefs?.projectInstructions || '',
            signal,
            onCandidateDraft: (index, text) => {
                const candidate = findCandidates[index];
                if (!candidate) return;
                const key = String(candidate.term || '').trim().toLowerCase();
                findCandidates[index] = { ...candidate, suggestedTarget: text };
                extractAiDraftedKeys.add(key);
                const input = document.querySelector(`[data-find-target="${index}"]`);
                if (input && !input.value.trim()) input.value = text;
            },
            onProgress: (info) => {
                extractAiProgress = info;
                const label = t('glossary_extract_ai_draft_busy', info);
                const live = document.querySelector('[data-extract-ai-progress]');
                if (live) live.textContent = label;
                say(label);
            }
        });
        if (signal !== extractAiAbort?.signal) return;
        if (!result.ok) {
            say(t('glossary_extract_ai_draft_failed'));
        } else {
            say(result.aborted ? '' : t('glossary_extract_ai_draft_ready'));
        }
    } catch {
        say(t('glossary_extract_ai_draft_failed'));
    } finally {
        if (extractAiAbort?.signal === signal) {
            extractAiAbort = null;
        }
        extractAiBusy = false;
        extractAiProgress = { done: 0, total: 0 };
        if (kind === 'glossary' && step === 'find') {
            await paintBody();
        }
    }
}

/**
 * Asks the connected provider for one term. Empty fields only. Nothing is saved.
 */
async function suggestCurrentTerm(form) {
    const root = form || document.getElementById('rw-form') || document.getElementById('rw-add');
    const existing = kind === 'glossary' && selectedId ? await getDb().glossary.get(selectedId) : null;
    const term = (root?.querySelector('#rw-source')?.value ?? existing?.term ?? '').trim();
    const target = (root?.querySelector('#rw-target')?.value ?? existing?.target ?? '').trim();
    const posEl = root?.querySelector('#rw-pos') || document.getElementById('rw-pos');
    const defEl = root?.querySelector('#rw-def') || document.getElementById('rw-def');
    if (!term) {
        say(t('rw_suggest_need_term'));
        return;
    }
    if (posEl?.value && defEl?.value.trim()) {
        say(t('rw_suggest_full'));
        return;
    }
    const button = root?.querySelector('[data-rw-body="suggest"]');
    if (button) button.disabled = true;
    if (root?.id === 'rw-form') formDirty = true;
    say(t('rw_suggest_working'));
    try {
        const { getAiCredentials } = await import('../core/aiSettings.js');
        const { sendChat } = await import('../core/ai/providers/registry.js');
        const { suggestGlossaryTerm } = await import('../core/termSuggest.js');
        const provider = getAiProvider();
        const langs = await resolveGlossaryLangPair(getState().currentProjectId);
        const result = await suggestGlossaryTerm({
            term,
            target,
            sourceLang: langs?.sourceLang || '',
            targetLang: langs?.targetLang || '',
            send: (messages) => sendChat(provider, getAiCredentials(provider), {
                messages,
                temperature: 0.2
            })
        });
        if (!result) {
            say(t('rw_suggest_none'));
            return;
        }
        if (result.definition && defEl && !defEl.value.trim()) defEl.value = result.definition;
        if (result.pos && posEl && !posEl.value) posEl.value = result.pos;
        if (result.pos && !posEl && selectedId) {
            const prev = glossaryDraft?.id === selectedId ? glossaryDraft : { id: selectedId };
            glossaryDraft = { ...prev, id: selectedId, pos: result.pos };
        }
        if (result.definition && !defEl && selectedId) {
            const prev = glossaryDraft?.id === selectedId ? glossaryDraft : { id: selectedId };
            if (!String(prev.definition || '').trim()) glossaryDraft = { ...prev, id: selectedId, definition: result.definition };
        }
        defEl?.dispatchEvent(new Event('input', { bubbles: true }));
        say(t('rw_suggest_ready'));
    } catch {
        say(t('rw_suggest_failed'));
    } finally {
        if (button) button.disabled = false;
    }
}

/**
 * Draft value for the open glossary row, otherwise the saved entry.
 * @param {object} entry
 * @param {string} key
 * @returns {string|boolean}
 */
function glossaryValue(entry, key) {
    const draft = glossaryDraft?.id === entry.id ? glossaryDraft : null;
    if (draft && draft[key] !== undefined) return draft[key];
    if (key === 'term') return entry.term || '';
    if (key === 'forbidden') return entry.status === 'forbidden';
    return entry[key] || '';
}

/**
 * Keeps fields that are not on screen. A click on one cell must not wipe the others.
 */
function mergeGlossaryDraft() {
    if (kind !== 'glossary' || !selectedId) return;
    const prev = glossaryDraft?.id === selectedId ? glossaryDraft : {};
    const read = (id) => {
        const el = document.getElementById(id);
        return el ? el.value : undefined;
    };
    const box = document.getElementById('rw-forbidden');
    glossaryDraft = {
        id: selectedId,
        term: read('rw-source') ?? prev.term,
        target: read('rw-target') ?? prev.target,
        pos: read('rw-pos') ?? prev.pos,
        definition: read('rw-def') ?? prev.definition,
        notes: read('rw-notes') ?? prev.notes,
        forbidden: box ? box.checked : prev.forbidden
    };
}

/**
 * @param {'source'|'target'|'pos'|'def'} field
 * @param {string} value
 * @returns {string}
 */
function glossaryControl(field, value) {
    if (field === 'pos') {
        return `<select id="rw-pos" class="rw-inline-control">${posOptions(value)}</select>`;
    }
    if (field === 'def') {
        return `<textarea id="rw-def" class="rw-inline-control" rows="3">${escapeHtml(value)}</textarea>`;
    }
    if (field === 'notes') {
        return `<textarea id="rw-notes" class="rw-inline-control" rows="3">${escapeHtml(value)}</textarea>`;
    }
    const id = field === 'source' ? 'rw-source' : 'rw-target';
    return `<input id="${id}" class="rw-inline-control" value="${escapeHtml(value)}" autocomplete="off" data-rw-field="${field}">`;
}

/**
 * @param {object[]} page
 * @param {Array<{ id?: string|number, source?: string }>} examples
 * @returns {string}
 */
function glossarySortControl() {
    const options = [
        ['term', 'rw_col_term'],
        ['target', 'rw_col_target'],
        ['pos', 'rw_col_pos'],
        ['def', 'rw_col_def'],
        ['notes', 'add_term_notes_label'],
        ['changed', 'rw_col_changed']
    ];
    const items = options.map(([key, label]) => `<option value="${key}"${sortKey === key ? ' selected' : ''}>${escapeHtml(t(label))}</option>`).join('');
    return `<label class="rw-sort-pick">${escapeHtml(t('rw_sort'))} <select data-rw-sort>${items}</select></label>`;
}

/**
 * @param {object} entry
 * @returns {string}
 */
function glossaryChangedLabel(entry) {
    const stamp = Number(entry.updatedAt || entry.createdAt || 0);
    if (!stamp) return '';
    return formatStampShared(stamp);
}

/**
 * @param {object[]} page
 * @returns {string}
 */
function glossaryTableHtml(page) {
    const allChecked = page.length > 0 && page.every((entry) => checkedIds.has(entry.id));
    const rows = [];
    if (creating) {
        const draft = addDraft || {};
        rows.push(`
          <tr class="rw-inline-edit">
            <td class="rw-check-cell"></td>
            <td class="rw-text-cell is-editing" data-field="source"><input id="rw-source" class="rw-inline-control" form="rw-add" data-rw-field="source" value="${escapeHtml(draft.source || '')}" autocomplete="off"></td>
            <td class="rw-text-cell is-editing" data-field="target"><form class="rw-add" id="rw-add"><input id="rw-target" class="rw-inline-control" data-rw-field="target" value="${escapeHtml(draft.target || '')}" autocomplete="off">${memoryActions('rw-add', 'rw_add_term', false)}</form></td>
            <td></td>
            <td></td>
            <td></td>
            <td class="rw-changed"></td>
          </tr>`);
    }
    page.forEach((entry) => {
        const live = editing && entry.id === selectedId;
        const field = live ? editField : '';
        const term = String(glossaryValue(entry, 'term') || '');
        const targetText = String(glossaryValue(entry, 'target') || '');
        const posCode = String(glossaryValue(entry, 'pos') || '');
        const definition = String(glossaryValue(entry, 'definition') || '');
        const notes = String(glossaryValue(entry, 'notes') || '');
        const forbidden = Boolean(glossaryValue(entry, 'forbidden'));
        const when = escapeHtml(glossaryChangedLabel(entry));
        if (live) {
            const openField = field === 'pos' || field === 'def' || field === 'target' || field === 'source' || field === 'notes' ? field : 'source';
            const valueFor = { pos: posCode, def: definition, target: targetText, notes, source: term };
            const control = glossaryControl(openField, valueFor[openField] ?? term);
            const forbiddenLine = field === 'target'
                ? `<label class="rw-forbidden-line"><input type="checkbox" id="rw-forbidden"${forbidden ? ' checked' : ''}> ${escapeHtml(t('rw_forbidden'))}</label>`
                : '';
            const cell = (name, display, pencilKey) => {
                const extra = name === 'pos' ? ' rw-pos' : '';
                if (field === name) {
                    const suggest = name === 'def' ? suggestBlock(definition) : '';
                    return `<td class="rw-text-cell is-editing${extra}" data-field="${name}"><form class="rw-form" id="rw-form">${control}${forbiddenLine}${memoryActions('rw-form', 'rw_save', true)}${suggest}</form></td>`;
                }
                return `<td class="rw-text-cell${extra}" data-field="${name}"><div class="rw-cell">${display}</div>${editButton(pencilKey, name)}</td>`;
            };
            const targetDisplay = targetText.trim()
                ? memoryCell(targetText)
                : `<span class="rw-muted">${escapeHtml(t('rw_no_target'))}</span>`;
            const forbiddenMark = forbidden ? ` <span class="rw-mark">${escapeHtml(t('rw_forbidden'))}</span>` : '';
            rows.push(`
              <tr class="rw-inline-edit" data-id="${entry.id}">
                <td class="rw-check-cell"><input type="checkbox" data-rw-check="${entry.id}" aria-label="${escapeHtml(t('rw_select_term_row'))}"${checkedIds.has(entry.id) ? ' checked' : ''}></td>
                ${cell('source', memoryCell(term), 'rw_edit_term')}
                ${cell('target', `${targetDisplay}${forbiddenMark}`, 'rw_edit_target')}
                ${cell('pos', escapeHtml(posCode ? formatPartOfSpeech(posCode) : ''), 'rw_edit_pos')}
                ${cell('def', memoryCell(definition), 'rw_edit_def')}
                ${cell('notes', memoryCell(notes), 'rw_edit_notes')}
                <td class="rw-changed">${when}</td>
              </tr>`);
            return;
        }
        const target = targetText.trim()
            ? memoryCell(targetText)
            : `<span class="rw-muted">${escapeHtml(t('rw_no_target'))}</span>`;
        const forbiddenMark = forbidden
            ? ` <span class="rw-mark">${escapeHtml(t('rw_forbidden'))}</span>`
            : '';
        const pos = posCode ? formatPartOfSpeech(posCode) : '';
        rows.push(`
          <tr data-id="${entry.id}" tabindex="${entry.id === selectedId ? '0' : '-1'}" aria-selected="${entry.id === selectedId ? 'true' : 'false'}" class="${entry.id === selectedId ? 'is-selected' : ''}">
            <td class="rw-check-cell"><input type="checkbox" data-rw-check="${entry.id}" aria-label="${escapeHtml(t('rw_select_term_row'))}"${checkedIds.has(entry.id) ? ' checked' : ''}></td>
            <td class="rw-text-cell" data-field="source"><div class="rw-cell">${memoryCell(term)}</div>${editButton('rw_edit_term', 'source')}</td>
            <td class="rw-text-cell" data-field="target"><div class="rw-cell">${target}${forbiddenMark}</div>${editButton('rw_edit_target', 'target')}</td>
            <td class="rw-pos rw-text-cell" data-field="pos"><div class="rw-cell">${escapeHtml(pos)}</div>${editButton('rw_edit_pos', 'pos')}</td>
            <td class="rw-text-cell" data-field="def"><div class="rw-cell">${memoryCell(definition)}</div>${editButton('rw_edit_def', 'def')}</td>
            <td class="rw-text-cell" data-field="notes"><div class="rw-cell">${memoryCell(notes)}</div>${editButton('rw_edit_notes', 'notes')}</td>
            <td class="rw-changed">${when}</td>
          </tr>`);
    });
    return `
      <div class="rw-table-scroll">
        <table class="rw-table rw-glossary-table">
          <thead><tr>
            <th class="rw-check-cell"><input type="checkbox" data-rw-check="page" aria-label="${escapeHtml(t('rw_select_term_page'))}"${allChecked ? ' checked' : ''}></th>
            ${sortHeader('term', t('rw_col_term'))}
            ${sortHeader('target', t('rw_col_target'))}
            ${sortHeader('pos', t('rw_col_pos'))}
            ${sortHeader('def', t('rw_col_def'))}
            ${sortHeader('notes', t('add_term_notes_label'))}
            ${sortHeader('changed', t('rw_col_changed'), { last: true })}
          </tr></thead>
          <tbody>${rows.join('')}</tbody>
        </table>
      </div>`;
}

function highlightTerm(example, term) {
    const text = String(example || '');
    const needle = String(term || '').trim();
    if (!text || !needle) return escapeHtml(text);
    const pattern = needle.split(/\s+/).map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('\\s+');
    const re = new RegExp(`(?<![\\p{L}\\p{N}])(${pattern})(?![\\p{L}\\p{N}])`, 'iu');
    const match = re.exec(text);
    if (!match) return escapeHtml(text);
    const at = match.index;
    return `${escapeHtml(text.slice(0, at))}<mark class="rw-extract-hit">${escapeHtml(match[1])}</mark>${escapeHtml(text.slice(at + match[1].length))}`;
}

function findSectionHtml() {
    const visible = getVisibleSortedCandidates();
    const hiddenCount = [...extractHidden].length;
    const aiDraftCount = visible.filter((c) => {
        const key = String(c.term || '').trim().toLowerCase();
        return !c.alreadyInGlossary && extractAiDraftedKeys.has(key) && Boolean(String(c.suggestedTarget || '').trim());
    }).length;
    const translationTargetCount = visible.filter((c) => {
        const key = String(c.term || '').trim().toLowerCase();
        const isAi = !c.alreadyInGlossary && extractAiDraftedKeys.has(key);
        return !isAi && Boolean(String(c.suggestedTarget || '').trim());
    }).length;
    const countLabel = extractShowHidden
        ? tp('rw_extract_hidden', visible.length)
        : tp('rw_extract_candidates', visible.length);
    const targetParts = [];
    if (!extractShowHidden && translationTargetCount) {
        targetParts.push(tp('rw_extract_targets', translationTargetCount));
    }
    if (!extractShowHidden && aiDraftCount) {
        targetParts.push(tp('rw_extract_ai_drafts', aiDraftCount));
    }
    const targetSummary = targetParts.length ? ` · ${targetParts.join(' · ')}` : '';

    const addable = visible.filter((candidate) => !candidate.alreadyInGlossary);
    const allChecked = addable.length > 0 && addable.every((candidate) => extractChecked.has(findCandidates.indexOf(candidate)));
    const rows = visible.map((candidate) => {
        const index = findCandidates.indexOf(candidate);
        const key = String(candidate.term || '').trim().toLowerCase();
        const checked = extractChecked.has(index);
        const isAiDrafted = !candidate.alreadyInGlossary && extractAiDraftedKeys.has(key) && Boolean(String(candidate.suggestedTarget || '').trim());
        const already = candidate.alreadyInGlossary
            ? `<span class="rw-flag">${escapeHtml(t('rw_find_already'))}</span>`
            : '';
        const addBtn = candidate.alreadyInGlossary || extractShowHidden
            ? ''
            : `<button type="button" class="btn-secondary rw-btn" data-rw-body="find-add-one" data-find-add="${index}" aria-label="${escapeHtml(t('rw_extract_add'))}" data-tooltip="${escapeHtml(t('rw_extract_add_tip'))}">${escapeHtml(t('rw_extract_add'))}</button>`;
        const tuck = extractShowHidden
            ? `<button type="button" class="btn-secondary rw-btn" data-rw-body="find-unhide" data-find-hide="${index}" aria-label="${escapeHtml(t('rw_extract_show'))}" data-tooltip="${escapeHtml(t('rw_extract_show_tip'))}">${escapeHtml(t('rw_extract_show'))}</button>`
            : `<button type="button" class="btn-secondary rw-btn" data-rw-body="find-hide" data-find-hide="${index}" aria-label="${escapeHtml(t('rw_extract_hide'))}" data-tooltip="${escapeHtml(t('rw_extract_hide_tip'))}">${escapeHtml(t('rw_extract_hide'))}</button>`;
        return `
          <tr data-find-index="${index}" class="${candidate.alreadyInGlossary ? 'is-in-glossary' : ''}${extractShowHidden ? ' is-hidden-term' : ''}">
            <td class="rw-check-cell"><input type="checkbox" data-find-index="${index}" aria-label="${escapeHtml(candidate.term)}"${checked ? ' checked' : ''}${candidate.alreadyInGlossary || extractShowHidden ? ' disabled' : ''}></td>
            <td>${escapeHtml(candidate.term)} ${already}</td>
            <td class="rw-num">${escapeHtml(String(candidate.count))}</td>
            <td>
              <input type="text" class="rw-extract-target-input" data-find-target="${index}" value="${escapeHtml(candidate.suggestedTarget || '')}" placeholder="${escapeHtml(t('rw_extract_target_ph'))}" aria-label="${escapeHtml(t('rw_col_target'))}"${candidate.alreadyInGlossary || extractShowHidden ? ' disabled' : ''}>
              ${isAiDrafted ? `<div class="rw-extract-ai-hint">${escapeHtml(t('glossary_extract_ai_draft_hint'))}</div>` : ''}
            </td>
            <td>
              <input type="text" class="rw-extract-def-input" data-find-def="${index}" value="${escapeHtml(candidate.definition || '')}" placeholder="${escapeHtml(t('rw_extract_def_ph'))}" aria-label="${escapeHtml(t('rw_col_def'))}"${candidate.alreadyInGlossary || extractShowHidden ? ' disabled' : ''}>
            </td>
            <td class="rw-extract-example">${highlightTerm(candidate.example, candidate.term)}</td>
            <td class="rw-extract-row-actions"><div class="rw-extract-row-actions-inner">${addBtn}${tuck}</div></td>
          </tr>`;
    }).join('');

    const tuckedAway = !extractShowHidden && hiddenCount > 0 && !visible.length;
    const empty = tuckedAway
        ? `<p class="rw-hint">${escapeHtml(t('rw_extract_all_hidden'))}</p>`
        : (findNote
            ? `<p class="rw-hint">${escapeHtml(t(findNote))}</p>`
            : (findCandidates.length && !visible.length
                ? `<p class="rw-hint">${escapeHtml(t('rw_none_in_view'))}</p>`
                : ''));

    const selectedCount = [...extractChecked].filter((i) => {
        const c = findCandidates[i];
        return c && !c.alreadyInGlossary;
    }).length;
    const checkedEmptyCount = [...extractChecked].filter((i) => {
        const c = findCandidates[i];
        return c && !c.alreadyInGlossary && !String(c.suggestedTarget || '').trim();
    }).length;
    const visibleEmptyCount = extractShowHidden
        ? 0
        : visible.filter((c) => !c.alreadyInGlossary && !String(c.suggestedTarget || '').trim()).length;
    const aiReady = isAiReady();
    const aiBtnLabel = checkedEmptyCount > 0
        ? tp('glossary_extract_ai_draft_selected_btn', checkedEmptyCount)
        : t('glossary_extract_ai_draft_btn');
    const showAiControl = isLocalAiViewOnForExtract() && !extractShowHidden && (visibleEmptyCount > 0 || extractAiBusy);
    const aiBtn = showAiControl
        ? (extractAiBusy
            ? `<span class="rw-extract-ai-busy" role="status" aria-live="polite"><span class="inline-spinner" aria-hidden="true"></span><span data-extract-ai-progress>${escapeHtml(t('glossary_extract_ai_draft_busy', extractAiProgress))}</span></span><button type="button" class="btn-secondary rw-btn" data-rw-body="find-ai-cancel">${escapeHtml(t('cancel_button'))}</button>`
            : (aiReady
                ? `<button type="button" class="btn-secondary rw-btn" data-rw-body="find-ai">${escapeHtml(aiBtnLabel)}</button>`
                : `<button type="button" class="btn-secondary rw-btn" data-rw-body="find-ai" aria-disabled="true" data-tooltip="${escapeHtml(t('glossary_extract_ai_draft_disabled_tip'))}">${escapeHtml(aiBtnLabel)}</button>`))
        : '';
    const sortPick = findCandidates.length > 1 && !extractShowHidden
        ? `<label class="rw-sort-pick rw-extract-sort">
             <span>${escapeHtml(t('rw_extract_sort_label'))}</span>
             <select data-rw-extract-sort aria-label="${escapeHtml(t('rw_extract_sort_label'))}">
               <option value="relevance"${extractSort === 'relevance' ? ' selected' : ''}>${escapeHtml(t('rw_extract_sort_relevance'))}</option>
               <option value="appearance"${extractSort === 'appearance' ? ' selected' : ''}>${escapeHtml(t('rw_extract_sort_appearance'))}</option>
               <option value="count"${extractSort === 'count' ? ' selected' : ''}>${escapeHtml(t('rw_extract_sort_count'))}</option>
             </select>
           </label>`
        : '';
    const selection = selectedCount
        ? `<div class="rw-extract-actions">
             <span class="rw-count">${escapeHtml(tp('rw_selected', selectedCount))}</span>
             <button type="button" class="btn-primary rw-btn" data-rw-body="find-add">${escapeHtml(t('rw_find_add'))}</button>
             ${aiBtn}
           </div>`
        : (aiBtn ? `<div class="rw-extract-actions">${aiBtn}</div>` : '');

    return `
      <section class="rw-extract">
        <div class="rw-extract-meta">
          ${hiddenCount ? `<button type="button" class="rw-text-btn" data-rw-body="find-show-hidden">${escapeHtml(extractShowHidden ? t('rw_extract_show_candidates') : tp('rw_extract_show_hidden', hiddenCount))}</button>` : ''}
          ${(findCandidates.length || extractShowHidden) ? `<p class="rw-count">${escapeHtml(countLabel)}${targetSummary}</p>` : ''}
          ${sortPick}
          ${selection}
        </div>
        ${empty}
        ${visible.length ? `
          <div class="rw-table-scroll">
            <table class="rw-table rw-extract-table">
              <thead><tr>
                <th class="rw-check-cell"><input type="checkbox" data-find-index="page" aria-label="${escapeHtml(t('rw_select_term_page'))}"${allChecked ? ' checked' : ''}></th>
                <th>${escapeHtml(t('rw_extract_col_term'))}</th>
                <th class="rw-num">${escapeHtml(t('rw_extract_col_count'))}</th>
                <th>${escapeHtml(t('rw_col_target'))}</th>
                <th>${escapeHtml(t('rw_col_def'))}</th>
                <th>${escapeHtml(t('rw_extract_example'))}</th>
                <th></th>
              </tr></thead>
              <tbody>${rows}</tbody>
            </table>
          </div>` : ''}
      </section>`;
}

/**
 * @param {string} text
 * @returns {string}
 */
function memoryCell(text) {
    const html = renderInlineTokens(String(text || ''), getEditorTagProfile(), { showSpaces: false });
    const needle = query.trim();
    if (!needle || !html) return html;
    const holder = document.createElement('div');
    holder.innerHTML = html;
    const nodes = [];
    const walker = document.createTreeWalker(holder, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) nodes.push(walker.currentNode);
    const q = needle.toLowerCase();
    nodes.forEach((node) => {
        const value = node.nodeValue || '';
        const index = value.toLowerCase().indexOf(q);
        if (index < 0 || !node.parentNode) return;
        const mark = document.createElement('mark');
        mark.className = 'rw-hit';
        mark.textContent = value.slice(index, index + needle.length);
        const after = value.slice(index + needle.length);
        node.nodeValue = value.slice(0, index);
        node.parentNode.insertBefore(mark, node.nextSibling);
        if (after) node.parentNode.insertBefore(document.createTextNode(after), mark.nextSibling);
    });
    return holder.innerHTML;
}

/**
 * @param {object} entry
 * @returns {string}
 */
function changedLabel(entry) {
    const stamp = Number(entry.updatedAt || entry.createdAt || 0);
    return formatStamp(stamp);
}

/**
 * @param {object} entry
 * @returns {number|string}
 */
function sortValue(entry) {
    if (sortKey === 'target') return String(entry.target || '').toLowerCase();
    if (sortKey === 'changed') return Number(entry.updatedAt || entry.createdAt || 0);
    if (sortKey === 'origin') return String(entry.origin || '');
    if (sortKey === 'pos') return String(entry.pos || '').toLowerCase();
    if (sortKey === 'def') return String(entry.definition || '').toLowerCase();
    if (sortKey === 'notes') return String(entry.notes || '').toLowerCase();
    if (sortKey === 'term' || sortKey === 'source') return String(entry.term || entry.source || '').toLowerCase();
    return Number(entry.id) || 0;
}

/**
 * @param {object[]} entries
 * @returns {object[]}
 */
function sortEntries(entries) {
    const dir = sortDir === 'asc' ? 1 : -1;
    return [...entries].sort((a, b) => {
        const left = sortValue(a);
        const right = sortValue(b);
        if (left < right) return -1 * dir;
        if (left > right) return 1 * dir;
        return (Number(a.id) || 0) - (Number(b.id) || 0);
    });
}

/**
 * @param {object} entry
 * @returns {boolean}
 */
function memoryMatchesQuery(entry) {
    return matchesQuery(entry, 'source');
}

async function paintMemory(body, check, gen) {
    const all = await fetchAllTmEntries();
    const langPair = await resolveTmLangPair();
    const entries = all.filter((entry) => matchesLangPair(entry, langPair.sourceLang, langPair.targetLang));
    if (gen !== paintGen) return;
    const differentIds = differentTranslationIds(entries);
    const copies = exactCopyIdsToDrop(entries);
    const hasReferences = entries.some((entry) => entry.origin === 'Reference');
    const visible = sortEntries(entries.filter((entry) => {
        if (listFilter === 'different' && !differentIds.has(entry.id)) return false;
        return memoryMatchesQuery(entry);
    }));
    const page = visible.slice(0, rowLimit);
    const scrollTop = body.querySelector('.rw-table-scroll')?.scrollTop || 0;

    if (check) {
        check.innerHTML = '';
        check.hidden = true;
    }
    const metaBits = [];
    if (differentIds.size) {
        const count = differentIds.size;
        metaBits.push(`<button type="button" class="rw-chip" data-rw="filter" data-filter="different" aria-pressed="${listFilter === 'different' ? 'true' : 'false'}">${escapeHtml(tp('rw_different', count))}</button>`);
    }
    const countLabel = tp('rw_units', visible.length, {
        count: visible.length.toLocaleString(document.documentElement.lang || 'en')
    });
    const exactLabel = tp('rw_exact', copies.length);
    const hiddenNote = !entries.length ? hiddenForeignLangNote('tm', all, langPair) : '';
    const selected = entries.find((entry) => entry.id === selectedId) || null;
    if (!selected) {
        selectedId = null;
        if (!creating) editing = false;
    }
    if (checkedIds.size) {
        const live = new Set(entries.map((entry) => entry.id));
        checkedIds.forEach((id) => {
            if (!live.has(id)) checkedIds.delete(id);
        });
    }
    const meta = `<div class="rw-meta"><p class="rw-count">${escapeHtml(countLabel)}${copies.length ? ` <span class="rw-copies">${escapeHtml(exactLabel)} <button type="button" class="rw-text-btn" data-rw="drop-copies">${escapeHtml(t('rw_remove'))}</button></span>` : ''}</p>${metaBits.join('')}${selectionHtml('rw_delete_these')}</div>`;

    body.innerHTML = `
      <div class="rw-manager is-table">
        <div class="rw-manager-main">
          ${entries.length ? meta : ''}
          ${hiddenNote ? `<p class="rw-hint">${escapeHtml(hiddenNote)}</p>` : ''}
          ${!entries.length && !hiddenNote && !creating ? `<p class="rw-empty">${escapeHtml(t('rw_memory_empty'))}</p>` : ''}
          ${entries.length && !visible.length && !creating ? `<p class="rw-hint">${escapeHtml(t('rw_none_in_view'))}</p>` : ''}
          ${(page.length || creating) ? memoryTableHtml(page, hasReferences) : ''}
          ${visible.length > page.length ? `<button type="button" class="btn-secondary rw-btn rw-more" data-rw-body="more">${escapeHtml(t('rw_show_more'))}</button>` : ''}
        </div>
      </div>`;

    const scroller = body.querySelector('.rw-table-scroll');
    if (scroller) scroller.scrollTop = scrollTop;
    bindColumnResize(body);
    ensureEditColumnFloor(body);
    focusPaintedField(body);
}

/**
 * @param {string} labelKey
 * @param {string} field
 * @returns {string}
 */
function editButton(labelKey, field) {
    const label = t(labelKey);
    return `<button type="button" class="rw-edit" data-rw-body="edit" data-field="${field}" aria-label="${escapeHtml(label)}" data-tooltip="${escapeHtml(label)}"><svg viewBox="0 0 24 24" aria-hidden="true" width="16" height="16"><path d="M4 20h4l10.5-10.5a1.5 1.5 0 0 0 0-2.1l-1.9-1.9a1.5 1.5 0 0 0-2.1 0L4 16v4z" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linejoin="round"/><path d="M13.5 6.5l4 4" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round"/></svg></button>`;
}

/**
 * The same writing surface as a segment in the editor: chips, then plain text on save.
 * @param {string} id
 * @param {string} plain
 * @param {string} labelKey
 * @returns {string}
 */
function liveBox(id, plain, labelKey) {
    const html = renderInlineTokens(String(plain || ''), getEditorTagProfile(), { showSpaces: false });
    const field = id === 'rw-source' ? 'source' : 'target';
    return `<div class="text-box rw-live" id="${id}" contenteditable="true" role="textbox" spellcheck="true" autocorrect="off" autocapitalize="off" aria-label="${escapeHtml(t(labelKey))}" data-rw-field="${field}">${html}</div>`;
}

/**
 * @param {string} id
 * @returns {string|null}
 */
function readLive(id) {
    const el = document.getElementById(id);
    if (!el) return null;
    if (el instanceof HTMLTextAreaElement || el instanceof HTMLInputElement) return el.value;
    return extractPlainTextFromElement(el, getEditorTagProfile());
}

/**
 * @param {HTMLElement|null} el
 */
function focusLive(el) {
    if (!el) return;
    el.focus();
    if (el.isContentEditable) {
        const range = document.createRange();
        range.selectNodeContents(el);
        range.collapse(false);
        const selection = window.getSelection();
        selection?.removeAllRanges();
        selection?.addRange(range);
        return;
    }
    if (typeof el.setSelectionRange === 'function') {
        const end = String(el.value || '').length;
        el.setSelectionRange(end, end);
    }
}

/**
 * @param {HTMLElement} body
 */
function focusPaintedField(body) {
    const field = focusAfterPaint;
    focusAfterPaint = null;
    if (field === 'row' && selectedId) {
        body.querySelector(`tr[data-id="${selectedId}"]`)?.focus();
        return;
    }
    const id = field === 'target' ? 'rw-target'
        : field === 'def' ? 'rw-def'
            : field === 'pos' ? 'rw-pos'
                : field === 'notes' ? 'rw-notes'
                    : field === 'source' ? 'rw-source' : '';
    if (!id) return;
    focusLive(document.getElementById(id));
}

/**
 * Checked-row delete, in the count row rather than under the table.
 * @param {string} confirmKey
 * @returns {string}
 */
function selectionHtml(confirmKey) {
    if (!checkedIds.size) return '';
    const label = tp('rw_selected', checkedIds.size);
    return `<div class="rw-selection"><span>${escapeHtml(label)}</span><button type="button" class="btn-secondary rw-btn rw-delete" data-rw-body="delete-selected">${escapeHtml(selectionDeleteArmed ? t(confirmKey) : t('rw_delete'))}</button></div>`;
}

/**
 * @param {string} source
 * @param {string} target
 * @param {string} submitKey
 * @param {{ entry?: object|null, isNew?: boolean }} [options]
 * @returns {string}
 */
/**
 * @param {'source'|'target'} field
 * @param {string} plain
 * @param {boolean} live
 * @returns {string}
 */
function memoryTextCell(field, plain, live, hint = true, actions = '') {
    const labelKey = field === 'source' ? 'rw_col_source' : 'rw_col_target';
    const editKey = field === 'source' ? 'rw_edit_source' : 'rw_edit_target';
    if (live) {
        const id = field === 'source' ? 'rw-source' : 'rw-target';
        return `<td class="rw-text-cell is-editing" data-field="${field}">${liveBox(id, plain, labelKey)}${actions}</td>`;
    }
    const pencil = hint ? editButton(editKey, field) : '';
    return `<td class="rw-text-cell" data-field="${field}"><div class="rw-cell">${memoryCell(plain)}</div>${pencil}</td>`;
}

/**
 * @param {string} labelKey
 * @param {string} text
 * @param {number} cols
 * @returns {string}
 */
function contextRow(labelKey, text, cols) {
    const value = String(text || '').trim();
    if (!value) return '';
    return `<tr class="rw-ctx-row"><td colspan="${cols}"><div class="rw-ctx"><p class="rw-ctx-label">${escapeHtml(t(labelKey))}</p><div class="rw-cell">${memoryCell(value)}</div></div></td></tr>`;
}

/**
 * Previous and next segments are already the rows above and below, until a search
 * pulls this one away from them.
 * @param {string} context
 * @param {object|undefined} neighbor
 * @returns {string}
 */
function contextIfMissing(context, neighbor) {
    if (!query.trim()) return '';
    const value = String(context || '').trim();
    if (!value) return '';
    const beside = String(neighbor?.source || '').trim();
    if (beside && beside === value) return '';
    return value;
}

/**
 * @param {string} formId
 * @param {string} submitKey
 * @param {number} cols
 * @param {boolean} canDelete
 * @returns {string}
 */
function memoryActions(formId, submitKey, canDelete) {
    return `<form class="${formId === 'rw-add' ? 'rw-add' : 'rw-form'}" id="${formId}"><div class="rw-form-actions"><button type="submit" class="btn-primary rw-btn">${escapeHtml(t(submitKey))}</button>${canDelete ? `<button type="button" class="btn-secondary rw-btn rw-delete" data-rw-body="delete">${escapeHtml(deleteArmed ? t('rw_delete_confirm') : t('rw_delete'))}</button>` : ''}<button type="button" class="btn-secondary rw-btn" data-rw-body="cancel">${escapeHtml(t('cancel_button'))}</button></div></form>`;
}

/**
 * @param {'source'|'target'|'changed'|'origin'|'term'|'pos'|'def'|'notes'} key
 * @param {string} label
 * @param {{ last?: boolean }} [opts]
 * @returns {string}
 */
function sortHeader(key, label, opts = {}) {
    const active = sortKey === key;
    const aria = active ? (sortDir === 'asc' ? 'ascending' : 'descending') : 'none';
    const resize = opts.last
        ? ''
        : `<span class="rw-col-resize" role="separator" aria-orientation="vertical" aria-label="${escapeHtml(t('rw_col_resize'))}"></span>`;
    return `<th aria-sort="${aria}"><button type="button" class="rw-sort${active ? ' is-active' : ''}" data-sort="${key}">${escapeHtml(label)}</button>${resize}</th>`;
}

/**
 * @param {object[]} page
 * @param {boolean} hasReferences
 * @returns {string}
 */
function memoryTableHtml(page, hasReferences) {
    const allChecked = page.length > 0 && page.every((entry) => checkedIds.has(entry.id));
    const cols = 4 + (hasReferences ? 1 : 0);
    const rows = [];
    if (creating) {
        const draft = addDraft || {};
        rows.push(`<tr class="rw-inline-edit"><td class="rw-check-cell"></td>${memoryTextCell('source', draft.source || '', true)}${memoryTextCell('target', draft.target || '', true, false, memoryActions('rw-add', 'rw_add_unit', false))}<td class="rw-changed"></td>${hasReferences ? '<td></td>' : ''}</tr>`);
    }
    page.forEach((entry, index) => {
        const liveSource = editing && !creating && entry.id === selectedId && editField === 'source';
        const liveTarget = editing && !creating && entry.id === selectedId && editField === 'target';
        const source = liveSource && memoryDraft && formDirty ? memoryDraft.source : (entry.source || '');
        const target = liveTarget && memoryDraft && formDirty ? memoryDraft.target : (entry.target || '');
        if (liveSource || liveTarget) {
            const contextKeyVal = memoryDraft && formDirty && memoryDraft.contextKey !== undefined
                ? memoryDraft.contextKey
                : (entry.contextKey || '');
            if (entry.origin !== 'Reference') {
                rows.push(
                    `<tr class="rw-ctx-row rw-context-key-edit-row"><td colspan="${cols}"><div class="rw-ctx rw-ctx-edit"><label class="rw-ctx-label" for="rw-context-key">${escapeHtml(t('tm_context_key_label'))}</label><input type="text" id="rw-context-key" class="rw-context-key-input" value="${escapeHtml(contextKeyVal)}" placeholder="${escapeHtml(t('tm_context_key_placeholder'))}" autocomplete="off"></div></td></tr>`
                );
            } else if (entry.contextKey) {
                rows.push(contextRow('tm_context_key_label', entry.contextKey, cols));
            }
            rows.push(contextRow('rw_before', contextIfMissing(entry.prevSource, page[index - 1]), cols));
            rows.push(`
              <tr class="rw-inline-edit" data-id="${entry.id}">
                <td class="rw-check-cell"><input type="checkbox" data-rw-check="${entry.id}" aria-label="${escapeHtml(t('rw_select_row'))}"${checkedIds.has(entry.id) ? ' checked' : ''}></td>
                ${memoryTextCell('source', liveSource ? source : (entry.source || ''), liveSource, false, liveSource ? memoryActions('rw-form', 'rw_save', true) : '')}
                ${memoryTextCell('target', liveTarget ? target : (entry.target || ''), liveTarget, false, liveTarget ? memoryActions('rw-form', 'rw_save', true) : '')}
                <td class="rw-changed">${escapeHtml(changedLabel(entry))}</td>
                ${hasReferences ? `<td>${escapeHtml(entry.origin === 'Reference' ? t('rw_origin_reference') : t('rw_origin_main'))}</td>` : ''}
              </tr>`);
            rows.push(contextRow('rw_after', contextIfMissing(entry.nextSource, page[index + 1]), cols));
            return;
        }
        const origin = entry.origin === 'Reference' ? t('rw_origin_reference') : t('rw_origin_main');
        rows.push(`
          <tr data-id="${entry.id}" tabindex="${entry.id === selectedId ? '0' : '-1'}" aria-selected="${entry.id === selectedId ? 'true' : 'false'}" class="${entry.id === selectedId ? 'is-selected' : ''}">
            <td class="rw-check-cell"><input type="checkbox" data-rw-check="${entry.id}" aria-label="${escapeHtml(t('rw_select_row'))}"${checkedIds.has(entry.id) ? ' checked' : ''}></td>
            ${memoryTextCell('source', entry.source || '', false)}
            ${memoryTextCell('target', entry.target || '', false)}
            <td class="rw-changed">${escapeHtml(changedLabel(entry))}</td>
            ${hasReferences ? `<td>${escapeHtml(origin)}</td>` : ''}
          </tr>`);
    });
    return `
      <div class="rw-table-scroll">
        <table class="rw-table rw-memory-table">
          <thead><tr>
            <th class="rw-check-cell"><input type="checkbox" data-rw-check="page" aria-label="${escapeHtml(t('rw_select_page'))}"${allChecked ? ' checked' : ''}></th>
            ${sortHeader('source', t('rw_col_source'))}
            ${sortHeader('target', t('rw_col_target'))}
            ${sortHeader('changed', t('rw_col_changed'), { last: !hasReferences })}
            ${hasReferences ? sortHeader('origin', t('rw_col_origin'), { last: true }) : ''}
          </tr></thead>
          <tbody>${rows.join('')}</tbody>
        </table>
      </div>`;
}

async function refreshPane() {
    if (kind === 'glossary') {
        const { renderGlossaryPanel } = await import('./glossaryPanel.js');
        await renderGlossaryPanel();
    } else {
        const { renderTmPanel } = await import('./tmPanel.js');
        await renderTmPanel();
    }
}

async function saveNewGlossary() {
    const term = (document.getElementById('rw-source')?.value || '').trim();
    const target = (document.getElementById('rw-target')?.value || '').trim();
    if (!term) {
        say(t('rw_suggest_need_term'));
        return;
    }
    const langs = await resolveGlossaryLangPair();
    const entries = filterGlossaryEntriesByLangPair(await fetchAllGlossaryEntries(), langs);
    const existing = entries.find((entry) => String(entry.term || '').trim().toLowerCase() === term.toLowerCase());
    if (existing && !allowDuplicate) {
        pendingDuplicate = { id: existing.id, term: existing.term, target: existing.target || '' };
        await paintBody();
        return;
    }
    const langPair = buildLangPair(langs.sourceLang, langs.targetLang);
    const id = await addGlossaryEntry({
        term,
        target,
        pos: document.getElementById('rw-pos')?.value || '',
        definition: (document.getElementById('rw-def')?.value || '').trim(),
        notes: (document.getElementById('rw-notes')?.value || '').trim(),
        langPair,
        origin: 'Main',
        status: document.getElementById('rw-forbidden')?.checked ? 'forbidden' : ''
    });
    addDraft = null;
    pendingDuplicate = null;
    allowDuplicate = false;
    creating = false;
    formDirty = false;
    selectedId = id || null;
    note(t('rw_added'));
    await refreshPane();
}

async function saveNewMemory() {
    const source = (readLive('rw-source') || '').trim();
    const target = (readLive('rw-target') || '').trim();
    if (!source || !target) {
        say(t('rw_need_both'));
        return;
    }
    const langs = await resolveTmLangPair();
    const langPair = buildLangPair(langs.sourceLang, langs.targetLang);
    await bulkAddTmEntries([{ source, target, langPair, origin: 'Main' }]);
    addDraft = null;
    creating = false;
    editing = false;
    formDirty = false;
    note(t('rw_unit_added'));
    await refreshPane();
}

async function loadHiddenTerms() {
    extractHidden = new Set();
    const projectId = normalizeProjectId(getState('currentProjectId'));
    if (!projectId) return;
    try {
        const rows = await getDb().termHidden.where('projectId').equals(projectId).toArray();
        rows.forEach((row) => {
            const key = String(row.term || '').trim().toLowerCase();
            if (key) extractHidden.add(key);
        });
    } catch {
        /* store may be missing until Dexie opens on v12 */
    }
}

/**
 * @param {string} term
 */
async function hideExtractTerm(term) {
    const key = String(term || '').trim().toLowerCase();
    if (!key) return;
    extractHidden.add(key);
    const projectId = normalizeProjectId(getState('currentProjectId'));
    if (!projectId) return;
    try {
        const existing = await getDb().termHidden.where('[projectId+term]').equals([projectId, key]).first();
        if (!existing) await getDb().termHidden.add({ projectId, term: key });
    } catch {
        /* session-only if Dexie write fails */
    }
}

/**
 * @param {string} term
 */
async function unhideExtractTerm(term) {
    const key = String(term || '').trim().toLowerCase();
    if (!key) return;
    extractHidden.delete(key);
    const projectId = normalizeProjectId(getState('currentProjectId'));
    if (!projectId) return;
    try {
        const existing = await getDb().termHidden.where('[projectId+term]').equals([projectId, key]).first();
        if (existing) await getDb().termHidden.delete(existing.id);
    } catch {
        /* the in-memory set already dropped it */
    }
}

/**
 * @returns {Promise<Array<{ source: string, target: string }>>}
 */
async function extractPairsFromSource() {
    if (extractSource === 'file') return segmentPairs();
    if (extractSource === 'memory') {
        const all = await fetchAllTmEntries();
        const langPair = await resolveTmLangPair();
        return all
            .filter((entry) => matchesLangPair(entry, langPair.sourceLang, langPair.targetLang))
            .map((entry) => ({ source: entry.source || '', target: entry.target || '' }));
    }
    if (extractSource === 'tmx') return extractTmxPairs;
    if (extractSource === 'paste') {
        return extractPaste.split(/\r?\n/).map((line) => {
            const trimmed = line.trim();
            if (!trimmed) return null;
            const tab = trimmed.indexOf('\t');
            if (tab >= 0) {
                return { source: trimmed.slice(0, tab).trim(), target: trimmed.slice(tab + 1).trim() };
            }
            return { source: trimmed, target: '' };
        }).filter(Boolean);
    }
    return [];
}

async function loadFindCandidates() {
    await loadHiddenTerms();
    const pairs = await extractPairsFromSource();
    if (!pairs.length) {
        findNote = extractSource === 'memory'
            ? 'rw_find_no_memory'
            : (extractSource === 'paste' ? 'rw_find_empty' : 'rw_find_no_file');
        findCandidates = [];
        extractChecked = new Set();
        return;
    }
    const langs = await resolveGlossaryLangPair();
    const entries = filterGlossaryEntriesByLangPair(
        await fetchAllGlossaryEntries(),
        langs
    );
    const found = extractTermCandidates(pairs, {
        existingTerms: entries.map((entry) => entry.term),
        sourceLang: langs.sourceLang || 'en',
        targetLang: langs.targetLang || '',
        hiddenTerms: extractShowHidden ? [] : [...extractHidden]
    });
    findNote = found.length ? '' : 'rw_find_empty';
    findCandidates = found;
    extractChecked = new Set();
}

async function saveGlossaryForm() {
    mergeGlossaryDraft();
    const existing = selectedId ? await getDb().glossary.get(selectedId) : null;
    const draft = glossaryDraft?.id === selectedId ? glossaryDraft : {};
    const term = String(draft.term ?? existing?.term ?? '').trim();
    const target = String(draft.target ?? existing?.target ?? '').trim();
    if (!term) {
        say(t('rw_suggest_need_term'));
        return;
    }
    const status = draft.forbidden !== undefined
        ? (draft.forbidden ? 'forbidden' : '')
        : (existing?.status || '');
    formDirty = false;
    deleteArmed = false;
    editing = false;
    glossaryDraft = null;
    focusAfterPaint = 'row';
    await updateGlossaryEntry(selectedId, {
        term,
        target,
        pos: String(draft.pos ?? existing?.pos ?? ''),
        definition: String(draft.definition ?? existing?.definition ?? '').trim(),
        notes: String(draft.notes ?? existing?.notes ?? '').trim(),
        status
    });
    note(t('rw_saved'));
    await refreshPane();
}

async function saveMemoryForm() {
    const existing = selectedId ? await getDb().tm.get(selectedId) : null;
    const source = (readLive('rw-source') ?? existing?.source ?? '').trim();
    const target = (readLive('rw-target') ?? existing?.target ?? '').trim();
    if (!source || !target) {
        say(t('rw_need_both'));
        return;
    }
    const rawKey = readLive('rw-context-key');
    const contextKey = rawKey !== null
        ? normalizeTmContextKey(rawKey)
        : normalizeTmContextKey(existing?.contextKey);
    const patch = existing?.origin === 'Reference'
        ? { source, target }
        : { source, target, contextKey };
    formDirty = false;
    deleteArmed = false;
    editing = false;
    memoryDraft = null;
    await updateTmEntry(selectedId, patch);
    focusAfterPaint = 'row';
    note(t('rw_unit_saved'));
    await refreshPane();
}

async function onToolbar(action) {
    if (action === 'import') {
        document.getElementById(kind === 'glossary' ? 'glossaryFileInput' : 'tmFileInput')?.click();
        return;
    }
    if (action === 'export') {
        const mod = await import('./export.js');
        if (kind === 'glossary') await mod.exportTbx();
        else await mod.exportTmx();
        return;
    }
    if (action === 'extract') {
        if (step === 'find') {
            abortExtractAiDraft();
            step = 'table';
            say('');
            ensureToolbar();
            await paintBody();
            return;
        }
        step = 'find';
        extractSource = 'file';
        extractChecked = new Set();
        extractAiDraftedKeys = new Set();
        findCandidates = [];
        findNote = '';
        creating = false;
        editing = false;
        formDirty = false;
        say('');
        ensureToolbar();
        await loadFindCandidates();
        await paintBody();
        return;
    }
    if (action === 'new') {
        creating = true;
        editing = false;
        selectedId = null;
        formDirty = false;
        deleteArmed = false;
        memoryDraft = null;
        glossaryDraft = null;
        pendingDuplicate = null;
        allowDuplicate = false;
        addDraft = kind === 'glossary'
            ? { source: '', target: '', pos: '', definition: '', notes: '', forbidden: false }
            : { source: '', target: '' };
        focusAfterPaint = 'source';
        await paintBody();
        return;
    }
    if (action === 'drop-copies') {
        const all = await fetchAllTmEntries();
        const langPair = await resolveTmLangPair();
        const entries = all.filter((entry) => matchesLangPair(entry, langPair.sourceLang, langPair.targetLang));
        const ids = exactCopyIdsToDrop(entries);
        if (!ids.length) return;
        await deleteTmEntries(ids);
        if (selectedId && ids.includes(selectedId)) {
            selectedId = null;
            editing = false;
        }
        ids.forEach((id) => checkedIds.delete(id));
        note(tp('rw_copies_removed', ids.length));
        await refreshPane();
    }
}

async function addExtractedTerms(indexes) {
    const rows = [];
    indexes.forEach((index) => {
        const candidate = findCandidates[index];
        if (!candidate?.term || candidate.alreadyInGlossary) return;
        const target = document.querySelector(`[data-find-target="${index}"]`)?.value.trim()
            ?? candidate.suggestedTarget
            ?? '';
        const definition = document.querySelector(`[data-find-def="${index}"]`)?.value.trim()
            ?? candidate.definition
            ?? '';
        rows.push({ term: candidate.term, target, definition });
        extractChecked.delete(index);
    });
    if (!rows.length) {
        say(t('rw_find_need_select'));
        return;
    }
    const langs = await resolveGlossaryLangPair();
    const langPair = buildLangPair(langs.sourceLang, langs.targetLang);
    await bulkAddGlossaryEntries(rows.map((row) => ({
        term: row.term,
        target: row.target,
        pos: '',
        definition: row.definition || '',
        notes: '',
        langPair,
        origin: 'Main',
        status: ''
    })));
    note(tp('rw_find_added', rows.length));
    await loadFindCandidates();
    await refreshPane();
}

async function onBodyClick(event) {
    const actionBtn = event.target.closest('[data-rw-body]');
    const action = actionBtn?.dataset.rwBody;

    if (action === 'suggest') {
        event.preventDefault();
        await suggestCurrentTerm(actionBtn.closest('form'));
        return;
    }
    if (action === 'edit-existing') {
        event.preventDefault();
        selectedId = Number(actionBtn.dataset.id);
        creating = false;
        formDirty = false;
        pendingDuplicate = null;
        allowDuplicate = false;
        addDraft = null;
        glossaryDraft = null;
        focusAfterPaint = 'source';
        await paintBody();
        return;
    }
    if (action === 'add-anyway') {
        event.preventDefault();
        allowDuplicate = true;
        await saveNewGlossary();
        return;
    }
    if (action === 'edit') {
        event.preventDefault();
        const row = actionBtn.closest('tr[data-id]');
        beginEdit(Number(row?.dataset.id), actionBtn.dataset.field || 'target');
        await paintBody();
        return;
    }
    if (action === 'cancel') {
        event.preventDefault();
        const wasCreating = creating;
        creating = false;
        editing = false;
        formDirty = false;
        deleteArmed = false;
        addDraft = null;
        memoryDraft = null;
        glossaryDraft = null;
        focusAfterPaint = wasCreating ? null : 'row';
        await paintBody();
        if (wasCreating) document.getElementById('rw-search')?.focus();
        return;
    }
    if (action === 'delete') {
        event.preventDefault();
        if (!deleteArmed) {
            deleteArmed = true;
            actionBtn.textContent = t('rw_delete_confirm');
            return;
        }
        formDirty = false;
        deleteArmed = false;
        editing = false;
        if (kind === 'glossary') await deleteGlossaryEntry(selectedId);
        else await deleteTmEntries(selectedId);
        selectedId = null;
        note(t(kind === 'glossary' ? 'rw_deleted' : 'rw_unit_deleted'));
        await refreshPane();
        return;
    }
    if (action === 'find-run') {
        extractPaste = document.getElementById('rw-extract-paste')?.value || extractPaste;
        await loadFindCandidates();
        await paintBody();
        return;
    }
    if (action === 'find-tmx') {
        const input = document.createElement('input');
        input.type = 'file';
        input.accept = '.tmx,application/xml,text/xml';
        input.addEventListener('change', async () => {
            const file = input.files?.[0];
            if (!file) return;
            try {
                const text = await file.text();
                const { rows } = parseTmxToRows(text, { origin: 'Main', fileName: file.name });
                extractTmxPairs = rows.map((row) => ({ source: row.source || '', target: row.target || '' }));
                extractSource = 'tmx';
                await loadFindCandidates();
                await paintBody();
            } catch {
                say(t('rw_find_no_file'));
            }
        });
        input.click();
        return;
    }
    if (action === 'find-hide') {
        const index = Number(actionBtn.dataset.findHide);
        const candidate = findCandidates[index];
        if (candidate) await hideExtractTerm(candidate.term);
        extractChecked.delete(index);
        await paintBody();
        return;
    }
    if (action === 'find-unhide') {
        const index = Number(actionBtn.dataset.findHide);
        const candidate = findCandidates[index];
        if (candidate) await unhideExtractTerm(candidate.term);
        if (!extractHidden.size) extractShowHidden = false;
        await paintBody();
        return;
    }
    if (action === 'find-show-hidden') {
        extractShowHidden = !extractShowHidden;
        await loadFindCandidates();
        await paintBody();
        return;
    }
    if (action === 'find-ai') {
        if (actionBtn.getAttribute('aria-disabled') === 'true') return;
        const { isCurrentAiJobLocked } = await import('../core/ai/aiJobLockStore.js');
        if (isCurrentAiJobLocked()) return;
        await suggestExtractTargets();
        return;
    }
    if (action === 'find-ai-cancel') {
        abortExtractAiDraft();
        say('');
        await paintBody();
        return;
    }
    if (action === 'find-add-one') {
        const index = Number(actionBtn.dataset.findAdd);
        await addExtractedTerms([index]);
        return;
    }
    if (action === 'find-add') {
        await addExtractedTerms([...extractChecked]);
        return;
    }
    if (action === 'more') {
        rowLimit += MEMORY_PAGE;
        await paintBody();
        return;
    }
    if (action === 'delete-selected') {
        event.preventDefault();
        if (!checkedIds.size) return;
        if (!selectionDeleteArmed) {
            selectionDeleteArmed = true;
            actionBtn.textContent = t(kind === 'glossary' ? 'rw_delete_these_terms' : 'rw_delete_these');
            return;
        }
        const ids = [...checkedIds];
        selectionDeleteArmed = false;
        checkedIds = new Set();
        if (selectedId && ids.includes(selectedId)) selectedId = null;
        formDirty = false;
        creating = false;
        editing = false;
        if (kind === 'glossary') await deleteGlossaryEntries(ids);
        else await deleteTmEntries(ids);
        note(kind === 'glossary'
            ? tp('rw_terms_deleted', ids.length)
            : tp('rw_units_deleted', ids.length));
        await refreshPane();
        return;
    }
    const filterBtn = event.target.closest('[data-rw="filter"]');
    if (filterBtn) {
        const next = filterBtn.dataset.filter;
        listFilter = listFilter === next ? 'all' : next;
        rowLimit = MEMORY_PAGE;
        await paintBody();
        return;
    }
    if (event.target.closest('[data-rw="drop-copies"]')) {
        await onToolbar('drop-copies');
        return;
    }
    const sortBtn = event.target.closest('[data-sort]');
    if (sortBtn) {
        const key = sortBtn.dataset.sort;
        if (sortKey === key) sortDir = sortDir === 'asc' ? 'desc' : 'asc';
        else {
            sortKey = key;
            sortDir = key === 'changed' ? 'desc' : 'asc';
        }
        await paintBody();
        return;
    }

    const jump = event.target.closest('[data-rw-jump]');
    if (jump) {
        event.preventDefault();
        focusSegment(jump.dataset.rwJump);
        return;
    }

    const row = event.target.closest('tr[data-id]');
    if (!row || event.target.closest('button, input, select, textarea, a, label, .rw-live, .list-picker')) return;
    const cell = event.target.closest('.rw-text-cell');
    if (cell) {
        const id = Number(row.dataset.id);
        const field = cell.dataset.field || 'target';
        const memoryField = field === 'source' ? 'source' : 'target';
        if (kind === 'memory' && editing && id === selectedId && (field === 'source' || field === 'target') && editField === memoryField) return;
        if (kind === 'glossary' && editing && id === selectedId && field === editField) return;
        beginEdit(id, field);
        await paintBody();
        return;
    }
    if (formDirty) return;
    selectedId = Number(row.dataset.id);
    creating = false;
    editing = false;
    formDirty = false;
    deleteArmed = false;
    memoryDraft = null;
    glossaryDraft = null;
    pendingDuplicate = null;
    say('');
    await paintBody();
}

/**
 * Opens the clicked memory cell, or the matching glossary field.
 * @param {number} id
 * @param {string} [field]
 */
function beginEdit(id, field = 'target') {
    if (!id || (formDirty && id !== selectedId)) return;
    const memoryField = field === 'source' ? 'source' : 'target';
    if (kind === 'memory' && editing && id === selectedId && (field === 'source' || field === 'target') && editField === memoryField) return;
    selectedId = id;
    creating = false;
    deleteArmed = false;
    pendingDuplicate = null;
    if (!formDirty) {
        memoryDraft = null;
        glossaryDraft = null;
        addDraft = null;
        formDirty = false;
    }
    if (kind === 'memory') {
        editing = true;
        editField = memoryField;
        focusAfterPaint = editField;
        return;
    }
    editing = true;
    editField = field === 'target' || field === 'def' || field === 'pos' || field === 'source' || field === 'notes' ? field : 'source';
    focusAfterPaint = editField;
}

/**
 * @param {string} segmentId
 */
function focusSegment(segmentId) {
    const numId = Number(segmentId);
    if (!standalone && Number.isFinite(numId) && numId > 0) {
        closeResourceWindow();
        void import('./editor.js').then((mod) => mod.navigateToSegmentById(numId, { flash: false }));
        return;
    }
    const row = document.querySelector(`#editor-container .segment-row[data-segment-id="${CSS.escape(String(segmentId))}"]`);
    if (row && !standalone) {
        closeResourceWindow();
        row.scrollIntoView({ block: 'nearest' });
        row.querySelector('.target-editor')?.focus();
        return;
    }
    const projectId = getState('currentProjectId');
    if (projectId && resourceChannel) {
        resourceChannel.postMessage({ kind: 'focus-segment', projectId, segmentId });
        try {
            window.opener?.focus();
        } catch {
            /* a direct room URL has no opener */
        }
    }
}

/**
 * Keyboard for the memory manager. Returns true when the key was handled.
 * @param {KeyboardEvent} event
 * @returns {boolean}
 */
function onMemoryKeydown(event) {
    const inField = Boolean(event.target.closest('textarea, input, select, .rw-live'));
    if (event.key === 'Escape' && kind === 'glossary' && step === 'find' && !inField && !event.target.closest?.('.list-picker')) {
        event.preventDefault();
        event.stopPropagation();
        if (extractShowHidden) {
            extractShowHidden = false;
            void paintBody();
        } else {
            step = 'table';
            say('');
            ensureToolbar();
            void paintBody();
        }
        return true;
    }
    if (event.key === 'Escape' && event.target?.id === 'rw-search' && query.trim()) {
        event.preventDefault();
        event.stopPropagation();
        query = '';
        event.target.value = '';
        const clearBtn = event.target.closest('.rw-searchbar')?.querySelector('.rw-search-clear');
        if (clearBtn) clearBtn.classList.add('is-hidden');
        rowLimit = MEMORY_PAGE;
        void paintBody();
        return true;
    }
    if (event.key === 'Enter' && event.target.matches?.('select') && event.target.closest('#rw-form, #rw-add')) {
        event.preventDefault();
        event.target.closest('form')?.requestSubmit();
        return true;
    }
    if (event.key === 'Enter' && event.target.closest?.('.rw-live') && !(event.metaKey || event.ctrlKey)) {
        if (event.shiftKey) return true;
        event.preventDefault();
        event.stopPropagation();
        (document.getElementById('rw-form') || document.getElementById('rw-add'))?.requestSubmit();
        return true;
    }
    if ((event.metaKey || event.ctrlKey) && event.key === 'Enter' && (event.target.closest('#rw-form, #rw-add, .rw-live') || event.target.id === 'rw-notes')) {
        event.preventDefault();
        event.stopPropagation();
        (document.getElementById('rw-form') || document.getElementById('rw-add'))?.requestSubmit();
        return true;
    }
    if (event.key === 'Escape' && (inField || creating || editing)) {
        event.preventDefault();
        event.stopPropagation();
        const wasCreating = creating;
        creating = false;
        editing = false;
        formDirty = false;
        deleteArmed = false;
        memoryDraft = null;
        glossaryDraft = null;
        if (wasCreating) {
            addDraft = null;
            focusAfterPaint = null;
            void paintBody();
            document.getElementById('rw-search')?.focus();
            return true;
        }
        focusAfterPaint = 'row';
        void paintBody();
        return true;
    }
    if (event.key === '/' && !inField) {
        event.preventDefault();
        document.getElementById('rw-search')?.focus();
        return true;
    }
    if (inField) return false;
    const rows = [...document.querySelectorAll('#resource-window-body tr[data-id]')];
    if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && rows.length) {
        event.preventDefault();
        if (formDirty) return true;
        const index = rows.findIndex((row) => Number(row.dataset.id) === selectedId);
        const next = event.key === 'ArrowDown'
            ? rows[Math.min(rows.length - 1, index < 0 ? 0 : index + 1)]
            : rows[Math.max(0, index < 0 ? 0 : index - 1)];
        selectedId = Number(next.dataset.id);
        creating = false;
        editing = false;
        formDirty = false;
        memoryDraft = null;
        glossaryDraft = null;
        deleteArmed = false;
        focusAfterPaint = 'row';
        void paintBody();
        return true;
    }
    if (event.key === 'Enter' && event.target.matches?.('tr[data-id]')) {
        event.preventDefault();
        beginEdit(Number(event.target.closest('tr').dataset.id), kind === 'memory' ? 'target' : 'source');
        void paintBody();
        return true;
    }
    return false;
}

function bindOnce() {
    const { root, toolbar, body, check } = els();
    document.getElementById('resource-window-back')?.addEventListener('click', () => closeResourceWindow());
    root?.addEventListener('keydown', (event) => {
        if ((kind === 'memory' || kind === 'glossary') && onMemoryKeydown(event)) return;
        if (event.key === 'Escape') {
            event.preventDefault();
            closeResourceWindow();
        }
    });
    root?.addEventListener('click', (event) => {
        const button = event.target.closest('#resource-window-actions [data-rw]');
        if (!button) return;
        void onToolbar(button.dataset.rw);
    });
    toolbar?.addEventListener('input', (event) => {
        if (event.target?.id !== 'rw-search') return;
        query = event.target.value;
        const clearBtn = event.target.closest('.rw-searchbar')?.querySelector('.rw-search-clear');
        if (clearBtn) clearBtn.classList.toggle('is-hidden', !query.trim());
        rowLimit = MEMORY_PAGE;
        void paintBody();
    });
    toolbar?.addEventListener('change', (event) => {
        const box = event.target;
        if (!box?.matches?.('[data-rw-scope]')) return;
        if (box.dataset.rwScope === 'source') searchInSource = box.checked;
        else searchInTarget = box.checked;
        const hint = toolbar.querySelector('.rw-scope-hint');
        if (hint) hint.hidden = searchInSource || searchInTarget;
        rowLimit = MEMORY_PAGE;
        void paintBody();
    });
    toolbar?.addEventListener('click', (event) => {
        const button = event.target.closest('[data-rw]');
        if (!button || button.dataset.rw === 'filter') return;
        if (button.dataset.rw === 'clear-search') {
            query = '';
            const input = document.getElementById('rw-search');
            if (input) input.value = '';
            button.classList.add('is-hidden');
            rowLimit = MEMORY_PAGE;
            void paintBody();
            document.getElementById('rw-search')?.focus();
            return;
        }
        if (button.dataset.rw === 'view') {
            step = button.dataset.view === 'find' ? 'find' : 'table';
            if (step === 'find') {
                extractChecked = new Set();
                findCandidates = [];
                findNote = '';
            }
            say('');
            ensureToolbar();
            void paintBody();
            return;
        }
        void onToolbar(button.dataset.rw);
    });
    check?.addEventListener('click', (event) => {
        const button = event.target.closest('[data-rw]');
        if (!button) return;
        if (button.dataset.rw === 'filter') {
            const next = button.dataset.filter;
            listFilter = listFilter === next ? 'all' : next;
            rowLimit = MEMORY_PAGE;
            void paintBody();
            return;
        }
        void onToolbar(button.dataset.rw);
    });
    body?.addEventListener('input', (event) => {
        if (event.target?.matches?.('[data-find-target]')) {
            const index = Number(event.target.getAttribute('data-find-target'));
            if (findCandidates[index]) {
                findCandidates[index].suggestedTarget = event.target.value;
                const key = String(findCandidates[index].term || '').trim().toLowerCase();
                if (extractAiDraftedKeys.delete(key)) {
                    event.target.closest('td')?.querySelector('.rw-extract-ai-hint')?.remove();
                }
            }
            return;
        }
        if (event.target?.matches?.('[data-find-def]')) {
            const index = Number(event.target.getAttribute('data-find-def'));
            if (findCandidates[index]) {
                findCandidates[index].definition = event.target.value;
            }
            return;
        }
        if (event.target?.id === 'rw-extract-paste') {
            extractPaste = event.target.value;
            return;
        }
        if (pendingDuplicate && event.target?.matches?.('[data-rw-field="source"]')) {
            const next = event.target.value.trim().toLowerCase();
            if (next !== String(pendingDuplicate.term || '').trim().toLowerCase()) {
                pendingDuplicate = null;
                allowDuplicate = false;
                event.target.closest('form')?.querySelector('.rw-dupe-warn')?.remove();
            }
        }
        if (event.target?.closest('#rw-form, #rw-add, .rw-live') || event.target?.id === 'rw-notes' || event.target?.id === 'rw-context-key') {
            formDirty = true;
            deleteArmed = false;
            if (kind === 'glossary' && selectedId) mergeGlossaryDraft();
            const del = body.querySelector('[data-rw-body="delete"]');
            if (del) del.textContent = t('rw_delete');
            if (kind === 'memory') {
                memoryDraft = {
                    source: readLive('rw-source') ?? memoryDraft?.source ?? '',
                    target: readLive('rw-target') ?? memoryDraft?.target ?? '',
                    contextKey: readLive('rw-context-key') ?? memoryDraft?.contextKey ?? ''
                };
            }
        }
    });
    body?.addEventListener('change', (event) => {
        const extractSortPick = event.target?.closest?.('[data-rw-extract-sort]');
        if (extractSortPick) {
            extractSort = extractSortPick.value;
            void paintBody();
            return;
        }
        const sortPick = event.target?.closest?.('[data-rw-sort]');
        if (sortPick) {
            const key = sortPick.value;
            sortKey = key;
            sortDir = key === 'changed' ? 'desc' : 'asc';
            void paintBody();
            return;
        }
        const box = event.target;
        if (box?.matches?.('input[name="rw-extract-source"]')) {
            extractSource = box.value;
            void paintBody();
            return;
        }
        if (box?.matches?.('[data-find-index]')) {
            if (box.getAttribute('data-find-index') === 'page') {
                body.querySelectorAll('tbody input[data-find-index]').forEach((input) => {
                    if (input.disabled) return;
                    const index = Number(input.getAttribute('data-find-index'));
                    if (box.checked) extractChecked.add(index);
                    else extractChecked.delete(index);
                });
                void paintBody();
                return;
            }
            const index = Number(box.getAttribute('data-find-index'));
            if (box.checked) extractChecked.add(index);
            else extractChecked.delete(index);
            void paintBody();
            return;
        }
        if (box?.closest?.('#rw-form, #rw-add') && (box.matches('select') || box.id === 'rw-pos' || box.id === 'rw-forbidden')) {
            formDirty = true;
            deleteArmed = false;
        }
        if (!(box instanceof HTMLInputElement) || !box.matches('[data-rw-check]')) return;
        if (box.dataset.rwCheck === 'page') {
            body.querySelectorAll('tr[data-id]').forEach((row) => {
                const id = Number(row.dataset.id);
                if (box.checked) checkedIds.add(id);
                else checkedIds.delete(id);
            });
        } else {
            const id = Number(box.dataset.rwCheck);
            if (box.checked) checkedIds.add(id);
            else checkedIds.delete(id);
        }
        selectionDeleteArmed = false;
        void paintBody();
    });
    body?.addEventListener('submit', (event) => {
        const form = event.target;
        if (form?.id !== 'rw-form' && form?.id !== 'rw-add') return;
        event.preventDefault();
        if (form.id === 'rw-add') {
            if (kind === 'glossary') void saveNewGlossary();
            else void saveNewMemory();
            return;
        }
        if (kind === 'glossary') void saveGlossaryForm();
        else void saveMemoryForm();
    });
    body?.addEventListener('click', (event) => {
        void onBodyClick(event);
    });
    body?.addEventListener('keydown', (event) => {
        if (event.target?.id === 'rw-context-key' && kind === 'memory') {
            if (event.key === 'Enter') {
                event.preventDefault();
                void saveMemoryForm();
            } else if (event.key === 'Escape') {
                event.preventDefault();
                formDirty = false;
                deleteArmed = false;
                editing = false;
                memoryDraft = null;
                focusAfterPaint = 'row';
                void paintBody();
            }
            return;
        }
        if (kind === 'memory' || kind === 'glossary') return;
        const row = event.target?.closest?.('tr[data-id]');
        if (!row || (event.key !== 'Enter' && event.key !== ' ')) return;
        event.preventDefault();
        selectedId = Number(row.dataset.id);
        formDirty = false;
        deleteArmed = false;
        glossaryDraft = null;
        void paintBody();
    });

    document.getElementById('btn-glos-manage')?.addEventListener('click', () => {
        openWorkshopTab('glossary');
    });
    document.getElementById('btn-tm-manage')?.addEventListener('click', () => {
        openWorkshopTab('memory');
    });

    document.addEventListener('algoloc-glossary-import-dupes', (event) => {
        const dupes = event.detail;
        if (!Array.isArray(dupes) || !dupes.length || kind !== 'glossary') return;
        if (dupes.length === 1) {
            const row = dupes[0];
            say(row.target
                ? t('rw_import_dupe_one', { term: row.term, target: row.target })
                : t('rw_import_dupe_empty', { term: row.term }));
            return;
        }
        say(t('rw_import_dupe_many', { count: dupes.length }));
    });

    document.addEventListener('algoloc-glossary-changed', () => {
        publishResourceChange('glossary');
        if (kind !== 'glossary' || formDirty || editing || creating) return;
        void paintBody();
    });
    document.addEventListener('algoloc-tm-changed', () => {
        publishResourceChange('memory');
        if (kind !== 'memory' || formDirty || editing || creating) return;
        void paintBody();
    });

    document.addEventListener('algoloc:ai-connected-change', () => {
        if (!isLocalAiAvailableForExtract() && extractAiBusy) {
            abortExtractAiDraft();
        }
        if (kind === 'glossary' && step === 'find') {
            void paintBody();
        }
    });
    document.addEventListener('algoloc:view-ai-change', () => {
        if (!isLocalAiAvailableForExtract() && extractAiBusy) {
            abortExtractAiDraft();
        }
        if (kind === 'glossary' && step === 'find') {
            void paintBody();
        }
    });

    if (typeof BroadcastChannel !== 'undefined') {
        resourceChannel = new BroadcastChannel('algoloc-resources');
        resourceChannel.addEventListener('message', (event) => {
            const msg = event.data;
            if (!msg || Number(msg.projectId) !== Number(getState('currentProjectId'))) return;
            if (msg.kind === 'focus-segment') {
                if (standalone) return;
                if (kind) closeResourceWindow();
                const numId = Number(msg.segmentId);
                if (Number.isFinite(numId) && numId > 0) {
                    void import('./editor.js').then((mod) => mod.navigateToSegmentById(numId, { flash: false }));
                    return;
                }
                const row = document.querySelector(`#editor-container .segment-row[data-segment-id="${CSS.escape(String(msg.segmentId))}"]`);
                if (!row) return;
                row.scrollIntoView({ block: 'nearest' });
                row.querySelector('.target-editor')?.focus();
                return;
            }
            if (msg.kind !== 'glossary' && msg.kind !== 'memory') return;
            if (kind === msg.kind && !formDirty && !editing && !creating) void paintBody();
            void applyRemoteChange(msg.kind);
        });
    }
}

/** Wires the windows, the File items, and the pane Manage buttons. */
export function initResourceWindows() {
    bindOnce();
    void openRoomFromUrl();
}
