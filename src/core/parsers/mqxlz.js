// src/core/parsers/mqxlz.js
// memoQ compressed bilingual file: supports both raw zlib-deflated XLIFF 1.2
// and ZIP-packaged .mqxlz archives containing a .mqxliff / .xliff document.
import JSZip from 'jszip';
import { parseMqxlfContent, reconstructMqxlf } from './mqxliff.js';

function isZipMagic(arrayBuffer) {
  const bytes = new Uint8Array(arrayBuffer);
  return bytes.length >= 4
    && bytes[0] === 0x50 && bytes[1] === 0x4B
    && (bytes[2] === 0x03 || bytes[2] === 0x05 || bytes[2] === 0x07)
    && (bytes[3] === 0x04 || bytes[3] === 0x06 || bytes[3] === 0x08);
}

/**
 * Decompresses a memoQ .mqxlz buffer (zlib-wrapped or ZIP-packaged) and returns
 * the inner XLIFF string plus container metadata.
 *
 * @param {ArrayBuffer} arrayBuffer
 * @returns {Promise<{ xml: string, isZip: boolean, innerPath: string }>}
 */
async function inflateMqxlf(arrayBuffer) {
  if (isZipMagic(arrayBuffer)) {
    const zip = await JSZip.loadAsync(arrayBuffer);
    let innerPath = '';
    zip.forEach((path, entry) => {
      if (entry.dir || innerPath) return;
      const lower = path.toLowerCase();
      if (lower.endsWith('.mqxliff') || lower.endsWith('.xliff') || lower.endsWith('.xlf')) {
        innerPath = path;
      }
    });
    if (!innerPath) {
      throw new Error('No .mqxliff or .xliff file found inside .mqxlz archive.');
    }
    const xml = await zip.file(innerPath).async('string');
    return { xml, isZip: true, innerPath };
  }

  if (typeof DecompressionStream === 'undefined') {
    throw new Error('DecompressionStream is not available in this environment. .mqxlz needs a modern browser or Node 18+.');
  }
  const blob = new Blob([arrayBuffer]);
  const stream = blob.stream().pipeThrough(new DecompressionStream('deflate'));
  const reader = stream.getReader();
  const chunks = [];
  let received = 0;
  // eslint-disable-next-line no-constant-condition
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    received += value.length;
  }
  const merged = new Uint8Array(received);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.length;
  }
  return { xml: new TextDecoder('utf-8').decode(merged), isZip: false, innerPath: '' };
}

/**
 * Parses the content of a .mqxlz file (raw zlib or ZIP-wrapped).
 * @param {ArrayBuffer} arrayBuffer - The raw bytes of the .mqxlz file.
 * @returns {Promise<{entries: Array<Object>, sourceLang: string, targetLang: string}>}
 */
export async function parseMqxlfzContent(arrayBuffer) {
  if (!(arrayBuffer instanceof ArrayBuffer)) {
    throw new Error('parseMqxlfzContent expects an ArrayBuffer');
  }
  const { xml, isZip, innerPath } = await inflateMqxlf(arrayBuffer);
  const parsed = parseMqxlfContent(xml);
  if (isZip) {
    parsed.entries.forEach((e) => {
      e._mqxlzZip = true;
      e._mqxlzInnerPath = innerPath;
    });
  }
  return parsed;
}

/**
 * Reconstructs a .mqxlz file from the internal state array.
 * Emits ZIP when the source was ZIP-packaged, or raw zlib deflate otherwise.
 * @param {Array<Object>} entries
 * @param {string} sourceLang
 * @param {string} targetLang
 * @returns {Promise<ArrayBuffer>}
 */
export async function reconstructMqxlfz(entries, sourceLang, targetLang, originalXml = '') {
  const xml = reconstructMqxlf(entries, sourceLang, targetLang, originalXml);
  const firstZip = (entries || []).find((e) => e?._mqxlzZip);
  if (firstZip) {
    const zip = new JSZip();
    zip.file(firstZip._mqxlzInnerPath || 'document.mqxliff', xml);
    return await zip.generateAsync({ type: 'arraybuffer' });
  }
  const blob = new Blob([xml]);
  const stream = blob.stream().pipeThrough(new CompressionStream('deflate'));
  const reader = stream.getReader();
  const chunks = [];
  let received = 0;
  // eslint-disable-next-line no-constant-condition
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    received += value.length;
  }
  const merged = new Uint8Array(received);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.length;
  }
  return merged.buffer.slice(merged.byteOffset, merged.byteOffset + merged.byteLength);
}
