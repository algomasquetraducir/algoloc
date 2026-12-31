// src/core/glossaryMatch.js
// Glossary term span detection and source highlighting (plain-text offsets).

import { getShowSpaces } from './tagDisplayPrefs.js';
import { DEFAULT_TAG_PROFILE, compileTokenPattern } from './tags/tagProfiles.js';
import { expandTermVariantsForMatching } from './glossaryInflection.js';

/**
 * @typedef {object} GlossaryMatchOptions
 * @property {string} [sourceLang]
 */

/**
 * @typedef {object} GlossaryTermOccurrence
 * @property {number} start
 * @property {number} end
 * @property {string} matchedText
 * @property {object} entry
 */

/**
 * @typedef {object} GlossaryHighlightOptions
 * @property {boolean} [showSpaces]
 * @property {string} [chipAriaLabel]
 * @property {(token: string, classified: object) => string} [buildChipAriaLabel]
 * @property {string} [chipTitle]
 * @property {(entry: object, matchedText: string) => string} [buildHitAriaLabel]
 */

function escapeHtml(text) {
    return String(text)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}

function escapeAttr(text) {
    return escapeHtml(text).replace(/'/g, '&#39;');
}

function resolveProfile(profile) {
    return profile ?? DEFAULT_TAG_PROFILE;
}

function renderTextWithOptionalSpaces(text, showSpaces) {
    if (!showSpaces) return escapeHtml(text);

    let html = '';
    for (const char of text) {
        if (char === ' ') {
            html += '<span class="vis-space" data-ws="space"> </span>';
        } else if (char === '\u00A0') {
            html += '<span class="vis-nbsp" data-ws="nbsp">\u00A0</span>';
        } else if (char === '\t') {
            html += '<span class="vis-tab" data-ws="tab">\t</span>';
        } else {
            html += escapeHtml(char);
        }
    }
    return html;
}

/**
 * @param {string} token
 * @param {object} classified
 * @param {string} [chipAriaLabel]
 * @param {string} [chipTitle]
 * @param {(token: string, classified: object) => string} [buildChipAriaLabel]
 * @returns {string}
 */
function renderChipHtml(token, classified, chipAriaLabel, chipTitle, buildChipAriaLabel) {
    const className = classified.kind === 'var' ? 'inline-var' : 'inline-tag';
    const attrs = [
        `class="${className}"`,
        'contenteditable="false"',
        `data-token="${escapeAttr(token)}"`,
        `data-tag-kind="${escapeAttr(classified.kind)}"`,
        `data-tag-class="${escapeAttr(classified.tagClass)}"`
    ];

    if (classified.tagId) {
        attrs.push(`data-tag-id="${escapeAttr(classified.tagId)}"`);
    }

    const resolvedAriaLabel = typeof buildChipAriaLabel === 'function'
        ? buildChipAriaLabel(token, classified)
        : chipAriaLabel;
    if (resolvedAriaLabel) {
        attrs.push('role="img"');
        attrs.push(`aria-label="${escapeAttr(resolvedAriaLabel)}"`);
    }

    if (chipTitle) {
        attrs.push(`data-tooltip="${escapeAttr(chipTitle)}"`);
    }

    return `<span ${attrs.join(' ')}>${escapeHtml(token)}</span>`;
}

function buildTermRegex(term) {
    const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`\\b(${escaped})\\b`, 'gi');
}

/**
 * @param {string[]} variants
 * @returns {RegExp}
 */
function buildVariantsRegex(variants) {
    const unique = [...new Set(variants.filter(Boolean))];
    if (!unique.length) {
        return /$^/;
    }

    if (unique.length === 1) {
        return buildTermRegex(unique[0]);
    }

    const escaped = unique.map((variant) =>
        variant.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    );
    return new RegExp(`\\b(${escaped.join('|')})\\b`, 'gi');
}

/**
 * Finds every word-boundary match for each glossary entry in source text.
 * @param {Array<object>} entries
 * @param {string} sourceText
 * @param {GlossaryMatchOptions} [options]
 * @returns {GlossaryTermOccurrence[]}
 */
export function findTermOccurrences(entries, sourceText, options = {}) {
    if (!sourceText?.trim() || !entries?.length) return [];

    const { sourceLang } = options;
    const occurrences = [];

    entries.forEach((entry) => {
        if (!entry?.term) return;

        const variants = expandTermVariantsForMatching(entry.term, sourceLang);
        const regex = buildVariantsRegex(variants);
        let match;

        while ((match = regex.exec(sourceText)) !== null) {
            occurrences.push({
                start: match.index,
                end: match.index + match[0].length,
                matchedText: match[0],
                entry
            });

            if (match[0].length === 0) {
                regex.lastIndex += 1;
            }
        }
    });

    return occurrences;
}

/**
 * Picks non-overlapping spans with longest-match-wins at each start offset.
 * @param {GlossaryTermOccurrence[]} occurrences
 * @param {number} sourceLength
 * @returns {GlossaryTermOccurrence[]}
 */
export function resolveNonOverlappingSpans(occurrences, sourceLength) {
    if (!occurrences.length || sourceLength <= 0) return [];

    const selected = [];
    let pos = 0;

    while (pos < sourceLength) {
        const startingHere = occurrences.filter((occ) => occ.start === pos);

        if (!startingHere.length) {
            pos += 1;
            continue;
        }

        const longest = startingHere.reduce((best, current) => {
            const bestLen = best.end - best.start;
            const currentLen = current.end - current.start;
            return currentLen > bestLen ? current : best;
        });

        selected.push(longest);
        pos = longest.end;
    }

    return selected;
}

/**
 * Returns non-overlapping glossary hits for the full source plain text.
 * @param {Array<object>} entries
 * @param {string} sourceText
 * @param {GlossaryMatchOptions} [options]
 * @returns {GlossaryTermOccurrence[]}
 */
export function findTermSpansInSource(entries, sourceText, options = {}) {
    if (!sourceText?.trim()) return [];
    const occurrences = findTermOccurrences(entries, sourceText, options);
    return resolveNonOverlappingSpans(occurrences, sourceText.length);
}

/**
 * @param {string} text
 * @param {number} runGlobalStart
 * @param {GlossaryTermOccurrence[]} spans
 * @param {boolean} showSpaces
 * @param {(occurrence: GlossaryTermOccurrence) => string} openMark
 * @returns {string}
 */
function renderTextRunWithHighlights(text, runGlobalStart, spans, showSpaces, openMark) {
    const runEnd = runGlobalStart + text.length;
    const localSpans = spans
        .filter((span) => span.start < runEnd && span.end > runGlobalStart)
        .map((span) => ({
            start: Math.max(0, span.start - runGlobalStart),
            end: Math.min(text.length, span.end - runGlobalStart),
            span
        }))
        .sort((a, b) => a.start - b.start);

    if (!localSpans.length) {
        return renderTextWithOptionalSpaces(text, showSpaces);
    }

    let html = '';
    let cursor = 0;

    for (const local of localSpans) {
        if (local.start > cursor) {
            html += renderTextWithOptionalSpaces(text.slice(cursor, local.start), showSpaces);
        }

        const inner = renderTextWithOptionalSpaces(text.slice(local.start, local.end), showSpaces);
        html += `${openMark(local.span)}${inner}</mark>`;
        cursor = local.end;
    }

    if (cursor < text.length) {
        html += renderTextWithOptionalSpaces(text.slice(cursor), showSpaces);
    }

    return html;
}

/**
 * Builds source HTML with inline tag chips and glossary highlight marks in text runs only.
 * @param {string} plainText
 * @param {GlossaryTermOccurrence[]} spans
 * @param {import('./tags/tagProfiles.js').TagProfile} [profile]
 * @param {GlossaryHighlightOptions} [options]
 * @returns {string}
 */
export function renderSourceWithGlossaryHighlights(plainText, spans, profile = DEFAULT_TAG_PROFILE, options = {}) {
    if (!plainText) return '';

    const resolved = resolveProfile(profile);
    const showSpaces = options.showSpaces ?? getShowSpaces();
    const chipAriaLabel = options.chipAriaLabel || '';
    const buildChipAriaLabel = options.buildChipAriaLabel;
    const chipTitle = options.chipTitle || '';
    const buildHitAriaLabel = options.buildHitAriaLabel
        ?? ((entry, matchedText) => `${matchedText}: ${entry.target || ''}`);

    const openMark = (occurrence) => {
        const { entry, matchedText } = occurrence;
        const ariaLabel = escapeAttr(buildHitAriaLabel(entry, matchedText));
        const insertText = escapeAttr(entry.target || '');
        const glossaryId = entry.id != null ? String(entry.id) : '';
        const origin = entry.origin && entry.origin !== 'Main' ? escapeAttr(entry.origin) : '';
        const termLabel = escapeAttr(matchedText);

        const attrs = [
            'class="glossary-term-hit"',
            'tabindex="0"',
            'role="button"',
            `aria-label="${ariaLabel}"`,
            `data-insert-text="${insertText}"`,
            `data-glossary-term="${termLabel}"`
        ];

        if (glossaryId) {
            attrs.push(`data-glossary-id="${escapeAttr(glossaryId)}"`);
        }

        if (origin) {
            attrs.push(`data-glossary-origin="${origin}"`);
        }

        return `<mark ${attrs.join(' ')}>`;
    };

    const parts = String(plainText).split(compileTokenPattern(resolved));
    let offset = 0;
    let html = '';

    for (const part of parts) {
        const classified = resolved.classify(part);

        if (classified) {
            html += renderChipHtml(part, classified, chipAriaLabel, chipTitle, buildChipAriaLabel);
            offset += part.length;
            continue;
        }

        html += renderTextRunWithHighlights(part, offset, spans, showSpaces, openMark);
        offset += part.length;
    }

    return String(plainText).endsWith('\n') ? `${html}<br data-caret-tail="1">` : html;
}
