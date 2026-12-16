// src/core/glossaryStore.js
// Dexie-backed glossary persistence (Phase 6).

import { getDb, normalizeProjectId } from './db.js';
import { getState } from './state.js';
import { getDefaultLangPair, DEFAULT_SOURCE_LANG, DEFAULT_TARGET_LANG } from './langDefaults.js';
import { buildLangPair, matchesLangPair, parseLangPair } from './tmStore.js';
import { isResourcePanelActive } from './resourceLifecycle.js';
import { findTermSpansInSource } from './glossaryMatch.js';

const GLOSSARY_CONFIG_KEY = 'algoloc_glossary_config';
const MAX_GLOSSARY_RESULTS = 5;

/** In-memory glossary language pair for the current browser session (not persisted across reloads). */
/** @type {{ sourceLang: string, targetLang: string, emptyActive: boolean } | null} */
let sessionGlossaryConfig = null;

/**
 * Glossary rows belong to the open Dexie project.
 * @param {unknown} [projectId]
 * @returns {number|null}
 */
function activeGlossaryProjectId(projectId) {
    return normalizeProjectId(projectId ?? getState('currentProjectId'));
}

/**
 * @returns {{ sourceLang: string, targetLang: string, configured: boolean } | null}
 */
export function loadGlossaryConfig() {
    if (!sessionGlossaryConfig) return null;
    return {
        sourceLang: sessionGlossaryConfig.sourceLang,
        targetLang: sessionGlossaryConfig.targetLang,
        configured: sessionGlossaryConfig.emptyActive
    };
}

/**
 * @param {{ sourceLang: string, targetLang: string, emptyActive?: boolean }} config
 */
export function saveGlossaryConfig({ sourceLang, targetLang, emptyActive = false }) {
    sessionGlossaryConfig = { sourceLang, targetLang, emptyActive };
}

/** Clears glossary language configuration for the current session. */
export function clearGlossaryConfig() {
    sessionGlossaryConfig = null;
    try {
        localStorage.removeItem(GLOSSARY_CONFIG_KEY);
    } catch {
        /* ignore */
    }
}

/**
 * Glossary terms for the open project (or `projectId` when passed).
 * @param {unknown} [projectId]
 * @returns {Promise<Array<object>>}
 */
export async function fetchAllGlossaryEntries(projectId) {
    const id = activeGlossaryProjectId(projectId);
    if (!id) return [];
    return getDb().glossary.where('projectId').equals(id).sortBy('id');
}

/**
 * @returns {Promise<boolean>}
 */
export async function isGlossaryPanelActive() {
    if (sessionGlossaryConfig?.emptyActive) return true;
    return isResourcePanelActive({ entryCount: await countGlossaryEntriesForProject() });
}

/**
 * @param {unknown} [projectId]
 * @returns {Promise<number>}
 */
export async function countGlossaryEntriesForProject(projectId) {
    const id = activeGlossaryProjectId(projectId);
    if (!id) return 0;
    return getDb().glossary.where('projectId').equals(id).count();
}

/**
 * @param {unknown} [projectId]
 * @returns {Promise<number>}
 */
export async function countMainGlossaryEntries(projectId) {
    const id = activeGlossaryProjectId(projectId);
    if (!id) return 0;
    return getDb().glossary.where('[projectId+origin]').equals([id, 'Main']).count();
}

/**
 * Resolves glossary language pair from the Dexie project row, then user defaults.
 * Session glossary config no longer overrides the project pair (single source of truth).
 * @param {number} [projectId]
 * @returns {Promise<{ sourceLang: string, targetLang: string }>}
 */
export async function resolveGlossaryLangPair(projectId) {
    const defaults = getDefaultLangPair();
    const id = projectId ?? getState('currentProjectId');

    if (id) {
        const project = await getDb().projects.get(id);
        if (project) {
            return {
                sourceLang: project.sourceLang || defaults.sourceLang,
                targetLang: project.targetLang || defaults.targetLang
            };
        }
    }

    const config = loadGlossaryConfig();
    if (config?.sourceLang && config?.targetLang) {
        return { sourceLang: config.sourceLang, targetLang: config.targetLang };
    }

    return defaults;
}

/**
 * Moves glossary terms from one language pair key to another (after editing the project pair).
 * @param {{ sourceLang: string, targetLang: string }} fromPair
 * @param {{ sourceLang: string, targetLang: string }} toPair
 * @returns {Promise<number>}
 */
export async function rebindGlossaryLangPair(fromPair, toPair) {
    const fromKey = buildLangPair(fromPair?.sourceLang, fromPair?.targetLang);
    const toKey = buildLangPair(toPair?.sourceLang, toPair?.targetLang);
    if (!fromPair?.sourceLang || !fromPair?.targetLang || !toPair?.sourceLang || !toPair?.targetLang) {
        return 0;
    }
    if (fromKey === toKey) return 0;

    const projectId = activeGlossaryProjectId();
    if (!projectId) return 0;

    let updated = 0;
    await getDb()
        .glossary.where('[projectId+langPair]')
        .equals([projectId, fromKey])
        .modify((entry) => {
            entry.langPair = toKey;
            updated += 1;
        });
    return updated;
}

/**
 * @param {object} entry
 * @returns {Promise<number>}
 */
export async function addGlossaryEntry({
    term,
    target,
    pos = '',
    definition = '',
    notes = '',
    langPair,
    origin = 'Main',
    status = ''
}) {
    const projectId = activeGlossaryProjectId();
    if (!projectId) return 0;
    const now = Date.now();
    return getDb().glossary.add({
        projectId,
        term,
        target,
        pos,
        definition,
        notes,
        langPair,
        origin,
        status,
        createdAt: now,
        updatedAt: now
    });
}

/**
 * @param {number} id
 * @param {object} patch
 */
export async function updateGlossaryEntry(id, patch) {
    const numericId = Number(id);
    if (!numericId) return;
    await getDb().glossary.update(numericId, { ...patch, updatedAt: Date.now() });
}

/**
 * @param {number[]} ids
 */
export async function deleteGlossaryEntries(ids) {
    const numeric = (ids || []).map(Number).filter(Boolean);
    if (!numeric.length) return;
    await getDb().glossary.bulkDelete(numeric);
}

/**
 * Terms in `rows` that already exist in this file's glossary, one per term.
 * @param {Array<{ term?: string }>} rows
 * @returns {Promise<Array<{ term: string, target: string }>>}
 */
export async function findExistingGlossaryTerms(rows) {
    const all = await fetchAllGlossaryEntries();
    /** @type {Map<string, { term: string, target: string }>} */
    const byTerm = new Map();
    all.forEach((entry) => {
        const key = String(entry.term || '').trim().toLowerCase();
        if (key && !byTerm.has(key)) {
            byTerm.set(key, { term: entry.term, target: entry.target || '' });
        }
    });
    const seen = new Set();
    const matches = [];
    (rows || []).forEach((row) => {
        const key = String(row.term || '').trim().toLowerCase();
        if (!key || seen.has(key) || !byTerm.has(key)) return;
        seen.add(key);
        matches.push(byTerm.get(key));
    });
    return matches;
}

/**
 * @param {number} id
 */
export async function deleteGlossaryEntry(id) {
    const numericId = Number(id);
    if (!numericId) return;
    await getDb().glossary.delete(numericId);
}

export async function bulkAddGlossaryEntries(rows) {
    const projectId = activeGlossaryProjectId();
    if (!rows.length || !projectId) return;
    const now = Date.now();
    const stamped = rows.map((row) => ({
        ...row,
        projectId,
        createdAt: row.createdAt || now,
        updatedAt: row.updatedAt || now
    }));
    await getDb().glossary.bulkAdd(stamped);
}

/**
 * Keeps glossary rows matching the active project language pair.
 * @param {Array<object>} entries
 * @param {{ sourceLang: string, targetLang: string }} langPair
 * @returns {Array<object>}
 */
export function filterGlossaryEntriesByLangPair(entries, langPair) {
    if (!langPair?.sourceLang || !langPair?.targetLang) return entries;
    return entries.filter((entry) => matchesLangPair(entry, langPair.sourceLang, langPair.targetLang));
}

/**
 * Finds glossary terms present in the active segment source.
 * @param {Array<object>} entries
 * @param {string} sourceText
 * @param {{ sourceLang?: string }} [options]
 * @returns {{ found: Array<object>, foundTerms: Set<string> }}
 */
export function findTermsInSource(entries, sourceText, options = {}) {
    const foundTerms = new Set();
    if (!sourceText?.trim()) {
        return { found: [], foundTerms };
    }

    const spans = findTermSpansInSource(entries, sourceText, options);
    const found = [];

    spans.forEach(({ entry }) => {
        const key = entry.term.toLowerCase();
        if (!foundTerms.has(key)) {
            foundTerms.add(key);
            found.push(entry);
        }
    });

    found.sort((a, b) => (b.term?.length || 0) - (a.term?.length || 0));

    return { found, foundTerms };
}

/**
 * Builds ordered glossary results for display and shortcuts.
 * @param {Array<object>} entries — should be pre-filtered by language pair
 * @param {string} sourceText
 * @param {{ sourceLang?: string }} [options]
 * @returns {Array<object>}
 */
export function rankGlossaryResults(entries, sourceText, options = {}) {
    const { found } = findTermsInSource(entries, sourceText, options);
    return found.slice(0, MAX_GLOSSARY_RESULTS);
}

/**
 * Searches glossary entries by substring across term, target, and definition.
 * @param {Array<object>} entries
 * @param {string} query
 * @param {{ sourceLang: string, targetLang: string }} langPair
 * @returns {Array<object>}
 */
export function searchGlossaryEntries(entries, query, langPair) {
    const q = query?.trim();
    if (!q || !langPair?.sourceLang || !langPair?.targetLang) return [];

    const lower = q.toLowerCase();
    return filterGlossaryEntriesByLangPair(entries, langPair)
        .filter((entry) =>
            entry.term?.toLowerCase().includes(lower) ||
            entry.target?.toLowerCase().includes(lower) ||
            entry.definition?.toLowerCase().includes(lower)
        )
        .sort((a, b) => (a.term || '').localeCompare(b.term || ''))
        .slice(0, MAX_GLOSSARY_RESULTS);
}

/**
 * Reads POS, definition, and notes from a TBX termSec or termEntry scope.
 * Notes use ISO 30042 descrip type="note" and termNote type="comment" (MultiTerm / Trados).
 * @param {Element} scope
 * @returns {{ pos: string, definition: string, notes: string }}
 */
function parseTbxTermMetadata(scope) {
    let pos = '';
    let definition = '';
    const noteParts = [];

    const termNotes = scope.getElementsByTagName('termNote');
    for (const note of termNotes) {
        const type = (note.getAttribute('type') || '').toLowerCase();
        const text = (note.textContent || '').trim();
        if (!text) continue;
        if (type === 'partofspeech') {
            pos = text;
        } else if (type === 'comment' || type === 'note' || type === 'usage') {
            noteParts.push(text);
        }
    }

    const descrips = scope.getElementsByTagName('descrip');
    for (const descrip of descrips) {
        const type = (descrip.getAttribute('type') || '').toLowerCase();
        const text = (descrip.textContent || '').trim();
        if (!text) continue;
        if (type === 'definition') {
            definition = text;
        } else if (type === 'note' || type === 'comment') {
            noteParts.push(text);
        }
    }

    return { pos, definition, notes: noteParts.join('\n') };
}

/**
 * Collects trimmed source terms from a TBX langSec (all termSec/term nodes).
 * @param {Element} langSec
 * @returns {string[]}
 */
function collectTbxSourceTerms(langSec) {
    const terms = [];
    const termSecs = langSec.getElementsByTagName('termSec');

    for (const termSec of termSecs) {
        for (const termEl of termSec.getElementsByTagName('term')) {
            const text = termEl.textContent?.trim();
            if (text) terms.push(text);
        }
    }

    return terms;
}

/**
 * Collects trimmed source terms from a legacy TBX LangSet.
 * @param {Element} langSet
 * @returns {string[]}
 */
function collectLegacySourceTerms(langSet) {
    const terms = [];
    const tigs = langSet.getElementsByTagName('tig');

    for (const tig of tigs) {
        const text = tig.getElementsByTagName('term')[0]?.textContent?.trim();
        if (text) terms.push(text);
    }

    for (const termEl of langSet.getElementsByTagName('term')) {
        const text = termEl.textContent?.trim();
        if (text) terms.push(text);
    }

    return [...new Set(terms)];
}

/**
 * Parses ISO 30042 conceptEntry/langSec rows into Dexie-ready glossary rows.
 * @param {Document} xmlDoc
 * @param {string} langPair
 * @param {string} label
 * @returns {Array<object>}
 */
function parseTbxConceptEntries(xmlDoc, langPair, label) {
    const entries = xmlDoc.getElementsByTagName('conceptEntry');
    const rows = [];

    for (const entry of entries) {
        const langSecs = entry.getElementsByTagName('langSec');
        if (langSecs.length < 2) continue;

        const termSec0 = langSecs[0].getElementsByTagName('termSec')[0];
        const termSec1 = langSecs[1].getElementsByTagName('termSec')[0];
        if (!termSec0 || !termSec1) continue;

        const sourceTerms = collectTbxSourceTerms(langSecs[0]);
        const targetTerm = termSec1.getElementsByTagName('term')[0]?.textContent?.trim() || '';
        if (!sourceTerms.length) continue;

        const { pos, definition, notes } = parseTbxTermMetadata(termSec0);

        sourceTerms.forEach((term) => {
            rows.push({
                term,
                target: targetTerm,
                pos,
                definition,
                notes,
                langPair,
                origin: label
            });
        });
    }

    return rows;
}

/**
 * Parses legacy TBX 2 termEntry/LangSet rows into Dexie-ready glossary rows.
 * @param {Document} xmlDoc
 * @param {string} langPair
 * @param {string} label
 * @returns {Array<object>}
 */
function parseTbxLegacyTermEntries(xmlDoc, langPair, label) {
    const entries = xmlDoc.getElementsByTagName('termEntry');
    const rows = [];

    for (const entry of entries) {
        const sets = entry.getElementsByTagName('LangSet');
        if (sets.length < 2) continue;

        const sourceTerms = collectLegacySourceTerms(sets[0]);
        const targetTerm =
            sets[1].getElementsByTagName('term')[0]?.textContent ||
            sets[1].getElementsByTagName('tig')[0]?.getElementsByTagName('term')[0]?.textContent ||
            '';

        if (!sourceTerms.length) continue;

        const { pos, definition, notes } = parseTbxTermMetadata(entry);

        sourceTerms.forEach((term) => {
            rows.push({
                term,
                target: targetTerm.trim(),
                pos,
                definition,
                notes,
                langPair,
                origin: label
            });
        });
    }

    return rows;
}

/**
 * Parses TBX (ISO 30042 conceptEntry or legacy termEntry) into Dexie-ready rows.
 * @param {string} content
 * @param {{ origin?: string, fileName?: string }} [options]
 */
export function parseTbxToRows(content, { origin = 'Main', fileName = '' } = {}) {
    const parser = new DOMParser();
    const xmlDoc = parser.parseFromString(content, 'application/xml');

    if (xmlDoc.getElementsByTagName('parsererror').length > 0) {
        throw new Error('Invalid XML/TBX format.');
    }

    if (xmlDoc.getElementsByTagName('tu').length > 0) {
        throw new Error('TMX file detected — use the TM panel.');
    }

    const label = origin === 'Reference' && fileName ? fileName : origin;
    let sourceLang = DEFAULT_SOURCE_LANG;
    let targetLang = DEFAULT_TARGET_LANG;

    const conceptEntries = xmlDoc.getElementsByTagName('conceptEntry');
    if (conceptEntries.length > 0) {
        const firstLangSecs = conceptEntries[0].getElementsByTagName('langSec');
        if (firstLangSecs.length >= 2) {
            sourceLang = firstLangSecs[0].getAttribute('xml:lang') || sourceLang;
            targetLang = firstLangSecs[1].getAttribute('xml:lang') || targetLang;
        }

        const langPair = buildLangPair(sourceLang, targetLang);
        const rows = parseTbxConceptEntries(xmlDoc, langPair, label);
        return { rows, sourceLang, targetLang };
    }

    const entries = xmlDoc.getElementsByTagName('termEntry');
    if (entries.length > 0) {
        const firstSets = entries[0].getElementsByTagName('LangSet');
        if (firstSets.length >= 2) {
            sourceLang = firstSets[0].getAttribute('xml:lang') || sourceLang;
            targetLang = firstSets[1].getAttribute('xml:lang') || targetLang;
        }
    }

    const langPair = buildLangPair(sourceLang, targetLang);
    const rows = parseTbxLegacyTermEntries(xmlDoc, langPair, label);

    return { rows, sourceLang, targetLang };
}

/**
 * Parses a simple CSV glossary (term,target[,pos[,definition[,notes]]]).
 * @param {string} content
 * @param {{ sourceLang: string, targetLang: string, origin?: string }} params
 */
export function parseCsvToRows(content, { sourceLang, targetLang, origin = 'Main' }) {
    const langPair = buildLangPair(sourceLang, targetLang);
    const lines = content.split(/\r?\n/).filter((line) => line.trim());
    const rows = [];

    for (let i = 0; i < lines.length; i++) {
        const line = lines[i].trim();
        if (!line || (i === 0 && /^term\b/i.test(line))) continue;

        const parts = line.split(',').map((cell) => cell.trim().replace(/^"|"$/g, ''));
        if (parts.length < 2) continue;

        const [term, target, pos = '', definition = '', notes = ''] = parts;
        if (!term) continue;

        rows.push({ term, target, pos, definition, notes, langPair, origin });
    }

    return rows;
}

/**
 * @param {string} content
 * @param {{ origin?: string, fileName?: string }} [options]
 * @returns {Promise<{ count: number, sourceLang: string, targetLang: string }>}
 */
export async function importTbxContent(content, options = {}) {
    const { rows, sourceLang, targetLang } = parseTbxToRows(content, options);

    if (rows.length === 0) {
        throw new Error('No terms found in TBX file.');
    }

    const projectId = activeGlossaryProjectId();
    if (!projectId) {
        throw new Error('No project is open.');
    }

    let sessionSource = sourceLang;
    let sessionTarget = targetLang;
    const project = await getDb().projects.get(projectId);
    if (project?.sourceLang && project?.targetLang) {
        sessionSource = project.sourceLang;
        sessionTarget = project.targetLang;
    }

    if (options.origin !== 'Reference') {
        await getDb().glossary.where('[projectId+origin]').equals([projectId, 'Main']).delete();
        saveGlossaryConfig({
            sourceLang: sessionSource,
            targetLang: sessionTarget,
            emptyActive: false
        });
    } else if ((await countGlossaryEntriesForProject(projectId)) === 0) {
        saveGlossaryConfig({
            sourceLang: sessionSource,
            targetLang: sessionTarget,
            emptyActive: false
        });
    }

    const duplicates = await findExistingGlossaryTerms(rows);
    await bulkAddGlossaryEntries(rows);
    return { count: rows.length, sourceLang, targetLang, duplicates };
}

/**
 * @param {string} content
 * @param {{ sourceLang: string, targetLang: string, origin?: string }} params
 */
export async function importCsvContent(content, params) {
    const rows = parseCsvToRows(content, params);

    if (rows.length === 0) {
        throw new Error('No terms found in CSV file.');
    }

    const projectId = activeGlossaryProjectId();
    if (!projectId) {
        throw new Error('No project is open.');
    }

    if (params.origin !== 'Reference') {
        await getDb().glossary.where('[projectId+origin]').equals([projectId, 'Main']).delete();
        saveGlossaryConfig({
            sourceLang: params.sourceLang,
            targetLang: params.targetLang,
            emptyActive: false
        });
    }

    const duplicates = await findExistingGlossaryTerms(rows);
    await bulkAddGlossaryEntries(rows);
    return { count: rows.length, duplicates };
}

/**
 * Escapes text for XML element content.
 * @param {string} text
 * @returns {string}
 */
function escapeXml(text) {
    return String(text)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}

/**
 * Generates ISO 30042:2019 TBX-Basic (DCA) XML from glossary rows.
 * @param {Array<object>} entries
 * @param {{ sourceLang?: string, targetLang?: string }} [options]
 * @returns {string|null}
 */
export function generateTbxBasicXml(entries, options = {}) {
    if (!entries?.length) return null;

    const config = loadGlossaryConfig();
    const defaults = getDefaultLangPair();
    let sourceLang = options.sourceLang || config?.sourceLang || defaults.sourceLang;
    let targetLang = options.targetLang || config?.targetLang || defaults.targetLang;

    if (entries[0]?.langPair) {
        const parsed = parseLangPair(entries[0].langPair);
        sourceLang = parsed.sourceLang;
        targetLang = parsed.targetLang;
    }

    const lines = [
        '<?xml version="1.0" encoding="UTF-8"?>',
        '<tbx xmlns="urn:iso:std:iso:30042:ed-1" type="TBX-Basic" style="dca">',
        '  <tbxHeader>',
        '    <fileDesc>',
        `      <sourceDesc><p>AlgoLoc glossary export</p></sourceDesc>`,
        '    </fileDesc>',
        '  </tbxHeader>',
        '  <text>',
        '    <body>'
    ];

    entries.forEach((entry) => {
        const pair = parseLangPair(entry.langPair);
        lines.push('      <conceptEntry>');
        lines.push(`        <langSec xml:lang="${escapeXml(pair.sourceLang)}">`);
        lines.push('          <termSec>');
        lines.push(`            <term>${escapeXml(entry.term)}</term>`);
        if (entry.pos) {
            lines.push(`            <termNote type="partOfSpeech">${escapeXml(entry.pos)}</termNote>`);
        }
        if (entry.definition) {
            lines.push(`            <descrip type="definition">${escapeXml(entry.definition)}</descrip>`);
        }
        if (entry.notes) {
            lines.push(`            <descrip type="note">${escapeXml(entry.notes)}</descrip>`);
        }
        lines.push('          </termSec>');
        lines.push('        </langSec>');
        lines.push(`        <langSec xml:lang="${escapeXml(pair.targetLang)}">`);
        lines.push('          <termSec>');
        lines.push(`            <term>${escapeXml(entry.target)}</term>`);
        lines.push('          </termSec>');
        lines.push('        </langSec>');
        lines.push('      </conceptEntry>');
    });

    lines.push('    </body>', '  </text>', '</tbx>');
    return lines.join('\n');
}

/**
 * @returns {Promise<string|null>}
 */
export async function exportTbxFromDexie() {
    const entries = await fetchAllGlossaryEntries();
    return generateTbxBasicXml(entries);
}

export { parseLangPair };
