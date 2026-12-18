// src/core/tags/tagA11y.js
// Human-friendly spoken descriptions for inline tag and placeholder chips.

import { t } from '../i18n.js';

const FORMAT_NAME_KEYS = {
    b: 'editor_tag_format_bold',
    strong: 'editor_tag_format_bold',
    i: 'editor_tag_format_italic',
    em: 'editor_tag_format_italic',
    u: 'editor_tag_format_underline',
    sup: 'editor_tag_format_superscript',
    sub: 'editor_tag_format_subscript',
    code: 'editor_tag_format_code',
    kbd: 'editor_tag_format_code',
    s: 'editor_tag_format_strikethrough',
    del: 'editor_tag_format_strikethrough'
};

/**
 * Formats a concise readable identifier for structural tags (e.g. `<ph id="1"/>` -> `ph 1`).
 * @param {string} token
 * @param {import('./tagProfiles.js').ClassifiedToken} classified
 * @returns {string}
 */
function resolveTagLabel(token, classified) {
    const tagName = String(classified?.tagName || '').trim();
    const tagId = String(classified?.tagId || '').trim();
    if (tagName && tagId && tagId.toLowerCase() !== tagName.toLowerCase()) {
        return `${tagName} ${tagId}`;
    }
    return tagName || tagId || String(token || '').trim();
}

/**
 * Builds a localized spoken label for an inline tag/placeholder chip.
 * @param {string} token
 * @param {import('./tagProfiles.js').ClassifiedToken|null|undefined} classified
 * @param {(key: string, vars?: Record<string, string|number>) => string} [translate]
 * @returns {string}
 */
export function describeInlineToken(token, classified, translate = t) {
    if (!classified) return String(token || '');

    if (classified.kind === 'var') {
        const name = classified.tagName || classified.tagId || token;
        return translate('editor_tag_aria_var', { name });
    }

    if (classified.kind === 'format-open' || classified.kind === 'format-close') {
        const tagKey = String(classified.tagName || '').toLowerCase();
        const formatKey = FORMAT_NAME_KEYS[tagKey];
        if (formatKey) {
            const format = translate(formatKey);
            return translate(
                classified.kind === 'format-open' ? 'editor_tag_aria_format_open' : 'editor_tag_aria_format_close',
                { format }
            );
        }
        return translate(
            classified.kind === 'format-open' ? 'editor_tag_aria_open' : 'editor_tag_aria_close',
            { name: classified.tagName || token }
        );
    }

    if (classified.kind === 'self-closing') {
        if (String(classified.tagName || '').toLowerCase() === 'br') {
            return translate('editor_tag_aria_linebreak');
        }
        return translate('editor_tag_aria_standalone', {
            name: resolveTagLabel(token, classified)
        });
    }

    if (classified.kind === 'tag-open') {
        return translate('editor_tag_aria_open', {
            name: resolveTagLabel(token, classified)
        });
    }

    if (classified.kind === 'tag-close') {
        return translate('editor_tag_aria_close', {
            name: resolveTagLabel(token, classified)
        });
    }

    return String(token || '');
}
