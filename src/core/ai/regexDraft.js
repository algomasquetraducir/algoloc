// src/core/ai/regexDraft.js
// Builds compact 3-line prompts and parses/validates regex drafts from local AI models
// (plain FIND:/REPLACE:/CASE: primary format to avoid JSON backslash escaping errors on 4B models,
// with tolerant JSON fallback).

import { isSalamandraModel } from './promptBuilder.js';
import { compileSafeRegex } from '../regexReplace.js';

const MAX_SAMPLE_TARGETS = 5;
const MAX_SAMPLE_CHARS = 120;

const SYSTEM_PROMPT = [
    'You convert a plain-language find-and-replace request into one JavaScript regular expression pair.',
    'Reply ONLY with these three lines and nothing else:',
    'FIND: <JavaScript regex pattern without /.../ slashes>',
    'REPLACE: <replacement text using $1, $2 for capture groups>',
    'CASE: insensitive',
    'Rules:',
    '- Write raw JavaScript RegExp syntax on the FIND line (single backslashes like \\d, \\b, \\s, NO JSON escaping, NO surrounding /.../ slashes).',
    '- Use $1, $2, etc. (numbered capture groups, not named groups or $0) in REPLACE.',
    '- Make sure REPLACE actually transforms the matched text (never return a no-op like REPLACE: $1 that leaves the match unchanged).',
    '- When replacing paired delimiters like quotes, match the whole pair with a capture group, e.g. FIND: "([^"]+)" and REPLACE: «$1».',
    '- Use CASE: sensitive only if the request explicitly requires matching case; otherwise CASE: insensitive.',
    '- Never match HTML/XML tags or placeholders like {name} or %s.',
    '- Avoid nested quantifiers like (.+)+ or (\\w+)+.'
].join('\n');

/**
 * Formats up to 5 capped sample targets so the model matches actual file conventions.
 * @param {string[]} sampleTargets
 * @returns {string}
 */
function formatSamples(sampleTargets) {
    const clean = (Array.isArray(sampleTargets) ? sampleTargets : [])
        .map((s) => String(s ?? '').replace(/\s+/g, ' ').trim())
        .filter(Boolean)
        .slice(0, MAX_SAMPLE_TARGETS)
        .map((s) => (s.length > MAX_SAMPLE_CHARS ? `${s.slice(0, MAX_SAMPLE_CHARS)}…` : s));
    if (!clean.length) return '';
    return `SAMPLES:\n${clean.map((line) => `- ${line}`).join('\n')}`;
}

/**
 * Builds chat messages asking a local model to draft `FIND:` / `REPLACE:` / `CASE:`.
 * Respects SalamandraTA's empty-system format.
 * @param {{ description: string, sampleTargets?: string[], targetLang?: string, model?: string }} options
 * @returns {{ messages: Array<{ role: 'system'|'user', content: string }> }}
 */
export function buildRegexDraftPrompt({
    description,
    sampleTargets = [],
    targetLang = '',
    model = ''
}) {
    const desc = String(description ?? '').trim();
    const samplesBlock = formatSamples(sampleTargets);
    const langLine = targetLang ? `TARGET_LANG: ${String(targetLang).trim()}` : '';

    if (isSalamandraModel(model)) {
        const userParts = [
            SYSTEM_PROMPT,
            ...(langLine ? [langLine] : []),
            `REQUEST: ${desc}`,
            ...(samplesBlock ? [samplesBlock] : [])
        ];
        return {
            messages: [
                { role: 'system', content: '' },
                { role: 'user', content: userParts.join('\n') }
            ]
        };
    }

    const userParts = [
        ...(langLine ? [langLine] : []),
        `REQUEST: ${desc}`,
        ...(samplesBlock ? [samplesBlock] : [])
    ];
    return {
        messages: [
            { role: 'system', content: SYSTEM_PROMPT },
            { role: 'user', content: userParts.join('\n') }
        ]
    };
}

/**
 * Strips accidental `/pattern/flags` wrapper delimiters if a small model emitted them.
 * @param {string} raw
 * @returns {string}
 */
function stripSlashDelimiters(raw) {
    const match = /^\/(.+)\/[gimsuy]*$/.exec(raw);
    return match ? match[1] : raw;
}

/**
 * Extracts the first balanced `{ ... }` JSON object from a model reply.
 * Handles string literals and escaped quotes safely.
 * @param {string} text
 * @returns {string|null}
 */
function extractFirstJsonObject(text) {
    const src = String(text ?? '');
    const start = src.indexOf('{');
    if (start < 0) return null;

    let depth = 0;
    let inString = false;
    let escaped = false;

    for (let i = start; i < src.length; i += 1) {
        const ch = src[i];
        if (inString) {
            if (escaped) {
                escaped = false;
            } else if (ch === '\\') {
                escaped = true;
            } else if (ch === '"') {
                inString = false;
            }
            continue;
        }
        if (ch === '"') {
            inString = true;
        } else if (ch === '{') {
            depth += 1;
        } else if (ch === '}') {
            depth -= 1;
            if (depth === 0) {
                return src.slice(start, i + 1);
            }
        }
    }
    return null;
}

/**
 * Repairs invalid single backslashes inside JSON string literals (e.g. `(\d+)%` -> `(\\d+)%`)
 * emitted by small local models.
 * @param {string} jsonText
 * @returns {string}
 */
function repairJsonBackslashes(jsonText) {
    return jsonText.replace(/\\(?!["\\/bfnrtu])/g, '\\\\');
}

/**
 * Counts capturing groups `(...)` in a JavaScript RegExp pattern.
 * Ignores escaped `\(`, character classes `[...]`, and non-capturing/lookaround groups
 * (`(?:`, `(?=`, `(?!`, `(?<=`, `(?<!`). Named groups `(?<name>...)` DO count.
 * @param {string} pattern
 * @returns {number}
 */
export function countCaptureGroups(pattern) {
    const src = String(pattern ?? '');
    let count = 0;
    let inCharClass = false;
    let escaped = false;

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
            const next = src[i + 1];
            if (next === '?') {
                const after = src[i + 2];
                // Non-capturing (?:, (?=, (?!, (?<=, (?<! do NOT capture.
                // Named capture (?<name>... does capture (skip only when followed by = or !).
                if (after === ':' || after === '=' || after === '!') continue;
                if (after === '<' && (src[i + 3] === '=' || src[i + 3] === '!')) continue;
                if (after === '<') {
                    count += 1;
                    continue;
                }
                continue;
            }
            count += 1;
        }
    }
    return count;
}

/**
 * Validates numeric capture-group backreferences in a regex replacement string.
 * - Rejects `$0` (not a valid JS capture group).
 * - Rejects `$N` when `N > countCaptureGroups(pattern)`.
 * - Skips `$$` (escaped literal dollar sign) and allows `$&`, `` $` ``, `$'`.
 * @param {string} pattern
 * @param {string} replacement
 * @returns {{ ok: true } | { ok: false, errorCode: 'bad_group' }}
 */
export function validateRegexReplacement(pattern, replacement) {
    const rep = String(replacement ?? '');
    const maxGroup = countCaptureGroups(pattern);

    for (let i = 0; i < rep.length; i += 1) {
        if (rep[i] !== '$') continue;
        const next = rep[i + 1];
        if (!next) break;
        if (next === '$') {
            i += 1; // skip escaped $$
            continue;
        }
        if (next === '&' || next === '`' || next === "'") {
            i += 1;
            continue;
        }
        if (next >= '0' && next <= '9') {
            const two = rep[i + 2] >= '0' && rep[i + 2] <= '9' ? rep.slice(i + 1, i + 3) : next;
            const num = Number(two);
            if (num === 0) return { ok: false, errorCode: 'bad_group' };
            if (num > maxGroup) {
                // Allow `$10` when group `$1` exists and literal `0` follows? No — reject explicit out-of-range
                // references for single-digit groups; check two-digit fallback only if first digit is valid.
                if (two.length === 2 && Number(two[0]) >= 1 && Number(two[0]) <= maxGroup) {
                    i += 1;
                    continue;
                }
                return { ok: false, errorCode: 'bad_group' };
            }
            i += two.length;
        }
    }
    return { ok: true };
}

/**
 * Returns true if any preview item would turn a non-empty segment into an empty/whitespace-only string.
 * @param {Array<{ before?: string, after?: string }>} items
 * @returns {boolean}
 */
export function wouldWipeWholeSegments(items) {
    return (Array.isArray(items) ? items : []).some(
        (item) => String(item?.before ?? '').trim().length > 0 && String(item?.after ?? '').trim().length === 0
    );
}

/**
 * Validates and finalizes a candidate `{ find, replace, caseSensitive }`.
 * @param {string} rawFind
 * @param {string} replace
 * @param {boolean} caseSensitive
 * @returns {{ ok: true, find: string, replace: string, caseSensitive: boolean } | { ok: false, errorCode: 'empty'|'too_long'|'unsafe'|'syntax'|'bad_group' }}
 */
function finalizeDraft(rawFind, replace, caseSensitive) {
    const trimmed = String(rawFind ?? '').trim();
    if (!trimmed) return { ok: false, errorCode: 'empty' };
    const find = stripSlashDelimiters(trimmed);
    const check = compileSafeRegex(find, { caseSensitive, global: true });
    if (!check.ok) {
        return { ok: false, errorCode: check.errorCode };
    }
    const rep = String(replace ?? '');
    const repCheck = validateRegexReplacement(find, rep);
    if (!repCheck.ok) {
        return { ok: false, errorCode: repCheck.errorCode };
    }
    return { ok: true, find, replace: rep, caseSensitive: Boolean(caseSensitive) };
}

/**
 * Parses and validates a local AI regex draft response.
 * Primary format: plain 3-line `FIND:` / `REPLACE:` / `CASE:`.
 * Fallback: JSON object (with tolerant backslash repair for `(\d+)%`).
 * @param {string} rawText
 * @returns {{ ok: true, find: string, replace: string, caseSensitive: boolean } | { ok: false, errorCode: 'parse'|'empty'|'too_long'|'unsafe'|'syntax'|'bad_group' }}
 */
export function parseRegexDraftResponse(rawText) {
    const cleaned = String(rawText ?? '')
        .replace(/\r\n/g, '\n')
        .trim()
        .replace(/^```(?:[a-z]+)?\s*\n?/i, '')
        .replace(/\n?```$/i, '')
        .trim();

    // 1. Primary 3-line format (avoids JSON double-escaping mistakes on 4B models).
    const findMatch = /^FIND:[ \t]?(.*)$/im.exec(cleaned);
    if (findMatch) {
        const replaceMatch = /^REPLACE:[ \t]?(.*)$/im.exec(cleaned);
        const caseMatch = /^CASE:[ \t]?(.*)$/im.exec(cleaned);
        const caseRaw = caseMatch ? caseMatch[1].trim().toLowerCase() : 'insensitive';
        const caseSensitive = caseRaw === 'sensitive' || caseRaw === 'true' || caseRaw === 'yes';
        // Preserve meaningful trailing space on REPLACE (only strip the delimiter space after `REPLACE:`).
        const replace = replaceMatch ? replaceMatch[1] : '';
        return finalizeDraft(findMatch[1], replace, caseSensitive);
    }

    // 2. Fallback JSON format.
    const jsonText = extractFirstJsonObject(cleaned);
    if (!jsonText) return { ok: false, errorCode: 'parse' };

    let parsed;
    try {
        parsed = JSON.parse(jsonText);
    } catch {
        try {
            parsed = JSON.parse(repairJsonBackslashes(jsonText));
        } catch {
            return { ok: false, errorCode: 'parse' };
        }
    }

    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return { ok: false, errorCode: 'parse' };
    }

    const rawFind = typeof parsed.find === 'string' ? parsed.find : '';
    if (!rawFind.trim()) return { ok: false, errorCode: 'empty' };
    const replace = typeof parsed.replace === 'string' ? parsed.replace : '';
    const caseSensitive = Boolean(parsed.caseSensitive);
    return finalizeDraft(rawFind, replace, caseSensitive);
}
