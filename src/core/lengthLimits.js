// src/core/lengthLimits.js
// Pure character and line limit parsing, counting, evaluation, and formatting helpers.
// Zero-false-positive policy: only explicit char/line constraints are accepted.

import { extractTags } from './inlineTokens.js';
import { DEFAULT_TAG_PROFILE } from './tags/tagProfiles.js';

const MAX_CHAR_LIMIT = 100000;
const MAX_LINE_LIMIT = 1000;

const XLIFF_CHAR_UNITS = new Set(['char', 'character', 'characters']);
const LINE_BREAK_TAG_RE = /^<br\s*\/?>$/i;

/**
 * @typedef {'xliff' | 'comment' | 'spreadsheet'} LengthLimitSource
 */

/**
 * @typedef {object} SegmentLengthLimit
 * @property {number} [maxChars]
 * @property {number} [maxCharsPerLine]
 * @property {number} [maxLines]
 * @property {LengthLimitSource} [source]
 */

/**
 * @typedef {object} LengthLimitEvaluation
 * @property {number} totalChars
 * @property {number} lineCount
 * @property {number} longestLine
 * @property {SegmentLengthLimit} limit
 * @property {boolean} exceedsTotal
 * @property {boolean} exceedsLineChars
 * @property {boolean} exceedsLines
 * @property {boolean} exceeded
 */

/**
 * Validates and normalizes a raw limit object into positive integer bounds.
 * Returns null when no valid numeric constraint remains.
 * @param {unknown} raw
 * @returns {SegmentLengthLimit | null}
 */
export function normalizeLengthLimit(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const input = /** @type {Record<string, unknown>} */ (raw);
    /** @type {SegmentLengthLimit} */
    const out = {};

    const toBoundedInt = (val, max) => {
        if (val == null || val === '') return undefined;
        const n = typeof val === 'number' ? val : Number(String(val).trim());
        if (!Number.isFinite(n) || !Number.isInteger(n) || n < 1 || n > max) return undefined;
        return n;
    };

    const maxChars = toBoundedInt(input.maxChars, MAX_CHAR_LIMIT);
    const maxCharsPerLine = toBoundedInt(input.maxCharsPerLine, MAX_CHAR_LIMIT);
    const maxLines = toBoundedInt(input.maxLines, MAX_LINE_LIMIT);

    if (maxChars !== undefined) out.maxChars = maxChars;
    if (maxCharsPerLine !== undefined) out.maxCharsPerLine = maxCharsPerLine;
    if (maxLines !== undefined) out.maxLines = maxLines;

    if (out.maxChars === undefined && out.maxCharsPerLine === undefined && out.maxLines === undefined) {
        return null;
    }

    if (input.source === 'xliff' || input.source === 'comment' || input.source === 'spreadsheet') {
        out.source = input.source;
    }

    return out;
}

/**
 * Parses a spreadsheet limit cell value.
 * Accepts strict integers (`40`) or `chars x lines` (`40x2`, `40×2`, `40*2`, `全角20x1行`, `半角40×2行`).
 * Rejects units (`px`, `pt`, `%`), decimals, ranges, or prose.
 * @param {unknown} value
 * @param {{ perLineMode?: boolean }} [options]
 * @returns {SegmentLengthLimit | null}
 */
export function parseLimitCellValue(value, { perLineMode = false } = {}) {
    const trimmed = String(value ?? '').trim();
    if (!trimmed) return null;

    const dimsMatch = /^(?:(?:全角|半角)\s*)?(\d+)\s*(?:文字)?\s*[x×*]\s*(\d+)\s*行?$/i.exec(trimmed);
    if (dimsMatch) {
        return normalizeLengthLimit({
            maxCharsPerLine: Number(dimsMatch[1]),
            maxLines: Number(dimsMatch[2]),
            source: 'spreadsheet'
        });
    }

    const intMatch = /^(\d+)$/.exec(trimmed);
    if (intMatch) {
        const n = Number(intMatch[1]);
        return normalizeLengthLimit(
            perLineMode
                ? { maxCharsPerLine: n, source: 'spreadsheet' }
                : { maxChars: n, source: 'spreadsheet' }
        );
    }

    return null;
}

/**
 * Parses a spreadsheet `Max lines` cell value (strict positive integer).
 * @param {unknown} value
 * @returns {number | null}
 */
export function parseMaxLinesCellValue(value) {
    const trimmed = String(value ?? '').trim();
    if (!trimmed) return null;
    const match = /^(\d+)$/.exec(trimmed);
    if (!match) return null;
    const n = Number(match[1]);
    if (!Number.isInteger(n) || n < 1 || n > MAX_LINE_LIMIT) return null;
    return n;
}

/**
 * Extracts a character limit from an XLIFF 1.2 `<trans-unit>` element.
 * Strictly requires `size-unit="char"` / `"character"` / `"characters"` because
 * XLIFF 1.2 defaults omitted `size-unit` to `pixel`.
 * @param {Element | null | undefined} tuElement
 * @returns {SegmentLengthLimit | null}
 */
export function parseXliffLengthLimit(tuElement) {
    if (!tuElement || typeof tuElement.getAttribute !== 'function') return null;

    const candidates = [tuElement];
    const sourceEl = tuElement.getElementsByTagName?.('source')?.[0];
    const targetEl = tuElement.getElementsByTagName?.('target')?.[0];
    if (sourceEl) candidates.push(sourceEl);
    if (targetEl) candidates.push(targetEl);

    for (const el of candidates) {
        if (!el || typeof el.getAttribute !== 'function') continue;
        const maxWidthRaw = el.getAttribute('maxwidth');
        if (maxWidthRaw == null || String(maxWidthRaw).trim() === '') continue;
        const sizeUnit = String(el.getAttribute('size-unit') || '').trim().toLowerCase();
        if (!XLIFF_CHAR_UNITS.has(sizeUnit)) continue;
        const normalized = normalizeLengthLimit({
            maxChars: maxWidthRaw,
            source: 'xliff'
        });
        if (normalized) return normalized;
    }

    return null;
}

/**
 * Extracts a character limit from XLIFF 2.0/2.1 `<unit>` / `<segment>` elements
 * when explicitly character-based (`sizeRestriction` / `slr:sizeRestriction`).
 * @param {Element | null | undefined} unitEl
 * @param {Element | null | undefined} segEl
 * @returns {SegmentLengthLimit | null}
 */
export function parseXliff2LengthLimit(unitEl, segEl) {
    const candidates = [segEl, unitEl].filter(Boolean);
    for (const el of candidates) {
        if (!el || typeof el.getAttribute !== 'function') continue;
        const slrAttr = el.getAttribute('slr:sizeRestriction') ?? el.getAttribute('sizeRestriction');
        if (slrAttr == null || String(slrAttr).trim() === '') continue;

        const profile = String(
            el.getAttribute('slr:storageRestriction') ||
            el.getAttribute('size-unit') ||
            unitEl?.getAttribute?.('slr:storageRestriction') ||
            unitEl?.getAttribute?.('slr:generalProfile') ||
            unitEl?.getAttribute?.('size-unit') ||
            ''
        ).trim().toLowerCase();

        if (/byte|pixel|px|point|pt|percent|%/.test(profile)) continue;
        if (profile && !/char|unicode|utf|codepoint/.test(profile)) continue;

        // XLIFF 2.x sizeRestriction can be "max" or "min,max".
        const raw = String(slrAttr).trim();
        const match = /^(?:\d+\s*,\s*)?(\d+)$/.exec(raw);
        if (!match) continue;
        const normalized = normalizeLengthLimit({
            maxChars: Number(match[1]),
            source: 'xliff'
        });
        if (normalized) return normalized;
    }
    return null;
}

/**
 * Parses explicit character and line limit statements from developer comments.
 * Strictly ignores pixel widths, percentages, versions, and bare numbers.
 * @param {string[] | string | null | undefined} comments
 * @returns {SegmentLengthLimit | null}
 */
export function parseCommentLengthLimit(comments) {
    if (!comments) return null;
    const lines = Array.isArray(comments) ? comments : [comments];
    /** @type {SegmentLengthLimit} */
    const found = {};

    for (const rawLine of lines) {
        const line = String(rawLine ?? '').replace(/^\s*#\.?\s*/, '').trim();
        if (!line) continue;

        // 1. "40x2 chars", "max 40x2", "limit: 40x2", "40 chars x 2 lines"
        const dimsUnit = /(?:max(?:imum)?|limit|l[ií]mite|m[aá]x(?:imo)?)\s*[:=]?\s*(\d+)\s*[x×*]\s*(\d+)\b(?!\s*(?:px|pixels?|pt|points?|bytes?|%))/i.exec(line)
            || /\b(\d+)\s*[x×*]\s*(\d+)\s*(?:chars?|characters?|caracteres)\b/i.exec(line)
            || /\b(\d+)\s*(?:chars?|characters?|caracteres)\s*[x×*]\s*(\d+)\s*(?:lines?|l[ií]neas?)\b/i.exec(line);
        if (dimsUnit) {
            if (!found.maxCharsPerLine) found.maxCharsPerLine = Number(dimsUnit[1]);
            if (!found.maxLines) found.maxLines = Number(dimsUnit[2]);
            continue;
        }

        // 2. Per-line char limits: "max 38 chars/line", "38 chars per line", "cpl: 42"
        const perLineMatch =
            /(?:max(?:imum)?|up to|at most|m[aá]x(?:imo)?|hasta)\s*(?:of\s+|de\s+)?(\d+)\s*(?:chars?|characters?|caracteres|car\.?)\s*(?:\/|per|por)\s*(?:line|l[ií]nea)\b/i.exec(line)
            || /\b(\d+)\s*(?:chars?|characters?|caracteres)\s*(?:\/|per|por)\s*(?:line|l[ií]nea)\b/i.exec(line)
            || /(?:chars?\s*(?:\/|per)\s*line|cpl|max[_\s-]?chars?[_\s-]?per[_\s-]?line)\s*[:=]\s*(\d+)\b(?!\s*(?:px|pixels?|pt|points?|bytes?|%))/i.exec(line);
        if (perLineMatch && !found.maxCharsPerLine) {
            found.maxCharsPerLine = Number(perLineMatch[1]);
        }

        // 3. Max lines: "max 2 lines", "max_lines: 2", or ", 2 lines" paired with per-line chars
        const maxLinesMatch =
            /(?:max(?:imum)?|up to|at most|m[aá]x(?:imo)?|hasta)\s*(\d+)\s*(?:lines?|l[ií]neas?)\b/i.exec(line)
            || /(?:max[_\s-]?lines?|line[_\s-]?limit|l[ií]neas?[_\s-]?m[aá]x(?:imas)?)\s*[:=]\s*(\d+)\b/i.exec(line)
            || (perLineMatch ? /[,;]\s*(\d+)\s*(?:lines?|l[ií]neas?)\b/i.exec(line) : null);
        if (maxLinesMatch && !found.maxLines) {
            found.maxLines = Number(maxLinesMatch[1]);
        }

        // 4. Total max chars (excluding per-line and non-char units)
        const totalMatch =
            /(?:max(?:imum)?|up to|at most|limit|m[aá]x(?:imo)?|hasta|l[ií]mite)\s*(?:of\s+|de\s+)?(\d+)\s*(?:chars?|characters?|caracteres)\b(?!\s*(?:\/|per|por)\s*(?:line|l[ií]nea))/i.exec(line)
            || /(?:max[_\s-]?(?:length|len|chars?|width)|char(?:acter)?[_\s-]?limit|longitud[_\s-]?m[aá]x(?:ima)?|l[ií]mite[_\s-]?(?:de[_\s-]?)?caracteres)\s*[:=]\s*(\d+)\b(?!\s*(?:px|pixels?|pt|points?|bytes?|%))/i.exec(line);
        if (totalMatch && !found.maxChars && !perLineMatch) {
            found.maxChars = Number(totalMatch[1]);
        }
    }

    return normalizeLengthLimit({ ...found, source: 'comment' });
}

/**
 * Resolves the effective length limit for a document block.
 * Explicit `block.lengthLimit` fields win over comment-derived fields.
 * @param {object | null | undefined} block
 * @returns {SegmentLengthLimit | null}
 */
export function resolveBlockLengthLimit(block) {
    if (!block) return null;
    const explicit = normalizeLengthLimit(block.lengthLimit);
    const fromComments = parseCommentLengthLimit(block.comments);
    if (!explicit) return fromComments;
    if (!fromComments) return explicit;
    return normalizeLengthLimit({
        ...fromComments,
        ...explicit,
        source: explicit.source || fromComments.source
    });
}

/**
 * Strips invisible markup tags (`<b>`, `<g>`, `<pc>`, etc.) while preserving
 * literal placeholder tokens (`{name}`, `%s`, `%1$s`, `$1`, etc.) and turning
 * `<br>` / `<br/>` tags into real line breaks (`\n`) for accurate counting.
 * @param {string} text
 * @param {import('./tags/tagProfiles.js').TagProfile} [tagProfile]
 * @returns {string}
 */
export function stripMarkupForLimitCount(text, tagProfile = DEFAULT_TAG_PROFILE) {
    const source = String(text ?? '');
    if (!source) return '';
    const tags = extractTags(source, tagProfile);
    if (tags.length === 0) return source;

    let result = '';
    let cursor = 0;
    for (const tag of tags) {
        if (tag.index > cursor) {
            result += source.slice(cursor, tag.index);
        }
        if (tag.kind === 'var') {
            result += tag.token;
        } else if (LINE_BREAK_TAG_RE.test(tag.token)) {
            result += '\n';
        }
        cursor = tag.index + tag.token.length;
    }
    if (cursor < source.length) {
        result += source.slice(cursor);
    }
    return result;
}

/**
 * Counts visible characters after stripping invisible markup tags while keeping
 * literal placeholders (`{name}`, `%s`, etc.) and trimming a single trailing `\n`.
 * @param {string} text
 * @param {import('./tags/tagProfiles.js').TagProfile} [tagProfile]
 * @returns {number}
 */
export function countVisibleChars(text, tagProfile = DEFAULT_TAG_PROFILE) {
    let visible = stripMarkupForLimitCount(text, tagProfile).replace(/\r\n?/g, '\n');
    if (visible.endsWith('\n')) {
        visible = visible.slice(0, -1);
    }
    return visible.length;
}

/**
 * Evaluates a text string against an explicit character/line limit.
 * @param {string} text
 * @param {SegmentLengthLimit | null | undefined} limit
 * @param {import('./tags/tagProfiles.js').TagProfile} [tagProfile]
 * @returns {LengthLimitEvaluation | null}
 */
export function evaluateLengthLimit(text, limit, tagProfile = DEFAULT_TAG_PROFILE) {
    const normalized = normalizeLengthLimit(limit);
    if (!normalized) return null;

    let visible = stripMarkupForLimitCount(text, tagProfile).replace(/\r\n?/g, '\n');
    // Ignore a single trailing newline (e.g. an open empty trailing line or PO trailing \n) when counting occupied lines.
    if (visible.endsWith('\n')) {
        visible = visible.slice(0, -1);
    }
    const lines = visible.split('\n');
    const totalChars = visible.length;
    const lineCount = totalChars === 0 ? 0 : lines.length;
    const longestLine = totalChars === 0 ? 0 : Math.max(...lines.map((line) => line.length));

    const exceedsTotal = Boolean(normalized.maxChars && totalChars > normalized.maxChars);
    const exceedsLineChars = Boolean(normalized.maxCharsPerLine && longestLine > normalized.maxCharsPerLine);
    const exceedsLines = Boolean(normalized.maxLines && lineCount > normalized.maxLines);

    return {
        totalChars,
        lineCount,
        longestLine,
        limit: normalized,
        exceedsTotal,
        exceedsLineChars,
        exceedsLines,
        exceeded: exceedsTotal || exceedsLineChars || exceedsLines
    };
}

/**
 * Formats a compact `.char-count` readout using consistent spaced slashes.
 * @param {LengthLimitEvaluation | null} evaluation
 * @returns {string}
 */
export function formatCharCountReadout(evaluation) {
    if (!evaluation) return '';
    const { totalChars, lineCount, longestLine, limit } = evaluation;

    if (limit.maxCharsPerLine && limit.maxLines) {
        return `${longestLine} / ${limit.maxCharsPerLine} · ${lineCount} / ${limit.maxLines}`;
    }
    if (limit.maxCharsPerLine) {
        return `${longestLine} / ${limit.maxCharsPerLine}`;
    }
    if (limit.maxChars && limit.maxLines) {
        return `${totalChars} / ${limit.maxChars} · ${lineCount} / ${limit.maxLines}`;
    }
    if (limit.maxChars) {
        return `${totalChars} / ${limit.maxChars}`;
    }
    if (limit.maxLines) {
        return `${totalChars} · ${lineCount} / ${limit.maxLines}`;
    }
    return String(totalChars);
}

/**
 * Formats a plain-language tooltip breakdown for an active length limit.
 * @param {LengthLimitEvaluation | null} evaluation
 * @param {(key: string, vars?: Record<string, string|number>) => string} [tFn]
 * @returns {string}
 */
export function buildLimitTooltipText(evaluation, tFn) {
    if (!evaluation) return '';
    const tr = typeof tFn === 'function'
        ? tFn
        : (key, vars = {}) => {
            const fallback = {
                limit_tooltip_chars: 'Characters: {count} / {max}',
                limit_tooltip_line_chars: 'Longest line: {count} / {max}',
                limit_tooltip_lines: 'Lines: {count} / {max}',
                limit_tooltip_exceeded: 'Over limit'
            }[key] || key;
            return Object.entries(vars).reduce((acc, [k, v]) => acc.replace(`{${k}}`, String(v)), fallback);
        };

    const parts = [];
    const { totalChars, lineCount, longestLine, limit, exceeded } = evaluation;
    if (limit.maxCharsPerLine) {
        parts.push(tr('limit_tooltip_line_chars', { count: longestLine, max: limit.maxCharsPerLine }));
    } else if (limit.maxChars) {
        parts.push(tr('limit_tooltip_chars', { count: totalChars, max: limit.maxChars }));
    }
    if (limit.maxLines) {
        parts.push(tr('limit_tooltip_lines', { count: lineCount, max: limit.maxLines }));
    }
    if (exceeded) {
        parts.push(tr('limit_tooltip_exceeded'));
    }
    return parts.join(' · ');
}
