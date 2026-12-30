// src/core/parsers/tsv.js
// Tab-Separated Values (.tsv) parser reusing AlgoLoc's RFC 4180 grid engine.
import { countWords } from '../utils/text.js';
import { joinSegmentTranslationsForExport } from '../segmentation.js';
import { stripBom } from '../utils/xml.js';
import { applyTargetsToRows, parseCsvRecords, serializeCsvGrid } from '../spreadsheetColumns.js';

/**
 * Parses a `.tsv` file (both `key/source/target` tables and raw grids).
 * @param {string} tsvContent
 * @returns {Array<Object>}
 */
export function parseTsvContent(tsvContent) {
  const rows = parseCsvRecords(stripBom(tsvContent), '\t');
  const entries = [];
  let headerParsed = false;
  let keyCol = -1, sourceCol = -1, targetCol = -1;

  for (const cols of rows) {
    if (cols.length === 0 || (cols.length === 1 && !cols[0].trim())) continue;

    if (!headerParsed) {
      headerParsed = true;
      cols.forEach((h, i) => {
        const header = h.trim().toLowerCase();
        if (header === 'key' || header === 'id' || header === 'msgctxt') keyCol = i;
        else if (header === 'source' || header === 'original' || header === 'msgid') sourceCol = i;
        else if (header === 'target' || header === 'translation' || header === 'msgstr') targetCol = i;
      });
      if (sourceCol === -1) sourceCol = 0;
      if (targetCol === -1) targetCol = sourceCol + 1 < cols.length ? sourceCol + 1 : 0;
      continue;
    }

    const sourceText = (cols[sourceCol] || '').trim();
    if (!sourceText) continue;
    const targetText = (targetCol >= 0 && targetCol < cols.length ? cols[targetCol] : '').trim();
    const key = keyCol >= 0 && keyCol < cols.length ? cols[keyCol].trim() : '';

    entries.push({
      msgid: sourceText,
      msgstr: targetText,
      msgctxt: key || undefined,
      isHeader: false,
      importFuzzy: false,
      comments: [],
      sentenceSegments: [{
        original: sourceText,
        translation: targetText,
        wordCountOriginal: countWords(sourceText),
        wordCountTranslation: countWords(targetText),
        isTranslated: targetText !== ''
      }]
    });
  }

  return entries;
}

/**
 * Parses a TSV file into a column-setup grid.
 * @param {string} text
 * @returns {{ rows: string[][], delimiter: '\t' }}
 */
export function parseTsvGrid(text) {
  return {
    rows: parseCsvRecords(stripBom(text), '\t'),
    delimiter: '\t'
  };
}

function escapeTsvField(field) {
  const s = String(field ?? '');
  if (s.includes('\t') || s.includes('"') || s.includes('\n') || s.includes('\r')) {
    return '"' + s.replace(/"/g, '""') + '"';
  }
  return s;
}

/**
 * Reconstructs a `.tsv` file (column-setup mode or `key\tsource\ttarget`).
 * @param {Array<Object>} entries
 * @param {{ rows: string[][], targetCol: number, delimiter?: '\t' } | null} [grid]
 * @returns {string}
 */
export function reconstructTsv(entries, grid = null) {
  if (grid?.rows && Number.isInteger(grid.targetCol)) {
    return serializeCsvGrid(applyTargetsToRows(grid.rows, entries, grid), '\t');
  }
  let tsv = 'key\tsource\ttarget\n';
  entries.forEach((entry) => {
    if (entry.isHeader) return;
    const key = entry.msgctxt || '';
    const segs = entry.sentenceSegments || [];
    const source = segs.map((s) => s.original).join(' ');
    const hasTranslation = segs.some((s) => String(s.translation || '').trim() !== '');
    const target = hasTranslation ? joinSegmentTranslationsForExport(segs) : '';
    tsv += `${escapeTsvField(key)}\t${escapeTsvField(source)}\t${escapeTsvField(target)}\n`;
  });
  return tsv;
}
