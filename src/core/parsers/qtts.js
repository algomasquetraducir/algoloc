// src/core/parsers/qtts.js
import { countWords } from '../utils/text.js';

/**
 * Detects whether a string with a .ts extension looks like a Qt Linguist
 * translation source file rather than a TypeScript source file.
 *
 * @param {string} content - The first few hundred bytes of the file.
 * @returns {boolean} True if the content matches the Qt TS schema.
 */
export function isQtTranslationSource(content) {
  if (typeof content !== 'string') return false;
  // Quick check: file should start with <?xml and contain a <TS> root.
  // TypeScript files start with imports/keywords, never with XML.
  const head = content.slice(0, 2000);
  if (!/<\?xml/i.test(head)) return false;
  if (!/<TS[\s>]/i.test(head)) return false;
  return true;
}

/**
 * Parses the content of a Qt Linguist .ts (translation source) file and
 * converts it into AlgoLoc's internal state array.
 *
 * Each <message> element becomes one entry. The <source> text is the
 * msgid, the <translation> text is the msgstr. The <context><name>
 * value is prepended to the msgctxt so the same source string can
 * appear in different QObject classes without collision.
 *
 * @param {string} content - The full string content of the .ts file.
 * @returns {Array<Object>} An array of translation entries.
 */
export function parseQtTsContent(content) {
  const parser = new DOMParser();
  const xmlDoc = parser.parseFromString(content, 'application/xml');
  const messageElements = xmlDoc.getElementsByTagName('message');
  const entries = [];

  for (let i = 0; i < messageElements.length; i++) {
    const msg = messageElements[i];
    const sourceEl = msg.getElementsByTagName('source')[0];
    if (!sourceEl) continue;
    const sourceText = (sourceEl.textContent || '').trim();
    if (!sourceText) continue;

    const translationEl = msg.getElementsByTagName('translation')[0];
    const translationText = translationEl ? (translationEl.textContent || '').trim() : '';

    // Find the enclosing <context><name> to namespace the entry id.
    let contextName = '';
    let parent = msg.parentNode;
    while (parent) {
      if (parent.nodeType === 1 && parent.tagName === 'context') {
        const nameEl = parent.getElementsByTagName('name')[0];
        if (nameEl) contextName = (nameEl.textContent || '').trim();
        break;
      }
      parent = parent.parentNode;
    }

    // Gather <comment> elements as comments (developer hints).
    const commentEls = msg.getElementsByTagName('comment');
    const comments = [];
    for (let c = 0; c < commentEls.length; c++) {
      const t = (commentEls[c].textContent || '').trim();
      if (t) comments.push(t);
    }
    if (contextName) comments.unshift(`context: ${contextName}`);

    // Use an index in msgctxt so duplicate sources are still uniquely addressable.
    const entry = {
      msgid: sourceText,
      msgstr: translationText,
      msgctxt: contextName ? `${contextName}::${i}` : String(i),
      isHeader: false,
      importFuzzy: false,
      comments,
      sentenceSegments: [{
        original: sourceText,
        translation: translationText,
        wordCountOriginal: countWords(sourceText),
        wordCountTranslation: countWords(translationText),
        isTranslated: translationText !== ''
      }]
    };
    entries.push(entry);
  }

  return entries;
}

/**
 * Reconstructs the string content of a .ts file from the internal state
 * array. Re-emits the <context> wrappers and preserves the
 * (deprecated) <translationtype> + <source> + <translation> structure
 * expected by Qt's lupdate/lrelease.
 *
 * @param {Array<Object>} entries - The array of translation objects.
 * @returns {string} The fully reconstructed .ts file content.
 */
export function reconstructQtTs(entries) {
  // Group entries by their context name.
  const byContext = new Map();
  for (const entry of entries) {
    if (entry.isHeader) continue;
    const ct = (entry.msgctxt || '').split('::')[0] || '';
    if (!byContext.has(ct)) byContext.set(ct, []);
    byContext.get(ct).push(entry);
  }

  let xml = `<?xml version="1.0" encoding="utf-8"?>\n`;
  xml += `<!DOCTYPE TS>\n`;
  xml += `<TS version="2.1" language="en_US">\n`;

  for (const [ctxName, list] of byContext) {
    xml += `  <context>\n`;
    if (ctxName) xml += `    <name>${escapeXmlText(ctxName)}</name>\n`;
    for (const entry of list) {
      const source = entry.msgid || '';
      const translation = (entry.sentenceSegments || []).map(s => s.translation || '').join('').trim();
      const typeAttr = translation ? '' : ' type="unfinished"';
      xml += `    <message>\n`;
      xml += `      <location/>\n`;
      xml += `      <source>${escapeXmlText(source)}</source>\n`;
      xml += `      <translation${typeAttr}>${escapeXmlText(translation)}</translation>\n`;
      xml += `    </message>\n`;
    }
    xml += `  </context>\n`;
  }

  xml += `</TS>\n`;
  return xml;
}

function escapeXmlText(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}
