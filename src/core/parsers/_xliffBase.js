// src/core/parsers/_xliffBase.js
// Shared parsing and in-place skeleton-preserving reconstruction for XLIFF 1.2
// vendor formats (XLIFF, SDLXLIFF, MXLIFF, MQXLIFF, MQXLZ).
import { countWords } from '../utils/text.js';
import { getXliffFileElement, xliffFileLabelFromElement } from '../utils/entryMeta.js';
import { escapeXmlAttr, escapeXmlText, stripBom, stripIllegalXmlChars } from '../utils/xml.js';
import { joinSegmentOriginals, joinSegmentTranslationsForExport } from '../segmentation.js';
import {
  serializeXliffInlineContent,
  buildXliffSourceTagTable,
  deserializeXliffInlineFragment,
  inlineCanonicalToXml
} from '../tags/xliffInline.js';
import { parseXliffLengthLimit } from '../lengthLimits.js';

export const XLIFF_NS = 'urn:oasis:names:tc:xliff:document:1.2';

const FUZZY_TARGET_STATES = new Set([
  'needs-review-translation',
  'needs-review-l10n',
  'needs-review-adaptation',
  'needs-l10n',
  'needs-adaptation'
]);

/**
 * Reads canonical inline text from a <source>, <target>, or <mrk mtype="seg"> element.
 * @param {Element|null} el
 * @param {string} [ns]
 * @returns {string}
 */
function readInlineText(el, ns = XLIFF_NS) {
  if (!el) return '';
  return serializeXliffInlineContent(el, ns).trim();
}

/**
 * Finds the first direct child element matching `localName` (preferring `ns` when given).
 * Avoids descending into `<alt-trans>` or other nested elements.
 * @param {Element|null} parent
 * @param {string} localName
 * @param {string} [ns]
 * @returns {Element|null}
 */
function findDirectChild(parent, localName, ns = '') {
  if (!parent) return null;
  let fallback = null;
  for (let i = 0; i < parent.childNodes.length; i++) {
    const ch = parent.childNodes[i];
    if (ch.nodeType !== 1) continue;
    if ((ch.localName || ch.tagName) !== localName) continue;
    if (!ns || ch.namespaceURI === ns) return ch;
    if (!fallback) fallback = ch;
  }
  return fallback;
}

/**
 * Finds all direct child elements matching `localName` (preferring `ns` when given).
 * @param {Element|null} parent
 * @param {string} localName
 * @param {string} [ns]
 * @returns {Element[]}
 */
function findDirectChildren(parent, localName, ns = '') {
  if (!parent) return [];
  const exact = [];
  const fallback = [];
  for (let i = 0; i < parent.childNodes.length; i++) {
    const ch = parent.childNodes[i];
    if (ch.nodeType !== 1) continue;
    if ((ch.localName || ch.tagName) !== localName) continue;
    if (!ns || ch.namespaceURI === ns) exact.push(ch);
    else fallback.push(ch);
  }
  return exact.length > 0 ? exact : fallback;
}

/**
 * Finds direct/descendant `<mrk mtype="seg" mid="...">` elements inside `container`.
 * @param {Element|null} container
 * @returns {Element[]}
 */
function findSegMrkElements(container) {
  if (!container) return [];
  const all = container.getElementsByTagName('*');
  const out = [];
  for (let i = 0; i < all.length; i++) {
    const el = all[i];
    if ((el.localName || el.tagName) === 'mrk' && el.getAttribute('mtype') === 'seg' && el.getAttribute('mid')) {
      out.push(el);
    }
  }
  return out;
}

/**
 * Parses an XLIFF 1.2 document (with optional SDLXLIFF `<seg-source>`/`<mrk mtype="seg">`)
 * and returns entries plus `originalXml` for skeleton-preserving export.
 *
 * @param {string} xliffContent
 * @returns {{ entries: Array<Object>, sourceLang: string, targetLang: string, originalXml: string }}
 */
export function parseXliffBase(xliffContent) {
  const cleanXml = stripBom(xliffContent);
  const parser = new DOMParser();
  const xmlDoc = parser.parseFromString(cleanXml, 'application/xml');
  const entries = [];
  let transUnits = xmlDoc.getElementsByTagNameNS(XLIFF_NS, 'trans-unit');
  const useNs = transUnits.length > 0;
  if (!useNs) {
    transUnits = xmlDoc.getElementsByTagName('trans-unit');
  }

  let sourceLang = 'en';
  let targetLang = '';
  const rootFileEl = (useNs ? xmlDoc.getElementsByTagNameNS(XLIFF_NS, 'file')[0] : null)
    || xmlDoc.getElementsByTagName('file')[0];
  if (rootFileEl) {
    sourceLang = rootFileEl.getAttribute('source-language') || 'en';
    targetLang = rootFileEl.getAttribute('target-language') || '';
  }

  for (let i = 0; i < transUnits.length; i++) {
    const tu = transUnits[i];
    const id = tu.getAttribute('id') || String(i + 1);
    const tuNs = useNs ? XLIFF_NS : '';
    const sourceEl = findDirectChild(tu, 'source', tuNs);
    const segSourceEl = findDirectChild(tu, 'seg-source', tuNs);
    const targetEl = findDirectChild(tu, 'target', tuNs);

    const unitFileEl = getXliffFileElement(tu, XLIFF_NS) || (() => {
      let node = tu.parentElement;
      while (node) {
        if ((node.localName || node.tagName) === 'file') return node;
        node = node.parentElement;
      }
      return null;
    })();
    const xliffFile = xliffFileLabelFromElement(unitFileEl);
    const noteEls = findDirectChildren(tu, 'note', tuNs);
    const comments = [];
    for (let n = 0; n < noteEls.length; n++) {
      const noteText = String(noteEls[n]?.textContent || '').trim();
      if (noteText) comments.push(noteText);
    }
    const lengthLimit = parseXliffLengthLimit(tu);

    const segMrks = findSegMrkElements(segSourceEl);
    if (segMrks.length > 0) {
      const targetMrkByMid = new Map();
      for (const tMrk of findSegMrkElements(targetEl)) {
        targetMrkByMid.set(tMrk.getAttribute('mid'), tMrk);
      }
      const targetState = String(targetEl?.getAttribute('state') || '').toLowerCase();
      const approved = String(tu.getAttribute('approved') || '').toLowerCase();

      for (const sMrk of segMrks) {
        const mid = sMrk.getAttribute('mid') || '';
        const sourceText = readInlineText(sMrk, useNs ? XLIFF_NS : '');
        if (!sourceText) continue;
        const tMrk = targetMrkByMid.get(mid) || null;
        const targetText = readInlineText(tMrk, useNs ? XLIFF_NS : '');
        const importFuzzy = Boolean(
          targetText && (FUZZY_TARGET_STATES.has(targetState) || approved === 'no')
        );

        entries.push({
          msgid: sourceText,
          msgstr: targetText,
          msgctxt: `${id}#${mid}`,
          xliffFile,
          xliffSourceTagTable: buildXliffSourceTagTable(sMrk, XLIFF_NS),
          isHeader: false,
          importFuzzy,
          comments: comments.slice(),
          ...(lengthLimit ? { lengthLimit } : {}),
          sourceLang: unitFileEl?.getAttribute('source-language') || sourceLang,
          targetLang: unitFileEl?.getAttribute('target-language') || targetLang,
          _xliffUnitIndex: i,
          _xliffSegMid: mid,
          sentenceSegments: [{
            original: sourceText,
            translation: targetText,
            wordCountOriginal: countWords(sourceText),
            wordCountTranslation: countWords(targetText),
            isTranslated: targetText !== ''
          }]
        });
      }
      continue;
    }

    const sourceText = readInlineText(sourceEl);
    const targetText = readInlineText(targetEl);
    if (!sourceText) continue;

    const targetState = String(targetEl?.getAttribute('state') || '').toLowerCase();
    const approved = String(tu.getAttribute('approved') || '').toLowerCase();
    const importFuzzy = Boolean(
      targetText && (FUZZY_TARGET_STATES.has(targetState) || approved === 'no')
    );

    entries.push({
      msgid: sourceText,
      msgstr: targetText,
      msgctxt: id,
      xliffFile,
      xliffSourceTagTable: sourceEl ? buildXliffSourceTagTable(sourceEl, XLIFF_NS) : {},
      isHeader: false,
      importFuzzy,
      comments,
      ...(lengthLimit ? { lengthLimit } : {}),
      sourceLang: unitFileEl?.getAttribute('source-language') || sourceLang,
      targetLang: unitFileEl?.getAttribute('target-language') || targetLang,
      _xliffUnitIndex: i,
      sentenceSegments: [{
        original: sourceText,
        translation: targetText,
        wordCountOriginal: countWords(sourceText),
        wordCountTranslation: countWords(targetText),
        isTranslated: targetText !== ''
      }]
    });
  }

  return { entries, sourceLang, targetLang, originalXml: cleanXml };
}

/**
 * Chunked async variant of `parseXliffBase` that yields periodically so large
 * XLIFF / SDLXLIFF / MXLIFF / MQXLIFF files keep the UI responsive and cancellable.
 * Note: `DOMParser.parseFromString()` itself is synchronous; check file size upfront.
 * @param {string} xliffContent
 * @param {{ signal?: AbortSignal, onProgress?: (info: { phase: string, current: number, total: number }) => void, chunkSize?: number }} [options]
 * @returns {Promise<{ entries: Array<Object>, sourceLang: string, targetLang: string, originalXml: string }>}
 */
export async function parseXliffBaseAsync(xliffContent, options = {}) {
  const { signal, onProgress, chunkSize = 1500 } = options || {};
  const checkAbort = () => {
    if (signal?.aborted) {
      const err = new Error('Operation cancelled');
      err.name = 'AbortError';
      throw err;
    }
  };
  const yieldLoop = () => new Promise((resolve) => setTimeout(resolve, 0));

  checkAbort();
  const cleanXml = stripBom(xliffContent);
  const xmlDoc = new DOMParser().parseFromString(cleanXml, 'application/xml');
  checkAbort();

  const entries = [];
  let transUnits = xmlDoc.getElementsByTagNameNS(XLIFF_NS, 'trans-unit');
  const useNs = transUnits.length > 0;
  if (!useNs) transUnits = xmlDoc.getElementsByTagName('trans-unit');

  let sourceLang = 'en';
  let targetLang = '';
  const rootFileEl = (useNs ? xmlDoc.getElementsByTagNameNS(XLIFF_NS, 'file')[0] : null)
    || xmlDoc.getElementsByTagName('file')[0];
  if (rootFileEl) {
    sourceLang = rootFileEl.getAttribute('source-language') || 'en';
    targetLang = rootFileEl.getAttribute('target-language') || '';
  }

  const total = transUnits.length;
  for (let i = 0; i < total; i++) {
    if (i > 0 && i % chunkSize === 0) {
      if (onProgress) onProgress({ phase: 'parse', current: i, total });
      await yieldLoop();
      checkAbort();
    }
    const tu = transUnits[i];
    const id = tu.getAttribute('id') || String(i + 1);
    const tuNs = useNs ? XLIFF_NS : '';
    const sourceEl = findDirectChild(tu, 'source', tuNs);
    const segSourceEl = findDirectChild(tu, 'seg-source', tuNs);
    const targetEl = findDirectChild(tu, 'target', tuNs);
    const unitFileEl = getXliffFileElement(tu);
    const xliffFile = xliffFileLabelFromElement(unitFileEl);

    const noteEls = findDirectChildren(tu, 'note', tuNs);
    const comments = [];
    for (let n = 0; n < noteEls.length; n++) {
      const noteText = (noteEls[n].textContent || '').trim();
      if (noteText) comments.push(noteText);
    }
    const lengthLimit = parseXliffLengthLimit(tu, unitFileEl);

    const segSourceMrks = findSegMrkElements(segSourceEl);
    if (segSourceMrks.length > 0) {
      const targetMrkByMid = new Map();
      const targetMrks = findSegMrkElements(targetEl);
      for (let t = 0; t < targetMrks.length; t++) {
        targetMrkByMid.set(targetMrks[t].getAttribute('mid'), targetMrks[t]);
      }
      for (let s = 0; s < segSourceMrks.length; s++) {
        const sMrk = segSourceMrks[s];
        const mid = sMrk.getAttribute('mid');
        const tMrk = targetMrkByMid.get(mid) || null;
        const sourceText = readInlineText(sMrk);
        if (!sourceText) continue;
        const targetText = readInlineText(tMrk);
        const targetState = String(targetEl?.getAttribute('state') || '').toLowerCase();
        const approved = String(tu.getAttribute('approved') || '').toLowerCase();
        const importFuzzy = Boolean(
          targetText && (FUZZY_TARGET_STATES.has(targetState) || approved === 'no')
        );
        entries.push({
          msgid: sourceText,
          msgstr: targetText,
          msgctxt: `${id}#${mid}`,
          xliffFile,
          xliffSourceTagTable: buildXliffSourceTagTable(sMrk, XLIFF_NS),
          isHeader: false,
          importFuzzy,
          comments: comments.slice(),
          ...(lengthLimit ? { lengthLimit } : {}),
          sourceLang: unitFileEl?.getAttribute('source-language') || sourceLang,
          targetLang: unitFileEl?.getAttribute('target-language') || targetLang,
          _xliffUnitIndex: i,
          _xliffSegMid: mid,
          sentenceSegments: [{
            original: sourceText,
            translation: targetText,
            wordCountOriginal: countWords(sourceText),
            wordCountTranslation: countWords(targetText),
            isTranslated: targetText !== ''
          }]
        });
      }
      continue;
    }

    const sourceText = readInlineText(sourceEl);
    const targetText = readInlineText(targetEl);
    if (!sourceText) continue;

    const targetState = String(targetEl?.getAttribute('state') || '').toLowerCase();
    const approved = String(tu.getAttribute('approved') || '').toLowerCase();
    const importFuzzy = Boolean(
      targetText && (FUZZY_TARGET_STATES.has(targetState) || approved === 'no')
    );

    entries.push({
      msgid: sourceText,
      msgstr: targetText,
      msgctxt: id,
      xliffFile,
      xliffSourceTagTable: sourceEl ? buildXliffSourceTagTable(sourceEl, XLIFF_NS) : {},
      isHeader: false,
      importFuzzy,
      comments,
      ...(lengthLimit ? { lengthLimit } : {}),
      sourceLang: unitFileEl?.getAttribute('source-language') || sourceLang,
      targetLang: unitFileEl?.getAttribute('target-language') || targetLang,
      _xliffUnitIndex: i,
      sentenceSegments: [{
        original: sourceText,
        translation: targetText,
        wordCountOriginal: countWords(sourceText),
        wordCountTranslation: countWords(targetText),
        isTranslated: targetText !== ''
      }]
    });
  }

  return { entries, sourceLang, targetLang, originalXml: cleanXml };
}

/**
 * Patches `<target>` (and `<mrk mtype="seg" mid="...">` when present) in place
 * on the original XLIFF/SDLXLIFF/MXLIFF/MQXLIFF DOM so vendor skeletons,
 * `<sdl:seg-defs>`, `<seg-source>`, `<header>`, and proprietary attributes survive verbatim.
 * @param {Array<Object>} entries
 * @param {string} originalXml
 * @param {string} targetLang
 * @returns {string|null}
 */
function patchXliffInPlace(entries, originalXml, targetLang) {
  if (!originalXml) return null;
  const parser = new DOMParser();
  const xmlDoc = parser.parseFromString(stripBom(originalXml), 'application/xml');
  if (xmlDoc.getElementsByTagName('parsererror').length > 0) return null;

  let transUnitNodes = xmlDoc.getElementsByTagNameNS(XLIFF_NS, 'trans-unit');
  const useNs = transUnitNodes.length > 0;
  if (!useNs) {
    transUnitNodes = xmlDoc.getElementsByTagName('trans-unit');
  }
  // Snapshot once before mutating so live NodeList caches never re-walk the DOM O(N^2).
  const transUnits = Array.from(transUnitNodes);
  const ns = useNs ? XLIFF_NS : (xmlDoc.documentElement?.namespaceURI || XLIFF_NS);
  const tuNs = useNs ? XLIFF_NS : '';

  const byUnit = new Map();
  let sequentialCursor = 0;
  for (const entry of entries) {
    if (entry.isHeader) continue;
    const uIdx = Number.isInteger(entry._xliffUnitIndex) ? entry._xliffUnitIndex : sequentialCursor++;
    if (!byUnit.has(uIdx)) byUnit.set(uIdx, []);
    byUnit.get(uIdx).push(entry);
  }

  for (const [uIdx, unitEntries] of byUnit) {
    const tu = transUnits[uIdx];
    if (!tu) continue;

    let targetEl = findDirectChild(tu, 'target', tuNs);
    const sourceEl = findDirectChild(tu, 'source', tuNs);
    const segSourceEl = findDirectChild(tu, 'seg-source', tuNs);

    const hasSegmented = unitEntries.some((e) => e._xliffSegMid != null);
    if (hasSegmented) {
      if (!targetEl && segSourceEl) {
        targetEl = useNs ? xmlDoc.createElementNS(ns, 'target') : xmlDoc.createElement('target');
        for (const child of Array.from(segSourceEl.childNodes)) {
          targetEl.appendChild(child.cloneNode(true));
        }
        if (segSourceEl.nextSibling) tu.insertBefore(targetEl, segSourceEl.nextSibling);
        else tu.appendChild(targetEl);
      }
      if (!targetEl) continue;

      const targetMrkByMid = new Map();
      for (const tMrk of findSegMrkElements(targetEl)) {
        targetMrkByMid.set(tMrk.getAttribute('mid'), tMrk);
      }
      for (const entry of unitEntries) {
        const segs = entry.sentenceSegments || [];
        const hasTranslation = segs.some((s) => String(s.translation || '').trim() !== '');
        if (!hasTranslation) continue;
        const tMrk = targetMrkByMid.get(entry._xliffSegMid);
        if (!tMrk) continue;
        const translated = stripIllegalXmlChars(joinSegmentTranslationsForExport(segs));
        while (tMrk.firstChild) tMrk.removeChild(tMrk.firstChild);
        tMrk.appendChild(deserializeXliffInlineFragment(xmlDoc, ns, translated));
      }
      continue;
    }

    const entry = unitEntries[0];
    const segs = entry.sentenceSegments || [];
    const hasTranslation = segs.some((s) => String(s.translation || '').trim() !== '');
    if (!hasTranslation) continue;

    const translated = stripIllegalXmlChars(joinSegmentTranslationsForExport(segs));
    if (!targetEl) {
      targetEl = useNs ? xmlDoc.createElementNS(ns, 'target') : xmlDoc.createElement('target');
      const anchor = segSourceEl || sourceEl;
      if (anchor?.nextSibling) tu.insertBefore(targetEl, anchor.nextSibling);
      else tu.appendChild(targetEl);
    }
    while (targetEl.firstChild) targetEl.removeChild(targetEl.firstChild);
    targetEl.appendChild(deserializeXliffInlineFragment(xmlDoc, ns, translated));
    if (targetEl.getAttribute('state') && FUZZY_TARGET_STATES.has(targetEl.getAttribute('state').toLowerCase())) {
      targetEl.setAttribute('state', 'translated');
    }
  }

  if (targetLang) {
    const fileEls = useNs ? xmlDoc.getElementsByTagNameNS(XLIFF_NS, 'file') : xmlDoc.getElementsByTagName('file');
    for (let i = 0; i < fileEls.length; i++) {
      if (!fileEls[i].getAttribute('target-language')) {
        fileEls[i].setAttribute('target-language', targetLang);
      }
    }
  }

  const serialized = new XMLSerializer().serializeToString(xmlDoc.documentElement);
  return `<?xml version="1.0" encoding="UTF-8"?>\n${serialized}\n`;
}

/**
 * Reconstructs XLIFF 1.2 content — patching `originalXml` in place when provided
 * so vendor skeletons survive verbatim, or building clean XLIFF 1.2 from scratch.
 *
 * @param {Array<Object>} entries
 * @param {string} sourceLang
 * @param {string} targetLang
 * @param {string} [extraNamespaces='']
 * @param {string} [originalXml='']
 * @returns {string}
 */
export function reconstructXliffBase(entries, sourceLang, targetLang, extraNamespaces = '', originalXml = '') {
  if (originalXml) {
    const patched = patchXliffInPlace(entries, originalXml, targetLang);
    if (patched) return patched;
  }

  const nsAttr = extraNamespaces ? ` ${extraNamespaces}` : '';
  const groups = new Map();
  for (const entry of entries) {
    if (entry.isHeader) continue;
    const fileKey = entry.xliffFile || '';
    if (!groups.has(fileKey)) groups.set(fileKey, []);
    groups.get(fileKey).push(entry);
  }
  if (groups.size === 0) {
    groups.set('', []);
  }

  let xml = `<?xml version="1.0" encoding="UTF-8"?>\n`;
  xml += `<xliff version="1.2" xmlns="${XLIFF_NS}"${nsAttr}>\n`;

  for (const [fileOriginal, fileEntries] of groups) {
    const origAttr = fileOriginal ? ` original="${escapeXmlAttr(fileOriginal)}"` : '';
    xml += `  <file${origAttr} source-language="${escapeXmlAttr(sourceLang)}" target-language="${escapeXmlAttr(targetLang || sourceLang)}" datatype="plaintext">\n`;
    xml += `    <body>\n`;

    fileEntries.forEach(entry => {
      const id = entry.msgctxt || '';
      const source = joinSegmentOriginals(entry.sentenceSegments || []);
      const target = joinSegmentTranslationsForExport(entry.sentenceSegments || []);
      xml += `      <trans-unit id="${escapeXmlAttr(id)}">\n`;
      xml += `        <source>${inlineCanonicalToXml(source)}</source>\n`;
      xml += `        <target>${inlineCanonicalToXml(target || source)}</target>\n`;
      if (Array.isArray(entry.comments)) {
        for (const note of entry.comments) {
          if (note) xml += `        <note>${escapeXmlText(note)}</note>\n`;
        }
      }
      xml += `      </trans-unit>\n`;
    });

    xml += `    </body>\n`;
    xml += `  </file>\n`;
  }

  xml += `</xliff>\n`;
  return xml;
}
