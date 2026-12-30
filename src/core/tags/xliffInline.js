// src/core/tags/xliffInline.js
// XLIFF 1.2 inline element ↔ canonical string round-trip (Phase B).

import { compileTokenPattern, XLIFF_TAG_PROFILE } from './tagProfiles.js';
import { escapeXmlAttr, escapeXmlText } from '../utils/xml.js';

/** OASIS XLIFF 1.2 namespace (duplicated here to avoid circular import with _xliffBase). */
export const XLIFF_NS = 'urn:oasis:names:tc:xliff:document:1.2';

/** XLIFF 1.2 inline elements (OASIS namespace). */
export const XLIFF_INLINE_TAG_NAMES = Object.freeze([
    'g',
    'mrk',
    'x',
    'ph',
    'bx',
    'ex',
    'it',
    'bpt',
    'ept'
]);

const PAIRED_INLINE_TAGS = new Set(['g', 'mrk']);
const SELF_CLOSING_INLINE_TAGS = new Set(['x', 'ph', 'bx', 'ex', 'it', 'bpt', 'ept']);
const ATOMIC_WITH_BODY_TAGS = new Set(['ph', 'bpt', 'ept', 'it']);

/**
 * @param {Element} node
 * @param {string} [xliffNs]
 * @returns {boolean}
 */
export function isXliffInlineElement(node, xliffNs = XLIFF_NS) {
    if (!node || node.nodeType !== Node.ELEMENT_NODE) return false;
    if (node.namespaceURI && node.namespaceURI !== xliffNs) return false;
    return XLIFF_INLINE_TAG_NAMES.includes(node.localName || node.tagName);
}

/**
 * Serializes element attributes in document order.
 * @param {Element} el
 * @returns {string}
 */
function serializeAttributes(el) {
    const parts = [];
    for (let i = 0; i < el.attributes.length; i++) {
        const attr = el.attributes[i];
        parts.push(`${attr.name}="${escapeXmlAttr(attr.value)}"`);
    }
    return parts.length ? ` ${parts.join(' ')}` : '';
}

/**
 * Serializes an atomic inline element (`<ph>`, `<bpt>`, `<ept>`, `<it>`, `<x>`, `<bx>`, `<ex>`).
 * Preserves inner content when present (e.g. `<ph id="1">{0}</ph>`); emits self-closing when empty.
 * @param {Element} el
 * @returns {string}
 */
function serializeAtomicInlineElement(el) {
    const name = el.localName || el.tagName;
    const attrs = serializeAttributes(el);
    if (ATOMIC_WITH_BODY_TAGS.has(name)) {
        const inner = el.textContent ?? '';
        if (inner.length > 0) {
            return `<${name}${attrs}>${escapeXmlText(inner)}</${name}>`;
        }
    }
    return `<${name}${attrs}/>`;
}

/**
 * @param {Element} el
 * @param {boolean} selfClosing
 * @returns {string}
 */
function serializeTagLiteral(el, selfClosing) {
    const name = el.localName || el.tagName;
    const attrs = serializeAttributes(el);
    if (selfClosing) return `<${name}${attrs}/>`;
    return `<${name}${attrs}>`;
}

/**
 * Walks inline XML under a <source> or <target> element into canonical text.
 * @param {Element} containerEl
 * @param {string} [xliffNs]
 * @returns {string}
 */
export function serializeXliffInlineContent(containerEl, xliffNs = XLIFF_NS) {
    if (!containerEl) return '';

    let output = '';

    containerEl.childNodes.forEach((node) => {
        if (node.nodeType === Node.TEXT_NODE) {
            output += node.textContent ?? '';
        } else if (node.nodeType === Node.ELEMENT_NODE && isXliffInlineElement(node, xliffNs)) {
            const name = node.localName || node.tagName;

            if (PAIRED_INLINE_TAGS.has(name)) {
                output += serializeTagLiteral(node, false);
                output += serializeXliffInlineContent(node, xliffNs);
                output += `</${name}>`;
            } else if (SELF_CLOSING_INLINE_TAGS.has(name)) {
                output += serializeAtomicInlineElement(node);
            } else {
                output += node.textContent ?? '';
            }
        } else if (node.nodeType === Node.ELEMENT_NODE) {
            output += serializeXliffInlineContent(node, xliffNs);
        }
    });

    return output;
}

/**
 * Builds a source-tag table keyed by XLIFF `id` for exact re-insert (Phase C).
 * Self-closing tags store `selfClosing`; paired tags store `open` + `close`.
 * @param {Element} containerEl
 * @param {string} [xliffNs]
 * @returns {Record<string, { selfClosing?: string, open?: string, close?: string }>}
 */
export function buildXliffSourceTagTable(containerEl, xliffNs = XLIFF_NS) {
    /** @type {Record<string, { selfClosing?: string, open?: string, close?: string }>} */
    const table = {};

    function walk(parent) {
        parent.childNodes.forEach((node) => {
            if (node.nodeType !== Node.ELEMENT_NODE || !isXliffInlineElement(node, xliffNs)) return;

            const name = node.localName || node.tagName;
            const tagId = node.getAttribute('id');

            if (tagId) {
                if (PAIRED_INLINE_TAGS.has(name)) {
                    table[tagId] = {
                        open: serializeTagLiteral(node, false),
                        close: `</${name}>`
                    };
                } else if (SELF_CLOSING_INLINE_TAGS.has(name)) {
                    table[tagId] = {
                        selfClosing: serializeAtomicInlineElement(node)
                    };
                }
            }

            if (PAIRED_INLINE_TAGS.has(name)) walk(node);
        });
    }

    if (containerEl) walk(containerEl);
    return table;
}

/**
 * Parses a self-closing or open-tag literal into attribute map + tag name.
 * @param {string} token
 * @returns {{ name: string, attrs: Record<string, string>, selfClosing: boolean }|null}
 */
function parseTagLiteral(token) {
    const atomicBodyMatch = token.match(/^<(ph|bpt|ept|it)([^>]*?)>([\s\S]*?)<\/\1>$/);
    if (atomicBodyMatch) {
        const name = atomicBodyMatch[1];
        const attrPart = atomicBodyMatch[2].trim();
        /** @type {Record<string, string>} */
        const attrs = {};
        if (attrPart) {
            const attrPattern = /([\w:-]+)="([^"]*)"/g;
            let attrMatch;
            while ((attrMatch = attrPattern.exec(attrPart)) !== null) {
                attrs[attrMatch[1]] = attrMatch[2]
                    .replace(/&quot;/g, '"')
                    .replace(/&lt;/g, '<')
                    .replace(/&gt;/g, '>')
                    .replace(/&amp;/g, '&');
            }
        }
        return { name, attrs, selfClosing: true, body: atomicBodyMatch[3] };
    }
    const selfClosing = /\/>\s*$/.test(token);
    const match = token.match(/^<([a-zA-Z][\w-]*)([^>]*?)(\/?)>$/);
    if (!match) return null;

    const name = match[1];
    const attrPart = match[2].trim();
    /** @type {Record<string, string>} */
    const attrs = {};

    if (attrPart) {
        const attrPattern = /([\w:-]+)="([^"]*)"/g;
        let attrMatch;
        while ((attrMatch = attrPattern.exec(attrPart)) !== null) {
            attrs[attrMatch[1]] = attrMatch[2]
                .replace(/&quot;/g, '"')
                .replace(/&lt;/g, '<')
                .replace(/&gt;/g, '>')
                .replace(/&amp;/g, '&');
        }
    }

    return { name, attrs, selfClosing };
}

/**
 * @param {Document} doc
 * @param {string} xliffNs
 * @param {string} token
 * @returns {Element|null}
 */
function createInlineElementFromOpenToken(doc, xliffNs, token) {
    const parsed = parseTagLiteral(token);
    if (!parsed || parsed.selfClosing) return null;

    const el = doc.createElementNS(xliffNs, parsed.name);
    Object.entries(parsed.attrs).forEach(([key, value]) => {
        el.setAttribute(key, value);
    });
    return el;
}

/**
 * @param {Document} doc
 * @param {string} xliffNs
 * @param {string} token
 * @returns {Element|null}
 */
function createInlineElementFromSelfClosingToken(doc, xliffNs, token) {
    const parsed = parseTagLiteral(token);
    if (!parsed) return null;

    const el = doc.createElementNS(xliffNs, parsed.name);
    Object.entries(parsed.attrs).forEach(([key, value]) => {
        el.setAttribute(key, value);
    });
    if (parsed.body) {
        el.textContent = parsed.body
            .replace(/&lt;/g, '<')
            .replace(/&gt;/g, '>')
            .replace(/&amp;/g, '&');
    }
    return el;
}

/**
 * Converts canonical inline text back to an XML string for <source>/<target>.
 * Text nodes are escaped; tag literals are inserted verbatim.
 * @param {string} text
 * @returns {string}
 */
export function inlineCanonicalToXml(text) {
    if (!text) return '';

    const pattern = compileTokenPattern(XLIFF_TAG_PROFILE);
    const source = String(text);
    let xml = '';
    let lastIndex = 0;
    let match;

    while ((match = pattern.exec(source)) !== null) {
        if (match.index > lastIndex) {
            xml += escapeXmlText(source.slice(lastIndex, match.index));
        }
        xml += match[0];
        lastIndex = match.index + match[0].length;
    }

    if (lastIndex < source.length) {
        xml += escapeXmlText(source.slice(lastIndex));
    }

    return xml;
}

/**
 * Validates that paired open/close tags are well-formed in canonical text.
 * @param {string} text
 * @returns {boolean}
 */
export function isWellFormedXliffInline(text) {
    const tags = [];
    const pattern = compileTokenPattern(XLIFF_TAG_PROFILE);
    let match;

    while ((match = pattern.exec(String(text ?? ''))) !== null) {
        const classified = XLIFF_TAG_PROFILE.classify(match[0]);
        if (!classified) return false;

        if (classified.kind === 'tag-open') {
            tags.push(classified.tagName);
        } else if (classified.kind === 'tag-close') {
            const expected = tags.pop();
            if (expected !== classified.tagName) return false;
        }
    }

    return tags.length === 0;
}

/**
 * DOM-based builder (used in tests); production reconstruct uses inlineCanonicalToXml.
 * @param {Document} doc
 * @param {string} xliffNs
 * @param {string} text
 * @returns {DocumentFragment}
 */
export function deserializeXliffInlineFragment(doc, xliffNs, text) {
    const fragment = doc.createDocumentFragment();
    if (!text) return fragment;

    const pattern = compileTokenPattern(XLIFF_TAG_PROFILE);
    const source = String(text);
    /** @type {Array<Element|DocumentFragment>} */
    const stack = [fragment];

    let lastIndex = 0;
    let match;

    while ((match = pattern.exec(source)) !== null) {
        if (match.index > lastIndex) {
            stack[stack.length - 1].appendChild(
                doc.createTextNode(source.slice(lastIndex, match.index))
            );
        }

        const token = match[0];
        const classified = XLIFF_TAG_PROFILE.classify(token);

        if (classified?.kind === 'self-closing') {
            const el = createInlineElementFromSelfClosingToken(doc, xliffNs, token);
            if (el) stack[stack.length - 1].appendChild(el);
        } else if (classified?.kind === 'tag-open') {
            const el = createInlineElementFromOpenToken(doc, xliffNs, token);
            if (el) {
                stack[stack.length - 1].appendChild(el);
                stack.push(el);
            }
        } else if (classified?.kind === 'tag-close') {
            if (stack.length > 1) stack.pop();
        }

        lastIndex = match.index + token.length;
    }

    if (lastIndex < source.length) {
        stack[stack.length - 1].appendChild(
            doc.createTextNode(source.slice(lastIndex))
        );
    }

    return fragment;
}
