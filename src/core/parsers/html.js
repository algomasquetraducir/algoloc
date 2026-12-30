// src/core/parsers/html.js
import { countWords } from '../utils/text.js';
import { buildHtmlTagPath } from '../utils/entryMeta.js';
import { stripBom } from '../utils/xml.js';
import { joinSegmentTranslations, joinSegmentTranslationsForExport, joinSegmentOriginals } from '../segmentation.js';

/** Attributes extracted as their own segments — stripped from parent innerHTML content rows. */
const MANAGED_INNER_HTML_ATTRS = {
    A: ['href', 'aria-label'],
    IMG: ['alt']
};

/**
 * Removes separately-translated attributes from inline markup stored in content rows.
 * Live DOM nodes are unchanged so attribute extraction still reads original values.
 * @param {string} innerHtml
 * @param {Document} doc
 * @returns {string}
 */
export function normalizeInnerHtmlForContentEntry(innerHtml, doc) {
    const wrapper = doc.createElement('div');
    wrapper.innerHTML = innerHtml ?? '';

    wrapper.querySelectorAll('a').forEach((anchor) => {
        MANAGED_INNER_HTML_ATTRS.A.forEach((attr) => anchor.removeAttribute(attr));
    });

    wrapper.querySelectorAll('img').forEach((img) => {
        MANAGED_INNER_HTML_ATTRS.IMG.forEach((attr) => img.removeAttribute(attr));
    });

    // title is extracted as its own row when present on inline elements (e.g. span).
    wrapper.querySelectorAll('[title]').forEach((el) => {
        el.removeAttribute('title');
    });

    return wrapper.innerHTML.trim();
}

/**
 * Parses an HTML string and extracts translatable text nodes and attributes.
 * It maps them to our internal structure and keeps a reference to reconstruct the DOM later.
 * * @param {string} htmlContent - The raw HTML string.
 * @returns {{entries: Array<Object>, htmlNodeMap: Array<Object>, doc: Document}} An object containing the translation entries, the node map, and the DOM tree.
 */
export function parseHtmlProject(htmlContent) {
    const parser = new DOMParser();
    const doc = parser.parseFromString(stripBom(htmlContent), 'text/html');
    const entries = [];
    const htmlNodeMap = []; 
    let nodeCounter = 0;

    /** Block wrappers — never one innerHTML row; always descend into children. */
    const SKIP_CONTENT_CAPTURE_TAGS = new Set(['BODY', 'HTML', 'HEAD']);

    /**
     * Recursively traverses the DOM tree to find text nodes and specific attributes.
     * @param {Node} node - The current DOM node.
     * @param {boolean} [suppressContentEntries] - When true, skip innerHTML entries (parent already captured mixed markup).
     * @param {Element|null} [contentOwner] - Nearest ancestor whose innerHTML owns nested attribute targets.
     */
    function traverse(node, suppressContentEntries = false, contentOwner = null) {
        // Skip non-translatable tags
        if (node.nodeName === 'SCRIPT' || node.nodeName === 'STYLE' || node.nodeName === 'NOSCRIPT') return;

        if (node.nodeType === Node.ELEMENT_NODE) {
            let suppressDescendantContent = suppressContentEntries;
            let descendantContentOwner = contentOwner;

            // 1. Content Translation (direct text mixed with markup → one innerHTML unit per element)
            if (!suppressContentEntries && !SKIP_CONTENT_CAPTURE_TAGS.has(node.tagName)) {
                const hasDirectText = Array.from(node.childNodes).some(child =>
                    child.nodeType === Node.TEXT_NODE && child.textContent.trim().length > 0
                );

                if (hasDirectText) {
                    const originalText = normalizeInnerHtmlForContentEntry(node.innerHTML.trim(), doc);
                    nodeCounter++;
                    const entry = {
                        msgctxt: `${node.tagName.toLowerCase()}_${nodeCounter}`,
                        msgid: originalText,
                        msgstr: '',
                        tagPath: buildHtmlTagPath(node),
                        sentenceSegments: [{
                            original: originalText,
                            translation: '',
                            wordCountOriginal: countWords(originalText),
                            wordCountTranslation: 0,
                            isTranslated: false
                        }]
                    };
                    htmlNodeMap.push({ type: 'element', node });
                    entries.push(entry);
                    // Nested inline/block markup is already in innerHTML — no separate content rows.
                    suppressDescendantContent = true;
                    descendantContentOwner = node;
                }
            }

            // 2. Attribute Translation (SEO, accessibility, and link targets)
            const translatableAttrs = [];
            if (node.tagName === 'A') {
                if (node.hasAttribute('href')) translatableAttrs.push('href');
                if (node.hasAttribute('title')) translatableAttrs.push('title');
                if (node.hasAttribute('aria-label')) translatableAttrs.push('aria-label');
            } else {
                translatableAttrs.push('alt', 'title', 'placeholder', 'aria-label', 'meta[content]');
            }

            translatableAttrs.forEach(attr => {
                let attrVal = '';
                let attrName = attr;

                // Specific handling for meta descriptions
                if (attr === 'meta[content]' && node.tagName === 'META' && node.getAttribute('name') === 'description') {
                    attrVal = node.getAttribute('content');
                    attrName = 'content';
                } else if (attr !== 'meta[content]' && node.hasAttribute(attr)) {
                    attrVal = node.getAttribute(attr);
                }

                if (attrVal && attrVal.trim()) {
                    nodeCounter++;
                    const owner = suppressContentEntries ? contentOwner : null;
                    let ownerTagIndex = -1;
                    if (owner) {
                        const sameTagNodes = Array.from(owner.querySelectorAll(node.tagName.toLowerCase()));
                        ownerTagIndex = sameTagNodes.indexOf(node);
                    }
                    const entry = {
                        msgctxt: `${node.tagName.toLowerCase()}_attr_${attrName}_${nodeCounter}`,
                        msgid: attrVal,
                        msgstr: '',
                        tagPath: buildHtmlTagPath(node, attrName),
                        sentenceSegments: [{
                            original: attrVal,
                            translation: '',
                            wordCountOriginal: countWords(attrVal),
                            wordCountTranslation: 0,
                            isTranslated: false
                        }]
                    };
                    htmlNodeMap.push({
                        type: 'attribute',
                        node,
                        attr: attrName,
                        contentOwner: owner,
                        ownerTagIndex
                    });
                    entries.push(entry);
                }
            });

            for (let i = 0; i < node.children.length; i++) {
                traverse(node.children[i], suppressDescendantContent, suppressDescendantContent ? descendantContentOwner : null);
            }
            return;
        }

        // Recursion for non-element nodes (unlikely in practice for children loop above)
        for (let i = 0; i < node.children.length; i++) {
            traverse(node.children[i], suppressContentEntries);
        }
    }

    // Start traversal at the body
    traverse(doc.body); 
    
    // Parse the head specifically for <title> and meta tags
    if(doc.head) { 
         const titleNode = doc.head.querySelector('title');
         if(titleNode) {
             const text = (titleNode.textContent || titleNode.innerText || '').trim();
             htmlNodeMap.push({ type: 'element_text', node: titleNode });
             entries.push({
                msgctxt: 'title_tag', msgid: text, msgstr: '',
                tagPath: buildHtmlTagPath(titleNode),
                sentenceSegments: [{original: text, translation: '', wordCountOriginal: countWords(text), wordCountTranslation: 0, isTranslated: false}]
             });
         }
         Array.from(doc.head.children).forEach(child => {
            if (child.tagName === 'TITLE') return;
            traverse(child);
         });
    }

    return { entries, htmlNodeMap, doc };
}

/**
 * Resolves a live DOM node for an attribute map entry after innerHTML may have replaced descendants.
 * @param {{ node: Element, attr: string, contentOwner?: Element|null }} mapItem
 * @returns {Element|null}
 */
function resolveAttributeTargetNode(mapItem) {
    if (mapItem.node?.isConnected) {
        return mapItem.node;
    }

    const owner = mapItem.contentOwner;
    if (!owner?.isConnected) {
        return null;
    }

    const tag = mapItem.node?.tagName?.toLowerCase();
    if (!tag) {
        return null;
    }

    const candidates = owner.querySelectorAll(tag);
    if (Number.isInteger(mapItem.ownerTagIndex) && mapItem.ownerTagIndex >= 0 && candidates[mapItem.ownerTagIndex]) {
        return candidates[mapItem.ownerTagIndex];
    }

    if (mapItem.attr === 'href' || mapItem.attr === 'aria-label' || mapItem.attr === 'title') {
        return owner.querySelector(tag) || owner.querySelector('a');
    }

    if (mapItem.attr === 'alt') {
        return owner.querySelector('img');
    }

    return candidates[0] ?? null;
}

/**
 * Translated text for export, falling back to source when target is empty (attribute round-trip).
 * @param {object} entry
 * @param {{ trim?: boolean }} [options]
 * @returns {string}
 */
function resolveEntryExportText(entry, { trim = false, content = false } = {}) {
    const translated = content
        ? joinSegmentTranslationsForExport(entry.sentenceSegments || [])
        : joinSegmentTranslations(entry.sentenceSegments || []);
    const text = translated.trim() ? translated : (joinSegmentOriginals(entry.sentenceSegments || []) || entry.msgid || '');
    return trim ? text.trim() : text;
}

/**
 * Reconstructs the HTML by injecting translated strings back into the DOM using the node map.
 * * @param {Array<Object>} entries - The array of translation entries.
 * @param {Array<Object>} htmlNodeMap - The mapping between entries and DOM elements.
 * @param {Document} doc - The original DOM tree.
 * @returns {string|null} The final serialized HTML string, or null if missing data.
 */
export function reconstructHtml(entries, htmlNodeMap, doc) {
    if (!doc || htmlNodeMap.length === 0) return null;

    const pairs = entries.map((entry, index) => ({ entry, mapItem: htmlNodeMap[index] }));

    // Pass 1: content rows (innerHTML / title text). Skip untranslated entries so DOM stays intact.
    pairs.forEach(({ entry, mapItem }) => {
        if (!mapItem || mapItem.type === 'attribute') return;

        const hasTranslation = (entry.sentenceSegments || []).some((s) => String(s.translation || '').trim() !== '');
        if (!hasTranslation) return;

        const translatedText = resolveEntryExportText(entry, {
            trim: mapItem.type === 'element_text',
            content: mapItem.type === 'element'
        });
        if (!translatedText) return;

        if (mapItem.type === 'element') {
            mapItem.node.innerHTML = translatedText;
        } else if (mapItem.type === 'element_text') {
            mapItem.node.textContent = translatedText;
        }
    });

    // Pass 2: attributes after innerHTML so href/alt/title/aria-label survive content export.
    pairs.forEach(({ entry, mapItem }) => {
        if (!mapItem || mapItem.type !== 'attribute') return;

        const value = resolveEntryExportText(entry, { trim: true });
        if (!value) return;

        const targetNode = resolveAttributeTargetNode(mapItem);
        if (targetNode) {
            targetNode.setAttribute(mapItem.attr, value);
        }
    });
    
    // Serialize back to HTML string
    return "<!DOCTYPE html>\n" + doc.documentElement.outerHTML;
}