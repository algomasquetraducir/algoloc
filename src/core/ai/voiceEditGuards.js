// src/core/ai/voiceEditGuards.js
// Deterministic fast-path, prompt quoting, and output sanity guards for Voice AI-Edit.
// Keeps smaller local models (e.g. Gemma 4 E2B) from mangling unquoted "cambia X por Y"
// edits, leaking prompt headers, echoing instructions, or truncating segments.

import { extractTags } from '../inlineTokens.js';
import { DEFAULT_TAG_PROFILE } from '../tags/tagProfiles.js';
import { validateAiCandidate } from './aiValidate.js';

const SELF_CORRECTION_RE =
    /(?:,\s*no\b|\bno\s*,?\s*mejor\b|\bmejor\s+dicho\b|\bperd[oó]n\b|\bespera\b|\ben\s+vez\s+de\b|\bactually\b|\bwait\b|\bnever\s*mind\b|\bsorry\b|\bi\s+mean\b)/i;

const CHAINED_COMMAND_RE =
    /\s+(?:y\s+(?:cambia|cambiar|reemplaza|reemplazar|sustituye|sustituir|quita|quitar|borra|borrar|elimina|eliminar|a[nñ]ade|a[nñ]adir|pon|poner)|and\s+(?:change|replace|remove|delete|add|put))\s+/i;

const SHORTEN_OR_DELETE_INTENT_RE =
    /(?:\bacort|\bresum|mas\s+corto|mas\s+breve|\bborr|\belimin|\bquit|\bshorten|\bshorter|\bbrief|\bcondens|\bdelete|\bremove|\bclear)/i;

/**
 * Strips combining diacritics for accent-insensitive Spanish intent checks.
 * @param {string} value
 * @returns {string}
 */
function stripDiacritics(value) {
    return String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

const PROMPT_HEADER_LEAK_RE =
    /^(?:CURRENT_TARGET|ORIGINAL_TEXT|TARGET_LANG|SOURCE|INSTRUCTION|RESULT)\s*:/im;

const SPANISH_REPLACE_RE =
    /^(?:por\s+favor\s*[,:]?\s*)?(?:cambia|cambiar|sustituye|sustituir|reemplaza|reemplazar)\s+(.+?)\s+por\s+(.+?)\s*$/i;

const ENGLISH_REPLACE_RE =
    /^(?:please\s*[,:]?\s*)?(?:change|replace)\s+(.+?)\s+(?:to|with|for)\s+(.+?)\s*$/i;

const WORD_CHAR_RE = /[\p{L}\p{N}_]/u;

/**
 * Strips matching outer quotes or trailing sentence punctuation from a spoken fragment.
 * @param {string} value
 * @returns {string}
 */
function stripOuterQuotes(value) {
    let out = String(value ?? '').trim();
    if (out.length >= 2) {
        const pairs = [
            ['"', '"'],
            ["'", "'"],
            ['«', '»'],
            ['“', '”'],
            ['‘', '’']
        ];
        for (const [open, close] of pairs) {
            if (out.startsWith(open) && out.endsWith(close)) {
                out = out.slice(open.length, out.length - close.length).trim();
                break;
            }
        }
    }
    return out;
}

/**
 * Normalizes text for loose echo checks (lowercase, strip punctuation/symbols, collapse spaces).
 * @param {string} value
 * @returns {string}
 */
function normalizeLoose(value) {
    return String(value ?? '')
        .toLowerCase()
        .replace(/[\p{P}\p{S}]+/gu, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}

/**
 * Parses an unambiguous single Spanish or English replacement command.
 * Returns null if the command is ambiguous, contains self-corrections, or chains actions.
 * @param {string} spokenText
 * @returns {{ lang: 'es'|'en', needle: string, replacement: string, wasQuoted: boolean }|null}
 */
function parseSimpleReplaceCommand(spokenText) {
    const raw = String(spokenText ?? '')
        .trim()
        .replace(/[.!?。！？]+$/u, '')
        .trim();
    if (!raw) return null;

    if (SELF_CORRECTION_RE.test(raw) || CHAINED_COMMAND_RE.test(raw)) {
        return null;
    }

    let match = raw.match(SPANISH_REPLACE_RE);
    /** @type {'es'|'en'} */
    let lang = 'es';
    if (!match) {
        match = raw.match(ENGLISH_REPLACE_RE);
        lang = 'en';
    }
    if (!match) return null;

    const rawNeedle = match[1].trim();
    const rawReplacement = match[2].trim();
    const wasQuoted =
        (stripOuterQuotes(rawNeedle) !== rawNeedle) &&
        (stripOuterQuotes(rawReplacement) !== rawReplacement);

    const needle = stripOuterQuotes(rawNeedle);
    const replacement = stripOuterQuotes(rawReplacement);
    if (!needle || needle.length < 2) return null;
    if (SELF_CORRECTION_RE.test(needle) || SELF_CORRECTION_RE.test(replacement)) return null;

    return { lang, needle, replacement, wasQuoted };
}

/**
 * Finds case-insensitive, Unicode word-boundary-safe occurrences of `needle` in `text`.
 * @param {string} text
 * @param {string} needle
 * @returns {Array<{ start: number, end: number }>}
 */
function findBoundarySafeMatches(text, needle) {
    const haystackLower = text.toLowerCase();
    const needleLower = needle.toLowerCase();
    const startsWithWord = WORD_CHAR_RE.test(needle[0]);
    const endsWithWord = WORD_CHAR_RE.test(needle[needle.length - 1]);

    /** @type {Array<{ start: number, end: number }>} */
    const matches = [];
    let from = 0;

    while (from <= haystackLower.length - needleLower.length) {
        const idx = haystackLower.indexOf(needleLower, from);
        if (idx === -1) break;
        const end = idx + needleLower.length;

        const prevChar = idx > 0 ? text[idx - 1] : '';
        const nextChar = end < text.length ? text[end] : '';
        const leftOk = !startsWithWord || !prevChar || !WORD_CHAR_RE.test(prevChar);
        const rightOk = !endsWithWord || !nextChar || !WORD_CHAR_RE.test(nextChar);

        if (leftOk && rightOk) {
            matches.push({ start: idx, end });
        }
        from = idx + 1;
    }

    return matches;
}

/**
 * Applies leading capitalization to `replacement` when replacing a capitalized (non-ALL-CAPS) slice.
 * @param {string} matchedSlice
 * @param {string} replacement
 * @returns {string}
 */
function preserveLeadingCase(matchedSlice, replacement) {
    if (!matchedSlice || !replacement) return replacement;
    const isAllCaps =
        matchedSlice.length > 1 &&
        matchedSlice === matchedSlice.toUpperCase() &&
        matchedSlice !== matchedSlice.toLowerCase();
    if (isAllCaps) return replacement;

    const firstMatch = matchedSlice[0];
    const firstRepl = replacement[0];
    const matchIsUpper = firstMatch === firstMatch.toUpperCase() && firstMatch !== firstMatch.toLowerCase();
    const replIsLower = firstRepl === firstRepl.toLowerCase() && firstRepl !== firstRepl.toUpperCase();

    if (matchIsUpper && replIsLower) {
        return firstRepl.toUpperCase() + replacement.slice(1);
    }
    return replacement;
}

/**
 * Returns true if `[start, end)` overlaps any inline tag span in `tags`.
 * @param {number} start
 * @param {number} end
 * @param {Array<{ index: number, token: string }>} tags
 * @returns {boolean}
 */
function overlapsInlineTag(start, end, tags) {
    for (const tag of tags) {
        const tagStart = tag.index;
        const tagEnd = tag.index + tag.token.length;
        if (start < tagEnd && end > tagStart) {
            return true;
        }
    }
    return false;
}

/**
 * Fast-path for unambiguous single-occurrence spoken replacement commands
 * (e.g. "Cambia tu progreso por esto es una prueba." or "Replace computer with laptop").
 * Returns `null` whenever the command should fall through to the AI model.
 * @param {string} currentTarget
 * @param {string} spokenText
 * @param {import('../tags/tagProfiles.js').TagProfile} [profile]
 * @returns {{ text: string }|null}
 */
export function tryApplyDeterministicVoiceReplace(
    currentTarget,
    spokenText,
    profile = DEFAULT_TAG_PROFILE
) {
    const target = String(currentTarget ?? '');
    if (!target.trim()) return null;

    const parsed = parseSimpleReplaceCommand(spokenText);
    if (!parsed) return null;

    const matches = findBoundarySafeMatches(target, parsed.needle);
    if (matches.length !== 1) return null;

    const match = matches[0];
    const tags = extractTags(target, profile);
    if (overlapsInlineTag(match.start, match.end, tags)) {
        return null;
    }

    const matchedSlice = target.slice(match.start, match.end);
    const replacement = preserveLeadingCase(matchedSlice, parsed.replacement);
    const candidate = target.slice(0, match.start) + replacement + target.slice(match.end);

    const validated = validateAiCandidate({ source: target, candidate, profile });
    if (!validated.ok || !validated.text.trim()) {
        return null;
    }

    return { text: validated.text };
}

/**
 * Auto-quotes unambiguous unquoted replace commands sent to the LLM (e.g. when the phrase
 * appears 2+ times in the target) so smaller models parse phrase boundaries reliably.
 * @param {string} currentTarget
 * @param {string} spokenText
 * @returns {string}
 */
export function formatVoiceInstructionForPrompt(currentTarget, spokenText) {
    const raw = String(spokenText ?? '').trim();
    const target = String(currentTarget ?? '');
    if (!raw || !target.trim()) return raw;

    const parsed = parseSimpleReplaceCommand(raw);
    if (!parsed || parsed.wasQuoted) return raw;

    const matches = findBoundarySafeMatches(target, parsed.needle);
    if (!matches.length) return raw;

    if (parsed.lang === 'es') {
        return `Cambia "${parsed.needle}" por "${parsed.replacement}".`;
    }
    return `Replace "${parsed.needle}" with "${parsed.replacement}".`;
}

/**
 * Guards Voice AI-Edit post-edit output against prompt leaks, echoed/appended instructions,
 * and accidental massive truncation on non-shorten/non-delete requests.
 * @param {{ currentTarget: string, spokenText: string, candidateText: string }} input
 * @returns {{ ok: boolean, reason: string, retryHint: string }}
 */
export function validateVoicePostEditOutput({ currentTarget, spokenText, candidateText }) {
    const target = String(currentTarget ?? '').trim();
    const instr = String(spokenText ?? '').trim();
    const cand = String(candidateText ?? '').trim();

    if (!cand) {
        return {
            ok: false,
            reason: 'empty',
            retryHint: 'Your previous reply was empty. Return the full updated CURRENT_TARGET only.'
        };
    }

    if (PROMPT_HEADER_LEAK_RE.test(cand)) {
        return {
            ok: false,
            reason: 'prompt_header_leak',
            retryHint: 'Do not include labels like CURRENT_TARGET:, INSTRUCTION:, or RESULT:. Return only the updated target sentence.'
        };
    }

    const normTarget = normalizeLoose(target);
    const normInstr = normalizeLoose(instr);
    const normCand = normalizeLoose(cand);

    if (target.length >= 20 && normInstr) {
        const exactEcho = normCand === normInstr;
        const appendedEcho =
            normInstr.length >= 12 &&
            normCand.endsWith(normInstr) &&
            !normTarget.includes(normInstr);
        if (exactEcho || appendedEcho) {
            return {
                ok: false,
                reason: 'echoed_instruction',
                retryHint: 'You echoed INSTRUCTION instead of editing CURRENT_TARGET. Apply the edit and return only the full updated CURRENT_TARGET.'
            };
        }
    }

    if (
        target.length >= 50 &&
        !SHORTEN_OR_DELETE_INTENT_RE.test(stripDiacritics(instr)) &&
        cand.length < target.length * 0.45
    ) {
        return {
            ok: false,
            reason: 'unexpected_truncation',
            retryHint: 'Your previous reply dropped most of CURRENT_TARGET. Keep all untouched parts intact and return the full updated CURRENT_TARGET.'
        };
    }

    return { ok: true, reason: '', retryHint: '' };
}
