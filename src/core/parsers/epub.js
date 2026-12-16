// src/core/parsers/epub.js
// EPUB e-book parser: a ZIP-packaged collection of XHTML files.
//
// Each XHTML file in the EPUB is parsed with the existing HTML parser,
// which gives us translatable text nodes and translatable attributes.
// The EPUB parser combines entries from all XHTML files into one list,
// tagged with the source file path so the reconstructor can route
// each translation back to the right file.
//
// On save: each XHTML file is reconstructed with the matching
// translations, and a new EPUB ZIP is built with the same layout
// (mimetype first and stored, OPF/NCX/CSS/images passed through
// unchanged).
import JSZip from 'jszip';
import { countWords } from '../utils/text.js';
import { parseHtmlProject, reconstructHtml } from './html.js';

/**
 * Parses an EPUB file (ArrayBuffer) and returns the combined entries
 * plus the metadata needed for round-tripping.
 *
 * @param {ArrayBuffer} arrayBuffer - The raw bytes of the .epub file.
 * @returns {Promise<{
 *   entries: Array<Object>,
 *   zip: any,             // the JSZip instance (carried in state for save)
 *   xhtmlMap: Array<{file: string, htmlNodeMap: Array, doc: Document}>,
 *   files: Array<string>, // the XHTML file paths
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

  // Find all XHTML / HTML files in the EPUB.
  const allFileNames = [];
  zip.forEach((relativePath, zipEntry) => {
    if (zipEntry.dir) return;
    const lower = relativePath.toLowerCase();
    if (lower.endsWith('.xhtml') || lower.endsWith('.html') || lower.endsWith('.htm')) {
      allFileNames.push(relativePath);
    }
  });
  allFileNames.sort();

  for (const filename of allFileNames) {
    const content = await zip.file(filename).async('string');
    const { entries: fileEntries, htmlNodeMap, doc } = parseHtmlProject(content);
    if (fileEntries.length === 0) continue;
    files.push(filename);
    xhtmlMap.push({ file: filename, htmlNodeMap, doc });
    for (const e of fileEntries) {
      // Tag each entry with the source file path so the reconstructor
      // can find it back.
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
 * Reconstructs an EPUB file from the internal state array. Each
 * XHTML file is reconstructed using the existing HTML parser, and
 * a new ZIP is built preserving the original layout.
 *
 * @param {Array<Object>} entries - All entries (from every XHTML file).
 * @param {Array<Object>} xhtmlMap - The per-file DOM state.
 * @param {any} zip - The original JSZip instance.
 * @param {Array<string>} files - The XHTML file paths.
 * @returns {Promise<Blob>} A new EPUB file as a Blob.
 */
export async function reconstructEpub(entries, xhtmlMap, zip, files) {
  if (!zip) {
    throw new Error('reconstructEpub requires the original JSZip instance');
  }
  const newZip = new JSZip();

  // 1. Copy all non-XHTML files from the original ZIP, preserving
  //    order. We walk the original ZIP and skip the XHTML files
  //    we'll regenerate below.
  const xhtmlSet = new Set(files);
  const allOriginalFiles = [];
  zip.forEach((relativePath, zipEntry) => {
    if (zipEntry.dir) return;
    allOriginalFiles.push({ relativePath, zipEntry });
  });

  // Preserve original ordering.
  for (const { relativePath, zipEntry } of allOriginalFiles) {
    if (xhtmlSet.has(relativePath)) continue;
    // Pass through unchanged.
    const data = await zipEntry.async('uint8array');
    newZip.file(relativePath, data);
  }

  // 2. For each XHTML file, slice the entries belonging to it and
  //    reconstruct, then add to the new ZIP.
  for (let i = 0; i < xhtmlMap.length; i++) {
    const { file, htmlNodeMap, doc } = xhtmlMap[i];
    const fileEntries = entries.filter(e => e._epubFile === file);
    const xhtml = reconstructHtml(fileEntries, htmlNodeMap, doc);
    if (xhtml == null) continue;
    newZip.file(file, xhtml);
  }

  return await newZip.generateAsync({ type: 'blob' });
}
