// src/core/parsers/dita.js
// DITA (Darwin Information Typing Architecture) topic and map parser.
// Uses sequential order-based scanning so duplicate elements/attributes and
// nested containers map cleanly to exact source byte offsets without drift.
import { countWords } from '../utils/text.js';
import { joinSegmentTranslationsForExport } from '../segmentation.js';
import { escapeXmlAttr, escapeXmlText, stripBom } from '../utils/xml.js';

const DITA_NS = 'http://dita.oasis-open.org/architecture/2005/';

const TOPIC_TRANSLATABLE_ELEMENTS = new Set([
  'title', 'shortdesc', 'p', 'li', 'note', 'desc', 'cmd', 'step',
  'result', 'pre', 'abstract', 'sectiontitle', 'section', 'q', 'term'
]);
const TOPIC_TRANSLATABLE_ATTRS = new Set(['alt']);
const MAP_TRANSLATABLE_ELEMENTS = new Set(['title', 'shortdesc', 'desc']);
const MAP_TRANSLATABLE_ATTRS = ['navtitle', 'title'];

/**
 * Checks whether an element has any descendant whose localName is in `tagSet`.
 * @param {Element} el
 * @param {Set<string>} tagSet
 * @returns {boolean}
 */
function hasTranslatableDescendant(el, tagSet) {
  for (let i = 0; i < el.childNodes.length; i++) {
    const child = el.childNodes[i];
    if (child.nodeType !== 1) continue;
    const name = child.localName || child.tagName;
    if (tagSet.has(name) && (child.textContent || '').trim()) return true;
    if (hasTranslatableDescendant(child, tagSet)) return true;
  }
  return false;
}

/**
 * Scans XML source sequentially to locate every non-self-closing opening tag
 * (plus its inner range and attributes) in document order, skipping comments,
 * processing instructions, and CDATA sections.
 * @param {string} xml
 * @returns {Array<{ name: string, tagStart: number, tagEnd: number, innerStart: number, innerEnd: number, selfClosing: boolean, attrs: Array<{ name: string, valueStart: number, valueEnd: number }> }>}
 */
function scanXmlElements(xml) {
  const results = [];
  const stack = [];
  const len = xml.length;
  let i = 0;

  while (i < len) {
    const lt = xml.indexOf('<', i);
    if (lt === -1) break;

    if (xml.startsWith('<!--', lt)) {
      const end = xml.indexOf('-->', lt + 4);
      i = end === -1 ? len : end + 3;
      continue;
    }
    if (xml.startsWith('<![CDATA[', lt)) {
      const end = xml.indexOf(']]>', lt + 9);
      i = end === -1 ? len : end + 3;
      continue;
    }
    if (xml.startsWith('<?', lt)) {
      const end = xml.indexOf('?>', lt + 2);
      i = end === -1 ? len : end + 2;
      continue;
    }
    if (xml.startsWith('<!', lt)) {
      // Skip DOCTYPE / declarations (respecting brackets)
      let j = lt + 2;
      let bracketDepth = 0;
      while (j < len) {
        const ch = xml[j];
        if (ch === '[') bracketDepth++;
        else if (ch === ']') bracketDepth = Math.max(0, bracketDepth - 1);
        else if (ch === '>' && bracketDepth === 0) { j++; break; }
        j++;
      }
      i = j;
      continue;
    }

    // Closing tag
    if (xml[lt + 1] === '/') {
      const gt = xml.indexOf('>', lt + 2);
      if (gt === -1) break;
      const closeName = xml.slice(lt + 2, gt).trim();
      const closeLocal = closeName.includes(':') ? closeName.split(':')[1] : closeName;
      for (let s = stack.length - 1; s >= 0; s--) {
        if (stack[s].localName === closeLocal) {
          stack[s].innerEnd = lt;
          stack.splice(s);
          break;
        }
      }
      i = gt + 1;
      continue;
    }

    // Opening tag
    let j = lt + 1;
    while (j < len && !/[\s/>]/.test(xml[j])) j++;
    const rawName = xml.slice(lt + 1, j);
    const localName = rawName.includes(':') ? rawName.split(':')[1] : rawName;

    const attrs = [];
    let selfClosing = false;
    while (j < len) {
      while (j < len && /\s/.test(xml[j])) j++;
      if (j >= len) break;
      if (xml[j] === '/' && xml[j + 1] === '>') {
        selfClosing = true;
        j += 2;
        break;
      }
      if (xml[j] === '>') {
        j += 1;
        break;
      }
      // Attribute name
      const attrNameStart = j;
      while (j < len && !/[\s=/>]/.test(xml[j])) j++;
      const attrName = xml.slice(attrNameStart, j);
      while (j < len && /\s/.test(xml[j])) j++;
      if (xml[j] !== '=') continue;
      j++;
      while (j < len && /\s/.test(xml[j])) j++;
      const quote = xml[j];
      if (quote === '"' || quote === "'") {
        const valueStart = j + 1;
        const valueEnd = xml.indexOf(quote, valueStart);
        if (valueEnd === -1) { j = len; break; }
        attrs.push({ name: attrName, valueStart, valueEnd });
        j = valueEnd + 1;
      } else {
        const valueStart = j;
        while (j < len && !/[\s/>]/.test(xml[j])) j++;
        attrs.push({ name: attrName, valueStart, valueEnd: j });
      }
    }

    const rec = {
      name: rawName,
      localName,
      tagStart: lt,
      tagEnd: j,
      innerStart: j,
      innerEnd: -1,
      selfClosing,
      attrs
    };
    results.push(rec);
    if (!selfClosing) stack.push(rec);
    i = j;
  }

  return results;
}

/**
 * Shared DITA topic / map extractor using order-aligned DOM + source scan.
 * @param {string} rawContent
 * @param {{ elements: Set<string>, attrs: string[] }} spec
 * @returns {Array<Object>}
 */
function parseDitaCommon(rawContent, spec) {
  const content = stripBom(rawContent);
  const parser = new DOMParser();
  const xmlDoc = parser.parseFromString(content, 'application/xml');
  if (!xmlDoc.documentElement) return [];

  const scanned = scanXmlElements(content);
  const domElements = [];
  const walk = (node) => {
    if (node.nodeType === 1) {
      domElements.push(node);
    }
    for (let i = 0; i < node.childNodes.length; i++) walk(node.childNodes[i]);
  };
  walk(xmlDoc.documentElement);

  const entries = [];
  const pairCount = Math.min(domElements.length, scanned.length);

  for (let i = 0; i < pairCount; i++) {
    const el = domElements[i];
    const loc = scanned[i];
    const inNs = el.namespaceURI === DITA_NS || !el.namespaceURI;
    if (!inNs) continue;
    const localName = el.localName || el.tagName;
    if (!spec.elements.has(localName)) continue;
    if (loc.selfClosing || loc.innerEnd < loc.innerStart) continue;
    // Skip container elements (e.g. <section>, <step>) when children already hold translatable text.
    if (hasTranslatableDescendant(el, spec.elements)) continue;

    const text = (el.textContent || '').trim();
    if (!text) continue;

    entries.push({
      msgid: text,
      msgstr: '',
      msgctxt: `${localName}_${i}`,
      isHeader: false,
      importFuzzy: false,
      comments: [],
      _ditaStart: loc.innerStart,
      _ditaEnd: loc.innerEnd,
      _ditaKind: 'element',
      _ditaLocalName: localName,
      sentenceSegments: [{
        original: text,
        translation: '',
        wordCountOriginal: countWords(text),
        wordCountTranslation: 0,
        isTranslated: false
      }]
    });
  }

  for (let i = 0; i < pairCount; i++) {
    const el = domElements[i];
    const loc = scanned[i];
    const inNs = el.namespaceURI === DITA_NS || !el.namespaceURI;
    if (!inNs) continue;
    for (const attr of spec.attrs) {
      if (!el.hasAttribute(attr)) continue;
      const attrVal = (el.getAttribute(attr) || '').trim();
      if (!attrVal) continue;
      const attrLoc = loc.attrs.find((a) => a.name === attr);
      if (!attrLoc) continue;

      entries.push({
        msgid: attrVal,
        msgstr: '',
        msgctxt: `${el.localName}_${attr}_${i}`,
        isHeader: false,
        importFuzzy: false,
        comments: [],
        _ditaStart: attrLoc.valueStart,
        _ditaEnd: attrLoc.valueEnd,
        _ditaKind: 'attribute',
        _ditaLocalName: el.localName,
        _ditaAttr: attr,
        sentenceSegments: [{
          original: attrVal,
          translation: '',
          wordCountOriginal: countWords(attrVal),
          wordCountTranslation: 0,
          isTranslated: false
        }]
      });
    }
  }

  return entries;
}

/**
 * Parses the content of a .dita file and returns AlgoLoc's internal state array.
 * @param {string} content - The full DITA XML text.
 * @returns {Array<Object>}
 */
export function parseDitaContent(content) {
  return parseDitaCommon(content, {
    elements: TOPIC_TRANSLATABLE_ELEMENTS,
    attrs: [...TOPIC_TRANSLATABLE_ATTRS]
  });
}

/**
 * Parses a DITA map (.ditamap) file. Extracts translatable elements plus
 * @navtitle and @title attributes on <topicref> and <map> elements.
 * @param {string} content
 * @returns {Array<Object>}
 */
export function parseDitamapContent(content) {
  return parseDitaCommon(content, {
    elements: MAP_TRANSLATABLE_ELEMENTS,
    attrs: MAP_TRANSLATABLE_ATTRS
  });
}

/**
 * Reconstructs the DITA / ditamap string from the internal state array.
 * Substitutes translations back at the recorded byte offsets (descending order).
 * @param {Array<Object>} entries
 * @param {string} originalContent
 * @returns {string}
 */
export function reconstructDita(entries, originalContent) {
  if (!originalContent) return originalContent || '';
  if (entries.length === 0) return originalContent;

  const hasBom = originalContent.charCodeAt(0) === 0xFEFF;
  let result = stripBom(originalContent);

  // Sort entries by start descending so substitutions don't shift later offsets.
  const sorted = entries
    .filter(e => !e.isHeader && typeof e._ditaStart === 'number' && typeof e._ditaEnd === 'number')
    .slice()
    .sort((a, b) => b._ditaStart - a._ditaStart);

  for (const entry of sorted) {
    const hasTranslation = (entry.sentenceSegments || []).some((s) => String(s.translation || '').trim() !== '');
    if (!hasTranslation) continue;
    const translation = joinSegmentTranslationsForExport(entry.sentenceSegments || []).trim();
    if (!translation) continue;
    const escaped = entry._ditaKind === 'attribute'
      ? escapeXmlAttr(translation)
      : escapeXmlText(translation);
    result = result.substring(0, entry._ditaStart) + escaped + result.substring(entry._ditaEnd);
  }
  return hasBom ? '\uFEFF' + result : result;
}
