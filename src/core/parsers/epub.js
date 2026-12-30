// src/core/parsers/epub.js
// EPUB e-book parser: reads OPF spine order when present, stores mimetype
// first and uncompressed on export, and serializes .xhtml chapters as
// well-formed XML (zero parsererror).
import JSZip from 'jszip';
import { parseHtmlProject, reconstructHtml } from './html.js';

/**
 * Resolves a relative href against an OPF directory path.
 * @param {string} basePath
 * @param {string} href
 * @returns {string}
 */
function resolveEpubPath(basePath, href) {
  const clean = String(href || '').split('#')[0].split('?')[0].replace(/\\/g, '/');
  if (clean.startsWith('/')) return clean.replace(/^\/+/, '');
  const dir = basePath.split('/').slice(0, -1);
  for (const part of clean.split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') dir.pop();
    else dir.push(part);
  }
  return dir.join('/');
}

/**
 * Determines chapter ordering from `META-INF/container.xml` -> OPF `<spine>`,
 * appending any remaining manifest/archive XHTML files afterwards.
 * @param {JSZip} zip
 * @returns {Promise<string[]>}
 */
async function listOrderedXhtmlFiles(zip) {
  const allFound = [];
  zip.forEach((relativePath, zipEntry) => {
    if (zipEntry.dir) return;
    const lower = relativePath.toLowerCase();
    if (lower.endsWith('.xhtml') || lower.endsWith('.html') || lower.endsWith('.htm')) {
      allFound.push(relativePath);
    }
  });
  allFound.sort();
  const foundSet = new Set(allFound);

  const ordered = [];
  const seen = new Set();

  try {
    const containerEntry = zip.file('META-INF/container.xml');
    if (containerEntry) {
      const parser = new DOMParser();
      const containerXml = await containerEntry.async('string');
      const containerDoc = parser.parseFromString(containerXml, 'application/xml');
      const rootfile = containerDoc.getElementsByTagName('rootfile')[0];
      const opfPath = rootfile?.getAttribute('full-path');
      if (opfPath && zip.file(opfPath)) {
        const opfXml = await zip.file(opfPath).async('string');
        const opfDoc = parser.parseFromString(opfXml, 'application/xml');
        const manifestById = new Map();
        const items = opfDoc.getElementsByTagName('item');
        for (let i = 0; i < items.length; i++) {
          const id = items[i].getAttribute('id');
          const href = items[i].getAttribute('href');
          if (id && href) manifestById.set(id, resolveEpubPath(opfPath, href));
        }
        const itemrefs = opfDoc.getElementsByTagName('itemref');
        for (let i = 0; i < itemrefs.length; i++) {
          const idref = itemrefs[i].getAttribute('idref');
          const path = idref ? manifestById.get(idref) : '';
          if (path && foundSet.has(path) && !seen.has(path)) {
            ordered.push(path);
            seen.add(path);
          }
        }
      }
    }
  } catch {
    // Fallback to alphabetical order below if OPF is malformed.
  }

  for (const path of allFound) {
    if (!seen.has(path)) ordered.push(path);
  }
  return ordered;
}

/**
 * Serializes a DOM document as well-formed XHTML when the target file is `.xhtml`.
 * @param {Document} doc
 * @returns {string}
 */
function serializeAsXhtml(doc) {
  const root = doc.documentElement;
  const xml = new XMLSerializer().serializeToString(root);
  let body = xml.replace(/^\s*<\?xml[^?]*\?>\s*/i, '');
  // HTML DOM documents already carry namespaceURI on <html> alongside any literal
  // xmlns attribute, causing XMLSerializer to emit duplicate xmlns="...".
  body = body.replace(/^<html([^>]*)>/i, (_full, attrs) => {
    const deduped = attrs.replace(/\s+xmlns=(["'])[^"']*\1/gi, '');
    return `<html xmlns="http://www.w3.org/1999/xhtml"${deduped}>`;
  });
  return `<?xml version="1.0" encoding="UTF-8"?>\n${body}`;
}

/**
 * Parses an EPUB file (ArrayBuffer) and returns the combined entries
 * plus the metadata needed for round-tripping.
 *
 * @param {ArrayBuffer} arrayBuffer - The raw bytes of the .epub file.
 * @returns {Promise<{
 *   entries: Array<Object>,
 *   zip: any,
 *   xhtmlMap: Array<{file: string, htmlNodeMap: Array, doc: Document}>,
 *   files: Array<string>,
 * }>}
 */
export async function parseEpubContent(arrayBuffer) {
  if (!(arrayBuffer instanceof ArrayBuffer)) {
    throw new Error('parseEpubContent expects an ArrayBuffer');
  }
  const zip = await JSZip.loadAsync(arrayBuffer);
  const xhtmlMap = [];
  const files = [];
  const entries = [];

  const orderedFiles = await listOrderedXhtmlFiles(zip);

  for (const filename of orderedFiles) {
    const content = await zip.file(filename).async('string');
    const { entries: fileEntries, htmlNodeMap, doc } = parseHtmlProject(content);
    if (fileEntries.length === 0) continue;
    files.push(filename);
    xhtmlMap.push({ file: filename, htmlNodeMap, doc });
    for (const e of fileEntries) {
      entries.push({
        ...e,
        _epubFile: filename,
        epubChapter: filename,
        _epubFileIndex: xhtmlMap.length - 1
      });
    }
  }

  return { entries, zip, xhtmlMap, files };
}

/**
 * Reconstructs an EPUB file preserving `mimetype` FIRST and uncompressed (STORE)
 * and emitting well-formed XML for `.xhtml` chapters.
 *
 * @param {Array<Object>} entries
 * @param {Array<Object>} xhtmlMap
 * @param {any} zip
 * @param {Array<string>} files
 * @returns {Promise<Blob>}
 */
export async function reconstructEpub(entries, xhtmlMap, zip, files) {
  if (!zip) {
    throw new Error('reconstructEpub requires the original JSZip instance');
  }
  const newZip = new JSZip();

  // 1. Per EPUB spec, `mimetype` MUST be the first entry and stored uncompressed.
  const mimetypeEntry = zip.file('mimetype');
  if (mimetypeEntry) {
    const mimetypeData = await mimetypeEntry.async('uint8array');
    newZip.file('mimetype', mimetypeData, { compression: 'STORE' });
  }

  // 2. Copy all remaining non-XHTML files in original order.
  const xhtmlSet = new Set(files);
  const allOriginalFiles = [];
  zip.forEach((relativePath, zipEntry) => {
    if (zipEntry.dir || relativePath === 'mimetype') return;
    allOriginalFiles.push({ relativePath, zipEntry });
  });

  for (const { relativePath, zipEntry } of allOriginalFiles) {
    if (xhtmlSet.has(relativePath)) continue;
    const data = await zipEntry.async('uint8array');
    newZip.file(relativePath, data);
  }

  // 3. Reconstruct each chapter; emit well-formed XHTML for .xhtml files.
  for (let i = 0; i < xhtmlMap.length; i++) {
    const { file, htmlNodeMap, doc } = xhtmlMap[i];
    const fileEntries = entries.filter(e => e._epubFile === file);
    const htmlOut = reconstructHtml(fileEntries, htmlNodeMap, doc);
    if (htmlOut == null) continue;
    const isXhtml = file.toLowerCase().endsWith('.xhtml');
    const serialized = isXhtml ? serializeAsXhtml(doc) : htmlOut;
    newZip.file(file, serialized);
  }

  return await newZip.generateAsync({ type: 'blob' });
}
