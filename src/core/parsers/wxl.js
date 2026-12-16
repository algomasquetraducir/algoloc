// src/core/parsers/wxl.js
import { countWords } from '../utils/text.js';

const WIX_NS = 'http://schemas.microsoft.com/wix/2006/localization';

/**
 * Parses the content of a .wxl (WiX localization) file and converts it
 * into AlgoLoc's internal state array.
 *
 * Each <String Id="..."> element becomes one entry. The Id attribute is
 * the entry's msgctxt; the inner text is the entry's msgid.
 *
 * @param {string} content - The full string content of the .wxl file.
 * @returns {Array<Object>} An array of translation entries.
 */
export function parseWxlContent(content) {
  const parser = new DOMParser();
  const xmlDoc = parser.parseFromString(content, 'application/xml');
  const stringElements = xmlDoc.getElementsByTagNameNS(WIX_NS, 'String');
  const entries = [];

  for (let i = 0; i < stringElements.length; i++) {
    const el = stringElements[i];
    const id = el.getAttribute('Id') || '';
    if (!id) continue;
    const text = el.textContent.trim();
    if (!text) continue;

    entries.push({
      msgid: text,
      msgstr: '',
      msgctxt: id,
      isHeader: false,
      importFuzzy: false,
      comments: [],
      sentenceSegments: [{
        original: text,
        translation: '',
        wordCountOriginal: countWords(text),
        wordCountTranslation: 0,
        isTranslated: false
      }]
    });
  }

  return entries;
}

/**
 * Reconstructs the string content of a .wxl file from the internal state array.
 * Preserves the WiX localization namespace and the optional Overridable
 * attribute (always emitted as Overridable="yes" to match WiX tooling
 * expectations).
 *
 * @param {Array<Object>} entries - The array of translation objects.
 * @returns {string} The fully reconstructed .wxl file content.
 */
export function reconstructWxl(entries) {
  let xml = `<?xml version="1.0" encoding="utf-8"?>\n`;
  xml += `<WixLocalization xmlns="${WIX_NS}" Culture="en-US">\n`;

  entries.forEach(entry => {
    if (entry.isHeader) return;
    const id = escapeXmlAttr(entry.msgctxt || '');
    if (!id) return;
    const value = (entry.sentenceSegments || []).map(s => s.translation || s.original).join('');
    xml += `  <String Id="${id}" Overridable="yes">${escapeXmlText(value)}</String>\n`;
  });

  xml += `</WixLocalization>\n`;
  return xml;
}

function escapeXmlText(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function escapeXmlAttr(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
