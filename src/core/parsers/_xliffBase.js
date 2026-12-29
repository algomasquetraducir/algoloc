// src/core/parsers/_xliffBase.js
// Shared parsing/reconstruction logic for XLIFF 1.2-based formats.
// The 4 vendor wrappers (sdlxliff, mxliff, mqxliff, plus the base xliff)
// all share the same XLIFF 1.2 schema; they differ only in the namespace
// and any vendor-specific attributes.
import { countWords } from '../utils/text.js';
import { getXliffFileElement, xliffFileLabelFromElement } from '../utils/entryMeta.js';
import { joinSegmentOriginals, joinSegmentTranslationsForExport } from '../segmentation.js';
import {
  serializeXliffInlineContent,
  buildXliffSourceTagTable,
  inlineCanonicalToXml
} from '../tags/xliffInline.js';

export const XLIFF_NS = 'urn:oasis:names:tc:xliff:document:1.2';

/**
 * Reads canonical inline text from a <source> or <target> element.
 * @param {Element|null} el
 * @returns {string}
 */
function readInlineText(el) {
  if (!el) return '';
  const text = serializeXliffInlineContent(el, XLIFF_NS);
  return text.trim();
}

/**
 * Parses an XLIFF 1.2 document (with optional vendor namespace bindings)
 * and returns the internal state array plus the source/target language codes.
 *
 * @param {string} xliffContent - The full string content of the XLIFF file.
 * @returns {{entries: Array<Object>, sourceLang: string, targetLang: string}}
 */
export function parseXliffBase(xliffContent) {
  const parser = new DOMParser();
  const xmlDoc = parser.parseFromString(xliffContent, 'application/xml');
  const entries = [];
  const transUnits = xmlDoc.getElementsByTagNameNS(XLIFF_NS, 'trans-unit');

  let sourceLang = 'en';
  let targetLang = '';
  const fileEl = xmlDoc.getElementsByTagNameNS(XLIFF_NS, 'file')[0];
  if (fileEl) {
    sourceLang = fileEl.getAttribute('source-language') || 'en';
    targetLang = fileEl.getAttribute('target-language') || '';
  }

  for (let i = 0; i < transUnits.length; i++) {
    const tu = transUnits[i];
    const id = tu.getAttribute('id') || String(i + 1);
    const sourceEl = tu.getElementsByTagNameNS(XLIFF_NS, 'source')[0];
    const targetEl = tu.getElementsByTagNameNS(XLIFF_NS, 'target')[0];
    const sourceText = readInlineText(sourceEl);
    const targetText = readInlineText(targetEl);
    if (!sourceText) continue;

    const fileEl = getXliffFileElement(tu, XLIFF_NS);
    const xliffFile = xliffFileLabelFromElement(fileEl);
    const noteEls = tu.getElementsByTagNameNS(XLIFF_NS, 'note');
    const comments = [];
    for (let n = 0; n < noteEls.length; n++) {
      const noteText = String(noteEls[n]?.textContent || '').trim();
      if (noteText) comments.push(noteText);
    }

    entries.push({
      msgid: sourceText,
      msgstr: targetText,
      msgctxt: id,
      xliffFile,
      xliffSourceTagTable: sourceEl ? buildXliffSourceTagTable(sourceEl, XLIFF_NS) : {},
      isHeader: false,
      importFuzzy: false,
      comments,
      sourceLang,
      targetLang,
      sentenceSegments: [{
        original: sourceText,
        translation: targetText,
        wordCountOriginal: countWords(sourceText),
        wordCountTranslation: countWords(targetText),
        isTranslated: targetText !== ''
      }]
    });
  }

  return { entries, sourceLang, targetLang };
}

/**
 * Reconstructs the string content of an XLIFF 1.2 file from the
 * internal state array. Vendor-specific XML namespace bindings can
 * be passed in `extraNamespaces` to be added to the root <xliff> tag.
 *
 * @param {Array<Object>} entries - The array of translation objects.
 * @param {string} sourceLang - The source language code.
 * @param {string} targetLang - The target language code.
 * @param {string} [extraNamespaces=''] - Additional namespace declarations
 *   (e.g. 'xmlns:sdl="http://sdl.com/FileTypes/SdlXliff/1.0"').
 * @returns {string} The fully reconstructed XLIFF file content.
 */
export function reconstructXliffBase(entries, sourceLang, targetLang, extraNamespaces = '') {
  const nsAttr = extraNamespaces ? ` ${extraNamespaces}` : '';
  let xml = `<?xml version="1.0" encoding="UTF-8"?>\n`;
  xml += `<xliff version="1.2" xmlns="${XLIFF_NS}"${nsAttr}>\n`;
  xml += `  <file source-language="${escapeAttr(sourceLang)}" target-language="${escapeAttr(targetLang || sourceLang)}" datatype="plaintext">\n`;
  xml += `    <body>\n`;

  entries.forEach(entry => {
    if (entry.isHeader) return;
    const id = entry.msgctxt || '';
    const source = joinSegmentOriginals(entry.sentenceSegments || []);
    const target = joinSegmentTranslationsForExport(entry.sentenceSegments || []);
    xml += `      <trans-unit id="${escapeAttr(id)}">\n`;
    xml += `        <source>${inlineCanonicalToXml(source)}</source>\n`;
    xml += `        <target>${inlineCanonicalToXml(target || source)}</target>\n`;
    xml += `      </trans-unit>\n`;
  });

  xml += `    </body>\n`;
  xml += `  </file>\n`;
  xml += `</xliff>\n`;
  return xml;
}

function escapeAttr(s) {
  return String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}
