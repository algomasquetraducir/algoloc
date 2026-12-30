import JSZip from 'jszip';
import { structureFromDocxStyle } from '../utils/entryMeta.js';
import { joinSegmentTranslationsForExport } from '../segmentation.js';
import {
  applyCanonicalToDocxParagraph,
  extractDocxRunsFromParagraph,
  paragraphToCanonical
} from './_officeRuns.js';

const DECLARATION = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';

const DOCX_RELS = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`;

const DOCX_CONTENT_TYPES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
</Types>`;

const WORD_NS = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';

function getParagraphStyleId(paragraph) {
  const pPrList = paragraph.getElementsByTagNameNS(WORD_NS, 'pPr');
  if (!pPrList.length) return undefined;
  const pStyleList = pPrList[0].getElementsByTagNameNS(WORD_NS, 'pStyle');
  if (!pStyleList.length) return undefined;
  const pStyle = pStyleList[0];
  return pStyle.getAttributeNS(WORD_NS, 'val')
    || pStyle.getAttribute('w:val')
    || pStyle.getAttribute('val')
    || undefined;
}

function parseParagraphs(xmlDoc, entries, nodeMap, source) {
  const paragraphs = xmlDoc.getElementsByTagNameNS(WORD_NS, 'p');
  let unitIndex = 0;
  for (let i = 0; i < paragraphs.length; i++) {
    const p = paragraphs[i];
    const fullText = paragraphToCanonical(p, WORD_NS).trim();
    if (!fullText) continue;

    unitIndex += 1;
    const styleMeta = structureFromDocxStyle(getParagraphStyleId(p));
    const runs = extractDocxRunsFromParagraph(p, WORD_NS);

    entries.push({
      msgid: fullText,
      msgstr: '',
      isHeader: false,
      isDocxAuxPart: source !== 'body',
      importFuzzy: false,
      comments: [],
      source,
      unitIndex,
      structureKind: styleMeta.structureKind,
      structureLevel: styleMeta.structureLevel,
      styleName: styleMeta.styleName,
      sentenceSegments: [{
        original: fullText,
        translation: '',
        wordCountOriginal: fullText.split(/\s+/).filter(Boolean).length,
        wordCountTranslation: 0,
        isTranslated: false
      }]
    });
    nodeMap.push({ paragraphIndex: i, textRunCount: runs.length });
  }
}

function serializeXmlWithDecl(serializer, doc) {
  const raw = serializer.serializeToString(doc.documentElement);
  return `${DECLARATION}\n${raw}`;
}

function applyTranslations(entries, nodeMap, xmlDoc, source) {
  const paragraphs = xmlDoc.getElementsByTagNameNS(WORD_NS, 'p');
  let entryIdx = 0;
  for (let i = 0; i < paragraphs.length; i++) {
    const p = paragraphs[i];
    const fullText = paragraphToCanonical(p, WORD_NS).trim();
    if (!fullText) continue;

    const entry = entries[entryIdx];
    if (!entry) { entryIdx++; continue; }

    const hasTranslation = (entry.sentenceSegments || []).some((s) => String(s.translation || '').trim() !== '');
    if (hasTranslation) {
      const translatedText = joinSegmentTranslationsForExport(entry.sentenceSegments).trim();
      if (translatedText) {
        applyCanonicalToDocxParagraph(p, translatedText, WORD_NS, xmlDoc);
      }
    }
    entryIdx++;
  }
}

export function parseDocxContent(arrayBuffer) {
  const zip = new JSZip();
  return zip.loadAsync(arrayBuffer).then(async () => {
    const entries = [];
    const bodyNodeMap = [];
    const headerFooterData = {};
    let docXmlStr;

    const docFile = zip.file('word/document.xml');
    if (docFile) {
      docXmlStr = await docFile.async('string');
      const parser = new DOMParser();
      const xmlDoc = parser.parseFromString(docXmlStr, 'application/xml');
      parseParagraphs(xmlDoc, entries, bodyNodeMap, 'body');
    }

    const relsFile = zip.file('word/_rels/document.xml.rels');
    if (relsFile) {
      const relsXml = await relsFile.async('string');
      const relsParser = new DOMParser();
      const relsDoc = relsParser.parseFromString(relsXml, 'application/xml');
      const relationships = relsDoc.documentElement.getElementsByTagName('Relationship');
      for (const rel of relationships) {
        const type = rel.getAttribute('Type') || '';
        const target = rel.getAttribute('Target') || '';
        const isHeader = type.includes('header');
        const isFooter = type.includes('footer');
        const isFootnote = type.includes('footnotes');
        const isComment = type.includes('comments');
        if (!isHeader && !isFooter && !isFootnote && !isComment) continue;

        const filePath = target.startsWith('/') ? target.slice(1) : 'word/' + target;
        const file = zip.file(filePath);
        if (!file) continue;

        const fileXml = await file.async('string');
        const fileDoc = relsParser.parseFromString(fileXml, 'application/xml');
        const fileNodeMap = [];
        parseParagraphs(fileDoc, entries, fileNodeMap, filePath);
        headerFooterData[filePath] = {
          originalXml: fileXml,
          nodeMap: fileNodeMap
        };
      }
    }

    return {
      entries,
      nodeMap: bodyNodeMap,
      originalXml: docXmlStr || '',
      zip,
      headerFooterData
    };
  });
}

export function reconstructDocx(entries, nodeMap, originalXml, zip, headerFooterData = {}) {
  const parser = new DOMParser();
  const serializer = new XMLSerializer();

  if (originalXml && nodeMap) {
    const bodyEntries = entries.filter(e => !e.source || e.source === 'body');
    const xmlDoc = parser.parseFromString(originalXml, 'application/xml');
    applyTranslations(bodyEntries, nodeMap, xmlDoc, 'body');
    zip.file('word/document.xml', serializeXmlWithDecl(serializer, xmlDoc));
  }

  for (const [filePath, hfData] of Object.entries(headerFooterData)) {
    const hfEntries = entries.filter(e => e.source === filePath);
    const hfXml = hfData.originalXml;
    const hfNodeMap = hfData.nodeMap;
    if (!hfXml || !hfNodeMap) continue;

    const hfDoc = parser.parseFromString(hfXml, 'application/xml');
    applyTranslations(hfEntries, hfNodeMap, hfDoc, filePath);
    zip.file(filePath, serializeXmlWithDecl(serializer, hfDoc));
  }

  return zip.generateAsync({ type: 'blob' });
}
