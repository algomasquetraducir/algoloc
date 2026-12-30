// src/core/parsers/lng.js
// Game `.lng` parser supporting both:
//   1. Open Surge / Open Sonic quoted style:  KEY_NAME   "Quoted value" (with // comments)
//   2. Classic INI-style key=value .lng files
import { countWords } from '../utils/text.js';
import { joinSegmentTranslationsForExport } from '../segmentation.js';
import { stripBom } from '../utils/xml.js';
import { parseIniContent, reconstructIni } from './ini.js';

function unescapeLngString(raw) {
  return String(raw ?? '').replace(/\\([ntr"\\])/g, (_, ch) => {
    if (ch === 'n') return '\n';
    if (ch === 't') return '\t';
    if (ch === 'r') return '\r';
    return ch;
  });
}

function escapeLngString(text) {
  return String(text ?? '')
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/\r/g, '\\r')
    .replace(/\n/g, '\\n')
    .replace(/\t/g, '\\t');
}

function isQuotedLngFormat(content) {
  const lines = stripBom(content).split(/\r?\n/);
  let quotedCount = 0;
  let kvCount = 0;
  for (const raw of lines) {
    const t = raw.trim();
    if (!t || t.startsWith('//') || t.startsWith(';') || t.startsWith('#')) continue;
    if (/^[A-Za-z_][A-Za-z0-9_.-]*\s+"(?:\\.|[^"\\])*"\s*$/.test(t)) quotedCount++;
    else if (/^[A-Za-z_][A-Za-z0-9_.-]*\s*=/.test(t)) kvCount++;
  }
  return quotedCount > 0 && quotedCount >= kvCount;
}

/**
 * Parses a game `.lng` file (auto-detecting Open Surge quoted `KEY "value"` or INI `key=value`).
 * @param {string} content
 * @returns {Array<Object>}
 */
export function parseLngContent(content) {
  if (!isQuotedLngFormat(content)) {
    return parseIniContent(content).map((e) => ({ ...e, _lngMode: 'ini' }));
  }

  const lines = stripBom(content).split('\n');
  const entries = [];
  let sectionComment = '';
  let lastLineComment = '';

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].replace(/\r$/, '');
    const trimmed = line.trim();
    if (!trimmed) {
      lastLineComment = '';
      continue;
    }
    if (trimmed.startsWith('//')) {
      const body = trimmed.slice(2).trim();
      if (body && !/^-+$/.test(body)) {
        lastLineComment = body;
        if (!entries.length || !lines[i - 1]?.trim()) {
          sectionComment = body;
        }
      }
      continue;
    }

    const match = line.match(/^(\s*([A-Za-z_][A-Za-z0-9_.-]*)\s+)"((?:\\.|[^"\\])*)"(\s*)$/);
    if (!match) {
      lastLineComment = '';
      continue;
    }

    const prefix = match[1];
    const key = match[2];
    const rawValue = match[3];
    const suffix = match[4];
    const value = unescapeLngString(rawValue);
    if (!value) continue;

    const note = lastLineComment && lastLineComment !== sectionComment
      ? lastLineComment
      : (sectionComment || '');

    entries.push({
      msgid: value,
      msgstr: '',
      msgctxt: key,
      isHeader: false,
      importFuzzy: false,
      comments: note ? [note] : [],
      _lngMode: 'quoted',
      _lngLineIndex: i,
      _lngPrefix: prefix,
      _lngSuffix: suffix,
      sentenceSegments: [{
        original: value,
        translation: '',
        wordCountOriginal: countWords(value),
        wordCountTranslation: 0,
        isTranslated: false
      }]
    });
    lastLineComment = '';
  }

  return entries;
}

/**
 * Reconstructs a `.lng` file preserving exact column alignment, `//` comments,
 * CRLF endings, BOM, and untouched keys byte-identical.
 * @param {Array<Object>} entries
 * @param {string} originalContent
 * @returns {string}
 */
export function reconstructLng(entries, originalContent) {
  if (!originalContent) return originalContent || '';
  if (entries.some((e) => e?._lngMode === 'ini')) {
    return reconstructIni(entries, originalContent);
  }

  const hasBom = originalContent.charCodeAt(0) === 0xFEFF;
  const lines = stripBom(originalContent).split('\n');

  for (const entry of entries) {
    if (entry.isHeader || !Number.isInteger(entry._lngLineIndex)) continue;
    const segs = entry.sentenceSegments || [];
    const hasTranslation = segs.some((s) => String(s.translation || '').trim() !== '');
    if (!hasTranslation) continue;

    const rawLine = lines[entry._lngLineIndex];
    if (rawLine == null) continue;
    const cr = rawLine.endsWith('\r') ? '\r' : '';
    const translated = joinSegmentTranslationsForExport(segs);
    lines[entry._lngLineIndex] = `${entry._lngPrefix}"${escapeLngString(translated)}"${entry._lngSuffix || ''}${cr}`;
  }

  const out = lines.join('\n');
  return hasBom ? '\uFEFF' + out : out;
}
