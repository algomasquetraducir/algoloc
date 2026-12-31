import JSZip from 'jszip';
import {
  applyCanonicalToXlsxContainer,
  xlsxContainerToCanonical
} from './_officeRuns.js';
import { joinSegmentTranslations, joinSegmentTranslationsForExport } from '../segmentation.js';
import {
  buildColumnEntries,
  needsColumnSetup,
  parseCellRef
} from '../spreadsheetColumns.js';

const SS_NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';

function sortSheetPaths(paths) {
  return paths.sort((a, b) => {
    const na = Number(a.match(/sheet(\d+)\.xml$/)?.[1] || 0);
    const nb = Number(b.match(/sheet(\d+)\.xml$/)?.[1] || 0);
    if (na !== nb) return na - nb;
    return a.localeCompare(b);
  });
}

function makeEntry(text, source, cellRef) {
  return {
    msgid: text,
    msgstr: '',
    isHeader: false,
    importFuzzy: false,
    comments: [],
    source,
    cellRef,
    sentenceSegments: [{
      original: text,
      translation: '',
      wordCountOriginal: text.split(/\s+/).filter(Boolean).length,
      wordCountTranslation: 0,
      isTranslated: false
    }]
  };
}

export function parseXlsxContent(arrayBuffer) {
  const zip = new JSZip();
  return zip.loadAsync(arrayBuffer).then(async () => {
    const entries = [];
    const ssFile = zip.file('xl/sharedStrings.xml');
    let ssXmlStr = '';

    if (ssFile) {
      ssXmlStr = await ssFile.async('string');
      const parser = new DOMParser();
      const xmlDoc = parser.parseFromString(ssXmlStr, 'application/xml');
      const siNodes = xmlDoc.getElementsByTagNameNS(SS_NS, 'si');
      for (let i = 0; i < siNodes.length; i++) {
        const fullText = xlsxContainerToCanonical(siNodes[i], SS_NS).trim();
        if (!fullText) continue;
        entries.push(makeEntry(fullText, 'sharedString', null));
      }
    }

    const inlineData = {};
    const sheetFiles = [];
    zip.forEach((path, entry) => {
      if (!entry.dir && /^xl\/worksheets\/sheet\d+\.xml$/.test(path)) {
        sheetFiles.push(path);
      }
    });
    sortSheetPaths(sheetFiles);

    for (const sheetPath of sheetFiles) {
      const sheetXml = await zip.file(sheetPath).async('string');
      const parser = new DOMParser();
      const sheetDoc = parser.parseFromString(sheetXml, 'application/xml');
      const cells = sheetDoc.getElementsByTagNameNS(SS_NS, 'c');
      const sheetInlineEntries = [];
      const cellRefs = [];

      for (let i = 0; i < cells.length; i++) {
        const cell = cells[i];
        const cellType = cell.getAttribute('t');
        if (cellType !== 'inlineStr') continue;
        const isEls = cell.getElementsByTagNameNS(SS_NS, 'is');
        if (isEls.length === 0) continue;
        const fullText = xlsxContainerToCanonical(isEls[0], SS_NS).trim();
        if (!fullText) continue;
        const cellRef = cell.getAttribute('r') || '';
        entries.push(makeEntry(fullText, 'inline', cellRef));
        sheetInlineEntries.push(entries.length - 1);
        cellRefs.push(cellRef);
      }

      if (cellRefs.length > 0) {
        inlineData[sheetPath] = {
          originalXml: sheetXml,
          entryIndices: [...sheetInlineEntries],
          cellRefs: [...cellRefs]
        };
      }
    }

    if (!ssFile && Object.keys(inlineData).length === 0) {
      throw new Error('No shared strings table found in XLSX. The file may have no translatable text.');
    }

    return {
      entries,
      originalXml: ssXmlStr,
      zip,
      inlineData
    };
  });
}

/**
 * Reads each worksheet as a text grid. Legacy unique-string import stays in
 * parseXlsxContent; this path is for a source column and a translation column.
 * @param {ArrayBuffer} arrayBuffer
 */
export function readXlsxColumnGrid(arrayBuffer) {
  const zip = new JSZip();
  return zip.loadAsync(arrayBuffer).then(async () => {
    const parser = new DOMParser();
    const shared = await readSharedStringList(zip, parser);
    const sheets = await readXlsxSheets(zip, parser, shared);
    const preview = sheets.find((sheet) => needsColumnSetup(sheet.rows)) || sheets[0] || { rows: [] };
    const needsSetup = sheets.some((sheet) => needsColumnSetup(sheet.rows));
    return {
      zip,
      sheets,
      previewRows: preview.rows,
      sheetCount: sheets.length,
      needsSetup,
      originalXml: shared.xml
    };
  });
}

/**
 * @param {Array<{ name: string, path: string, rows: string[][], refs: string[][] }>} sheets
 * @param {{ sourceCol: number, targetCol: number, headerRow: boolean }} mapping
 * @returns {Array<object>}
 */
export function entriesFromXlsxColumns(sheets, mapping) {
  const entries = [];
  sheets.forEach((sheet) => {
    entries.push(...buildColumnEntries(sheet.rows, {
      ...mapping,
      sheetName: sheet.name,
      sheetPath: sheet.path,
      refs: sheet.refs
    }));
  });
  return entries;
}

export function reconstructXlsx(entries, originalXml, zip, inlineData = {}) {
  if ((entries || []).some((entry) => entry?.targetCellRef && entry?.sheetPath)) {
    return reconstructXlsxColumns(entries, zip);
  }
  const parser = new DOMParser();
  const serializer = new XMLSerializer();

  if (originalXml) {
    const ssEntries = entries.filter(e => !e.source || e.source === 'sharedString');
    const xmlDoc = parser.parseFromString(originalXml, 'application/xml');
    const siNodes = Array.from(xmlDoc.getElementsByTagNameNS(SS_NS, 'si'));
    let entryIdx = 0;
    for (let i = 0; i < siNodes.length; i++) {
      const fullText = xlsxContainerToCanonical(siNodes[i], SS_NS).trim();
      if (!fullText) continue;
      const entry = ssEntries[entryIdx];
      if (!entry) { entryIdx++; continue; }

      const translatedText = joinSegmentTranslationsForExport(entry.sentenceSegments).trim();
      if (translatedText) {
        applyCanonicalToXlsxContainer(siNodes[i], translatedText, SS_NS, xmlDoc);
      }
      entryIdx++;
    }
    zip.file('xl/sharedStrings.xml', serializer.serializeToString(xmlDoc.documentElement));
  }

  for (const [sheetPath, data] of Object.entries(inlineData)) {
    const sheetXml = data.originalXml;
    if (!sheetXml) continue;
    const sheetDoc = parser.parseFromString(sheetXml, 'application/xml');
    const cells = Array.from(sheetDoc.getElementsByTagNameNS(SS_NS, 'c'));
    let inlineIdx = 0;
    for (let i = 0; i < cells.length; i++) {
      const cell = cells[i];
      const cellType = cell.getAttribute('t');
      if (cellType !== 'inlineStr') continue;
      const isEls = cell.getElementsByTagNameNS(SS_NS, 'is');
      if (isEls.length === 0) continue;
      const fullText = xlsxContainerToCanonical(isEls[0], SS_NS).trim();
      if (!fullText) continue;
      const entryIndex = data.entryIndices[inlineIdx];
      const entry = entries[entryIndex];
      if (entry) {
        const translatedText = joinSegmentTranslationsForExport(entry.sentenceSegments).trim();
        if (translatedText) {
          applyCanonicalToXlsxContainer(isEls[0], translatedText, SS_NS, sheetDoc);
        }
      }
      inlineIdx++;
    }
    zip.file(sheetPath, serializer.serializeToString(sheetDoc.documentElement));
  }

  return zip.generateAsync({ type: 'blob' });
}

/**
 * @param {import('jszip')} zip
 * @param {DOMParser} parser
 * @returns {Promise<{ xml: string, texts: string[] }>}
 */
async function readSharedStringList(zip, parser) {
  const file = zip.file('xl/sharedStrings.xml');
  if (!file) return { xml: '', texts: [] };
  const xml = await file.async('string');
  const doc = parser.parseFromString(xml, 'application/xml');
  const nodes = doc.getElementsByTagNameNS(SS_NS, 'si');
  const texts = [];
  for (let i = 0; i < nodes.length; i++) {
    texts.push(xlsxContainerToCanonical(nodes[i], SS_NS).trim());
  }
  return { xml, texts };
}

/**
 * @param {Element} cell
 * @param {string[]} shared
 * @returns {string}
 */
function xlsxCellText(cell, shared) {
  let valueEl = null;
  let inlineEl = null;
  for (let i = 0; i < cell.childNodes.length; i++) {
    const ch = cell.childNodes[i];
    if (ch.nodeType !== 1) continue;
    const local = ch.localName || ch.tagName;
    if (local === 'f') return '';
    if (local === 'v' && !valueEl) valueEl = ch;
    else if (local === 'is' && !inlineEl) inlineEl = ch;
  }
  const type = cell.getAttribute('t') || '';
  if (type === 's') {
    const index = Number(valueEl?.textContent || '');
    return shared[index] || '';
  }
  if (type === 'inlineStr') {
    return inlineEl ? xlsxContainerToCanonical(inlineEl, SS_NS).trim() : '';
  }
  if (type === '' || type === 'n') {
    if (valueEl) return String(valueEl.textContent || '').trim();
  }
  return '';
}

/**
 * @param {import('jszip')} zip
 * @param {DOMParser} parser
 * @param {{ texts: string[] }} shared
 */
async function readXlsxSheets(zip, parser, shared) {
  const names = await readSheetNames(zip, parser);
  const paths = [];
  zip.forEach((path, entry) => {
    if (!entry.dir && /^xl\/worksheets\/sheet\d+\.xml$/.test(path)) paths.push(path);
  });
  sortSheetPaths(paths);
  const sheets = [];
  for (let i = 0; i < paths.length; i++) {
    const path = paths[i];
    const xml = await zip.file(path).async('string');
    const doc = parser.parseFromString(xml, 'application/xml');
    const rows = [];
    const refs = [];
    const cells = doc.getElementsByTagNameNS(SS_NS, 'c');
    for (let c = 0; c < cells.length; c++) {
      const cell = cells[c];
      const ref = cell.getAttribute('r') || '';
      const pos = parseCellRef(ref);
      if (!pos) continue;
      const text = xlsxCellText(cell, shared.texts);
      while (rows.length <= pos.row) rows.push([]);
      while (refs.length <= pos.row) refs.push([]);
      while (rows[pos.row].length <= pos.col) rows[pos.row].push('');
      while (refs[pos.row].length <= pos.col) refs[pos.row].push('');
      rows[pos.row][pos.col] = text;
      refs[pos.row][pos.col] = ref;
    }
    sheets.push({
      name: names[i] || `Sheet${i + 1}`,
      path,
      rows,
      refs
    });
  }
  return sheets;
}

/**
 * @param {import('jszip')} zip
 * @param {DOMParser} parser
 * @returns {Promise<string[]>}
 */
async function readSheetNames(zip, parser) {
  const workbook = zip.file('xl/workbook.xml');
  const rels = zip.file('xl/_rels/workbook.xml.rels');
  if (!workbook) return [];
  const book = parser.parseFromString(await workbook.async('string'), 'application/xml');
  const relDoc = rels
    ? parser.parseFromString(await rels.async('string'), 'application/xml')
    : null;
  const relById = new Map();
  if (relDoc) {
    const relNs = 'http://schemas.openxmlformats.org/package/2006/relationships';
  const relNodes = relDoc.getElementsByTagNameNS(relNs, 'Relationship');
  const relationships = relNodes.length ? relNodes : relDoc.getElementsByTagName('Relationship');
    for (let i = 0; i < relationships.length; i++) {
      const id = relationships[i].getAttribute('Id');
      const target = relationships[i].getAttribute('Target') || '';
      if (id && target.includes('worksheet')) {
        relById.set(id, target.replace(/^\//, '').replace(/^xl\//, ''));
      }
    }
  }
  const sheets = book.getElementsByTagNameNS(SS_NS, 'sheet');
  const ordered = [];
  for (let i = 0; i < sheets.length; i++) {
    const id = sheets[i].getAttribute('r:id') || sheets[i].getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id');
    const target = relById.get(id) || '';
    ordered.push({
      name: sheets[i].getAttribute('name') || `Sheet${i + 1}`,
      target
    });
  }
  const paths = [];
  zip.forEach((path, entry) => {
    if (!entry.dir && /^xl\/worksheets\/sheet\d+\.xml$/.test(path)) paths.push(path);
  });
  sortSheetPaths(paths);
  return paths.map((path, index) => {
    const file = path.replace(/^xl\//, '');
    const match = ordered.find((sheet) => sheet.target.endsWith(file));
    return match?.name || ordered[index]?.name || `Sheet${index + 1}`;
  });
}

/**
 * Writes translations into the target cells only.
 * @param {Array<object>} entries
 * @param {import('jszip')} zip
 */
async function reconstructXlsxColumns(entries, zip) {
  const parser = new DOMParser();
  const serializer = new XMLSerializer();
  const bySheet = new Map();
  entries.forEach((entry) => {
    if (!entry?.sheetPath || !entry.targetCellRef) return;
    if (!bySheet.has(entry.sheetPath)) bySheet.set(entry.sheetPath, []);
    bySheet.get(entry.sheetPath).push(entry);
  });

  for (const [sheetPath, sheetEntries] of bySheet) {
    const file = zip.file(sheetPath);
    if (!file) continue;
    const doc = parser.parseFromString(await file.async('string'), 'application/xml');
    const sheetData = doc.getElementsByTagNameNS(SS_NS, 'sheetData')[0];
    if (sheetData) {
      /** @type {Map<number, Element>} */
      const rowByNum = new Map();
      /** @type {Element[]} */
      const orderedRows = [];
      for (let i = 0; i < sheetData.childNodes.length; i++) {
        const ch = sheetData.childNodes[i];
        if (ch.nodeType !== 1 || (ch.localName || ch.tagName) !== 'row') continue;
        const rNum = Number(ch.getAttribute('r'));
        if (Number.isInteger(rNum) && rNum > 0) rowByNum.set(rNum, ch);
        orderedRows.push(ch);
      }
      sheetEntries.forEach((entry) => {
        const hasTranslation = (entry.sentenceSegments || []).some((s) => String(s.translation || '').trim() !== '');
        if (!hasTranslation) return;
        const text = joinSegmentTranslationsForExport(entry.sentenceSegments);
        writeXlsxCellText(doc, sheetData, rowByNum, orderedRows, entry.targetCellRef, text);
      });
    }
    zip.file(sheetPath, serializer.serializeToString(doc.documentElement));
  }

  return zip.generateAsync({ type: 'blob' });
}

/**
 * @param {Document} doc
 * @param {Element} sheetData
 * @param {Map<number, Element>} rowByNum
 * @param {Element[]} orderedRows
 * @param {string} cellRef
 * @param {string} text
 */
function writeXlsxCellText(doc, sheetData, rowByNum, orderedRows, cellRef, text) {
  const pos = parseCellRef(cellRef);
  if (!pos) return;
  const rowNum = pos.row + 1;
  let row = rowByNum.get(rowNum);
  if (!row) {
    row = doc.createElementNS(SS_NS, 'row');
    row.setAttribute('r', String(rowNum));
    let insertIdx = orderedRows.length;
    for (let i = 0; i < orderedRows.length; i++) {
      if (Number(orderedRows[i].getAttribute('r')) > rowNum) {
        insertIdx = i;
        break;
      }
    }
    if (insertIdx < orderedRows.length) {
      sheetData.insertBefore(row, orderedRows[insertIdx]);
      orderedRows.splice(insertIdx, 0, row);
    } else {
      sheetData.appendChild(row);
      orderedRows.push(row);
    }
    rowByNum.set(rowNum, row);
  }

  let cell = null;
  let insertBeforeCell = null;
  for (let i = 0; i < row.childNodes.length; i++) {
    const ch = row.childNodes[i];
    if (ch.nodeType !== 1 || (ch.localName || ch.tagName) !== 'c') continue;
    const ref = ch.getAttribute('r') || '';
    if (ref === cellRef) {
      cell = ch;
      break;
    }
    if (!insertBeforeCell) {
      const at = parseCellRef(ref);
      if (at && at.col > pos.col) insertBeforeCell = ch;
    }
  }
  if (!cell) {
    cell = doc.createElementNS(SS_NS, 'c');
    cell.setAttribute('r', cellRef);
    if (insertBeforeCell) row.insertBefore(cell, insertBeforeCell);
    else row.appendChild(cell);
  }
  for (let i = 0; i < cell.childNodes.length; i++) {
    const ch = cell.childNodes[i];
    if (ch.nodeType === 1 && (ch.localName || ch.tagName) === 'f') return;
  }

  const style = cell.getAttribute('s');
  while (cell.firstChild) cell.removeChild(cell.firstChild);
  cell.setAttribute('t', 'inlineStr');
  if (style) cell.setAttribute('s', style);
  const inline = doc.createElementNS(SS_NS, 'is');
  const node = doc.createElementNS(SS_NS, 't');
  if (/^\s|\s$/.test(text)) node.setAttribute('xml:space', 'preserve');
  node.textContent = text;
  inline.appendChild(node);
  cell.appendChild(inline);
}
