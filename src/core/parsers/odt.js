import JSZip from 'jszip';
import { joinSegmentTranslationsForExport } from '../segmentation.js';
import {
  ODF_OFFICE_NS,
  ODF_TEXT_NS,
  applyCanonicalToOdfElement,
  buildOdfTextStyleMap,
  odfElementToCanonical
} from './_odfRuns.js';

function extractTextElements(xmlDoc) {
  const officeBody = xmlDoc.documentElement.getElementsByTagNameNS(ODF_OFFICE_NS, 'body')[0];
  if (!officeBody) return [];
  const officeText = officeBody.getElementsByTagNameNS(ODF_OFFICE_NS, 'text')[0];
  if (!officeText) return [];

  const elements = [];
  const walk = (node, insideTextBlock) => {
    for (let i = 0; i < node.childNodes.length; i++) {
      const child = node.childNodes[i];
      if (child.nodeType !== Node.ELEMENT_NODE) continue;
      const ns = child.namespaceURI || '';
      const isTextBlock = ns === ODF_TEXT_NS && (child.localName === 'p' || child.localName === 'h');
      if (isTextBlock && !insideTextBlock) {
        elements.push(child);
        walk(child, true);
      } else if (ns === ODF_TEXT_NS && child.localName === 'note') {
        walk(child, false);
      } else if (ns === ODF_OFFICE_NS && child.localName === 'annotation') {
        walk(child, false);
      } else if (!insideTextBlock) {
        walk(child, false);
      } else {
        walk(child, true);
      }
    }
  };
  walk(officeText, false);
  return elements;
}

function structureFromOdtElement(element) {
  if (element.localName === 'h') {
    const levelAttr = element.getAttributeNS(ODF_TEXT_NS, 'outline-level')
      || element.getAttribute('text:outline-level')
      || '1';
    const level = parseInt(levelAttr, 10);
    return {
      structureKind: 'heading',
      structureLevel: Number.isFinite(level) && level > 0 ? level : 1
    };
  }
  return { structureKind: 'paragraph' };
}

export function parseOdtContent(arrayBuffer) {
  const zip = new JSZip();
  return zip.loadAsync(arrayBuffer).then(async () => {
    const contentFile = zip.file('content.xml');
    if (!contentFile) {
      throw new Error('Invalid ODT file: content.xml not found.');
    }

    const contentXmlStr = await contentFile.async('string');
    const parser = new DOMParser();
    const xmlDoc = parser.parseFromString(contentXmlStr, 'application/xml');
    const styleMap = buildOdfTextStyleMap(xmlDoc);
    const elements = extractTextElements(xmlDoc);
    const entries = [];
    let unitIndex = 0;

    for (let i = 0; i < elements.length; i++) {
      const fullText = odfElementToCanonical(elements[i], styleMap).trim();
      if (!fullText) continue;

      unitIndex += 1;
      const structureMeta = structureFromOdtElement(elements[i]);

      entries.push({
        msgid: fullText,
        msgstr: '',
        isHeader: false,
        importFuzzy: false,
        comments: [],
        source: 'body',
        unitIndex,
        structureKind: structureMeta.structureKind,
        structureLevel: structureMeta.structureLevel,
        sentenceSegments: [{
          original: fullText,
          translation: '',
          wordCountOriginal: fullText.split(/\s+/).filter(Boolean).length,
          wordCountTranslation: 0,
          isTranslated: false
        }]
      });
    }

    return {
      entries,
      originalXml: contentXmlStr,
      zip,
      elementCount: elements.length
    };
  });
}

export function reconstructOdt(entries, originalXml, zip) {
  const parser = new DOMParser();
  const serializer = new XMLSerializer();
  const bodyEntries = entries.filter(e => !e.source || e.source === 'body');
  const xmlDoc = parser.parseFromString(originalXml, 'application/xml');
  const styleMap = buildOdfTextStyleMap(xmlDoc);
  const elements = extractTextElements(xmlDoc);

  let entryIdx = 0;
  for (let i = 0; i < elements.length; i++) {
    const fullText = odfElementToCanonical(elements[i], styleMap).trim();
    if (!fullText) continue;

    const entry = bodyEntries[entryIdx];
    if (!entry) { entryIdx++; continue; }

    const hasTranslation = (entry.sentenceSegments || []).some((s) => String(s.translation || '').trim() !== '');
    if (hasTranslation) {
      const translatedText = joinSegmentTranslationsForExport(entry.sentenceSegments).trim();
      if (translatedText) {
        applyCanonicalToOdfElement(elements[i], translatedText, xmlDoc);
      }
    }
    entryIdx++;
  }

  zip.file('content.xml', serializer.serializeToString(xmlDoc.documentElement));
  return zip.generateAsync({ type: 'blob' });
}
