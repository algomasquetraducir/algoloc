// src/core/parsers/arb.js
import { countWords } from '../utils/text.js';
import { joinSegmentTranslationsForExport } from '../segmentation.js';
import { stripBom } from '../utils/xml.js';

/**
 * Parses the content of an .arb (Flutter Application Resource Bundle) file
 * and converts it into AlgoLoc's internal state array.
 * Preserves full `@key` metadata blocks (including `placeholders`, `type`,
 * and `description`) via `_arbMeta`.
 *
 * @param {string} content - The full string content of the .arb file.
 * @returns {Array<Object>} An array of translation entries.
 */
export function parseArbContent(content) {
  let bundle;
  try {
    bundle = JSON.parse(stripBom(content));
  } catch (err) {
    throw new Error(`Invalid ARB JSON: ${err.message}`);
  }

  if (typeof bundle !== 'object' || bundle === null || Array.isArray(bundle)) {
    return [];
  }

  const entries = [];
  const keys = Object.keys(bundle).sort();

  for (const key of keys) {
    if (key.startsWith('@')) continue;
    if (key === '@@locale') continue;

    const value = bundle[key];
    if (typeof value !== 'string') continue;
    if (!value) continue;

    const metaKey = `@${key}`;
    const meta = bundle[metaKey];
    const comments = [];
    if (bundle['@@locale'] !== undefined) {
      comments.push(`@@locale: ${String(bundle['@@locale'])}`);
    }
    if (meta && typeof meta === 'object' && meta.description) {
      comments.push(`description: ${String(meta.description)}`);
    }

    entries.push({
      msgid: value,
      msgstr: '',
      msgctxt: key,
      isHeader: false,
      importFuzzy: false,
      comments,
      ...(meta && typeof meta === 'object' ? { _arbMeta: JSON.parse(JSON.stringify(meta)) } : {}),
      sentenceSegments: [{
        original: value,
        translation: '',
        wordCountOriginal: countWords(value),
        wordCountTranslation: 0,
        isTranslated: false
      }]
    });
  }

  return entries;
}

/**
 * Reconstructs the string content of an .arb file preserving full `@key`
 * metadata blocks (placeholders, type, description) and `@@locale`.
 *
 * @param {Array<Object>} entries
 * @returns {string}
 */
export function reconstructArb(entries) {
  const bundle = {};
  let locale = null;
  const descriptions = {};

  for (const entry of entries) {
    if (entry.isHeader) continue;
    if (entry.comments) {
      for (const c of entry.comments) {
        if (typeof c !== 'string') continue;
        const localeMatch = c.match(/^@@locale:\s*(.+)$/);
        if (localeMatch) {
          locale = localeMatch[1].trim();
          continue;
        }
        const descMatch = c.match(/^description:\s*(.+)$/);
        if (descMatch) {
          descriptions[entry.msgctxt || ''] = descMatch[1].trim();
        }
      }
    }
  }

  if (locale) bundle['@@locale'] = locale;

  for (const entry of entries) {
    if (entry.isHeader) continue;
    const key = entry.msgctxt || '';
    if (!key) continue;
    const segs = entry.sentenceSegments || [];
    const hasTranslation = segs.some(s => String(s.translation || '').trim() !== '');
    const translation = hasTranslation ? joinSegmentTranslationsForExport(segs) : (entry.msgid ?? '');
    bundle[key] = translation;

    if (entry._arbMeta && typeof entry._arbMeta === 'object') {
      bundle[`@${key}`] = JSON.parse(JSON.stringify(entry._arbMeta));
    } else if (descriptions[key]) {
      bundle[`@${key}`] = {
        description: descriptions[key]
      };
    }
  }

  const out = {};
  const keys = Object.keys(bundle).sort();
  for (const k of keys) {
    out[k] = bundle[k];
  }

  return JSON.stringify(out, null, 2) + '\n';
}
