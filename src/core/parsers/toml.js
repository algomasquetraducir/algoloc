// src/core/parsers/toml.js
// TOML localization parser with exact span-based in-place reconstruction.
import { countWords } from '../utils/text.js';
import { joinSegmentTranslationsForExport } from '../segmentation.js';
import { stripBom } from '../utils/xml.js';

function unescapeTomlBasic(raw) {
  return String(raw ?? '').replace(/\\(u[0-9a-fA-F]{4}|U[0-9a-fA-F]{8}|[bnfrt"\\])/g, (_, seq) => {
    if (seq.startsWith('u') || seq.startsWith('U')) return String.fromCodePoint(parseInt(seq.slice(1), 16));
    if (seq === 'b') return '\b';
    if (seq === 'n') return '\n';
    if (seq === 'f') return '\f';
    if (seq === 'r') return '\r';
    if (seq === 't') return '\t';
    return seq;
  });
}

function escapeTomlBasic(text) {
  return String(text ?? '')
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/\r/g, '\\r')
    .replace(/\n/g, '\\n')
    .replace(/\t/g, '\\t');
}

/**
 * Parses a TOML file extracting string values (`"..."`, `'...'`, `"""..."""`, `'''...'''`).
 * Numbers, booleans, arrays, and inline comments remain untouched verbatim on export.
 * @param {string} content
 * @returns {Array<Object>}
 */
export function parseTomlContent(content) {
  const src = stripBom(content);
  const len = src.length;
  const entries = [];
  let table = '';
  let pendingComment = '';
  let i = 0;

  while (i < len) {
    // Skip leading whitespace on the line
    while (i < len && (src[i] === ' ' || src[i] === '\t' || src[i] === '\r')) i++;
    if (i >= len) break;
    if (src[i] === '\n') { pendingComment = ''; i++; continue; }

    // Comment line
    if (src[i] === '#') {
      const nl = src.indexOf('\n', i + 1);
      const end = nl === -1 ? len : nl;
      pendingComment = src.slice(i + 1, end).trim();
      i = nl === -1 ? len : nl + 1;
      continue;
    }

    // Table header `[section]` or `[[array]]`
    if (src[i] === '[') {
      const nl = src.indexOf('\n', i + 1);
      const end = nl === -1 ? len : nl;
      const headerLine = src.slice(i, end).replace(/#.*$/, '').trim();
      const tm = headerLine.match(/^\[\[?([^\]]+)\]?\]$/);
      if (tm) table = tm[1].trim();
      pendingComment = '';
      i = nl === -1 ? len : nl + 1;
      continue;
    }

    // Key = value
    const eq = src.indexOf('=', i);
    const nl = src.indexOf('\n', i);
    if (eq === -1 || (nl !== -1 && eq > nl)) {
      pendingComment = '';
      i = nl === -1 ? len : nl + 1;
      continue;
    }

    const rawKey = src.slice(i, eq).trim().replace(/^["']|["']$/g, '');
    let j = eq + 1;
    while (j < len && (src[j] === ' ' || src[j] === '\t')) j++;

    let quote = '';
    let vStart = -1;
    let vEnd = -1;
    let value = '';

    if (src.startsWith('"""', j)) {
      quote = '"""';
      vStart = j + 3;
      const close = src.indexOf('"""', vStart);
      if (close === -1) break;
      vEnd = close;
      value = unescapeTomlBasic(src.slice(vStart, vEnd).replace(/^\r?\n/, ''));
      j = close + 3;
    } else if (src.startsWith("'''", j)) {
      quote = "'''";
      vStart = j + 3;
      const close = src.indexOf("'''", vStart);
      if (close === -1) break;
      vEnd = close;
      value = src.slice(vStart, vEnd).replace(/^\r?\n/, '');
      j = close + 3;
    } else if (src[j] === '"') {
      quote = '"';
      vStart = j + 1;
      let k = vStart;
      while (k < len && src[k] !== '\n') {
        if (src[k] === '\\') { k += 2; continue; }
        if (src[k] === '"') break;
        k++;
      }
      if (src[k] !== '"') { i = nl === -1 ? len : nl + 1; continue; }
      vEnd = k;
      value = unescapeTomlBasic(src.slice(vStart, vEnd));
      j = k + 1;
    } else if (src[j] === "'") {
      quote = "'";
      vStart = j + 1;
      const close = src.indexOf("'", vStart);
      if (close === -1 || (nl !== -1 && close > nl)) { i = nl === -1 ? len : nl + 1; continue; }
      vEnd = close;
      value = src.slice(vStart, vEnd);
      j = close + 1;
    } else {
      pendingComment = '';
      i = nl === -1 ? len : nl + 1;
      continue;
    }

    if (value) {
      const fullKey = table ? `${table}.${rawKey}` : rawKey;
      entries.push({
        msgid: value,
        msgstr: '',
        msgctxt: fullKey,
        isHeader: false,
        importFuzzy: false,
        comments: pendingComment ? [pendingComment] : [],
        _tomlStart: vStart,
        _tomlEnd: vEnd,
        _tomlQuote: quote,
        sentenceSegments: [{
          original: value,
          translation: '',
          wordCountOriginal: countWords(value),
          wordCountTranslation: 0,
          isTranslated: false
        }]
      });
    }
    pendingComment = '';
    const nextNl = src.indexOf('\n', j);
    i = nextNl === -1 ? len : nextNl + 1;
  }

  return entries;
}

/**
 * Reconstructs TOML in place, keeping comments, non-string values, and untouched
 * strings byte-identical.
 * @param {Array<Object>} entries
 * @param {string} originalContent
 * @returns {string}
 */
export function reconstructToml(entries, originalContent) {
  if (!originalContent) return originalContent || '';
  const hasBom = originalContent.charCodeAt(0) === 0xFEFF;
  let result = stripBom(originalContent);

  const sorted = entries
    .filter((e) => !e.isHeader && typeof e._tomlStart === 'number' && typeof e._tomlEnd === 'number')
    .slice()
    .sort((a, b) => b._tomlStart - a._tomlStart);

  for (const entry of sorted) {
    const segs = entry.sentenceSegments || [];
    const hasTranslation = segs.some((s) => String(s.translation || '').trim() !== '');
    if (!hasTranslation) continue;
    const translated = joinSegmentTranslationsForExport(segs);
    const replacement = entry._tomlQuote === '"'
      ? escapeTomlBasic(translated)
      : (entry._tomlQuote === '"""' ? translated.replace(/"""/g, '\\"\\"\\"') : translated);
    result = result.slice(0, entry._tomlStart) + replacement + result.slice(entry._tomlEnd);
  }

  return hasBom ? '\uFEFF' + result : result;
}
