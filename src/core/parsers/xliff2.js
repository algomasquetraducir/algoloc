// src/core/parsers/xliff2.js
// OASIS XLIFF 2.0 / 2.1 parser with in-place skeleton-preserving export.
import { countWords } from '../utils/text.js';
import { escapeXmlAttr, escapeXmlText, stripBom, stripIllegalXmlChars } from '../utils/xml.js';
import { joinSegmentTranslationsForExport } from '../segmentation.js';
import { compileTokenPattern, XLIFF_TAG_PROFILE } from '../tags/tagProfiles.js';
import { parseXliff2LengthLimit } from '../lengthLimits.js';

export const XLIFF2_NS = 'urn:oasis:names:tc:xliff:document:2.0';

const PAIRED_2_TAGS = new Set(['pc', 'mrk']);
const ATOMIC_2_TAGS = new Set(['ph', 'sc', 'ec', 'sm', 'em']);

/**
 * Returns true when an `.xlf`/`.xliff` XML string is XLIFF 2.0 / 2.1.
 * @param {string} xml
 * @returns {boolean}
 */
export function isXliff2Content(xml) {
  const head = stripBom(xml).slice(0, 2000);
  if (/urn:oasis:names:tc:xliff:document:2\.\d/i.test(head)) return true;
  const openTagMatch = head.match(/<xliff\b[^>]*>/i);
  if (!openTagMatch) return false;
  return /\sversion\s*=\s*["']2\./i.test(openTagMatch[0]);
}

function serializeAttrs(el) {
  const parts = [];
  for (let i = 0; i < el.attributes.length; i++) {
    const a = el.attributes[i];
    parts.push(`${a.name}="${escapeXmlAttr(a.value)}"`);
  }
  return parts.length ? ` ${parts.join(' ')}` : '';
}

function serializeXliff2Inline(container) {
  if (!container) return '';
  let out = '';
  container.childNodes.forEach((node) => {
    if (node.nodeType === 3) {
      out += node.textContent ?? '';
      return;
    }
    if (node.nodeType !== 1) return;
    const name = node.localName || node.tagName;
    if (PAIRED_2_TAGS.has(name)) {
      out += `<${name}${serializeAttrs(node)}>${serializeXliff2Inline(node)}</${name}>`;
    } else if (ATOMIC_2_TAGS.has(name)) {
      out += `<${name}${serializeAttrs(node)}/>`;
    } else {
      out += serializeXliff2Inline(node);
    }
  });
  return out;
}

function parseTagAttrs(attrPart) {
  const attrs = {};
  if (!attrPart) return attrs;
  const re = /([\w:-]+)="([^"]*)"/g;
  let m;
  while ((m = re.exec(attrPart)) !== null) {
    attrs[m[1]] = m[2]
      .replace(/&quot;/g, '"')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&amp;/g, '&');
  }
  return attrs;
}

function deserializeXliff2Fragment(doc, ns, text) {
  const frag = doc.createDocumentFragment();
  if (!text) return frag;
  const pattern = compileTokenPattern(XLIFF_TAG_PROFILE);
  const source = stripIllegalXmlChars(text);
  const stack = [frag];
  let lastIndex = 0;
  let match;

  while ((match = pattern.exec(source)) !== null) {
    if (match.index > lastIndex) {
      stack[stack.length - 1].appendChild(doc.createTextNode(source.slice(lastIndex, match.index)));
    }
    const token = match[0];
    const openMatch = token.match(/^<([a-zA-Z][\w-]*)([^>]*?)(\/?)>$/);
    const closeMatch = token.match(/^<\/([a-zA-Z][\w-]*)>$/);
    if (closeMatch) {
      if (stack.length > 1) stack.pop();
    } else if (openMatch) {
      const name = openMatch[1];
      const selfClosing = openMatch[3] === '/';
      const el = ns ? doc.createElementNS(ns, name) : doc.createElement(name);
      Object.entries(parseTagAttrs(openMatch[2].trim())).forEach(([k, v]) => el.setAttribute(k, v));
      stack[stack.length - 1].appendChild(el);
      if (!selfClosing && PAIRED_2_TAGS.has(name)) stack.push(el);
    }
    lastIndex = match.index + token.length;
  }

  if (lastIndex < source.length) {
    stack[stack.length - 1].appendChild(doc.createTextNode(source.slice(lastIndex)));
  }
  return frag;
}

function findDirectChild(el, localName) {
  for (let i = 0; i < el.childNodes.length; i++) {
    const c = el.childNodes[i];
    if (c.nodeType === 1 && (c.localName || c.tagName) === localName) return c;
  }
  return null;
}

/**
 * Parses an XLIFF 2.0 / 2.1 document.
 * @param {string} xliffContent
 * @returns {{ entries: Array<Object>, sourceLang: string, targetLang: string, originalXml: string }}
 */
export function parseXliff2Content(xliffContent) {
  const cleanXml = stripBom(xliffContent);
  const xmlDoc = new DOMParser().parseFromString(cleanXml, 'application/xml');
  const root = xmlDoc.documentElement;
  const sourceLang = root?.getAttribute('srcLang') || 'en';
  const targetLang = root?.getAttribute('trgLang') || '';

  let units = xmlDoc.getElementsByTagNameNS(XLIFF2_NS, 'unit');
  const useNs = units.length > 0;
  if (!useNs) units = xmlDoc.getElementsByTagName('unit');

  const entries = [];

  for (let u = 0; u < units.length; u++) {
    const unit = units[u];
    const unitId = unit.getAttribute('id') || String(u + 1);

    let fileEl = unit.parentElement;
    while (fileEl && (fileEl.localName || fileEl.tagName) !== 'file') {
      fileEl = fileEl.parentElement;
    }
    const xliffFile = fileEl?.getAttribute('original') || fileEl?.getAttribute('id') || undefined;

    const notesEl = findDirectChild(unit, 'notes');
    const comments = [];
    if (notesEl) {
      for (let n = 0; n < notesEl.childNodes.length; n++) {
        const ch = notesEl.childNodes[n];
        if (ch.nodeType === 1 && (ch.localName || ch.tagName) === 'note') {
          const txt = (ch.textContent || '').trim();
          if (txt) comments.push(txt);
        }
      }
    }

    const segments = [];
    for (let s = 0; s < unit.childNodes.length; s++) {
      const ch = unit.childNodes[s];
      if (ch.nodeType === 1 && (ch.localName || ch.tagName) === 'segment') segments.push(ch);
    }

    for (let sIdx = 0; sIdx < segments.length; sIdx++) {
      const seg = segments[sIdx];
      const segId = seg.getAttribute('id') || '';
      const srcEl = findDirectChild(seg, 'source');
      const tgtEl = findDirectChild(seg, 'target');
      const sourceText = serializeXliff2Inline(srcEl).trim();
      const targetText = serializeXliff2Inline(tgtEl).trim();
      if (!sourceText) continue;

      const state = String(seg.getAttribute('state') || '').toLowerCase();
      const subState = String(seg.getAttribute('subState') || '').toLowerCase();
      const importFuzzy = Boolean(
        targetText && (state === 'initial' || /review|fuzzy|draft/.test(subState))
      );
      const lengthLimit = parseXliff2LengthLimit(unit, seg);

      entries.push({
        msgid: sourceText,
        msgstr: targetText,
        msgctxt: segId && segments.length > 1 ? `${unitId}#${segId}` : unitId,
        xliffFile,
        isHeader: false,
        importFuzzy,
        comments: comments.slice(),
        ...(lengthLimit ? { lengthLimit } : {}),
        sourceLang,
        targetLang,
        _xliff2UnitIndex: u,
        _xliff2SegIndex: sIdx,
        sentenceSegments: [{
          original: sourceText,
          translation: targetText,
          wordCountOriginal: countWords(sourceText),
          wordCountTranslation: countWords(targetText),
          isTranslated: targetText !== ''
        }]
      });
    }
  }

  return { entries, sourceLang, targetLang, originalXml: cleanXml };
}

/**
 * Chunked async variant of `parseXliff2Content` that yields periodically for large files.
 * @param {string} xliffContent
 * @param {{ signal?: AbortSignal, onProgress?: (info: { phase: string, current: number, total: number }) => void, chunkSize?: number }} [options]
 * @returns {Promise<{ entries: Array<Object>, sourceLang: string, targetLang: string, originalXml: string }>}
 */
export async function parseXliff2ContentAsync(xliffContent, options = {}) {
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
  const root = xmlDoc.documentElement;
  const sourceLang = root?.getAttribute('srcLang') || 'en';
  const targetLang = root?.getAttribute('trgLang') || '';

  let units = xmlDoc.getElementsByTagNameNS(XLIFF2_NS, 'unit');
  const useNs = units.length > 0;
  if (!useNs) units = xmlDoc.getElementsByTagName('unit');

  const entries = [];
  const total = units.length;

  for (let u = 0; u < total; u++) {
    if (u > 0 && u % chunkSize === 0) {
      if (onProgress) onProgress({ phase: 'parse', current: u, total });
      await yieldLoop();
      checkAbort();
    }
    const unit = units[u];
    const unitId = unit.getAttribute('id') || String(u + 1);

    let fileEl = unit.parentElement;
    while (fileEl && (fileEl.localName || fileEl.tagName) !== 'file') {
      fileEl = fileEl.parentElement;
    }
    const xliffFile = fileEl?.getAttribute('original') || fileEl?.getAttribute('id') || undefined;

    const notesEl = findDirectChild(unit, 'notes');
    const comments = [];
    if (notesEl) {
      for (let n = 0; n < notesEl.childNodes.length; n++) {
        const ch = notesEl.childNodes[n];
        if (ch.nodeType === 1 && (ch.localName || ch.tagName) === 'note') {
          const txt = (ch.textContent || '').trim();
          if (txt) comments.push(txt);
        }
      }
    }

    const segments = [];
    for (let s = 0; s < unit.childNodes.length; s++) {
      const ch = unit.childNodes[s];
      if (ch.nodeType === 1 && (ch.localName || ch.tagName) === 'segment') segments.push(ch);
    }

    for (let sIdx = 0; sIdx < segments.length; sIdx++) {
      const seg = segments[sIdx];
      const segId = seg.getAttribute('id') || '';
      const srcEl = findDirectChild(seg, 'source');
      const tgtEl = findDirectChild(seg, 'target');
      const sourceText = serializeXliff2Inline(srcEl).trim();
      const targetText = serializeXliff2Inline(tgtEl).trim();
      if (!sourceText) continue;

      const state = String(seg.getAttribute('state') || '').toLowerCase();
      const subState = String(seg.getAttribute('subState') || '').toLowerCase();
      const importFuzzy = Boolean(
        targetText && (state === 'initial' || /review|fuzzy|draft/.test(subState))
      );
      const lengthLimit = parseXliff2LengthLimit(unit, seg);

      entries.push({
        msgid: sourceText,
        msgstr: targetText,
        msgctxt: segId && segments.length > 1 ? `${unitId}#${segId}` : unitId,
        xliffFile,
        isHeader: false,
        importFuzzy,
        comments: comments.slice(),
        ...(lengthLimit ? { lengthLimit } : {}),
        sourceLang,
        targetLang,
        _xliff2UnitIndex: u,
        _xliff2SegIndex: sIdx,
        sentenceSegments: [{
          original: sourceText,
          translation: targetText,
          wordCountOriginal: countWords(sourceText),
          wordCountTranslation: countWords(targetText),
          isTranslated: targetText !== ''
        }]
      });
    }
  }

  return { entries, sourceLang, targetLang, originalXml: cleanXml };
}

/**
 * Reconstructs XLIFF 2.0 / 2.1 in place, preserving `<originalData>`, `<notes>`,
 * `<ignorable>`, `<skeleton>`, and all attributes verbatim.
 * @param {Array<Object>} entries
 * @param {string} sourceLang
 * @param {string} targetLang
 * @param {string} [originalXml='']
 * @returns {string}
 */
export function reconstructXliff2(entries, sourceLang, targetLang, originalXml = '') {
  if (originalXml) {
    const xmlDoc = new DOMParser().parseFromString(stripBom(originalXml), 'application/xml');
    if (xmlDoc.getElementsByTagName('parsererror').length === 0) {
      let unitNodes = xmlDoc.getElementsByTagNameNS(XLIFF2_NS, 'unit');
      const useNs = unitNodes.length > 0;
      if (!useNs) unitNodes = xmlDoc.getElementsByTagName('unit');
      const units = Array.from(unitNodes);
      const ns = useNs ? XLIFF2_NS : '';

      for (const entry of entries) {
        if (entry.isHeader) continue;
        const segs = entry.sentenceSegments || [];
        const hasTranslation = segs.some((s) => String(s.translation || '').trim() !== '');
        if (!hasTranslation) continue;

        const unit = units[entry._xliff2UnitIndex ?? 0];
        if (!unit) continue;
        const segNodes = [];
        for (let i = 0; i < unit.childNodes.length; i++) {
          const ch = unit.childNodes[i];
          if (ch.nodeType === 1 && (ch.localName || ch.tagName) === 'segment') segNodes.push(ch);
        }
        const seg = segNodes[entry._xliff2SegIndex ?? 0];
        if (!seg) continue;

        let tgtEl = findDirectChild(seg, 'target');
        const srcEl = findDirectChild(seg, 'source');
        if (!tgtEl) {
          tgtEl = ns ? xmlDoc.createElementNS(ns, 'target') : xmlDoc.createElement('target');
          if (srcEl?.nextSibling) seg.insertBefore(tgtEl, srcEl.nextSibling);
          else seg.appendChild(tgtEl);
        }
        const translated = joinSegmentTranslationsForExport(segs);
        while (tgtEl.firstChild) tgtEl.removeChild(tgtEl.firstChild);
        tgtEl.appendChild(deserializeXliff2Fragment(xmlDoc, ns, translated));
        if (!seg.getAttribute('state') || seg.getAttribute('state') === 'initial') {
          seg.setAttribute('state', 'translated');
        }
      }

      if (targetLang && !xmlDoc.documentElement.getAttribute('trgLang')) {
        xmlDoc.documentElement.setAttribute('trgLang', targetLang);
      }
      return `<?xml version="1.0" encoding="UTF-8"?>\n${new XMLSerializer().serializeToString(xmlDoc.documentElement)}\n`;
    }
  }

  let xml = `<?xml version="1.0" encoding="UTF-8"?>\n`;
  xml += `<xliff version="2.0" xmlns="${XLIFF2_NS}" srcLang="${escapeXmlAttr(sourceLang || 'en')}" trgLang="${escapeXmlAttr(targetLang || sourceLang || 'en')}">\n`;
  xml += `  <file id="f1">\n`;
  for (const entry of entries) {
    if (entry.isHeader) continue;
    const src = escapeXmlText(entry.msgid || '');
    const tgt = escapeXmlText(joinSegmentTranslationsForExport(entry.sentenceSegments || []) || entry.msgid || '');
    xml += `    <unit id="${escapeXmlAttr(entry.msgctxt || '')}">\n`;
    xml += `      <segment state="translated"><source>${src}</source><target>${tgt}</target></segment>\n`;
    xml += `    </unit>\n`;
  }
  xml += `  </file>\n</xliff>\n`;
  return xml;
}
