// src/core/formatState.js
// Parser-specific in-memory fields persisted for browser resume / .algoloc.
// Live DOM nodes (htmlNodeMap, htmlDoc, epubXhtmlMap) stay in memory only and
// are rebuilt from currentRawHtml / the stored source ZIP on resume.

import { getState, setState } from './state.js';
import { parseHtmlProject } from './parsers/html.js';

/**
 * Keys that may be written to IndexedDB / .algoloc.
 * Live DOM maps are intentionally omitted — they cannot be structured-cloned.
 */
export const FORMAT_STATE_KEYS = [
    'xliffSourceLang',
    'xliffTargetLang',
    'xliffOriginalXml',
    'rawSourceContent',
    'currentRawHtml',
    'docxNodeMap',
    'docxOriginalXml',
    'docxHeaderFooterData',
    'xlsxOriginalXml',
    'xlsxInlineData',
    'odtOriginalXml',
    'odsOriginalXml',
    'odpOriginalXml',
    'mdOriginalContent',
    'idmlOriginalContent',
    'ditaOriginalContent',
    'txtOriginalContent',
    'spreadsheetGrid',
    'epubFiles'
];

/** In-memory-only keys cleared on reset / never written to Dexie. */
export const FORMAT_RUNTIME_KEYS = [
    'htmlNodeMap',
    'htmlDoc',
    'epubXhtmlMap'
];

/**
 * Deep-clones JSON-safe values. Throws on DOM / cyclic structures.
 * @param {unknown} value
 * @returns {unknown}
 */
function cloneJsonSafe(value) {
    if (value == null) return value;
    return JSON.parse(JSON.stringify(value));
}

/**
 * True when a value can be structured-cloned into IndexedDB.
 * @param {unknown} value
 * @returns {boolean}
 */
export function isCloneableFormatValue(value) {
    if (value == null) return true;
    if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
        return true;
    }
    if (typeof Node !== 'undefined' && value instanceof Node) return false;
    if (typeof value === 'object') {
        try {
            cloneJsonSafe(value);
            return true;
        } catch {
            return false;
        }
    }
    return false;
}

/**
 * Builds a Dexie-safe formatState snapshot (no live DOM).
 * @returns {object}
 */
export function collectFormatState() {
    const state = getState();
    const formatState = {};
    FORMAT_STATE_KEYS.forEach((key) => {
        const value = state[key];
        if (value === undefined || value === null || value === '') return;
        if (Array.isArray(value) && value.length === 0) return;
        if (typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length === 0) return;
        if (!isCloneableFormatValue(value)) return;
        try {
            formatState[key] = cloneJsonSafe(value);
        } catch {
            /* skip non-serializable values */
        }
    });
    return formatState;
}

/**
 * Restores format metadata into memory. Rebuilds HTML node map + doc from raw HTML.
 * EPUB maps are rebuilt later via restoreBinaryZipContext when source bytes exist.
 * @param {object} formatState
 */
export function applyFormatState(formatState) {
    if (!formatState || typeof formatState !== 'object') return;
    const updates = {};
    FORMAT_STATE_KEYS.forEach((key) => {
        if (formatState[key] !== undefined) {
            updates[key] = formatState[key];
        }
    });

    // Drop any legacy live maps that may exist in older Dexie rows.
    FORMAT_RUNTIME_KEYS.forEach((key) => {
        updates[key] = key === 'htmlNodeMap' || key === 'epubXhtmlMap' ? [] : null;
    });

    const rawHtml = formatState.currentRawHtml;
    if (typeof rawHtml === 'string' && rawHtml) {
        const { htmlNodeMap, doc } = parseHtmlProject(rawHtml);
        updates.htmlNodeMap = htmlNodeMap;
        updates.htmlDoc = doc;
        updates.currentRawHtml = rawHtml;
    }

    setState(updates);
}

/**
 * Clears every format-related field (serializable + runtime DOM maps).
 * @returns {Record<string, unknown>}
 */
export function emptyFormatStatePatch() {
    /** @type {Record<string, unknown>} */
    const patch = {
        currentRawHtml: '',
        htmlNodeMap: [],
        htmlDoc: null,
        epubXhtmlMap: [],
        epubFiles: [],
        docxNodeMap: [],
        docxOriginalXml: '',
        docxHeaderFooterData: {},
        xlsxOriginalXml: '',
        xlsxInlineData: {},
        odtOriginalXml: '',
        odsOriginalXml: '',
        odpOriginalXml: '',
        mdOriginalContent: '',
        idmlOriginalContent: '',
        ditaOriginalContent: '',
        txtOriginalContent: '',
        xliffSourceLang: '',
        xliffTargetLang: '',
        xliffOriginalXml: '',
        rawSourceContent: ''
    };
    return patch;
}
