// src/core/tmStore.js
// Dexie-backed translation memory persistence (Phase 6).

import { getDb, normalizeProjectId } from './db.js';
import { getState } from './state.js';
import { getDefaultLangPair, DEFAULT_SOURCE_LANG, DEFAULT_TARGET_LANG } from './langDefaults.js';
import { countWords } from './utils/text.js';
import { calculateSimilarity } from './tm.js';
import { normalizeTmContextKey } from './tmContext.js';
import { extractTags } from './inlineTokens.js';
import { DEFAULT_TAG_PROFILE } from './tags/tagProfiles.js';
import {
    getBlockTranslationPair,
    fetchProjectSegments,
    syncDocumentBlocksFromDexie
} from './projectStore.js';
import { isResourcePanelActive } from './resourceLifecycle.js';

const TM_CONFIG_KEY = 'algoloc_tm_config';

/** Score subtracted from Reference TM matches so Main wins at equal similarity (CAT norm). */
export const REFERENCE_TM_PENALTY = 5;

/** Score subtracted when inline tag structure differs from the active segment (CAT norm). */
export const TAG_SIGNATURE_PENALTY = 10;

/** Minimum fuzzy score shown in the TM panel. */
export const TM_MIN_MATCH_SCORE = 50;

/** Maximum TM matches returned in the panel. */
export const TM_MAX_MATCHES = 5;

/** Fixed author on TM commits and TMX export (local-first; no user setting). */
export const TM_AUTHOR = 'AlgoLoc';

/** In-memory TM language pair for the current browser session (not persisted across reloads). */
/** @type {{ sourceLang: string, targetLang: string, emptyActive: boolean } | null} */
let sessionTmConfig = null;

/**
 * TM rows belong to the open Dexie project.
 * @param {unknown} [projectId]
 * @returns {number|null}
 */
function activeTmProjectId(projectId) {
    return normalizeProjectId(projectId ?? getState('currentProjectId'));
}

/**
 * @returns {{ sourceLang: string, targetLang: string, configured: boolean } | null}
 */
export function loadTmConfig() {
    if (!sessionTmConfig) return null;
    return {
        sourceLang: sessionTmConfig.sourceLang,
        targetLang: sessionTmConfig.targetLang,
        configured: sessionTmConfig.emptyActive
    };
}

/**
 * @param {{ sourceLang: string, targetLang: string, emptyActive?: boolean }} config
 */
export function saveTmConfig({ sourceLang, targetLang, emptyActive = false }) {
    sessionTmConfig = { sourceLang, targetLang, emptyActive };
}

/** Clears TM language configuration for the current session. */
export function clearTmConfig() {
    sessionTmConfig = null;
    try {
        localStorage.removeItem(TM_CONFIG_KEY);
    } catch {
        /* ignore */
    }
}

/**
 * @param {string} sourceLang
 * @param {string} targetLang
 * @returns {string}
 */
export function buildLangPair(sourceLang, targetLang) {
    return `${sourceLang}|${targetLang}`;
}

/**
 * @param {{ sourceLang?: string, targetLang?: string } | null | undefined} a
 * @param {{ sourceLang?: string, targetLang?: string } | null | undefined} b
 * @returns {boolean}
 */
export function langPairsEqual(a, b) {
    if (!a?.sourceLang || !a?.targetLang || !b?.sourceLang || !b?.targetLang) return false;
    return buildLangPair(a.sourceLang, a.targetLang) === buildLangPair(b.sourceLang, b.targetLang);
}

/**
 * @param {string} langPair
 * @returns {{ sourceLang: string, targetLang: string }}
 */
export function parseLangPair(langPair) {
    const [sourceLang = DEFAULT_SOURCE_LANG, targetLang = DEFAULT_TARGET_LANG] = String(langPair || '').split('|');
    return { sourceLang, targetLang };
}

/**
 * Resolves TM language pair from the Dexie project row, then user defaults.
 * Session TM config no longer overrides the project pair (single source of truth).
 * @param {number} [projectId]
 * @returns {Promise<{ sourceLang: string, targetLang: string }>}
 */
export async function resolveTmLangPair(projectId) {
    const defaults = getDefaultLangPair();

    if (projectId) {
        const project = await getDb().projects.get(projectId);
        if (project) {
            return {
                sourceLang: project.sourceLang || defaults.sourceLang,
                targetLang: project.targetLang || defaults.targetLang
            };
        }
    }

    const config = loadTmConfig();
    if (config?.sourceLang && config?.targetLang) {
        return { sourceLang: config.sourceLang, targetLang: config.targetLang };
    }

    return defaults;
}

/**
 * @param {Array<object>} entries
 * @param {{ source: string, prevSource?: string, nextSource?: string, contextKey?: string }} key
 * @returns {object|undefined}
 */
export function findMainTmEntryByContext(entries, { source, prevSource = '', nextSource = '', contextKey = '' }) {
    const prev = String(prevSource ?? '');
    const next = String(nextSource ?? '');
    const normKey = normalizeTmContextKey(contextKey);
    return entries.find((entry) => {
        if (
            entry.origin !== 'Main' ||
            entry.source !== source ||
            String(entry.prevSource ?? '') !== prev ||
            String(entry.nextSource ?? '') !== next
        ) {
            return false;
        }
        if (normKey) {
            return normalizeTmContextKey(entry.contextKey) === normKey;
        }
        return true;
    });
}

/**
 * Returns true when a TM row matches the active project language pair.
 * @param {object} entry
 * @param {string} sourceLang
 * @param {string} targetLang
 * @returns {boolean}
 */
export function matchesLangPair(entry, sourceLang, targetLang) {
    if (!entry?.langPair) return false;
    return entry.langPair === buildLangPair(sourceLang, targetLang);
}

/**
 * Builds a comparable inline-tag signature (ordered kind + tagName; ids ignored).
 * @param {string} text
 * @param {import('./tags/tagProfiles.js').TagProfile} [profile]
 * @returns {string}
 */
export function buildTagSignature(text, profile = DEFAULT_TAG_PROFILE) {
    return extractTags(text, profile)
        .map((tag) => `${tag.kind}:${tag.tagName}`)
        .join('/');
}

/**
 * @param {string} sourceText
 * @param {string} entrySource
 * @param {import('./tags/tagProfiles.js').TagProfile} [profile]
 * @returns {boolean}
 */
export function tagSignaturesMatch(sourceText, entrySource, profile = DEFAULT_TAG_PROFILE) {
    return buildTagSignature(sourceText, profile) === buildTagSignature(entrySource, profile);
}

/**
 * Scores a TM entry against segment source text (Reference + tag-structure penalties).
 * When base score is 100 and context neighbors match, returns 101 (context match).
 * @param {object} entry
 * @param {string} sourceText
 * @param {{ referencePenalty?: number, tagSignaturePenalty?: number, tagProfile?: import('./tags/tagProfiles.js').TagProfile, context?: { prevSource?: string, nextSource?: string, contextKey?: string } | null }} [options]
 * @returns {number}
 */
export function scoreTmMatch(entry, sourceText, {
    referencePenalty = REFERENCE_TM_PENALTY,
    tagSignaturePenalty = TAG_SIGNATURE_PENALTY,
    tagProfile = DEFAULT_TAG_PROFILE,
    context = null
} = {}) {
    let score = calculateSimilarity(sourceText, entry.source);
    if (entry.origin !== 'Main') {
        score -= referencePenalty;
    }
    if (!tagSignaturesMatch(sourceText, entry.source, tagProfile)) {
        score -= tagSignaturePenalty;
    }
    score = Math.max(0, score);

    if (score >= 100 && context) {
        const entryPrev = String(entry.prevSource ?? '');
        const entryNext = String(entry.nextSource ?? '');
        const ctxPrev = String(context.prevSource ?? '');
        const ctxNext = String(context.nextSource ?? '');
        const entryKey = normalizeTmContextKey(entry.contextKey);
        const ctxKey = normalizeTmContextKey(context.contextKey);
        const keyMismatch = Boolean(entryKey && ctxKey && entryKey !== ctxKey);
        if (!keyMismatch && entryPrev === ctxPrev && entryNext === ctxNext) {
            return 101;
        }
    }

    return score;
}

/**
 * Ranks TM entries for the active segment (lang-pair filter + Reference + tag penalties).
 * @param {Array<object>} entries
 * @param {string} sourceText
 * @param {{ sourceLang: string, targetLang: string }} langPair
 * @param {{ tagProfile?: import('./tags/tagProfiles.js').TagProfile, context?: { prevSource?: string, nextSource?: string } | null }} [options]
 * @returns {Array<object>}
 */
export function rankTmMatches(entries, sourceText, langPair, { tagProfile = DEFAULT_TAG_PROFILE, context = null } = {}) {
    if (!sourceText?.trim() || !langPair?.sourceLang || !langPair?.targetLang) return [];

    return entries
        .filter((entry) => matchesLangPair(entry, langPair.sourceLang, langPair.targetLang))
        .map((entry) => ({
            entry,
            score: scoreTmMatch(entry, sourceText, { tagProfile, context })
        }))
        .filter((item) => item.score >= TM_MIN_MATCH_SCORE)
        .sort((a, b) => b.score - a.score)
        .slice(0, TM_MAX_MATCHES)
        .map((item) => ({
            ...item.entry,
            score: Math.round(item.score)
        }));
}

/**
 * Removes recognized inline tags so TM search can match visible words.
 * @param {string} text
 * @param {import('./tags/tagProfiles.js').TagProfile} [profile]
 * @returns {string}
 */
export function stripInlineTags(text, profile = DEFAULT_TAG_PROFILE) {
    const source = String(text ?? '');
    const tags = extractTags(source, profile);
    if (tags.length === 0) return source;
    let result = source;
    for (let i = tags.length - 1; i >= 0; i -= 1) {
        const tag = tags[i];
        result = `${result.slice(0, tag.index)}${result.slice(tag.index + tag.token.length)}`;
    }
    return result;
}

/**
 * Replaces recognized inline tags with a single space and collapses runs so
 * searches like `"Press Continue"` match `Press<br/>Continue`.
 * @param {string} text
 * @param {import('./tags/tagProfiles.js').TagProfile} [profile]
 * @returns {string}
 */
function stripInlineTagsSpaced(text, profile = DEFAULT_TAG_PROFILE) {
    const source = String(text ?? '');
    const tags = extractTags(source, profile);
    if (tags.length === 0) return source;
    let result = source;
    for (let i = tags.length - 1; i >= 0; i -= 1) {
        const tag = tags[i];
        result = `${result.slice(0, tag.index)} ${result.slice(tag.index + tag.token.length)}`;
    }
    return result.replace(/\s+/g, ' ').trim();
}

/**
 * Concordance search: substring in source or target (tags stripped), not segment fuzzy %.
 * @param {Array<object>} entries
 * @param {string} query
 * @param {{ sourceLang: string, targetLang: string }} langPair
 * @param {{ tagProfile?: import('./tags/tagProfiles.js').TagProfile }} [options]
 * @returns {Array<object>}
 */
export function searchTmEntries(entries, query, langPair, { tagProfile = DEFAULT_TAG_PROFILE } = {}) {
    const q = query?.trim();
    if (!q || !langPair?.sourceLang || !langPair?.targetLang) return [];

    const lower = q.toLowerCase();
    return entries
        .filter((entry) => matchesLangPair(entry, langPair.sourceLang, langPair.targetLang))
        .map((entry) => {
            const sourceRaw = String(entry.source || '');
            const targetRaw = String(entry.target || '');
            const sourcePlain = stripInlineTags(sourceRaw, tagProfile);
            const targetPlain = stripInlineTags(targetRaw, tagProfile);
            const sourceSpaced = stripInlineTagsSpaced(sourceRaw, tagProfile);
            const targetSpaced = stripInlineTagsSpaced(targetRaw, tagProfile);
            const sourceHit =
                sourcePlain.toLowerCase().includes(lower) ||
                sourceSpaced.toLowerCase().includes(lower) ||
                sourceRaw.toLowerCase().includes(lower);
            const targetHit =
                targetPlain.toLowerCase().includes(lower) ||
                targetSpaced.toLowerCase().includes(lower) ||
                targetRaw.toLowerCase().includes(lower);
            if (!sourceHit && !targetHit) return null;
            const sourceExact =
                sourcePlain.trim().toLowerCase() === lower ||
                sourceSpaced.toLowerCase() === lower ||
                sourceRaw.trim().toLowerCase() === lower;
            return {
                entry,
                rank: sourceExact ? 2 : sourceHit ? 1 : 0
            };
        })
        .filter(Boolean)
        .sort((a, b) => b.rank - a.rank || String(a.entry.source).length - String(b.entry.source).length)
        .slice(0, TM_MAX_MATCHES)
        .map((item) => ({
            ...item.entry,
            concordance: true
        }));
}

/**
 * Builds block-level TM rows for fully validated multi-segment blocks (export only).
 * @param {Array<object>} documentBlocks
 * @param {Array<object>} segments
 * @param {string} langPair
 * @returns {Array<object>}
 */
export function buildBlockLevelTmRows(documentBlocks, segments, langPair) {
    if (!Array.isArray(segments) || segments.length === 0) return [];

    const byBlock = new Map();
    segments.forEach((seg) => {
        if (!byBlock.has(seg.blockId)) byBlock.set(seg.blockId, []);
        byBlock.get(seg.blockId).push(seg);
    });

    const rows = [];

    for (const [blockId, blockSegs] of byBlock) {
        if (blockSegs.length <= 1) continue;

        const allValidated = blockSegs.every(
            (seg) => seg.validated && String(seg.target ?? '').trim()
        );
        if (!allValidated) continue;

        const pair = getBlockTranslationPair(documentBlocks, blockId);
        if (!canCommitToTm(pair.source, pair.target)) continue;

        rows.push({
            source: String(pair.source).trim(),
            target: String(pair.target).trim(),
            langPair,
            origin: 'Main'
        });
    }

    return rows;
}

/**
 * Builds a dedupe key for TM export rows (source + prev/next context).
 * @param {object} row
 * @returns {string}
 */
function tmExportKey(row) {
    return `${row.source}\0${row.prevSource ?? ''}\0${row.nextSource ?? ''}\0${normalizeTmContextKey(row.contextKey)}`;
}

/**
 * Merges fragment and block TM rows for export; dedupes by source + context (Main wins).
 * @param {Array<object>} fragmentRows
 * @param {Array<object>} blockRows
 * @returns {Array<object>}
 */
export function mergeTmRowsForExport(fragmentRows, blockRows) {
    const byKey = new Map();

    [...fragmentRows, ...blockRows].forEach((row) => {
        const key = tmExportKey(row);
        const existing = byKey.get(key);
        if (!existing) {
            byKey.set(key, row);
            return;
        }
        if (row.origin === 'Main' && existing.origin !== 'Main') {
            byKey.set(key, row);
        }
    });

    return [...byKey.values()];
}

/**
 * Returns true when a source/target pair can be stored in Main TM.
 * @param {string} source
 * @param {string} target
 * @returns {boolean}
 */
export function canCommitToTm(source, target) {
    return Boolean(String(source ?? '').trim() && String(target ?? '').trim());
}

/** @deprecated Use canCommitToTm */
export const canCommitBlockToTm = canCommitToTm;

/**
 * Adds or updates a Main TM unit (CAT confirm behaviour). Reference TMs are never modified.
 * Upsert key: (langPair, source, prevSource, nextSource, contextKey) for Main origin.
 * @param {{ source: string, target: string, sourceLang: string, targetLang: string, prevSource?: string, nextSource?: string, contextKey?: string }} params
 * @returns {Promise<boolean>} true when a row was written
 */
export async function upsertMainTmUnit({ source, target, sourceLang, targetLang, prevSource = '', nextSource = '', contextKey = '' }) {
    const trimmedSource = String(source ?? '').trim();
    const trimmedTarget = String(target ?? '').trim();
    const ctxPrev = String(prevSource ?? '');
    const ctxNext = String(nextSource ?? '');
    const ctxKey = normalizeTmContextKey(contextKey);

    if (!canCommitToTm(trimmedSource, trimmedTarget)) {
        return false;
    }

    const projectId = activeTmProjectId();
    if (!projectId) return false;

    const langPair = buildLangPair(sourceLang, targetLang);
    const mainEntries = await getDb().tm.where('[projectId+origin]').equals([projectId, 'Main']).toArray();
    const existing = findMainTmEntryByContext(mainEntries, {
        source: trimmedSource,
        prevSource: ctxPrev,
        nextSource: ctxNext,
        contextKey: ctxKey
    });
    const now = Date.now();

    if (existing?.id) {
        await getDb().tm.update(existing.id, {
            target: trimmedTarget,
            langPair,
            prevSource: ctxPrev,
            nextSource: ctxNext,
            ...(ctxKey ? { contextKey: ctxKey } : {}),
            author: TM_AUTHOR,
            updatedAt: now
        });
    } else {
        await getDb().tm.add({
            projectId,
            source: trimmedSource,
            target: trimmedTarget,
            prevSource: ctxPrev,
            nextSource: ctxNext,
            ...(ctxKey ? { contextKey: ctxKey } : {}),
            langPair,
            origin: 'Main',
            author: TM_AUTHOR,
            createdAt: now,
            updatedAt: now
        });
    }

    saveTmConfig({ sourceLang, targetLang, emptyActive: false });
    return true;
}

/**
 * Commits the validated editor row (sub-segment) into Main TM.
 * @param {{ source: string, target: string, sourceLang: string, targetLang: string, prevSource?: string, nextSource?: string, contextKey?: string }} params
 * @returns {Promise<boolean>}
 */
export async function commitSegmentToMainTm(params) {
    return upsertMainTmUnit(params);
}

/**
 * TM units for the open project (or `projectId` when passed).
 * @param {unknown} [projectId]
 * @returns {Promise<Array<object>>}
 */
export async function fetchAllTmEntries(projectId) {
    const id = activeTmProjectId(projectId);
    if (!id) return [];
    return getDb().tm.where('projectId').equals(id).sortBy('id');
}

/**
 * Moves TM units from one language pair key to another (after editing the project pair).
 * @param {{ sourceLang: string, targetLang: string }} fromPair
 * @param {{ sourceLang: string, targetLang: string }} toPair
 * @returns {Promise<number>}
 */
export async function rebindTmLangPair(fromPair, toPair) {
    const fromKey = buildLangPair(fromPair?.sourceLang, fromPair?.targetLang);
    const toKey = buildLangPair(toPair?.sourceLang, toPair?.targetLang);
    if (!fromPair?.sourceLang || !fromPair?.targetLang || !toPair?.sourceLang || !toPair?.targetLang) {
        return 0;
    }
    if (fromKey === toKey) return 0;

    const projectId = activeTmProjectId();
    if (!projectId) return 0;

    let updated = 0;
    await getDb()
        .tm.where('[projectId+langPair]')
        .equals([projectId, fromKey])
        .modify((entry) => {
            entry.langPair = toKey;
            updated += 1;
        });
    return updated;
}

/**
 * @returns {Promise<boolean>}
 */
export async function isTmPanelActive() {
    if (sessionTmConfig?.emptyActive) return true;
    return isResourcePanelActive({ entryCount: await countTmEntriesForProject() });
}

/**
 * @param {unknown} [projectId]
 * @returns {Promise<number>}
 */
export async function countTmEntriesForProject(projectId) {
    const id = activeTmProjectId(projectId);
    if (!id) return 0;
    return getDb().tm.where('projectId').equals(id).count();
}

/**
 * @param {unknown} [projectId]
 * @returns {Promise<number>}
 */
export async function countMainTmEntries(projectId) {
    const id = activeTmProjectId(projectId);
    if (!id) return 0;
    return getDb().tm.where('[projectId+origin]').equals([id, 'Main']).count();
}

/**
 * @param {object} entry
 * @returns {Promise<number>}
 */
export async function addTmEntry({
    source,
    target,
    langPair,
    origin = 'Main',
    author = TM_AUTHOR
}) {
    const projectId = activeTmProjectId();
    if (!projectId) return 0;
    return getDb().tm.add({
        projectId,
        source,
        target,
        langPair,
        origin,
        author,
        createdAt: Date.now(),
        updatedAt: Date.now()
    });
}

/**
 * @param {number} id
 * @param {object} patch
 */
export async function updateTmEntry(id, patch) {
    const numericId = Number(id);
    if (!numericId) return;
    const nextPatch = { ...patch, updatedAt: Date.now() };
    if ('contextKey' in nextPatch) {
        nextPatch.contextKey = normalizeTmContextKey(nextPatch.contextKey);
    }
    await getDb().tm.update(numericId, nextPatch);
}

/**
 * @param {number|number[]} id
 */
export async function deleteTmEntries(id) {
    const ids = (Array.isArray(id) ? id : [id]).map(Number).filter(Boolean);
    if (!ids.length) return;
    await getDb().tm.bulkDelete(ids);
}

export async function bulkAddTmEntries(rows) {
    const projectId = activeTmProjectId();
    if (!rows.length || !projectId) return;
    const stamped = rows.map((row) => ({
        ...row,
        projectId,
        author: TM_AUTHOR,
        createdAt: Date.now(),
        updatedAt: Date.now()
    }));
    await getDb().tm.bulkAdd(stamped);
}

/** TMX prop type aliases for previous-segment context (tolerant import). */
const TMX_PRE_CONTEXT_TYPES = new Set([
    'x-context-pre',
    'x-tm-previous-original',
    'context-pre',
    'pre-context'
]);

/** TMX prop type aliases for next-segment context (tolerant import). */
const TMX_POST_CONTEXT_TYPES = new Set([
    'x-context-post',
    'x-tm-next-original',
    'context-post',
    'post-context'
]);

/** TMX prop type aliases for segment context key/id (tolerant import). */
const TMX_KEY_CONTEXT_TYPES = new Set([
    'x-context-key',
    'context-key',
    'x-context-id'
]);

/**
 * Reads prev/next/key context from TMX <tu> <prop> elements.
 * @param {Element} tu
 * @returns {{ prevSource: string, nextSource: string, contextKey: string }}
 */
function readTuContextProps(tu) {
    let prevSource = '';
    let nextSource = '';
    let contextKey = '';
    const props = tu.getElementsByTagName('prop');

    for (const prop of props) {
        const type = String(prop.getAttribute('type') || '').toLowerCase();
        const text = prop.textContent || '';
        if (TMX_PRE_CONTEXT_TYPES.has(type)) prevSource = text;
        if (TMX_POST_CONTEXT_TYPES.has(type)) nextSource = text;
        if (TMX_KEY_CONTEXT_TYPES.has(type) && !contextKey) {
            contextKey = normalizeTmContextKey(text);
        }
    }

    return { prevSource, nextSource, contextKey };
}

/**
 * Parses a TMX file into Dexie-ready rows (does not touch global state).
 * @param {string} content
 * @param {{ origin?: string, fileName?: string }} [options]
 * @returns {{ rows: Array<object>, sourceLang: string, targetLang: string }}
 */
export function parseTmxToRows(content, { origin = 'Main', fileName = '' } = {}) {
    const parser = new DOMParser();
    const xmlDoc = parser.parseFromString(content, 'application/xml');

    if (xmlDoc.getElementsByTagName('parsererror').length > 0) {
        throw new Error('Invalid XML/TMX format.');
    }

    if (xmlDoc.getElementsByTagName('termEntry').length > 0) {
        throw new Error('TBX file detected — use the glossary panel.');
    }

    const tuElements = xmlDoc.getElementsByTagName('tu');
    let detectedSrcLang = DEFAULT_SOURCE_LANG;
    let detectedTgtLang = DEFAULT_TARGET_LANG;

    if (tuElements.length > 0) {
        const tuvElements = tuElements[0].getElementsByTagName('tuv');
        if (tuvElements.length >= 2) {
            detectedSrcLang = tuvElements[0].getAttribute('xml:lang') || detectedSrcLang;
            detectedTgtLang = tuvElements[1].getAttribute('xml:lang') || detectedTgtLang;
        }
    }

    const langPair = buildLangPair(detectedSrcLang, detectedTgtLang);
    const label = origin === 'Reference' && fileName ? fileName : origin;
    const rows = [];

    for (const tu of tuElements) {
        const tuvElements = tu.getElementsByTagName('tuv');
        if (tuvElements.length < 2) continue;

        const source = tuvElements[0].getElementsByTagName('seg')[0]?.textContent || '';
        const target = tuvElements[1].getElementsByTagName('seg')[0]?.textContent || '';

        if (!source.trim()) continue;

        const { prevSource, nextSource, contextKey } = readTuContextProps(tu);

        rows.push({
            source,
            target,
            prevSource,
            nextSource,
            ...(contextKey ? { contextKey } : {}),
            langPair,
            origin: label,
            srcWordCount: countWords(source),
            tgtWordCount: countWords(target)
        });
    }

    return { rows, sourceLang: detectedSrcLang, targetLang: detectedTgtLang };
}

/**
 * Imports TMX content into Dexie and updates TM language config.
 * Units keep the TMX language pair. Session config follows the open project when present.
 * @param {string} content
 * @param {{ origin?: string, fileName?: string }} [options]
 * @returns {Promise<{ count: number, sourceLang: string, targetLang: string }>}
 */
export async function importTmxContent(content, options = {}) {
    const { rows, sourceLang, targetLang } = parseTmxToRows(content, options);

    if (rows.length === 0) {
        throw new Error('No translation units found in TMX file.');
    }

    const projectId = activeTmProjectId();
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
        await getDb().tm.where('[projectId+origin]').equals([projectId, 'Main']).delete();
        saveTmConfig({ sourceLang: sessionSource, targetLang: sessionTarget, emptyActive: false });
    } else if ((await countTmEntriesForProject(projectId)) === 0) {
        saveTmConfig({ sourceLang: sessionSource, targetLang: sessionTarget, emptyActive: false });
    }

    await bulkAddTmEntries(rows);
    return { count: rows.length, sourceLang, targetLang };
}

/**
 * Builds a TMX 1.4b document from TM rows (root version attribute is always "1.4").
 * @param {Array<object>} [entries]
 * @returns {string|null}
 */
export function generateTmxXml(entries) {
    const rows = entries ?? [];
    if (rows.length === 0) return null;

    const config = loadTmConfig();
    const defaults = getDefaultLangPair();
    let sourceLang = config?.sourceLang || defaults.sourceLang;
    let targetLang = config?.targetLang || defaults.targetLang;

    if (rows[0]?.langPair) {
        const parsed = parseLangPair(rows[0].langPair);
        sourceLang = parsed.sourceLang;
        targetLang = parsed.targetLang;
    }

    const escapeXml = (text) =>
        String(text)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;');

    const creationDate = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');

    /** @param {number} [ms] */
    const formatTmxDate = (ms) => {
        if (!ms) return creationDate;
        return new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z');
    };

    const tuvAttrs = (lang, row) => {
        const created = formatTmxDate(row.createdAt);
        const changed = formatTmxDate(row.updatedAt || row.createdAt);
        return `xml:lang="${escapeXml(lang)}" creationid="${TM_AUTHOR}" changeid="${TM_AUTHOR}" creationdate="${created}" lastusagedate="${changed}"`;
    };

    const lines = [
        '<?xml version="1.0" encoding="UTF-8"?>',
        `<tmx version="1.4">`,
        `  <header creationtool="${TM_AUTHOR}" creationtoolversion="1.0" creationdate="${creationDate}" datatype="plaintext" segtype="sentence" changeid="${TM_AUTHOR}" srclang="${escapeXml(sourceLang)}" o-tmf="${TM_AUTHOR}" adminlang="en-US" targetlang="${escapeXml(targetLang)}"></header>`,
        '  <body>'
    ];

    rows.forEach((row) => {
        const pair = parseLangPair(row.langPair);
        lines.push('    <tu>');
        if (row.prevSource) {
            lines.push(`      <prop type="x-context-pre">${escapeXml(row.prevSource)}</prop>`);
        }
        if (row.nextSource) {
            lines.push(`      <prop type="x-context-post">${escapeXml(row.nextSource)}</prop>`);
        }
        const ctxKey = normalizeTmContextKey(row.contextKey);
        if (ctxKey) {
            lines.push(`      <prop type="x-context-key">${escapeXml(ctxKey)}</prop>`);
        }
        lines.push(`      <tuv ${tuvAttrs(pair.sourceLang, row)}><seg>${escapeXml(row.source)}</seg></tuv>`);
        lines.push(`      <tuv ${tuvAttrs(pair.targetLang, row)}><seg>${escapeXml(row.target)}</seg></tuv>`);
        lines.push('    </tu>');
    });

    lines.push('  </body>', '</tmx>');
    return lines.join('\n');
}

/**
 * @returns {Promise<string|null>}
 */
export async function exportTmxFromDexie() {
    const fragmentEntries = await fetchAllTmEntries();
    const { currentProjectId } = getState();

    if (!currentProjectId) {
        return generateTmxXml(fragmentEntries);
    }

    await syncDocumentBlocksFromDexie();
    const documentBlocks = getState('documentBlocks');
    const segments = await fetchProjectSegments(currentProjectId);
    const { sourceLang, targetLang } = await resolveTmLangPair(currentProjectId);
    const langPair = buildLangPair(sourceLang, targetLang);
    const blockRows = buildBlockLevelTmRows(documentBlocks, segments, langPair);
    const merged = mergeTmRowsForExport(fragmentEntries, blockRows);

    return generateTmxXml(merged);
}
