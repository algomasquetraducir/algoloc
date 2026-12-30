// src/core/parsers/wxl.js
import { countWords } from '../utils/text.js';
import { joinSegmentTranslationsForExport } from '../segmentation.js';
import { escapeXmlAttr, escapeXmlText, stripBom } from '../utils/xml.js';

const WIX_V3_NS = 'http://schemas.microsoft.com/wix/2006/localization';
const WIX_V4_NS = 'http://wixtoolset.org/schemas/v4/wxl';

/**
 * Parses the content of a .wxl (WiX v3 or v4 localization) file.
 * Preserves root namespace and `Culture` attribute on reconstruct.
 * @param {string} content
 * @returns {Array<Object>}
 */
export function parseWxlContent(content) {
  const parser = new DOMParser();
  const xmlDoc = parser.parseFromString(stripBom(content), 'application/xml');
  const root = xmlDoc.documentElement;
  const rootNs = root?.namespaceURI || WIX_V3_NS;
  const culture = root?.getAttribute('Culture') || 'en-US';

  let stringElements = xmlDoc.getElementsByTagNameNS(WIX_V3_NS, 'String');
  if (stringElements.length === 0) {
    stringElements = xmlDoc.getElementsByTagNameNS(WIX_V4_NS, 'String');
  }
  if (stringElements.length === 0) {
    stringElements = xmlDoc.getElementsByTagName('String');
  }

  const entries = [];

  for (let i = 0; i < stringElements.length; i++) {
    const el = stringElements[i];
    const id = el.getAttribute('Id') || '';
    if (!id) continue;
    const text = (el.textContent || '').trim();
    if (!text) continue;

    entries.push({
      msgid: text,
      msgstr: '',
      msgctxt: id,
      isHeader: false,
      importFuzzy: false,
      comments: [],
      _wxlNs: rootNs,
      _wxlCulture: culture,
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
 * Reconstructs a .wxl file preserving the original WiX namespace and Culture.
 * @param {Array<Object>} entries
 * @returns {string}
 */
export function reconstructWxl(entries) {
  const firstMeta = (entries || []).find((e) => e && !e.isHeader && (e._wxlNs || e._wxlCulture));
  const ns = firstMeta?._wxlNs || WIX_V3_NS;
  const culture = firstMeta?._wxlCulture || 'en-US';

  let xml = `<?xml version="1.0" encoding="utf-8"?>\n`;
  xml += `<WixLocalization xmlns="${escapeXmlAttr(ns)}" Culture="${escapeXmlAttr(culture)}">\n`;

  entries.forEach(entry => {
    if (entry.isHeader) return;
    const id = escapeXmlAttr(entry.msgctxt || '');
    if (!id) return;
    const segs = entry.sentenceSegments || [];
    const hasTranslation = segs.some(s => String(s.translation || '').trim() !== '');
    const value = hasTranslation ? joinSegmentTranslationsForExport(segs) : (entry.msgid ?? '');
    xml += `  <String Id="${id}" Overridable="yes">${escapeXmlText(value)}</String>\n`;
  });

  xml += `</WixLocalization>\n`;
  return xml;
}
