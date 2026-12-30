import JSZip from 'jszip';
import { countWords } from '../utils/text.js';
import { joinSegmentTranslationsForExport } from '../segmentation.js';
import {
  ODF_TEXT_NS,
  applyCanonicalToOdfElement,
  buildOdfTextStyleMap,
  odfElementToCanonical
} from './_odfRuns.js';

export async function parseOdpContent(arrayBuffer) {
  const zip = new JSZip();
  await zip.loadAsync(arrayBuffer);
  const contentFile = zip.file('content.xml');
  if (!contentFile) throw new Error('Invalid ODP file: content.xml not found.');

  const contentXmlStr = await contentFile.async('string');
  const parser = new DOMParser();
  const xmlDoc = parser.parseFromString(contentXmlStr, 'application/xml');
  const styleMap = buildOdfTextStyleMap(xmlDoc);

  const entries = [];
  let unitIndex = 0;
  const textPs = xmlDoc.documentElement.getElementsByTagNameNS(ODF_TEXT_NS, 'p');
  for (let i = 0; i < textPs.length; i++) {
    const text = odfElementToCanonical(textPs[i], styleMap).trim();
    if (!text) continue;
    unitIndex += 1;
    entries.push({
      msgid: text,
      msgstr: '',
      msgctxt: '',
      isHeader: false,
      importFuzzy: false,
      comments: [],
      unitIndex,
      structureKind: 'paragraph',
      sentenceSegments: [{
        original: text,
        translation: '',
        wordCountOriginal: countWords(text),
        wordCountTranslation: 0,
        isTranslated: false
      }],
      positions: [entries.length]
    });
  }

  return { entries, zip, originalXml: contentXmlStr, xmlDoc };
}

export async function reconstructOdp(entries, originalXml, zip) {
  const parser = new DOMParser();
  const doc = parser.parseFromString(originalXml, 'application/xml');
  const styleMap = buildOdfTextStyleMap(doc);
  const serializer = new XMLSerializer();

  const textPs = doc.documentElement.getElementsByTagNameNS(ODF_TEXT_NS, 'p');
  let entryIdx = 0;
  for (let i = 0; i < textPs.length; i++) {
    const text = odfElementToCanonical(textPs[i], styleMap).trim();
    if (!text) continue;
    if (entryIdx < entries.length) {
      const e = entries[entryIdx];
      const hasTranslation = (e.sentenceSegments || []).some((s) => String(s.translation || '').trim() !== '');
      if (hasTranslation) {
        const translation = joinSegmentTranslationsForExport(e.sentenceSegments).trim();
        if (translation) {
          applyCanonicalToOdfElement(textPs[i], translation, doc);
        }
      }
      entryIdx++;
    } else {
      break;
    }
  }

  const newXml = serializer.serializeToString(doc);
  zip.file('content.xml', newXml);
  return await zip.generateAsync({ type: 'blob' });
}
