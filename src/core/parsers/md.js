// src/core/parsers/md.js
// Markdown parser: extracts translatable text from a Markdown document.
//
// Translatable: headings, paragraphs, list items, blockquote lines,
// table cells, link text, image alt text.
// Not translatable: fenced code blocks (``` ... ```), indented code
// blocks (4+ spaces), inline code (`...`), URLs, HTML tags.
//
// Round-trip: the reconstructor is given the original content (via the
// 'originalContent' parameter) and substitutes translations back in at
// the recorded byte offsets, leaving all surrounding markup byte-identical.
import { countWords } from '../utils/text.js';
import { joinSegmentTranslationsForExport } from '../segmentation.js';

const MD_HR_RE = /^\s{0,3}(?:(?:\*\s*){3,}|(?:-\s*){3,}|(?:_\s*){3,})$/;
const MD_TABLE_SEP_RE = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)+\|?\s*$/;

/**
 * Parses a Markdown document and returns the list of translatable spans
 * as {start, end, text} triples (offsets in the input string).
 *
 * @param {string} content - The full Markdown text.
 * @returns {Array<{start: number, end: number, text: string}>}
 */
export function extractMdSpans(content) {
  const spans = [];
  const rawContent = String(content ?? '');
  const lines = rawContent.split('\n');
  let pos = 0;

  let inFenced = false;
  let fenceChar = null;
  let inHtmlBlock = false;
  let inIndentedCode = false;

  for (let i = 0; i < lines.length; i++) {
    const rawLine = lines[i];
    const lineStart = pos;
    const hasCr = rawLine.endsWith('\r');
    const line = hasCr ? rawLine.slice(0, -1) : rawLine;
    pos = lineStart + rawLine.length + 1; // +1 for '\n'

    // Skip leading UTF-8 BOM on line 0 without shifting character offsets
    const effectiveStart = i === 0 && line.charCodeAt(0) === 0xFEFF ? lineStart + 1 : lineStart;
    const effectiveLine = i === 0 && line.charCodeAt(0) === 0xFEFF ? line.slice(1) : line;

    // --- Fenced code blocks ---
    const fenceMatch = effectiveLine.match(/^(\s{0,3})(```+|~~~+)/);
    if (fenceMatch) {
      if (!inFenced) {
        inFenced = true;
        fenceChar = fenceMatch[2][0];
        continue;
      } else if (fenceMatch[2][0] === fenceChar) {
        inFenced = false;
        fenceChar = null;
        continue;
      }
    }
    if (inFenced) continue;

    // --- Indented code blocks (4+ spaces, or tab) ---
    if (inIndentedCode) {
      if (effectiveLine === '' || effectiveLine.startsWith('    ') || effectiveLine.startsWith('\t')) {
        continue;
      }
      inIndentedCode = false;
    }
    if (/^(    |\t)/.test(effectiveLine)) {
      inIndentedCode = true;
      continue;
    }

    // --- HTML blocks (very simple: a '<' at the start of the line) ---
    if (/^\s{0,3}</.test(effectiveLine)) {
      inHtmlBlock = true;
      continue;
    }
    if (inHtmlBlock) {
      if (effectiveLine.trim() === '') inHtmlBlock = false;
      continue;
    }

    // --- Skip horizontal rules and GFM table separator rows ---
    if (MD_HR_RE.test(effectiveLine) || MD_TABLE_SEP_RE.test(effectiveLine)) {
      continue;
    }

    // --- Extract translatable content from this line ---
    extractInline(effectiveLine, effectiveStart, spans);
  }

  // Filter empty / whitespace-only spans and sort by start.
  return spans
    .filter(s => s.text.trim() !== '')
    .sort((a, b) => a.start - b.start);
}

/**
 * Walks a single Markdown line and pushes translatable sub-spans to `out`.
 */
function extractInline(line, lineStart, out) {
  // Find the leftmost "content" position: skip list markers, heading hashes,
  // blockquote '>', table '|'.
  let i = 0;
  // Skip list markers
  const listPrefix = line.match(/^(\s*(?:[-*+]\s+|\d+\.\s+))+/);
  if (listPrefix) i = listPrefix[0].length;
  // Skip heading hashes
  const headingMatch = line.match(/^(\s{0,3}#{1,6}\s+)/);
  if (headingMatch && headingMatch[0].length > (line.length - i === 0 ? 0 : 0)) {
    i = Math.max(i, headingMatch[0].length);
  }
  // Skip blockquote
  if (/^\s{0,3}>/.test(line)) {
    const bq = line.match(/^(\s{0,3}>\s*)+/);
    if (bq) i = Math.max(i, bq[0].length);
  }
  // Skip leading table '|'
  while (i < line.length && (line[i] === '|' || line[i] === ' ')) i++;

  // Walk the rest, emitting text spans while skipping code, links (URLs),
  // HTML, and images.
  let segStart = -1;
  let cursor = i;
  while (cursor < line.length) {
    const ch = line[cursor];

    // Inline code: `...`
    if (ch === '`') {
      // Flush any pending segment
      if (segStart !== -1) {
        const text = line.substring(segStart, cursor);
        if (text.trim() !== '') {
          out.push({ start: lineStart + segStart, end: lineStart + cursor, text });
        }
        segStart = -1;
      }
      const end = line.indexOf('`', cursor + 1);
      if (end === -1) { cursor = line.length; break; }
      cursor = end + 1;
      continue;
    }

    // Image: ![alt](url) — emit 'alt' as translatable
    if (ch === '!' && line[cursor + 1] === '[') {
      if (segStart !== -1) {
        const text = line.substring(segStart, cursor);
        if (text.trim() !== '') {
          out.push({ start: lineStart + segStart, end: lineStart + cursor, text });
        }
        segStart = -1;
      }
      const close = findClosingBracket(line, cursor + 1, '[', ']');
      if (close !== -1) {
        const altStart = cursor + 2;
        const altEnd = close;
        if (altEnd > altStart) {
          out.push({ start: lineStart + altStart, end: lineStart + altEnd, text: line.substring(altStart, altEnd) });
        }
        // Skip the (url) part
        const paren = line.indexOf('(', close + 1);
        if (paren !== -1) {
          const parenClose = findClosingBracket(line, paren, '(', ')');
          if (parenClose !== -1) {
            cursor = parenClose + 1;
            continue;
          }
        }
        cursor = close + 1;
        continue;
      }
    }

    // Link: [text](url) — emit 'text' as translatable
    if (ch === '[') {
      if (segStart !== -1) {
        const text = line.substring(segStart, cursor);
        if (text.trim() !== '') {
          out.push({ start: lineStart + segStart, end: lineStart + cursor, text });
        }
        segStart = -1;
      }
      const close = findClosingBracket(line, cursor, '[', ']');
      if (close !== -1) {
        const textStart = cursor + 1;
        const textEnd = close;
        if (textEnd > textStart) {
          out.push({ start: lineStart + textStart, end: lineStart + textEnd, text: line.substring(textStart, textEnd) });
        }
        const paren = line.indexOf('(', close + 1);
        if (paren !== -1) {
          const parenClose = findClosingBracket(line, paren, '(', ')');
          if (parenClose !== -1) {
            cursor = parenClose + 1;
            continue;
          }
        }
        cursor = close + 1;
        continue;
      }
    }

    // Autolink: <https://...> or <email@...> — skip
    if (ch === '<' && line.substring(cursor).match(/^<(https?:\/\/|[^>]+@[^>]+)>/)) {
      if (segStart !== -1) {
        const text = line.substring(segStart, cursor);
        if (text.trim() !== '') {
          out.push({ start: lineStart + segStart, end: lineStart + cursor, text });
        }
        segStart = -1;
      }
      const gt = line.indexOf('>', cursor + 1);
      if (gt !== -1) {
        cursor = gt + 1;
        continue;
      }
    }

    // HTML tag: <...> — skip
    if (ch === '<' && /<\/?[a-zA-Z]/.test(line.substring(cursor, cursor + 10))) {
      if (segStart !== -1) {
        const text = line.substring(segStart, cursor);
        if (text.trim() !== '') {
          out.push({ start: lineStart + segStart, end: lineStart + cursor, text });
        }
        segStart = -1;
      }
      const gt = line.indexOf('>', cursor + 1);
      if (gt !== -1) {
        cursor = gt + 1;
        continue;
      }
    }

    if (segStart === -1) segStart = cursor;
    cursor++;
  }

  // Flush trailing segment
  if (segStart !== -1 && segStart < line.length) {
    const text = line.substring(segStart);
    if (text.trim() !== '') {
      out.push({ start: lineStart + segStart, end: lineStart + line.length, text });
    }
  }
}

function findClosingBracket(s, openIdx, open, close) {
  let depth = 0;
  for (let i = openIdx; i < s.length; i++) {
    if (s[i] === '\\') { i++; continue; }
    if (s[i] === open) depth++;
    else if (s[i] === close) {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function structureFromMdOffset(content, start) {
  const lineStart = content.lastIndexOf('\n', Math.max(0, start - 1)) + 1;
  const lineEnd = content.indexOf('\n', start);
  const line = content.substring(lineStart, lineEnd === -1 ? content.length : lineEnd);
  const headingMatch = line.match(/^\s{0,3}(#{1,6})\s+/);
  if (headingMatch) {
    return {
      structureKind: 'heading',
      structureLevel: headingMatch[1].length
    };
  }
  return { structureKind: 'paragraph' };
}

/**
 * Parses Markdown content and returns AlgoLoc's internal entries.
 *
 * @param {string} content
 * @returns {Array<Object>}
 */
export function parseMdContent(content) {
  const spans = extractMdSpans(content);
  return spans.map((s, i) => {
    const structureMeta = structureFromMdOffset(content, s.start);
    return {
      msgid: s.text,
      msgstr: '',
      isHeader: false,
      importFuzzy: false,
      comments: [],
      unitIndex: i + 1,
      structureKind: structureMeta.structureKind,
      structureLevel: structureMeta.structureLevel,
      _mdStart: s.start,
      _mdEnd: s.end,
      sentenceSegments: [{
        original: s.text,
        translation: '',
        wordCountOriginal: countWords(s.text),
        wordCountTranslation: 0,
        isTranslated: false
      }]
    };
  });
}

/**
 * Reconstructs Markdown from the internal state array. The original
 * content must be passed in so that translations can be substituted
 * back at the recorded byte offsets, preserving all surrounding markup.
 *
 * If no original content is given, returns the translations joined
 * with blank lines (a fallback that loses structure).
 *
 * @param {Array<Object>} entries
 * @param {string} [originalContent]
 * @returns {string}
 */
export function reconstructMd(entries, originalContent) {
  if (entries.length === 0) return originalContent || '';
  if (!originalContent) {
    return entries
      .filter(e => !e.isHeader)
      .map(e => (e.sentenceSegments || []).map(s => s.translation || s.original).join(''))
      .join('\n\n') + '\n';
  }

  // Sort entries by _mdStart descending so substitutions don't shift
  // the offsets of unprocessed entries.
  const sorted = entries
    .filter(e => !e.isHeader && typeof e._mdStart === 'number')
    .slice()
    .sort((a, b) => b._mdStart - a._mdStart);

  let result = originalContent;
  for (const entry of sorted) {
    // Preserve leading/trailing spaces in translations — spans abutting
    // inline `code` often need them (e.g. "Inline " + "`code`" + " and …").
    const segs = entry.sentenceSegments || [];
    const hasTranslation = segs.some((s) => String(s.translation || '').trim() !== '');
    if (!hasTranslation) continue;
    const translation = joinSegmentTranslationsForExport(segs);
    if (translation.trim() === '') continue; // leave truly empty / whitespace-only as source
    result = result.substring(0, entry._mdStart) + translation + result.substring(entry._mdEnd);
  }
  return result;
}
