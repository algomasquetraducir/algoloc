// Shared column mapping for CSV, XLSX, and ODS grids.
// One source column, one translation column. Other cells stay in the file.

import { countWords } from './utils/text.js';
import { joinSegmentTranslations, joinSegmentTranslationsForExport } from './segmentation.js';
import { stripBom } from './utils/xml.js';
import {
    normalizeLengthLimit,
    parseCommentLengthLimit,
    parseLimitCellValue,
    parseMaxLinesCellValue
} from './lengthLimits.js';

const SOURCE_HEADERS = /^(source|original|msgid|english|source text)\b/;
const TARGET_HEADERS = /^(target|translation|msgstr|spanish|traducción|traduccion|traducciones)\b/;
const KEY_HEADERS = /^(key|id|msgctxt|identifier|string id)\b/;
const CONTEXT_HEADERS = /^(?:context|contexto|notes?|notas?|comments?|comentarios?|description|descripci[oó]n|developer[_\s-]?notes?|translator[_\s-]?notes?)$/;
const MAX_CHARS_HEADERS = /^(?:max[_\s-]?(?:length|len|chars?|width)|maxlength|maxchars|maxwidth|char(?:acter)?[_\s-]?limit|chars?[_\s-]*(?:\/|per)[_\s-]?line|cpl|longitud[_\s-]?m[aá]x(?:ima)?|l[ií]mite[_\s-]?(?:de[_\s-]?)?caracteres|caracteres[_\s-]?por[_\s-]?l[ií]nea)$/;
const MAX_CHARS_PER_LINE_HEADERS = /(?:per[_\s-]?line|\/[_\s-]?line|^cpl$|por[_\s-]?l[ií]nea)/i;
const MAX_LINES_HEADERS = /^(?:max[_\s-]?lines?|maxlines|line[_\s-]?limit|max[_\s-]?line[_\s-]?count|l[ií]neas?[_\s-]?m[aá]x(?:imas)?|max[_\s-]?l[ií]neas)$/;
const LANG_HEADER = /^[a-z]{2}(-[a-z0-9]{2,8})?$/i;

/**
 * @param {number} index
 * @returns {string}
 */
export function columnLetter(index) {
    let n = index + 1;
    let letters = '';
    while (n > 0) {
        const rem = (n - 1) % 26;
        letters = String.fromCharCode(65 + rem) + letters;
        n = Math.floor((n - 1) / 26);
    }
    return letters;
}

/**
 * @param {string} ref
 * @returns {{ col: number, row: number } | null}
 */
export function parseCellRef(ref) {
    const match = /^([A-Z]+)(\d+)$/i.exec(String(ref || '').trim());
    if (!match) return null;
    let col = 0;
    const letters = match[1].toUpperCase();
    for (let i = 0; i < letters.length; i++) {
        col = col * 26 + (letters.charCodeAt(i) - 64);
    }
    return { col: col - 1, row: Number(match[2]) - 1 };
}

/**
 * @param {string} cell
 * @returns {'source'|'target'|'key'|'context'|'max_chars'|'max_lines'|'lang'|''}
 */
export function headerKind(cell) {
    const header = String(cell || '').trim().toLowerCase();
    if (!header) return '';
    if (SOURCE_HEADERS.test(header)) return 'source';
    if (TARGET_HEADERS.test(header)) return 'target';
    if (KEY_HEADERS.test(header)) return 'key';
    if (CONTEXT_HEADERS.test(header)) return 'context';
    if (MAX_CHARS_HEADERS.test(header)) return 'max_chars';
    if (MAX_LINES_HEADERS.test(header)) return 'max_lines';
    if (LANG_HEADER.test(header)) return 'lang';
    return '';
}

/**
 * True when a column header unambiguously specifies a per-line character limit.
 * @param {string} cell
 * @returns {boolean}
 */
export function isPerLineLimitHeader(cell) {
    return MAX_CHARS_PER_LINE_HEADERS.test(String(cell || '').trim().toLowerCase());
}

/**
 * @param {string[]} row
 * @returns {boolean}
 */
export function rowLooksLikeHeader(row) {
    return (row || []).some((cell) => headerKind(cell) !== '');
}

/**
 * @param {string} text
 * @returns {','|';'}
 */
export function detectCsvDelimiter(text) {
    const first = String(text || '').split(/\r?\n/).find((line) => line.trim()) || '';
    const commas = countDelimiter(first, ',');
    const semis = countDelimiter(first, ';');
    return semis > commas ? ';' : ',';
}

/**
 * @param {string} line
 * @param {string} delimiter
 * @returns {number}
 */
function countDelimiter(line, delimiter) {
    let count = 0;
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
        const ch = line[i];
        if (ch === '"') {
            if (inQuotes && line[i + 1] === '"') {
                i += 1;
                continue;
            }
            inQuotes = !inQuotes;
        } else if (!inQuotes && ch === delimiter) {
            count += 1;
        }
    }
    return count;
}

/**
 * @param {string} line
 * @param {string} delimiter
 * @returns {string[]}
 */
export function parseDelimitedLine(line, delimiter) {
    const result = [];
    let current = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
        const ch = line[i];
        if (ch === '"') {
            if (inQuotes && i + 1 < line.length && line[i + 1] === '"') {
                current += '"';
                i += 1;
            } else {
                inQuotes = !inQuotes;
            }
        } else if (ch === delimiter && !inQuotes) {
            result.push(current.trim());
            current = '';
        } else {
            current += ch;
        }
    }
    result.push(current.trim());
    return result;
}

/**
 * RFC 4180 streaming CSV parser handling quoted commas, doubled quotes, and
 * quoted embedded CR/LF newlines.
 * @param {string} text
 * @param {string} [delimiter=',']
 * @returns {string[][]}
 */
export function parseCsvRecords(text, delimiter = ',') {
    const input = stripBom(text);
    if (!input) return [];
    const rows = [];
    let row = [];
    let field = '';
    let inQuotes = false;

    for (let i = 0; i < input.length; i++) {
        const ch = input[i];
        if (inQuotes) {
            if (ch === '"') {
                if (input[i + 1] === '"') {
                    field += '"';
                    i += 1;
                } else {
                    inQuotes = false;
                }
            } else {
                field += ch;
            }
            continue;
        }
        if (ch === '"') {
            inQuotes = true;
        } else if (ch === delimiter) {
            row.push(field.trim());
            field = '';
        } else if (ch === '\r') {
            if (input[i + 1] === '\n') i += 1;
            row.push(field.trim());
            rows.push(row);
            row = [];
            field = '';
        } else if (ch === '\n') {
            row.push(field.trim());
            rows.push(row);
            row = [];
            field = '';
        } else {
            field += ch;
        }
    }
    if (field.length > 0 || row.length > 0) {
        row.push(field.trim());
        rows.push(row);
    }
    return rows;
}

/**
 * @param {string} text
 * @returns {{ rows: string[][], delimiter: ','|';' }}
 */
export function parseCsvGrid(text) {
    const clean = stripBom(text);
    const delimiter = detectCsvDelimiter(clean);
    const rows = parseCsvRecords(clean, delimiter);
    return { rows, delimiter };
}

/**
 * @param {string[][]} rows
 * @returns {number}
 */
export function gridWidth(rows) {
    return (rows || []).reduce((max, row) => Math.max(max, row?.length || 0), 0);
}

/**
 * Columns that have a header or any cell text. An empty translation column
 * still counts when its header is present.
 * @param {string[][]} rows
 * @returns {number[]}
 */
export function usedColumnIndexes(rows) {
    const width = gridWidth(rows);
    const used = [];
    for (let col = 0; col < width; col++) {
        const hasText = (rows || []).some((row) => String(row?.[col] || '').trim() !== '');
        if (hasText) used.push(col);
    }
    return used;
}

/**
 * @param {string[][]} rows
 * @returns {boolean}
 */
export function needsColumnSetup(rows) {
    return usedColumnIndexes(rows).length > 1;
}

/**
 * @param {string[][]} rows
 * @returns {{ sourceCol: number, targetCol: number, maxCharsCol: number, maxLinesCol: number, contextCol: number, headerRow: boolean }}
 */
export function guessColumnRoles(rows) {
    const headerRow = rowLooksLikeHeader(rows?.[0] || []);
    const labels = headerRow ? rows[0] : [];
    const used = usedColumnIndexes(rows);
    /** @type {number[]} */
    const langs = [];
    let sourceCol = -1;
    let targetCol = -1;
    let maxCharsCol = -1;
    let maxLinesCol = -1;
    let contextCol = -1;

    used.forEach((col) => {
        const kind = headerRow ? headerKind(labels[col]) : '';
        if (kind === 'source' && sourceCol < 0) sourceCol = col;
        else if (kind === 'target' && targetCol < 0) targetCol = col;
        else if (kind === 'context' && contextCol < 0) contextCol = col;
        else if (kind === 'max_chars' && maxCharsCol < 0) maxCharsCol = col;
        else if (kind === 'max_lines' && maxLinesCol < 0) maxLinesCol = col;
        else if (kind === 'lang') langs.push(col);
    });

    if (sourceCol < 0 && langs[0] != null) sourceCol = langs[0];
    if (targetCol < 0 && langs[1] != null) targetCol = langs[1];

    const nonContentKinds = new Set(['key', 'context', 'max_chars', 'max_lines']);
    const bodyCols = used.filter((col) => !headerRow || !nonContentKinds.has(headerKind(labels[col])));
    if (sourceCol < 0) sourceCol = bodyCols[0] ?? used[0] ?? 0;
    if (targetCol < 0) {
        targetCol = bodyCols.find((col) => col !== sourceCol) ?? used.find((col) => col !== sourceCol) ?? sourceCol;
    }
    if (targetCol === sourceCol) {
        const other = used.find((col) => col !== sourceCol);
        if (other != null) targetCol = other;
    }
    if (maxCharsCol === sourceCol || maxCharsCol === targetCol) maxCharsCol = -1;
    if (maxLinesCol === sourceCol || maxLinesCol === targetCol || maxLinesCol === maxCharsCol) maxLinesCol = -1;
    if (contextCol === sourceCol || contextCol === targetCol || contextCol === maxCharsCol || contextCol === maxLinesCol) {
        contextCol = -1;
    }

    return { sourceCol, targetCol, maxCharsCol, maxLinesCol, contextCol, headerRow };
}

/**
 * @param {string[][]} rows
 * @param {number} col
 * @param {boolean} headerRow
 * @returns {string}
 */
function sampleCell(rows, col, headerRow) {
    const start = headerRow ? 1 : 0;
    for (let row = start; row < rows.length; row++) {
        const text = String(rows[row]?.[col] || '').trim();
        if (text) return text;
    }
    return '';
}

/**
 * @param {string[][]} rows
 * @returns {Array<{ index: number, letter: string, header: string, sample: string }>}
 */
export function columnChoices(rows) {
    const headerRow = rowLooksLikeHeader(rows?.[0] || []);
    return usedColumnIndexes(rows).map((index) => ({
        index,
        letter: columnLetter(index),
        header: headerRow ? String(rows[0]?.[index] || '').trim() : '',
        sample: sampleCell(rows, index, headerRow)
    }));
}

/**
 * @param {string} text
 * @param {number} [max]
 * @returns {string}
 */
export function clipSample(text, max = 42) {
    const value = String(text || '').replace(/\s+/g, ' ').trim();
    if (value.length <= max) return value;
    return `${value.slice(0, max - 1)}…`;
}

/**
 * @param {{ letter: string, header: string, sample: string }} choice
 * @returns {string}
 */
export function columnChoiceLabel(choice) {
    const header = String(choice.header || '').trim();
    if (header) return `${choice.letter} · ${header}`;
    const sample = clipSample(choice.sample);
    return sample ? `${choice.letter} · ${sample}` : choice.letter;
}

/**
 * Resolves a spreadsheet row's length limit from optional maxChars and maxLines columns.
 * @param {string[]} row
 * @param {{ maxCharsCol?: number, maxLinesCol?: number, perLineMode?: boolean }} options
 * @returns {import('./lengthLimits.js').SegmentLengthLimit | null}
 */
function extractRowLengthLimit(row, { maxCharsCol = -1, maxLinesCol = -1, perLineMode = false } = {}) {
    /** @type {Record<string, unknown>} */
    const merged = {};
    if (Number.isInteger(maxCharsCol) && maxCharsCol >= 0) {
        const parsed = parseLimitCellValue(row?.[maxCharsCol], { perLineMode });
        if (parsed) Object.assign(merged, parsed);
    }
    if (Number.isInteger(maxLinesCol) && maxLinesCol >= 0) {
        const lines = parseMaxLinesCellValue(row?.[maxLinesCol]);
        if (lines != null && merged.maxLines === undefined) {
            merged.maxLines = lines;
        }
    }
    if (Object.keys(merged).length === 0) return null;
    return normalizeLengthLimit({ ...merged, source: 'spreadsheet' });
}

/**
 * @param {string[][]} rows
 * @param {{ sourceCol: number, targetCol: number, maxCharsCol?: number, maxLinesCol?: number, contextCol?: number, headerRow: boolean, sheetName?: string, sheetPath?: string, refs?: string[][], odsTable?: number }} mapping
 * @returns {Array<object>}
 */
export function buildColumnEntries(rows, mapping) {
    const {
        sourceCol,
        targetCol,
        maxCharsCol = -1,
        maxLinesCol = -1,
        contextCol = -1,
        headerRow
    } = mapping;
    const start = headerRow ? 1 : 0;
    const perLineMode = headerRow && Number.isInteger(maxCharsCol) && maxCharsCol >= 0
        ? isPerLineLimitHeader(rows?.[0]?.[maxCharsCol])
        : false;
    const entries = [];

    for (let row = start; row < rows.length; row++) {
        const source = String(rows[row]?.[sourceCol] || '').trim();
        if (!source) continue;
        const target = String(rows[row]?.[targetCol] || '').trim();
        const lengthLimit = extractRowLengthLimit(rows[row], { maxCharsCol, maxLinesCol, perLineMode });
        const sheetContext = Number.isInteger(contextCol) && contextCol >= 0
            ? String(rows[row]?.[contextCol] || '').replace(/\s+/g, ' ').trim()
            : '';
        const sourceRef = mapping.refs?.[row]?.[sourceCol] || `${columnLetter(sourceCol)}${row + 1}`;
        const targetRef = mapping.refs?.[row]?.[targetCol] || `${columnLetter(targetCol)}${row + 1}`;
        const label = mapping.sheetName ? `${mapping.sheetName}!${sourceRef}` : sourceRef;

        entries.push({
            msgid: source,
            msgstr: target,
            isHeader: false,
            importFuzzy: false,
            comments: sheetContext ? [sheetContext] : [],
            ...(sheetContext ? { sheetContext } : {}),
            ...(lengthLimit ? { lengthLimit } : {}),
            sourceRef: label,
            sheetRow: row,
            targetCellRef: targetRef,
            sheetPath: mapping.sheetPath || '',
            sheetName: mapping.sheetName || '',
            odsTable: mapping.odsTable,
            odsRow: row,
            odsCol: targetCol,
            sentenceSegments: [{
                original: source,
                translation: target,
                wordCountOriginal: countWords(source),
                wordCountTranslation: countWords(target),
                isTranslated: target !== ''
            }]
        });
    }

    return entries;
}

/**
 * @param {string[][]} rows
 * @param {number} rowIndex
 * @param {number} col
 * @param {string} text
 */
function writeGridCell(rows, rowIndex, col, text) {
    const row = rows[rowIndex] ? rows[rowIndex].slice() : [];
    while (row.length <= col) row.push('');
    row[col] = text;
    rows[rowIndex] = row;
}

/**
 * Writes each block's translation into the target column. Source and the
 * other columns are left as they were.
 * @param {string[][]} rows
 * @param {Array<object>} entries
 * @param {{ targetCol: number }} mapping
 * @returns {string[][]}
 */
export function applyTargetsToRows(rows, entries, mapping) {
    const next = (rows || []).map((row) => (row || []).slice());
    (entries || []).forEach((entry) => {
        if (!entry || entry.isHeader || !Number.isInteger(entry.sheetRow)) return;
        const segs = entry.sentenceSegments || [];
        const hasTranslation = segs.some((s) => String(s.translation || '').trim() !== '');
        if (!hasTranslation) return;
        const text = joinSegmentTranslationsForExport(segs);
        writeGridCell(next, entry.sheetRow, mapping.targetCol, text);
    });
    return next;
}

/**
 * @param {string} field
 * @param {string} delimiter
 * @returns {string}
 */
function escapeField(field, delimiter) {
    const value = String(field ?? '');
    if (value.includes(delimiter) || value.includes('"') || value.includes('\n') || value.includes('\r')) {
        return `"${value.replace(/"/g, '""')}"`;
    }
    return value;
}

/**
 * @param {string[][]} rows
 * @param {','|';'} [delimiter]
 * @returns {string}
 */
export function serializeCsvGrid(rows, delimiter = ',') {
    const width = gridWidth(rows);
    return rows.map((row) => {
        const cells = [];
        for (let col = 0; col < width; col++) {
            cells.push(escapeField(row?.[col] ?? '', delimiter));
        }
        return cells.join(delimiter);
    }).join('\n') + '\n';
}

/**
 * First data rows for the setup preview.
 * @param {string[][]} rows
 * @param {{ sourceCol: number, targetCol: number, maxCharsCol?: number, maxLinesCol?: number, contextCol?: number, headerRow: boolean }} mapping
 * @param {number} [limit]
 * @returns {Array<{ source: string, target: string, contextText: string, limitText: string }>}
 */
export function previewColumnRows(rows, mapping, limit = 3) {
    const start = mapping.headerRow ? 1 : 0;
    const maxCharsCol = Number.isInteger(mapping.maxCharsCol) ? mapping.maxCharsCol : -1;
    const maxLinesCol = Number.isInteger(mapping.maxLinesCol) ? mapping.maxLinesCol : -1;
    const contextCol = Number.isInteger(mapping.contextCol) ? mapping.contextCol : -1;
    const perLineMode = mapping.headerRow && maxCharsCol >= 0
        ? isPerLineLimitHeader(rows?.[0]?.[maxCharsCol])
        : false;
    const preview = [];
    for (let row = start; row < rows.length && preview.length < limit; row++) {
        const source = String(rows[row]?.[mapping.sourceCol] || '').trim();
        if (!source) continue;
        const contextText = contextCol >= 0
            ? String(rows[row]?.[contextCol] || '').replace(/\s+/g, ' ').trim()
            : '';
        let limitObj = extractRowLengthLimit(rows[row], { maxCharsCol, maxLinesCol, perLineMode });
        if (!limitObj && contextText) {
            limitObj = parseCommentLengthLimit(contextText);
        }
        let limitText = '';
        if (limitObj) {
            if (limitObj.maxCharsPerLine && limitObj.maxLines) {
                limitText = `${limitObj.maxCharsPerLine} × ${limitObj.maxLines}`;
            } else if (limitObj.maxCharsPerLine) {
                limitText = `${limitObj.maxCharsPerLine} / line`;
            } else if (limitObj.maxChars && limitObj.maxLines) {
                limitText = `${limitObj.maxChars} · ${limitObj.maxLines} L`;
            } else if (limitObj.maxChars) {
                limitText = String(limitObj.maxChars);
            } else if (limitObj.maxLines) {
                limitText = `${limitObj.maxLines} L`;
            }
        }
        preview.push({
            source,
            target: String(rows[row]?.[mapping.targetCol] || '').trim(),
            contextText,
            limitText
        });
    }
    return preview;
}
