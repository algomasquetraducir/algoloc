import { countWords } from '../utils/text.js';

export function parsePropertiesContent(content) {
  const entries = [];
  const lines = content.split(/\r?\n/);

  for (let i = 0; i < lines.length; i++) {
    let line = lines[i].trim();
    if (line === '' || line.startsWith('#') || line.startsWith('!')) continue;

    const eqIdx = line.indexOf('=');
    const colonIdx = line.indexOf(':');

    let sepIdx = -1;
    let sepType = '';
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

    while (val.endsWith('\\') && i + 1 < lines.length) {
      const nextLine = lines[i + 1].trim();
      val = val.slice(0, -1) + nextLine;
      i++;
    }

    val = val.replace(/\\([nrt])/g, (_, ch) => {
      if (ch === 'n') return '\n';
      if (ch === 'r') return '\r';
      if (ch === 't') return '\t';
      return ch;
    });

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

function escapePropertiesValue(val) {
  let s = String(val);
  s = s.replace(/\\(?!.)/g, '\\\\');
  s = s.replace(/\n/g, '\\n');
  s = s.replace(/\r/g, '\\r');
  s = s.replace(/\t/g, '\\t');
  return s;
}

export function reconstructProperties(entries) {
  let output = '';
  entries.forEach(entry => {
    if (entry.isHeader) return;
    const key = entry.msgctxt || '';
    const val = (entry.sentenceSegments || []).map(s => s.translation || s.original).join(' ');
    output += `${key}=${escapePropertiesValue(val)}\n`;
  });
  return output;
}
