// AI draft validation gate: placeholders → restore → exact tokens → integrity → sanity.

import { exactInlineTokensMatch } from './exactInlineTokens.js';
import { restoreInlineTokens, restoreInlineTokensLoose } from './placeholders.js';
import { extractTags } from '../inlineTokens.js';
import { validateTagIntegrity } from '../tags/tagIntegrity.js';
import { DEFAULT_TAG_PROFILE } from '../tags/tagProfiles.js';

/**
 * @typedef {'empty'|'source_echo'|'json_leak'|'control_chars'|'length_ratio'|'placeholder'|'exact_tokens'|'tag_integrity'|'empty_tag_pair'|'prompt_header_leak'|'repetition_loop'} AiValidateCode
 */

const PROMPT_HEADER_LEAK_RE =
    /^\s*(LOCALE|SOURCE|META|FIX|REVISI[OÓ]N|DIFFERENT_FROM|CURRENT_TARGET|REQUEST|NOTES|STYLE|GLOSSARY|NEIGHBOR\((?:prev|next)\))\s*:/im;

const REPETITION_LOOP_RE = /(\S)\1{39,}/u;

const DANGEROUS_NOTE_TAGS = new Set(['script', 'iframe', 'object', 'embed', 'style']);

const NOTE_NEGATION_RE =
    /(?:^|[^\p{L}])(?:never|don['’]?t|do\s+not|avoid|forbidden|prohibit(?:ed)?|must\s+not|no\s+uses?|no\s+utilices?|no\s+añadas?|no\s+añadir|no\s+agregues?|evita|evitar|prohibid[oa]|nunca)\b/iu;

/**
 * Extracts target-only custom inline tag tokens explicitly requested in `Notes for AI`
 * (for example, game gender markup like `<startGender>@M...@F...@N...<endGender>`).
 * Skips dangerous tags, internal placeholders, and tokens mentioned in a negated clause.
 * @param {string} [notes]
 * @param {import('../tags/tagProfiles.js').TagProfile} [profile]
 * @returns {Set<string>}
 */
export function extractAllowedTargetTokensFromNotes(notes, profile = DEFAULT_TAG_PROFILE) {
    const raw = String(notes ?? '');
    /** @type {Set<string>} */
    const allowed = new Set();
    if (!raw.trim()) return allowed;

    const tags = extractTags(raw, profile);
    for (const tag of tags) {
        const token = tag.token;
        if (!token || /LVTAG/i.test(token)) continue;
        const nameLower = String(tag.tagName || '').toLowerCase();
        if (DANGEROUS_NOTE_TAGS.has(nameLower)) continue;

        const lineStart = raw.lastIndexOf('\n', tag.index) + 1;
        const beforeOnLine = raw.slice(lineStart, tag.index);
        const lastClause = beforeOnLine.split(/[.;!?]+/).pop() || '';
        if (NOTE_NEGATION_RE.test(lastClause)) continue;

        allowed.add(token);
    }
    return allowed;
}

/**
 * Identifies standalone custom marker tokens (e.g. `<startGender>`, `<endGender>`) that are
 * classified as `tag-open` by the profile but have no `</tagName>` closer anywhere in the
 * allowed set or source text.
 * @param {Set<string>} allowedExtraTokens
 * @param {string} source
 * @param {import('../tags/tagProfiles.js').TagProfile} profile
 * @returns {Set<string>}
 */
function getStandaloneCustomMarkers(allowedExtraTokens, source, profile) {
    /** @type {Set<string>} */
    const markers = new Set();
    if (!allowedExtraTokens.size) return markers;
    const sourceTokens = new Set(extractTags(source, profile).map((t) => t.token));
    for (const token of allowedExtraTokens) {
        if (sourceTokens.has(token)) continue;
        const cls = profile.classify(token);
        if (!cls || cls.kind !== 'tag-open' || !cls.tagName) continue;
        const expectedClose = `</${cls.tagName}>`;
        if (!allowedExtraTokens.has(expectedClose) && !sourceTokens.has(expectedClose)) {
            markers.add(token);
        }
    }
    return markers;
}

/**
 * Checks balance and non-emptiness of `<startX>` / `<endX>` custom marker pairs.
 * @param {string} text
 * @param {Set<string>} standaloneMarkers
 * @returns {AiValidateIssue|null}
 */
function validateStartEndCustomPairs(text, standaloneMarkers) {
    if (!standaloneMarkers.size) return null;
    /** @type {Map<string, { open: string, close: string }>} */
    const pairsBySuffix = new Map();
    for (const token of standaloneMarkers) {
        const startMatch = token.match(/^<start([A-Za-z][A-Za-z0-9_-]*)>$/);
        if (startMatch) {
            const key = startMatch[1].toLowerCase();
            const rec = pairsBySuffix.get(key) || { open: '', close: '' };
            rec.open = token;
            pairsBySuffix.set(key, rec);
            continue;
        }
        const endMatch = token.match(/^<end([A-Za-z][A-Za-z0-9_-]*)>$/);
        if (endMatch) {
            const key = endMatch[1].toLowerCase();
            const rec = pairsBySuffix.get(key) || { open: '', close: '' };
            rec.close = token;
            pairsBySuffix.set(key, rec);
        }
    }

    for (const { open, close } of pairsBySuffix.values()) {
        if (!open || !close) continue;
        const openEsc = open.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const closeEsc = close.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const re = new RegExp(`(${openEsc})|(${closeEsc})`, 'g');
        /** @type {number[]} */
        const stack = [];
        let match;
        while ((match = re.exec(text)) !== null) {
            if (match[1]) {
                stack.push(match.index + open.length);
            } else {
                if (!stack.length) {
                    return {
                        code: 'tag_integrity',
                        severity: 'error',
                        detail: 'orphan_custom_end'
                    };
                }
                const openEnd = stack.pop();
                if (!text.slice(openEnd, match.index).trim()) {
                    return {
                        code: 'empty_tag_pair',
                        severity: 'error',
                        detail: 'empty_custom_pair'
                    };
                }
            }
        }
        if (stack.length) {
            return {
                code: 'tag_integrity',
                severity: 'error',
                detail: 'unclosed_custom_start'
            };
        }
    }
    return null;
}

/**
 * Strips standalone custom marker tokens from a temporary copy of `text` so standard
 * LIFO XML/HTML integrity checks do not flag `<startGender>` / `<endGender>` as unclosed.
 * @param {string} text
 * @param {Set<string>} standaloneMarkers
 * @returns {string}
 */
function stripStandaloneMarkers(text, standaloneMarkers) {
    let out = String(text ?? '');
    for (const marker of standaloneMarkers) {
        out = out.split(marker).join('');
    }
    return out;
}

/**
 * Counts tag integrity issue signatures (`kind:tagName`) so source-inherent literal
 * pseudo-tags (e.g. CLI `<dir>`, `<filename>`) do not trigger false rejections when unchanged.
 * @param {Array<{ kind: string, tagName?: string }>} issues
 * @returns {Map<string, number>}
 */
function countTagIssueSignature(issues) {
    /** @type {Map<string, number>} */
    const counts = new Map();
    for (const issue of issues || []) {
        const key = `${issue.kind}:${String(issue.tagName || '').toLowerCase()}`;
        counts.set(key, (counts.get(key) || 0) + 1);
    }
    return counts;
}

/**
 * Checks whether candidate tag integrity issues exceed those already present in source.
 * @param {Array<{ kind: string, tagName?: string }>} sourceIssues
 * @param {Array<{ kind: string, tagName?: string }>} candidateIssues
 * @returns {boolean}
 */
function hasNewTagIntegrityIssues(sourceIssues, candidateIssues) {
    const srcCounts = countTagIssueSignature(sourceIssues);
    const candCounts = countTagIssueSignature(candidateIssues);
    for (const [key, count] of candCounts.entries()) {
        if (count > (srcCounts.get(key) || 0)) return true;
    }
    return false;
}

/**
 * Checks tag integrity + empty pairs, accounting for optional standalone custom markers
 * and ignoring identical tag-balance errors already present verbatim in the source string.
 * @param {string} source
 * @param {string} text
 * @param {import('../tags/tagProfiles.js').TagProfile} profile
 * @param {Set<string>} standaloneMarkers
 * @returns {AiValidateIssue|null}
 */
function checkTagIntegrityWithCustom(source, text, profile, standaloneMarkers) {
    if (standaloneMarkers.size) {
        const customIssue = validateStartEndCustomPairs(text, standaloneMarkers);
        if (customIssue) return customIssue;
    }
    const candidateForCheck = standaloneMarkers.size
        ? stripStandaloneMarkers(text, standaloneMarkers)
        : text;
    const integrity = validateTagIntegrity(candidateForCheck, profile);
    if (!integrity.valid) {
        const sourceIntegrity = validateTagIntegrity(source, profile);
        if (sourceIntegrity.valid || hasNewTagIntegrityIssues(sourceIntegrity.issues, integrity.issues)) {
            return {
                code: 'tag_integrity',
                severity: 'error',
                detail: integrity.issues.map((i) => i.kind).join(',')
            };
        }
    }
    if (countEmptyPairedTags(candidateForCheck, profile) > countEmptyPairedTags(source, profile)) {
        return {
            code: 'empty_tag_pair',
            severity: 'error',
            detail: 'A paired inline tag was left empty instead of wrapping translated text.'
        };
    }
    return null;
}

/**
 * Counts matched paired inline tags that contain only whitespace (e.g. `<color=orange></color>`).
 * @param {string} text
 * @param {import('../tags/tagProfiles.js').TagProfile} profile
 * @returns {number}
 */
export function countEmptyPairedTags(text, profile) {
    const raw = String(text ?? '');
    if (!raw) return 0;
    const tags = extractTags(raw, profile);
    /** @type {Array<{ tagName: string, endIndex: number }>} */
    const stack = [];
    let emptyCount = 0;

    for (const tag of tags) {
        if (tag.kind === 'self-closing' || tag.kind === 'var') continue;
        if (tag.kind === 'tag-open' || tag.kind === 'format-open') {
            stack.push({ tagName: tag.tagName || '', endIndex: tag.index + tag.token.length });
            continue;
        }
        if (tag.kind === 'tag-close' || tag.kind === 'format-close') {
            const name = tag.tagName || '';
            if (!stack.length) continue;
            const top = stack[stack.length - 1];
            if (top.tagName === name) {
                stack.pop();
                if (!raw.slice(top.endIndex, tag.index).trim()) {
                    emptyCount += 1;
                }
            }
        }
    }
    return emptyCount;
}

/**
 * @typedef {{ code: AiValidateCode, severity: 'error'|'warning', detail?: string }} AiValidateIssue
 */

/**
 * @typedef {Object} AiValidateInput
 * @property {string} source
 * @property {string} candidate  Raw model text (may still contain placeholders)
 * @property {Map<string, string>} [placeholderMap]
 * @property {import('../tags/tagProfiles.js').TagProfile} [profile]
 * @property {string} [projectInstructions]
 * @property {Set<string>|string[]} [allowedTargetTokens]
 * @property {number} [minLengthRatio] Default 0.15
 * @property {number} [maxLengthRatio] Default 4
 */

/**
 * @typedef {Object} AiValidateResult
 * @property {boolean} ok  True when no error-severity issues (warnings allowed)
 * @property {boolean} publishable  Same as ok for Phase B; Phase D may refine
 * @property {string} text  Restored candidate (or raw if no map)
 * @property {AiValidateIssue[]} issues
 */

/**
 * Unwraps a single outer markdown code fence when an AI model wraps its whole draft.
 * @param {string} raw
 * @returns {string}
 */
export function stripOuterCodeFence(raw) {
    const text = String(raw ?? '');
    const trimmed = text.trim();
    const match = trimmed.match(/^```(?:[a-z0-9_-]+)?\r?\n([\s\S]*?)\r?\n```$/i);
    return match ? match[1] : text;
}

/**
 * Validates a model candidate before it may become an AI draft.
 * @param {AiValidateInput} input
 * @returns {AiValidateResult}
 */
export function validateAiCandidate(input) {
    /** @type {AiValidateIssue[]} */
    const issues = [];
    const profile = input.profile || DEFAULT_TAG_PROFILE;
    const source = String(input.source ?? '');
    let text = stripOuterCodeFence(String(input.candidate ?? ''));

    /** @type {Set<string>} */
    const allowedExtraTokens = new Set();
    if (input.allowedTargetTokens) {
        for (const tok of input.allowedTargetTokens) {
            if (tok) allowedExtraTokens.add(String(tok));
        }
    }
    if (input.projectInstructions) {
        for (const tok of extractAllowedTargetTokensFromNotes(input.projectInstructions, profile)) {
            allowedExtraTokens.add(tok);
        }
    }
    const standaloneMarkers = getStandaloneCustomMarkers(allowedExtraTokens, source, profile);
    const tokenMatchOpts = allowedExtraTokens.size ? { allowedExtraTokens } : undefined;

    if (input.placeholderMap && input.placeholderMap.size) {
        const hasMaskedPlaceholders = /\u27E6LVTAG\d+\u27E7/.test(text);
        const literalTagsAlreadyMatch =
            !hasMaskedPlaceholders &&
            exactInlineTokensMatch(source, text, profile, tokenMatchOpts) &&
            !checkTagIntegrityWithCustom(source, text, profile, standaloneMarkers);

        if (!literalTagsAlreadyMatch) {
            const restored = restoreInlineTokens(text, input.placeholderMap);
            if (!restored.ok) {
                const looselyRestored = restoreInlineTokensLoose(text, input.placeholderMap);
                const mixedTagsValid =
                    hasMaskedPlaceholders &&
                    !/\u27E6LVTAG\d+\u27E7/.test(looselyRestored) &&
                    exactInlineTokensMatch(source, looselyRestored, profile, tokenMatchOpts) &&
                    !checkTagIntegrityWithCustom(source, looselyRestored, profile, standaloneMarkers);
                if (mixedTagsValid) {
                    text = looselyRestored;
                } else {
                    for (const err of restored.errors) {
                        issues.push({ code: 'placeholder', severity: 'error', detail: err });
                    }
                    return {
                        ok: false,
                        publishable: false,
                        text,
                        issues
                    };
                }
            } else {
                text = restored.text;
            }
        }
    }

    const hasLoneBracket =
        (text.includes('\u27E6') && !source.includes('\u27E6')) ||
        (text.includes('\u27E7') && !source.includes('\u27E7'));
    if (/\u27E6LVTAG[^\u27E7]*\u27E7/i.test(text) || hasLoneBracket) {
        issues.push({
            code: 'placeholder',
            severity: 'error',
            detail: 'stray_placeholder'
        });
    }

    const sanity = runAiSanityChecks({ source, candidate: text, ...ratioOpts(input) });
    issues.push(...sanity);

    if (!exactInlineTokensMatch(source, text, profile, tokenMatchOpts)) {
        issues.push({
            code: 'exact_tokens',
            severity: 'error',
            detail: 'Inline token literals do not match the source order/content.'
        });
    }

    const integrityIssue = checkTagIntegrityWithCustom(source, text, profile, standaloneMarkers);
    if (integrityIssue) {
        issues.push(integrityIssue);
    }

    const hasError = issues.some((i) => i.severity === 'error');
    return {
        ok: !hasError,
        publishable: !hasError,
        text,
        issues
    };
}

/** Error codes that often come from a one-shot model fluke (local models especially). */
export const RETRYABLE_AI_VALIDATE_CODES = Object.freeze([
    'placeholder',
    'exact_tokens',
    'tag_integrity',
    'empty_tag_pair',
    'empty',
    'source_echo',
    'prompt_header_leak',
    'repetition_loop'
]);

/**
 * True when every error-severity issue is a soft-retryable fluke (warnings ignored).
 * @param {AiValidateIssue[]|null|undefined} issues
 * @returns {boolean}
 */
export function isRetryableAiValidationIssues(issues) {
    if (!Array.isArray(issues) || !issues.length) return false;
    const errors = issues.filter((i) => i.severity === 'error');
    if (!errors.length) return false;
    const allowed = new Set(RETRYABLE_AI_VALIDATE_CODES);
    return errors.every((i) => allowed.has(i.code));
}

/**
 * Builds a concise trusted retry instruction after a failed validation attempt.
 * @param {Map<string, string>|null|undefined} placeholderMap
 * @param {AiValidateIssue[]|null|undefined} issues
 * @param {{ sourceTokens?: string[], tagStyle?: 'plain'|'masked'|'literal' }} [options]
 * @returns {string}
 */
export function buildValidationRetryHint(placeholderMap, issues, options = {}) {
    const errors = Array.isArray(issues) ? issues.filter((i) => i.severity === 'error') : [];
    if (!errors.length) return '';
    const hasEmptyTagPair = errors.some((i) => i.code === 'empty_tag_pair');
    const hasTagIssue = errors.some((i) =>
        ['placeholder', 'exact_tokens', 'tag_integrity'].includes(i.code)
    );
    const sourceTokens = Array.isArray(options.sourceTokens) ? options.sourceTokens : [];
    const uniqueTokens = [...new Set(sourceTokens.filter(Boolean))];

    if (options.tagStyle === 'literal' && uniqueTokens.length) {
        if (hasEmptyTagPair) {
            return `Your previous draft left a paired tag empty. Wrap the translated words inside every paired tag and keep these exact tags verbatim: ${uniqueTokens.join(', ')}.`;
        }
        if (hasTagIssue) {
            return `Your previous draft changed or dropped inline tags. Keep every tag verbatim (${uniqueTokens.join(', ')}), never convert them to Markdown (**...**), and keep every paired tag balanced and non-empty.`;
        }
    }

    const expected = placeholderMap
        ? [...placeholderMap.keys()].filter((k) => k.startsWith('\u27E6'))
        : [];
    if (hasEmptyTagPair) {
        const listPart = expected.length ? ` Expected placeholders in order: ${expected.join(', ')}.` : '';
        return `Your previous draft left a paired tag empty (e.g. \u27E6LVTAG0\u27E7\u27E6LVTAG1\u27E7). Wrap the translated words inside every paired placeholder.${listPart}`;
    }
    if (hasTagIssue && expected.length) {
        return `Your previous draft broke inline placeholders. Keep these exact placeholders unchanged and in order: ${expected.join(', ')}.`;
    }
    if (hasTagIssue && !expected.length) {
        return 'Your previous draft included an internal placeholder token. Output only the plain translated text with no placeholder tokens.';
    }
    if (errors.some((i) => i.code === 'prompt_header_leak')) {
        return 'Your previous draft echoed internal prompt labels (such as LOCALE:, SOURCE:, or FIX:). Output only the translated text.';
    }
    if (errors.some((i) => i.code === 'repetition_loop')) {
        return 'Your previous draft repeated characters endlessly. Output only a clean, concise translation.';
    }
    if (errors.some((i) => i.code === 'empty')) {
        return 'Your previous draft was empty. Return the translated text only.';
    }
    return '';
}

/**
 * Sanity checks that do not require a tag profile.
 * @param {{ source: string, candidate: string, minLengthRatio?: number, maxLengthRatio?: number }} input
 * @returns {AiValidateIssue[]}
 */
export function runAiSanityChecks(input) {
    /** @type {AiValidateIssue[]} */
    const issues = [];
    const source = String(input.source ?? '');
    const candidate = String(input.candidate ?? '');
    const minRatio = input.minLengthRatio ?? 0.15;
    const maxRatio = input.maxLengthRatio ?? 4;

    if (!candidate.trim()) {
        issues.push({ code: 'empty', severity: 'error' });
        return issues;
    }

    if (source.trim() && candidate.trim() === source.trim()) {
        issues.push({ code: 'source_echo', severity: 'warning' });
    }

    if (/```|^\s*\{[\s\S]*"id"\s*:/m.test(candidate) || /<\/?system>|SYSTEM_PROMPT/i.test(candidate)) {
        issues.push({ code: 'json_leak', severity: 'warning' });
    }

    if (/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/.test(candidate)) {
        issues.push({ code: 'control_chars', severity: 'error' });
    }

    const headerMatch = candidate.match(PROMPT_HEADER_LEAK_RE);
    if (headerMatch) {
        const escapedLabel = headerMatch[1].replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const sourceHasHeader = new RegExp(`^\\s*${escapedLabel}\\s*:`, 'im').test(source);
        if (!sourceHasHeader) {
            issues.push({
                code: 'prompt_header_leak',
                severity: 'error',
                detail: headerMatch[1].toUpperCase()
            });
        }
    }

    if (REPETITION_LOOP_RE.test(candidate) && !REPETITION_LOOP_RE.test(source)) {
        issues.push({
            code: 'repetition_loop',
            severity: 'error',
            detail: 'runaway_char_repeat'
        });
    }

    if (source.trim()) {
        const ratio = candidate.length / Math.max(1, source.length);
        if (ratio < minRatio || ratio > maxRatio) {
            issues.push({
                code: 'length_ratio',
                severity: 'warning',
                detail: `ratio=${ratio.toFixed(2)}`
            });
        }
    }

    return issues;
}

/**
 * @param {AiValidateInput} input
 */
function ratioOpts(input) {
    return {
        minLengthRatio: input.minLengthRatio,
        maxLengthRatio: input.maxLengthRatio
    };
}
