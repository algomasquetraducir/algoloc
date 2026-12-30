// src/core/parsers/yaml.js
// Dependency-free YAML i18n parser with exact span-based in-place reconstruction.
// Handles nested indentation maps, quoted/plain/block (| / >) scalars, comments, BOM, CRLF.
import { countWords } from '../utils/text.js';
import { joinSegmentTranslationsForExport } from '../segmentation.js';
import { stripBom } from '../utils/xml.js';

function unescapeDoubleQuotedYaml(raw) {
  return String(raw ?? '').replace(/\\(u[0-9a-fA-F]{4}|[ntr"'\\])/g, (_, seq) => {
    if (seq.startsWith('u') && seq.length === 5) return String.fromCharCode(parseInt(seq.slice(1), 16));
    if (seq === 'n') return '\n';
    if (seq === 't') return '\t';
    if (seq === 'r') return '\r';
    return seq;
  });
}

function escapeYamlDoubleQuoted(text) {
  return String(text ?? '')
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/\r/g, '\\r')
    .replace(/\n/g, '\\n')
    .replace(/\t/g, '\\t');
}

function stripInlineComment(valPart) {
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < valPart.length; i++) {
    const ch = valPart[i];
    if (inDouble && ch === '\\') { i++; continue; }
    if (ch === "'" && !inDouble) inSingle = !inSingle;
    else if (ch === '"' && !inSingle) inDouble = !inDouble;
    else if (ch === '#' && !inSingle && !inDouble && (i === 0 || /\s/.test(valPart[i - 1]))) {
      return { value: valPart.slice(0, i).trimEnd(), commentStart: i };
    }
  }
  return { value: valPart.trimEnd(), commentStart: -1 };
}

function needsYamlQuotes(text) {
  return /[:#{}[\],&*!|>'\"%@`\n\r\t]|^\s|\s$|^(?:true|false|null|yes|no|on|off|~)$/i.test(text);
}

/**
 * Parses a YAML localization file (`.yml` / `.yaml`), recording exact source
 * value offsets for comment- and format-preserving export.
 * @param {string} content
 * @returns {Array<Object>}
 */
export function parseYamlContent(content) {
  const src = stripBom(content);
  const lines = src.split('\n');
  const entries = [];
  const pathStack = []; // [{ indent, key }]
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
    if (trimmed === '---' || trimmed === '...') continue;
    if (trimmed.startsWith('#')) {
      pendingComment = trimmed.replace(/^#+\s*/, '').trim();
      continue;
    }
    if (trimmed.startsWith('- ')) continue;

    const indent = line.length - line.trimStart().length;
    const keyMatch = line.match(/^(\s*)(?:"([^"]+)"|'([^']+)'|([^:#\s][^:]*?))\s*:(.*)$/);
    if (!keyMatch) {
      pendingComment = '';
      continue;
    }

    const key = (keyMatch[2] || keyMatch[3] || keyMatch[4] || '').trim();
    const afterColonRaw = keyMatch[5] || '';
    const colonEndCol = line.length - afterColonRaw.length;
    const wsAfter = afterColonRaw.length - afterColonRaw.trimStart().length;
    const valCol = colonEndCol + wsAfter;
    const afterTrim = afterColonRaw.trimStart();

    while (pathStack.length && pathStack[pathStack.length - 1].indent >= indent) {
      pathStack.pop();
    }

    // Mapping parent (empty value or comment only)
    const stripped = stripInlineComment(afterTrim);
    if (!stripped.value) {
      pathStack.push({ indent, key });
      pendingComment = '';
      continue;
    }

    const fullKey = [...pathStack.map((p) => p.key), key].join('.');

    // Block scalar (`|`, `|-`, `>`, `>-`)
    if (/^[|>][+-]?\d*$/.test(stripped.value)) {
      const style = stripped.value[0];
      const blockLines = [];
      const blockStart = offset;
      let blockEnd = offset;
      let j = i + 1;
      let blockIndent = -1;
      while (j < lines.length) {
        const nextRaw = lines[j];
        const nextLine = nextRaw.endsWith('\r') ? nextRaw.slice(0, -1) : nextRaw;
        if (!nextLine.trim()) {
          blockLines.push('');
          blockEnd = offset + nextRaw.length + 1;
          offset += nextRaw.length + 1;
          j++;
          continue;
        }
        const nIndent = nextLine.length - nextLine.trimStart().length;
        if (nIndent <= indent) break;
        if (blockIndent === -1) blockIndent = nIndent;
        blockLines.push(nextLine.slice(blockIndent));
        offset += nextRaw.length + 1;
        blockEnd = offset;
        j++;
      }
      // Trim trailing blank lines from span
      while (blockLines.length && blockLines[blockLines.length - 1] === '') blockLines.pop();
      const value = style === '>' ? blockLines.join(' ').trim() : blockLines.join('\n');
      if (value.trim()) {
        entries.push({
          msgid: value,
          msgstr: '',
          msgctxt: fullKey,
          isHeader: false,
          importFuzzy: false,
          comments: pendingComment ? [pendingComment] : [],
          _yamlStart: blockStart,
          _yamlEnd: blockEnd - (hasCr ? 2 : 1),
          _yamlQuote: 'block',
          _yamlIndent: blockIndent > 0 ? blockIndent : indent + 2,
          _yamlCr: hasCr,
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
      i = j - 1;
      continue;
    }

    // Inline scalar (double-quoted, single-quoted, or plain)
    let value = stripped.value;
    let quote = 'plain';
    let vStart = lineStart + valCol;
    let vEnd = lineStart + valCol + stripped.value.length;

    if (value.startsWith('"') && value.endsWith('"') && value.length >= 2) {
      quote = 'double';
      vStart += 1;
      vEnd -= 1;
      value = unescapeDoubleQuotedYaml(value.slice(1, -1));
    } else if (value.startsWith("'") && value.endsWith("'") && value.length >= 2) {
      quote = 'single';
      vStart += 1;
      vEnd -= 1;
      value = value.slice(1, -1).replace(/''/g, "'");
    } else {
      // Skip booleans, null, numbers, anchors, aliases
      if (/^(?:true|false|null|~|[-+]?\d+(?:\.\d+)?|[&*]\S+)$/i.test(value)) {
        pendingComment = '';
        continue;
      }
    }

    if (value.trim()) {
      entries.push({
        msgid: value,
        msgstr: '',
        msgctxt: fullKey,
        isHeader: false,
        importFuzzy: false,
        comments: pendingComment ? [pendingComment] : [],
        _yamlStart: vStart,
        _yamlEnd: vEnd,
        _yamlQuote: quote,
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
  }

  return entries;
}

/**
 * Reconstructs YAML in place using descending value span offsets so comments,
 * key order, anchors, and untouched lines stay byte-identical.
 * @param {Array<Object>} entries
 * @param {string} originalContent
 * @returns {string}
 */
export function reconstructYaml(entries, originalContent) {
  if (!originalContent) return originalContent || '';
  const hasBom = originalContent.charCodeAt(0) === 0xFEFF;
  let result = stripBom(originalContent);

  const sorted = entries
    .filter((e) => !e.isHeader && typeof e._yamlStart === 'number' && typeof e._yamlEnd === 'number')
    .slice()
    .sort((a, b) => b._yamlStart - a._yamlStart);

  for (const entry of sorted) {
    const segs = entry.sentenceSegments || [];
    const hasTranslation = segs.some((s) => String(s.translation || '').trim() !== '');
    if (!hasTranslation) continue;
    const translated = joinSegmentTranslationsForExport(segs);

    let replacement;
    if (entry._yamlQuote === 'double') {
      replacement = escapeYamlDoubleQuoted(translated);
    } else if (entry._yamlQuote === 'single') {
      replacement = translated.replace(/'/g, "''");
    } else if (entry._yamlQuote === 'block') {
      const pad = ' '.repeat(entry._yamlIndent || 2);
      const nl = entry._yamlCr ? '\r\n' : '\n';
      replacement = translated.split(/\r?\n/).map((l) => (l ? pad + l : '')).join(nl);
      result = result.slice(0, entry._yamlStart) + replacement + result.slice(Math.max(entry._yamlStart, entry._yamlEnd));
      continue;
    } else {
      replacement = needsYamlQuotes(translated) ? `"${escapeYamlDoubleQuoted(translated)}"` : translated;
    }
    result = result.slice(0, entry._yamlStart) + replacement + result.slice(entry._yamlEnd);
  }

  return hasBom ? '\uFEFF' + result : result;
}
