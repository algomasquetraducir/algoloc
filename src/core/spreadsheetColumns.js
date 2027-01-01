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
import { isoLanguagesData } from '../data/isoLanguages.js';

const SOURCE_HEADERS = /^(source|original|msgid|english|source text)\b/;
const TARGET_HEADERS = /^(target|translation|msgstr|spanish|traducción|traduccion|traducciones)\b/;
const KEY_HEADERS = /^(?:keys?|ids?|msgctxt|identifiers?|identificador(?:es)?|string[_\s-]?ids?|text[_\s-]?ids?|entry[_\s-]?ids?|row[_\s-]?ids?|claves?)\b/;
const CONTEXT_HEADERS = /^(?:context|contexto|notes?|notas?|comments?|comentarios?|description|descripci[oó]n|developer[_\s-]?notes?|translator[_\s-]?notes?)$/;
const MAX_CHARS_HEADERS = /^(?:max[_\s-]?(?:length|len|chars?|width)|maxlength|maxchars|maxwidth|char(?:acter)?[_\s-]?limit|chars?[_\s-]*(?:\/|per)[_\s-]?line|cpl|longitud[_\s-]?m[aá]x(?:ima)?|l[ií]mite[_\s-]?(?:de[_\s-]?)?caracteres|caracteres[_\s-]?por[_\s-]?l[ií]nea|文字数制限|最大文字数|文字制限)$/;
const MAX_CHARS_PER_LINE_HEADERS = /(?:per[_\s-]?line|\/[_\s-]?line|^cpl$|por[_\s-]?l[ií]nea)/i;
const MAX_LINES_HEADERS = /^(?:max[_\s-]?lines?|maxlines|line[_\s-]?limit|max[_\s-]?line[_\s-]?count|l[ií]neas?[_\s-]?m[aá]x(?:imas)?|max[_\s-]?l[ií]neas)$/;
const LANG_HEADER = /^[a-z]{2}([-_][a-z0-9]{2,8})?$/i;

/** Common English, Spanish, and native language aliases mapped to ISO 639-1 base codes. */
const EXTRA_LANG_NAMES = {
    english: 'en', ingles: 'en', 'inglés': 'en',
    spanish: 'es', espanol: 'es', 'español': 'es', castellano: 'es',
    french: 'fr', frances: 'fr', 'francés': 'fr', francais: 'fr', 'français': 'fr',
    german: 'de', aleman: 'de', 'alemán': 'de', deutsch: 'de',
    italian: 'it', italiano: 'it',
    portuguese: 'pt', portugues: 'pt', 'portugués': 'pt', 'português': 'pt',
    catalan: 'ca', 'catalán': 'ca', 'català': 'ca',
    basque: 'eu', euskara: 'eu', euskera: 'eu',
    galician: 'gl', gallego: 'gl', galego: 'gl',
    dutch: 'nl', neerlandes: 'nl', 'neerlandés': 'nl', holandes: 'nl', nederlands: 'nl',
    polish: 'pl', polaco: 'pl', polski: 'pl',
    russian: 'ru', ruso: 'ru',
    ukrainian: 'uk', ucraniano: 'uk',
    japanese: 'ja', japones: 'ja', 'japonés': 'ja',
    chinese: 'zh', chino: 'zh',
    korean: 'ko', coreano: 'ko',
    arabic: 'ar', arabe: 'ar', 'árabe': 'ar',
    swedish: 'sv', sueco: 'sv', svenska: 'sv',
    norwegian: 'no', noruego: 'no', norsk: 'no',
    danish: 'da', danes: 'da', 'danés': 'da', dansk: 'da',
    finnish: 'fi', finlandes: 'fi', 'finlandés': 'fi', suomi: 'fi',
    czech: 'cs', checo: 'cs',
    turkish: 'tr', turco: 'tr',
    greek: 'el', griego: 'el',
    hebrew: 'he', hebreo: 'he',
    romanian: 'ro', rumano: 'ro',
    hungarian: 'hu', hungaro: 'hu', 'húngaro': 'hu'
};

/** @type {Map<string, string>} */
const LANG_NAME_TO_CODE = (() => {
    const map = new Map(Object.entries(EXTRA_LANG_NAMES));
    for (const item of isoLanguagesData || []) {
        const code = String(item.code || '').toLowerCase();
        const base = code.split(/[-_]/)[0];
        if (!base) continue;
        const name = String(item.name || '').toLowerCase();
        const bare = name.replace(/\s*\([^)]*\)\s*/g, '').trim();
        if (bare && !map.has(bare)) map.set(bare, base);
        const paren = /\(([^)]+)\)/.exec(name);
        if (paren && paren[1]) {
            const p = paren[1].trim();
            if (p && !map.has(p) && !/^(united|spain|latin|mexico|brasil|brazil|kingdom|states|españa)/i.test(p)) {
                map.set(p, base);
            }
        }
    }
    return map;
})();

/** Common non-ISO 2-letter localization spreadsheet abbreviations mapped to canonical tags. */
const NON_ISO_LANG_ALIASES = {
    sp: { full: 'es', base: 'es' },
    ge: { full: 'de', base: 'de' },
    jp: { full: 'ja', base: 'ja' },
    kr: { full: 'ko', base: 'ko' },
    cn: { full: 'zh', base: 'zh' },
    gr: { full: 'el', base: 'el' },
    cz: { full: 'cs', base: 'cs' },
    dk: { full: 'da', base: 'da' },
    se: { full: 'sv', base: 'sv' },
    br: { full: 'pt-br', base: 'pt' },
    tw: { full: 'zh-tw', base: 'zh' }
};

function normalizeLangTag(tag) {
    const clean = String(tag || '').trim().toLowerCase().replace(/_/g, '-');
    const match = /^([a-z]{2})(?:-([a-z0-9]{2,8}))?$/.exec(clean);
    if (!match) return { full: '', base: '' };
    if (!match[2] && NON_ISO_LANG_ALIASES[match[1]]) {
        return { ...NON_ISO_LANG_ALIASES[match[1]] };
    }
    return {
        full: match[2] ? `${match[1]}-${match[2]}` : match[1],
        base: match[1]
    };
}

/**
 * Extracts a normalized locale tag (`full` + `base`) from a spreadsheet column header
 * such as `"en_US"`, `"es-419"`, `"Español"`, `"French (France)"`, or `"EN (source)"`.
 * @param {string} cell
 * @returns {{ full: string, base: string }}
 */
export function parseHeaderLanguage(cell) {
    const raw = String(cell || '').trim().toLowerCase();
    if (!raw) return { full: '', base: '' };
    const direct = normalizeLangTag(raw);
    if (direct.base) return direct;

    // Check explicit parenthesized language codes/names like "Text(ja)" or "Copy (fr-FR)".
    const parenMatches = [...raw.matchAll(/\(([^)]+)\)/g)];
    for (const m of parenMatches) {
        const inner = String(m[1] || '').trim();
        if (!inner) continue;
        const pTag = normalizeLangTag(inner);
        if (pTag.base) return pTag;
        if (LANG_NAME_TO_CODE.has(inner)) {
            const base = LANG_NAME_TO_CODE.get(inner);
            return { full: base, base };
        }
    }

    // Strip common leading prefixes like "target  es", "source en-US", "translation fr".
    const leadStripped = raw
        .replace(/^(?:source|target|translation|traduccion|traducción|text|texto|lang|language|locale|col(?:umn)?)\b[\s:_-]+/i, '')
        .trim();
    if (leadStripped && leadStripped !== raw) {
        const lTag = normalizeLangTag(leadStripped);
        if (lTag.base) return lTag;
        if (LANG_NAME_TO_CODE.has(leadStripped)) {
            const base = LANG_NAME_TO_CODE.get(leadStripped);
            return { full: base, base };
        }
    }

    // Strip common parenthetical / trailing qualifiers like "(source)", "(target)", "(Mexico)"
    const stripped = raw
        .replace(/\s*\([^)]*\)\s*/g, ' ')
        .replace(/\s*(source|target|original|translation|texto|text)\s*$/i, '')
        .trim();
    const afterStrip = normalizeLangTag(stripped);
    if (afterStrip.base) return afterStrip;

    if (LANG_NAME_TO_CODE.has(stripped)) {
        const base = LANG_NAME_TO_CODE.get(stripped);
        return { full: base, base };
    }
    if (LANG_NAME_TO_CODE.has(raw)) {
        const base = LANG_NAME_TO_CODE.get(raw);
        return { full: base, base };
    }
    // Check leading code token like "en-us_text" or "es_419 target"
    const leadCode = /^([a-z]{2})[-_]([a-z0-9]{2,8})(?:\s|$|:)/i.exec(raw);
    if (leadCode) {
        return {
            full: `${leadCode[1]}-${leadCode[2]}`.toLowerCase(),
            base: leadCode[1].toLowerCase()
        };
    }
    return { full: '', base: '' };
}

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
    if (LANG_HEADER.test(header) || parseHeaderLanguage(header).base) return 'lang';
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

const MACHINE_KEY_TOKEN_RE = /^(?:[A-Za-z][A-Za-z0-9_.:-]*[_.:-][A-Za-z0-9_.:-]*|[A-Z][A-Z0-9_]{2,}|[a-z]+[A-Z][A-Za-z0-9]+|[A-Za-z]+\d+)$/;

/**
 * Checks whether a column before Source holds machine-style string identifiers
 * (e.g. `STR_START`, `btn_save`, `ui.menu.home`) rather than normal prose.
 * @param {string[][]} rows
 * @param {number} col
 * @param {number} sourceCol
 * @param {boolean} headerRow
 * @returns {boolean}
 */
function looksLikeMachineKeyColumn(rows, col, sourceCol, headerRow) {
    const start = headerRow ? 1 : 0;
    let sampled = 0;
    let matched = 0;
    for (let r = start; r < (rows?.length || 0) && sampled < 40; r++) {
        if (!String(rows[r]?.[sourceCol] || '').trim()) continue;
        const val = String(rows[r]?.[col] || '').trim();
        if (!val || /^<!--.*-->$/.test(val)) continue;
        sampled += 1;
        if (MACHINE_KEY_TOKEN_RE.test(val)) matched += 1;
    }
    return sampled >= 2 && matched / sampled >= 0.7;
}

/**
 * @param {string[][]} rows
 * @param {{ sourceLang?: string, targetLang?: string, hiddenCols?: number[]|Set<number>, headerRow?: boolean|null }} [options]
 * @returns {{ sourceCol: number, targetCol: number, keyCol: number, maxCharsCol: number, maxLinesCol: number, contextCol: number, headerRow: boolean, confidence: 'high'|'low' }}
 */
export function guessColumnRoles(rows, options = {}) {
    const headerRow = typeof options.headerRow === 'boolean'
        ? options.headerRow
        : rowLooksLikeHeader(rows?.[0] || []);
    const labels = headerRow ? (rows?.[0] || []) : [];
    const used = usedColumnIndexes(rows);
    const hiddenSet = options.hiddenCols instanceof Set
        ? options.hiddenCols
        : new Set(Array.isArray(options.hiddenCols) ? options.hiddenCols : []);
    const visibleUsed = used.filter((col) => !hiddenSet.has(col));
    const pool = visibleUsed.length >= 2 ? visibleUsed : used;

    const srcLang = normalizeLangTag(options.sourceLang);
    const tgtLang = normalizeLangTag(options.targetLang);

    /** @type {number[]} */
    const langs = [];
    let sourceCol = -1;
    let targetCol = -1;
    let keyCol = -1;
    let sourceExactLangCol = -1;
    let sourceBaseLangCol = -1;
    let targetExactLangCol = -1;
    let targetBaseLangCol = -1;
    let maxCharsCol = -1;
    let maxLinesCol = -1;
    let contextCol = -1;

    pool.forEach((col) => {
        const label = headerRow ? labels[col] : '';
        const kind = headerRow ? headerKind(label) : '';
        const parsedLang = headerRow ? parseHeaderLanguage(label) : { full: '', base: '' };

        if (kind === 'source' && sourceCol < 0) sourceCol = col;
        else if (kind === 'target' && targetCol < 0) targetCol = col;
        else if (kind === 'key' && keyCol < 0) keyCol = col;
        else if (kind === 'context' && contextCol < 0) contextCol = col;
        else if (kind === 'max_chars' && maxCharsCol < 0) maxCharsCol = col;
        else if (kind === 'max_lines' && maxLinesCol < 0) maxLinesCol = col;

        if (kind === 'lang' || parsedLang.base) {
            langs.push(col);
        }
        if (parsedLang.base && srcLang.base) {
            if (srcLang.full && parsedLang.full === srcLang.full && sourceExactLangCol < 0) {
                sourceExactLangCol = col;
            }
            if (parsedLang.base === srcLang.base && sourceBaseLangCol < 0) {
                sourceBaseLangCol = col;
            }
        }
        if (parsedLang.base && tgtLang.base) {
            if (tgtLang.full && parsedLang.full === tgtLang.full && targetExactLangCol < 0) {
                targetExactLangCol = col;
            }
            if (parsedLang.base === tgtLang.base && targetBaseLangCol < 0) {
                targetBaseLangCol = col;
            }
        }
    });

    // On multilingual sheets (2+ language columns), prefer explicit active language-pair
    // matches over generic "source"/"target"/"translation" headers.
    const isMultilingual = langs.length >= 2;
    let sourceMatched = sourceCol >= 0;
    let targetMatched = targetCol >= 0;

    if (sourceExactLangCol >= 0 && (isMultilingual || sourceCol < 0 || headerKind(labels[sourceCol]) === 'lang')) {
        sourceCol = sourceExactLangCol;
        sourceMatched = true;
    } else if (sourceBaseLangCol >= 0 && (isMultilingual || sourceCol < 0)) {
        sourceCol = sourceBaseLangCol;
        sourceMatched = true;
    }

    if (targetExactLangCol >= 0 && targetExactLangCol !== sourceCol && (isMultilingual || targetCol < 0 || headerKind(labels[targetCol]) === 'lang')) {
        targetCol = targetExactLangCol;
        targetMatched = true;
    } else if (targetBaseLangCol >= 0 && targetBaseLangCol !== sourceCol && (isMultilingual || targetCol < 0)) {
        targetCol = targetBaseLangCol;
        targetMatched = true;
    }

    if (sourceCol < 0 && langs[0] != null) sourceCol = langs[0];
    if (targetCol < 0 && langs[1] != null) {
        targetCol = langs.find((col) => col !== sourceCol) ?? -1;
    }

    const nonContentKinds = new Set(['key', 'context', 'max_chars', 'max_lines']);
    const bodyCols = pool.filter((col) => !headerRow || !nonContentKinds.has(headerKind(labels[col])));
    if (sourceCol < 0) sourceCol = bodyCols[0] ?? pool[0] ?? used[0] ?? 0;
    if (targetCol < 0) {
        targetCol = bodyCols.find((col) => col !== sourceCol) ?? pool.find((col) => col !== sourceCol) ?? sourceCol;
    }
    if (targetCol === sourceCol) {
        const other = pool.find((col) => col !== sourceCol) ?? used.find((col) => col !== sourceCol);
        if (other != null) targetCol = other;
    }
    if (maxCharsCol === sourceCol || maxCharsCol === targetCol) maxCharsCol = -1;
    if (maxLinesCol === sourceCol || maxLinesCol === targetCol || maxLinesCol === maxCharsCol) maxLinesCol = -1;
    if (contextCol === sourceCol || contextCol === targetCol || contextCol === maxCharsCol || contextCol === maxLinesCol) {
        contextCol = -1;
    }
    if (keyCol === sourceCol || keyCol === targetCol || keyCol === contextCol || keyCol === maxCharsCol || keyCol === maxLinesCol) {
        keyCol = -1;
    }
    if (keyCol < 0 && sourceCol > 0) {
        for (const col of pool) {
            if (col >= sourceCol) break;
            if (col === sourceCol || col === targetCol || col === contextCol || col === maxCharsCol || col === maxLinesCol) {
                continue;
            }
            if (looksLikeMachineKeyColumn(rows, col, sourceCol, headerRow)) {
                keyCol = col;
                break;
            }
        }
    }

    // High confidence when both Source and Target matched explicitly or via the active language pair,
    // or when a simple 2-language header sheet has exactly 2 language columns.
    const twoLangUnambiguous = langs.length === 2 && sourceCol !== targetCol;
    const confidence = (sourceMatched && targetMatched) || twoLangUnambiguous ? 'high' : 'low';

    return { sourceCol, targetCol, keyCol, maxCharsCol, maxLinesCol, contextCol, headerRow, confidence };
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
 * @param {{ headerRow?: boolean, hiddenCols?: number[]|Set<number> }} [options]
 * @returns {Array<{ index: number, letter: string, header: string, sample: string, hidden: boolean }>}
 */
export function columnChoices(rows, options = {}) {
    const headerRow = typeof options.headerRow === 'boolean'
        ? options.headerRow
        : rowLooksLikeHeader(rows?.[0] || []);
    const hiddenSet = options.hiddenCols instanceof Set
        ? options.hiddenCols
        : new Set(Array.isArray(options.hiddenCols) ? options.hiddenCols : []);
    return usedColumnIndexes(rows).map((index) => ({
        index,
        letter: columnLetter(index),
        header: headerRow ? String(rows[0]?.[index] || '').trim() : '',
        sample: sampleCell(rows, index, headerRow),
        hidden: hiddenSet.has(index)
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
 * @param {{ letter: string, header: string, sample: string, hidden?: boolean }} choice
 * @param {{ hiddenLabel?: string }} [options]
 * @returns {string}
 */
export function columnChoiceLabel(choice, options = {}) {
    const header = String(choice.header || '').trim();
    const base = header
        ? `${choice.letter} · ${header}`
        : (() => {
            const sample = clipSample(choice.sample);
            return sample ? `${choice.letter} · ${sample}` : choice.letter;
        })();
    if (choice.hidden) {
        const tag = options.hiddenLabel || 'hidden';
        return `${base} (${tag})`;
    }
    return base;
}

/**
 * Builds a compact all-columns mini-grid preview for the spreadsheet setup modal.
 * @param {string[][]} rows
 * @param {{ headerRow?: boolean, hiddenCols?: number[]|Set<number>, maxRows?: number, maxCols?: number }} [options]
 * @returns {{ columns: Array<{ index: number, letter: string, header: string, hidden: boolean }>, rows: string[][], truncatedCols: number }}
 */
export function previewAllColumnsGrid(rows, options = {}) {
    const headerRow = typeof options.headerRow === 'boolean'
        ? options.headerRow
        : rowLooksLikeHeader(rows?.[0] || []);
    const hiddenSet = options.hiddenCols instanceof Set
        ? options.hiddenCols
        : new Set(Array.isArray(options.hiddenCols) ? options.hiddenCols : []);
    const maxRows = Math.max(1, Number(options.maxRows) || 4);
    const maxCols = Math.max(1, Number(options.maxCols) || 30);

    const used = usedColumnIndexes(rows);
    const shownCols = used.slice(0, maxCols);
    const truncatedCols = Math.max(0, used.length - shownCols.length);
    const columns = shownCols.map((index) => ({
        index,
        letter: columnLetter(index),
        header: headerRow ? String(rows?.[0]?.[index] || '').trim() : '',
        hidden: hiddenSet.has(index)
    }));

    const start = headerRow ? 1 : 0;
    const sampleRows = [];
    for (let r = start; r < (rows?.length || 0) && sampleRows.length < maxRows; r++) {
        const row = rows[r];
        if (!row) continue;
        const values = shownCols.map((colIdx) => String(row[colIdx] || '').trim());
        if (!values.some(Boolean)) continue;
        sampleRows.push(values);
    }

    return { columns, rows: sampleRows, truncatedCols };
}

/**
 * Summarizes importable rows, pre-translated rows, and contributing sheets across active sheets.
 * @param {Array<{ rows: string[][], hidden?: boolean }>} sheets
 * @param {{ sourceCol: number, targetCol?: number, headerRow?: boolean, includeHiddenSheets?: boolean }} mapping
 * @returns {{ total: number, translated: number, activeSheets: number }}
 */
export function summarizeImportableSegments(sheets, mapping) {
    const sourceCol = Number(mapping?.sourceCol);
    if (!Number.isInteger(sourceCol) || sourceCol < 0) {
        return { total: 0, translated: 0, activeSheets: 0 };
    }
    const targetCol = Number(mapping?.targetCol);
    const hasTargetCol = Number.isInteger(targetCol) && targetCol >= 0;
    const list = Array.isArray(sheets) ? sheets : [];
    const includeHidden = Boolean(mapping?.includeHiddenSheets);
    const hasVisible = list.some((sheet) => !sheet.hidden);
    const start = mapping?.headerRow ? 1 : 0;
    let total = 0;
    let translated = 0;
    let activeSheets = 0;

    for (const sheet of list) {
        if (sheet.hidden && !includeHidden && hasVisible) continue;
        const rows = sheet.rows || [];
        let sheetRows = 0;
        for (let r = start; r < rows.length; r++) {
            if (!String(rows[r]?.[sourceCol] || '').trim()) continue;
            sheetRows += 1;
            if (hasTargetCol && String(rows[r]?.[targetCol] || '').trim() !== '') {
                translated += 1;
            }
        }
        if (sheetRows > 0) {
            total += sheetRows;
            activeSheets += 1;
        }
    }
    return { total, translated, activeSheets };
}

/**
 * Counts how many non-empty source rows will be imported across active sheets.
 * @param {Array<{ rows: string[][], hidden?: boolean }>} sheets
 * @param {{ sourceCol: number, headerRow?: boolean, includeHiddenSheets?: boolean }} mapping
 * @returns {number}
 */
export function countImportableSegments(sheets, mapping) {
    return summarizeImportableSegments(sheets, mapping).total;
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
 * @param {{ sourceCol: number, targetCol: number, keyCol?: number, maxCharsCol?: number, maxLinesCol?: number, contextCol?: number, headerRow: boolean, sheetName?: string, sheetPath?: string, refs?: string[][], odsTable?: number }} mapping
 * @returns {Array<object>}
 */
export function buildColumnEntries(rows, mapping) {
    const {
        sourceCol,
        targetCol,
        keyCol = -1,
        maxCharsCol = -1,
        maxLinesCol = -1,
        contextCol = -1,
        headerRow
    } = mapping;
    const start = headerRow ? 1 : 0;
    const perLineMode = headerRow && Number.isInteger(maxCharsCol) && maxCharsCol >= 0
        ? isPerLineLimitHeader(rows?.[0]?.[maxCharsCol])
        : false;
    const mappedCols = Array.from(new Set(
        [sourceCol, targetCol, keyCol, contextCol, maxCharsCol, maxLinesCol]
            .filter((c) => Number.isInteger(c) && c >= 0)
    ));
    const entries = [];

    for (let row = start; row < rows.length; row++) {
        const source = String(rows[row]?.[sourceCol] || '').trim();
        if (!source) continue;
        const target = String(rows[row]?.[targetCol] || '').trim();
        const lengthLimit = extractRowLengthLimit(rows[row], { maxCharsCol, maxLinesCol, perLineMode });
        const sheetKey = Number.isInteger(keyCol) && keyCol >= 0
            ? String(rows[row]?.[keyCol] || '').replace(/\s+/g, ' ').trim()
            : '';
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
            ...(entries.length === 0 && mappedCols.length > 0 ? { mappedCols } : {}),
            ...(sheetKey ? { msgctxt: sheetKey } : {}),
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
