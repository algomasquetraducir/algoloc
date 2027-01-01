// src/core/preview/previewFormatters.js
// Pure document preview renderers for all 28 AlgoLoc formats.
// Always operates on detached clones / raw XML so export DOM trees are never mutated.

import { parseHtmlProject } from '../parsers/html.js';
import { paragraphToCanonical, canonicalToRuns, xlsxContainerToCanonical } from '../parsers/_officeRuns.js';
import { parseXlsxHiddenCols } from '../parsers/xlsx.js';
import { parseCellRef } from '../spreadsheetColumns.js';
import { structureFromDocxStyle } from '../utils/entryMeta.js';
import {
    escapeHtml,
    isRtlLanguage,
    renderSafeInlineSegment,
    sanitizeCssText,
    sanitizePreviewDom,
    wrapPreviewIframeDocument
} from './previewSanitize.js';

const WORD_NS = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const A_NS = 'http://schemas.openxmlformats.org/drawingml/2006/main';
const R_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const SS_NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const P_NS = 'http://schemas.openxmlformats.org/presentationml/2006/main';
const ODF_OFFICE_NS = 'urn:oasis:names:tc:opendocument:xmlns:office:1.0';
const ODF_TEXT_NS = 'urn:oasis:names:tc:opendocument:xmlns:text:1.0';
const ODF_TABLE_NS = 'urn:oasis:names:tc:opendocument:xmlns:table:1.0';
const ODF_DRAW_NS = 'urn:oasis:names:tc:opendocument:xmlns:drawing:1.0';
const XLINK_NS = 'http://www.w3.org/1999/xlink';

const HTML_FORMATS = new Set([
    'html', 'epub',
    'po', 'mo', 'json', 'arb', 'properties', 'resx', 'wxl', 'ts',
    'android_xml', 'xcstrings', 'strings', 'yaml', 'ini', 'lng', 'toml', 'ftl',
    'xliff', 'xliff2', 'sdlxliff', 'mxliff', 'mqxliff', 'mqxlz'
]);
const OFFICE_TAG_FORMATS = new Set(['docx', 'pptx', 'xlsx', 'odt', 'ods', 'odp']);

const MIME_BY_EXT = {
    png: 'image/png',
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    gif: 'image/gif',
    webp: 'image/webp',
    svg: 'image/svg+xml',
    bmp: 'image/bmp',
    ico: 'image/x-icon',
    avif: 'image/avif'
};

/**
 * Resolves display text and untranslated status for one sentence segment.
 * @param {object} entry
 * @param {number} segIndex
 * @param {'target' | 'source'} mode
 * @returns {{ text: string, untranslated: boolean }}
 */
export function getSegmentDisplayData(entry, segIndex, mode) {
    const seg = entry?.sentenceSegments?.[segIndex];
    if (!seg) {
        const fallback = entry?.msgid || '';
        return { text: fallback, untranslated: mode === 'target' && Boolean(fallback) };
    }
    if (mode === 'source') {
        return { text: seg.original || '', untranslated: false };
    }
    const trans = String(seg.translation ?? '');
    if (trans.trim() !== '') {
        return { text: trans, untranslated: false };
    }
    return { text: seg.original || '', untranslated: true };
}

/**
 * Formats inner HTML for a single segment according to file format rules.
 * @param {string} text
 * @param {string} fileType
 * @returns {string}
 */
export function formatSegmentInnerHtml(text, fileType) {
    if (HTML_FORMATS.has(fileType)) {
        return renderSafeInlineSegment(text, { allowHtml: true });
    }
    if (OFFICE_TAG_FORMATS.has(fileType)) {
        return renderSafeInlineSegment(text, { allowOfficeTags: true });
    }
    return renderSafeInlineSegment(text);
}

/**
 * Renders an anchored sentence `<span>` shared by full builds and O(1) live patches.
 * @param {object} entry
 * @param {number} entryIndex
 * @param {number} segIndex
 * @param {'target' | 'source'} mode
 * @param {string} fileType
 * @returns {string}
 */
export function renderSegmentSpanHtml(entry, entryIndex, segIndex, mode, fileType) {
    const { text, untranslated } = getSegmentDisplayData(entry, segIndex, mode);
    const cls = untranslated ? 'al-seg is-untranslated' : 'al-seg';
    const inner = formatSegmentInnerHtml(text, fileType);
    return `<span class="${cls}" data-al-block="${entryIndex}" data-al-seg="${segIndex}">${inner}</span>`;
}

/**
 * Joins all sentence segments of a document block into anchored inline spans.
 * @param {object} entry
 * @param {number} entryIndex
 * @param {'target' | 'source'} mode
 * @param {string} fileType
 * @returns {string}
 */
function renderEntrySpans(entry, entryIndex, mode, fileType) {
    const segs = Array.isArray(entry?.sentenceSegments) ? entry.sentenceSegments : [];
    if (!segs.length) return '';
    return segs.map((_, segIdx) => renderSegmentSpanHtml(entry, entryIndex, segIdx, mode, fileType)).join('');
}

/**
 * Joins plain text for a whole entry (e.g. image alt text or headings).
 * @param {object} entry
 * @param {'target' | 'source'} mode
 * @returns {string}
 */
export function getEntryPlainText(entry, mode) {
    const segs = Array.isArray(entry?.sentenceSegments) ? entry.sentenceSegments : [];
    if (!segs.length) return String(entry?.msgid || '');
    return segs.map((_, i) => getSegmentDisplayData(entry, i, mode).text).join('');
}

/**
 * Resolves a relative path inside a ZIP archive.
 * @param {string} basePath
 * @param {string} relativeTarget
 * @returns {string}
 */
function resolveZipPath(basePath, relativeTarget) {
    const clean = String(relativeTarget || '').replace(/\\/g, '/').split('#')[0].split('?')[0];
    if (clean.startsWith('/')) return clean.replace(/^\/+/, '');
    const dir = basePath.split('/').slice(0, -1);
    for (const part of clean.split('/')) {
        if (!part || part === '.') continue;
        if (part === '..') dir.pop();
        else dir.push(part);
    }
    return dir.join('/');
}

/**
 * Extracts a ZIP image entry into a tracked object URL.
 * @param {any} zip
 * @param {string} path
 * @param {((url: string) => void) | undefined} onObjectUrl
 * @param {Map<string, string>} cache
 * @returns {Promise<string | null>}
 */
async function extractZipImageUrl(zip, path, onObjectUrl, cache) {
    if (!zip || !path) return null;
    if (cache.has(path)) return cache.get(path) || null;
    const entry = zip.file(path);
    if (!entry) {
        cache.set(path, '');
        return null;
    }
    const ext = path.split('.').pop()?.toLowerCase() || '';
    const mime = MIME_BY_EXT[ext] || 'application/octet-stream';
    if (!mime.startsWith('image/')) {
        cache.set(path, '');
        return null;
    }
    try {
        const bytes = await entry.async('uint8array');
        if (ext === 'svg') {
            const text = new TextDecoder().decode(bytes).toLowerCase();
            if (text.includes('<script') || /on[a-z]+=/.test(text) || text.includes('javascript:')) {
                cache.set(path, '');
                return null;
            }
        }
        if (typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function' && typeof Blob !== 'undefined') {
            const blob = new Blob([bytes], { type: mime });
            const url = URL.createObjectURL(blob);
            if (onObjectUrl) onObjectUrl(url);
            cache.set(path, url);
            return url;
        }
        // Fallback for environments without createObjectURL (e.g. Node unit tests)
        let binary = '';
        for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
        const b64 = typeof btoa === 'function' ? btoa(binary) : Buffer.from(bytes).toString('base64');
        const dataUrl = `data:${mime};base64,${b64}`;
        cache.set(path, dataUrl);
        return dataUrl;
    } catch {
        cache.set(path, '');
        return null;
    }
}

/**
 * Serializes a read-only clone of an existing Document as HTML fallback.
 * @param {Document | null | undefined} doc
 * @returns {string}
 */
function serializeHtmlFallback(doc) {
    if (!doc?.documentElement) return '';
    return '<!DOCTYPE html>\n' + doc.documentElement.outerHTML;
}

/**
 * Finds the first attribute entry matching a DOM node + attr in a parsed HTML map.
 * @param {Array<object>} htmlNodeMap
 * @param {number} indexOffset
 * @param {Element} node
 * @param {string} attrName
 * @returns {number}
 */
function buildHtmlPreviewFromRaw({
    rawHtml,
    entries,
    globalIndices,
    mode,
    fileType,
    theme,
    lang,
    dir,
    extraCss = '',
    zipImageMap = null,
    missingImageLabel
}) {
    const parser = new DOMParser();
    const { htmlNodeMap, doc } = parseHtmlProject(rawHtml || '<!DOCTYPE html><html><body></body></html>');

    // Pass 1: link attribute entries (e.g. img @alt) before content innerHTML replacement.
    const altLinks = [];
    for (let i = 0; i < htmlNodeMap.length; i++) {
        const mapItem = htmlNodeMap[i];
        const entryIdx = globalIndices ? globalIndices[i] : i;
        const entry = entries[entryIdx];
        if (!mapItem || !entry || mapItem.type !== 'attribute') continue;
        if (mapItem.attr === 'alt' && mapItem.node?.tagName?.toUpperCase() === 'IMG') {
            const altText = getEntryPlainText(entry, mode);
            mapItem.node.setAttribute('data-al-alt-block', String(entryIdx));
            mapItem.node.setAttribute('data-al-alt-text', altText);
            mapItem.node.setAttribute('alt', altText);
            altLinks.push({ entryIdx, altText, owner: mapItem.contentOwner || null });
        }
    }

    // Pass 2: replace element content with anchored sentence spans.
    for (let i = 0; i < htmlNodeMap.length; i++) {
        const mapItem = htmlNodeMap[i];
        const entryIdx = globalIndices ? globalIndices[i] : i;
        const entry = entries[entryIdx];
        if (!mapItem || !entry || mapItem.type === 'attribute') continue;
        if (mapItem.type === 'element' && mapItem.node) {
            const html = renderEntrySpans(entry, entryIdx, mode, fileType);
            if (html) {
                mapItem.node.innerHTML = html;
                // Re-attach alt metadata on any nested <img> recreated by innerHTML.
                const ownerAlts = altLinks.filter((item) => item.owner === mapItem.node);
                mapItem.node.querySelectorAll('img').forEach((img, imgIdx) => {
                    const matched = ownerAlts[imgIdx];
                    if (matched) {
                        img.setAttribute('data-al-alt-block', String(matched.entryIdx));
                        img.setAttribute('data-al-alt-text', matched.altText);
                        img.setAttribute('alt', matched.altText);
                    }
                });
            }
        }
    }

    // Collect sanitized author <style> blocks + inline ZIP stylesheets.
    const styleBlocks = [];
    if (extraCss) {
        styleBlocks.push(`<style data-al-epub-css="1">${sanitizeCssText(extraCss)}</style>`);
    }
    doc.querySelectorAll('style').forEach((styleEl) => {
        const safe = sanitizeCssText(styleEl.textContent || '');
        if (safe.trim()) {
            styleBlocks.push(`<style>${safe}</style>`);
        }
    });

    sanitizePreviewDom(doc, {
        missingImageLabel,
        resolveImageSrc: zipImageMap
            ? (rawSrc) => zipImageMap.get(rawSrc) || null
            : null
    });

    const bodyInner = doc.body ? doc.body.innerHTML : '';
    const hasAuthorStyles = styleBlocks.length > 0;
    const wrappedBody = hasAuthorStyles
        ? `<div class="al-html-body">${bodyInner}</div>`
        : `<div class="al-doc-sheet">${bodyInner}</div>`;

    return wrapPreviewIframeDocument({
        headExtra: styleBlocks.join('\n'),
        bodyHtml: wrappedBody,
        lang,
        dir,
        paperSurface: true,
        theme
    });
}

/**
 * Extracts `rels` map (`Id -> Target`) from an OOXML `.rels` document.
 * @param {string | null} relsXml
 * @returns {Map<string, { target: string, type: string }>}
 */
function parseRelsMap(relsXml) {
    const map = new Map();
    if (!relsXml) return map;
    const doc = new DOMParser().parseFromString(relsXml, 'application/xml');
    const rels = doc.getElementsByTagName('Relationship');
    for (let i = 0; i < rels.length; i++) {
        const rel = rels[i];
        const id = rel.getAttribute('Id') || '';
        const target = rel.getAttribute('Target') || '';
        const type = rel.getAttribute('Type') || '';
        if (id && target) map.set(id, { target, type });
    }
    return map;
}

/**
 * Extracts paragraph alignment class from `<w:pPr>/<w:jc>`.
 * @param {Element} p
 * @returns {string}
 */
function docxAlignClass(p) {
    const pPr = p.getElementsByTagNameNS(WORD_NS, 'pPr')[0];
    if (!pPr) return '';
    const jc = pPr.getElementsByTagNameNS(WORD_NS, 'jc')[0];
    const val = (jc?.getAttributeNS(WORD_NS, 'val') || jc?.getAttribute('w:val') || '').toLowerCase();
    if (val === 'center') return 'al-align-center';
    if (val === 'right' || val === 'end') return 'al-align-right';
    if (val === 'both' || val === 'distribute') return 'al-align-justify';
    return '';
}

/**
 * Returns list nesting level if `<w:numPr>` is present, else -1.
 * @param {Element} p
 * @returns {number}
 */
function docxListLevel(p) {
    const pPr = p.getElementsByTagNameNS(WORD_NS, 'pPr')[0];
    if (!pPr) return -1;
    const numPr = pPr.getElementsByTagNameNS(WORD_NS, 'numPr')[0];
    if (!numPr) return -1;
    const ilvl = numPr.getElementsByTagNameNS(WORD_NS, 'ilvl')[0];
    const val = Number(ilvl?.getAttributeNS(WORD_NS, 'val') || ilvl?.getAttribute('w:val') || '0');
    return Number.isFinite(val) ? Math.max(0, Math.min(2, val)) : 0;
}

/**
 * Finds embedded blip relationship IDs inside a paragraph or drawing node.
 * @param {Element} el
 * @returns {string[]}
 */
function findDrawingBlipIds(el) {
    const ids = [];
    const blips = el.getElementsByTagNameNS(A_NS, 'blip');
    for (let i = 0; i < blips.length; i++) {
        const rid = blips[i].getAttributeNS(R_NS, 'embed') || blips[i].getAttribute('r:embed') || '';
        if (rid) ids.push(rid);
    }
    return ids;
}

/**
 * Builds DOCX document preview HTML from XML + ZIP media.
 */
async function buildDocxPreview({ documentBlocks, state, binaryZip, mode, theme, lang, dir, onObjectUrl, missingImageLabel }) {
    const xmlStr = state.docxOriginalXml || (binaryZip?.file('word/document.xml') ? await binaryZip.file('word/document.xml').async('string') : '');
    if (!xmlStr) {
        return buildReadingPassPreview({
            documentBlocks,
            fileType: 'docx',
            mode,
            theme,
            lang,
            dir,
            headerLabel: state.currentFileName || 'DOCX'
        });
    }

    const parser = new DOMParser();
    const xmlDoc = parser.parseFromString(xmlStr, 'application/xml');
    const relsXml = binaryZip?.file('word/_rels/document.xml.rels')
        ? await binaryZip.file('word/_rels/document.xml.rels').async('string')
        : null;
    const relsMap = parseRelsMap(relsXml);
    const imgCache = new Map();

    // Map body entries sequentially (matching parseDocxContent order).
    const bodyIndices = [];
    documentBlocks.forEach((entry, idx) => {
        if (!entry?.isHeader && (!entry.source || entry.source === 'body')) {
            bodyIndices.push(idx);
        }
    });

    let bodyCursor = 0;
    const renderParagraph = async (p) => {
        const fullText = paragraphToCanonical(p, WORD_NS).trim();
        const blipIds = findDrawingBlipIds(p);
        const mediaParts = [];
        if (binaryZip && blipIds.length > 0) {
            for (const rid of blipIds) {
                const rel = relsMap.get(rid);
                if (!rel || !rel.type.includes('image')) continue;
                const mediaPath = resolveZipPath('word/document.xml', rel.target);
                const url = await extractZipImageUrl(binaryZip, mediaPath, onObjectUrl, imgCache);
                if (url) {
                    mediaParts.push(`<p><img src="${escapeHtml(url)}" alt=""></p>`);
                } else {
                    mediaParts.push(`<p><span class="al-img-placeholder"><span class="al-img-alt">${escapeHtml(missingImageLabel)}</span></span></p>`);
                }
            }
        }
        if (!fullText) return mediaParts.join('');

        const entryIdx = bodyIndices[bodyCursor++];
        const entry = entryIdx !== undefined ? documentBlocks[entryIdx] : null;
        if (!entry) return mediaParts.join('');

        const pPr = p.getElementsByTagNameNS(WORD_NS, 'pPr')[0];
        const pStyle = pPr?.getElementsByTagNameNS(WORD_NS, 'pStyle')[0];
        const styleVal = pStyle?.getAttributeNS(WORD_NS, 'val') || pStyle?.getAttribute('w:val') || pStyle?.getAttribute('val') || undefined;
        const meta = structureFromDocxStyle(styleVal);
        const align = docxAlignClass(p);
        const listLvl = docxListLevel(p);
        const content = renderEntrySpans(entry, entryIdx, mode, 'docx');

        const clsAttr = (cls) => (cls.trim() ? ` class="${cls.trim()}"` : '');
        let html = '';
        if (meta.structureKind === 'title') {
            html = `<p${clsAttr(`al-doc-title ${align}`)}>${content}</p>`;
        } else if (meta.structureKind === 'subtitle') {
            html = `<p${clsAttr(`al-doc-subtitle ${align}`)}>${content}</p>`;
        } else if (meta.structureKind === 'heading') {
            const lvl = Math.max(1, Math.min(6, meta.structureLevel || 2));
            html = `<h${lvl}${clsAttr(align)}>${content}</h${lvl}>`;
        } else if (listLvl >= 0) {
            html = `<p${clsAttr(`${align} al-list-indent-${listLvl}`)}>• ${content}</p>`;
        } else {
            html = `<p${clsAttr(align)}>${content}</p>`;
        }
        return html + mediaParts.join('');
    };

    const renderTable = async (tbl) => {
        const rowParts = [];
        const rows = Array.from(tbl.childNodes).filter((n) => n.nodeType === 1 && n.localName === 'tr');
        for (const tr of rows) {
            const cellParts = [];
            const cells = Array.from(tr.childNodes).filter((n) => n.nodeType === 1 && n.localName === 'tc');
            for (const tc of cells) {
                const inner = [];
                const cellChildren = Array.from(tc.childNodes).filter((n) => n.nodeType === 1);
                for (const child of cellChildren) {
                    if (child.localName === 'p') inner.push(await renderParagraph(child));
                    else if (child.localName === 'tbl') inner.push(await renderTable(child));
                }
                cellParts.push(`<td>${inner.join('')}</td>`);
            }
            rowParts.push(`<tr>${cellParts.join('')}</tr>`);
        }
        return `<table><tbody>${rowParts.join('')}</tbody></table>`;
    };

    const bodyEl = xmlDoc.getElementsByTagNameNS(WORD_NS, 'body')[0];
    const parts = [];

    // Header parts (subtle top bar)
    const headerBlocks = [];
    const footerBlocks = [];
    const hfData = state.docxHeaderFooterData || {};
    for (const filePath of Object.keys(hfData)) {
        const lower = filePath.toLowerCase();
        if (lower.includes('footnote') || lower.includes('comment')) continue;
        const targetList = lower.includes('footer') ? footerBlocks : headerBlocks;
        documentBlocks.forEach((entry, idx) => {
            if (entry?.source === filePath) {
                targetList.push(renderEntrySpans(entry, idx, mode, 'docx'));
            }
        });
    }
    if (headerBlocks.length) {
        parts.push(`<div class="al-doc-hf">${headerBlocks.join(' · ')}</div>`);
    }

    if (bodyEl) {
        for (const child of Array.from(bodyEl.childNodes)) {
            if (child.nodeType !== 1) continue;
            if (child.localName === 'p') parts.push(await renderParagraph(child));
            else if (child.localName === 'tbl') parts.push(await renderTable(child));
        }
    }

    if (footerBlocks.length) {
        parts.push(`<div class="al-doc-hf al-doc-hf-footer">${footerBlocks.join(' · ')}</div>`);
    }

    const html = wrapPreviewIframeDocument({
        bodyHtml: `<div class="al-doc-sheet">${parts.join('\n')}</div>`,
        lang,
        dir,
        paperSurface: true,
        theme
    });
    return { html, sections: [], activeSectionId: '', paperSurface: true, sectionForBlock: new Map() };
}

/**
 * Builds ODT document preview from `content.xml` + `Pictures/*`.
 */
async function buildOdtPreview({ documentBlocks, state, binaryZip, mode, theme, lang, dir, onObjectUrl }) {
    const xmlStr = state.odtOriginalXml || (binaryZip?.file('content.xml') ? await binaryZip.file('content.xml').async('string') : '');
    if (!xmlStr) {
        return buildReadingPassPreview({
            documentBlocks,
            fileType: 'odt',
            mode,
            theme,
            lang,
            dir,
            headerLabel: state.currentFileName || 'ODT'
        });
    }
    const xmlDoc = new DOMParser().parseFromString(xmlStr, 'application/xml');
    const officeBody = xmlDoc.documentElement.getElementsByTagNameNS(ODF_OFFICE_NS, 'body')[0];
    const officeText = officeBody?.getElementsByTagNameNS(ODF_OFFICE_NS, 'text')[0];
    if (!officeText) {
        return buildReadingPassPreview({ documentBlocks, fileType: 'odt', mode, theme, lang, dir });
    }

    const imgCache = new Map();
    const parts = [];
    let cursor = 0;
    const validEntries = [];
    documentBlocks.forEach((e, idx) => {
        if (!e?.isHeader) validEntries.push(idx);
    });

    const renderOdtTextNode = (node) => {
        const idx = validEntries[cursor++];
        const entry = idx !== undefined ? documentBlocks[idx] : null;
        if (!entry) return '';
        const content = renderEntrySpans(entry, idx, mode, 'odt');
        if (node.localName === 'h') {
            const levelAttr = node.getAttributeNS(ODF_TEXT_NS, 'outline-level') || node.getAttribute('text:outline-level') || '1';
            const lvl = Math.max(1, Math.min(6, parseInt(levelAttr, 10) || 1));
            return `<h${lvl}>${content}</h${lvl}>`;
        }
        return `<p>${content}</p>`;
    };

    for (const child of Array.from(officeText.childNodes)) {
        if (child.nodeType !== 1) continue;
        if (child.namespaceURI === ODF_TEXT_NS && (child.localName === 'p' || child.localName === 'h')) {
            const text = (child.textContent || '').trim();
            if (text) parts.push(renderOdtTextNode(child));
            const images = child.getElementsByTagNameNS(ODF_DRAW_NS, 'image');
            for (let i = 0; i < images.length; i++) {
                const href = images[i].getAttributeNS(XLINK_NS, 'href') || images[i].getAttribute('xlink:href') || '';
                const url = await extractZipImageUrl(binaryZip, href, onObjectUrl, imgCache);
                if (url) parts.push(`<p><img src="${escapeHtml(url)}" alt=""></p>`);
            }
        } else if (child.namespaceURI === ODF_TEXT_NS && child.localName === 'list') {
            const items = Array.from(child.getElementsByTagNameNS(ODF_TEXT_NS, 'list-item')).map((li) => {
                const ps = Array.from(li.getElementsByTagNameNS(ODF_TEXT_NS, 'p')).filter((p) => (p.textContent || '').trim());
                if (ps.length) {
                    return `<li>${ps.map((p) => renderOdtTextNode(p)).join('')}</li>`;
                }
                return `<li>${escapeHtml((li.textContent || '').trim())}</li>`;
            });
            if (items.length) parts.push(`<ul>${items.join('')}</ul>`);
        } else if (child.namespaceURI === ODF_TABLE_NS && child.localName === 'table') {
            const rows = Array.from(child.getElementsByTagNameNS(ODF_TABLE_NS, 'table-row')).map((tr) => {
                const cells = Array.from(tr.getElementsByTagNameNS(ODF_TABLE_NS, 'table-cell')).map((tc) => {
                    const ps = Array.from(tc.getElementsByTagNameNS(ODF_TEXT_NS, 'p')).filter((p) => (p.textContent || '').trim());
                    if (ps.length) {
                        return `<td>${ps.map((p) => renderOdtTextNode(p)).join('')}</td>`;
                    }
                    return `<td>${escapeHtml((tc.textContent || '').trim())}</td>`;
                });
                return `<tr>${cells.join('')}</tr>`;
            });
            if (rows.length) parts.push(`<table><tbody>${rows.join('')}</tbody></table>`);
        }
    }

    const html = wrapPreviewIframeDocument({
        bodyHtml: `<div class="al-doc-sheet">${parts.join('\n')}</div>`,
        lang,
        dir,
        paperSurface: true,
        theme
    });
    return { html, sections: [], activeSectionId: '', paperSurface: true, sectionForBlock: new Map() };
}

/**
 * Builds PPTX slide card preview with embedded images and speaker notes.
 */
async function buildPptxPreview({ documentBlocks, binaryZip, mode, sectionId, theme, lang, dir, onObjectUrl, labels }) {
    const slideNumbers = [];
    const seen = new Set();
    const sectionForBlock = new Map();

    documentBlocks.forEach((entry, idx) => {
        if (entry?.isHeader) return;
        const sNum = Number(entry.pptxSlide) || 1;
        sectionForBlock.set(idx, `slide-${sNum}`);
        if (!seen.has(sNum)) {
            seen.add(sNum);
            slideNumbers.push(sNum);
        }
    });
    slideNumbers.sort((a, b) => a - b);

    const sections = slideNumbers.map((num) => ({
        id: `slide-${num}`,
        label: labels.slide(num)
    }));
    const activeSectionId = sections.some((s) => s.id === sectionId)
        ? sectionId
        : (sections[0]?.id || 'slide-1');
    const activeNum = Number(activeSectionId.replace('slide-', '')) || 1;

    const slideEntries = [];
    const noteEntries = [];
    let slidePath = '';
    documentBlocks.forEach((entry, idx) => {
        if (entry?.isHeader) return;
        if ((Number(entry.pptxSlide) || 1) !== activeNum) return;
        if (entry.pptxNotes) {
            noteEntries.push({ entry, idx });
        } else {
            slideEntries.push({ entry, idx });
            if (!slidePath && entry.pptxPath) slidePath = entry.pptxPath;
        }
    });

    // Slide images from slide rels
    const mediaHtml = [];
    if (binaryZip && slidePath) {
        const relsPath = slidePath.replace(/([^/]+)$/, '_rels/$1.rels');
        const relsXml = binaryZip.file(relsPath) ? await binaryZip.file(relsPath).async('string') : null;
        const relsMap = parseRelsMap(relsXml);
        const imgCache = new Map();
        for (const rel of relsMap.values()) {
            if (!rel.type.includes('image')) continue;
            const mediaPath = resolveZipPath(slidePath, rel.target);
            const url = await extractZipImageUrl(binaryZip, mediaPath, onObjectUrl, imgCache);
            if (url) mediaHtml.push(`<img src="${escapeHtml(url)}" alt="">`);
        }
    }

    const slideLines = slideEntries.map(({ entry, idx }, i) => {
        const spans = renderEntrySpans(entry, idx, mode, 'pptx');
        if (i === 0) return `<h2 class="al-slide-title">${spans}</h2>`;
        return `<p class="al-slide-text">${spans}</p>`;
    });

    const notesHtml = noteEntries.length
        ? `<div class="al-slide-notes"><div class="al-slide-notes-label">${escapeHtml(labels.notes)}</div>${noteEntries.map(({ entry, idx }) => `<p>${renderEntrySpans(entry, idx, mode, 'pptx')}</p>`).join('')}</div>`
        : '';

    const bodyHtml = [
        '<div class="al-slide-wrap">',
        '<div class="al-slide-card">',
        `<div class="al-slide-kicker">${escapeHtml(labels.slide(activeNum))} / ${sections.length}</div>`,
        slideLines.join('\n'),
        mediaHtml.length ? `<div class="al-slide-media">${mediaHtml.join('')}</div>` : '',
        '</div>',
        notesHtml,
        '</div>'
    ].join('\n');

    return {
        html: wrapPreviewIframeDocument({ bodyHtml, lang, dir, paperSurface: true, theme }),
        sections,
        activeSectionId,
        paperSurface: true,
        sectionForBlock
    };
}

/**
 * Builds ODP slide preview from `<draw:page>` elements.
 */
async function buildOdpPreview({ documentBlocks, state, binaryZip, mode, sectionId, theme, lang, dir, labels }) {
    const xmlStr = state.odpOriginalXml || (binaryZip?.file('content.xml') ? await binaryZip.file('content.xml').async('string') : '');
    if (!xmlStr) {
        return buildReadingPassPreview({ documentBlocks, fileType: 'odp', mode, theme, lang, dir });
    }
    const xmlDoc = new DOMParser().parseFromString(xmlStr, 'application/xml');
    const pages = Array.from(xmlDoc.getElementsByTagNameNS(ODF_DRAW_NS, 'page'));
    if (!pages.length) {
        return buildReadingPassPreview({ documentBlocks, fileType: 'odp', mode, theme, lang, dir });
    }

    const sectionForBlock = new Map();
    const slideGroups = new Map();
    let cursor = 0;
    const validIndices = [];
    documentBlocks.forEach((e, idx) => {
        if (!e?.isHeader) validIndices.push(idx);
    });

    pages.forEach((page, pIdx) => {
        const sId = `slide-${pIdx + 1}`;
        const list = [];
        const ps = page.getElementsByTagNameNS(ODF_TEXT_NS, 'p');
        for (let i = 0; i < ps.length; i++) {
            const text = (ps[i].textContent || '').trim();
            if (!text) continue;
            const idx = validIndices[cursor++];
            if (idx !== undefined) {
                sectionForBlock.set(idx, sId);
                list.push({ entry: documentBlocks[idx], idx });
            }
        }
        slideGroups.set(sId, list);
    });

    const sections = pages.map((_, i) => ({
        id: `slide-${i + 1}`,
        label: labels.slide(i + 1)
    }));
    const activeSectionId = sections.some((s) => s.id === sectionId) ? sectionId : sections[0].id;
    const items = slideGroups.get(activeSectionId) || [];
    const slideNum = Number(activeSectionId.replace('slide-', '')) || 1;

    const bodyHtml = [
        '<div class="al-slide-wrap"><div class="al-slide-card">',
        `<div class="al-slide-kicker">${escapeHtml(labels.slide(slideNum))} / ${sections.length}</div>`,
        items.map(({ entry, idx }, i) => i === 0
            ? `<h2 class="al-slide-title">${renderEntrySpans(entry, idx, mode, 'odp')}</h2>`
            : `<p class="al-slide-text">${renderEntrySpans(entry, idx, mode, 'odp')}</p>`
        ).join('\n'),
        '</div></div>'
    ].join('\n');

    return {
        html: wrapPreviewIframeDocument({ bodyHtml, lang, dir, paperSurface: true, theme }),
        sections,
        activeSectionId,
        paperSurface: true,
        sectionForBlock
    };
}

/**
 * Converts a 0-based column index into Excel column letters (0 -> A, 25 -> Z, 26 -> AA).
 * @param {number} col
 * @returns {string}
 */
function colLetter(col) {
    let n = col;
    let out = '';
    while (n >= 0) {
        out = String.fromCharCode((n % 26) + 65) + out;
        n = Math.floor(n / 26) - 1;
    }
    return out;
}

/**
 * Strips an optional `SheetName!` prefix from a source cell ref (`GameUI!C2` -> `C2`).
 * @param {string} sourceRef
 * @param {string} [sheetName]
 * @returns {string}
 */
function extractBareCellRef(sourceRef, sheetName = '') {
    const raw = String(sourceRef || '').trim();
    if (!raw) return '';
    if (sheetName && raw.startsWith(`${sheetName}!`)) {
        return raw.slice(sheetName.length + 1);
    }
    const bangIdx = raw.lastIndexOf('!');
    return bangIdx >= 0 ? raw.slice(bangIdx + 1) : raw;
}

/**
 * Reads an ODS `table:number-columns-repeated` / row-repeat attribute safely.
 * @param {Element} el
 * @returns {number}
 */
function readOdsRepeatCount(el) {
    const raw = Number(
        el?.getAttributeNS?.(ODF_TABLE_NS, 'number-columns-repeated')
        || el?.getAttribute?.('table:number-columns-repeated')
        || '1'
    );
    return Number.isInteger(raw) && raw > 0 ? raw : 1;
}

/**
 * Extracts text from an ODS table cell while preserving `text:p` line breaks.
 * @param {Element} cellEl
 * @returns {string}
 */
function readOdsCellPreviewText(cellEl) {
    const ps = cellEl.getElementsByTagNameNS(ODF_TEXT_NS, 'p');
    if (ps.length > 0) {
        const parts = [];
        for (let i = 0; i < ps.length; i++) {
            parts.push(ps[i].textContent || '');
        }
        const joined = parts.join('\n').trim();
        if (joined) return joined;
    }
    const valType = (cellEl.getAttributeNS(ODF_OFFICE_NS, 'value-type') || cellEl.getAttribute('office:value-type') || '').toLowerCase();
    if (valType === 'float' || valType === 'number') {
        return String(cellEl.getAttributeNS(ODF_OFFICE_NS, 'value') || cellEl.getAttribute('office:value') || '').trim();
    }
    return '';
}

const PREVIEW_MAX_SHEET_ROWS = 200;

/**
 * Computes a row window for large spreadsheets, keeping row 0 pinned when it is a header
 * and centering the visible slice around `activeRowIdx` when present.
 * @param {number} totalRows
 * @param {number} activeRowIdx
 * @param {{ maxRows?: number, pinnedHeader?: boolean }} [options]
 * @returns {{ indices: number[], truncated: boolean, startRow: number, endRow: number, totalRows: number }}
 */
function computeSheetRowWindow(totalRows, activeRowIdx, { maxRows = PREVIEW_MAX_SHEET_ROWS, pinnedHeader = false } = {}) {
    if (totalRows <= maxRows) {
        return {
            indices: Array.from({ length: totalRows }, (_, i) => i),
            truncated: false,
            startRow: totalRows > 0 ? 1 : 0,
            endRow: totalRows,
            totalRows
        };
    }

    const bodyStart = pinnedHeader ? 1 : 0;
    const budget = Math.max(1, maxRows - bodyStart);
    let winStart = bodyStart;
    if (Number.isInteger(activeRowIdx) && activeRowIdx >= bodyStart) {
        winStart = activeRowIdx - Math.floor(budget / 2);
    }
    const maxWinStart = Math.max(bodyStart, totalRows - budget);
    winStart = Math.max(bodyStart, Math.min(winStart, maxWinStart));
    const winEnd = Math.min(totalRows - 1, winStart + budget - 1);

    const indices = pinnedHeader ? [0] : [];
    for (let i = winStart; i <= winEnd; i++) {
        indices.push(i);
    }
    return {
        indices,
        truncated: true,
        startRow: winStart + 1,
        endRow: winEnd + 1,
        totalRows
    };
}

/**
 * Renders a simple HTML spreadsheet table from matrix rows of `{ html }`.
 * Applies `hiddenCols` directly at render time (zero flash) while protecting
 * active Source/Target columns (`protectedCols`).
 * @param {Array<Array<{ html: string }>>} rows
 * @param {{
 *   headers?: string[] | null,
 *   showRowNumbers?: boolean,
 *   rowNumbers?: Array<number|string> | null,
 *   wideCols?: Set<number> | null,
 *   protectedCols?: Set<number> | null,
 *   hiddenCols?: Set<number> | number[] | null,
 *   windowNote?: string,
 *   hideColLabel?: (colLabel: string) => string,
 *   showAllColsLabel?: string,
 *   allowHide?: boolean
 * }} [options]
 * @returns {string}
 */
function renderSheetGridTable(rows, options = {}) {
    const {
        headers = null,
        showRowNumbers = true,
        rowNumbers = null,
        wideCols = null,
        protectedCols = null,
        hiddenCols = null,
        windowNote = '',
        hideColLabel = (col) => `Hide column ${col}`,
        showAllColsLabel = 'Show all columns',
        allowHide = false
    } = options;
    const colCount = Math.max(
        headers ? headers.length : 0,
        rows.reduce((max, r) => Math.max(max, r.length), 0)
    );
    if (colCount === 0) return '';

    const rawHidden = hiddenCols instanceof Set
        ? hiddenCols
        : new Set(Array.isArray(hiddenCols) ? hiddenCols : []);
    /** @type {Set<number>} */
    const effectiveHidden = new Set();
    for (const c of rawHidden) {
        if (Number.isInteger(c) && c >= 0 && c < colCount && !protectedCols?.has(c)) {
            effectiveHidden.add(c);
        }
    }

    let lastVisibleCol = -1;
    for (let c = colCount - 1; c >= 0; c--) {
        if (!effectiveHidden.has(c)) {
            lastVisibleCol = c;
            break;
        }
    }

    const headCells = showRowNumbers ? ['<th class="al-row-head"></th>'] : [];
    for (let c = 0; c < colCount; c++) {
        const rawLabel = headers ? String(headers[c] ?? '') : colLetter(c);
        const label = escapeHtml(rawLabel);
        const isProtected = Boolean(protectedCols?.has(c));
        const isHidden = effectiveHidden.has(c);
        const classes = ['al-col-head'];
        if (wideCols?.has(c)) classes.push('al-col-text');
        if (isHidden) classes.push('is-col-hidden');
        if (c === lastVisibleCol) classes.push('is-last-visible-col');
        const hideBtn = allowHide && !isProtected
            ? `<button type="button" class="al-col-hide-btn" data-al-hide-col="${c}" aria-label="${escapeHtml(hideColLabel(rawLabel))}" data-al-tip="${escapeHtml(hideColLabel(rawLabel))}"><svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9.88 9.88a3 3 0 1 0 4.24 4.24"></path><path d="M10.73 5.08A10.43 10.43 0 0 1 12 5c7 0 10 7 10 7a13.16 13.16 0 0 1-1.67 2.68"></path><path d="M6.61 6.61A13.526 13.526 0 0 0 2 12s3 7 10 7a9.74 9.74 0 0 0 5.39-1.61"></path><line x1="2" y1="2" x2="22" y2="22"></line></svg></button>`
            : '';
        const protAttr = isProtected ? ' data-al-protected="true"' : '';
        headCells.push(`<th class="${classes.join(' ')}" data-al-col="${c}"${protAttr}>${hideBtn}${label}<span class="al-col-resizer" data-al-resize-col="${c}" aria-hidden="true"></span></th>`);
    }
    const bodyRows = rows.map((row, rIdx) => {
        const tds = showRowNumbers
            ? [`<th class="al-row-head">${escapeHtml(rowNumbers?.[rIdx] ?? (rIdx + 1))}</th>`]
            : [];
        for (let c = 0; c < colCount; c++) {
            const tdCls = effectiveHidden.has(c) ? ' class="is-col-hidden"' : '';
            tds.push(`<td data-al-col="${c}"${tdCls}>${row[c]?.html || ''}</td>`);
        }
        return `<tr>${tds.join('')}</tr>`;
    });

    const stripHiddenClass = !windowNote ? ' is-hidden' : '';
    const noteHtml = windowNote ? `<div class="al-sheet-window-note">${escapeHtml(windowNote)}</div>` : '';
    const stripHtml = `<div class="al-sheet-status-strip${stripHiddenClass}" data-al-sheet-strip>${noteHtml}</div>`;
    return `<div class="al-sheet-layout">${stripHtml}<div class="al-sheet-wrap"><table class="al-sheet-table"><thead><tr>${headCells.join('')}</tr></thead><tbody>${bodyRows.join('')}</tbody></table></div></div>`;
}

/**
 * Builds spreadsheet preview for XLSX, ODS, and CSV.
 */
async function buildSpreadsheetPreview({
    fileType,
    documentBlocks,
    state,
    binaryZip,
    mode,
    sectionId,
    theme,
    lang,
    dir,
    labels,
    activeBlockIndex = -1,
    hiddenCols = null,
    hiddenColsTouched = false
}) {
    const sectionForBlock = new Map();
    const WIDE_SHEET_AUTOHIDE_COL_THRESHOLD = 10;
    const matrixColCount = (matrix) => (matrix || []).reduce((max, r) => Math.max(max, Array.isArray(r) ? r.length : 0), 0);
    const resolveEffectiveHidden = (xmlHiddenCols, protectedCols, colCount = 0, mappedCols = null) => {
        const hasExplicitHidden = hiddenCols && (hiddenCols instanceof Set ? hiddenCols.size > 0 : hiddenCols.length > 0);
        const source = hiddenColsTouched
            ? (hiddenCols instanceof Set ? hiddenCols : new Set(Array.isArray(hiddenCols) ? hiddenCols : []))
            : (hasExplicitHidden
                ? (hiddenCols instanceof Set ? hiddenCols : new Set(hiddenCols))
                : new Set(xmlHiddenCols || []));
        if (!hiddenColsTouched && !hasExplicitHidden && colCount > WIDE_SHEET_AUTOHIDE_COL_THRESHOLD) {
            const keepSet = new Set(protectedCols || []);
            if (Array.isArray(mappedCols)) {
                for (const c of mappedCols) {
                    if (Number.isInteger(c) && c >= 0) keepSet.add(c);
                }
            }
            for (let c = 0; c < colCount; c++) {
                if (!keepSet.has(c)) source.add(c);
            }
        }
        const out = new Set();
        for (const col of source) {
            if (Number.isInteger(col) && col >= 0 && !protectedCols?.has(col)) out.add(col);
        }
        return out;
    };

    // CSV / TSV grid mode or default table
    if (fileType === 'csv' || fileType === 'tsv') {
        const grid = state.spreadsheetGrid;
        if (grid?.rows?.length) {
            const entryByRow = new Map();
            let activeRowIdx = -1;
            let cursor = 0;
            const startRow = grid.headerRow ? 1 : 0;
            for (let r = startRow; r < grid.rows.length; r++) {
                const srcVal = String(grid.rows[r]?.[grid.sourceCol] ?? '').trim();
                if (!srcVal) continue;
                while (cursor < documentBlocks.length && documentBlocks[cursor]?.isHeader) cursor++;
                if (cursor < documentBlocks.length) {
                    if (cursor === activeBlockIndex) activeRowIdx = r;
                    entryByRow.set(r, cursor++);
                }
            }
            const win = computeSheetRowWindow(grid.rows.length, activeRowIdx, {
                maxRows: PREVIEW_MAX_SHEET_ROWS,
                pinnedHeader: Boolean(grid.headerRow)
            });
            const rowNumbers = win.indices.map((rIdx) => rIdx + 1);
            const rawMatrix = win.indices.map((rIdx) => {
                const row = grid.rows[rIdx] || [];
                return row.map((cell, cIdx) => {
                    if (cIdx === grid.targetCol && entryByRow.has(rIdx)) {
                        const idx = entryByRow.get(rIdx);
                        return { html: renderEntrySpans(documentBlocks[idx], idx, mode, 'csv') };
                    }
                    return { html: escapeHtml(cell) };
                });
            });
            const baseWide = new Set([grid.sourceCol, grid.targetCol].filter((c) => Number.isInteger(c) && c >= 0));
            const windowNote = win.truncated ? labels.sheetWindow(win.startRow, win.endRow, win.totalRows) : '';
            const effHidden = resolveEffectiveHidden([], baseWide, matrixColCount(rawMatrix), grid.mappedCols || null);
            return {
                html: wrapPreviewIframeDocument({
                    bodyHtml: renderSheetGridTable(rawMatrix, {
                        rowNumbers,
                        wideCols: baseWide,
                        protectedCols: baseWide,
                        hiddenCols: effHidden,
                        windowNote,
                        allowHide: true,
                        hideColLabel: labels.hideCol,
                        showAllColsLabel: labels.showAllCols
                    }),
                    lang,
                    dir,
                    paperSurface: true,
                    theme
                }),
                sections: [],
                activeSectionId: '',
                paperSurface: true,
                sectionForBlock,
                seededHiddenCols: Array.from(effHidden)
            };
        }
        const matrix = [];
        documentBlocks.forEach((entry, idx) => {
            if (entry?.isHeader) return;
            matrix.push([
                { html: entry.msgctxt ? `<code>${escapeHtml(entry.msgctxt)}</code>` : String(idx + 1) },
                { html: renderEntrySpans(entry, idx, mode, 'csv') }
            ]);
        });
        return {
            html: wrapPreviewIframeDocument({ bodyHtml: renderSheetGridTable(matrix), lang, dir, paperSurface: true, theme }),
            sections: [],
            activeSectionId: '',
            paperSurface: true,
            sectionForBlock
        };
    }

    // Column-setup XLSX entries grouped by sheetPath
    const isXlsxColumnMode = fileType === 'xlsx' && documentBlocks.some((e) => e?.targetCellRef && e?.sheetPath);
    if (isXlsxColumnMode) {
        const sheetMap = new Map();
        const sheetOrder = [];
        documentBlocks.forEach((entry, idx) => {
            if (entry?.isHeader) return;
            const sId = entry.sheetPath || entry.sheetName || 'sheet-1';
            const sLabel = entry.sheetName || labels.sheet(sheetOrder.length + 1);
            if (!sheetMap.has(sId)) {
                const rawLabel = entry.sheetName || labels.sheet(sheetOrder.length + 1);
                const sLabel = entry.sheetHidden ? `${rawLabel} (${labels.hiddenSheet})` : rawLabel;
                sheetMap.set(sId, { id: sId, label: sLabel, entries: [] });
                sheetOrder.push(sId);
            }
            sheetMap.get(sId).entries.push({ entry, idx });
            sectionForBlock.set(idx, sId);
        });
        const sections = sheetOrder.map((id) => ({ id, label: sheetMap.get(id).label }));
        const activeSectionId = sections.some((s) => s.id === sectionId) ? sectionId : (sections[0]?.id || '');
        const active = sheetMap.get(activeSectionId);

        if (binaryZip && activeSectionId && binaryZip.file(activeSectionId)) {
            const parser = new DOMParser();
            let sharedTexts = [];
            const ssFile = binaryZip.file('xl/sharedStrings.xml');
            const ssXml = ssFile ? await ssFile.async('string') : (state.xlsxOriginalXml || '');
            if (ssXml) {
                const ssDoc = parser.parseFromString(ssXml, 'application/xml');
                const siNodes = Array.from(ssDoc.getElementsByTagNameNS(SS_NS, 'si'));
                sharedTexts = siNodes.map((si) => xlsxContainerToCanonical(si, SS_NS).trim());
            }

            /** @type {Map<number, { targetColIdx: number, sourceColIdx: number | null, entry: object, idx: number }>} */
            const entryByRowNum = new Map();
            /** @type {Set<number>} */
            const wideColSet = new Set();
            let activeRowNum = -1;
            for (const item of (active?.entries || [])) {
                const targetPos = parseCellRef(item.entry.targetCellRef);
                if (!targetPos) continue;
                const bareSrc = extractBareCellRef(item.entry.sourceRef || item.entry.sourceCellRef, item.entry.sheetName);
                const sourcePos = parseCellRef(bareSrc);
                const rowNum = targetPos.row + 1;
                if (item.idx === activeBlockIndex) activeRowNum = rowNum;
                wideColSet.add(targetPos.col);
                if (sourcePos) wideColSet.add(sourcePos.col);
                entryByRowNum.set(rowNum, {
                    targetColIdx: targetPos.col,
                    sourceColIdx: sourcePos ? sourcePos.col : null,
                    entry: item.entry,
                    idx: item.idx
                });
            }

            const sheetXml = await binaryZip.file(activeSectionId).async('string');
            const sheetDoc = parser.parseFromString(sheetXml, 'application/xml');
            const xmlHiddenCols = parseXlsxHiddenCols(sheetDoc);
            const allRowNodes = Array.from(sheetDoc.getElementsByTagNameNS(SS_NS, 'row'));
            const firstRowNum = allRowNodes.length > 0 ? (Number(allRowNodes[0].getAttribute('r')) || 1) : -1;
            const pinnedHeader = firstRowNum > 0 && !entryByRowNum.has(firstRowNum);
            const activeNodeIdx = activeRowNum > 0
                ? allRowNodes.findIndex((rowEl, rIdx) => (Number(rowEl.getAttribute('r')) || (rIdx + 1)) === activeRowNum)
                : -1;
            const win = computeSheetRowWindow(allRowNodes.length, activeNodeIdx, {
                maxRows: PREVIEW_MAX_SHEET_ROWS,
                pinnedHeader
            });
            const rawMatrix = [];
            const rowNumbers = [];
            const seenRowNums = new Set();

            win.indices.forEach((nodeIdx) => {
                const rowEl = allRowNodes[nodeIdx];
                const rowNum = Number(rowEl.getAttribute('r')) || (nodeIdx + 1);
                seenRowNums.add(rowNum);
                rowNumbers.push(rowNum);
                const rowCells = [];
                const cells = Array.from(rowEl.getElementsByTagNameNS(SS_NS, 'c'));
                for (const c of cells) {
                    const ref = c.getAttribute('r') || '';
                    const pos = parseCellRef(ref);
                    const colIdx = pos ? pos.col : rowCells.length;
                    const type = c.getAttribute('t') || '';
                    let cellHtml = '';
                    if (type === 's') {
                        const sIdx = Number(c.getElementsByTagNameNS(SS_NS, 'v')[0]?.textContent || -1);
                        const txt = sharedTexts[sIdx] ?? '';
                        cellHtml = formatSegmentInnerHtml(txt, 'xlsx');
                    } else if (type === 'inlineStr') {
                        const isEl = c.getElementsByTagNameNS(SS_NS, 'is')[0];
                        const txt = isEl ? xlsxContainerToCanonical(isEl, SS_NS).trim() : '';
                        cellHtml = formatSegmentInnerHtml(txt, 'xlsx');
                    } else {
                        const v = c.getElementsByTagNameNS(SS_NS, 'v')[0]?.textContent || '';
                        cellHtml = escapeHtml(v);
                    }
                    rowCells[colIdx] = { html: cellHtml };
                }

                const entryInfo = entryByRowNum.get(rowNum);
                if (entryInfo) {
                    const anchorCol = mode === 'source' && Number.isInteger(entryInfo.sourceColIdx)
                        ? entryInfo.sourceColIdx
                        : entryInfo.targetColIdx;
                    rowCells[anchorCol] = { html: renderEntrySpans(entryInfo.entry, entryInfo.idx, mode, 'xlsx') };
                }
                rawMatrix.push(rowCells);
            });

            // Include anchored rows missing from <row> XML (within the visible range or when XML has no rows)
            const extraRowNums = Array.from(entryByRowNum.keys()).filter((n) => !seenRowNums.has(n)).sort((a, b) => a - b);
            const minVisibleRow = rowNumbers.length ? Math.min(...rowNumbers) : 1;
            const maxVisibleRow = rowNumbers.length ? Math.max(...rowNumbers) : Infinity;
            for (const rowNum of extraRowNums) {
                if (rawMatrix.length >= PREVIEW_MAX_SHEET_ROWS) break;
                if (win.truncated && (rowNum < minVisibleRow || rowNum > maxVisibleRow)) continue;
                const entryInfo = entryByRowNum.get(rowNum);
                const rowCells = [];
                const anchorCol = mode === 'source' && Number.isInteger(entryInfo.sourceColIdx)
                    ? entryInfo.sourceColIdx
                    : entryInfo.targetColIdx;
                rowCells[anchorCol] = { html: renderEntrySpans(entryInfo.entry, entryInfo.idx, mode, 'xlsx') };
                rawMatrix.push(rowCells);
                rowNumbers.push(rowNum);
            }

            const windowNote = win.truncated ? labels.sheetWindow(win.startRow, win.endRow, win.totalRows) : '';
            const mappedCols = active?.entries?.find((it) => Array.isArray(it.entry?.mappedCols))?.entry?.mappedCols || null;
            const effHidden = resolveEffectiveHidden(xmlHiddenCols, wideColSet, matrixColCount(rawMatrix), mappedCols);
            return {
                html: wrapPreviewIframeDocument({
                    bodyHtml: renderSheetGridTable(rawMatrix, {
                        rowNumbers,
                        wideCols: wideColSet,
                        protectedCols: wideColSet,
                        hiddenCols: effHidden,
                        windowNote,
                        allowHide: true,
                        hideColLabel: labels.hideCol,
                        showAllColsLabel: labels.showAllCols
                    }),
                    lang,
                    dir,
                    paperSurface: true,
                    theme
                }),
                sections,
                activeSectionId,
                paperSurface: true,
                sectionForBlock,
                seededHiddenCols: Array.from(effHidden)
            };
        }

        const fallbackMatrix = (active?.entries || []).map(({ entry, idx }) => [
            { html: escapeHtml(extractBareCellRef(entry.sourceRef || entry.sourceCellRef || entry.cellRef || '', entry.sheetName)) },
            { html: renderEntrySpans(entry, idx, mode, fileType) }
        ]);
        const valueHeader = mode === 'source' ? labels.source : labels.target;
        return {
            html: wrapPreviewIframeDocument({
                bodyHtml: renderSheetGridTable(fallbackMatrix, { headers: [labels.cell, valueHeader], showRowNumbers: false }),
                lang,
                dir,
                paperSurface: true,
                theme
            }),
            sections,
            activeSectionId,
            paperSurface: true,
            sectionForBlock
        };
    }

    // Column-setup ODS entries grouped by odsTable
    const isOdsColumnMode = fileType === 'ods' && documentBlocks.some((e) => Number.isInteger(e?.odsTable) && Number.isInteger(e?.odsCol));
    if (isOdsColumnMode) {
        const sheetMap = new Map();
        const sheetOrder = [];
        documentBlocks.forEach((entry, idx) => {
            if (entry?.isHeader) return;
            const sId = String(entry.odsTable ?? 0);
            const sLabel = entry.sheetName || labels.sheet(sheetOrder.length + 1);
            if (!sheetMap.has(sId)) {
                const rawLabel = entry.sheetName || labels.sheet(sheetOrder.length + 1);
                const sLabel = entry.sheetHidden ? `${rawLabel} (${labels.hiddenSheet})` : rawLabel;
                sheetMap.set(sId, { id: sId, label: sLabel, entries: [] });
                sheetOrder.push(sId);
            }
            sheetMap.get(sId).entries.push({ entry, idx });
            sectionForBlock.set(idx, sId);
        });
        const sections = sheetOrder.map((id) => ({ id, label: sheetMap.get(id).label }));
        const activeSectionId = sections.some((s) => s.id === sectionId) ? sectionId : (sections[0]?.id || '');
        const active = sheetMap.get(activeSectionId);

        const contentFile = binaryZip?.file?.('content.xml');
        const odsXml = contentFile ? await contentFile.async('string') : (state.odsOriginalXml || '');
        if (odsXml) {
            const parser = new DOMParser();
            const xmlDoc = parser.parseFromString(odsXml, 'application/xml');
            const spreadsheet = xmlDoc.documentElement.getElementsByTagNameNS(ODF_OFFICE_NS, 'spreadsheet')[0];
            const tables = spreadsheet ? Array.from(spreadsheet.getElementsByTagNameNS(ODF_TABLE_NS, 'table')) : [];
            const tableEl = tables[Number(activeSectionId)];
            if (tableEl) {
                /** @type {Map<number, { targetColIdx: number, sourceColIdx: number | null, entry: object, idx: number }>} */
                const entryByRow = new Map();
                /** @type {Set<number>} */
                const wideColSet = new Set();
                let activeRowIdx = -1;
                for (const item of (active?.entries || [])) {
                    if (!Number.isInteger(item.entry.odsRow)) continue;
                    const bareSrc = extractBareCellRef(item.entry.sourceRef || item.entry.sourceCellRef, item.entry.sheetName);
                    const sourcePos = parseCellRef(bareSrc);
                    if (item.idx === activeBlockIndex) activeRowIdx = item.entry.odsRow;
                    wideColSet.add(item.entry.odsCol);
                    if (sourcePos) wideColSet.add(sourcePos.col);
                    entryByRow.set(item.entry.odsRow, {
                        targetColIdx: item.entry.odsCol,
                        sourceColIdx: sourcePos ? sourcePos.col : null,
                        entry: item.entry,
                        idx: item.idx
                    });
                }

                const MAX_ODS_COLS = 64;
                const allRowNodes = Array.from(tableEl.getElementsByTagNameNS(ODF_TABLE_NS, 'table-row'));
                const pinnedHeader = allRowNodes.length > 0 && !entryByRow.has(0);
                const win = computeSheetRowWindow(allRowNodes.length, activeRowIdx, {
                    maxRows: PREVIEW_MAX_SHEET_ROWS,
                    pinnedHeader
                });
                const rowNumbers = win.indices.map((rIdx) => rIdx + 1);
                const rawMatrix = [];
                win.indices.forEach((rIdx) => {
                    const rowEl = allRowNodes[rIdx];
                    const rowCells = [];
                    let colCursor = 0;
                    const children = Array.from(rowEl.children || []);
                    for (const child of children) {
                        const local = child.localName || '';
                        if (local !== 'table-cell' && local !== 'covered-table-cell') continue;
                        const repeat = readOdsRepeatCount(child);
                        const txt = local === 'table-cell' ? readOdsCellPreviewText(child) : '';
                        if (txt) {
                            const limit = Math.min(repeat, MAX_ODS_COLS - colCursor);
                            const formatted = formatSegmentInnerHtml(txt, 'ods');
                            for (let k = 0; k < limit; k++) {
                                rowCells[colCursor + k] = { html: formatted };
                            }
                        }
                        colCursor += repeat;
                        if (colCursor >= MAX_ODS_COLS) break;
                    }

                    const entryInfo = entryByRow.get(rIdx);
                    if (entryInfo) {
                        const anchorCol = mode === 'source' && Number.isInteger(entryInfo.sourceColIdx)
                            ? entryInfo.sourceColIdx
                            : entryInfo.targetColIdx;
                        rowCells[anchorCol] = { html: renderEntrySpans(entryInfo.entry, entryInfo.idx, mode, 'ods') };
                    }
                    rawMatrix.push(rowCells);
                });

                const windowNote = win.truncated ? labels.sheetWindow(win.startRow, win.endRow, win.totalRows) : '';
                const mappedCols = active?.entries?.find((it) => Array.isArray(it.entry?.mappedCols))?.entry?.mappedCols || null;
                const effHidden = resolveEffectiveHidden([], wideColSet, matrixColCount(rawMatrix), mappedCols);
                return {
                    html: wrapPreviewIframeDocument({
                        bodyHtml: renderSheetGridTable(rawMatrix, {
                            rowNumbers,
                            wideCols: wideColSet,
                            protectedCols: wideColSet,
                            hiddenCols: effHidden,
                            windowNote,
                            allowHide: true,
                            hideColLabel: labels.hideCol,
                            showAllColsLabel: labels.showAllCols
                        }),
                        lang,
                        dir,
                        paperSurface: true,
                        theme
                    }),
                    sections,
                    activeSectionId,
                    paperSurface: true,
                    sectionForBlock,
                    seededHiddenCols: Array.from(effHidden)
                };
            }
        }

        const fallbackMatrix = (active?.entries || []).map(({ entry, idx }) => [
            { html: escapeHtml(extractBareCellRef(entry.sourceRef || entry.sourceCellRef || entry.cellRef || '', entry.sheetName)) },
            { html: renderEntrySpans(entry, idx, mode, 'ods') }
        ]);
        const valueHeader = mode === 'source' ? labels.source : labels.target;
        return {
            html: wrapPreviewIframeDocument({
                bodyHtml: renderSheetGridTable(fallbackMatrix, { headers: [labels.cell, valueHeader], showRowNumbers: false }),
                lang,
                dir,
                paperSurface: true,
                theme
            }),
            sections,
            activeSectionId,
            paperSurface: true,
            sectionForBlock
        };
    }

    // Legacy XLSX with ZIP worksheets
    if (fileType === 'xlsx' && binaryZip) {
        const sheetPaths = [];
        binaryZip.forEach((path, entry) => {
            if (!entry.dir && /^xl\/worksheets\/sheet\d+\.xml$/.test(path)) {
                sheetPaths.push(path);
            }
        });
        sheetPaths.sort();
        if (sheetPaths.length) {
            const sections = sheetPaths.map((_, i) => ({ id: sheetPaths[i], label: labels.sheet(i + 1) }));
            const activeSectionId = sections.some((s) => s.id === sectionId) ? sectionId : sections[0].id;
            const ssEntries = [];
            const inlineBySheet = new Map();
            documentBlocks.forEach((entry, idx) => {
                if (entry?.isHeader) return;
                if (entry.source === 'inline' && entry.cellRef) {
                    inlineBySheet.set(entry.cellRef, idx);
                } else {
                    ssEntries.push(idx);
                }
            });

            // Read worksheet XML to display cells in true row/col order
            const parser = new DOMParser();
            const sheetXml = await binaryZip.file(activeSectionId).async('string');
            const sheetDoc = parser.parseFromString(sheetXml, 'application/xml');
            const rowNodes = Array.from(sheetDoc.getElementsByTagNameNS(SS_NS, 'row'));
            let sharedStrings = [];
            if (state.xlsxOriginalXml) {
                const ssDoc = parser.parseFromString(state.xlsxOriginalXml, 'application/xml');
                const siNodes = Array.from(ssDoc.getElementsByTagNameNS(SS_NS, 'si'));
                let ssCursor = 0;
                sharedStrings = siNodes.map((si) => {
                    const txt = (si.textContent || '').trim();
                    if (!txt) return null;
                    return ssEntries[ssCursor++] ?? null;
                });
            }

            const win = computeSheetRowWindow(rowNodes.length, -1, { maxRows: PREVIEW_MAX_SHEET_ROWS, pinnedHeader: false });
            const rowNumbers = win.indices.map((nodeIdx) => Number(rowNodes[nodeIdx].getAttribute('r')) || (nodeIdx + 1));
            const matrix = win.indices.map((nodeIdx) => {
                const rowEl = rowNodes[nodeIdx];
                const cells = Array.from(rowEl.getElementsByTagNameNS(SS_NS, 'c'));
                const rowCells = [];
                for (const c of cells) {
                    const ref = c.getAttribute('r') || '';
                    const m = ref.match(/^([A-Z]+)\d+$/i);
                    let colIdx = rowCells.length;
                    if (m) {
                        colIdx = 0;
                        for (const ch of m[1].toUpperCase()) colIdx = colIdx * 26 + (ch.charCodeAt(0) - 64);
                        colIdx -= 1;
                    }
                    const type = c.getAttribute('t') || '';
                    let cellHtml = '';
                    if (type === 's') {
                        const sIdx = Number(c.getElementsByTagNameNS(SS_NS, 'v')[0]?.textContent || -1);
                        const blockIdx = sharedStrings[sIdx];
                        if (blockIdx != null && documentBlocks[blockIdx]) {
                            cellHtml = renderEntrySpans(documentBlocks[blockIdx], blockIdx, mode, 'xlsx');
                            sectionForBlock.set(blockIdx, activeSectionId);
                        }
                    } else if (type === 'inlineStr' && inlineBySheet.has(ref)) {
                        const blockIdx = inlineBySheet.get(ref);
                        cellHtml = renderEntrySpans(documentBlocks[blockIdx], blockIdx, mode, 'xlsx');
                        sectionForBlock.set(blockIdx, activeSectionId);
                    } else {
                        const v = c.getElementsByTagNameNS(SS_NS, 'v')[0]?.textContent || '';
                        cellHtml = escapeHtml(v);
                    }
                    rowCells[colIdx] = { html: cellHtml };
                }
                return rowCells;
            });
            const windowNote = win.truncated ? labels.sheetWindow(win.startRow, win.endRow, win.totalRows) : '';

            return {
                html: wrapPreviewIframeDocument({ bodyHtml: renderSheetGridTable(matrix, { rowNumbers, windowNote }), lang, dir, paperSurface: true, theme }),
                sections,
                activeSectionId,
                paperSurface: true,
                sectionForBlock
            };
        }
    }

    // Legacy ODS grouped by sheetN
    if (fileType === 'ods') {
        const sheetMap = new Map();
        const order = [];
        documentBlocks.forEach((entry, idx) => {
            if (entry?.isHeader) return;
            const sId = entry.source || 'sheet1';
            if (!sheetMap.has(sId)) {
                sheetMap.set(sId, []);
                order.push(sId);
            }
            sheetMap.get(sId).push({ entry, idx });
            sectionForBlock.set(idx, sId);
        });
        const sections = order.map((id, i) => ({ id, label: labels.sheet(i + 1) }));
        const activeSectionId = sections.some((s) => s.id === sectionId) ? sectionId : (sections[0]?.id || '');
        const rows = (sheetMap.get(activeSectionId) || []).map(({ entry, idx }) => [
            { html: escapeHtml(entry.cellRef || '') },
            { html: renderEntrySpans(entry, idx, mode, 'ods') }
        ]);
        return {
            html: wrapPreviewIframeDocument({ bodyHtml: renderSheetGridTable(rows), lang, dir, paperSurface: true, theme }),
            sections,
            activeSectionId,
            paperSurface: true,
            sectionForBlock
        };
    }

    // Fallback flat table
    const matrix = [];
    documentBlocks.forEach((entry, idx) => {
        if (entry?.isHeader) return;
        matrix.push([
            { html: escapeHtml(entry.cellRef || String(idx + 1)) },
            { html: renderEntrySpans(entry, idx, mode, fileType) }
        ]);
    });
    return {
        html: wrapPreviewIframeDocument({ bodyHtml: renderSheetGridTable(matrix), lang, dir, paperSurface: true, theme }),
        sections: [],
        activeSectionId: '',
        paperSurface: true,
        sectionForBlock
    };
}

/**
 * Renders inline Markdown syntax while preserving `\uE000AL_B_i\uE001` placeholder tokens.
 * @param {string} line
 * @param {string} missingImageLabel
 * @returns {string}
 */
function renderMdInline(line, missingImageLabel) {
    let html = escapeHtml(line);
    // Inline code
    html = html.replace(/`([^`]+)`/g, (_m, code) => `<code>${code}</code>`);
    // Images -> calm alt placeholder
    html = html.replace(/!\[([^\]]*)\]\([^)]*\)/g, (_m, alt) =>
        `<span class="al-img-placeholder"><span class="al-img-alt">${alt || escapeHtml(missingImageLabel)}</span></span>`
    );
    // Links -> inert styled anchor
    html = html.replace(/\[([^\]]+)\]\([^)]*\)/g, (_m, label) => `<a class="al-inline-link">${label}</a>`);
    // Bold, italic, strike
    html = html.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    html = html.replace(/__([^_]+)__/g, '<strong>$1</strong>');
    html = html.replace(/~~([^~]+)~~/g, '<del>$1</del>');
    html = html.replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em>$2</em>');
    return html;
}

/**
 * Builds GFM Markdown preview preserving original structure via byte offsets.
 */
function buildMarkdownPreview({ documentBlocks, state, mode, theme, lang, dir, missingImageLabel }) {
    const raw = state.mdOriginalContent || '';
    const tokenMap = new Map();

    if (!raw) {
        const parts = documentBlocks.map((entry, idx) => {
            if (entry?.isHeader) return '';
            const spans = renderEntrySpans(entry, idx, mode, 'md');
            if (entry.structureKind === 'heading') {
                const lvl = Math.max(1, Math.min(6, entry.structureLevel || 2));
                return `<h${lvl}>${spans}</h${lvl}>`;
            }
            return `<p>${spans}</p>`;
        });
        return {
            html: wrapPreviewIframeDocument({ bodyHtml: `<div class="al-md-wrap">${parts.join('\n')}</div>`, lang, dir, paperSurface: false, theme }),
            sections: [],
            activeSectionId: '',
            paperSurface: false,
            sectionForBlock: new Map()
        };
    }

    // Substitute entries into raw MD with safe private-use tokens (descending offset).
    const sorted = documentBlocks
        .map((entry, idx) => ({ entry, idx }))
        .filter(({ entry }) => !entry?.isHeader && typeof entry._mdStart === 'number' && typeof entry._mdEnd === 'number')
        .sort((a, b) => b.entry._mdStart - a.entry._mdStart);

    let substituted = raw;
    for (const { entry, idx } of sorted) {
        const token = `\uE000AL_MD_${idx}\uE001`;
        tokenMap.set(token, renderEntrySpans(entry, idx, mode, 'md'));
        substituted = substituted.substring(0, entry._mdStart) + token + substituted.substring(entry._mdEnd);
    }

    const rawLines = raw.split('\n');
    const lines = substituted.split('\n');
    const out = [];
    let inFence = false;
    let fenceBuf = [];
    let inList = null;

    const closeList = () => {
        if (inList) {
            out.push(`</${inList}>`);
            inList = null;
        }
    };

    const isGfmSeparator = (rawLine) =>
        typeof rawLine === 'string' &&
        /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)+\|?\s*$/.test(rawLine);

    const renderTableRow = (substitutedLine, rawLine, tag) => {
        const splitCols = (str) => str.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim());
        const rawCols = splitCols(rawLine);
        const tokenMatch = substitutedLine.match(/\uE000AL_MD_(\d+)\uE001/);
        if (tokenMatch && splitCols(substitutedLine).length < rawCols.length) {
            // Entry spanned multiple pipe-separated cells; split its display text cleanly per cell.
            const entryIdx = Number(tokenMatch[1]);
            const entry = documentBlocks[entryIdx];
            if (entry) {
                const full = getEntryPlainText(entry, mode);
                const untranslated = mode === 'target' && !entry.sentenceSegments?.some((s) => String(s.translation || '').trim());
                const cls = untranslated ? 'al-seg is-untranslated' : 'al-seg';
                const cols = splitCols(full);
                return '<tr>' + cols.map((c) => `<${tag}><span class="${cls}" data-al-block="${entryIdx}" data-al-seg="0">${escapeHtml(c)}</span></${tag}>`).join('') + '</tr>';
            }
        }
        const cols = splitCols(substitutedLine);
        return '<tr>' + cols.map((c) => `<${tag}>${renderMdInline(c, missingImageLabel)}</${tag}>`).join('') + '</tr>';
    };

    for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        const rawLine = rawLines[i] || '';
        if (/^\s*(```+|~~~+)/.test(line)) {
            if (!inFence) {
                closeList();
                inFence = true;
                fenceBuf = [];
            } else {
                out.push(`<pre><code>${escapeHtml(fenceBuf.join('\n'))}</code></pre>`);
                inFence = false;
                fenceBuf = [];
            }
            continue;
        }
        if (inFence) {
            fenceBuf.push(line);
            continue;
        }
        if (!line.trim()) {
            closeList();
            continue;
        }
        const hMatch = line.match(/^\s{0,3}(#{1,6})\s+(.*)$/);
        if (hMatch) {
            closeList();
            const lvl = hMatch[1].length;
            out.push(`<h${lvl}>${renderMdInline(hMatch[2], missingImageLabel)}</h${lvl}>`);
            continue;
        }
        if (/^\s{0,3}(?:---+|===+|\*\*\*+)\s*$/.test(line)) {
            closeList();
            out.push('<hr>');
            continue;
        }
        const bqMatch = line.match(/^\s{0,3}>\s?(.*)$/);
        if (bqMatch) {
            closeList();
            out.push(`<blockquote>${renderMdInline(bqMatch[1], missingImageLabel)}</blockquote>`);
            continue;
        }
        // GFM pipe table detection against the unsubstituted raw separator line
        if (rawLine.includes('|') && i + 1 < rawLines.length && isGfmSeparator(rawLines[i + 1])) {
            closeList();
            out.push('<table><thead>' + renderTableRow(line, rawLine, 'th') + '</thead><tbody>');
            i += 2;
            while (i < lines.length && rawLines[i]?.includes('|') && rawLines[i].trim()) {
                out.push(renderTableRow(lines[i], rawLines[i], 'td'));
                i += 1;
            }
            i -= 1;
            out.push('</tbody></table>');
            continue;
        }
        const ulMatch = line.match(/^\s*[-*+]\s+(.*)$/);
        if (ulMatch) {
            if (inList !== 'ul') { closeList(); out.push('<ul>'); inList = 'ul'; }
            out.push(`<li>${renderMdInline(ulMatch[1], missingImageLabel)}</li>`);
            continue;
        }
        const olMatch = line.match(/^\s*\d+\.\s+(.*)$/);
        if (olMatch) {
            if (inList !== 'ol') { closeList(); out.push('<ol>'); inList = 'ol'; }
            out.push(`<li>${renderMdInline(olMatch[1], missingImageLabel)}</li>`);
            continue;
        }
        closeList();
        out.push(`<p>${renderMdInline(line, missingImageLabel)}</p>`);
    }
    if (inFence) out.push(`<pre><code>${escapeHtml(fenceBuf.join('\n'))}</code></pre>`);
    closeList();

    let bodyHtml = `<div class="al-md-wrap">${out.join('\n')}</div>`;
    for (const [token, spanHtml] of tokenMap.entries()) {
        bodyHtml = bodyHtml.split(token).join(spanHtml);
    }

    return {
        html: wrapPreviewIframeDocument({ bodyHtml, lang, dir, paperSurface: false, theme }),
        sections: [],
        activeSectionId: '',
        paperSurface: false,
        sectionForBlock: new Map()
    };
}

/**
 * Builds structured topic preview for DITA / DITAMAP.
 */
function buildDitaPreview({ documentBlocks, mode, theme, lang, dir }) {
    const parts = [];
    documentBlocks.forEach((entry, idx) => {
        if (entry?.isHeader) return;
        const name = (entry._ditaLocalName || 'p').toLowerCase();
        const spans = renderEntrySpans(entry, idx, mode, 'dita');
        if (entry._ditaKind === 'attribute' && entry._ditaAttr === 'alt') {
            parts.push(`<div class="al-img-placeholder" data-al-alt-block="${idx}" data-al-block="${idx}" data-al-seg="0"><span class="al-img-alt">${escapeHtml(getEntryPlainText(entry, mode))}</span></div>`);
        } else if (name === 'title') {
            parts.push(`<h1>${spans}</h1>`);
        } else if (name === 'sectiontitle') {
            parts.push(`<h2>${spans}</h2>`);
        } else if (name === 'note') {
            parts.push(`<div class="al-dita-note">${spans}</div>`);
        } else if (name === 'pre') {
            parts.push(`<pre>${spans}</pre>`);
        } else if (name === 'li' || name === 'cmd' || name === 'step') {
            parts.push(`<p class="al-list-indent-0">• ${spans}</p>`);
        } else {
            parts.push(`<p>${spans}</p>`);
        }
    });
    return {
        html: wrapPreviewIframeDocument({ bodyHtml: `<div class="al-dita-wrap">${parts.join('\n')}</div>`, lang, dir, paperSurface: false, theme }),
        sections: [],
        activeSectionId: '',
        paperSurface: false,
        sectionForBlock: new Map()
    };
}

/**
 * Builds layout-preserving plain text preview.
 */
function buildTxtPreview({ documentBlocks, state, mode, theme, lang, dir }) {
    const parts = [];
    const rawLines = state.txtOriginalContent ? state.txtOriginalContent.split('\n') : null;
    if (rawLines) {
        const entryByLine = new Map();
        documentBlocks.forEach((entry, idx) => {
            if (entry?.isHeader) return;
            const lineIdx = entry._lineIndex !== undefined ? entry._lineIndex : idx;
            entryByLine.set(lineIdx, idx);
        });
        rawLines.forEach((line, i) => {
            if (entryByLine.has(i)) {
                const idx = entryByLine.get(i);
                parts.push(`<p class="al-txt-line">${renderEntrySpans(documentBlocks[idx], idx, mode, 'txt')}</p>`);
            } else if (!line.trim()) {
                parts.push('<div class="al-txt-blank"></div>');
            } else {
                parts.push(`<p class="al-txt-line">${escapeHtml(line)}</p>`);
            }
        });
    } else {
        documentBlocks.forEach((entry, idx) => {
            if (entry?.isHeader) return;
            parts.push(`<p class="al-txt-line">${renderEntrySpans(entry, idx, mode, 'txt')}</p>`);
        });
    }
    return {
        html: wrapPreviewIframeDocument({ bodyHtml: `<div class="al-txt-wrap">${parts.join('\n')}</div>`, lang, dir, paperSurface: false, theme }),
        sections: [],
        activeSectionId: '',
        paperSurface: false,
        sectionForBlock: new Map()
    };
}

/**
 * Calm distraction-free Reading Pass for software and bilingual CAT formats
 * (PO, MO, JSON, ARB, PROPERTIES, RESX, WXL, TS, XLIFF family, IDML).
 */
function buildReadingPassPreview({ documentBlocks, fileType, mode, theme, lang, dir, headerLabel = '' }) {
    const parts = [];
    if (headerLabel) {
        parts.push(`<div class="al-reading-header">${escapeHtml(headerLabel)}</div>`);
    }
    let lastGroup = '';
    documentBlocks.forEach((entry, idx) => {
        if (entry?.isHeader) return;
        const group = entry.xliffFile || entry._idmlStoryId || entry.sourceRef || entry.context || '';
        if (group && group !== lastGroup) {
            parts.push(`<div class="al-reading-group">${escapeHtml(group)}</div>`);
            lastGroup = group;
        }
        parts.push(`<div class="al-reading-line">${renderEntrySpans(entry, idx, mode, fileType)}</div>`);
    });
    return {
        html: wrapPreviewIframeDocument({ bodyHtml: `<div class="al-reading-wrap">${parts.join('\n')}</div>`, lang, dir, paperSurface: false, theme }),
        sections: [],
        activeSectionId: '',
        paperSurface: false,
        sectionForBlock: new Map()
    };
}

/**
 * Main entry point: builds a self-contained, sandbox-ready preview document
 * for the currently loaded file without mutating export DOM trees.
 *
 * @param {{
 *   fileType: string,
 *   documentBlocks: Array<object>,
 *   state: object,
 *   binaryZip?: any,
 *   mode: 'target' | 'source',
 *   sectionId?: string,
 *   theme?: 'light' | 'dark',
 *   sourceLang?: string,
 *   targetLang?: string,
 *   onObjectUrl?: (url: string) => void,
 *   labels?: {
 *     readingPass?: string,
 *     slide?: (index: number) => string,
 *     notes?: string,
 *     chapter?: (index: number) => string,
 *     sheet?: (index: number) => string,
 *     missingImage?: string
 *   }
 * }} params
 * @returns {Promise<{
 *   html: string,
 *   sections: Array<{ id: string, label: string }>,
 *   activeSectionId: string,
 *   paperSurface: boolean,
 *   sectionForBlock: Map<number, string>
 * }>}
 */
export async function buildPreviewDocument(params) {
    const {
        fileType = '',
        documentBlocks = [],
        state = {},
        binaryZip = null,
        mode = 'target',
        sectionId = '',
        theme = 'light',
        sourceLang = '',
        targetLang = '',
        onObjectUrl,
        labels = {},
        activeBlockIndex = -1,
        hiddenCols = null,
        hiddenColsTouched = false
    } = params;

    const lang = mode === 'source' ? sourceLang : (targetLang || sourceLang);
    const dir = isRtlLanguage(lang) ? 'rtl' : 'ltr';
    const resolvedLabels = {
        readingPass: labels.readingPass || 'Reading pass',
        slide: labels.slide || ((i) => `Slide ${i}`),
        notes: labels.notes || 'Speaker notes',
        chapter: labels.chapter || ((i) => `Chapter ${i}`),
        sheet: labels.sheet || ((i) => `Sheet ${i}`),
        sheetWindow: labels.sheetWindow || ((start, end, total) => `Showing rows ${start}–${end} of ${total}`),
        hideCol: labels.hideCol || ((col) => `Hide column ${col}`),
        showAllCols: labels.showAllCols || 'Show all columns',
        hiddenSheet: labels.hiddenSheet || 'hidden',
        cell: labels.cell || 'Cell',
        source: labels.source || 'Source',
        target: labels.target || 'Target',
        missingImage: labels.missingImage || 'Image unavailable offline'
    };

    if (fileType === 'html') {
        const rawHtml = state.currentRawHtml || serializeHtmlFallback(state.htmlDoc);
        const html = buildHtmlPreviewFromRaw({
            rawHtml,
            entries: documentBlocks,
            globalIndices: null,
            mode,
            fileType: 'html',
            theme,
            lang,
            dir,
            missingImageLabel: resolvedLabels.missingImage
        });
        return { html, sections: [], activeSectionId: '', paperSurface: true, sectionForBlock: new Map() };
    }

    if (fileType === 'epub') {
        const files = Array.isArray(state.epubFiles) ? state.epubFiles : [];
        const sectionForBlock = new Map();
        documentBlocks.forEach((entry, idx) => {
            if (!entry?.isHeader && entry._epubFile) {
                sectionForBlock.set(idx, entry._epubFile);
            }
        });
        const sections = files.map((file, i) => ({
            id: file,
            label: `${resolvedLabels.chapter(i + 1)}`
        }));
        const activeSectionId = sections.some((s) => s.id === sectionId)
            ? sectionId
            : (sections[0]?.id || '');

        let rawXhtml = '';
        if (binaryZip && activeSectionId && binaryZip.file(activeSectionId)) {
            rawXhtml = await binaryZip.file(activeSectionId).async('string');
        } else {
            const xhtmlEntry = (state.epubXhtmlMap || []).find((m) => m.file === activeSectionId);
            rawXhtml = serializeHtmlFallback(xhtmlEntry?.doc);
        }

        // Gather CSS files linked by this chapter + resolve relative ZIP images
        let extraCss = '';
        const zipImageMap = new Map();
        if (binaryZip && rawXhtml && activeSectionId) {
            const chapterDoc = new DOMParser().parseFromString(rawXhtml, 'text/html');
            for (const link of Array.from(chapterDoc.querySelectorAll('link[rel*="stylesheet"]'))) {
                const href = link.getAttribute('href') || '';
                if (!href || /^(?:https?:)?\/\//i.test(href)) continue;
                const cssPath = resolveZipPath(activeSectionId, href);
                const cssFile = binaryZip.file(cssPath);
                if (cssFile) {
                    extraCss += '\n' + (await cssFile.async('string'));
                }
            }
            const imgCache = new Map();
            for (const img of Array.from(chapterDoc.querySelectorAll('img'))) {
                const src = (img.getAttribute('src') || '').trim();
                if (!src || /^(?:https?:)?\/\//i.test(src) || /^data:/i.test(src)) continue;
                const imgPath = resolveZipPath(activeSectionId, src);
                const url = await extractZipImageUrl(binaryZip, imgPath, onObjectUrl, imgCache);
                if (url) zipImageMap.set(src, url);
            }
        }

        const globalIndices = [];
        documentBlocks.forEach((entry, idx) => {
            if (!entry?.isHeader && entry._epubFile === activeSectionId) {
                globalIndices.push(idx);
            }
        });

        const html = buildHtmlPreviewFromRaw({
            rawHtml: rawXhtml,
            entries: documentBlocks,
            globalIndices,
            mode,
            fileType: 'epub',
            theme,
            lang,
            dir,
            extraCss,
            zipImageMap,
            missingImageLabel: resolvedLabels.missingImage
        });
        return { html, sections, activeSectionId, paperSurface: true, sectionForBlock };
    }

    if (fileType === 'docx') {
        return buildDocxPreview({
            documentBlocks,
            state,
            binaryZip,
            mode,
            theme,
            lang,
            dir,
            onObjectUrl,
            missingImageLabel: resolvedLabels.missingImage
        });
    }

    if (fileType === 'odt') {
        return buildOdtPreview({ documentBlocks, state, binaryZip, mode, theme, lang, dir, onObjectUrl });
    }

    if (fileType === 'pptx') {
        return buildPptxPreview({
            documentBlocks,
            binaryZip,
            mode,
            sectionId,
            theme,
            lang,
            dir,
            onObjectUrl,
            labels: resolvedLabels
        });
    }

    if (fileType === 'odp') {
        return buildOdpPreview({
            documentBlocks,
            state,
            binaryZip,
            mode,
            sectionId,
            theme,
            lang,
            dir,
            labels: resolvedLabels
        });
    }

    if (fileType === 'xlsx' || fileType === 'ods' || fileType === 'csv' || fileType === 'tsv') {
        return buildSpreadsheetPreview({
            fileType,
            documentBlocks,
            state,
            binaryZip,
            mode,
            sectionId,
            theme,
            lang,
            dir,
            labels: resolvedLabels,
            activeBlockIndex,
            hiddenCols,
            hiddenColsTouched
        });
    }

    if (fileType === 'md') {
        return buildMarkdownPreview({
            documentBlocks,
            state,
            mode,
            theme,
            lang,
            dir,
            missingImageLabel: resolvedLabels.missingImage
        });
    }

    if (fileType === 'dita' || fileType === 'ditamap') {
        return buildDitaPreview({ documentBlocks, mode, theme, lang, dir });
    }

    if (fileType === 'txt') {
        return buildTxtPreview({ documentBlocks, state, mode, theme, lang, dir });
    }

    const headerLabel = state.currentFileName
        ? `${resolvedLabels.readingPass} · ${state.currentFileName}`
        : resolvedLabels.readingPass;
    return buildReadingPassPreview({ documentBlocks, fileType, mode, theme, lang, dir, headerLabel });
}
