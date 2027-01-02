// src/core/pseudoTranslate.js
// Pure tag- and printf-safe pseudo-translation engine for test exports (Node-testable, no DOM).
// Never mutates source document blocks.

import { compileTokenPattern, DEFAULT_TAG_PROFILE } from './tags/tagProfiles.js';
import { joinSegmentTranslationsForExport } from './segmentation.js';

/** Readable Latin-1 / Latin Extended-A substitution table safe across standard fonts. */
const ACCENT_MAP = Object.freeze({
    a: 'å', c: 'ç', d: 'đ', e: 'é', g: 'ğ', h: 'ĥ',
    i: 'î', k: 'ķ', l: 'ļ', n: 'ñ', o: 'ö', r: 'ř',
    s: 'š', t: 'ţ', u: 'ü', w: 'ŵ', y: 'ý', z: 'ž',
    A: 'Å', C: 'Ç', D: 'Đ', E: 'É', G: 'Ğ', H: 'Ĥ',
    I: 'Î', K: 'Ķ', L: 'Ļ', N: 'Ñ', O: 'Ö', R: 'Ř',
    S: 'Š', T: 'Ţ', U: 'Ü', W: 'Ŵ', Y: 'Ý', Z: 'Ž'
});

const VOWELS = new Set(['a', 'e', 'i', 'o', 'u', 'y', 'A', 'E', 'I', 'O', 'U', 'Y']);

/** Supplemental protected patterns shared across formats (printf, braces, entities, escapes). */
const SUPPLEMENTAL_PROTECTED_RE =
    /(?<![0-9%])%(?:\([a-zA-Z_][\w.]*\)(?:[#0+\- ]*\d*(?:\.\d+)?[hlL]?)?[diouxXeEfFgGcrs]|\d+\$(?:[#0+\- ]*\d*(?:\.\d+)?[hlL]?)?[diouxXeEfFgGcrs@]|[#0+\- ]*\.\d+[fFgGeE]|0\d+[diuxX]|(?:ll?|h|z)?[sdifuxXgeEoc@])(?![a-zA-Z0-9_])|\{\{[^{}\r\n]+\}\}|\{[^{}\r\n]+\}|&(?:[a-zA-Z][a-zA-Z0-9]*|#\d+|#x[0-9a-fA-F]+);|\\[nrt"'\\]|<[^>]+>/g;

/**
 * Collects and merges protected token spans inside `text`.
 * @param {string} text
 * @param {import('./tags/tagProfiles.js').TagProfile} profile
 * @returns {Array<{ start: number, end: number }>}
 */
function findProtectedSpans(text, profile) {
    /** @type {Array<{ start: number, end: number }>} */
    const spans = [];

    const collect = (re) => {
        re.lastIndex = 0;
        let match;
        while ((match = re.exec(text)) !== null) {
            if (!match[0].length) {
                re.lastIndex += 1;
                continue;
            }
            spans.push({ start: match.index, end: match.index + match[0].length });
        }
    };

    try {
        collect(compileTokenPattern(profile || DEFAULT_TAG_PROFILE, { global: true }));
    } catch {
        /* ignore malformed custom profile pattern */
    }
    collect(new RegExp(SUPPLEMENTAL_PROTECTED_RE.source, 'g'));

    if (spans.length <= 1) return spans;
    spans.sort((a, b) => a.start - b.start || b.end - a.end);

    const merged = [spans[0]];
    for (let i = 1; i < spans.length; i++) {
        const cur = spans[i];
        const prev = merged[merged.length - 1];
        if (cur.start <= prev.end) {
            if (cur.end > prev.end) prev.end = cur.end;
        } else {
            merged.push(cur);
        }
    }
    return merged;
}

/**
 * Transforms an unprotected text run into accented Latin characters.
 * @param {string} run
 * @returns {string}
 */
function accentRun(run) {
    let out = '';
    for (let i = 0; i < run.length; i++) {
        const ch = run[i];
        out += ACCENT_MAP[ch] ?? ch;
    }
    return out;
}

/**
 * Expands an unprotected text run by ~30 % using accented vowel elongation
 * (preserving word boundaries and staying readable).
 * @param {string} run
 * @param {number} extraNeeded
 * @returns {{ text: string, added: number }}
 */
function expandRun(run, extraNeeded) {
    if (extraNeeded <= 0 || !run) return { text: run, added: 0 };

    const letterMatches = [];
    const vowelPositions = [];
    for (let i = 0; i < run.length; i++) {
        const ch = run[i];
        if (/[A-Za-z]/.test(ch)) {
            letterMatches.push(i);
            if (VOWELS.has(ch)) vowelPositions.push(i);
        }
    }
    if (!letterMatches.length) return { text: run, added: 0 };

    const targets = vowelPositions.length ? vowelPositions : letterMatches;
    /** @type {Map<number, number>} */
    const dupCounts = new Map();
    for (let k = 0; k < extraNeeded; k++) {
        const pos = targets[Math.floor((k * targets.length) / extraNeeded)];
        dupCounts.set(pos, (dupCounts.get(pos) || 0) + 1);
    }

    let out = '';
    let added = 0;
    for (let i = 0; i < run.length; i++) {
        const ch = run[i];
        const mapped = ACCENT_MAP[ch] ?? ch;
        out += mapped;
        const extra = dupCounts.get(i) || 0;
        if (extra > 0) {
            const fill = ACCENT_MAP[ch.toLowerCase()] ?? mapped;
            out += fill.repeat(extra);
            added += extra;
        }
    }
    return { text: out, added };
}

/**
 * Pseudo-translates a single string while preserving all inline tags, placeholders,
 * printf tokens, HTML/XML entities, escape sequences, and leading/trailing whitespace.
 * @param {string} text
 * @param {{
 *   profile?: import('./tags/tagProfiles.js').TagProfile,
 *   expand?: boolean,
 *   brackets?: boolean
 * }} [options]
 * @returns {string}
 */
export function pseudoTranslateText(text, options = {}) {
    const raw = String(text ?? '');
    if (!raw.trim()) return raw;

    const profile = options.profile || DEFAULT_TAG_PROFILE;
    const expand = options.expand !== false;
    const brackets = options.brackets !== false;

    const leadMatch = raw.match(/^\s*/);
    const trailMatch = raw.match(/\s*$/);
    const leading = leadMatch ? leadMatch[0] : '';
    const trailing = trailMatch ? trailMatch[0] : '';
    const inner = raw.slice(leading.length, raw.length - trailing.length);
    if (!inner) return raw;

    const spans = findProtectedSpans(inner, profile);
    /** @type {Array<{ protected: boolean, text: string }>} */
    const parts = [];
    let cursor = 0;
    for (const span of spans) {
        if (span.start > cursor) {
            parts.push({ protected: false, text: inner.slice(cursor, span.start) });
        }
        parts.push({ protected: true, text: inner.slice(span.start, span.end) });
        cursor = span.end;
    }
    if (cursor < inner.length) {
        parts.push({ protected: false, text: inner.slice(cursor) });
    }

    const translatableLength = parts.reduce(
        (sum, p) => (p.protected ? sum : sum + p.text.replace(/[^A-Za-z]/g, '').length),
        0
    );
    const totalExtra =
        expand && translatableLength >= 3
            ? Math.max(2, Math.round(translatableLength * 0.3))
            : 0;

    let remainingExtra = totalExtra;
    let remainingLetters = translatableLength;

    const transformed = parts
        .map((part) => {
            if (part.protected) return part.text;
            const partLetters = part.text.replace(/[^A-Za-z]/g, '').length;
            if (!expand || remainingExtra <= 0 || partLetters === 0) {
                return accentRun(part.text);
            }
            const share =
                partLetters >= remainingLetters
                    ? remainingExtra
                    : Math.round((remainingExtra * partLetters) / remainingLetters);
            const { text: expandedText, added } = expandRun(part.text, share);
            remainingExtra -= added;
            remainingLetters -= partLetters;
            return expandedText;
        })
        .join('');

    const wrapped = brackets ? `[${transformed}]` : transformed;
    return `${leading}${wrapped}${trailing}`;
}

/**
 * Produces a deep-cloned copy of `documentBlocks` filled with pseudo-translated targets
 * without mutating the original array or any block/segment objects.
 * @param {Array<object>} documentBlocks
 * @param {{
 *   profile?: import('./tags/tagProfiles.js').TagProfile,
 *   expand?: boolean,
 *   brackets?: boolean
 * }} [options]
 * @returns {Array<object>}
 */
export function buildPseudoTranslatedBlocks(documentBlocks, options = {}) {
    if (!Array.isArray(documentBlocks)) return [];

    return documentBlocks.map((block) => {
        if (!block || typeof block !== 'object') return block;

        if (block.isHeader || block._poObsoleteOnly) {
            return { ...block };
        }

        const cloned = { ...block };

        if (Array.isArray(block.sentenceSegments)) {
            cloned.sentenceSegments = block.sentenceSegments.map((seg) => {
                if (!seg || typeof seg !== 'object') return seg;
                const orig = String(seg.original ?? '');
                const pseudo = orig.trim() ? pseudoTranslateText(orig, options) : orig;
                return {
                    ...seg,
                    translation: pseudo,
                    isTranslated: Boolean(pseudo.trim())
                };
            });
            if (typeof block.msgstr === 'string') {
                cloned.msgstr = joinSegmentTranslationsForExport(cloned.sentenceSegments);
            }
        } else if (typeof block.msgid === 'string' && block.msgid.trim()) {
            cloned.msgstr = pseudoTranslateText(block.msgid, options);
        }

        if (Array.isArray(block.msgstrPlural)) {
            const pluralSource = String(block.msgid_plural ?? block.msgidPlural ?? block.msgid ?? '');
            cloned.msgstrPlural = block.msgstrPlural.map((_, idx) => {
                const src = idx === 0 ? String(block.msgid ?? pluralSource) : pluralSource;
                return src.trim() ? pseudoTranslateText(src, options) : src;
            });
        }

        return cloned;
    });
}

/**
 * Inserts `-pseudo` before the final file extension (e.g. `app.po` -> `app-pseudo.po`).
 * @param {string} fileName
 * @returns {string}
 */
export function buildPseudoExportFilename(fileName) {
    const raw = String(fileName || 'export').trim() || 'export';
    if (/-pseudo(\.[^./\\]+)?$/i.test(raw)) return raw;
    const dot = raw.lastIndexOf('.');
    if (dot > 0) {
        return `${raw.slice(0, dot)}-pseudo${raw.slice(dot)}`;
    }
    return `${raw}-pseudo`;
}
