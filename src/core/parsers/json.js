// src/core/parsers/json.js
import { countWords } from '../utils/text.js';
import { joinSegmentTranslationsForExport } from '../segmentation.js';
import { stripBom } from '../utils/xml.js';

/**
 * Recursively flattens a JSON object into `{ path, key, value }` leaves.
 * Preserves flat JSON keys identically while supporting arbitrarily nested objects.
 * @param {Record<string, unknown>} obj
 * @param {string[]} [prefix]
 * @param {Array<{ path: string[], key: string, value: string }>} [out]
 */
function flattenJsonObject(obj, prefix = [], out = []) {
    const keys = Object.keys(obj).sort();
    for (const key of keys) {
        if (!Object.prototype.hasOwnProperty.call(obj, key)) continue;
        const val = obj[key];
        const path = [...prefix, key];
        if (val !== null && typeof val === 'object' && !Array.isArray(val)) {
            flattenJsonObject(/** @type {Record<string, unknown>} */ (val), path, out);
        } else {
            out.push({
                path,
                key: path.join('.'),
                value: String(val ?? '')
            });
        }
    }
    return out;
}

/**
 * Parses a JSON translation file (flat or nested) into the internal entry structure.
 * Object keys (dot-joined when nested) become msgctxt; values become msgid.
 * @param {string} jsonContent - Raw JSON file content.
 * @returns {Array<Object>} Translation entries compatible with the editor.
 */
export function parseJsonProject(jsonContent) {
    const jsonData = JSON.parse(stripBom(jsonContent));
    if (!jsonData || typeof jsonData !== 'object' || Array.isArray(jsonData)) {
        return [];
    }
    const leaves = flattenJsonObject(jsonData);
    return leaves.map(({ path, key, value }) => ({
        comments: [],
        msgctxt: key,
        msgid: value,
        msgstr: '',
        isHeader: false,
        importFuzzy: false,
        ...(path.length > 1 ? { _jsonPath: path } : {}),
        sentenceSegments: [{
            original: value,
            translation: '',
            wordCountOriginal: countWords(value),
            wordCountTranslation: 0,
            isTranslated: false
        }]
    }));
}

/**
 * Sets a value at a nested object path, creating intermediate objects as needed.
 * @param {Record<string, unknown>} root
 * @param {string[]} path
 * @param {string} value
 */
function setNestedPath(root, path, value) {
    let cursor = root;
    for (let i = 0; i < path.length - 1; i++) {
        const seg = path[i];
        if (typeof cursor[seg] !== 'object' || cursor[seg] === null || Array.isArray(cursor[seg])) {
            cursor[seg] = {};
        }
        cursor = /** @type {Record<string, unknown>} */ (cursor[seg]);
    }
    cursor[path[path.length - 1]] = value;
}

/**
 * Reconstructs a JSON translation file from internal entries.
 * Preserves nested object paths (`_jsonPath`) and falls back to source text
 * for untouched entries so partial translations never erase strings.
 * @param {Array<Object>} entries - Internal translation entries.
 * @returns {string} Pretty-printed JSON content.
 */
export function reconstructJson(entries) {
    /** @type {Record<string, unknown>} */
    const translations = {};

    entries.forEach(entry => {
        if (!entry.msgctxt || entry.isHeader) return;
        const segs = entry.sentenceSegments || [];
        const hasTranslation = segs.some(segment => String(segment.translation || '').trim() !== '');
        const fullMsgstr = hasTranslation
            ? joinSegmentTranslationsForExport(segs).trim()
            : (entry.msgid ?? '');
        if (Array.isArray(entry._jsonPath) && entry._jsonPath.length > 1) {
            setNestedPath(translations, entry._jsonPath, fullMsgstr);
        } else {
            translations[entry.msgctxt] = fullMsgstr;
        }
    });

    return JSON.stringify(translations, null, 2);
}
