import { countWords } from '../utils/text.js';
import { joinSegmentTranslationsForExport } from '../segmentation.js';
import { stripBom } from '../utils/xml.js';

/**
 * Returns true when `s` ends with an odd number of consecutive backslashes
 * (i.e. a real Java `.properties` line continuation, not an escaped `\\`).
 * @param {string} s
 * @returns {boolean}
 */
function hasTrailingContinuation(s) {
  let count = 0;
  for (let i = s.length - 1; i >= 0 && s[i] === '\\'; i--) {
    count += 1;
  }
  return count % 2 === 1;
}

/**
 * Single-pass unescape for Java `.properties` values.
 * @param {string} raw
 * @returns {string}
 */
function unescapePropertiesValue(raw) {
  return String(raw ?? '').replace(/\\(u[0-9a-fA-F]{4}|[nrt"'\\])/g, (_, seq) => {
    if (seq.startsWith('u') && seq.length === 5) {
      return String.fromCharCode(parseInt(seq.slice(1), 16));
    }
    if (seq === 'n') return '\n';
    if (seq === 'r') return '\r';
    if (seq === 't') return '\t';
    if (seq === '\\') return '\\';
    if (seq === '"') return '"';
    if (seq === "'") return "'";
    return seq;
  });
}

function escapePropertiesValue(val) {
  return String(val ?? '')
    .replace(/\\/g, '\\\\')
    .replace(/\n/g, '\\n')
    .replace(/\r/g, '\\r')
    .replace(/\t/g, '\\t');
}

export function parsePropertiesContent(content) {
  const entries = [];
  const lines = stripBom(content).split(/\r?\n/);

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (line === '' || line.startsWith('#') || line.startsWith('!')) continue;

    const eqIdx = line.indexOf('=');
    const colonIdx = line.indexOf(':');

    let sepIdx = -1;
    if (eqIdx !== -1 && colonIdx !== -1) {
      sepIdx = Math.min(eqIdx, colonIdx);
    } else if (eqIdx !== -1) {
      sepIdx = eqIdx;
    } else if (colonIdx !== -1) {
      sepIdx = colonIdx;
    }

    if (sepIdx === -1) continue;

    const key = line.slice(0, sepIdx).trim();
    let val = line.slice(sepIdx + 1).trim();

    while (hasTrailingContinuation(val) && i + 1 < lines.length) {
      const nextLine = lines[i + 1].trim();
      val = val.slice(0, -1) + nextLine;
      i++;
    }

    val = unescapePropertiesValue(val);

    entries.push({
      msgid: val,
      msgstr: '',
      msgctxt: key,
      isHeader: false,
      importFuzzy: false,
      comments: [],
      sentenceSegments: [{
        original: val,
        translation: '',
        wordCountOriginal: countWords(val),
        wordCountTranslation: 0,
        isTranslated: false
      }]
    });
  }

  return entries;
}

export function reconstructProperties(entries) {
  let output = '';
  entries.forEach(entry => {
    if (entry.isHeader) return;
    const key = entry.msgctxt || '';
    const segs = entry.sentenceSegments || [];
    const hasTranslation = segs.some(s => String(s.translation || '').trim() !== '');
    const val = hasTranslation ? joinSegmentTranslationsForExport(segs) : (entry.msgid ?? '');
    output += `${key}=${escapePropertiesValue(val)}\n`;
  });
  return output;
}
