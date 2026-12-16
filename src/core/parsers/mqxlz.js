// src/core/parsers/mqxlz.js
// memoQ compressed bilingual file: a zlib-deflated XLIFF 1.2 + mq: namespace.
// The bytes are decompressed transparently before dispatching to the
// standard XLIFF parser.
import { parseMqxlfContent, reconstructMqxlf } from './mqxliff.js';

/**
 * Decompresses a memoQ .mqxlz buffer (zlib-wrapped) and returns the
 * inner XLIFF string.
 *
 * Uses the platform's DecompressionStream (available in all modern
 * browsers and Node 18+). Returns a Promise<string>.
 *
 * @param {ArrayBuffer} arrayBuffer
 * @returns {Promise<string>}
 */
async function inflateMqxlf(arrayBuffer) {
  if (typeof DecompressionStream === 'undefined') {
    throw new Error('DecompressionStream is not available in this environment. .mqxlz needs a modern browser or Node 18+.');
  }
  const blob = new Blob([arrayBuffer]);
  const stream = blob.stream().pipeThrough(new DecompressionStream('deflate'));
  const reader = stream.getReader();
  const chunks = [];
  let received = 0;
  // Read all chunks
  // eslint-disable-next-line no-constant-condition
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    received += value.length;
  }
  // Decode as UTF-8.
  const merged = new Uint8Array(received);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.length;
  }
  return new TextDecoder('utf-8').decode(merged);
}

/**
 * Parses the content of a .mqxlz file and converts it into AlgoLoc's
 * internal state array. The ArrayBuffer is first zlib-inflated, then
 * the resulting XLIFF string is parsed by the standard XLIFF base.
 *
 * @param {ArrayBuffer} arrayBuffer - The raw bytes of the .mqxlz file.
 * @returns {Promise<{entries: Array<Object>, sourceLang: string, targetLang: string}>}
 */
export async function parseMqxlfzContent(arrayBuffer) {
  if (!(arrayBuffer instanceof ArrayBuffer)) {
    throw new Error('parseMqxlfzContent expects an ArrayBuffer');
  }
  const xml = await inflateMqxlf(arrayBuffer);
  return parseMqxlfContent(xml);
}

/**
 * Reconstructs the string content of a .mqxlz file from the internal
 * state array. Builds the XLIFF, then zlib-deflates the result.
 *
 * @param {Array<Object>} entries - The array of translation objects.
 * @param {string} sourceLang - The source language code.
 * @param {string} targetLang - The target language code.
 * @returns {Promise<ArrayBuffer>} The fully reconstructed .mqxlz bytes.
 */
export async function reconstructMqxlfz(entries, sourceLang, targetLang) {
  const xml = reconstructMqxlf(entries, sourceLang, targetLang);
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
