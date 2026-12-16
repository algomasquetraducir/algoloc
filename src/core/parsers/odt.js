import JSZip from 'jszip';

const TEXT_NS = 'urn:oasis:names:tc:opendocument:xmlns:text:1.0';
const OFFICE_NS = 'urn:oasis:names:tc:opendocument:xmlns:office:1.0';

function collectTextContent(element) {
  let text = '';
  for (let i = 0; i < element.childNodes.length; i++) {
    const node = element.childNodes[i];
    if (node.nodeType === Node.TEXT_NODE) {
      text += node.textContent;
    } else if (node.nodeType === Node.ELEMENT_NODE) {
      const ns = node.namespaceURI || '';
      if (ns === TEXT_NS && (node.localName === 'span' || node.localName === 'a' || node.localName === 's' || node.localName === 'tab')) {
        text += node.textContent || ' ';
      } else if (node.nodeType === Node.ELEMENT_NODE) {
        text += collectTextContent(node);
      }
    }
  }
  return text;
}

function replaceTextInElement(element, newText) {
  let replaced = false;
  for (let i = 0; i < element.childNodes.length; i++) {
    const node = element.childNodes[i];
    if (node.nodeType === Node.TEXT_NODE) {
      if (!replaced) {
        node.textContent = newText;
        replaced = true;
      } else {
        node.textContent = '';
      }
    } else if (node.nodeType === Node.ELEMENT_NODE) {
      const ns = node.namespaceURI || '';
      if (ns === TEXT_NS && (node.localName === 'span' || node.localName === 'a')) {
        if (!replaced) {
          replaceTextInElement(node, newText);
          replaced = true;
        } else {
          replaceTextInElement(node, '');
        }
      }
    }
  }
}

function extractTextElements(xmlDoc) {
  const officeBody = xmlDoc.documentElement.getElementsByTagNameNS(OFFICE_NS, 'body')[0];
  if (!officeBody) return [];
  const officeText = officeBody.getElementsByTagNameNS(OFFICE_NS, 'text')[0];
  if (!officeText) return [];

  const elements = [];
  for (let i = 0; i < officeText.childNodes.length; i++) {
    const node = officeText.childNodes[i];
    if (node.nodeType !== Node.ELEMENT_NODE) continue;
    const ns = node.namespaceURI || '';
    if (ns !== TEXT_NS) continue;
    if (node.localName !== 'p' && node.localName !== 'h') continue;
    elements.push(node);
  }
  return elements;
}

function structureFromOdtElement(element) {
  if (element.localName === 'h') {
    const levelAttr = element.getAttributeNS(TEXT_NS, 'outline-level')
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
    const elements = extractTextElements(xmlDoc);
    const entries = [];
    let unitIndex = 0;

    for (let i = 0; i < elements.length; i++) {
      const fullText = collectTextContent(elements[i]).trim();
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
  const elements = extractTextElements(xmlDoc);

  let entryIdx = 0;
  for (let i = 0; i < elements.length; i++) {
    const fullText = collectTextContent(elements[i]).trim();
    if (!fullText) continue;

    const entry = bodyEntries[entryIdx];
    if (!entry) { entryIdx++; continue; }

    const translatedText = entry.sentenceSegments.map(s => s.translation).join('').trim();
    if (translatedText) {
      replaceTextInElement(elements[i], translatedText);
    }
    entryIdx++;
  }

  zip.file('content.xml', serializer.serializeToString(xmlDoc.documentElement));
  return zip.generateAsync({ type: 'blob' });
}
