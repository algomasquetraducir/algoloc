// src/core/parsers/androidXml.js
// Android strings.xml parser with in-place DOM reconstruction.
// Supports <string>, <string-array>, <plurals>, translatable="false" skipping,
// preceding XML comments, and Android escape sequences.
import { countWords } from '../utils/text.js';
import { joinSegmentTranslationsForExport } from '../segmentation.js';
import { stripBom, stripIllegalXmlChars } from '../utils/xml.js';

/**
 * Returns true when an `.xml` file looks like an Android `<resources>` file.
 * @param {string} content
 * @returns {boolean}
 */
export function isAndroidResourcesXml(content) {
  const head = stripBom(content).slice(0, 2000);
  return /<resources[\s>]/i.test(head);
}

function unescapeAndroid(raw) {
  return String(raw ?? '').replace(/\\(['"nt\\])/g, (_, ch) => {
    if (ch === 'n') return '\n';
    if (ch === 't') return '\t';
    return ch;
  });
}

function escapeAndroid(text) {
  return stripIllegalXmlChars(text)
    .replace(/\\/g, '\\\\')
    .replace(/'/g, "\\'")
    .replace(/"/g, '\\"')
    .replace(/\n/g, '\\n')
    .replace(/\t/g, '\\t');
}

function collectPrecedingComment(node) {
  let prev = node.previousSibling;
  while (prev) {
    if (prev.nodeType === 8) {
      const txt = (prev.nodeValue || '').trim();
      if (txt) return txt;
    } else if (prev.nodeType === 3 && !(prev.textContent || '').trim()) {
      prev = prev.previousSibling;
      continue;
    } else {
      break;
    }
    prev = prev.previousSibling;
  }
  return '';
}

function readNodeInnerText(el) {
  // Preserve inline XML elements like <xliff:g> or <b> verbatim while unescaping text nodes.
  let out = '';
  const serializer = new XMLSerializer();
  el.childNodes.forEach((child) => {
    if (child.nodeType === 3 || child.nodeType === 4) {
      out += child.textContent || '';
    } else if (child.nodeType === 1) {
      out += serializer.serializeToString(child);
    }
  });
  return unescapeAndroid(out).trim();
}

function writeNodeInnerContent(xmlDoc, el, text) {
  while (el.firstChild) el.removeChild(el.firstChild);
  const safe = stripIllegalXmlChars(text);
  if (/<[a-zA-Z][\w:-]*[\s/>]/.test(safe)) {
    const wrapped = `<_wrap>${safe.replace(/'/g, "\\'")}</_wrap>`;
    const parsed = new DOMParser().parseFromString(wrapped, 'application/xml');
    if (parsed.getElementsByTagName('parsererror').length === 0) {
      Array.from(parsed.documentElement.childNodes).forEach((child) => {
        el.appendChild(xmlDoc.importNode(child, true));
      });
      return;
    }
  }
  el.appendChild(xmlDoc.createTextNode(escapeAndroid(safe)));
}

/**
 * Parses an Android `strings.xml` resource file.
 * @param {string} content
 * @returns {Array<Object>}
 */
export function parseAndroidXmlContent(content) {
  const xmlDoc = new DOMParser().parseFromString(stripBom(content), 'application/xml');
  const root = xmlDoc.documentElement;
  if (!root || (root.localName || root.tagName).toLowerCase() !== 'resources') {
    return [];
  }

  const entries = [];
  let childIdx = 0;

  for (let i = 0; i < root.childNodes.length; i++) {
    const node = root.childNodes[i];
    if (node.nodeType !== 1) continue;
    const tag = (node.localName || node.tagName).toLowerCase();
    const myIdx = childIdx++;
    if (node.getAttribute('translatable') === 'false') continue;

    const name = node.getAttribute('name') || '';
    if (!name) continue;
    const comment = collectPrecedingComment(node);
    const baseComments = comment ? [comment] : [];

    if (tag === 'string') {
      const value = readNodeInnerText(node);
      if (!value) continue;
      entries.push({
        msgid: value,
        msgstr: '',
        msgctxt: name,
        isHeader: false,
        importFuzzy: false,
        comments: baseComments,
        _androidKind: 'string',
        _androidIdx: myIdx,
        sentenceSegments: [{
          original: value,
          translation: '',
          wordCountOriginal: countWords(value),
          wordCountTranslation: 0,
          isTranslated: false
        }]
      });
    } else if (tag === 'string-array') {
      const items = Array.from(node.childNodes).filter((c) => c.nodeType === 1 && (c.localName || c.tagName).toLowerCase() === 'item');
      items.forEach((item, itemIdx) => {
        const value = readNodeInnerText(item);
        if (!value) return;
        entries.push({
          msgid: value,
          msgstr: '',
          msgctxt: `${name}[${itemIdx}]`,
          isHeader: false,
          importFuzzy: false,
          comments: itemIdx === 0 ? baseComments : [],
          _androidKind: 'array',
          _androidIdx: myIdx,
          _androidItemIdx: itemIdx,
          sentenceSegments: [{
            original: value,
            translation: '',
            wordCountOriginal: countWords(value),
            wordCountTranslation: 0,
            isTranslated: false
          }]
        });
      });
    } else if (tag === 'plurals') {
      const items = Array.from(node.childNodes).filter((c) => c.nodeType === 1 && (c.localName || c.tagName).toLowerCase() === 'item');
      items.forEach((item, itemIdx) => {
        const qty = item.getAttribute('quantity') || String(itemIdx);
        const value = readNodeInnerText(item);
        if (!value) return;
        entries.push({
          msgid: value,
          msgstr: '',
          msgctxt: `${name} · ${qty}`,
          isHeader: false,
          importFuzzy: false,
          comments: itemIdx === 0 ? baseComments : [],
          _androidKind: 'plurals',
          _androidIdx: myIdx,
          _androidItemIdx: itemIdx,
          sentenceSegments: [{
            original: value,
            translation: '',
            wordCountOriginal: countWords(value),
            wordCountTranslation: 0,
            isTranslated: false,
            plural: true
          }]
        });
      });
    }
  }

  return entries;
}

/**
 * Reconstructs Android `strings.xml` in place, preserving namespaces,
 * comments, and `translatable="false"` entries verbatim.
 * @param {Array<Object>} entries
 * @param {string} originalXml
 * @returns {string}
 */
export function reconstructAndroidXml(entries, originalXml) {
  if (!originalXml) return originalXml || '';
  const xmlDoc = new DOMParser().parseFromString(stripBom(originalXml), 'application/xml');
  const root = xmlDoc.documentElement;
  if (!root || xmlDoc.getElementsByTagName('parsererror').length > 0) return originalXml;

  const elementChildren = Array.from(root.childNodes).filter((n) => n.nodeType === 1);

  for (const entry of entries) {
    if (entry.isHeader) continue;
    const segs = entry.sentenceSegments || [];
    const hasTranslation = segs.some((s) => String(s.translation || '').trim() !== '');
    if (!hasTranslation) continue;

    const targetEl = elementChildren[entry._androidIdx];
    if (!targetEl) continue;
    const translated = joinSegmentTranslationsForExport(segs);

    if (entry._androidKind === 'string') {
      writeNodeInnerContent(xmlDoc, targetEl, translated);
    } else if (entry._androidKind === 'array' || entry._androidKind === 'plurals') {
      const items = Array.from(targetEl.childNodes).filter((c) => c.nodeType === 1 && (c.localName || c.tagName).toLowerCase() === 'item');
      const itemEl = items[entry._androidItemIdx];
      if (itemEl) writeNodeInnerContent(xmlDoc, itemEl, translated);
    }
  }

  return `<?xml version="1.0" encoding="utf-8"?>\n${new XMLSerializer().serializeToString(root)}\n`;
}
