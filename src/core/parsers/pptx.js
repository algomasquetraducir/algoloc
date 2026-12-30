import JSZip from 'jszip';
import { joinSegmentTranslationsForExport } from '../segmentation.js';
import { canonicalToRuns, runsToCanonical } from './_officeRuns.js';
import { stripIllegalXmlChars } from '../utils/xml.js';

const DECLARATION = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const A_NS = 'http://schemas.openxmlformats.org/drawingml/2006/main';
const REL_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const NOTES_REL = `${REL_NS}/notesSlide`;

/**
 * @param {Document} doc
 * @param {string} localName
 * @returns {Element[]}
 */
function elementsByLocalName(doc, localName) {
  const all = doc.getElementsByTagName('*');
  /** @type {Element[]} */
  const out = [];
  for (let i = 0; i < all.length; i++) {
    if (all[i].localName === localName) out.push(all[i]);
  }
  return out;
}

/**
 * @param {string} fromPath
 * @param {string} target
 * @returns {string}
 */
function resolvePart(fromPath, target) {
  const clean = String(target || '').replace(/\\/g, '/');
  if (clean.startsWith('/')) return clean.replace(/^\/+/, '');
  const dir = fromPath.split('/').slice(0, -1);
  for (const part of clean.split('/')) {
    if (part === '' || part === '.') continue;
    if (part === '..') dir.pop();
    else dir.push(part);
  }
  return dir.join('/');
}

/**
 * @param {Element|null} rPr
 * @returns {{ bold: boolean, italic: boolean, underline: boolean, superscript: boolean }}
 */
function readDrawingRunProperties(rPr) {
  const formats = { bold: false, italic: false, underline: false, superscript: false };
  if (!rPr) return formats;
  const bold = rPr.getAttribute('b');
  const italic = rPr.getAttribute('i');
  const underline = rPr.getAttribute('u');
  const baseline = rPr.getAttribute('baseline');
  formats.bold = bold === '1' || bold === 'true';
  formats.italic = italic === '1' || italic === 'true';
  formats.underline = Boolean(underline && underline !== 'none');
  formats.superscript = baseline != null && baseline !== '' && Number(baseline) > 0;
  return formats;
}

/**
 * @param {Element} rPr
 * @param {{ bold?: boolean, italic?: boolean, underline?: boolean, superscript?: boolean }} run
 */
function writeDrawingRunProperties(rPr, run) {
  rPr.setAttribute('b', run.bold ? '1' : '0');
  rPr.setAttribute('i', run.italic ? '1' : '0');
  rPr.setAttribute('u', run.underline ? 'sng' : 'none');
  if (run.superscript) rPr.setAttribute('baseline', '30000');
  else rPr.removeAttribute('baseline');
}

/**
 * Text runs in one DrawingML paragraph. Fields (slide number, date) are left out.
 * @param {Element} paragraph
 * @returns {import('./_officeRuns.js').OfficeRun[]}
 */
function extractDrawingRuns(paragraph) {
  /** @type {import('./_officeRuns.js').OfficeRun[]} */
  const runs = [];
  for (let i = 0; i < paragraph.childNodes.length; i++) {
    const child = paragraph.childNodes[i];
    if (child.nodeType !== 1 || child.namespaceURI !== A_NS) continue;
    if (child.localName === 'br') {
      runs.push({ text: '\n' });
      continue;
    }
    if (child.localName !== 'r') continue;
    const rPr = child.getElementsByTagNameNS(A_NS, 'rPr')[0] || null;
    const tNodes = child.getElementsByTagNameNS(A_NS, 't');
    let text = '';
    for (let j = 0; j < tNodes.length; j++) text += tNodes[j].textContent || '';
    if (!text) continue;
    runs.push({ text, ...readDrawingRunProperties(rPr) });
  }
  return runs;
}

/**
 * @param {Element} paragraph
 * @returns {string}
 */
function drawingParagraphToCanonical(paragraph) {
  return runsToCanonical(extractDrawingRuns(paragraph));
}

/**
 * @param {Document} doc
 * @param {string} text
 * @param {import('./_officeRuns.js').OfficeRun} run
 * @param {Element|null} templateRPr
 * @returns {Element}
 */
function createDrawingRun(doc, text, run, templateRPr) {
  const r = doc.createElementNS(A_NS, 'a:r');
  const rPr = templateRPr ? templateRPr.cloneNode(true) : doc.createElementNS(A_NS, 'a:rPr');
  writeDrawingRunProperties(rPr, run);
  r.appendChild(rPr);
  const safeText = stripIllegalXmlChars(text);
  const t = doc.createElementNS(A_NS, 'a:t');
  if (/^\s|\s$|\s{2,}/.test(safeText)) {
    t.setAttributeNS('http://www.w3.org/XML/1998/namespace', 'xml:space', 'preserve');
  }
  t.textContent = safeText;
  r.appendChild(t);
  return r;
}

/**
 * Rewrites a:r / a:br from canonical text. Copies the first run's properties
 * so font size and typeface stay, then sets bold, italic, underline, and superscript.
 * @param {Element} paragraph
 * @param {string} canonical
 * @param {Document} doc
 */
function applyCanonicalToDrawingParagraph(paragraph, canonical, doc) {
  const existing = Array.from(paragraph.childNodes).filter(
    (child) => child.nodeType === 1 && child.namespaceURI === A_NS && child.localName === 'r'
  );
  const template = existing[0]?.getElementsByTagNameNS(A_NS, 'rPr')[0] || null;

  for (const child of Array.from(paragraph.childNodes)) {
    if (child.nodeType !== 1 || child.namespaceURI !== A_NS) continue;
    if (child.localName === 'r' || child.localName === 'br') paragraph.removeChild(child);
  }

  const flat = canonicalToRuns(canonical);
  const anchor = Array.from(paragraph.childNodes).find(
    (child) => child.nodeType === 1 && child.localName === 'endParaRPr'
  ) || null;

  for (const run of flat) {
    const pieces = String(run.text || '').split('\n');
    pieces.forEach((piece, index) => {
      if (index > 0) {
        paragraph.insertBefore(doc.createElementNS(A_NS, 'a:br'), anchor);
      }
      if (!piece) return;
      paragraph.insertBefore(createDrawingRun(doc, piece, run, template), anchor);
    });
  }
}

/**
 * @param {string} xml
 * @returns {Document}
 */
function parseXml(xml) {
  return new DOMParser().parseFromString(xml, 'application/xml');
}

/**
 * @param {Document} doc
 * @returns {string}
 */
function serializeXml(doc) {
  const xml = new XMLSerializer().serializeToString(doc);
  const body = xml.replace(/^\s*<\?xml[^?]*\?>\s*/i, '');
  return `${DECLARATION}\n${body}`;
}

/**
 * @param {string} canonical
 * @param {number} slideNumber
 * @param {boolean} notes
 * @param {string} path
 * @param {number} paraIndex
 */
function makeEntry(canonical, slideNumber, notes, path, paraIndex) {
  const text = canonical.trim();
  return {
    msgid: text,
    msgstr: '',
    isHeader: false,
    importFuzzy: false,
    comments: [],
    pptxSlide: slideNumber,
    pptxNotes: notes,
    pptxPath: path,
    pptxParaIndex: paraIndex,
    sentenceSegments: [{
      original: text,
      translation: '',
      wordCountOriginal: text.split(/\s+/).filter(Boolean).length,
      wordCountTranslation: 0,
      isTranslated: false
    }]
  };
}

/**
 * @param {Document} doc
 * @param {object[]} entries
 * @param {number} slideNumber
 * @param {boolean} notes
 * @param {string} path
 */
function collectParagraphs(doc, entries, slideNumber, notes, path) {
  const paragraphs = doc.getElementsByTagNameNS(A_NS, 'p');
  for (let i = 0; i < paragraphs.length; i++) {
    const canonical = drawingParagraphToCanonical(paragraphs[i]);
    if (!canonical.trim()) continue;
    entries.push(makeEntry(canonical, slideNumber, notes, path, i));
  }
}

/**
 * @param {JSZip} zip
 * @param {string} path
 * @returns {Promise<string|null>}
 */
async function readZipText(zip, path) {
  const file = zip.file(path);
  if (!file) return null;
  return file.async('string');
}

/**
 * @param {Document} relsDoc
 * @param {string} relId
 * @returns {Element|null}
 */
function findRelationship(relsDoc, relId) {
  const rels = elementsByLocalName(relsDoc, 'Relationship');
  for (const rel of rels) {
    if (rel.getAttribute('Id') === relId) return rel;
  }
  return null;
}

/**
 * @param {Document} relsDoc
 * @param {string} type
 * @returns {Element|null}
 */
function findRelationshipByType(relsDoc, type) {
  const rels = elementsByLocalName(relsDoc, 'Relationship');
  for (const rel of rels) {
    if (rel.getAttribute('Type') === type) return rel;
  }
  return null;
}

/**
 * Slide parts in presentation order. Masters, layouts, and charts are not listed.
 * @param {JSZip} zip
 * @returns {Promise<{ path: string, notesPath: string|null }[]>}
 */
async function listSlides(zip) {
  const presentationXml = await readZipText(zip, 'ppt/presentation.xml');
  const relsXml = await readZipText(zip, 'ppt/_rels/presentation.xml.rels');
  if (!presentationXml || !relsXml) return [];

  const presentation = parseXml(presentationXml);
  const rels = parseXml(relsXml);
  /** @type {{ path: string, notesPath: string|null }[]} */
  const slides = [];

  for (const sldId of elementsByLocalName(presentation, 'sldId')) {
    const relId = sldId.getAttributeNS(REL_NS, 'id') || sldId.getAttribute('r:id');
    if (!relId) continue;
    const rel = findRelationship(rels, relId);
    const target = rel?.getAttribute('Target');
    if (!target) continue;
    const path = resolvePart('ppt/presentation.xml', target);
    if (!path.startsWith('ppt/slides/')) continue;

    let notesPath = null;
    const slideRelsXml = await readZipText(zip, path.replace(/([^/]+)$/, '_rels/$1.rels'));
    if (slideRelsXml) {
      const notesRel = findRelationshipByType(parseXml(slideRelsXml), NOTES_REL);
      const notesTarget = notesRel?.getAttribute('Target');
      if (notesTarget) notesPath = resolvePart(path, notesTarget);
    }

    slides.push({ path, notesPath });
  }

  return slides;
}

/**
 * @param {ArrayBuffer} arrayBuffer
 * @returns {Promise<{ entries: object[], zip: JSZip }>}
 */
export async function parsePptxContent(arrayBuffer) {
  const zip = await JSZip.loadAsync(arrayBuffer);
  const slides = await listSlides(zip);
  /** @type {object[]} */
  const entries = [];

  for (let i = 0; i < slides.length; i++) {
    const slide = slides[i];
    const slideXml = await readZipText(zip, slide.path);
    if (slideXml) collectParagraphs(parseXml(slideXml), entries, i + 1, false, slide.path);

    if (!slide.notesPath) continue;
    const notesXml = await readZipText(zip, slide.notesPath);
    if (notesXml) collectParagraphs(parseXml(notesXml), entries, i + 1, true, slide.notesPath);
  }

  return { entries, zip };
}

/**
 * @param {object[]} entries
 * @param {JSZip} zip
 * @returns {Promise<Blob>}
 */
export async function reconstructPptx(entries, zip) {
  /** @type {Map<string, object[]>} */
  const byPath = new Map();
  for (const entry of entries || []) {
    if (!entry?.pptxPath || typeof entry.pptxParaIndex !== 'number') continue;
    const list = byPath.get(entry.pptxPath) || [];
    list.push(entry);
    byPath.set(entry.pptxPath, list);
  }

  for (const [path, pathEntries] of byPath) {
    const xml = await readZipText(zip, path);
    if (!xml) continue;
    const doc = parseXml(xml);
    const paragraphs = doc.getElementsByTagNameNS(A_NS, 'p');
    for (const entry of pathEntries) {
      const paragraph = paragraphs[entry.pptxParaIndex];
      if (!paragraph) continue;
      const wrote = (entry.sentenceSegments || []).some((segment) => String(segment.translation || '').trim() !== '');
      if (!wrote) continue;
      const translated = joinSegmentTranslationsForExport(entry.sentenceSegments).trim();
      if (!translated) continue;
      applyCanonicalToDrawingParagraph(paragraph, translated, doc);
    }
    zip.file(path, serializeXml(doc));
  }

  const buffer = await zip.generateAsync({
    type: 'arraybuffer',
    mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation'
  });
  return new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.presentationml.presentation'
  });
}

