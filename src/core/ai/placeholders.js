// Collision-safe inline-token placeholders for AI prompts.
// Mask source literals → model sees placeholders → restore exact source tokens.

import { extractTags } from '../inlineTokens.js';
import { DEFAULT_TAG_PROFILE } from '../tags/tagProfiles.js';

/** Placeholder shape unlikely to appear in natural language or model JSON keys. */
const PLACEHOLDER_RE = /\u27E6LVTAG(\d+)\u27E7/g;

/**
 * @typedef {{ masked: string, map: Map<string, string>, tokens: string[] }} MaskResult
 */

/**
 * Replaces each inline token with a unique placeholder, left-to-right.
 * Uses a per-call nonce so source text that already looks like a placeholder cannot collide.
 * @param {string} text
 * @param {import('../tags/tagProfiles.js').TagProfile} [profile]
 * @param {{ nonce?: string }} [options]
 * @returns {MaskResult}
 */
export function maskInlineTokens(text, profile = DEFAULT_TAG_PROFILE, options = {}) {
    const source = String(text ?? '');
    const tags = extractTags(source, profile);
    /** @type {Map<string, string>} */
    const map = new Map();
    /** @type {string[]} */
    const tokens = [];

    if (!tags.length) {
        return { masked: source, map, tokens };
    }

    const nonce = options.nonce || makeNonce();
    let out = '';
    let cursor = 0;
    let index = 0;

    for (const tag of tags) {
        out += source.slice(cursor, tag.index);
        const placeholder = `\u27E6LVTAG${index}\u27E7`;
        // Bind with nonce-qualified key so restore can reject foreign placeholders.
        map.set(placeholder, tag.token);
        map.set(`nonce:${placeholder}`, nonce);
        tokens.push(tag.token);
        out += placeholder;
        cursor = tag.index + tag.token.length;
        index += 1;
    }
    out += source.slice(cursor);

    return { masked: out, map, tokens, nonce };
}

/**
 * Normalizes minor local-model cosmetic typos in placeholder brackets, spacing, or casing
 * (e.g. `[[LVTAG0]]`, `[LVTAG1]`, `⟦LVTAG 2⟧`, `⟦lvtag3⟧`) ONLY for indices present in `map`.
 * Never alters unknown indices so hallucinated tokens remain rejected.
 * @param {string} text
 * @param {Map<string, string>|null|undefined} map
 * @returns {string}
 */
export function normalizePlaceholderTypos(text, map) {
    const input = String(text ?? '');
    if (!input || !map?.size) return input;

    const expectedIndices = new Set();
    for (const key of map.keys()) {
        const m = key.match(/^\u27E6LVTAG(\d+)\u27E7$/);
        if (m) expectedIndices.add(m[1]);
    }
    if (!expectedIndices.size) return input;

    const normalize = (full, idx) => (expectedIndices.has(idx) ? `\u27E6LVTAG${idx}\u27E7` : full);
    return input
        .replace(/\[\[\s*LVTAG\s*(\d+)\s*\]\]/gi, normalize)
        .replace(/\[\s*LVTAG\s*(\d+)\s*\]/gi, normalize)
        .replace(/[\u27E6[]\s*LVTAG\s*(\d+)\s*[\u27E7\]]/gi, normalize);
}

/**
 * Restores placeholders using the mask map. Fails if any placeholder is missing,
 * duplicated, mutated, or unknown.
 * @param {string} text
 * @param {Map<string, string>} map
 * @returns {{ ok: boolean, text: string, errors: string[] }}
 */
export function restoreInlineTokens(text, map) {
    const source = normalizePlaceholderTypos(text, map);
    /** @type {string[]} */
    const errors = [];
    const expected = [...map.keys()].filter((k) => k.startsWith('\u27E6'));
    const seen = new Set();
    let out = source;

    const found = [];
    let match;
    const re = new RegExp(PLACEHOLDER_RE.source, 'g');
    while ((match = re.exec(source)) !== null) {
        found.push(match[0]);
    }

    for (const ph of found) {
        if (!map.has(ph)) {
            errors.push(`unknown_placeholder:${ph}`);
            continue;
        }
        if (seen.has(ph)) {
            errors.push(`duplicate_placeholder:${ph}`);
            continue;
        }
        seen.add(ph);
    }

    for (const ph of expected) {
        if (!seen.has(ph)) {
            errors.push(`missing_placeholder:${ph}`);
        }
    }

    if (errors.length) {
        return { ok: false, text: source, errors };
    }

    // Restore in reverse index order so offsets stay valid if we ever slice;
    // here placeholders are unique strings, so global replace is safe.
    for (const ph of expected) {
        const literal = map.get(ph);
        out = out.split(ph).join(literal);
    }

    // Reject leftover placeholder-shaped text that was not in the map.
    if (/\u27E6LVTAG\d+\u27E7/.test(out)) {
        return { ok: false, text: source, errors: ['mutated_or_extra_placeholder'] };
    }

    return { ok: true, text: out, errors: [] };
}

/**
 * Replaces any known placeholders with their literals. Missing tags are fine
 * (used for Explain answers that only mention some markup).
 * @param {string} text
 * @param {Map<string, string>|null|undefined} map
 * @returns {string}
 */
export function restoreInlineTokensLoose(text, map) {
    let out = normalizePlaceholderTypos(text, map);
    if (!map?.size) return out;
    const expected = [...map.keys()].filter((k) => k.startsWith('\u27E6'));
    for (const ph of expected) {
        const literal = map.get(ph);
        if (literal != null) out = out.split(ph).join(literal);
    }
    return out;
}

/**
 * @returns {string}
 */
function makeNonce() {
    return `n${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}
