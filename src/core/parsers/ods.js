import JSZip from 'jszip';
import { joinSegmentTranslations, joinSegmentTranslationsForExport } from '../segmentation.js';
import { buildColumnEntries, columnLetter, needsColumnSetup } from '../spreadsheetColumns.js';
import { stripIllegalXmlChars } from '../utils/xml.js';

const TABLE_NS = 'urn:oasis:names:tc:opendocument:xmlns:table:1.0';
const TEXT_NS = 'urn:oasis:names:tc:opendocument:xmlns:text:1.0';
const OFFICE_NS = 'urn:oasis:names:tc:opendocument:xmlns:office:1.0';

function collectCellText(cellElement) {
  const textPs = cellElement.getElementsByTagNameNS(TEXT_NS, 'p');
  let text = '';
  for (let i = 0; i < textPs.length; i++) {
    if (i > 0) text += '\n';
    text += textPs[i].textContent || '';
  }
  const trimmed = text.trim();
  if (trimmed) return trimmed;
  if (!isFormulaCell(cellElement)) {
    const valType = (cellElement.getAttributeNS(OFFICE_NS, 'value-type') || cellElement.getAttribute('office:value-type') || '').toLowerCase();
    if (valType === 'float' || valType === 'number') {
      return String(cellElement.getAttributeNS(OFFICE_NS, 'value') || cellElement.getAttribute('office:value') || '').trim();
    }
  }
  return '';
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

function isFormulaCell(cellElement) {
  return Boolean(cellElement?.getAttributeNS(TABLE_NS, 'formula') || cellElement?.getAttribute('table:formula'));
}

function applyToCell(cellElement, entry) {
  if (isFormulaCell(cellElement)) return;
  const hasTranslation = (entry.sentenceSegments || []).some((s) => String(s.translation || '').trim() !== '');
  if (!hasTranslation) return;
  const translatedText = stripIllegalXmlChars(joinSegmentTranslationsForExport(entry.sentenceSegments)).trim();
  if (!translatedText) return;
  const textPs = cellElement.getElementsByTagNameNS(TEXT_NS, 'p');
  if (textPs.length > 0) {
    textPs[0].textContent = translatedText;
    for (let j = 1; j < textPs.length; j++) {
      textPs[j].textContent = '';
    }
  }
}

export function parseOdsContent(arrayBuffer) {
  const zip = new JSZip();
  return zip.loadAsync(arrayBuffer).then(async () => {
    const contentFile = zip.file('content.xml');
    if (!contentFile) {
      throw new Error('Invalid ODS file: content.xml not found.');
    }

    const contentXmlStr = await contentFile.async('string');
    const parser = new DOMParser();
    const xmlDoc = parser.parseFromString(contentXmlStr, 'application/xml');
    const entries = [];
    const cellRefs = [];

    const spreadsheet = xmlDoc.documentElement.getElementsByTagNameNS(OFFICE_NS, 'spreadsheet')[0];
    if (!spreadsheet) {
      throw new Error('Invalid ODS file: no spreadsheet found.');
    }

    const tables = spreadsheet.getElementsByTagNameNS(TABLE_NS, 'table');
    for (let t = 0; t < tables.length; t++) {
      const table = tables[t];
      const rows = table.getElementsByTagNameNS(TABLE_NS, 'table-row');
      for (let r = 0; r < rows.length; r++) {
        const row = rows[r];
        const rowCells = odsRowCells(row);
        let visualCol = 0;
        for (let c = 0; c < rowCells.length; c++) {
          const cell = rowCells[c];
          const repeat = odsRepeat(cell);
          if (cell.localName === 'table-cell' && !isFormulaCell(cell)) {
            const text = collectCellText(cell);
            if (text) {
              const ref = `${columnLetter(visualCol)}${r + 1}`;
              entries.push(makeEntry(text, `sheet${t + 1}`, ref));
              cellRefs.push({ sheetIndex: t, rowIndex: r, cellIndex: visualCol, ref });
            }
          }
          visualCol += repeat;
        }
      }
    }

    if (entries.length === 0) {
      throw new Error('No translatable text found in ODS file.');
    }

    return {
      entries,
      originalXml: contentXmlStr,
      zip,
      cellRefs
    };
  });
}

/**
 * @param {ArrayBuffer} arrayBuffer
 */
export function readOdsColumnGrid(arrayBuffer) {
  const zip = new JSZip();
  return zip.loadAsync(arrayBuffer).then(async () => {
    const contentFile = zip.file('content.xml');
    if (!contentFile) throw new Error('Invalid ODS file: content.xml not found.');
    const originalXml = await contentFile.async('string');
    const parser = new DOMParser();
    const xmlDoc = parser.parseFromString(originalXml, 'application/xml');
    const spreadsheet = xmlDoc.documentElement.getElementsByTagNameNS(OFFICE_NS, 'spreadsheet')[0];
    if (!spreadsheet) throw new Error('Invalid ODS file: no spreadsheet found.');
    const tables = spreadsheet.getElementsByTagNameNS(TABLE_NS, 'table');
    const sheets = [];
    for (let t = 0; t < tables.length; t++) {
      const table = tables[t];
      const name = table.getAttributeNS(TABLE_NS, 'name') || `Sheet${t + 1}`;
      const rows = [];
      const rowNodes = table.getElementsByTagNameNS(TABLE_NS, 'table-row');
      for (let r = 0; r < rowNodes.length; r++) {
        rows.push(readOdsRowTexts(rowNodes[r]));
      }
      sheets.push({ name, rows, odsTable: t });
    }
    const preview = sheets.find((sheet) => needsColumnSetup(sheet.rows)) || sheets[0] || { rows: [] };
    return {
      zip,
      originalXml,
      sheets,
      previewRows: preview.rows,
      sheetCount: sheets.length,
      needsSetup: sheets.some((sheet) => needsColumnSetup(sheet.rows))
    };
  });
}

/**
 * @param {Array<{ name: string, rows: string[][], odsTable: number }>} sheets
 * @param {{ sourceCol: number, targetCol: number, headerRow: boolean }} mapping
 */
export function entriesFromOdsColumns(sheets, mapping) {
  const entries = [];
  sheets.forEach((sheet) => {
    entries.push(...buildColumnEntries(sheet.rows, {
      ...mapping,
      sheetName: sheet.name,
      odsTable: sheet.odsTable
    }));
  });
  return entries;
}

export function reconstructOds(entries, originalXml, zip) {
  if ((entries || []).some((entry) => Number.isInteger(entry?.odsCol) && Number.isInteger(entry?.odsTable))) {
    return reconstructOdsColumns(entries, originalXml, zip);
  }
  const parser = new DOMParser();
  const serializer = new XMLSerializer();
  const xmlDoc = parser.parseFromString(originalXml, 'application/xml');

  const spreadsheet = xmlDoc.documentElement.getElementsByTagNameNS(OFFICE_NS, 'spreadsheet')[0];
  if (!spreadsheet) return zip.generateAsync({ type: 'blob' });

  const tables = spreadsheet.getElementsByTagNameNS(TABLE_NS, 'table');
  let entryIdx = 0;

  for (let t = 0; t < tables.length; t++) {
    const table = tables[t];
    const sheetEntries = entries.filter(e => e.source === `sheet${t + 1}`);
    if (sheetEntries.length === 0) continue;

    const rows = table.getElementsByTagNameNS(TABLE_NS, 'table-row');
    let sheetEntryIdx = 0;
    for (let r = 0; r < rows.length; r++) {
      const row = rows[r];
      const cells = row.getElementsByTagNameNS(TABLE_NS, 'table-cell');
      for (let c = 0; c < cells.length; c++) {
        const cell = cells[c];
        if (isFormulaCell(cell)) continue;
        const text = collectCellText(cell);
        if (!text) continue;
        const entry = sheetEntries[sheetEntryIdx];
        if (!entry) { sheetEntryIdx++; continue; }
        applyToCell(cell, entry);
        sheetEntryIdx++;
      }
    }
  }

  zip.file('content.xml', serializer.serializeToString(xmlDoc.documentElement));
  return zip.generateAsync({ type: 'blob' });
}

/**
 * @param {Element} row
 * @returns {string[]}
 */
function readOdsRowTexts(row) {
  const texts = [];
  for (const cell of odsRowCells(row)) {
    const repeat = odsRepeat(cell);
    const text = cell.localName === 'table-cell' && !isFormulaCell(cell) ? collectCellText(cell) : '';
    for (let i = 0; i < repeat; i++) texts.push(text);
  }
  return texts;
}

/**
 * @param {Element} row
 * @returns {Element[]}
 */
function odsRowCells(row) {
  return [...row.children].filter((node) =>
    node.localName === 'table-cell' || node.localName === 'covered-table-cell'
  );
}

/**
 * @param {Element} cell
 * @returns {number}
 */
function odsRepeat(cell) {
  const raw = cell.getAttributeNS(TABLE_NS, 'number-columns-repeated') || '1';
  const repeat = Number(raw);
  return Number.isFinite(repeat) && repeat > 0 ? repeat : 1;
}

/**
 * @param {Array<object>} entries
 * @param {string} originalXml
 * @param {import('jszip')} zip
 */
function reconstructOdsColumns(entries, originalXml, zip) {
  const parser = new DOMParser();
  const serializer = new XMLSerializer();
  const xmlDoc = parser.parseFromString(originalXml, 'application/xml');
  const spreadsheet = xmlDoc.documentElement.getElementsByTagNameNS(OFFICE_NS, 'spreadsheet')[0];
  if (!spreadsheet) return zip.generateAsync({ type: 'blob' });
  const tables = Array.from(spreadsheet.getElementsByTagNameNS(TABLE_NS, 'table'));
  /** @type {Map<number, Element[]>} */
  const rowsByTable = new Map();

  entries.forEach((entry) => {
    if (!Number.isInteger(entry?.odsTable) || !Number.isInteger(entry?.odsRow) || !Number.isInteger(entry?.odsCol)) return;
    const hasTranslation = (entry.sentenceSegments || []).some((s) => String(s.translation || '').trim() !== '');
    if (!hasTranslation) return;
    const table = tables[entry.odsTable];
    if (!table) return;
    let rows = rowsByTable.get(entry.odsTable);
    if (!rows) {
      rows = Array.from(table.getElementsByTagNameNS(TABLE_NS, 'table-row'));
      rowsByTable.set(entry.odsTable, rows);
    }
    const row = rows[entry.odsRow];
    if (!row) return;
    const cell = isolateOdsCell(row, entry.odsCol, xmlDoc);
    if (!cell || isFormulaCell(cell)) return;
    setOdsCellText(cell, stripIllegalXmlChars(joinSegmentTranslationsForExport(entry.sentenceSegments)), xmlDoc);
  });

  zip.file('content.xml', serializer.serializeToString(xmlDoc.documentElement));
  return zip.generateAsync({ type: 'blob' });
}

/**
 * Makes one visual column its own cell so a repeated empty span can be written.
 * @param {Element} row
 * @param {number} col
 * @param {Document} doc
 * @returns {Element|null}
 */
function isolateOdsCell(row, col, doc) {
  let at = 0;
  for (const cell of odsRowCells(row)) {
    const repeat = odsRepeat(cell);
    if (at <= col && col < at + repeat) {
      const offset = col - at;
      if (repeat === 1) return cell;
      if (offset > 0) {
        const before = cell.cloneNode(true);
        before.setAttributeNS(TABLE_NS, 'table:number-columns-repeated', String(offset));
        row.insertBefore(before, cell);
      }
      const rest = repeat - offset - 1;
      if (rest > 0) {
        const after = cell.cloneNode(true);
        after.setAttributeNS(TABLE_NS, 'table:number-columns-repeated', String(rest));
        if (cell.nextSibling) row.insertBefore(after, cell.nextSibling);
        else row.appendChild(after);
      }
      cell.setAttributeNS(TABLE_NS, 'table:number-columns-repeated', '1');
      return cell;
    }
    at += repeat;
  }

  const cell = doc.createElementNS(TABLE_NS, 'table-cell');
  row.appendChild(cell);
  return cell;
}

/**
 * @param {Element} cell
 * @param {string} text
 * @param {Document} doc
 */
function setOdsCellText(cell, text, doc) {
  [...cell.children].forEach((child) => {
    if (child.localName === 'p' && child.namespaceURI === TEXT_NS) child.remove();
  });
  const paragraph = doc.createElementNS(TEXT_NS, 'p');
  paragraph.textContent = text;
  cell.appendChild(paragraph);
  cell.setAttributeNS(OFFICE_NS, 'office:value-type', 'string');
}
