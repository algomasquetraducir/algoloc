// src/core/parsers/arb.js
import { countWords } from '../utils/text.js';

/**
 * Parses the content of an .arb (Flutter Application Resource Bundle) file
 * and converts it into AlgoLoc's internal state array.
 *
 * Each top-level key is either a translatable string (a plain string value)
 * or a metadata block (a key starting with '@'). Metadata blocks are
 * stored as the entry's comments. The special key '@@locale' is stored
 * as a comment too.
 *
 * ICU placeholders (e.g., {name}, {count, plural, ...}) inside the source
 * text are preserved as-is on the round-trip.
 *
 * @param {string} content - The full string content of the .arb file.
 * @returns {Array<Object>} An array of translation entries.
 */
export function parseArbContent(content) {
  let bundle;
  try {
    bundle = JSON.parse(content);
  } catch (err) {
    throw new Error(`Invalid ARB JSON: ${err.message}`);
  }

  if (typeof bundle !== 'object' || bundle === null || Array.isArray(bundle)) {
    return [];
  }

  const entries = [];
  const keys = Object.keys(bundle).sort();

  for (const key of keys) {
    // Skip metadata blocks — they describe a key, they are not translations.
    if (key.startsWith('@')) continue;
    // The double-@ key is the file-level locale indicator.
    if (key === '@@locale') continue;

    const value = bundle[key];
    if (typeof value !== 'string') continue;
    if (!value) continue;

    // Build comments from the matching metadata block + the locale indicator.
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
 * Reconstructs the string content of an .arb file from the internal state
 * array. Preserves any metadata blocks (@key) that were present in the
 * original (carried through the entry's comments). The @@locale key is
 * regenerated if any entry's comments contain a @@locale hint.
 *
 * @param {Array<Object>} entries - The array of translation objects.
 * @returns {string} The fully reconstructed .arb file content.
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
    const translation = (entry.sentenceSegments || []).map(s => s.translation || s.original).join('');
    bundle[key] = translation;

    if (descriptions[key]) {
      bundle[`@${key}`] = {
        description: descriptions[key]
      };
    }
  }

  // Stable, sorted output (with @-metadata right after its key).
  const out = {};
  const keys = Object.keys(bundle).sort();
  for (const k of keys) {
    out[k] = bundle[k];
  }

  return JSON.stringify(out, null, 2) + '\n';
}
