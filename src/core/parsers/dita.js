// src/core/parsers/dita.js
// DITA (Darwin Information Typing Architecture) topic parser.
//
// A .dita file is an XML topic (concept, task, reference, or generic
// topic) under the OASIS DITA namespace. Translatable text lives in
// <title>, <shortdesc>, <p>, <li>, <note>, <desc>, <cmd> and similar
// inline elements. The most common translatable attribute is @alt
// (used in <image> elements).
//
// We do a translation-only pass: walk the translatable elements, store
// each as an entry with its byte offsets, and on save substitute the
// translation back at the same offsets (descending order to avoid
// shifting later offsets).
//
// .ditamap files are a separate format: they are maps of <topicref>
// elements pointing to .dita topics. We extract the @navtitle and
// @title attributes as translatable entries, leaving the rest alone.
import { countWords } from '../utils/text.js';

const DITA_NS = 'http://dita.oasis-open.org/architecture/2005/';

/**
 * Parses the content of a .dita file and returns AlgoLoc's internal
 * state array.
 *
 * @param {string} content - The full DITA XML text.
 * @returns {Array<Object>}
 */
export function parseDitaContent(content) {
  const parser = new DOMParser();
  const xmlDoc = parser.parseFromString(content, 'application/xml');
  const entries = [];

  // Translatable element local names.
  const TRANSLATABLE_ELEMENTS = new Set([
    'title', 'shortdesc', 'p', 'li', 'note', 'desc', 'cmd', 'step',
    'result', 'pre', 'abstract', 'sectiontitle', 'section', 'q', 'term'
  ]);
  // Translatable attribute local names.
  const TRANSLATABLE_ATTRS = new Set(['alt']);

  // Walk all elements; the default namespace (xmlns="...") puts every
  // element in the DITA namespace, so we filter by namespace URI.
  // We use a manual tree walk instead of getElementsByTagNameNS('*', '*')
  // for compatibility with jsdom and older DOM implementations where
  // the wildcard can return an empty NodeList.
  const candidates = [];
  const walk = (node) => {
    if (node.nodeType === 1) {
      const localName = node.localName || node.tagName;
      // Accept any element in the DITA namespace, OR any element whose
      // local name matches a translatable element name (covers cases where
      // the parser didn't attach the namespace URI).
      if (node.namespaceURI === DITA_NS || !node.namespaceURI) {
        candidates.push(node);
      }
    }
    for (let i = 0; i < node.childNodes.length; i++) walk(node.childNodes[i]);
  };
  if (xmlDoc.documentElement) walk(xmlDoc.documentElement);

  for (let i = 0; i < candidates.length; i++) {
    const el = candidates[i];
    const localName = el.localName || el.tagName;
    if (!TRANSLATABLE_ELEMENTS.has(localName)) continue;

    const text = (el.textContent || '').trim();
    if (!text) continue;

    // Compute the position of the element's inner text in the source.
    // We use a per-element offset tag so the reconstructor can find it.
    const start = findElementInnerTextStart(content, el);
    if (start === -1) continue;
    const end = findElementInnerTextEnd(content, el);

    entries.push({
      msgid: text,
      msgstr: '',
      msgctxt: `${localName}_${i}`,
      isHeader: false,
      importFuzzy: false,
      comments: [],
      _ditaStart: start,
      _ditaEnd: end,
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

  // Walk all elements for translatable attributes.
  for (let i = 0; i < candidates.length; i++) {
    const el = candidates[i];
    for (const attr of TRANSLATABLE_ATTRS) {
      if (!el.hasAttribute(attr)) continue;
      const attrVal = el.getAttribute(attr).trim();
      if (!attrVal) continue;
      const attrStart = findAttributeStart(content, el, attr);
      const attrEnd = attrStart + attrVal.length;
      entries.push({
        msgid: attrVal,
        msgstr: '',
        msgctxt: `${el.localName}_attr_${attr}_${i}`,
        isHeader: false,
        importFuzzy: false,
        comments: [],
        _ditaStart: attrStart,
        _ditaEnd: attrEnd,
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
 * Parses a DITA map (.ditamap) file. Extracts @navtitle and @title
 * attributes from <topicref> and <map> elements as translatable.
 *
 * @param {string} content
 * @returns {Array<Object>}
 */
export function parseDitamapContent(content) {
  const parser = new DOMParser();
  const xmlDoc = parser.parseFromString(content, 'application/xml');
  const entries = [];

  // DITA maps share the DITA namespace with topics. We extract both
  // translatable element text (e.g. <title> inside <map>) AND
  // translatable attributes (navtitle, title on <topicref>).
  const candidates = [];
  const walk = (node) => {
    if (node.nodeType === 1) {
      if (node.namespaceURI === DITA_NS || !node.namespaceURI) {
        candidates.push(node);
      }
    }
    for (let i = 0; i < node.childNodes.length; i++) walk(node.childNodes[i]);
  };
  if (xmlDoc.documentElement) walk(xmlDoc.documentElement);

  const ELEMENT_TRANSLATABLE = new Set(['title', 'shortdesc', 'desc']);

  for (let i = 0; i < candidates.length; i++) {
    const el = candidates[i];
    const localName = el.localName || el.tagName;

    // Element text (e.g. <title>My Map</title>).
    if (ELEMENT_TRANSLATABLE.has(localName)) {
      const text = (el.textContent || '').trim();
      if (text) {
        const start = findElementInnerTextStart(content, el);
        if (start !== -1) {
          const end = findElementInnerTextEnd(content, el);
          entries.push({
            msgid: text,
            msgstr: '',
            msgctxt: `${localName}_${i}`,
            isHeader: false,
            importFuzzy: false,
            comments: [],
            _ditaStart: start,
            _ditaEnd: end,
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
      }
    }

    // Attributes (e.g. navtitle="Chapter 1" on a topicref).
    for (const attr of ['navtitle', 'title']) {
      if (!el.hasAttribute(attr)) continue;
      const attrVal = el.getAttribute(attr).trim();
      if (!attrVal) continue;
      const attrStart = findAttributeStart(content, el, attr);
      if (attrStart === -1) continue;
      const attrEnd = attrStart + attrVal.length;
      entries.push({
        msgid: attrVal,
        msgstr: '',
        msgctxt: `${el.localName}_${attr}_${i}`,
        isHeader: false,
        importFuzzy: false,
        comments: [],
        _ditaStart: attrStart,
        _ditaEnd: attrEnd,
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
 * Reconstructs the DITA / ditamap string from the internal state array.
 * Substitutes translations back at the recorded byte offsets.
 *
 * @param {Array<Object>} entries
 * @param {string} originalContent
 * @returns {string}
 */
export function reconstructDita(entries, originalContent) {
  if (!originalContent) return originalContent || '';
  if (entries.length === 0) return originalContent;

  // Sort entries by start descending so substitutions don't shift later offsets.
  const sorted = entries
    .filter(e => !e.isHeader && typeof e._ditaStart === 'number' && typeof e._ditaEnd === 'number')
    .slice()
    .sort((a, b) => b._ditaStart - a._ditaStart);

  let result = originalContent;
  for (const entry of sorted) {
    const translation = (entry.sentenceSegments || []).map(s => s.translation || '').join('').trim();
    if (!translation) continue;
    const escaped = escapeXmlText(translation);
    result = result.substring(0, entry._ditaStart) + escaped + result.substring(entry._ditaEnd);
  }
  return result;
}

/**
 * Finds the absolute byte offset of the start of an element's inner
 * text in the source XML string. Walks the source text looking for the
 * element's opening tag (with attributes) and returns the position
 * just after the closing '>'.
 */
function findElementInnerTextStart(xml, el) {
  // Build the open tag manually from the element's actual attributes,
  // excluding any namespace declarations (xmlns*). The XMLSerializer
  // re-emits xmlns on every element, which doesn't match the source XML
  // (where xmlns is only on the root).
  const attrs = [];
  for (const attr of el.attributes) {
    if (attr.name === 'xmlns' || attr.name.startsWith('xmlns:')) continue;
    attrs.push(`${attr.name}="${attr.value}"`);
  }
  const openTagText = `<${el.localName}${attrs.length ? ' ' + attrs.join(' ') : ''}>`;
  const idx = xml.indexOf(openTagText);
  if (idx === -1) return -1;
  return idx + openTagText.length;
}

function findElementInnerTextEnd(xml, el) {
  const start = findElementInnerTextStart(xml, el);
  if (start === -1) return -1;
  // Find the matching closing tag.
  const closeRegex = new RegExp(`</${el.localName}\\s*>`);
  const m = xml.substring(start).match(closeRegex);
  if (!m) return -1;
  return start + m.index;
}

function findAttributeStart(xml, el, attr) {
  // Build the open tag manually so we can search the source XML for it
  // without xmlns pollution.
  const attrs = [];
  for (const a of el.attributes) {
    if (a.name === 'xmlns' || a.name.startsWith('xmlns:')) continue;
    attrs.push({ name: a.name, value: a.value });
  }
  const openTag = `<${el.localName}`;
  const idx = xml.indexOf(openTag);
  if (idx === -1) return -1;
  // Find the closing '>' of the open tag.
  const tagEnd = xml.indexOf('>', idx);
  if (tagEnd === -1) return -1;
  const tagText = xml.substring(idx, tagEnd + 1);
  // Look for the attribute value.
  const attrRegex = new RegExp(`\\b${attr}\\s*=\\s*"([^"]*)"`);
  const m = tagText.match(attrRegex);
  if (!m) return -1;
  // The value starts at the position of the value inside the source.
  const valuePosInTag = m.index + m[0].indexOf(m[1]);
  return idx + valuePosInTag;
}

function escapeXmlText(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}
