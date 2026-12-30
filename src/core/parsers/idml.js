// src/core/parsers/idml.js
// Adobe InDesign Markup Language (.idml) parser.
// Supports both legacy plain-XML IDML strings and real ZIP-packaged InDesign
// .idml archives (Stories/Story_*.xml with mimetype stored first/uncompressed).
import JSZip from 'jszip';
import { countWords } from '../utils/text.js';
import { joinSegmentTranslationsForExport } from '../segmentation.js';
import { escapeXmlText, stripBom } from '../utils/xml.js';

function isZipMagic(input) {
  if (!(input instanceof ArrayBuffer) && !ArrayBuffer.isView(input)) return false;
  const bytes = input instanceof ArrayBuffer ? new Uint8Array(input) : new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
  return bytes.length >= 4
    && bytes[0] === 0x50 && bytes[1] === 0x4B
    && (bytes[2] === 0x03 || bytes[2] === 0x05 || bytes[2] === 0x07)
    && (bytes[3] === 0x04 || bytes[3] === 0x06 || bytes[3] === 0x08);
}

function findEnclosingStoryId(el) {
  let parent = el.parentNode;
  while (parent) {
    if (parent.nodeType === 1 && (parent.localName === 'Story' || parent.tagName === 'Story')) {
      return parent.getAttribute('Self') || '';
    }
    parent = parent.parentNode;
  }
  return '';
}

function parseIdmlXmlString(rawXml, sourceFile = '') {
  const content = stripBom(rawXml);
  const parser = new DOMParser();
  const xmlDoc = parser.parseFromString(content, 'application/xml');
  const contentElements = xmlDoc.getElementsByTagName('Content');
  const entries = [];
  const storyCounters = new Map();

  for (let i = 0; i < contentElements.length; i++) {
    const el = contentElements[i];
    const text = (el.textContent || '').trim();
    if (!text) continue;

    const storyId = findEnclosingStoryId(el);
    const storyIndex = storyCounters.get(storyId) || 0;
    storyCounters.set(storyId, storyIndex + 1);

    const msgctxt = storyId ? `${storyId}::${storyIndex}` : String(storyIndex);

    entries.push({
      msgid: text,
      msgstr: '',
      msgctxt,
      isHeader: false,
      importFuzzy: false,
      comments: storyId ? [`story: ${storyId}`] : [],
      _idmlStoryId: storyId,
      _idmlStoryIndex: storyIndex,
      ...(sourceFile ? { _idmlFile: sourceFile } : {}),
      sentenceSegments: [{
        original: text,
        translation: '',
        wordCountOriginal: countWords(text),
        wordCountTranslation: 0,
        isTranslated: false
      }]
    });
  }

  return entries;
}

/**
 * Parses an IDML document — either a plain-XML string (sync array return for
 * backward compatibility) or a ZIP-packaged ArrayBuffer (returns Promise<Array>).
 *
 * @param {string|ArrayBuffer|Uint8Array} content
 * @returns {Array<Object>|Promise<Array<Object>>}
 */
export function parseIdmlContent(content) {
  if (isZipMagic(content)) {
    return parseIdmlZip(content);
  }
  return parseIdmlXmlString(String(content ?? ''));
}

async function parseIdmlZip(arrayBuffer) {
  const zip = await JSZip.loadAsync(arrayBuffer);
  const storyPaths = [];
  zip.forEach((path, entry) => {
    if (!entry.dir && /^Stories\/.*\.xml$/i.test(path)) {
      storyPaths.push(path);
    }
  });
  storyPaths.sort();

  const entries = [];
  for (const path of storyPaths) {
    const xml = await zip.file(path).async('string');
    entries.push(...parseIdmlXmlString(xml, path));
  }
  return entries;
}

/**
 * Reconstructs plain-XML IDML by substituting translations at exact
 * `(storyId, nonEmptyContentIndex)` positions in descending order.
 *
 * @param {Array<Object>} entries
 * @param {string} originalContent
 * @returns {string}
 */
export function reconstructIdml(entries, originalContent) {
  if (!originalContent) return originalContent || '';
  if (entries.length === 0) return originalContent;

  const hasBom = originalContent.charCodeAt(0) === 0xFEFF;
  const sourceXml = stripBom(originalContent);

  const translationByKey = new Map();
  for (const e of entries) {
    if (e.isHeader) continue;
    const key = e._idmlStoryId ? `${e._idmlStoryId}|${e._idmlStoryIndex}` : `||${e._idmlStoryIndex}`;
    const hasTranslation = (e.sentenceSegments || []).some((s) => String(s.translation || '').trim() !== '');
    if (!hasTranslation) continue;
    const translation = joinSegmentTranslationsForExport(e.sentenceSegments || []).trim();
    if (translation) translationByKey.set(key, translation);
  }

  const substitutions = [];
  const contentRegex = /<Content(?:\s[^>]*)?>([\s\S]*?)<\/Content>/g;
  let match;
  const storyIndexCounters = new Map();

  while ((match = contentRegex.exec(sourceXml)) !== null) {
    const fullMatch = match[0];
    const innerText = match[1];
    const start = match.index;
    const end = start + fullMatch.length;
    const storyId = findStoryAtPosition(sourceXml, start);

    const trimmedInner = innerText.trim();
    if (!trimmedInner) continue;

    const counter = storyIndexCounters.get(storyId) || 0;
    storyIndexCounters.set(storyId, counter + 1);

    const key = storyId ? `${storyId}|${counter}` : `||${counter}`;
    const translation = translationByKey.get(key);
    if (translation && translation !== trimmedInner) {
      const openTagEnd = fullMatch.indexOf('>') + 1;
      const closeTagStart = fullMatch.lastIndexOf('<');
      const leading = fullMatch.substring(0, openTagEnd);
      const trailing = fullMatch.substring(closeTagStart);
      const newFull = leading + escapeXmlText(translation) + trailing;
      substitutions.push({ start, end, newFull });
    }
  }

  substitutions.sort((a, b) => b.start - a.start);
  let result = sourceXml;
  for (const sub of substitutions) {
    result = result.substring(0, sub.start) + sub.newFull + result.substring(sub.end);
  }
  return hasBom ? '\uFEFF' + result : result;
}

/**
 * Reconstructs a ZIP-packaged InDesign `.idml` archive in place.
 * @param {Array<Object>} entries
 * @param {ArrayBuffer|Uint8Array} originalBuffer
 * @returns {Promise<Blob>}
 */
export async function reconstructIdmlZip(entries, originalBuffer) {
  const zip = await JSZip.loadAsync(originalBuffer);
  const newZip = new JSZip();

  const mimetype = zip.file('mimetype');
  if (mimetype) {
    newZip.file('mimetype', await mimetype.async('uint8array'), { compression: 'STORE' });
  }

  const byFile = new Map();
  for (const entry of entries || []) {
    if (!entry?._idmlFile) continue;
    if (!byFile.has(entry._idmlFile)) byFile.set(entry._idmlFile, []);
    byFile.get(entry._idmlFile).push(entry);
  }

  const files = [];
  zip.forEach((path, entry) => {
    if (entry.dir || path === 'mimetype') return;
    files.push({ path, entry });
  });

  for (const { path, entry } of files) {
    if (byFile.has(path)) {
      const xml = await entry.async('string');
      newZip.file(path, reconstructIdml(byFile.get(path), xml));
    } else {
      newZip.file(path, await entry.async('uint8array'));
    }
  }

  return await newZip.generateAsync({ type: 'blob' });
}

function findStoryAtPosition(xml, pos) {
  const storyOpenRegex = /<Story(?:\s[^>]*?)?\s+Self="([^"]*)"/g;
  let lastOpen = null;
  let match;
  while ((match = storyOpenRegex.exec(xml)) !== null) {
    if (match.index >= pos) break;
    lastOpen = match;
  }
  if (!lastOpen) return '';
  const afterOpen = xml.substring(lastOpen.index, pos);
  if (afterOpen.includes('</Story>')) return '';
  return lastOpen[1] || '';
}
