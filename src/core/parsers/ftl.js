// src/core/parsers/ftl.js
// Mozilla Fluent (.ftl) parser with exact span-based in-place reconstruction.
// Supports messages, `.attribute` sub-keys, multiline indented patterns, comments,
// and skips `-term` definitions (leaving them untouched verbatim).
import { countWords } from '../utils/text.js';
import { joinSegmentTranslationsForExport } from '../segmentation.js';
import { stripBom } from '../utils/xml.js';

/**
 * Parses a Mozilla Fluent `.ftl` file.
 * @param {string} content
 * @returns {Array<Object>}
 */
export function parseFtlContent(content) {
  const src = stripBom(content);
  const lines = src.split('\n');
  const entries = [];
  let currentMsgId = '';
  let pendingComment = '';
  let offset = 0;

  for (let i = 0; i < lines.length; i++) {
    const rawLine = lines[i];
    const lineStart = offset;
    const hasCr = rawLine.endsWith('\r');
    const line = hasCr ? rawLine.slice(0, -1) : rawLine;
    offset += rawLine.length + 1;

    const trimmed = line.trim();
    if (!trimmed) {
      pendingComment = '';
      continue;
    }
    if (trimmed.startsWith('#')) {
      pendingComment = trimmed.replace(/^#+\s*/, '').trim();
      continue;
    }

    // Skip term definitions (`-brand = Firefox`) — left untouched on export
    if (/^-[a-zA-Z][\w-]*\s*=/.test(line)) {
      currentMsgId = '';
      pendingComment = '';
      continue;
    }

    // Top-level message: `hello-world = Hello { $user }!`
    const msgMatch = line.match(/^([a-zA-Z][\w-]*)\s*=(.*)$/);
    // Attribute on current message: `    .aria-label = Save`
    const attrMatch = currentMsgId ? line.match(/^\s+\.([a-zA-Z][\w-]*)\s*=(.*)$/) : null;

    if (!msgMatch && !attrMatch) {
      continue;
    }

    const isAttr = Boolean(attrMatch);
    const id = isAttr ? `${currentMsgId}.${attrMatch[1]}` : msgMatch[1];
    if (!isAttr) currentMsgId = msgMatch[1];

    const afterEq = isAttr ? attrMatch[2] : msgMatch[2];
    const eqEndCol = line.length - afterEq.length;
    const leadWs = afterEq.length - afterEq.trimStart().length;
    const inlineVal = afterEq.trimStart();

    let vStart = lineStart + eqEndCol + leadWs;
    let vEnd = lineStart + line.length;
    let value = inlineVal;
    let isMultiline = false;
    let contIndent = 4;

    // Collect indented continuation lines (excluding `.attr = ...` lines)
    let j = i + 1;
    const contLines = [];
    while (j < lines.length) {
      const nextRaw = lines[j];
      const nextLine = nextRaw.endsWith('\r') ? nextRaw.slice(0, -1) : nextRaw;
      if (!nextLine.trim()) break;
      if (!/^[ \t]+/.test(nextLine)) break;
      if (/^[ \t]+\.[a-zA-Z][\w-]*\s*=/.test(nextLine)) break;
      if (!contLines.length) {
        contIndent = nextLine.length - nextLine.trimStart().length;
        if (!inlineVal) vStart = offset;
      }
      contLines.push(nextLine.slice(contIndent));
      vEnd = offset + nextLine.length;
      offset += nextRaw.length + 1;
      j++;
    }

    if (contLines.length > 0) {
      isMultiline = !inlineVal;
      value = inlineVal
        ? [inlineVal, ...contLines].join('\n')
        : contLines.join('\n');
    }
    i = j - 1;

    if (value.trim()) {
      entries.push({
        msgid: value,
        msgstr: '',
        msgctxt: id,
        isHeader: false,
        importFuzzy: false,
        comments: pendingComment ? [pendingComment] : [],
        _ftlStart: vStart,
        _ftlEnd: vEnd,
        _ftlMultiline: isMultiline,
        _ftlIndent: contIndent,
        _ftlCr: hasCr,
        sentenceSegments: [{
          original: value,
          translation: '',
          wordCountOriginal: countWords(value),
          wordCountTranslation: 0,
          isTranslated: false
        }]
      });
    }
    if (!isAttr) pendingComment = '';
  }

  return entries;
}

/**
 * Reconstructs Mozilla Fluent `.ftl` in place, keeping `-terms`, comments,
 * attributes, and untouched messages byte-identical.
 * @param {Array<Object>} entries
 * @param {string} originalContent
 * @returns {string}
 */
export function reconstructFtl(entries, originalContent) {
  if (!originalContent) return originalContent || '';
  const hasBom = originalContent.charCodeAt(0) === 0xFEFF;
  let result = stripBom(originalContent);

  const sorted = entries
    .filter((e) => !e.isHeader && typeof e._ftlStart === 'number' && typeof e._ftlEnd === 'number')
    .slice()
    .sort((a, b) => b._ftlStart - a._ftlStart);

  for (const entry of sorted) {
    const segs = entry.sentenceSegments || [];
    const hasTranslation = segs.some((s) => String(s.translation || '').trim() !== '');
    if (!hasTranslation) continue;
    const translated = joinSegmentTranslationsForExport(segs);
    const nl = entry._ftlCr ? '\r\n' : '\n';
    const pad = ' '.repeat(entry._ftlIndent || 4);
    const replacement = entry._ftlMultiline || translated.includes('\n')
      ? translated.split(/\r?\n/).map((l, idx) => (idx === 0 && !entry._ftlMultiline ? l : pad + l)).join(nl)
      : translated;
    result = result.slice(0, entry._ftlStart) + replacement + result.slice(entry._ftlEnd);
  }

  return hasBom ? '\uFEFF' + result : result;
}
