// AI draft validation gate: placeholders → restore → exact tokens → integrity → sanity.

import { exactInlineTokensMatch } from './exactInlineTokens.js';
import { restoreInlineTokens } from './placeholders.js';
import { validateTagIntegrity } from '../tags/tagIntegrity.js';
import { DEFAULT_TAG_PROFILE } from '../tags/tagProfiles.js';

/**
 * @typedef {'empty'|'source_echo'|'json_leak'|'control_chars'|'length_ratio'|'placeholder'|'exact_tokens'|'tag_integrity'} AiValidateCode
 */

/**
 * @typedef {{ code: AiValidateCode, severity: 'error'|'warning', detail?: string }} AiValidateIssue
 */

/**
 * @typedef {Object} AiValidateInput
 * @property {string} source
 * @property {string} candidate  Raw model text (may still contain placeholders)
 * @property {Map<string, string>} [placeholderMap]
 * @property {import('../tags/tagProfiles.js').TagProfile} [profile]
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

    if (input.placeholderMap && input.placeholderMap.size) {
        const hasMaskedPlaceholders = /\u27E6LVTAG\d+\u27E7/.test(text);
        const literalTagsAlreadyMatch =
            !hasMaskedPlaceholders &&
            exactInlineTokensMatch(source, text, profile) &&
            validateTagIntegrity(text, profile).valid;

        if (!literalTagsAlreadyMatch) {
            const restored = restoreInlineTokens(text, input.placeholderMap);
            if (!restored.ok) {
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
            text = restored.text;
        }
    }

    const sanity = runAiSanityChecks({ source, candidate: text, ...ratioOpts(input) });
    issues.push(...sanity);

    if (!exactInlineTokensMatch(source, text, profile)) {
        issues.push({
            code: 'exact_tokens',
            severity: 'error',
            detail: 'Inline token literals do not match the source order/content.'
        });
    }

    const integrity = validateTagIntegrity(text, profile);
    if (!integrity.valid) {
        issues.push({
            code: 'tag_integrity',
            severity: 'error',
            detail: integrity.issues.map((i) => i.kind).join(',')
        });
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
    'empty',
    'source_echo'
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
 * @returns {string}
 */
export function buildValidationRetryHint(placeholderMap, issues) {
    const errors = Array.isArray(issues) ? issues.filter((i) => i.severity === 'error') : [];
    if (!errors.length) return '';
    const hasTagIssue = errors.some((i) =>
        ['placeholder', 'exact_tokens', 'tag_integrity'].includes(i.code)
    );
    const expected = placeholderMap
        ? [...placeholderMap.keys()].filter((k) => k.startsWith('\u27E6'))
        : [];
    if (hasTagIssue && expected.length) {
        return `Your previous draft broke inline placeholders. Keep these exact placeholders unchanged and in order: ${expected.join(', ')}.`;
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
