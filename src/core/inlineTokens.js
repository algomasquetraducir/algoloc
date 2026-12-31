// src/core/inlineTokens.js
// Renders inline tags as protected contenteditable chips or WYSIWYG formatting (profile-driven).
//
// Show spaces (visible whitespace): see docs/SHOW_SPACES.md before changing marker
// rendering, caret placement, repair, or the target input/beforeinput sync path.
// Contract summary: canonical plain text is source of truth; DOM is a full projection;
// space markers are editable caret hosts (· via CSS); never unwrap markers for caret;
// never revive emptied markers; ZWSP sinks are for tag chips only.

import { getState } from './state.js';
import { getShowSpaces } from './tagDisplayPrefs.js';
import {
    DEFAULT_TAG_PROFILE,
    compileTokenPattern,
    getTagProfileForFormat
} from './tags/tagProfiles.js';

export { DEFAULT_TAG_PROFILE, getTagProfileForFormat } from './tags/tagProfiles.js';

/** MIME type for in-app copy/cut/paste with canonical tag strings preserved. */
export const INLINE_CLIPBOARD_MIME = 'application/x-algoloc-inline';

/**
 * Escapes HTML special characters in plain text.
 * @param {string} text
 * @returns {string}
 */
function escapeHtml(text) {
    return String(text)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}

/**
 * Escapes a string for use in an HTML attribute.
 * @param {string} text
 * @returns {string}
 */
function escapeAttr(text) {
    return escapeHtml(text).replace(/'/g, '&#39;');
}

/**
 * @param {import('./tags/tagProfiles.js').TagProfile} profile
 * @returns {import('./tags/tagProfiles.js').TagProfile}
 */
function resolveProfile(profile) {
    return profile ?? DEFAULT_TAG_PROFILE;
}

/**
 * Resolves the tag profile for the currently loaded file format.
 * @returns {import('./tags/tagProfiles.js').TagProfile}
 */
export function getEditorTagProfile() {
    return getTagProfileForFormat(getState('currentFileType'));
}

/**
 * @typedef {{ showSpaces?: boolean, skipFocusGuard?: boolean, caretOffset?: number, chipAriaLabel?: string, buildChipAriaLabel?: (token: string, classified: import('./tags/tagProfiles.js').ClassifiedToken) => string, chipTitle?: string, keepEmptyFormatPairs?: boolean }} RenderInlineOptions
 */

/**
 * @param {string} text
 * @param {import('./tags/tagProfiles.js').TagProfile} [profile]
 * @returns {boolean}
 */
export function containsInlineTokens(text, profile = DEFAULT_TAG_PROFILE) {
    const resolved = resolveProfile(profile);
    return compileTokenPattern(resolved, { global: false }).test(String(text ?? ''));
}

/**
 * Ordered list of inline tag tokens found in text.
 * @param {string} text
 * @param {import('./tags/tagProfiles.js').TagProfile} [profile]
 * @returns {Array<{ token: string, index: number, kind: string, tagClass: string, tagId?: string, tagName?: string }>}
 */
export function extractTags(text, profile = DEFAULT_TAG_PROFILE) {
    const resolved = resolveProfile(profile);
    const pattern = compileTokenPattern(resolved);
    const source = String(text ?? '');
    const tags = [];
    let match;

    while ((match = pattern.exec(source)) !== null) {
        const token = match[0];
        const classified = resolved.classify(token);
        if (!classified) continue;

        tags.push({
            token,
            index: match.index,
            kind: classified.kind,
            tagClass: classified.tagClass,
            tagId: classified.tagId,
            tagName: classified.tagName
        });
    }

    return tags;
}

/**
 * Removes empty formatting tag pairs (ghost tags) from canonical text.
 * @param {string} text
 * @param {import('./tags/tagProfiles.js').TagProfile} [profile]
 * @returns {string}
 */
export function sanitizeGhostFormatTags(text, profile = DEFAULT_TAG_PROFILE) {
    let result = String(text ?? '');
    const resolved = resolveProfile(profile);

    for (const tag of resolved.formattingTags || []) {
        result = result.replace(new RegExp(`<${tag}>\\s*</${tag}>`, 'g'), '');
    }

    return result;
}

/**
 * @param {string} token
 * @param {import('./tags/tagProfiles.js').ClassifiedToken} classified
 * @param {string} [chipAriaLabel]
 * @param {string} [chipTitle]
 * @param {(token: string, classified: import('./tags/tagProfiles.js').ClassifiedToken) => string} [buildChipAriaLabel]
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

/**
 * Renders visible whitespace markers without changing canonical storage.
 * @param {string} text — raw text (not HTML-escaped)
 * @param {boolean} showSpaces
 * @param {'vis-space'|'vis-join'} [spaceClass='vis-space'] — vis-join for display-only join rail
 * @returns {string} HTML-safe string
 */
function renderTextWithOptionalSpaces(text, showSpaces, spaceClass = 'vis-space') {
    if (!showSpaces) return escapeHtml(text);

    let html = '';
    for (const char of text) {
        if (char === ' ') {
            // Editable host: caret sits inside the span so the · (::before) stays visible.
            // Do not use contenteditable=false — that forced unwrap/ZWSP and hid markers.
            html += `<span class="${spaceClass}" data-ws="space"> </span>`;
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
 * @param {string} inner
 * @param {import('./tags/tagProfiles.js').TagProfile} profile
 * @returns {boolean}
 */
function innerHasFormatTokens(inner, profile) {
    const pattern = compileTokenPattern(profile);
    pattern.lastIndex = 0;
    return pattern.test(inner);
}

/**
 * Merges consecutive same-format open/close pairs from fragmented Office runs.
 * `<b>a</b><b>b</b>` → `<b>ab</b>`
 * @param {string} text
 * @param {import('./tags/tagProfiles.js').TagProfile} [profile]
 * @returns {string}
 */
export function coalesceAdjacentFormatTags(text, profile = DEFAULT_TAG_PROFILE) {
    let result = String(text ?? '');
    const resolved = resolveProfile(profile);
    for (const tag of resolved.formattingTags || []) {
        result = result.replace(new RegExp(`</${tag}><${tag}>`, 'g'), '');
    }
    return result;
}

/**
 * When the entire source string is wrapped in one format tag pair, returns that tag name.
 * Also matches label-only chunks: `<b>Label:</b> ` (format + trailing whitespace only).
 * @param {string} text
 * @param {import('./tags/tagProfiles.js').TagProfile} [profile]
 * @returns {string|null}
 */
export function getUniformOuterFormat(text, profile = DEFAULT_TAG_PROFILE) {
    const input = coalesceAdjacentFormatTags(text, profile);
    const resolved = resolveProfile(profile);
    if (!resolved.supportsFormatting) return null;

    for (const tag of resolved.formattingTags || []) {
        const open = `<${tag}>`;
        const close = `</${tag}>`;
        if (!input.startsWith(open)) continue;

        if (input.endsWith(close)) {
            const inner = input.slice(open.length, -close.length);
            if (!innerHasFormatTokens(inner, resolved)) return tag;
            continue;
        }

        const labelOnly = input.match(new RegExp(`^<${tag}>([\\s\\S]*?)<\\/${tag}>\\s*$`));
        if (labelOnly && !innerHasFormatTokens(labelOnly[1], resolved)) {
            return tag;
        }
    }

    return null;
}

/**
 * @param {string} source
 * @param {string} [joinSuffix='']
 * @returns {'inside'|'outside'|null}
 */
function getLabelColonSpacingKind(source, joinSuffix = '') {
    const combined = String(source ?? '') + String(joinSuffix ?? '');
    if (/<(b|i|u|sup)>[\s\S]*?:\s+<\/\1>\s*$/.test(combined)) return 'inside';
    if (/<(b|i|u|sup)>[\s\S]*?:<\/\1>\s+$/.test(combined)) return 'outside';
    if (/^[^<>\n]+:\s*$/.test(combined)) return 'outside';
    return null;
}

/**
 * True when source is a colon-split label segment (format tag + colon separator).
 * @param {string} source
 * @param {string} [joinSuffix='']
 * @returns {boolean}
 */
export function isColonLabelSegment(source, joinSuffix = '') {
    return getLabelColonSpacingKind(source, joinSuffix) !== null;
}

/**
 * Ensures label segments keep the colon + trailing space when the source had one.
 * Prevents "Duration of the talk:35 minutes" when joining colon-split segments.
 * Never copies joinSuffix into the editable target — that space lives in the join rail
 * and is re-appended on export via joinSegmentTranslations.
 * @param {string} sourcePlain
 * @param {string} canonical
 * @param {import('./tags/tagProfiles.js').TagProfile} [profile]
 * @param {string} [joinSuffix='']
 * @returns {string}
 */
export function ensureLabelColonSpacing(sourcePlain, canonical, profile = DEFAULT_TAG_PROFILE, joinSuffix = '') {
    const source = String(sourcePlain ?? '');
    let target = String(canonical ?? '');
    if (!source || !target) return target;

    const spacingKind = getLabelColonSpacingKind(source, joinSuffix);
    if (!spacingKind) return target;

    const resolved = resolveProfile(profile);
    const fmt = getUniformOuterFormat(source, resolved);
    if (!fmt) return target;

    const open = `<${fmt}>`;
    const close = `</${fmt}>`;

    if (spacingKind === 'inside') {
        // Only repair when the space lives inside sourcePlain, not only via joinSuffix.
        if (!/<(b|i|u|sup)>[\s\S]*?:\s+<\/\1>\s*$/.test(source)) return target;
        if (!target.startsWith(open) || !target.endsWith(close)) return target;
        let inner = target.slice(open.length, -close.length);
        if (inner.endsWith(':')) inner += ' ';
        return `${open}${inner}${close}`;
    }

    // 'outside': only mirror a space that already lives in sourcePlain after the close tag.
    // When the separator is only in joinSuffix, leave the target alone.
    if (!new RegExp(`${close}\\s+$`).test(source)) return target;

    const match = target.match(new RegExp(`^(${open})([\\s\\S]*?)(${close})(\\s*)$`));
    if (!match) return target;
    const [, openTag, inner, closeTag, trailing] = match;
    if (!trailing) {
        return `${openTag}${inner}${closeTag} `;
    }
    return target;
}

/**
 * Renders visible join-suffix markers (display-only, outside the editable target).
 * @param {string} suffix
 * @param {boolean} [showSpaces]
 * @returns {string}
 */
export function renderJoinSuffixRail(suffix, showSpaces = getShowSpaces()) {
    if (!suffix) return '';
    const inner = showSpaces
        ? renderTextWithOptionalSpaces(suffix, true, 'vis-join')
        : escapeHtml(suffix);
    return `<span class="join-space-rail" contenteditable="false" aria-hidden="true">${inner}</span>`;
}

/**
 * Chip-only rendering (all tokens as protected spans).
 * @param {string} text
 * @param {import('./tags/tagProfiles.js').TagProfile} profile
 * @param {boolean} [showSpaces=false]
 * @returns {string}
 */
function renderChipMode(text, profile, showSpaces = false, chipAriaLabel, chipTitle, buildChipAriaLabel) {
    const parts = String(text).split(compileTokenPattern(profile));

    return parts.map((part) => {
        const classified = profile.classify(part);
        if (!classified) return renderTextWithOptionalSpaces(part, showSpaces);
        return renderChipHtml(part, classified, chipAriaLabel, chipTitle, buildChipAriaLabel);
    }).join('');
}

/**
 * Removes accidental regular spaces touching tab characters (paste/contenteditable artifact).
 * Visual tab padding comes from CSS on `.vis-tab`, not from extra space characters.
 * @param {string} text
 * @returns {string}
 */
export function collapseSpacesAroundTabs(text) {
    if (!text || !text.includes('\t')) return text;
    return text.replace(/ +\t/g, '\t').replace(/\t +/g, '\t');
}

/**
 * Converts plain text with inline markers into editor HTML (always chip mode).
 * @param {string} text
 * @param {import('./tags/tagProfiles.js').TagProfile} [profile]
 * @param {RenderInlineOptions} [options]
 * @returns {string}
 */
export function renderInlineTokens(text, profile = DEFAULT_TAG_PROFILE, options = {}) {
    if (!text) return '';

    const resolved = resolveProfile(profile);
    const showSpaces = options.showSpaces ?? getShowSpaces();
    const plain = collapseSpacesAroundTabs(text);
    const html = renderChipMode(
        plain,
        resolved,
        showSpaces,
        options.chipAriaLabel,
        options.chipTitle,
        options.buildChipAriaLabel
    );
    return plain.endsWith('\n') ? `${html}<br data-caret-tail="1">` : html;
}

/**
 * Strips chip markup back to plain text (for search/filter data attributes).
 * @param {string} text
 * @param {import('./tags/tagProfiles.js').TagProfile} [profile]
 * @returns {string}
 */
export function stripInlineMarkup(text, profile = DEFAULT_TAG_PROFILE) {
    if (!text) return '';

    const resolved = resolveProfile(profile);
    const pattern = compileTokenPattern(resolved);
    return String(text).replace(pattern, (match) => match);
}

/**
 * @param {Node} node
 * @returns {boolean}
 */
function isInlineChipNode(node) {
    return Boolean(
        node
        && node.nodeType === Node.ELEMENT_NODE
        && (node.classList?.contains('inline-var') || node.classList?.contains('inline-tag'))
    );
}

/** Zero-width caret sink so Chrome can type after contenteditable=false markers. */
const CARET_SINK_CHAR = '\u200B';

/**
 * @param {string} text
 * @returns {string}
 */
function stripCaretSinkChars(text) {
    return String(text ?? '').split(CARET_SINK_CHAR).join('');
}

/**
 * @param {Node|null|undefined} node
 * @returns {boolean}
 */
function isCaretSinkTextNode(node) {
    if (!node || node.nodeType !== Node.TEXT_NODE) return false;
    const text = node.textContent ?? '';
    return text === '' || text === CARET_SINK_CHAR;
}

/**
 * Ensures a whitespace marker has a single text-node host for the caret.
 * Markers stay in the DOM (· via CSS) — we never unwrap them for caret placement.
 * Must NOT clobber leaked typed characters; {@link repairLeakedTextInVisWhitespace}
 * and {@link extractPlainTextFromElement} own that content until the next projection.
 * @param {Element} span
 * @returns {Text}
 */
function whitespaceMarkerCaretHost(span) {
    const expected = visibleWhitespaceChar(span);
    let text = span.firstChild;
    if (!text || text.nodeType !== Node.TEXT_NODE) {
        span.textContent = expected;
        text = /** @type {Text} */ (span.firstChild);
    }
    return /** @type {Text} */ (text);
}

/**
 * Removes caret-sink text nodes under a parent except an optional keep node.
 * @param {Node} parent
 * @param {Node|null} [keep]
 */
function pruneCaretSinkNodes(parent, keep = null) {
    const nodes = [...parent.childNodes];
    for (const child of nodes) {
        if (child !== keep && isCaretSinkTextNode(child)) {
            child.parentNode?.removeChild(child);
        }
    }
}

/**
 * Prefer a visible adjacent text node beside a whitespace marker.
 * Sitting inside a transparent · host hides the caret and makes the next typed
 * character appear to land on the following word after repair/sync.
 * @param {Element} span
 * @param {'before'|'after'} side
 * @returns {{ node: Node, offset: number }}
 */
function placeCaretBesideWhitespaceMarker(span, side) {
    if (side === 'before') {
        const prev = span.previousSibling;
        if (prev?.nodeType === Node.TEXT_NODE && !isCaretSinkTextNode(prev)) {
            return { node: prev, offset: (prev.textContent ?? '').length };
        }
        if (prev && isVisibleWhitespaceNode(prev)) {
            const prevHost = whitespaceMarkerCaretHost(prev);
            return { node: prevHost, offset: (prevHost.textContent ?? '').length };
        }
        const host = whitespaceMarkerCaretHost(span);
        return { node: host, offset: 0 };
    }

    const next = span.nextSibling;
    if (next?.nodeType === Node.TEXT_NODE && !isCaretSinkTextNode(next)) {
        return { node: next, offset: 0 };
    }
    if (next && isVisibleWhitespaceNode(next)) {
        const nextHost = whitespaceMarkerCaretHost(next);
        return { node: nextHost, offset: 0 };
    }
    const host = whitespaceMarkerCaretHost(span);
    return { node: host, offset: (host.textContent ?? '').length };
}

/**
 * Collapsed caret as (element, childIndex) after contenteditable=false chips is unstable.
 * Prefer letter text beside whitespace markers; chips still need a ZWSP sink.
 * @param {Node} node
 * @param {number} offset
 * @returns {{ node: Node, offset: number }}
 */
function normalizeCollapsedCaretBoundary(node, offset) {
    if (!node || node.nodeType !== Node.ELEMENT_NODE) {
        return { node, offset };
    }

    const parent = node;
    const children = parent.childNodes;
    let clamped = Math.max(0, Math.min(offset, children.length));
    while (clamped > 0 && isSentinelBrNode(children[clamped - 1], parent)) {
        clamped -= 1;
    }
    const before = clamped > 0 ? children[clamped - 1] : null;
    const after = clamped < children.length ? children[clamped] : null;

    if (after && isVisibleWhitespaceNode(after)) {
        const placed = placeCaretBesideWhitespaceMarker(after, 'before');
        pruneCaretSinkNodes(parent, placed.node);
        return placed;
    }
    if (before && isVisibleWhitespaceNode(before)) {
        const placed = placeCaretBesideWhitespaceMarker(before, 'after');
        pruneCaretSinkNodes(parent, placed.node);
        return placed;
    }

    if (after && isCaretSinkTextNode(after)) {
        return { node: after, offset: (after.textContent ?? '').length };
    }
    if (after?.nodeType === Node.TEXT_NODE) {
        return { node: after, offset: 0 };
    }
    if (before && isCaretSinkTextNode(before)) {
        return { node: before, offset: (before.textContent ?? '').length };
    }
    if (before?.nodeType === Node.TEXT_NODE) {
        return { node: before, offset: (before.textContent ?? '').length };
    }

    if (children.length === 0) {
        return { node: parent, offset: 0 };
    }

    if (isInlineChipNode(before) || isInlineChipNode(after)) {
        const sink = document.createTextNode(CARET_SINK_CHAR);
        parent.insertBefore(sink, after || null);
        pruneCaretSinkNodes(parent, sink);
        return { node: sink, offset: 1 };
    }

    return { node: parent, offset: clamped };
}

function isVisibleWhitespaceNode(node) {
    return Boolean(
        node
        && node.nodeType === Node.ELEMENT_NODE
        && (node.classList?.contains('vis-space')
            || node.classList?.contains('vis-nbsp')
            || node.classList?.contains('vis-tab')
            || node.classList?.contains('vis-join'))
    );
}

/**
 * True for AlgoLoc's zero-canonical-length trailing-newline sentinel `<br data-caret-tail="1">`.
 * @param {Node|null|undefined} node
 * @returns {boolean}
 */
function isCaretTailBr(node) {
    return Boolean(
        node
        && node.nodeType === Node.ELEMENT_NODE
        && node.tagName === 'BR'
        && node.getAttribute?.('data-caret-tail') === '1'
    );
}

/**
 * True when a `<br>` node is a zero-canonical-length visual sentinel rather than real content:
 * - Any `<br data-caret-tail="1">` anywhere in the editor.
 * - Any browser-injected trailing placeholder `<br>` directly under `root` followed only by
 *   empty/ZWSP text nodes or `<br data-caret-tail="1">`.
 * @param {Node|null|undefined} node
 * @param {Node|null} [root=null]
 * @returns {boolean}
 */
function isSentinelBrNode(node, root = null) {
    if (!node || node.nodeType !== Node.ELEMENT_NODE || node.tagName !== 'BR') {
        return false;
    }
    if (isCaretTailBr(node)) return true;
    if (root && node.parentNode === root) {
        let next = node.nextSibling;
        while (next) {
            if (next.nodeType === Node.TEXT_NODE && stripCaretSinkChars(next.textContent ?? '') === '') {
                next = next.nextSibling;
                continue;
            }
            if (isCaretTailBr(next)) {
                next = next.nextSibling;
                continue;
            }
            return false;
        }
        return true;
    }
    return false;
}

/**
 * Keeps a single `<br data-caret-tail="1">` at the end of `element` iff canonical `plain` ends
 * with `\n`, and removes browser-injected bogus trailing `<br>` placeholders.
 * Safe to call when Show spaces is OFF without rebuilding `innerHTML`.
 * @param {HTMLElement|null|undefined} element
 * @param {string} plain
 */
export function syncCaretTailSentinel(element, plain) {
    if (!element || typeof document === 'undefined') return;

    // Remove bare browser-injected trailing sentinel <br> nodes (never mid-text <br>).
    let cursor = element.lastChild;
    while (cursor) {
        const prev = cursor.previousSibling;
        if (cursor.nodeType === Node.TEXT_NODE && stripCaretSinkChars(cursor.textContent ?? '') === '') {
            cursor = prev;
            continue;
        }
        if (isSentinelBrNode(cursor, element) && !isCaretTailBr(cursor)) {
            cursor.remove();
            cursor = element.lastChild;
            continue;
        }
        break;
    }

    const tails = [...element.querySelectorAll('br[data-caret-tail="1"]')];
    const needsTail = String(plain ?? '').endsWith('\n');

    if (!needsTail) {
        for (const tail of tails) tail.remove();
        return;
    }

    if (tails.length === 1 && element.lastChild === tails[0]) {
        return;
    }

    for (const tail of tails) tail.remove();
    const br = document.createElement('br');
    br.setAttribute('data-caret-tail', '1');
    element.appendChild(br);
}

/**
 * @param {Node} node
 * @returns {boolean}
 */
function isInlineFormatNode(node) {
    return Boolean(
        node
        && node.nodeType === Node.ELEMENT_NODE
        && node.classList?.contains('inline-format')
    );
}

/**
 * @param {Element} node
 * @returns {string}
 */
function visibleWhitespaceChar(node) {
    const kind = node.getAttribute('data-ws');
    if (kind === 'nbsp') return '\u00A0';
    if (kind === 'tab') return '\t';
    return ' ';
}

/**
 * Extracts canonical plain text from a contenteditable element.
 * @param {HTMLElement} element
 * @param {import('./tags/tagProfiles.js').TagProfile} [profile]
 * @returns {string}
 */
export function extractPlainTextFromElement(element, profile = DEFAULT_TAG_PROFILE) {
    if (!element) return '';

    const resolved = resolveProfile(profile);

    function walk(node) {
        let output = '';

        node.childNodes.forEach((child) => {
            if (child.nodeType === Node.TEXT_NODE) {
                output += stripCaretSinkChars(child.textContent ?? '');
            } else if (child.nodeType === Node.ELEMENT_NODE) {
                if (isVisibleWhitespaceNode(child)) {
                    // Markers are editable hosts; typed chars may leak into the span
                    // before repair runs. Include them so projection does not drop input.
                    const expected = visibleWhitespaceChar(child);
                    const text = stripCaretSinkChars(child.textContent ?? '');
                    if (text === expected) {
                        output += expected;
                    } else {
                        const idx = text.indexOf(expected);
                        if (idx >= 0) {
                            output += text.slice(0, idx) + expected + text.slice(idx + expected.length);
                        } else {
                            output += text;
                        }
                    }
                } else if (isInlineChipNode(child)) {
                    output += child.getAttribute('data-token') || child.textContent || '';
                } else if (isInlineFormatNode(child)) {
                    // Legacy wysiwyg wrappers. An empty one is an abandoned format
                    // seed, not a tag the translator placed as a chip.
                    const inner = walk(child);
                    if (inner.trim() || child.querySelector('.inline-tag, .inline-var')) {
                        output += child.getAttribute('data-open-token') || '';
                        output += inner;
                        output += child.getAttribute('data-close-token') || '';
                    }
                } else if (child.tagName === 'BR') {
                    if (!isSentinelBrNode(child, element)) {
                        output += '\n';
                    }
                } else {
                    output += walk(child);
                }
            }
        });

        return output;
    }

    // Empty format pairs stay readable while the translator is inserting tags.
    // Blur and delete still run sanitizeGhostFormatTags to drop abandoned seeds.
    return walk(element);
}

function measureVisibleWhitespaceCanonicalLength(node) {
    const expected = visibleWhitespaceChar(node);
    const text = stripCaretSinkChars(node.textContent ?? '');
    if (text === expected) return 1;
    const idx = text.indexOf(expected);
    if (idx >= 0) return text.length;
    return text.length;
}

/**
 * Canonical plain length of one DOM subtree (full node, not a boundary).
 * @param {Node} node
 * @param {import('./tags/tagProfiles.js').TagProfile} profile
 * @param {Node|null} [root=null]
 * @returns {number}
 */
function measureSubtreeCanonicalLength(node, profile, root = null) {
    if (node.nodeType === Node.TEXT_NODE) {
        return stripCaretSinkChars(node.textContent ?? '').length;
    }

    if (node.nodeType !== Node.ELEMENT_NODE) return 0;

    if (isVisibleWhitespaceNode(node)) {
        return measureVisibleWhitespaceCanonicalLength(node);
    }

    if (isInlineChipNode(node)) {
        return (node.getAttribute('data-token') || node.textContent || '').length;
    }

    if (isInlineFormatNode(node)) {
        let len = (node.getAttribute('data-open-token') || '').length;
        node.childNodes.forEach((child) => {
            len += measureSubtreeCanonicalLength(child, profile, root);
        });
        len += (node.getAttribute('data-close-token') || '').length;
        return len;
    }

    if (node.tagName === 'BR') {
        return isSentinelBrNode(node, root) ? 0 : 1;
    }

    let len = 0;
    node.childNodes.forEach((child) => {
        len += measureSubtreeCanonicalLength(child, profile, root);
    });
    return len;
}

/**
 * Measures canonical text length from the start of `root` to the given boundary.
 * @param {HTMLElement} root
 * @param {Node} boundaryNode
 * @param {number} boundaryOffset
 * @param {import('./tags/tagProfiles.js').TagProfile} profile
 * @returns {number}
 */
export function measureCanonicalOffset(root, boundaryNode, boundaryOffset, profile = DEFAULT_TAG_PROFILE) {
    if (boundaryNode === root && root.nodeType === Node.ELEMENT_NODE) {
        let count = 0;
        const children = root.childNodes;
        const limit = Math.min(boundaryOffset, children.length);
        for (let i = 0; i < limit; i += 1) {
            count += measureSubtreeCanonicalLength(children[i], profile, root);
        }
        return count;
    }

    let count = 0;
    let done = false;

    function walk(node) {
        if (done) return;

        if (node === boundaryNode) {
            if (node.nodeType === Node.TEXT_NODE) {
                const text = node.textContent ?? '';
                let canonical = 0;
                for (let i = 0; i < boundaryOffset && i < text.length; i += 1) {
                    if (text[i] !== CARET_SINK_CHAR) canonical += 1;
                }
                count += canonical;
            } else if (node.nodeType === Node.ELEMENT_NODE) {
                const children = node.childNodes;
                for (let i = 0; i < boundaryOffset && i < children.length; i++) {
                    walk(children[i]);
                }
            }
            done = true;
            return;
        }

        if (node.nodeType === Node.TEXT_NODE) {
            count += stripCaretSinkChars(node.textContent ?? '').length;
        } else if (node.nodeType === Node.ELEMENT_NODE) {
            if (isVisibleWhitespaceNode(node)) {
                if (node.contains(boundaryNode) && boundaryNode !== node) {
                    if (boundaryNode.nodeType === Node.TEXT_NODE) {
                        const text = boundaryNode.textContent ?? '';
                        let canonical = 0;
                        for (let i = 0; i < boundaryOffset && i < text.length; i += 1) {
                            if (text[i] !== CARET_SINK_CHAR) canonical += 1;
                        }
                        count += canonical;
                    } else {
                        count += measureVisibleWhitespaceCanonicalLength(node);
                    }
                    done = true;
                    return;
                }
                count += measureVisibleWhitespaceCanonicalLength(node);
            } else if (isInlineChipNode(node)) {
                const tokenLen = (node.getAttribute('data-token') || node.textContent || '').length;
                if (node.contains(boundaryNode) && boundaryNode !== node) {
                    if (boundaryOffset > 0) count += tokenLen;
                    done = true;
                    return;
                }
                count += tokenLen;
            } else if (isInlineFormatNode(node)) {
                count += (node.getAttribute('data-open-token') || '').length;
                node.childNodes.forEach((child) => walk(child));
                count += (node.getAttribute('data-close-token') || '').length;
            } else if (node.tagName === 'BR') {
                if (!isSentinelBrNode(node, root)) {
                    count += 1;
                }
            } else {
                node.childNodes.forEach((child) => walk(child));
            }
        }
    }

    root.childNodes.forEach((child) => walk(child));
    return count;
}

/**
 * @param {HTMLElement} element
 * @param {import('./tags/tagProfiles.js').TagProfile} [profile]
 * @returns {{ start: number, end: number }}
 */
export function getCanonicalSelectionOffsets(element, profile = DEFAULT_TAG_PROFILE) {
    const selection = window.getSelection();
    if (!selection?.rangeCount || !element.contains(selection.anchorNode)) {
        const len = extractPlainTextFromElement(element, profile).length;
        return { start: len, end: len };
    }

    const range = selection.getRangeAt(0);
    let start = measureCanonicalOffset(element, range.startContainer, range.startOffset, profile);
    let end = measureCanonicalOffset(element, range.endContainer, range.endOffset, profile);

    if (selection.isCollapsed) {
        start = resolveStrandedCaretOffset(element, range.startContainer, range.startOffset, profile, start);
        end = start;
    }

    return start <= end ? { start, end } : { start: end, end: start };
}

/**
 * Corrects caret offsets stranded at the start of a whitespace-only text node after a vis-* marker.
 * Browsers often leave the caret at offset 0 of a newly typed space beside a decorated marker.
 * Must not snap into letter runs (e.g. start of "fin") or typing inserts mid-word.
 * @param {HTMLElement} element
 * @param {Node} boundaryNode
 * @param {number} boundaryOffset
 * @param {import('./tags/tagProfiles.js').TagProfile} profile
 * @param {number} measured
 * @returns {number}
 */
function resolveStrandedCaretOffset(element, boundaryNode, boundaryOffset, profile, measured) {
    if (boundaryNode.nodeType !== Node.TEXT_NODE || boundaryOffset !== 0) {
        return measured;
    }

    const text = boundaryNode.textContent ?? '';
    if (!text) return measured;
    // Only undecorated whitespace runs — never letter/punctuation nodes.
    if (![...text].every((char) => isDecoratableWhitespaceChar(char))) {
        return measured;
    }

    const prev = boundaryNode.previousSibling;
    if (!prev || !isVisibleWhitespaceNode(prev)) return measured;

    return measureCanonicalOffset(element, boundaryNode, text.length, profile);
}

/**
 * Places the caret at a canonical character offset inside an editor element.
 * @param {HTMLElement} element
 * @param {number} offset
 * @param {import('./tags/tagProfiles.js').TagProfile} [profile]
 */
export function setCanonicalCaretOffset(element, offset, profile = DEFAULT_TAG_PROFILE) {
    if (!element || typeof document.createRange !== 'function') return;

    const resolved = resolveProfile(profile);
    let remaining = Math.max(0, offset);
    /** @type {Node|null} */
    let targetNode = null;
    let targetOffset = 0;

    function walk(node) {
        if (targetNode) return;

        if (node.nodeType === Node.TEXT_NODE) {
            const text = node.textContent ?? '';
            const canonicalLen = stripCaretSinkChars(text).length;
            if (canonicalLen === 0) {
                // Pure caret sink: skip while advancing; land here when remaining is 0.
                if (remaining > 0) return;
                targetNode = node;
                targetOffset = text.length;
                return;
            }
            if (remaining <= canonicalLen) {
                let domOffset = 0;
                let seen = 0;
                while (domOffset < text.length && seen < remaining) {
                    if (text[domOffset] !== CARET_SINK_CHAR) seen += 1;
                    domOffset += 1;
                }
                targetNode = node;
                targetOffset = domOffset;
                return;
            }
            remaining -= canonicalLen;
            return;
        }

        if (node.nodeType !== Node.ELEMENT_NODE) return;

        if (isVisibleWhitespaceNode(node)) {
            const markerLen = measureVisibleWhitespaceCanonicalLength(node);
            if (markerLen === 1) {
                if (remaining === 0) {
                    const placed = placeCaretBesideWhitespaceMarker(node, 'before');
                    targetNode = placed.node;
                    targetOffset = placed.offset;
                    return;
                }
                if (remaining === 1) {
                    const placed = placeCaretBesideWhitespaceMarker(node, 'after');
                    targetNode = placed.node;
                    targetOffset = placed.offset;
                    return;
                }
                remaining -= 1;
                return;
            }
            // Leaked text inside marker: treat as a short text run for caret placement.
            const text = node.firstChild && node.firstChild.nodeType === Node.TEXT_NODE
                ? /** @type {Text} */ (node.firstChild)
                : whitespaceMarkerCaretHost(node);
            const canonicalLen = stripCaretSinkChars(text.textContent ?? '').length;
            if (remaining <= canonicalLen) {
                let domOffset = 0;
                let seen = 0;
                const raw = text.textContent ?? '';
                while (domOffset < raw.length && seen < remaining) {
                    if (raw[domOffset] !== CARET_SINK_CHAR) seen += 1;
                    domOffset += 1;
                }
                targetNode = text;
                targetOffset = domOffset;
                return;
            }
            remaining -= canonicalLen;
            return;
        }

        if (isInlineChipNode(node)) {
            const len = (node.getAttribute('data-token') || node.textContent || '').length;
            if (remaining < len) {
                targetNode = node.parentNode;
                targetOffset = targetNode ? Array.prototype.indexOf.call(targetNode.childNodes, node) : 0;
                return;
            }
            if (remaining === len) {
                targetNode = node.parentNode;
                targetOffset = node.parentNode
                    ? Array.prototype.indexOf.call(node.parentNode.childNodes, node) + 1
                    : 0;
                return;
            }
            remaining -= len;
            return;
        }

        if (isInlineFormatNode(node)) {
            const openLen = (node.getAttribute('data-open-token') || '').length;
            if (remaining <= openLen) {
                targetNode = node;
                targetOffset = 0;
                return;
            }
            remaining -= openLen;
            node.childNodes.forEach((child) => walk(child));
            if (targetNode) return;
            const closeLen = (node.getAttribute('data-close-token') || '').length;
            if (remaining <= closeLen) {
                targetNode = node.parentNode;
                targetOffset = node.parentNode
                    ? Array.prototype.indexOf.call(node.parentNode.childNodes, node) + 1
                    : 0;
                return;
            }
            remaining -= closeLen;
            return;
        }

        if (node.tagName === 'BR') {
            if (isSentinelBrNode(node, element)) return;
            if (remaining <= 0) {
                targetNode = node.parentNode;
                targetOffset = node.parentNode ? Array.prototype.indexOf.call(node.parentNode.childNodes, node) : 0;
                return;
            }
            remaining -= 1;
            return;
        }

        node.childNodes.forEach((child) => walk(child));
    }

    element.childNodes.forEach((child) => walk(child));

    let boundaryNode = targetNode;
    let boundaryOffset = targetOffset;
    if (!boundaryNode && isSentinelBrNode(element.lastChild, element)) {
        boundaryNode = element;
        boundaryOffset = Math.max(0, element.childNodes.length - 1);
    }
    if (boundaryNode) {
        const normalized = normalizeCollapsedCaretBoundary(boundaryNode, boundaryOffset);
        boundaryNode = normalized.node;
        boundaryOffset = normalized.offset;
    }

    const range = document.createRange();
    if (boundaryNode) {
        range.setStart(boundaryNode, boundaryOffset);
    } else {
        range.selectNodeContents(element);
        range.collapse(false);
    }
    range.collapse(true);

    const selection = window.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);

    if (
        element.focus
        && (document.activeElement === element || element.contains(document.activeElement))
    ) {
        try {
            element.focus({ preventScroll: true });
        } catch {
            element.focus();
        }
    }
}

/**
 * @param {HTMLElement} root
 * @param {number} targetOffset
 * @param {import('./tags/tagProfiles.js').TagProfile} profile
 * @returns {{ chip: HTMLElement, start: number, end: number }|null}
 */
function findChipInteriorAtOffset(root, targetOffset, profile) {
    let pos = 0;
    /** @type {{ chip: HTMLElement, start: number, end: number }|null} */
    let found = null;

    function walk(node) {
        if (found) return;

        if (node.nodeType === Node.TEXT_NODE) {
            pos += stripCaretSinkChars(node.textContent ?? '').length;
            return;
        }

        if (node.nodeType !== Node.ELEMENT_NODE) return;

        if (isVisibleWhitespaceNode(node)) {
            pos += 1;
            return;
        }

        if (isInlineChipNode(node)) {
            const len = (node.getAttribute('data-token') || node.textContent || '').length;
            if (targetOffset > pos && targetOffset < pos + len) {
                found = { chip: /** @type {HTMLElement} */ (node), start: pos, end: pos + len };
            }
            pos += len;
            return;
        }

        if (isInlineFormatNode(node)) {
            pos += (node.getAttribute('data-open-token') || '').length;
            node.childNodes.forEach((child) => walk(child));
            pos += (node.getAttribute('data-close-token') || '').length;
            return;
        }

        if (node.tagName === 'BR') {
            if (!isSentinelBrNode(node, root)) pos += 1;
            return;
        }

        node.childNodes.forEach((child) => walk(child));
    }

    root.childNodes.forEach((child) => walk(child));
    return found;
}

/**
 * Moves a canonical offset by one step, skipping tag chip interiors atomically.
 * @param {HTMLElement} element
 * @param {number} offset
 * @param {number} delta -1 or +1
 * @param {import('./tags/tagProfiles.js').TagProfile} [profile]
 * @returns {number}
 */
export function advanceCanonicalOffset(element, offset, delta, profile = DEFAULT_TAG_PROFILE) {
    const resolved = resolveProfile(profile);
    const plain = extractPlainTextFromElement(element, resolved);
    const plainLen = plain.length;
    let next = Math.max(0, Math.min(plainLen, offset + delta));
    if (next === offset) return next;

    // Never land between UTF-16 surrogate halves (emoji, astral CJK):
    // a split pair renders as a broken glyph and corrupts on delete.
    if (
        next > 0
        && next < plainLen
        && plain.charCodeAt(next - 1) >= 0xD800 && plain.charCodeAt(next - 1) <= 0xDBFF
        && plain.charCodeAt(next) >= 0xDC00 && plain.charCodeAt(next) <= 0xDFFF
    ) {
        next = Math.max(0, Math.min(plainLen, next + (delta > 0 ? 1 : -1)));
    }

    const interior = findChipInteriorAtOffset(element, next, resolved);
    if (interior) {
        const snapped = delta > 0 ? interior.end : interior.start;
        return Math.max(0, Math.min(plainLen, snapped));
    }

    return next;
}

/** Word characters for Option/Ctrl word stepping (letters, digits, underscore). */
const WORD_STEP_CHAR_RE = /[\p{L}\p{N}_]/u;

/**
 * Steps a canonical offset one word left or right (macOS Option+Arrow / Windows
 * Ctrl+Arrow semantics): skip separators, then run to the word boundary.
 * Tag chips are atomic words; steps reuse advanceCanonicalOffset so chips and
 * surrogate pairs are never split.
 * @param {HTMLElement} element
 * @param {number} offset
 * @param {number} direction -1 = left, 1 = right
 * @param {import('./tags/tagProfiles.js').TagProfile} [profile]
 * @returns {number}
 */
export function advanceCanonicalWordOffset(element, offset, direction, profile = DEFAULT_TAG_PROFILE) {
    const resolved = resolveProfile(profile);
    const plain = extractPlainTextFromElement(element, resolved);
    let current = Math.max(0, Math.min(plain.length, offset));

    /** One atomic step; slice is the crossed text (1 char, a surrogate pair, or a whole chip token). */
    const step = (from) => {
        const next = advanceCanonicalOffset(element, from, direction, resolved);
        if (next === from) return null;
        return {
            next,
            slice: direction > 0 ? plain.slice(from, next) : plain.slice(next, from)
        };
    };
    const isWordSlice = (slice) => [...slice].length === 1 && WORD_STEP_CHAR_RE.test(slice);
    // More than one code point crossed = a chip token or an emoji pair: atomic.
    const isChipSlice = (slice) => [...slice].length > 1;

    // 1) Skip separators (whitespace + punctuation) up to the next word or chip.
    let move = step(current);
    while (move && !isWordSlice(move.slice) && !isChipSlice(move.slice)) {
        current = move.next;
        move = step(current);
    }

    // 2) A tag chip (or emoji) is an atomic word of its own.
    if (move && isChipSlice(move.slice)) return move.next;

    // 3) Consume the word run.
    while (move && isWordSlice(move.slice)) {
        current = move.next;
        move = step(current);
    }

    return current;
}

/**
 * Snaps a canonical offset out of a tag chip interior for selection endpoints.
 * @param {HTMLElement} element
 * @param {number} offset
 * @param {import('./tags/tagProfiles.js').TagProfile} profile
 * @param {boolean} forwardSelection
 * @param {'anchor'|'focus'} role
 * @returns {number}
 */
function snapOffsetOutOfChipInterior(element, offset, profile, forwardSelection, role) {
    const interior = findChipInteriorAtOffset(element, offset, profile);
    if (!interior) return offset;
    if (role === 'anchor') {
        return forwardSelection ? interior.start : interior.end;
    }
    return forwardSelection ? interior.end : interior.start;
}

/**
 * Locates a DOM boundary for a canonical character offset.
 * @param {HTMLElement} element
 * @param {number} targetOffset
 * @param {import('./tags/tagProfiles.js').TagProfile} profile
 * @returns {{ node: Node, offset: number }}
 */
function locateCanonicalOffset(element, targetOffset, profile) {
    const total = extractPlainTextFromElement(element, profile).length;
    let remaining = Math.max(0, Math.min(targetOffset, total));
    /** @type {Node|null} */
    let targetNode = null;
    let targetNodeOffset = 0;

    function walk(node) {
        if (targetNode) return;

        if (node.nodeType === Node.TEXT_NODE) {
            const text = node.textContent ?? '';
            const canonicalLen = stripCaretSinkChars(text).length;
            if (canonicalLen === 0) {
                if (remaining > 0) return;
                targetNode = node;
                targetNodeOffset = text.length;
                return;
            }
            if (remaining <= canonicalLen) {
                let domOffset = 0;
                let seen = 0;
                while (domOffset < text.length && seen < remaining) {
                    if (text[domOffset] !== CARET_SINK_CHAR) seen += 1;
                    domOffset += 1;
                }
                targetNode = node;
                targetNodeOffset = domOffset;
                return;
            }
            remaining -= canonicalLen;
            return;
        }

        if (node.nodeType !== Node.ELEMENT_NODE) return;

        if (isVisibleWhitespaceNode(node)) {
            const markerLen = measureVisibleWhitespaceCanonicalLength(node);
            if (markerLen === 1) {
                if (remaining === 0) {
                    const placed = placeCaretBesideWhitespaceMarker(node, 'before');
                    targetNode = placed.node;
                    targetNodeOffset = placed.offset;
                    return;
                }
                if (remaining === 1) {
                    const placed = placeCaretBesideWhitespaceMarker(node, 'after');
                    targetNode = placed.node;
                    targetNodeOffset = placed.offset;
                    return;
                }
                remaining -= 1;
                return;
            }
            const text = node.firstChild && node.firstChild.nodeType === Node.TEXT_NODE
                ? /** @type {Text} */ (node.firstChild)
                : whitespaceMarkerCaretHost(node);
            const canonicalLen = stripCaretSinkChars(text.textContent ?? '').length;
            if (remaining <= canonicalLen) {
                let domOffset = 0;
                let seen = 0;
                const raw = text.textContent ?? '';
                while (domOffset < raw.length && seen < remaining) {
                    if (raw[domOffset] !== CARET_SINK_CHAR) seen += 1;
                    domOffset += 1;
                }
                targetNode = text;
                targetNodeOffset = domOffset;
                return;
            }
            remaining -= canonicalLen;
            return;
        }

        if (isInlineChipNode(node)) {
            const len = (node.getAttribute('data-token') || node.textContent || '').length;
            if (remaining < len) {
                targetNode = node.parentNode;
                targetNodeOffset = targetNode ? Array.prototype.indexOf.call(targetNode.childNodes, node) : 0;
                return;
            }
            if (remaining === len) {
                targetNode = node.parentNode;
                targetNodeOffset = node.parentNode
                    ? Array.prototype.indexOf.call(node.parentNode.childNodes, node) + 1
                    : 0;
                return;
            }
            remaining -= len;
            return;
        }

        if (isInlineFormatNode(node)) {
            const openLen = (node.getAttribute('data-open-token') || '').length;
            if (remaining <= openLen) {
                targetNode = node;
                targetNodeOffset = 0;
                return;
            }
            remaining -= openLen;
            node.childNodes.forEach((child) => walk(child));
            if (targetNode) return;
            const closeLen = (node.getAttribute('data-close-token') || '').length;
            if (remaining <= closeLen) {
                targetNode = node.parentNode;
                targetNodeOffset = node.parentNode
                    ? Array.prototype.indexOf.call(node.parentNode.childNodes, node) + 1
                    : 0;
                return;
            }
            remaining -= closeLen;
            return;
        }

        if (node.tagName === 'BR') {
            if (isSentinelBrNode(node, element)) return;
            if (remaining <= 0) {
                targetNode = node.parentNode;
                targetNodeOffset = node.parentNode ? Array.prototype.indexOf.call(node.parentNode.childNodes, node) : 0;
                return;
            }
            remaining -= 1;
            return;
        }

        node.childNodes.forEach((child) => walk(child));
    }

    element.childNodes.forEach((child) => walk(child));

    if (targetNode) {
        return { node: targetNode, offset: targetNodeOffset };
    }

    if (isSentinelBrNode(element.lastChild, element)) {
        return { node: element, offset: Math.max(0, element.childNodes.length - 1) };
    }

    return { node: element, offset: element.childNodes.length };
}

/**
 * Resolves a DOM boundary for one end of a canonical selection range.
 * @param {HTMLElement} element
 * @param {number} targetOffset
 * @param {import('./tags/tagProfiles.js').TagProfile} profile
 * @param {'start'|'end'} endpoint
 * @returns {{ node: Node, offset: number }}
 */
function resolveSelectionBoundary(element, targetOffset, profile, endpoint) {
    const interior = findChipInteriorAtOffset(element, targetOffset, profile);
    if (interior) {
        const parent = interior.chip.parentNode || element;
        const index = Array.prototype.indexOf.call(parent.childNodes, interior.chip);
        if (endpoint === 'start') {
            return { node: parent, offset: index };
        }
        return { node: parent, offset: index + 1 };
    }

    return locateCanonicalOffset(element, targetOffset, profile);
}

/**
 * Sets a canonical text selection inside an editor, spanning tag chips as atomic units.
 * @param {HTMLElement} element
 * @param {number} start
 * @param {number} end
 * @param {import('./tags/tagProfiles.js').TagProfile} [profile]
 */
export function setCanonicalSelectionRange(element, start, end, profile = DEFAULT_TAG_PROFILE) {
    setCanonicalSelectionAnchorFocus(element, start, end, profile);
}

/**
 * Sets a canonical selection preserving anchor/focus direction (for Shift+arrow extend).
 * @param {HTMLElement} element
 * @param {number} anchor
 * @param {number} focus
 * @param {import('./tags/tagProfiles.js').TagProfile} [profile]
 */
export function setCanonicalSelectionAnchorFocus(element, anchor, focus, profile = DEFAULT_TAG_PROFILE) {
    if (!element || typeof document.createRange !== 'function') return;

    if (anchor === focus) {
        setCanonicalCaretOffset(element, anchor, profile);
        return;
    }

    const resolved = resolveProfile(profile);
    const forward = focus >= anchor;
    const normAnchor = snapOffsetOutOfChipInterior(element, anchor, resolved, forward, 'anchor');
    const normFocus = snapOffsetOutOfChipInterior(element, focus, resolved, forward, 'focus');
    const anchorEndpoint = normAnchor <= normFocus ? 'start' : 'end';
    const focusEndpoint = normAnchor <= normFocus ? 'end' : 'start';
    const anchorBound = resolveSelectionBoundary(element, normAnchor, resolved, anchorEndpoint);
    const focusBound = resolveSelectionBoundary(element, normFocus, resolved, focusEndpoint);
    const selection = window.getSelection();
    if (!selection) return;

    selection.removeAllRanges();

    if (typeof selection.setBaseAndExtent === 'function') {
        selection.setBaseAndExtent(
            anchorBound.node,
            anchorBound.offset,
            focusBound.node,
            focusBound.offset
        );
        return;
    }

    const startPos = Math.min(normAnchor, normFocus);
    const endPos = Math.max(normAnchor, normFocus);
    const startBound = resolveSelectionBoundary(element, startPos, resolved, 'start');
    const endBound = resolveSelectionBoundary(element, endPos, resolved, 'end');
    const range = document.createRange();
    range.setStart(startBound.node, startBound.offset);
    range.setEnd(endBound.node, endBound.offset);
    selection.addRange(range);
}

/**
 * Returns a viewport rectangle for one canonical caret/insertion offset.
 * @param {HTMLElement} element
 * @param {number} offset
 * @param {import('./tags/tagProfiles.js').TagProfile} [profile]
 * @returns {DOMRect|null}
 */
export function getCanonicalOffsetClientRect(element, offset, profile = DEFAULT_TAG_PROFILE) {
    if (!element || typeof document.createRange !== 'function') return null;

    const resolved = resolveProfile(profile);
    const bound = locateCanonicalOffset(element, offset, resolved);
    const range = document.createRange();
    range.setStart(bound.node, bound.offset);
    range.collapse(true);

    const atTrailingNewlineSentinel = bound.node.nodeType === Node.TEXT_NODE
        && bound.offset === (bound.node.textContent ?? '').length
        && (bound.node.textContent ?? '').endsWith('\n')
        && isSentinelBrNode(bound.node.nextSibling, element);

    if (typeof range.getClientRects === 'function') {
        const rects = range.getClientRects();
        if (rects.length > 0 && (!atTrailingNewlineSentinel || rects[0].height > 0)) {
            return rects[0];
        }
    }

    if (atTrailingNewlineSentinel && typeof bound.node.nextSibling.getBoundingClientRect === 'function') {
        const sentinelRect = bound.node.nextSibling.getBoundingClientRect();
        if (sentinelRect.width || sentinelRect.height) return sentinelRect;
    }

    if (typeof range.getBoundingClientRect === 'function') {
        const boxRect = range.getBoundingClientRect();
        if (boxRect.width || boxRect.height) return boxRect;
    }

    return null;
}

/**
 * True when the editor already shows an empty open/close format chip pair.
 * @param {HTMLElement} box
 * @param {string} uniform
 * @param {import('./tags/tagProfiles.js').TagProfile} profile
 * @returns {boolean}
 */
export function hasEmptyFormatSeed(box, uniform, profile = DEFAULT_TAG_PROFILE) {
    if (!box || !uniform) return false;

    const resolved = resolveProfile(profile);
    const plain = sanitizeGhostFormatTags(extractPlainTextFromElement(box, resolved), resolved);
    if (plain.trim()) return false;

    const open = `<${uniform}>`;
    const close = `</${uniform}>`;
    const tokens = [...box.querySelectorAll('.inline-tag, .inline-var')]
        .map((el) => el.getAttribute('data-token'));

    return tokens.includes(open) && tokens.includes(close);
}

/**
 * Places the caret in the editable gap after the first inline tag chip.
 * @param {HTMLElement} element
 */
export function placeCaretBetweenChips(element) {
    const chip = element?.querySelector('.inline-tag, .inline-var');
    if (!chip || typeof document.createRange !== 'function') return;

    const range = document.createRange();
    range.setStartAfter(chip);
    range.collapse(true);
    const selection = window.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
}

/**
 * @param {string} char
 * @returns {boolean}
 */
function isDecoratableWhitespaceChar(char) {
    return char === ' ' || char === '\u00A0' || char === '\t';
}

/**
 * Show-spaces live editing — single projection algorithm.
 *
 * Canonical reference: `docs/SHOW_SPACES.md` (read that before changing this path).
 *
 * Contract (do not violate):
 * 1. Canonical plain text is the only source of truth for storage and export.
 * 2. With show-spaces ON, the DOM is a full `renderInlineTokens(plain, { showSpaces: true })`
 *    projection after every edit (via this function) and on blur.
 * 3. Space/NBSP/tab markers are editable caret hosts (NOT contenteditable=false).
 *    The green · is CSS `::before`; the real character stays in the span.
 *    At word boundaries the caret prefers adjacent letter text (not the transparent
 *    marker host) so it stays visible and typing does not jump to the next word.
 * 4. Tag chips remain contenteditable=false; only they may use a ZWSP caret sink.
 * 5. Never unwrap markers to bare text for caret placement (that hid · on arrow keys).
 * 6. Never revive an emptied marker in repair (that undid Backspace).
 * 7. Empty-field Backspace is a no-op (no throw, no preventDefault takeover).
 *
 * Re-projects the editor from canonical plain text and restores the caret.
 * @param {HTMLElement} element
 * @param {import('./tags/tagProfiles.js').TagProfile} [profile]
 * @param {RenderInlineOptions} [options]
 * @returns {{ plain: string, caret: number }|null}
 */
export function syncShowSpacesProjection(element, profile = DEFAULT_TAG_PROFILE, options = {}) {
    if (!element) return null;

    const resolved = resolveProfile(profile);
    const showSpaces = options.showSpaces ?? getShowSpaces();
    if (!showSpaces) return null;

    // Fold any in-marker typing into sibling text before we measure/extract.
    repairLeakedTextInVisWhitespace(element);

    let caret = options.caretOffset;
    if (typeof caret !== 'number' || Number.isNaN(caret)) {
        caret = getCanonicalSelectionOffsets(element, resolved).end;
    }

    const plain = collapseSpacesAroundTabs(
        sanitizeGhostFormatTags(extractPlainTextFromElement(element, resolved), resolved)
    );
    caret = Math.max(0, Math.min(Math.floor(caret), plain.length));

    element.innerHTML = plain
        ? renderInlineTokens(plain, resolved, { ...options, showSpaces: true })
        : '';

    if (plain) {
        setCanonicalCaretOffset(element, caret, resolved);
    } else if (typeof document.createRange === 'function') {
        const range = document.createRange();
        range.selectNodeContents(element);
        range.collapse(true);
        const selection = window.getSelection();
        selection?.removeAllRanges();
        selection?.addRange(range);
    }

    return { plain, caret };
}

/**
 * Live whitespace sync (name kept for callers). Always uses the full projection
 * algorithm — partial in-place wrap was error-prone.
 * @param {HTMLElement} element
 * @param {import('./tags/tagProfiles.js').TagProfile} [profile]
 * @param {RenderInlineOptions} [options]
 * @returns {boolean} Whether the DOM was re-projected
 */
export function decorateWhitespaceLive(element, profile = DEFAULT_TAG_PROFILE, options = {}) {
    if (!element) return false;

    const showSpaces = options.showSpaces ?? getShowSpaces();
    if (!showSpaces) return false;

    const skipGuard = options.skipFocusGuard === true;
    if (!skipGuard) {
        const selection = window.getSelection();
        if (!selection?.rangeCount || !element.contains(selection.anchorNode)) return false;
        if (element !== document.activeElement && !element.contains(document.activeElement)) return false;
        const range = selection.getRangeAt(0);
        if (!range.collapsed) return false;
    }

    return syncShowSpacesProjection(element, profile, options) !== null;
}

/**
 * Moves any typed characters that leaked into a vis-* span back into normal text nodes.
 * Restores the collapsed caret after the last leaked character when it lived in the span.
 * @param {HTMLElement} element
 */
export function repairLeakedTextInVisWhitespace(element) {
    if (!element) return;

    const selection = window.getSelection();
    const hadCaret = Boolean(
        selection?.rangeCount
        && selection.isCollapsed
        && element.contains(selection.anchorNode)
    );
    let caretAfterNode = null;
    let caretAfterOffset = 0;

    element.querySelectorAll('.vis-space, .vis-nbsp, .vis-tab').forEach((span) => {
        const expected = visibleWhitespaceChar(span);
        const text = span.textContent ?? '';
        if (text === expected) return;

        const caretWasInside = hadCaret && span.contains(selection.anchorNode);
        const parent = span.parentNode;
        if (!parent) return;
        const index = Array.prototype.indexOf.call(parent.childNodes, span);
        const idx = text.indexOf(expected);

        // Marker consumed: its whitespace char was deleted or overtyped.
        // Unwrap whatever is left in document order — never revive the space.
        if (idx === -1) {
            if (text === '') {
                span.remove();
                if (caretWasInside && typeof document.createRange === 'function') {
                    const range = document.createRange();
                    const prev = index > 0 ? parent.childNodes[index - 1] : null;
                    if (prev?.nodeType === Node.TEXT_NODE) {
                        range.setStart(prev, (prev.textContent ?? '').length);
                    } else if (prev && isVisibleWhitespaceNode(prev)) {
                        const host = whitespaceMarkerCaretHost(prev);
                        range.setStart(host, (host.textContent ?? '').length);
                    } else {
                        range.setStart(parent, Math.min(Math.max(index, 0), parent.childNodes.length));
                    }
                    range.collapse(true);
                    selection?.removeAllRanges();
                    selection?.addRange(range);
                }
            } else {
                const replacement = document.createTextNode(text);
                parent.replaceChild(replacement, span);
                if (caretWasInside) {
                    caretAfterNode = replacement;
                    caretAfterOffset = text.length;
                }
            }
            return;
        }

        const before = text.slice(0, idx);
        const after = text.slice(idx + expected.length);
        span.textContent = expected;

        if (before) {
            const beforeNode = document.createTextNode(before);
            parent.insertBefore(beforeNode, span);
            if (caretWasInside && !after) {
                caretAfterNode = beforeNode;
                caretAfterOffset = before.length;
            }
        }

        if (!after) {
            if (caretWasInside && !before) {
                const host = whitespaceMarkerCaretHost(span);
                caretAfterNode = host;
                caretAfterOffset = (host.textContent ?? '').length;
            }
            return;
        }

        // Leaked chars sat immediately AFTER the space in document order, so they
        // must stay at the START of the following content. Appending them to the
        // end of the next text node was the "typing lands on the next word" bug,
        // and it contradicted extractPlainTextFromElement (which reads document
        // order). Repair must never reorder text.
        const next = span.nextSibling;
        if (next?.nodeType === Node.TEXT_NODE) {
            next.textContent = after + (next.textContent ?? '');
            if (caretWasInside) {
                caretAfterNode = next;
                caretAfterOffset = after.length;
            }
        } else {
            const afterNode = document.createTextNode(after);
            parent.insertBefore(afterNode, next);
            if (caretWasInside) {
                caretAfterNode = afterNode;
                caretAfterOffset = after.length;
            }
        }
    });

    if (caretAfterNode && typeof document.createRange === 'function') {
        const range = document.createRange();
        range.setStart(caretAfterNode, Math.min(caretAfterOffset, (caretAfterNode.textContent ?? '').length));
        range.collapse(true);
        selection?.removeAllRanges();
        selection?.addRange(range);
    }
}

/**
 * True when the live caret sits on a ZWSP sink or element boundary beside a chip,
 * where the browser Backspace/Delete would only chew the sink (or select oddly).
 * Never true for an empty field (Backspace must remain a quiet no-op).
 * @param {HTMLElement} element
 * @returns {boolean}
 */
export function caretNeedsCanonicalDelete(element) {
    if (!element) return false;

    const selection = window.getSelection();
    if (!selection?.rangeCount || !element.contains(selection.anchorNode)) return false;

    if (!element.childNodes.length) return false;

    const node = selection.anchorNode;
    const offset = selection.anchorOffset;

    if (isCaretSinkTextNode(node)) {
        // Sink-only empty editor: treat as empty (no canonical delete takeover).
        const onlySink = element.childNodes.length === 1 && isCaretSinkTextNode(element.firstChild);
        return !onlySink;
    }

    if (node?.nodeType === Node.TEXT_NODE) {
        const text = node.textContent ?? '';
        // Caret inside a whitespace marker is normal — browser delete is fine.
        if (isVisibleWhitespaceNode(node.parentElement)) return false;
        if (offset === 0) {
            const prev = node.previousSibling;
            if (isInlineChipNode(prev)) return true;
        }
        if (offset === text.length) {
            const next = node.nextSibling;
            if (isInlineChipNode(next)) return true;
        }
        return false;
    }

    if (node?.nodeType === Node.ELEMENT_NODE) {
        const before = offset > 0 ? node.childNodes[offset - 1] : null;
        const after = offset < node.childNodes.length ? node.childNodes[offset] : null;
        if (isInlineChipNode(before) || isInlineChipNode(after)) return true;
        if (isCaretSinkTextNode(before) || isCaretSinkTextNode(after)) return true;
    }

    return false;
}

/**
 * Deletes one canonical unit (or the selection) via plain-text splice + re-render.
 * Used when browser delete would get stuck on caret sinks or atomic chips.
 * @param {HTMLElement} element
 * @param {'backward'|'forward'} direction
 * @param {import('./tags/tagProfiles.js').TagProfile} [profile]
 * @param {RenderInlineOptions} [options]
 * @returns {string|null} New plain text, or null if nothing deleted
 */
export function deleteCanonicalAroundCaret(element, direction, profile = DEFAULT_TAG_PROFILE, options = {}) {
    if (!element) return null;

    const resolved = resolveProfile(profile);
    const plain = extractPlainTextFromElement(element, resolved);
    const { start, end } = getCanonicalSelectionOffsets(element, resolved);

    let nextPlain;
    let caret;

    if (start !== end) {
        nextPlain = `${plain.slice(0, start)}${plain.slice(end)}`;
        caret = start;
    } else if (direction === 'backward') {
        if (end <= 0) return null;
        const prev = advanceCanonicalOffset(element, end, -1, resolved);
        if (prev >= end) return null;
        nextPlain = `${plain.slice(0, prev)}${plain.slice(end)}`;
        caret = prev;
    } else {
        if (end >= plain.length) return null;
        const next = advanceCanonicalOffset(element, end, 1, resolved);
        if (next <= end) return null;
        nextPlain = `${plain.slice(0, end)}${plain.slice(next)}`;
        caret = end;
    }

    nextPlain = sanitizeGhostFormatTags(nextPlain, resolved);
    const showSpaces = options.showSpaces ?? getShowSpaces();
    if (showSpaces) {
        element.innerHTML = nextPlain
            ? renderInlineTokens(nextPlain, resolved, { ...options, showSpaces: true })
            : '';
        if (nextPlain) {
            setCanonicalCaretOffset(element, caret, resolved);
        } else if (typeof document.createRange === 'function') {
            const range = document.createRange();
            range.selectNodeContents(element);
            range.collapse(true);
            const selection = window.getSelection();
            selection?.removeAllRanges();
            selection?.addRange(range);
        }
    } else {
        element.innerHTML = nextPlain
            ? renderInlineTokens(nextPlain, resolved, options)
            : '';
        setCanonicalCaretOffset(element, caret, resolved);
    }
    return nextPlain;
}

/**
 * Returns canonical text for the current selection inside an editor element.
 * @param {HTMLElement} element
 * @param {import('./tags/tagProfiles.js').TagProfile} [profile]
 * @returns {string}
 */
export function getSelectedCanonicalText(element, profile = DEFAULT_TAG_PROFILE) {
    const plain = extractPlainTextFromElement(element, profile);
    const { start, end } = getCanonicalSelectionOffsets(element, profile);
    return plain.slice(start, end);
}

/**
 * Splices canonical text into an editor element at the current selection.
 * @param {HTMLElement} element
 * @param {string} insertText
 * @param {import('./tags/tagProfiles.js').TagProfile} [profile]
 * @param {RenderInlineOptions} [options]
 * @returns {string} Updated canonical plain text
 */
export function insertCanonicalAtSelection(element, insertText, profile = DEFAULT_TAG_PROFILE, options = {}) {
    const resolved = resolveProfile(profile);
    const plain = extractPlainTextFromElement(element, resolved);
    const { start, end } = getCanonicalSelectionOffsets(element, resolved);
    const insert = String(insertText || '');
    const raw = `${plain.slice(0, start)}${insert}${plain.slice(end)}`;
    // Tag insert keeps an empty pair so the next source tag (the closer) is not
    // deleted on the spot. Blur still strips abandoned format seeds.
    const merged = options.keepEmptyFormatPairs
        ? raw
        : sanitizeGhostFormatTags(raw, resolved);

    element.innerHTML = renderInlineTokens(merged, resolved, options);
    // Re-render clears the DOM selection; keep the caret after the inserted text.
    setCanonicalCaretOffset(element, start + insert.length, resolved);
    return merged;
}

/**
 * Caret offset after an explicit tag insert.
 * A closer placed against its opener leaves the caret between the chips
 * so the next characters are wrapped, instead of sitting after an empty pair.
 * @param {string} merged
 * @param {number} insertAt
 * @param {string} literal
 * @param {import('./tags/tagProfiles.js').TagProfile} [profile]
 * @returns {number}
 */
export function caretAfterClosingTagInsert(merged, insertAt, literal, profile = DEFAULT_TAG_PROFILE) {
    const resolved = resolveProfile(profile);
    const end = insertAt + String(literal || '').length;
    const match = /^<\/([A-Za-z0-9]+)>$/.exec(literal || '');
    if (!match || !(resolved.formattingTags || []).includes(match[1])) return end;

    const open = `<${match[1]}>`;
    const openAt = merged.lastIndexOf(open, insertAt);
    if (openAt < 0) return end;
    const interior = merged.slice(openAt + open.length, insertAt);
    if (interior.trim() !== '') return end;
    return insertAt;
}

/**
 * Wraps the current selection with a formatting tag pair in canonical storage.
 * @param {HTMLElement} element
 * @param {string} tagName
 * @param {import('./tags/tagProfiles.js').TagProfile} [profile]
 * @param {RenderInlineOptions} [options]
 * @returns {string|null}
 */
export function applyFormatWrap(element, tagName, profile = DEFAULT_TAG_PROFILE, options = {}) {
    const resolved = resolveProfile(profile);
    if (!resolved.formattingTags.includes(tagName)) return null;

    const plain = extractPlainTextFromElement(element, resolved);
    const { start, end } = getCanonicalSelectionOffsets(element, resolved);

    const open = `<${tagName}>`;
    const close = `</${tagName}>`;
    let merged;
    let caretAfter;

    if (start === end) {
        merged = `${plain.slice(0, start)}${open}${close}${plain.slice(end)}`;
        caretAfter = start + open.length;
    } else {
        merged = sanitizeGhostFormatTags(
            `${plain.slice(0, start)}${open}${plain.slice(start, end)}${close}${plain.slice(end)}`,
            resolved
        );
        caretAfter = end + open.length + close.length;
    }

    element.innerHTML = renderInlineTokens(merged, resolved, options);
    setCanonicalCaretOffset(element, caretAfter, resolved);
    return merged;
}

/**
 * Canonical offset of a range boundary inside an editor (0 when out of bounds).
 * @param {HTMLElement} element
 * @param {Node} boundaryNode
 * @param {number} boundaryOffset
 * @param {import('./tags/tagProfiles.js').TagProfile} [profile]
 * @returns {number}
 */
export function getCanonicalOffsetAtBoundary(element, boundaryNode, boundaryOffset, profile = DEFAULT_TAG_PROFILE) {
    if (!element?.contains(boundaryNode)) {
        return extractPlainTextFromElement(element, profile).length;
    }
    return measureCanonicalOffset(element, boundaryNode, boundaryOffset, profile);
}

/**
 * Resolves a canonical caret offset from viewport coordinates inside an editor.
 * @param {HTMLElement} element
 * @param {number} clientX
 * @param {number} clientY
 * @param {import('./tags/tagProfiles.js').TagProfile} [profile]
 * @returns {number}
 */
export function getCanonicalOffsetFromPoint(element, clientX, clientY, profile = DEFAULT_TAG_PROFILE) {
    if (!element || typeof document.createRange !== 'function') {
        return extractPlainTextFromElement(element, profile).length;
    }

    /** @type {Range|null} */
    let range = null;

    if (typeof document.caretRangeFromPoint === 'function') {
        range = document.caretRangeFromPoint(clientX, clientY);
    } else if (typeof document.caretPositionFromPoint === 'function') {
        const pos = document.caretPositionFromPoint(clientX, clientY);
        if (pos?.offsetNode) {
            range = document.createRange();
            range.setStart(pos.offsetNode, pos.offset);
            range.collapse(true);
        }
    }

    if (!range || !element.contains(range.startContainer)) {
        return extractPlainTextFromElement(element, profile).length;
    }

    return getCanonicalOffsetAtBoundary(element, range.startContainer, range.startOffset, profile);
}

/**
 * Steps a canonical offset one visual line up or down using caret geometry.
 * Chrome's native Shift+Up/Down does NOTHING on the first/last visual line of
 * a contenteditable (unlike a textarea), so this clamps to 0 / plain length
 * there — that is what makes Shift+Down select the line on one-line segments.
 * @param {HTMLElement} element
 * @param {number} offset Current canonical focus offset
 * @param {number} direction -1 = up, 1 = down
 * @param {import('./tags/tagProfiles.js').TagProfile} [profile]
 * @returns {number} New canonical offset
 */
export function stepCanonicalOffsetVertical(element, offset, direction, profile = DEFAULT_TAG_PROFILE) {
    const resolved = resolveProfile(profile);
    const plainLen = extractPlainTextFromElement(element, resolved).length;
    const clampTarget = direction > 0 ? plainLen : 0;

    const rect = getCanonicalOffsetClientRect(element, offset, resolved);
    if (!rect) return clampTarget;

    const lineStep = rect.height
        || parseFloat(window.getComputedStyle?.(element)?.lineHeight || '')
        || 16;
    const y = direction > 0 ? rect.bottom + lineStep / 2 : rect.top - lineStep / 2;

    const boxRect = element.getBoundingClientRect();
    if (direction > 0 && y >= boxRect.bottom) return clampTarget;
    if (direction < 0 && y <= boxRect.top) return clampTarget;

    const next = getCanonicalOffsetFromPoint(element, rect.left, y, resolved);
    // Point resolved back to the same position (e.g. inside padding): there is
    // no further visual line, so behave like a textarea and clamp.
    if (next === offset) return clampTarget;
    return next;
}

/** Horizontal padding used to snap clicks near box edges to start/end offsets. */
const EDGE_SNAP_PX = 12;

/**
 * Resolves a canonical offset from viewport coordinates, snapping near box edges.
 * @param {HTMLElement} element
 * @param {number} clientX
 * @param {number} clientY
 * @param {import('./tags/tagProfiles.js').TagProfile} [profile]
 * @returns {number}
 */
export function snapCanonicalOffsetFromPoint(element, clientX, clientY, profile = DEFAULT_TAG_PROFILE) {
    if (!element) return 0;

    const resolved = resolveProfile(profile);
    const plain = extractPlainTextFromElement(element, resolved);
    const len = plain.length;
    const boxRect = element.getBoundingClientRect();

    if (clientX <= boxRect.left + EDGE_SNAP_PX) return 0;
    if (clientX >= boxRect.right - EDGE_SNAP_PX) return len;

    return getCanonicalOffsetFromPoint(element, clientX, clientY, resolved);
}

/**
 * Highlights tag chips that fall inside a canonical selection range.
 * @param {HTMLElement} element
 * @param {number} start
 * @param {number} end
 * @param {import('./tags/tagProfiles.js').TagProfile} [profile]
 */
export function updateChipSelectionVisual(element, start, end, profile = DEFAULT_TAG_PROFILE) {
    if (!element) return;

    const resolved = resolveProfile(profile);
    const startPos = Math.min(start, end);
    const endPos = Math.max(start, end);

    element.querySelectorAll('.inline-tag, .inline-var').forEach((chip) => {
        const chipStart = getChipCanonicalOffset(chip, element, resolved);
        if (chipStart < 0) return;
        const chipLen = (chip.getAttribute('data-token') || chip.textContent || '').length;
        const chipEnd = chipStart + chipLen;
        chip.classList.toggle('is-chip-selected', chipStart < endPos && chipEnd > startPos);
    });
}

/**
 * Removes chip selection highlight classes from an editor element.
 * @param {HTMLElement} element
 */
export function clearChipSelectionVisual(element) {
    element?.querySelectorAll('.is-chip-selected').forEach((chip) => {
        chip.classList.remove('is-chip-selected');
    });
}

/**
 * Canonical start offset of an inline tag chip within its editor element.
 * @param {HTMLElement} chip
 * @param {HTMLElement} element
 * @param {import('./tags/tagProfiles.js').TagProfile} [profile]
 * @returns {number}
 */
export function getChipCanonicalOffset(chip, element, profile = DEFAULT_TAG_PROFILE) {
    if (!chip || !element?.contains(chip)) return -1;

    const resolved = resolveProfile(profile);
    let offset = 0;
    let found = false;

    function walk(node) {
        if (found) return;

        if (node === chip) {
            found = true;
            return;
        }

        if (node.nodeType === Node.TEXT_NODE) {
            offset += stripCaretSinkChars(node.textContent ?? '').length;
        } else if (node.nodeType === Node.ELEMENT_NODE) {
            if (isVisibleWhitespaceNode(node)) {
                offset += 1;
            } else if (isInlineChipNode(node)) {
                offset += (node.getAttribute('data-token') || node.textContent || '').length;
            } else if (isInlineFormatNode(node)) {
                offset += (node.getAttribute('data-open-token') || '').length;
                node.childNodes.forEach((child) => walk(child));
                offset += (node.getAttribute('data-close-token') || '').length;
            } else if (node.tagName === 'BR') {
                if (!isSentinelBrNode(node, element)) offset += 1;
            } else {
                node.childNodes.forEach((child) => walk(child));
            }
        }
    }

    element.childNodes.forEach((child) => walk(child));
    return found ? offset : -1;
}

/**
 * Moves one canonical tag token from `fromOffset` to `toOffset` inside an editor.
 * @param {HTMLElement} element
 * @param {string} token
 * @param {number} fromOffset
 * @param {number} toOffset
 * @param {import('./tags/tagProfiles.js').TagProfile} [profile]
 * @param {RenderInlineOptions} [options]
 * @returns {string|null}
 */
export function moveCanonicalToken(element, token, fromOffset, toOffset, profile = DEFAULT_TAG_PROFILE, options = {}) {
    const resolved = resolveProfile(profile);
    const tokenLen = token.length;
    if (!tokenLen || fromOffset < 0) return null;

    let plain = extractPlainTextFromElement(element, resolved);
    if (plain.slice(fromOffset, fromOffset + tokenLen) !== token) return null;

    if (toOffset > fromOffset && toOffset < fromOffset + tokenLen) {
        return plain;
    }

    plain = plain.slice(0, fromOffset) + plain.slice(fromOffset + tokenLen);

    let insertAt = toOffset;
    if (toOffset > fromOffset) insertAt -= tokenLen;
    insertAt = Math.max(0, Math.min(insertAt, plain.length));

    plain = sanitizeGhostFormatTags(
        `${plain.slice(0, insertAt)}${token}${plain.slice(insertAt)}`,
        resolved
    );

    element.innerHTML = renderInlineTokens(plain, resolved, options);
    setCanonicalCaretOffset(element, insertAt + tokenLen, resolved);
    return plain;
}

/**
 * Re-applies chip/format markup from plain text (call on blur after edit/paste).
 * @param {HTMLElement} element
 * @param {import('./tags/tagProfiles.js').TagProfile} [profile]
 * @param {RenderInlineOptions} [options]
 */
export function refreshInlineTokensInElement(element, profile = DEFAULT_TAG_PROFILE, options = {}) {
    if (!element) return;

    const resolved = resolveProfile(profile);
    const showSpaces = options.showSpaces ?? getShowSpaces();
    const extracted = extractPlainTextFromElement(element, resolved);
    const plain = collapseSpacesAroundTabs(sanitizeGhostFormatTags(extracted, resolved));
    // extract keeps an empty pair while the translator is inserting tags.
    // Blur must still drop it, including when show-spaces is off (that path
    // used to skip the re-render because the stripped text has no chips).
    const ghostStripped = plain !== collapseSpacesAroundTabs(extracted);

    if (!plain && !containsInlineTokens(extracted, resolved)) {
        element.innerHTML = '';
        return;
    }

    const needsRerender = ghostStripped
        || containsInlineTokens(plain, resolved)
        || plain.includes('<')
        || showSpaces;

    if (!needsRerender) {
        syncCaretTailSentinel(element, plain);
        return;
    }

    element.innerHTML = renderInlineTokens(plain, resolved, options);
}

/**
 * Re-renders source and target boxes in a segment row from canonical plain text.
 * @param {HTMLElement} row
 * @param {import('./tags/tagProfiles.js').TagProfile} [profile]
 * @param {RenderInlineOptions & { sourceOptions?: RenderInlineOptions, targetOptions?: RenderInlineOptions }} [options]
 */
export function rerenderSegmentRowTags(row, profile = DEFAULT_TAG_PROFILE, options = {}) {
    if (!row) return;

    const resolved = resolveProfile(profile);
    const sourcePlain = row.dataset.sourcePlain || '';
    const targetPlain = row.dataset.targetPlain || '';
    const sourceBox = row.querySelector('.text-box.source-readonly');
    const targetBox = row.querySelector('.text-box.target-editor');
    const sourceOptions = options.sourceOptions || options;
    const targetOptions = options.targetOptions || options;

    if (sourceBox) {
        sourceBox.innerHTML = renderInlineTokens(sourcePlain, resolved, sourceOptions);
    }

    if (targetBox) {
        targetBox.innerHTML = renderInlineTokens(targetPlain, resolved, targetOptions);
    }

    const displayJoinSuffix = row.dataset.displayJoinSuffix ?? '';
    const rail = row.querySelector('.join-space-rail');
    if (rail) {
        const showSpaces = targetOptions.showSpaces ?? sourceOptions.showSpaces ?? getShowSpaces();
        rail.outerHTML = renderJoinSuffixRail(displayJoinSuffix, showSpaces);
    }
}
