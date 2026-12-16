import { countWords } from '../utils/text.js';
import { applyTargetsToRows, serializeCsvGrid } from '../spreadsheetColumns.js';

function parseCsvLine(line) {
  const result = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && i + 1 < line.length && line[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      result.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  result.push(current.trim());
  return result;
}

export function parseCsvContent(csvContent) {
  const lines = csvContent.split(/\r?\n/);
  const entries = [];
  let headerParsed = false;
  let keyCol = -1, sourceCol = -1, targetCol = -1;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;

    const cols = parseCsvLine(line);
    if (!headerParsed) {
      headerParsed = true;
      cols.forEach((h, i) => {
        const header = h.toLowerCase();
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
    const key = keyCol >= 0 && keyCol < cols.length ? cols[keyCol] : '';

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

function escapeCsvField(field) {
  const s = String(field);
  if (s.includes(',') || s.includes('"') || s.includes('\n') || s.includes('\r')) {
    return '"' + s.replace(/"/g, '""') + '"';
  }
  return s;
}

/**
 * @param {Array<object>} entries
 * @param {{ rows: string[][], targetCol: number, delimiter?: ','|';' } | null} [grid]
 * @returns {string}
 */
export function reconstructCsv(entries, grid = null) {
  if (grid?.rows && Number.isInteger(grid.targetCol)) {
    return serializeCsvGrid(applyTargetsToRows(grid.rows, entries, grid), grid.delimiter || ',');
  }
  let csv = 'key,source,target\n';
  entries.forEach(entry => {
    if (entry.isHeader) return;
    const key = entry.msgctxt || '';
    const source = (entry.sentenceSegments || []).map(s => s.original).join(' ');
    const target = (entry.sentenceSegments || []).map(s => s.translation).join(' ');
    csv += `${escapeCsvField(key)},${escapeCsvField(source)},${escapeCsvField(target || '')}\n`;
  });
  return csv;
}
