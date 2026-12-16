import JSZip from 'jszip';

const ODP_OFFICE_NS = 'urn:oasis:names:tc:opendocument:xmlns:office:1.0';
const ODP_TEXT_NS = 'urn:oasis:names:tc:opendocument:xmlns:text:1.0';
const ODP_DRAW_NS = 'urn:oasis:names:tc:opendocument:xmlns:drawing:1.0';

function collectTextContent(element) {
  let text = '';
  for (let i = 0; i < element.childNodes.length; i++) {
    const node = element.childNodes[i];
    if (node.nodeType === Node.TEXT_NODE) {
      text += node.textContent;
    } else if (node.nodeType === Node.ELEMENT_NODE) {
      text += collectTextContent(node);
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
      }
    } else if (node.nodeType === Node.ELEMENT_NODE) {
      replaceTextInElement(node, newText);
    }
  }
}

export async function parseOdpContent(arrayBuffer) {
  const zip = new JSZip();
  await zip.loadAsync(arrayBuffer);
  const contentFile = zip.file('content.xml');
  if (!contentFile) throw new Error('Invalid ODP file: content.xml not found.');

  const contentXmlStr = await contentFile.async('string');
  const parser = new DOMParser();
  const xmlDoc = parser.parseFromString(contentXmlStr, 'application/xml');

  const entries = [];
  let unitIndex = 0;
  const textPs = xmlDoc.documentElement.getElementsByTagNameNS(ODP_TEXT_NS, 'p');
  for (let i = 0; i < textPs.length; i++) {
    const text = collectTextContent(textPs[i]).trim();
    if (!text) continue;
    unitIndex += 1;
    entries.push({
      msgid: text,
      msgctxt: '',
      unitIndex,
      structureKind: 'paragraph',
      sentenceSegments: [{ original: text, translation: '' }],
      positions: [entries.length]
    });
  }

  return { entries, zip, originalXml: contentXmlStr, xmlDoc };
}

export async function reconstructOdp(entries, originalXml, zip) {
  const parser = new DOMParser();
  const doc = parser.parseFromString(originalXml, 'application/xml');
  const serializer = new XMLSerializer();

  const textPs = doc.documentElement.getElementsByTagNameNS(ODP_TEXT_NS, 'p');
  let entryIdx = 0;
  for (let i = 0; i < textPs.length; i++) {
    const text = collectTextContent(textPs[i]).trim();
    if (!text) continue;
    if (entryIdx < entries.length) {
      const e = entries[entryIdx];
      const translation = e.sentenceSegments?.[0]?.translation;
      if (translation) {
        replaceTextInElement(textPs[i], translation);
      }
      entryIdx++;
    } else {
      break;
    }
  }

  const newXml = serializer.serializeToString(doc);
  zip.file('content.xml', newXml);
  const blob = await zip.generateAsync({ type: 'blob' });
  return blob;
}
