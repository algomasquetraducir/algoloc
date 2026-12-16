// src/core/parsers/mo.js
import { countWords } from '../utils/text.js';

const MAGIC_LE = 0x950412de;
const MAGIC_BE = 0xde120495;

/**
 * Parses a gettext .mo (Machine Object) binary file and converts it
 * into AlgoLoc's internal state array.
 *
 * Supports both little-endian and big-endian MO files. The empty
 * msgid is treated as the header and excluded from the entries.
 * Plural forms (NUL-separated msgid + msgid_plural) become a single
 * entry whose msgstr is the NUL-joined translations.
 *
 * @param {ArrayBuffer} arrayBuffer - The raw bytes of the .mo file.
 * @returns {Array<Object>} An array of translation entries.
 */
export function parseMoContent(arrayBuffer) {
  if (!(arrayBuffer instanceof ArrayBuffer)) {
    throw new Error('parseMoContent expects an ArrayBuffer');
  }

  const view = new DataView(arrayBuffer);
  const magic = view.getUint32(0, true);
  let little = true;
  if (magic === MAGIC_LE) {
    little = true;
  } else if (magic === MAGIC_BE) {
    little = false;
  } else {
    throw new Error(`Not a valid .mo file: bad magic 0x${magic.toString(16)}`);
  }

  const get32 = (off) => view.getUint32(off, little);
  const revision = get32(4);
  const stringCount = get32(8);
  const origTableOffset = get32(12);
  const transTableOffset = get32(16);
  // const hashSize = get32(20);  // unused; we don't read the hash table

  const getCString = (off) => {
    let end = off;
    const bytes = new Uint8Array(arrayBuffer);
    while (end < bytes.length && bytes[end] !== 0) end++;
    // Decode as UTF-8 (gettext convention); fall back gracefully on bad bytes.
    try {
      return new TextDecoder('utf-8', { fatal: false }).decode(bytes.subarray(off, end));
    } catch {
      return '';
    }
  };

  const entries = [];

  for (let i = 0; i < stringCount; i++) {
    const origEntryOff = origTableOffset + (i * 8);
    const transEntryOff = transTableOffset + (i * 8);
    const origLen = get32(origEntryOff);
    const origOff = get32(origEntryOff + 4);
    const transLen = get32(transEntryOff);
    const transOff = get32(transEntryOff + 4);

    const origStr = getCString(origOff);
    const transStr = getCString(transOff);

    // Empty msgid = header (Content-Type, etc.) — skip.
    if (origStr === '') continue;

    // msgctxt: optional "context\u0004msgid" form
    let msgctxt = '';
    let realOrig = origStr;
    const sepIdx = origStr.indexOf('\u0004');
    if (sepIdx !== -1) {
      msgctxt = origStr.substring(0, sepIdx);
      realOrig = origStr.substring(sepIdx + 1);
    }

    // Plural form: msgid + NUL + msgid_plural. We join them as "\u0000".
    // The translation is the NUL-joined plural forms.
    const isPlural = realOrig.indexOf('\u0000') !== -1;
    const msgidForEntry = isPlural ? realOrig : realOrig;

    entries.push({
      msgid: msgidForEntry,
      msgstr: transStr,
      msgctxt,
      isHeader: false,
      importFuzzy: false,
      comments: [],
      sentenceSegments: [{
        original: msgidForEntry,
        translation: transStr,
        wordCountOriginal: countWords(msgidForEntry),
        wordCountTranslation: countWords(transStr),
        isTranslated: transStr !== '',
        plural: isPlural
      }],
      _revision: revision
    });
  }

  return entries;
}
