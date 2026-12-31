// src/core/regexReplace.js
// Pure tag-safe Regex compilation, ReDoS guard, matching, and preview planning.

import { extractTags } from './inlineTokens.js';
import { DEFAULT_TAG_PROFILE } from './tags/tagProfiles.js';
import { replaceAllOutsideTags } from './editorFilterUtils.js';

export const MAX_REGEX_LENGTH = 500;
export const MAX_MATCHES_PER_RUN = 500;

/**
 * Finds groups `(...)` in a pattern (ignoring escaped parens and char classes)
 * and checks whether any quantified group wraps another quantifier or an
 * overlapping alternation like `(a|aa)+` that could trigger catastrophic backtracking.
 * @param {string} pattern
 * @returns {boolean}
 */
export function isRegexPatternSafe(pattern) {
    const src = String(pattern ?? '');
    if (src.length > MAX_REGEX_LENGTH) return false;

    /** @type {Array<{ start: number, hasQuantifier: boolean, hasAlternation: boolean, branches: string[] }>} */
    const stack = [];
    let inCharClass = false;
    let escaped = false;

    const isQuantifierStart = (index) => {
        if (index >= src.length) return false;
        const ch = src[index];
        if (ch === '+' || ch === '*') return true;
        if (ch === '{') {
            return /^\{\d+(?:,\d*)?\}/.test(src.slice(index));
        }
        return false;
    };

    const isRepeatQuantifier = (index) => {
        if (index >= src.length) return false;
        const ch = src[index];
        if (ch === '+' || ch === '*') return true;
        if (ch === '{') {
            const m = /^\{\d+(?:,(\d*))?\}/.exec(src.slice(index));
            if (!m) return false;
            // `{1}` or `{0,1}` is not unbounded repetition.
            const max = m[1];
            if (max === undefined) {
                const exact = Number(m[0].slice(1, -1));
                return exact > 1;
            }
            return max === '' || Number(max) > 1;
        }
        return false;
    };

    for (let i = 0; i < src.length; i += 1) {
        const ch = src[i];
        if (escaped) {
            escaped = false;
            continue;
        }
        if (ch === '\\') {
            escaped = true;
            continue;
        }
        if (inCharClass) {
            if (ch === ']') inCharClass = false;
            continue;
        }
        if (ch === '[') {
            inCharClass = true;
            continue;
        }
        if (ch === '(') {
            stack.push({ start: i, hasQuantifier: false, hasAlternation: false, branches: [] });
            continue;
        }
        if (ch === ')') {
            const group = stack.pop();
            if (!group) continue;
            const inner = src.slice(group.start + 1, i);
            const strippedInner = inner.replace(/^\?(?::|=|!|<=|<!|<[^>]+>)/, '');
            const quantifiedAfter = isRepeatQuantifier(i + 1);

            if (quantifiedAfter) {
                if (group.hasQuantifier) return false;
                // Overlapping alternation inside a repeated group: e.g. (a|aa)+, (\w|\d)+, (.|x)*
                if (group.hasAlternation && hasOverlappingAlternation(strippedInner)) {
                    return false;
                }
                // Classic (.*)+ already caught by hasQuantifier; also catch (.|.)+
                if (/^\s*\.+\s*$/.test(strippedInner)) return false;
            }

            if (stack.length > 0 && (group.hasQuantifier || isQuantifierStart(i + 1))) {
                stack[stack.length - 1].hasQuantifier = true;
            }
            continue;
        }
        if (ch === '|' && stack.length > 0) {
            stack[stack.length - 1].hasAlternation = true;
            continue;
        }
        if (isRepeatQuantifier(i) && stack.length > 0) {
            stack[stack.length - 1].hasQuantifier = true;
        }
    }

    return true;
}

/**
 * Heuristic check for top-level alternation branches inside a repeated group
 * that can match the same leading character (e.g. `a|aa`, `a|a?`, `\w|\d`).
 * @param {string} inner
 * @returns {boolean}
 */
function hasOverlappingAlternation(inner) {
    const branches = splitTopLevelAlternation(inner);
    if (branches.length < 2) return false;
    const seen = new Set();
    for (const branch of branches) {
        const clean = branch.trim();
        if (!clean) return true; // empty branch inside repeated group like (a|)+
        if (clean.includes('.')) return true;
        if (clean.startsWith('\\w') || clean.startsWith('\\d') || clean.startsWith('\\s')) {
            return true;
        }
        const first = clean[0];
        if (seen.has(first)) return true;
        seen.add(first);
    }
    return false;
}

/** @param {string} src @returns {string[]} */
function splitTopLevelAlternation(src) {
    const parts = [];
    let depth = 0;
    let inClass = false;
    let escaped = false;
    let start = 0;
    for (let i = 0; i < src.length; i += 1) {
        const ch = src[i];
        if (escaped) {
            escaped = false;
            continue;
        }
        if (ch === '\\') {
            escaped = true;
            continue;
        }
        if (inClass) {
            if (ch === ']') inClass = false;
            continue;
        }
        if (ch === '[') {
            inClass = true;
            continue;
        }
        if (ch === '(') depth += 1;
        else if (ch === ')' && depth > 0) depth -= 1;
        else if (ch === '|' && depth === 0) {
            parts.push(src.slice(start, i));
            start = i + 1;
        }
    }
    parts.push(src.slice(start));
    return parts;
}

/**
 * Compiles a user-supplied regex safely with length, ReDoS, and Unicode-mode fallback checks.
 * Uses `'u'` mode when `\p{...}` / `\u{...}` is present or valid, falling back to non-`'u'`
 * when the user writes common escapes like `\-` that are valid in standard JS regex.
 * @param {string} pattern
 * @param {{ caseSensitive?: boolean, global?: boolean }} [options]
 * @returns {{ ok: true, regex: RegExp } | { ok: false, errorCode: 'empty'|'too_long'|'unsafe'|'syntax', detail?: string }}
 */
export function compileSafeRegex(pattern, { caseSensitive = false, global = false } = {}) {
    const src = String(pattern ?? '');
    if (!src) return { ok: false, errorCode: 'empty' };
    if (src.length > MAX_REGEX_LENGTH) return { ok: false, errorCode: 'too_long' };
    if (!isRegexPatternSafe(src)) return { ok: false, errorCode: 'unsafe' };

    const baseFlags = `${global ? 'g' : ''}${caseSensitive ? '' : 'i'}`;
    const needsUnicode = /\\[pP]\{|\\u\{/.test(src);

    try {
        return { ok: true, regex: new RegExp(src, `${baseFlags}u`) };
    } catch (unicodeErr) {
        if (needsUnicode) {
            return {
                ok: false,
                errorCode: 'syntax',
                detail: unicodeErr instanceof Error ? unicodeErr.message : String(unicodeErr)
            };
        }
        try {
            return { ok: true, regex: new RegExp(src, baseFlags) };
        } catch (err) {
            return {
                ok: false,
                errorCode: 'syntax',
                detail: err instanceof Error ? err.message : String(err)
            };
        }
    }
}

/**
 * Tests whether `haystack` matches `query` in literal or regex mode.
 * @param {string} haystack
 * @param {string} query
 * @param {{ caseSensitive?: boolean, useRegex?: boolean }} [options]
 * @returns {{ matched: boolean, errorCode?: string }}
 */
export function textMatchesQuery(haystack, query, { caseSensitive = false, useRegex = false } = {}) {
    const text = String(haystack ?? '');
    const needle = String(query ?? '');
    if (!needle) return { matched: true };

    if (!useRegex) {
        const matched = caseSensitive
            ? text.includes(needle)
            : text.toLowerCase().includes(needle.toLowerCase());
        return { matched };
    }

    const compiled = compileSafeRegex(needle, { caseSensitive, global: false });
    if (!compiled.ok) return { matched: false, errorCode: compiled.errorCode };
    return { matched: compiled.regex.test(text) };
}

/**
 * Applies standard JS replacement sequences (`$1`..`$99`, `$&`, `$$`, `` $` ``, `$'`)
 * for a single regex match.
 * @param {RegExpExecArray} match
 * @param {string} source
 * @param {string} replacement
 * @returns {string}
 */
function expandReplacement(match, source, replacement) {
    return replacement.replace(/\$([&`'\$]|\d{1,2})/g, (token, ref) => {
        if (ref === '$') return '$';
        if (ref === '&') return match[0];
        if (ref === '`') return source.slice(0, match.index);
        if (ref === "'") return source.slice(match.index + match[0].length);
        const idx = Number(ref);
        if (idx >= 1 && idx < match.length) return match[idx] ?? '';
        // If two digits didn't match (e.g. $10 with only 1 group), fall back to single digit if valid.
        if (ref.length === 2) {
            const first = Number(ref[0]);
            if (first >= 1 && first < match.length) {
                return (match[first] ?? '') + ref[1];
            }
        }
        return token;
    });
}

/**
 * Replaces regex matches in a plain-text run (no tags) with infinite-loop protection
 * for zero-length matches and a hard per-run match cap.
 * @param {string} run
 * @param {RegExp} regex Global RegExp
 * @param {string} replacement
 * @returns {{ text: string, matches: number }}
 */
function replaceInPlainRunWithStats(run, regex, replacement) {
    const source = String(run ?? '');
    const flags = regex.flags.includes('g') ? regex.flags : `${regex.flags}g`;
    const re = new RegExp(regex.source, flags);
    re.lastIndex = 0;

    let out = '';
    let lastIndex = 0;
    let matches = 0;

    while (matches < MAX_MATCHES_PER_RUN) {
        const match = re.exec(source);
        if (!match) break;

        out += source.slice(lastIndex, match.index);
        out += expandReplacement(match, source, replacement);
        matches += 1;

        const matchEnd = match.index + match[0].length;
        if (match[0].length === 0) {
            // Advance safely past zero-length match so patterns like `^`, `$`, `a*` terminate.
            if (match.index >= source.length) {
                lastIndex = source.length;
                break;
            }
            const nextChar = source[match.index];
            out += nextChar;
            lastIndex = match.index + 1;
            re.lastIndex = lastIndex;
        } else {
            lastIndex = matchEnd;
            re.lastIndex = matchEnd;
        }
    }

    if (lastIndex < source.length) {
        out += source.slice(lastIndex);
    }
    return { text: out, matches };
}

/**
 * Replaces regex matches in a plain-text run (no tags) with infinite-loop protection
 * for zero-length matches and a hard per-run match cap.
 * @param {string} run
 * @param {RegExp} regex Global RegExp
 * @param {string} replacement
 * @returns {string}
 */
export function replaceInPlainRun(run, regex, replacement) {
    return replaceInPlainRunWithStats(run, regex, replacement).text;
}

const GENERIC_PROTECTED_RE =
    /(<\/?[a-zA-Z][a-zA-Z0-9:_-]*(?:\s[^<>]*)?\/?>|\{[^{}]+\}|%\([^)]+\)[a-zA-Z]|%[0-9$]*[a-zA-Z@]|\$\{[^}]+\})/g;

/**
 * Merges format-profile tag spans with generic HTML/XML/placeholder spans so
 * regex replacements (e.g. `"([^"]*)"` -> `«$1»`) never mutate tag attributes
 * like `<b id="1">` or `<a href="https://example.com">` or printf placeholders.
 * @param {string} source
 * @param {import('./tags/tagProfiles.js').TagProfile} profile
 * @returns {Array<{ start: number, end: number }>}
 */
function collectProtectedSpans(source, profile) {
    /** @type {Array<{ start: number, end: number }>} */
    const raw = [];

    for (const tag of extractTags(source, profile)) {
        raw.push({ start: tag.index, end: tag.index + tag.token.length });
    }

    GENERIC_PROTECTED_RE.lastIndex = 0;
    let m;
    while ((m = GENERIC_PROTECTED_RE.exec(source)) !== null) {
        raw.push({ start: m.index, end: m.index + m[0].length });
    }

    if (raw.length <= 1) return raw;
    raw.sort((a, b) => a.start - b.start || b.end - a.end);

    const merged = [raw[0]];
    for (let i = 1; i < raw.length; i += 1) {
        const prev = merged[merged.length - 1];
        const curr = raw[i];
        if (curr.start <= prev.end) {
            if (curr.end > prev.end) prev.end = curr.end;
        } else {
            merged.push(curr);
        }
    }
    return merged;
}

/**
 * Replaces matches outside inline tags/placeholders.
 * Literal mode delegates to `replaceAllOutsideTags` so `$100` stays verbatim `$100`.
 * Regex mode applies `replaceInPlainRun` only to non-tag runs and verifies no stray
 * `⟦LVTAG` markers appear.
 * @param {string} text
 * @param {string} query
 * @param {string} replacement
 * @param {{ caseSensitive?: boolean, useRegex?: boolean, profile?: import('./tags/tagProfiles.js').TagProfile }} [options]
 * @returns {{ ok: true, text: string, changed: boolean, matched: boolean } | { ok: false, text: string, errorCode: string }}
 */
export function replaceTextOutsideTags(
    text,
    query,
    replacement,
    { caseSensitive = false, useRegex = false, profile = DEFAULT_TAG_PROFILE } = {}
) {
    const source = String(text ?? '');
    const rep = String(replacement ?? '');

    if (!query) {
        return { ok: true, text: source, changed: false, matched: false };
    }

    if (!useRegex) {
        const out = replaceAllOutsideTags(source, query, rep, caseSensitive, profile);
        const changed = out !== source;
        let matched = changed;
        if (!matched) {
            const needle = caseSensitive ? query : query.toLowerCase();
            if (/[<>{}]/.test(query)) {
                matched = (caseSensitive ? source : source.toLowerCase()).includes(needle);
            } else {
                const tags = extractTags(source, profile);
                if (!tags.length) {
                    matched = (caseSensitive ? source : source.toLowerCase()).includes(needle);
                } else {
                    let cursor = 0;
                    for (const tag of tags) {
                        if (tag.index > cursor) {
                            const run = source.slice(cursor, tag.index);
                            if ((caseSensitive ? run : run.toLowerCase()).includes(needle)) {
                                matched = true;
                                break;
                            }
                        }
                        cursor = tag.index + tag.token.length;
                    }
                    if (!matched && cursor < source.length) {
                        const run = source.slice(cursor);
                        matched = (caseSensitive ? run : run.toLowerCase()).includes(needle);
                    }
                }
            }
        }
        return { ok: true, text: out, changed, matched };
    }

    const compiled = compileSafeRegex(query, { caseSensitive, global: true });
    if (!compiled.ok) {
        return { ok: false, text: source, errorCode: compiled.errorCode };
    }

    const spans = collectProtectedSpans(source, profile);
    let out = '';
    let totalMatches = 0;
    if (!spans.length) {
        const res = replaceInPlainRunWithStats(source, compiled.regex, rep);
        out = res.text;
        totalMatches = res.matches;
    } else {
        let cursor = 0;
        for (const span of spans) {
            if (span.start > cursor) {
                const res = replaceInPlainRunWithStats(source.slice(cursor, span.start), compiled.regex, rep);
                out += res.text;
                totalMatches += res.matches;
            }
            out += source.slice(span.start, span.end);
            cursor = span.end;
        }
        if (cursor < source.length) {
            const res = replaceInPlainRunWithStats(source.slice(cursor), compiled.regex, rep);
            out += res.text;
            totalMatches += res.matches;
        }
    }

    if (/⟦LVTAG/.test(out)) {
        return { ok: false, text: source, errorCode: 'unsafe' };
    }

    return { ok: true, text: out, changed: out !== source, matched: totalMatches > 0 };
}

/**
 * Computes a Before -> After preview list containing only rows that would actually change.
 * @param {Array<{ segmentId: number, displayId?: string|number, blockId: number, sentenceIndex: number, target: string, validated?: boolean, contextLabel?: string }>} rows
 * @param {{ query: string, replacement: string, caseSensitive?: boolean, useRegex?: boolean, profile?: import('./tags/tagProfiles.js').TagProfile }} options
 * @returns {{ ok: true, items: Array<{ segmentId: number, displayId: string, blockId: number, sentenceIndex: number, before: string, after: string, validated: boolean, contextLabel: string }>, matchedCount: number } | { ok: false, errorCode: string, detail?: string }}
 */
export function planReplacePreview(
    rows,
    { query, replacement = '', caseSensitive = false, useRegex = false, profile = DEFAULT_TAG_PROFILE } = {}
) {
    const q = String(query ?? '');
    if (!q) return { ok: false, errorCode: 'empty' };

    if (useRegex) {
        const check = compileSafeRegex(q, { caseSensitive, global: true });
        if (!check.ok) {
            return { ok: false, errorCode: check.errorCode, detail: check.detail };
        }
    }

    const items = [];
    let matchedCount = 0;
    for (const row of rows || []) {
        const before = String(row?.target ?? '');
        if (!before) continue;
        const result = replaceTextOutsideTags(before, q, replacement, {
            caseSensitive,
            useRegex,
            profile
        });
        if (!result.ok) {
            return { ok: false, errorCode: result.errorCode };
        }
        if (result.matched) matchedCount += 1;
        if (result.changed) {
            items.push({
                segmentId: Number(row.segmentId),
                displayId: String(row.displayId ?? row.segmentId ?? ''),
                blockId: Number(row.blockId),
                sentenceIndex: Number(row.sentenceIndex),
                before,
                after: result.text,
                validated: Boolean(row.validated),
                contextLabel: String(row.contextLabel ?? '')
            });
        }
    }

    return { ok: true, items, matchedCount };
}
