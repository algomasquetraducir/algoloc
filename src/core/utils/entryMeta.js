// Shared optional metadata for parser entries (display-only; reconstruct ignores these).

/** @typedef {'title' | 'subtitle' | 'heading' | 'paragraph' | 'line'} StructureKind */

/**
 * Maps Word built-in paragraph style ids to structure metadata.
 * @param {string | undefined} styleVal
 * @returns {{ structureKind: StructureKind, structureLevel?: number, styleName?: string }}
 */
export function structureFromDocxStyle(styleVal) {
    if (!styleVal) {
        return { structureKind: 'paragraph' };
    }

    const styleName = String(styleVal);
    const normalized = styleName.toLowerCase();

    if (normalized === 'title') {
        return { structureKind: 'title', styleName };
    }
    if (normalized === 'subtitle') {
        return { structureKind: 'subtitle', styleName };
    }

    const headingMatch = normalized.match(/^heading(\d)$/);
    if (headingMatch) {
        return {
            structureKind: 'heading',
            structureLevel: Number(headingMatch[1]),
            styleName
        };
    }

    return { structureKind: 'paragraph', styleName };
}

/**
 * @param {string} trimmedLine - PO comment line including leading #
 * @returns {string | undefined} First source reference from a #: comment
 */
export function sourceRefFromPoComment(trimmedLine) {
    if (!trimmedLine.startsWith('#:')) {
        return undefined;
    }
    const refPart = trimmedLine.slice(2).trim();
    if (!refPart) {
        return undefined;
    }
    return refPart.split(/\s+/)[0] || undefined;
}

/**
 * Builds a CSS-selector-style tag path for an HTML element (display-only).
 * @param {Element} element
 * @param {string} [attrName] - When set, appends @{attr} to the leaf tag
 * @returns {string}
 */
export function buildHtmlTagPath(element, attrName) {
    if (!element || element.nodeType !== Node.ELEMENT_NODE) {
        return '';
    }

    const parts = [];
    let node = element;

    while (node && node.nodeType === Node.ELEMENT_NODE) {
        const tag = node.tagName?.toLowerCase();
        if (!tag || tag === 'html') {
            break;
        }
        parts.unshift(tag);
        node = node.parentElement;
    }

    if (attrName && parts.length > 0) {
        parts[parts.length - 1] = `${parts[parts.length - 1]} @${attrName}`;
    }

    return parts.join(' > ');
}

/**
 * Returns the XLIFF 1.2 `<file>` ancestor of a trans-unit element.
 * @param {Element} transUnit
 * @param {string} xliffNs
 * @returns {Element|null}
 */
export function getXliffFileElement(transUnit, xliffNs) {
    let node = transUnit?.parentElement;
    while (node) {
        if (node.localName === 'file' && node.namespaceURI === xliffNs) {
            return node;
        }
        node = node.parentElement;
    }
    return null;
}

/**
 * Resolves the display label for an XLIFF file element (`original`, then `id`).
 * @param {Element|null} fileEl
 * @returns {string|undefined}
 */
export function xliffFileLabelFromElement(fileEl) {
    if (!fileEl) {
        return undefined;
    }
    return fileEl.getAttribute('original') || fileEl.getAttribute('id') || undefined;
}
