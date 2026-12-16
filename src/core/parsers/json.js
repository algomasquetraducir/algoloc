// src/core/parsers/json.js
import { countWords } from '../utils/text.js';

/**
 * Parses a JSON translation file into the internal entry structure.
 * Object keys become msgctxt; values become the source text (msgid).
 * @param {string} jsonContent - Raw JSON file content.
 * @returns {Array<Object>} Translation entries compatible with the editor.
 */
export function parseJsonProject(jsonContent) {
    const jsonData = JSON.parse(jsonContent);
    const entries = [];
    const sortedKeys = Object.keys(jsonData).sort();

    for (const key of sortedKeys) {
        if (Object.prototype.hasOwnProperty.call(jsonData, key)) {
            const value = String(jsonData[key] ?? '');
            entries.push({
                comments: [],
                msgctxt: key,
                msgid: value,
                msgstr: '',
                isHeader: false,
                importFuzzy: false,
                sentenceSegments: [{
                    original: value,
                    translation: '',
                    wordCountOriginal: countWords(value),
                    wordCountTranslation: 0,
                    isTranslated: false
                }]
            });
        }
    }

    return entries;
}

/**
 * Reconstructs a JSON translation file from internal entries.
 * Uses msgctxt as keys and joined segment translations as values.
 * @param {Array<Object>} entries - Internal translation entries.
 * @returns {string} Pretty-printed JSON content.
 */
export function reconstructJson(entries) {
    const translations = {};

    entries.forEach(entry => {
        if (entry.msgctxt && !entry.isHeader) {
            const fullMsgstr = (entry.sentenceSegments || [])
                .map(segment => segment.translation || '')
                .join(' ')
                .trim();
            translations[entry.msgctxt] = fullMsgstr;
        }
    });

    return JSON.stringify(translations, null, 2);
}
