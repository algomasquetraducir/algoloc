// src/core/tags/tagProfiles.js
// Format-aware inline tag profiles: patterns, classification, and pairing metadata.
// Phase A: PO default matches legacy inlineTokens behavior; other profiles are defined
// for extractTags/classify tests and wired in later phases (B–E).

/** @typedef {'structural' | 'format'} TagClass */

/** @typedef {'var' | 'tag-open' | 'tag-close' | 'format-open' | 'format-close' | 'self-closing'} TagKind */

/**
 * @typedef {Object} ClassifiedToken
 * @property {TagKind} kind
 * @property {TagClass} tagClass
 * @property {string} [tagId]
 * @property {string} [tagName]
 */

/**
 * @typedef {Object} TagProfile
 * @property {string} id
 * @property {string} tokenPatternSource — regex source (no flags); used with `g` for split/extract
 * @property {boolean} supportsFormatting
 * @property {readonly string[]} formattingTags
 * @property {(token: string) => ClassifiedToken|null} classify
 * @property {(token: string) => string|null} getPairTagName
 */

/** PO / game localization: `{var}`, printf (`%s`, `%1$s`, `%(name)s`, `%.2f`, `%02d`, `%@`),
 *  `<tag=value>`, `<tag attr="value">`, `<tag>`, `</tag>`, self-closing `<br/>`.
 *  IMPORTANT: keep ONLY one outer capturing group so `String.prototype.split()` never emits `undefined` or inner group captures. */
const PO_ATTRS_SRC = String.raw`(?:\s+[a-zA-Z_:][\w:.-]*\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>"']+))+`;
const PO_PRINTF_SRC = String.raw`(?<![0-9%])%(?:\([a-zA-Z_][\w.]*\)(?:[#0+\- ]*\d*(?:\.\d+)?[hlL]?)?[diouxXeEfFgGcrs]|\d+\$(?:[#0+\- ]*\d*(?:\.\d+)?[hlL]?)?[diouxXeEfFgGcrs@]|[#0+\- ]*\.\d+[fFgGeE]|0\d+[diuxX]|(?:ll?|h|z)?[sdifuxXgeEoc@])(?![a-zA-Z0-9_])`;
const PO_PRINTF_EXACT_RE = new RegExp(`^${PO_PRINTF_SRC}$`);
const PO_TOKEN_PATTERN_SOURCE = String.raw`(\{[^{}]+\}|${PO_PRINTF_SRC}|<[a-zA-Z][a-zA-Z0-9]*(?:=[^>]+|${PO_ATTRS_SRC})?\s*\/>|<[a-zA-Z][a-zA-Z0-9]*(?:=[^>]+|${PO_ATTRS_SRC})?\s*>|<\/[a-zA-Z][a-zA-Z0-9]*>)`;

/**
 * @param {string} token
 * @returns {ClassifiedToken|null}
 */
function classifyPoToken(token) {
    if (/^\{[^{}]+\}$/.test(token)) {
        const name = token.slice(1, -1);
        return { kind: 'var', tagClass: 'structural', tagId: name, tagName: name };
    }

    if (token.startsWith('%') && PO_PRINTF_EXACT_RE.test(token)) {
        return { kind: 'var', tagClass: 'structural', tagId: token, tagName: token };
    }

    const selfClosingMatch = token.match(/^<([a-zA-Z][a-zA-Z0-9]*)(?:=[^>]+|\s+[\s\S]*)?\s*\/>$/);
    if (selfClosingMatch) {
        const tagName = selfClosingMatch[1];
        return { kind: 'self-closing', tagClass: 'structural', tagId: tagName, tagName };
    }

    const openEqMatch = token.match(/^<([a-zA-Z][a-zA-Z0-9]*)(?:=[^>]+|\s+[a-zA-Z_:][\w:.-]*\s*=[\s\S]*)\s*>$/);
    if (openEqMatch) {
        return { kind: 'tag-open', tagClass: 'structural', tagId: openEqMatch[1], tagName: openEqMatch[1] };
    }

    const openMatch = token.match(/^<([a-zA-Z][a-zA-Z0-9]*)>$/);
    if (openMatch) {
        return { kind: 'tag-open', tagClass: 'structural', tagId: openMatch[1], tagName: openMatch[1] };
    }

    const closeMatch = token.match(/^<\/([a-zA-Z][a-zA-Z0-9]*)>$/);
    if (closeMatch) {
        return { kind: 'tag-close', tagClass: 'structural', tagId: closeMatch[1], tagName: closeMatch[1] };
    }

    return null;
}

/** @type {TagProfile} */
export const PO_TAG_PROFILE = {
    id: 'po',
    tokenPatternSource: PO_TOKEN_PATTERN_SOURCE,
    supportsFormatting: false,
    formattingTags: [],
    classify: classifyPoToken,
    getPairTagName(token) {
        return classifyPoToken(token)?.tagName ?? null;
    }
};

/** Default profile — PO / game chip behavior for unknown formats. */
export const DEFAULT_TAG_PROFILE = PO_TAG_PROFILE;

/** Alias: game PO files use the same extended PO profile. */
export const GAME_TAG_PROFILE = PO_TAG_PROFILE;

/** HTML inline tag groups (explicit chips — not a full HTML schema). */
const HTML_SIMPLE_FORMAT_TAGS = [
    'b', 'i', 'u', 'sup', 'sub', 'strong', 'em', 'mark', 'code', 'kbd', 'small', 's', 'del', 'ins'
];

/** Paired tags that may carry attributes (href, class, datetime, …). */
const HTML_ATTR_PAIR_TAGS = [
    'a', 'span', 'abbr', 'time', 'cite', 'q',
    'video', 'audio', 'iframe', 'object', 'svg', 'math'
];

/** Void / self-closing inline tags. */
const HTML_SELF_CLOSING_TAGS = ['br', 'img', 'hr', 'wbr', 'source', 'track', 'embed'];

const HTML_SIMPLE_FORMAT_TAG_NAMES = HTML_SIMPLE_FORMAT_TAGS.join('|');
const HTML_ATTR_PAIR_TAG_NAMES = HTML_ATTR_PAIR_TAGS.join('|');

/**
 * Builds regex alternation for HTML inline token matching (order: specific → general).
 * Supports attributed formatting tags (e.g. `<strong class="warn">`) alongside bare tags.
 * @returns {string}
 */
function buildHtmlTokenPatternSource() {
    const selfClosing = HTML_SELF_CLOSING_TAGS.map((tag) => {
        if (tag === 'br' || tag === 'hr' || tag === 'wbr') {
            return `<${tag}\\s*\\/?>`;
        }
        return `<${tag}\\s[^>]*\\/?>`;
    });

    const attrOpens = HTML_ATTR_PAIR_TAGS.map((tag) => `<${tag}\\s[^>]*>`);
    const bareOpens = HTML_ATTR_PAIR_TAGS.map((tag) => `<${tag}>`);
    const closes = HTML_ATTR_PAIR_TAGS.map((tag) => `<\\/${tag}>`);
    const formatAttrOpens = HTML_SIMPLE_FORMAT_TAGS.map((tag) => `<${tag}\\s[^>]*>`);

    return String.raw`(\{[^{}]+\}|${selfClosing.join('|')}|${attrOpens.join('|')}|${formatAttrOpens.join('|')}|${bareOpens.join('|')}|${closes.join('|')}|<(?:${HTML_SIMPLE_FORMAT_TAG_NAMES})>|<\/(?:${HTML_SIMPLE_FORMAT_TAG_NAMES})>)`;
}

const HTML_TOKEN_PATTERN_SOURCE = buildHtmlTokenPatternSource();

/** Tags eligible for format-toolbar pair seeding and ghost-pair cleanup. */
const HTML_FORMATTING_TAGS = [...HTML_SIMPLE_FORMAT_TAGS];

/**
 * @param {string} token
 * @param {string} tag
 * @returns {boolean}
 */
function isHtmlSelfClosingToken(token, tag) {
    if (tag === 'br' || tag === 'hr' || tag === 'wbr') {
        return new RegExp(`^<${tag}\\s*\\/?>$`, 'i').test(token);
    }
    return new RegExp(`^<${tag}\\s[^>]*\\/?>$`, 'i').test(token);
}

/**
 * @param {string} token
 * @returns {ClassifiedToken|null}
 */
function classifyHtmlToken(token) {
    if (/^\{[^{}]+\}$/.test(token)) {
        const name = token.slice(1, -1);
        return { kind: 'var', tagClass: 'structural', tagId: name, tagName: name };
    }

    for (const tag of HTML_SELF_CLOSING_TAGS) {
        if (isHtmlSelfClosingToken(token, tag)) {
            return { kind: 'self-closing', tagClass: 'structural', tagId: tag, tagName: tag };
        }
    }

    for (const tag of HTML_ATTR_PAIR_TAGS) {
        if (new RegExp(`^<${tag}\\s[^>]*>$`, 'i').test(token)) {
            return { kind: 'tag-open', tagClass: 'structural', tagId: tag, tagName: tag };
        }
        if (new RegExp(`^<${tag}>$`, 'i').test(token)) {
            return { kind: 'tag-open', tagClass: 'structural', tagId: tag, tagName: tag };
        }
        if (new RegExp(`^<\\/${tag}>$`, 'i').test(token)) {
            return { kind: 'tag-close', tagClass: 'structural', tagId: tag, tagName: tag };
        }
    }

    const formatAttrOpen = token.match(new RegExp(`^<(${HTML_SIMPLE_FORMAT_TAG_NAMES})\\s[^>]*>$`, 'i'));
    if (formatAttrOpen) {
        const tagName = formatAttrOpen[1].toLowerCase();
        return {
            kind: 'tag-open',
            tagClass: 'structural',
            tagId: tagName,
            tagName
        };
    }

    const formatOpen = token.match(new RegExp(`^<(${HTML_SIMPLE_FORMAT_TAG_NAMES})>$`, 'i'));
    if (formatOpen) {
        const tagName = formatOpen[1].toLowerCase();
        return {
            kind: 'format-open',
            tagClass: 'format',
            tagId: tagName,
            tagName
        };
    }

    const formatClose = token.match(new RegExp(`^</(${HTML_SIMPLE_FORMAT_TAG_NAMES})>$`, 'i'));
    if (formatClose) {
        const tagName = formatClose[1].toLowerCase();
        return {
            kind: 'format-close',
            tagClass: 'format',
            tagId: tagName,
            tagName
        };
    }

    return null;
}

/** @type {TagProfile} */
export const HTML_TAG_PROFILE = {
    id: 'html',
    tokenPatternSource: HTML_TOKEN_PATTERN_SOURCE,
    supportsFormatting: true,
    formattingTags: HTML_FORMATTING_TAGS,
    classify: classifyHtmlToken,
    getPairTagName(token) {
        return classifyHtmlToken(token)?.tagName ?? null;
    }
};

/** XLIFF 1.2 & 2.0 inline: atomic `<ph/>`, `<x/>`, `<sc/>`, `<ec/>`, `<sm/>`, `<em/>`,
 *  non-empty `<ph>...</ph>`/`<bpt>...</bpt>`/`<ept>...</ept>`/`<it>...</it>`,
 *  and paired `<g>`, `<mrk>`, `<pc>`.
 *  IMPORTANT: keep ONLY one outer capturing group so `String.prototype.split()` never emits `undefined` or inner group captures. */
const XLIFF_ATTRS_SRC = String.raw`(?:\s+(?:"[^"]*"|'[^']*'|[^>"'])*)?`;
const XLIFF_ATOMIC_BODY_SRC = ['ph', 'bpt', 'ept', 'it']
    .map((tag) => `<${tag}${XLIFF_ATTRS_SRC}>[\\s\\S]*?<\\/${tag}>`)
    .join('|');
const XLIFF_TOKEN_PATTERN_SOURCE = String.raw`(${XLIFF_ATOMIC_BODY_SRC}|<(?:ph|x|bx|ex|it|bpt|ept|mrk|sc|ec|sm|em)${XLIFF_ATTRS_SRC}\/>|<g${XLIFF_ATTRS_SRC}>|<mrk${XLIFF_ATTRS_SRC}>|<pc${XLIFF_ATTRS_SRC}>|<\/g>|<\/mrk>|<\/pc>)`;

/**
 * Extracts XLIFF `id="…"` from a tag literal.
 * @param {string} token
 * @returns {string|null}
 */
function extractXliffId(token) {
    const match = token.match(/\bid="([^"]+)"/);
    return match?.[1] ?? null;
}

/**
 * @param {string} token
 * @returns {ClassifiedToken|null}
 */
function classifyXliffToken(token) {
    if (/^<(ph|bpt|ept|it)(?:\s+(?:"[^"]*"|'[^']*'|[^>"'])*)?>[\s\S]*?<\/\1>$/.test(token)) {
        const tagName = token.match(/^<([a-zA-Z][\w-]*)/)?.[1] ?? 'ph';
        const tagId = extractXliffId(token) ?? tagName;
        return { kind: 'self-closing', tagClass: 'structural', tagId, tagName };
    }

    if (/^<(?:ph|x|bx|ex|it|bpt|ept|mrk|sc|ec|sm|em)(?:\s+(?:"[^"]*"|'[^']*'|[^>"'])*)?\/>$/.test(token)) {
        const tagName = token.match(/^<([a-zA-Z][\w-]*)/)?.[1] ?? 'ph';
        const tagId = extractXliffId(token) ?? tagName;
        return { kind: 'self-closing', tagClass: 'structural', tagId, tagName };
    }

    if (/^<g(?:\s+(?:"[^"]*"|'[^']*'|[^>"'])*)?>$/.test(token)) {
        const tagId = extractXliffId(token) ?? 'g';
        return { kind: 'tag-open', tagClass: 'structural', tagId, tagName: 'g' };
    }

    if (/^<mrk(?:\s+(?:"[^"]*"|'[^']*'|[^>"'])*)?>$/.test(token)) {
        const tagId = extractXliffId(token) ?? 'mrk';
        return { kind: 'tag-open', tagClass: 'structural', tagId, tagName: 'mrk' };
    }

    if (/^<pc(?:\s+(?:"[^"]*"|'[^']*'|[^>"'])*)?>$/.test(token)) {
        const tagId = extractXliffId(token) ?? 'pc';
        return { kind: 'tag-open', tagClass: 'structural', tagId, tagName: 'pc' };
    }

    if (/^<\/g>$/.test(token)) {
        return { kind: 'tag-close', tagClass: 'structural', tagId: 'g', tagName: 'g' };
    }

    if (/^<\/mrk>$/.test(token)) {
        return { kind: 'tag-close', tagClass: 'structural', tagId: 'mrk', tagName: 'mrk' };
    }

    if (/^<\/pc>$/.test(token)) {
        return { kind: 'tag-close', tagClass: 'structural', tagId: 'pc', tagName: 'pc' };
    }

    return null;
}

/** @type {TagProfile} */
export const XLIFF_TAG_PROFILE = {
    id: 'xliff',
    tokenPatternSource: XLIFF_TOKEN_PATTERN_SOURCE,
    supportsFormatting: false,
    formattingTags: [],
    classify: classifyXliffToken,
    getPairTagName(token) {
        return classifyXliffToken(token)?.tagName ?? null;
    }
};

/** Office runs: formatting `<b>/<i>/<u>/<sup>` only (Phase D reconstruct). */
const OFFICE_TOKEN_PATTERN_SOURCE = String.raw`(<(?:b|i|u|sup)>|<\/(?:b|i|u|sup)>)`;

/**
 * @param {string} token
 * @returns {ClassifiedToken|null}
 */
function classifyOfficeToken(token) {
    const formatOpen = token.match(/^<(b|i|u|sup)>$/);
    if (formatOpen) {
        return {
            kind: 'format-open',
            tagClass: 'format',
            tagId: formatOpen[1],
            tagName: formatOpen[1]
        };
    }

    const formatClose = token.match(/^<\/(b|i|u|sup)>$/);
    if (formatClose) {
        return {
            kind: 'format-close',
            tagClass: 'format',
            tagId: formatClose[1],
            tagName: formatClose[1]
        };
    }

    return null;
}

/** @type {TagProfile} */
export const OFFICE_TAG_PROFILE = {
    id: 'office',
    tokenPatternSource: OFFICE_TOKEN_PATTERN_SOURCE,
    supportsFormatting: true,
    formattingTags: HTML_FORMATTING_TAGS,
    classify: classifyOfficeToken,
    getPairTagName(token) {
        return classifyOfficeToken(token)?.tagName ?? null;
    }
};

/** Spreadsheet cells (XLSX / ODS): Office formatting `<b>/<i>/<u>/<sup>` plus
 *  game/localization placeholders (`{var}`, `{{var}}`, printf) and tag-shaped `<tag>` markup.
 *  Intentionally excludes generic `[...]` brackets so translatable labels/notes stay editable.
 *  IMPORTANT: keep ONLY one outer capturing group so `String.prototype.split()` never emits `undefined` or inner group captures. */
const SPREADSHEET_TOKEN_PATTERN_SOURCE = String.raw`(\{\{[^{}\r\n]+\}\}|\{[^{}\r\n]+\}|${PO_PRINTF_SRC}|<[a-zA-Z][a-zA-Z0-9]*(?:=[^>]+|${PO_ATTRS_SRC})?\s*\/>|<[a-zA-Z][a-zA-Z0-9]*(?:=[^>]+|${PO_ATTRS_SRC})?\s*>|<\/[a-zA-Z][a-zA-Z0-9]*>)`;

/**
 * @param {string} token
 * @returns {ClassifiedToken|null}
 */
function classifySpreadsheetToken(token) {
    const office = classifyOfficeToken(token);
    if (office) return office;

    const doubleBrace = token.match(/^\{\{([^{}\r\n]+)\}\}$/);
    if (doubleBrace) {
        const name = doubleBrace[1];
        return { kind: 'var', tagClass: 'structural', tagId: name, tagName: name };
    }

    const singleBrace = token.match(/^\{([^{}\r\n]+)\}$/);
    if (singleBrace) {
        const name = singleBrace[1];
        return { kind: 'var', tagClass: 'structural', tagId: name, tagName: name };
    }

    if (token.startsWith('%') && PO_PRINTF_EXACT_RE.test(token)) {
        return { kind: 'var', tagClass: 'structural', tagId: token, tagName: token };
    }

    return classifyPoToken(token);
}

/** @type {TagProfile} */
export const SPREADSHEET_TAG_PROFILE = {
    id: 'spreadsheet',
    tokenPatternSource: SPREADSHEET_TOKEN_PATTERN_SOURCE,
    supportsFormatting: true,
    formattingTags: HTML_FORMATTING_TAGS,
    classify: classifySpreadsheetToken,
    getPairTagName(token) {
        return classifySpreadsheetToken(token)?.tagName ?? null;
    }
};

/** @type {Record<string, TagProfile>} */
const FORMAT_PROFILES = {
    po: PO_TAG_PROFILE,
    properties: PO_TAG_PROFILE,
    html: HTML_TAG_PROFILE,
    epub: HTML_TAG_PROFILE,
    xliff: XLIFF_TAG_PROFILE,
    xliff2: XLIFF_TAG_PROFILE,
    sdlxliff: XLIFF_TAG_PROFILE,
    mxliff: XLIFF_TAG_PROFILE,
    mqxliff: XLIFF_TAG_PROFILE,
    mqxlz: XLIFF_TAG_PROFILE,
    android_xml: PO_TAG_PROFILE,
    xcstrings: PO_TAG_PROFILE,
    strings: PO_TAG_PROFILE,
    yaml: PO_TAG_PROFILE,
    ini: PO_TAG_PROFILE,
    lng: PO_TAG_PROFILE,
    tsv: PO_TAG_PROFILE,
    toml: PO_TAG_PROFILE,
    ftl: PO_TAG_PROFILE,
    docx: OFFICE_TAG_PROFILE,
    pptx: OFFICE_TAG_PROFILE,
    xlsx: SPREADSHEET_TAG_PROFILE,
    odt: OFFICE_TAG_PROFILE,
    ods: SPREADSHEET_TAG_PROFILE,
    odp: OFFICE_TAG_PROFILE
};

/**
 * Resolves a tag profile from a file/format id (e.g. parser extension key).
 * Unknown formats fall back to the PO profile.
 * @param {string} [format]
 * @returns {TagProfile}
 */
export function getTagProfileForFormat(format) {
    if (!format) return DEFAULT_TAG_PROFILE;
    return FORMAT_PROFILES[String(format).toLowerCase()] ?? DEFAULT_TAG_PROFILE;
}

/**
 * Compiles a profile token pattern (global for split/extract loops).
 * @param {TagProfile} profile
 * @param {{ global?: boolean }} [options]
 * @returns {RegExp}
 */
export function compileTokenPattern(profile, { global = true } = {}) {
    return new RegExp(profile.tokenPatternSource, global ? 'g' : '');
}
