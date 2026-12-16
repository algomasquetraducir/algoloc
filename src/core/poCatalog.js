// src/core/poCatalog.js
// Parses gettext .po and .json UI catalogs, evaluates Plural-Forms safely under strict CSP,
// and serializes an English .po template for translators.

/**
 * Unescapes a quoted PO string literal in a single pass.
 * @param {string} raw
 * @returns {string}
 */
export function unescapePoString(raw) {
    let s = String(raw || '').trim();
    if (s.startsWith('"') && s.endsWith('"') && s.length >= 2) {
        s = s.slice(1, -1);
    }
    return s.replace(/\\([\\nrt"])/g, (_, ch) => {
        if (ch === '\\') return '\\';
        if (ch === 'n') return '\n';
        if (ch === 'r') return '\r';
        if (ch === 't') return '\t';
        if (ch === '"') return '"';
        return ch;
    });
}

/**
 * Escapes a JS string into a quoted PO string literal.
 * @param {string} value
 * @returns {string}
 */
export function escapePoString(value) {
    const escaped = String(value ?? '')
        .replace(/\\/g, '\\\\')
        .replace(/"/g, '\\"')
        .replace(/\r/g, '\\r')
        .replace(/\n/g, '\\n')
        .replace(/\t/g, '\\t');
    return `"${escaped}"`;
}

/**
 * Formats a PO directive and string value (wrapping multi-line strings cleanly).
 * @param {string} directive - e.g. 'msgid' or 'msgstr[0]'
 * @param {string} value
 * @returns {string}
 */
export function formatPoField(directive, value) {
    const str = String(value ?? '');
    if (!str.includes('\n')) {
        return `${directive} ${escapePoString(str)}`;
    }
    const parts = str.split('\n');
    const lines = [`${directive} ""`];
    parts.forEach((part, index) => {
        const suffix = index < parts.length - 1 ? '\n' : '';
        lines.push(escapePoString(part + suffix));
    });
    return lines.join('\n');
}

/**
 * Resolves a human-readable language display name from code or fallback.
 * @param {string} code
 * @param {string} [fallbackName]
 * @returns {string}
 */
function resolveLanguageName(code, fallbackName) {
    const cleanCode = String(code || '').trim();
    if (cleanCode && cleanCode !== 'custom' && typeof Intl !== 'undefined' && typeof Intl.DisplayNames === 'function') {
        try {
            const dn = new Intl.DisplayNames([cleanCode], { type: 'language' });
            const resolved = dn.of(cleanCode);
            if (resolved && resolved.toLowerCase() !== cleanCode.toLowerCase()) {
                return resolved.charAt(0).toUpperCase() + resolved.slice(1);
            }
        } catch {
            // Fall through to fallbackName / code
        }
    }
    if (fallbackName && String(fallbackName).trim()) {
        return String(fallbackName).trim();
    }
    return cleanCode ? cleanCode.toUpperCase() : 'Custom';
}

/**
 * Normalizes a BCP-47 / gettext language code (e.g. 'pt_BR' -> 'pt-BR', 'ES' -> 'es').
 * @param {string} code
 * @returns {string}
 */
function normalizeLocaleCode(code) {
    const trimmed = String(code || '').trim().replace(/_/g, '-');
    if (!trimmed) return '';
    const parts = trimmed.split('-').filter(Boolean);
    if (parts.length === 0) return '';
    return parts
        .map((part, idx) => (idx === 0 ? part.toLowerCase() : part.length === 2 ? part.toUpperCase() : part))
        .join('-');
}

/**
 * Parses gettext header key/value lines from the empty-msgid header entry.
 * @param {string} headerBody
 * @returns {Record<string, string>}
 */
function parsePoHeaders(headerBody) {
    const headers = {};
    for (const line of String(headerBody || '').split('\n')) {
        const idx = line.indexOf(':');
        if (idx <= 0) continue;
        const key = line.slice(0, idx).trim();
        const val = line.slice(idx + 1).trim();
        if (key) headers[key] = val;
    }
    return headers;
}

/**
 * Extracts nplurals and plural expression from a gettext Plural-Forms header.
 * @param {string} headerValue
 * @returns {{ nplurals: number, pluralExpr: string }}
 */
export function parsePluralFormsHeader(headerValue) {
    const raw = String(headerValue || '').trim();
    const npluralsMatch = raw.match(/nplurals\s*=\s*(\d+)/i);
    const pluralMatch = raw.match(/plural\s*=\s*([^;]+)/i);
    const nplurals = npluralsMatch ? Math.max(1, parseInt(npluralsMatch[1], 10) || 2) : 2;
    const pluralExpr = pluralMatch ? pluralMatch[1].trim() : 'n != 1';
    return { nplurals, pluralExpr };
}

/**
 * Evaluates a GNU gettext C-style plural expression safely without eval/new Function (CSP-safe).
 * Supports: n, unsigned integers, (), ?:, ||, &&, ==, !=, <=, >=, <, >, %, !.
 * @param {string} expr
 * @param {number} count
 * @returns {number} Non-negative plural form index.
 */
export function evaluatePluralForm(expr, count) {
    const numeric = Number(count);
    const n = Number.isFinite(numeric) ? Math.abs(Math.trunc(numeric)) : 0;
    const fallback = n !== 1 ? 1 : 0;
    const source = String(expr || '').trim();
    if (!source) return fallback;

    /** @type {Array<{ type: string, value: string | number }>} */
    const tokens = [];
    let i = 0;
    while (i < source.length) {
        const ch = source[i];
        if (/\s/.test(ch)) {
            i += 1;
            continue;
        }
        const two = source.slice(i, i + 2);
        if (two === '||' || two === '&&' || two === '==' || two === '!=' || two === '<=' || two === '>=') {
            tokens.push({ type: 'op', value: two });
            i += 2;
            continue;
        }
        if ('()?:<>%!'.includes(ch)) {
            tokens.push({ type: 'op', value: ch });
            i += 1;
            continue;
        }
        if (ch === 'n' && !/[a-zA-Z0-9_]/.test(source[i + 1] || '')) {
            tokens.push({ type: 'var', value: 'n' });
            i += 1;
            continue;
        }
        if (/[0-9]/.test(ch)) {
            let end = i + 1;
            while (end < source.length && /[0-9]/.test(source[end])) end += 1;
            tokens.push({ type: 'num', value: parseInt(source.slice(i, end), 10) });
            i = end;
            continue;
        }
        return fallback;
    }

    if (tokens.length === 0) return fallback;

    let pos = 0;
    let depth = 0;
    const MAX_DEPTH = 32;

    const peek = () => tokens[pos] || null;
    const consume = () => tokens[pos++] || null;

    function parseTernary() {
        const cond = parseOr();
        const tok = peek();
        if (tok && tok.type === 'op' && tok.value === '?') {
            consume();
            const whenTrue = parseTernary();
            const colon = consume();
            if (!colon || colon.type !== 'op' || colon.value !== ':') {
                throw new Error('Expected : in ternary');
            }
            const whenFalse = parseTernary();
            return cond ? whenTrue : whenFalse;
        }
        return cond;
    }

    function parseOr() {
        let left = parseAnd();
        while (peek()?.type === 'op' && peek()?.value === '||') {
            consume();
            const right = parseAnd();
            left = (left || right) ? 1 : 0;
        }
        return left;
    }

    function parseAnd() {
        let left = parseEquality();
        while (peek()?.type === 'op' && peek()?.value === '&&') {
            consume();
            const right = parseEquality();
            left = (left && right) ? 1 : 0;
        }
        return left;
    }

    function parseEquality() {
        let left = parseRelational();
        while (peek()?.type === 'op' && (peek()?.value === '==' || peek()?.value === '!=')) {
            const op = consume().value;
            const right = parseRelational();
            left = op === '==' ? (left === right ? 1 : 0) : (left !== right ? 1 : 0);
        }
        return left;
    }

    function parseRelational() {
        let left = parseModulo();
        while (peek()?.type === 'op' && ['<', '<=', '>', '>='].includes(String(peek()?.value))) {
            const op = consume().value;
            const right = parseModulo();
            if (op === '<') left = left < right ? 1 : 0;
            else if (op === '<=') left = left <= right ? 1 : 0;
            else if (op === '>') left = left > right ? 1 : 0;
            else left = left >= right ? 1 : 0;
        }
        return left;
    }

    function parseModulo() {
        let left = parseUnary();
        while (peek()?.type === 'op' && peek()?.value === '%') {
            consume();
            const right = parseUnary();
            left = right === 0 ? 0 : left % right;
        }
        return left;
    }

    function parseUnary() {
        if (peek()?.type === 'op' && peek()?.value === '!') {
            consume();
            return parseUnary() ? 0 : 1;
        }
        return parsePrimary();
    }

    function parsePrimary() {
        if (++depth > MAX_DEPTH) throw new Error('Max expression depth exceeded');
        try {
            const tok = consume();
            if (!tok) throw new Error('Unexpected end of expression');
            if (tok.type === 'var') return n;
            if (tok.type === 'num') return Number(tok.value);
            if (tok.type === 'op' && tok.value === '(') {
                const val = parseTernary();
                const close = consume();
                if (!close || close.type !== 'op' || close.value !== ')') {
                    throw new Error('Expected )');
                }
                return val;
            }
            throw new Error(`Unexpected token: ${tok.value}`);
        } finally {
            depth -= 1;
        }
    }

    try {
        const result = parseTernary();
        if (pos !== tokens.length || !Number.isFinite(result)) {
            return fallback;
        }
        return Math.max(0, Math.trunc(result));
    } catch {
        return fallback;
    }
}

/**
 * Parses a GNU gettext .po catalog into AlgoLoc's normalized runtime format.
 * @param {string} rawText
 * @param {{ fallbackCode?: string, fallbackName?: string, stripComments?: boolean }} [options]
 * @returns {{
 *   code: string,
 *   name: string,
 *   pluralExpr: string,
 *   nplurals: number,
 *   messages: Record<string, string>,
 *   plurals: Record<string, string[]>,
 *   meta?: {
 *     comments: Record<string, string[]>,
 *     headers: Record<string, string>,
 *     rawEntryCount: number,
 *     fuzzyKeys: string[]
 *   }
 * }}
 */
export function parsePoCatalog(rawText, { fallbackCode = '', fallbackName = '', stripComments = true } = {}) {
    const text = String(rawText || '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
    const lines = text.split('\n');

    /** @type {Array<{ comments: string[], extractedComments: string[], fuzzy: boolean, msgctxt?: string, msgid?: string, msgid_plural?: string, msgstr?: string, msgstrPlurals: Record<number, string> }>} */
    const rawEntries = [];
    let entry = null;
    let activeField = null;
    let activePluralIdx = -1;

    const createEntry = () => ({
        comments: [],
        extractedComments: [],
        fuzzy: false,
        msgstrPlurals: {}
    });

    const flushEntry = () => {
        if (entry && entry.msgid !== undefined) {
            rawEntries.push(entry);
        }
        entry = null;
        activeField = null;
        activePluralIdx = -1;
    };

    for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed) {
            flushEntry();
            continue;
        }

        if (trimmed.startsWith('#')) {
            // Skip obsolete (~) entries while keeping normal comments.
            if (trimmed.startsWith('#~')) continue;
            if (!entry || entry.msgid !== undefined) {
                if (entry && entry.msgid !== undefined) flushEntry();
                entry = createEntry();
            }
            entry.comments.push(trimmed);
            if (trimmed.startsWith('#.')) {
                const body = trimmed.slice(2).trim();
                if (body) entry.extractedComments.push(body);
            }
            if (trimmed.startsWith('#,')) {
                const flags = trimmed.slice(2).split(',').map((f) => f.trim().toLowerCase());
                if (flags.includes('fuzzy')) entry.fuzzy = true;
            }
            continue;
        }

        if (trimmed.startsWith('msgctxt ')) {
            if (entry && entry.msgid !== undefined) flushEntry();
            if (!entry) entry = createEntry();
            entry.msgctxt = unescapePoString(trimmed.slice(8));
            activeField = 'msgctxt';
            continue;
        }

        if (trimmed.startsWith('msgid_plural ')) {
            if (!entry) entry = createEntry();
            entry.msgid_plural = unescapePoString(trimmed.slice(13));
            activeField = 'msgid_plural';
            continue;
        }

        if (trimmed.startsWith('msgid ')) {
            if (entry && entry.msgid !== undefined) flushEntry();
            if (!entry) entry = createEntry();
            entry.msgid = unescapePoString(trimmed.slice(6));
            activeField = 'msgid';
            continue;
        }

        const pluralMatch = trimmed.match(/^msgstr\[(\d+)\]\s+(.*)$/);
        if (pluralMatch) {
            if (!entry) entry = createEntry();
            const idx = parseInt(pluralMatch[1], 10);
            entry.msgstrPlurals[idx] = unescapePoString(pluralMatch[2]);
            activeField = 'msgstr_plural';
            activePluralIdx = idx;
            continue;
        }

        if (trimmed.startsWith('msgstr ')) {
            if (!entry) entry = createEntry();
            entry.msgstr = unescapePoString(trimmed.slice(7));
            activeField = 'msgstr';
            continue;
        }

        if (trimmed.startsWith('"') && trimmed.endsWith('"') && entry && activeField) {
            const chunk = unescapePoString(trimmed);
            if (activeField === 'msgctxt') entry.msgctxt = (entry.msgctxt || '') + chunk;
            else if (activeField === 'msgid') entry.msgid = (entry.msgid || '') + chunk;
            else if (activeField === 'msgid_plural') entry.msgid_plural = (entry.msgid_plural || '') + chunk;
            else if (activeField === 'msgstr') entry.msgstr = (entry.msgstr || '') + chunk;
            else if (activeField === 'msgstr_plural' && activePluralIdx >= 0) {
                entry.msgstrPlurals[activePluralIdx] = (entry.msgstrPlurals[activePluralIdx] || '') + chunk;
            }
        }
    }
    flushEntry();

    let headers = {};
    /** @type {Record<string, string>} */
    const messages = {};
    /** @type {Record<string, string[]>} */
    const plurals = {};
    /** @type {Record<string, string[]>} */
    const comments = {};
    /** @type {string[]} */
    const fuzzyKeys = [];
    let rawEntryCount = 0;

    for (const item of rawEntries) {
        if (item.msgid === '' && item.msgctxt === undefined) {
            headers = parsePoHeaders(item.msgstr || '');
            continue;
        }
        const key = (item.msgctxt !== undefined && item.msgctxt !== '') ? item.msgctxt : item.msgid;
        if (!key) continue;
        rawEntryCount += 1;

        if (!stripComments) {
            comments[key] = item.extractedComments;
        }
        if (item.fuzzy) {
            fuzzyKeys.push(key);
            continue;
        }

        if (item.msgid_plural !== undefined) {
            const indices = Object.keys(item.msgstrPlurals)
                .map((n) => parseInt(n, 10))
                .filter((n) => Number.isInteger(n) && n >= 0);
            if (indices.length > 0) {
                const maxIdx = Math.max(...indices);
                const forms = [];
                let hasAny = false;
                for (let idx = 0; idx <= maxIdx; idx += 1) {
                    const val = item.msgstrPlurals[idx] ?? '';
                    if (val !== '') hasAny = true;
                    forms.push(val);
                }
                if (hasAny) {
                    plurals[key] = forms;
                }
            }
        } else if (typeof item.msgstr === 'string' && item.msgstr !== '') {
            messages[key] = item.msgstr;
        }
    }

    const code = normalizeLocaleCode(headers.Language || fallbackCode) || 'custom';
    const name = (headers['X-AlgoLoc-Language-Name'] || '').trim() || resolveLanguageName(code, fallbackName);
    const { nplurals, pluralExpr } = parsePluralFormsHeader(headers['Plural-Forms']);

    const catalog = { code, name, pluralExpr, nplurals, messages, plurals };
    if (!stripComments) {
        catalog.meta = { comments, headers, rawEntryCount, fuzzyKeys };
    }
    return catalog;
}

/**
 * Parses a custom .json UI translation file into the same normalized catalog shape.
 * Supports flat strings (`"key": "val"`), plural arrays (`"key": ["one", "many"]`),
 * and optional `_meta: { code, name, pluralExpr, nplurals }`.
 * @param {string} rawText
 * @param {{ fallbackCode?: string, fallbackName?: string }} [options]
 * @returns {{ code: string, name: string, pluralExpr: string, nplurals: number, messages: Record<string, string>, plurals: Record<string, string[]> }}
 */
export function parseJsonCatalog(rawText, { fallbackCode = '', fallbackName = '' } = {}) {
    const clean = String(rawText || '').replace(/^\uFEFF/, '');
    const parsed = JSON.parse(clean);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new Error('JSON catalog must be a plain object');
    }

    const meta = (parsed._meta && typeof parsed._meta === 'object' && !Array.isArray(parsed._meta))
        ? parsed._meta
        : {};

    /** @type {Record<string, string>} */
    const messages = {};
    /** @type {Record<string, string[]>} */
    const plurals = {};

    for (const [key, val] of Object.entries(parsed)) {
        if (key === '_meta') continue;
        if (typeof val === 'string' && val !== '') {
            messages[key] = val;
        } else if (Array.isArray(val) && val.some((item) => typeof item === 'string' && item !== '')) {
            plurals[key] = val.map((item) => (typeof item === 'string' ? item : ''));
        }
    }

    // Legacy compatibility: if a custom JSON uses *_one / *_many keys, also populate plural base keys.
    for (const key of Object.keys(messages)) {
        if (!key.endsWith('_one')) continue;
        const base = key.slice(0, -4);
        const manyKey = `${base}_many`;
        if (messages[manyKey] && !plurals[base]) {
            plurals[base] = [messages[key], messages[manyKey]];
        }
    }

    const code = normalizeLocaleCode(meta.code || fallbackCode) || 'custom';
    const name = String(meta.name || '').trim() || resolveLanguageName(code, fallbackName);
    const nplurals = Number.isInteger(meta.nplurals) && meta.nplurals > 0 ? meta.nplurals : 2;
    const pluralExpr = typeof meta.pluralExpr === 'string' && meta.pluralExpr.trim() ? meta.pluralExpr.trim() : 'n != 1';

    return { code, name, pluralExpr, nplurals, messages, plurals };
}

/**
 * Serializes the built-in English catalog as an empty translator-ready .po template.
 * @param {{ messages: Record<string, string>, plurals: Record<string, string[]> }} enCatalog
 * @returns {string}
 */
export function serializePoTemplate(enCatalog) {
    const headerLines = [
        'Project-Id-Version: AlgoLoc\n',
        'MIME-Version: 1.0\n',
        'Content-Type: text/plain; charset=UTF-8\n',
        'Content-Transfer-Encoding: 8bit\n',
        'Language: \n',
        'X-AlgoLoc-Language-Name: \n',
        'Plural-Forms: nplurals=2; plural=(n != 1);\n'
    ].join('');

    const blocks = [
        [
            '# AlgoLoc UI translation template.',
            '# Fill in Language, X-AlgoLoc-Language-Name, and Plural-Forms in the header above,',
            '# then translate each msgstr (leaving {placeholders} intact).',
            'msgid ""',
            formatPoField('msgstr', headerLines)
        ].join('\n')
    ];

    const singularEntries = Object.entries(enCatalog?.messages || {});
    for (const [key, source] of singularEntries) {
        blocks.push([
            formatPoField('msgctxt', key),
            formatPoField('msgid', source),
            'msgstr ""'
        ].join('\n'));
    }

    const pluralEntries = Object.entries(enCatalog?.plurals || {});
    for (const [key, forms] of pluralEntries) {
        const singular = forms[0] ?? '';
        const plural = forms[1] ?? singular;
        blocks.push([
            formatPoField('msgctxt', key),
            formatPoField('msgid', singular),
            formatPoField('msgid_plural', plural),
            'msgstr[0] ""',
            'msgstr[1] ""'
        ].join('\n'));
    }

    return `${blocks.join('\n\n')}\n`;
}
