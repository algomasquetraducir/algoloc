// src/core/parsers/appleStrings.js
// Apple legacy .strings parser with exact span-based in-place reconstruction.
import { countWords } from '../utils/text.js';
import { joinSegmentTranslationsForExport } from '../segmentation.js';
import { stripBom } from '../utils/xml.js';

function unescapeAppleString(raw) {
  return String(raw ?? '').replace(/\\(U[0-9a-fA-F]{4}|u[0-9a-fA-F]{4}|[ntr"'\\])/g, (_, seq) => {
    if ((seq.startsWith('U') || seq.startsWith('u')) && seq.length === 5) {
      return String.fromCharCode(parseInt(seq.slice(1), 16));
    }
    if (seq === 'n') return '\n';
    if (seq === 't') return '\t';
    if (seq === 'r') return '\r';
    return seq;
  });
}

function escapeAppleString(text) {
  return String(text ?? '')
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/\r/g, '\\r')
    .replace(/\n/g, '\\n')
    .replace(/\t/g, '\\t');
}

/**
 * Parses an Apple legacy `.strings` file preserving comments and exact value offsets.
 * @param {string} content
 * @returns {Array<Object>}
 */
export function parseAppleStringsContent(content) {
  const src = stripBom(content);
  const len = src.length;
  const entries = [];
  let i = 0;
  let pendingComment = '';

  const readQuoted = (start) => {
    let j = start + 1;
    while (j < len) {
      if (src[j] === '\\') { j += 2; continue; }
      if (src[j] === '"') return { innerStart: start + 1, innerEnd: j, next: j + 1 };
      j += 1;
    }
    return null;
  };

  while (i < len) {
    if (/\s/.test(src[i])) { i++; continue; }
    if (src.startsWith('/*', i)) {
      const end = src.indexOf('*/', i + 2);
      const body = (end === -1 ? src.slice(i + 2) : src.slice(i + 2, end)).trim();
      if (body) pendingComment = body;
      i = end === -1 ? len : end + 2;
      continue;
    }
    if (src.startsWith('//', i)) {
      const nl = src.indexOf('\n', i + 2);
      const body = (nl === -1 ? src.slice(i + 2) : src.slice(i + 2, nl)).trim();
      if (body) pendingComment = body;
      i = nl === -1 ? len : nl + 1;
      continue;
    }
    if (src[i] === '"') {
      const keyTok = readQuoted(i);
      if (!keyTok) break;
      const key = unescapeAppleString(src.slice(keyTok.innerStart, keyTok.innerEnd));
      let j = keyTok.next;
      while (j < len && /\s/.test(src[j])) j++;
      if (src[j] === '=') {
        j++;
        while (j < len && /\s/.test(src[j])) j++;
        if (src[j] === '"') {
          const valTok = readQuoted(j);
          if (!valTok) break;
          const value = unescapeAppleString(src.slice(valTok.innerStart, valTok.innerEnd));
          let after = valTok.next;
          while (after < len && src[after] !== ';' && src[after] !== '\n') after++;
          if (src[after] === ';') after++;

          entries.push({
            msgid: value,
            msgstr: '',
            msgctxt: key,
            isHeader: false,
            importFuzzy: false,
            comments: pendingComment ? [pendingComment] : [],
            _strStart: valTok.innerStart,
            _strEnd: valTok.innerEnd,
            sentenceSegments: [{
              original: value,
              translation: '',
              wordCountOriginal: countWords(value),
              wordCountTranslation: 0,
              isTranslated: false
            }]
          });
          pendingComment = '';
          i = after;
          continue;
        }
      }
    }
    i++;
  }

  return entries;
}

/**
 * Reconstructs Apple `.strings` in place by substituting translated value spans
 * in descending offset order, leaving comments and untouched keys byte-identical.
 * @param {Array<Object>} entries
 * @param {string} originalContent
 * @returns {string}
 */
export function reconstructAppleStrings(entries, originalContent) {
  if (!originalContent) return originalContent || '';
  const hasBom = originalContent.charCodeAt(0) === 0xFEFF;
  let result = stripBom(originalContent);

  const sorted = entries
    .filter((e) => !e.isHeader && typeof e._strStart === 'number' && typeof e._strEnd === 'number')
    .slice()
    .sort((a, b) => b._strStart - a._strStart);

  for (const entry of sorted) {
    const segs = entry.sentenceSegments || [];
    const hasTranslation = segs.some((s) => String(s.translation || '').trim() !== '');
    if (!hasTranslation) continue;
    const translated = joinSegmentTranslationsForExport(segs);
    result = result.slice(0, entry._strStart) + escapeAppleString(translated) + result.slice(entry._strEnd);
  }
  return hasBom ? '\uFEFF' + result : result;
}
