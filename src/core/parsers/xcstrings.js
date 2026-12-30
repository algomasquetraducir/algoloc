// src/core/parsers/xcstrings.js
// Apple Xcode 15+ String Catalog (.xcstrings) JSON parser.
import { countWords } from '../utils/text.js';
import { joinSegmentTranslationsForExport } from '../segmentation.js';
import { stripBom } from '../utils/xml.js';

/**
 * Parses an Apple `.xcstrings` JSON catalog.
 * Handles simple `stringUnit`, `state: "needs_review"` (fuzzy), developer
 * `comment`, `shouldTranslate: false` skipping, and `variations.plural`.
 * @param {string} content
 * @returns {Array<Object>}
 */
export function parseXcstringsContent(content) {
  const catalog = JSON.parse(stripBom(content));
  const strings = catalog?.strings;
  if (!strings || typeof strings !== 'object') return [];

  const sourceLang = catalog.sourceLanguage || 'en';
  const entries = [];
  const keys = Object.keys(strings).sort();

  for (const key of keys) {
    const def = strings[key];
    if (!def || typeof def !== 'object') continue;
    if (def.shouldTranslate === false) continue;

    const comments = def.comment ? [String(def.comment)] : [];
    const locs = def.localizations && typeof def.localizations === 'object' ? def.localizations : {};
    const srcLoc = locs[sourceLang];
    const targetLangs = Object.keys(locs).filter((l) => l !== sourceLang);
    const activeTargetLang = targetLangs[0] || '';
    const tgtLoc = activeTargetLang ? locs[activeTargetLang] : null;

    // Plural variations
    const srcPlurals = srcLoc?.variations?.plural;
    const tgtPlurals = tgtLoc?.variations?.plural;
    if (srcPlurals && typeof srcPlurals === 'object') {
      const qtys = Object.keys(srcPlurals);
      qtys.forEach((qty, idx) => {
        const srcVal = String(srcPlurals[qty]?.stringUnit?.value ?? '');
        const tgtUnit = tgtPlurals?.[qty]?.stringUnit;
        const tgtVal = String(tgtUnit?.value ?? '');
        const importFuzzy = tgtUnit?.state === 'needs_review' && tgtVal !== '';
        entries.push({
          msgid: srcVal || key,
          msgstr: tgtVal,
          msgctxt: `${key} · ${qty}`,
          isHeader: false,
          importFuzzy,
          comments: idx === 0 ? comments : [],
          _xcsKey: key,
          _xcsPluralQty: qty,
          _xcsTargetLang: activeTargetLang,
          sentenceSegments: [{
            original: srcVal || key,
            translation: tgtVal,
            wordCountOriginal: countWords(srcVal || key),
            wordCountTranslation: countWords(tgtVal),
            isTranslated: tgtVal !== '',
            plural: true
          }]
        });
      });
      continue;
    }

    const srcVal = String(srcLoc?.stringUnit?.value ?? key);
    const tgtUnit = tgtLoc?.stringUnit;
    const tgtVal = String(tgtUnit?.value ?? '');
    const importFuzzy = tgtUnit?.state === 'needs_review' && tgtVal !== '';

    entries.push({
      msgid: srcVal,
      msgstr: tgtVal,
      msgctxt: key,
      isHeader: false,
      importFuzzy,
      comments,
      _xcsKey: key,
      _xcsTargetLang: activeTargetLang,
      sentenceSegments: [{
        original: srcVal,
        translation: tgtVal,
        wordCountOriginal: countWords(srcVal),
        wordCountTranslation: countWords(tgtVal),
        isTranslated: tgtVal !== ''
      }]
    });
  }

  return entries;
}

/**
 * Reconstructs an Apple `.xcstrings` catalog into the original JSON structure,
 * preserving `version`, `sourceLanguage`, `comment`, `extractionState`, and
 * untouched locales verbatim.
 * @param {Array<Object>} entries
 * @param {string} originalContent
 * @param {string} [fallbackTargetLang='es']
 * @returns {string}
 */
export function reconstructXcstrings(entries, originalContent, fallbackTargetLang = 'es') {
  const catalog = originalContent ? JSON.parse(stripBom(originalContent)) : { sourceLanguage: 'en', version: '1.0', strings: {} };
  if (!catalog.strings || typeof catalog.strings !== 'object') catalog.strings = {};

  for (const entry of entries) {
    if (entry.isHeader || !entry._xcsKey) continue;
    const segs = entry.sentenceSegments || [];
    const hasTranslation = segs.some((s) => String(s.translation || '').trim() !== '');
    if (!hasTranslation) continue;

    const translated = joinSegmentTranslationsForExport(segs);
    const def = catalog.strings[entry._xcsKey];
    if (!def || typeof def !== 'object') continue;
    if (!def.localizations || typeof def.localizations !== 'object') def.localizations = {};

    const lang = entry._xcsTargetLang || fallbackTargetLang || 'es';
    if (!def.localizations[lang]) def.localizations[lang] = {};

    if (entry._xcsPluralQty) {
      if (!def.localizations[lang].variations) def.localizations[lang].variations = {};
      if (!def.localizations[lang].variations.plural) def.localizations[lang].variations.plural = {};
      def.localizations[lang].variations.plural[entry._xcsPluralQty] = {
        stringUnit: {
          state: 'translated',
          value: translated
        }
      };
    } else {
      def.localizations[lang].stringUnit = {
        state: 'translated',
        value: translated
      };
    }
  }

  return JSON.stringify(catalog, null, 2) + '\n';
}
