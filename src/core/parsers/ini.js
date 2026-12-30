// src/core/parsers/ini.js
// INI / CFG parser with line-level in-place reconstruction.
import { countWords } from '../utils/text.js';
import { joinSegmentTranslationsForExport } from '../segmentation.js';
import { stripBom } from '../utils/xml.js';

/**
 * Parses an `.ini` or `.cfg` file. Preserves `[Section]` headers, `;`/`#`
 * comments (attached as notes), quoting style, BOM, and CRLF.
 * @param {string} content
 * @returns {Array<Object>}
 */
export function parseIniContent(content) {
  const lines = stripBom(content).split('\n');
  const entries = [];
  let section = '';
  let pendingComment = '';

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].replace(/\r$/, '');
    const trimmed = line.trim();
    if (!trimmed) {
      pendingComment = '';
      continue;
    }
    if (trimmed.startsWith(';') || trimmed.startsWith('#')) {
      pendingComment = trimmed.replace(/^[;#]+\s*/, '').trim();
      continue;
    }
    const secMatch = trimmed.match(/^\[([^\]]+)\]$/);
    if (secMatch) {
      section = secMatch[1].trim();
      pendingComment = '';
      continue;
    }

    const eqIdx = line.indexOf('=');
    const colonIdx = line.indexOf(':');
    let sepIdx = -1;
    if (eqIdx !== -1 && colonIdx !== -1) sepIdx = Math.min(eqIdx, colonIdx);
    else if (eqIdx !== -1) sepIdx = eqIdx;
    else if (colonIdx !== -1) sepIdx = colonIdx;
    if (sepIdx === -1) {
      pendingComment = '';
      continue;
    }

    const key = line.slice(0, sepIdx).trim();
    const rawVal = line.slice(sepIdx + 1).trim();
    let value = rawVal;
    let quote = '';
    if (rawVal.startsWith('"') && rawVal.endsWith('"') && rawVal.length >= 2) {
      quote = '"';
      value = rawVal.slice(1, -1).replace(/\\(["\\ntr])/g, (_, ch) => {
        if (ch === 'n') return '\n';
        if (ch === 't') return '\t';
        if (ch === 'r') return '\r';
        return ch;
      });
    } else if (rawVal.startsWith("'") && rawVal.endsWith("'") && rawVal.length >= 2) {
      quote = "'";
      value = rawVal.slice(1, -1);
    }

    if (!key || !value) {
      pendingComment = '';
      continue;
    }

    const fullKey = section ? `${section}.${key}` : key;
    entries.push({
      msgid: value,
      msgstr: '',
      msgctxt: fullKey,
      isHeader: false,
      importFuzzy: false,
      comments: pendingComment ? [pendingComment] : [],
      _iniLineIndex: i,
      _iniSepIdx: sepIdx,
      _iniQuote: quote,
      sentenceSegments: [{
        original: value,
        translation: '',
        wordCountOriginal: countWords(value),
        wordCountTranslation: 0,
        isTranslated: false
      }]
    });
    pendingComment = '';
  }

  return entries;
}

/**
 * Reconstructs INI/CFG in place, preserving sections, comments, spacing,
 * quotes, and untouched keys byte-identical.
 * @param {Array<Object>} entries
 * @param {string} originalContent
 * @returns {string}
 */
export function reconstructIni(entries, originalContent) {
  if (!originalContent) return originalContent || '';
  const hasBom = originalContent.charCodeAt(0) === 0xFEFF;
  const lines = stripBom(originalContent).split('\n');

  for (const entry of entries) {
    if (entry.isHeader || !Number.isInteger(entry._iniLineIndex)) continue;
    const segs = entry.sentenceSegments || [];
    const hasTranslation = segs.some((s) => String(s.translation || '').trim() !== '');
    if (!hasTranslation) continue;

    const rawLine = lines[entry._iniLineIndex];
    if (rawLine == null) continue;
    const cr = rawLine.endsWith('\r') ? '\r' : '';
    const line = cr ? rawLine.slice(0, -1) : rawLine;
    const sepIdx = entry._iniSepIdx;
    const prefix = line.slice(0, sepIdx + 1);
    const afterSep = line.slice(sepIdx + 1);
    const leadWs = afterSep.slice(0, afterSep.length - afterSep.trimStart().length);
    const translated = joinSegmentTranslationsForExport(segs);

    let formatted = translated;
    if (entry._iniQuote === '"') {
      formatted = `"${translated.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\r/g, '\\r').replace(/\n/g, '\\n').replace(/\t/g, '\\t')}"`;
    } else if (entry._iniQuote === "'") {
      formatted = `'${translated}'`;
    }
    lines[entry._iniLineIndex] = prefix + leadWs + formatted + cr;
  }

  const out = lines.join('\n');
  return hasBom ? '\uFEFF' + out : out;
}
