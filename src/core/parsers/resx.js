// src/core/parsers/resx.js
import { countWords } from '../utils/text.js';
import { joinSegmentTranslationsForExport } from '../segmentation.js';
import { escapeXmlAttr, escapeXmlText, stripBom } from '../utils/xml.js';

/**
 * Parses the content of a .resx (.NET XML resource) file and converts it
 * into AlgoLoc's internal state array.
 *
 * Only string data entries are included. Binary resources (those with a
 * `type` or `mimetype` attribute on the <data> element) are skipped.
 * <resheader> and <metadata> blocks are ignored.
 *
 * @param {string} content - The full string content of the .resx file.
 * @returns {Array<Object>} An array of translation entries.
 */
export function parseResxContent(content) {
  const parser = new DOMParser();
  const xmlDoc = parser.parseFromString(stripBom(content), 'application/xml');
  const dataElements = xmlDoc.getElementsByTagName('data');
  const resheaders = Array.from(xmlDoc.getElementsByTagName('resheader')).map((el) => ({
    name: el.getAttribute('name') || '',
    value: el.getElementsByTagName('value')[0]?.textContent || ''
  })).filter((h) => h.name);
  const entries = [];

  for (let i = 0; i < dataElements.length; i++) {
    const el = dataElements[i];
    const name = el.getAttribute('name') || '';
    const type = el.getAttribute('type');
    const mimetype = el.getAttribute('mimetype');

    // Skip binary resources — they are not translatable strings.
    if (type || mimetype) continue;
    if (!name) continue;

    const valueEl = el.getElementsByTagName('value')[0];
    const valueText = valueEl ? valueEl.textContent : '';
    if (!valueText) continue;

    const commentEl = el.getElementsByTagName('comment')[0];
    const commentText = commentEl ? commentEl.textContent : '';

    const comments = commentText ? [commentText] : [];

    entries.push({
      msgid: valueText,
      msgstr: '',
      msgctxt: name,
      isHeader: false,
      importFuzzy: false,
      comments,
      ...(resheaders.length && entries.length === 0 ? { _resxHeaders: resheaders } : {}),
      sentenceSegments: [{
        original: valueText,
        translation: '',
        wordCountOriginal: countWords(valueText),
        wordCountTranslation: 0,
        isTranslated: false
      }]
    });
  }

  return entries;
}

/**
 * Reconstructs the string content of a .resx file from the internal state array.
 * The output includes the standard .NET XSD schema header that .resx files
 * typically carry (so the file is round-trippable in Visual Studio).
 *
 * @param {Array<Object>} entries - The array of translation objects.
 * @returns {string} The fully reconstructed .resx file content.
 */
export function reconstructResx(entries) {
  let xml = `<?xml version="1.0" encoding="utf-8"?>\n`;
  xml += `<root>\n`;
  xml += `  <xsd:schema id="root" xmlns="" xmlns:xsd="http://www.w3.org/2001/XMLSchema" xmlns:msdata="urn:schemas-microsoft-com:xml-msdata">\n`;
  xml += `    <xsd:import namespace="http://www.w3.org/XML/1998/namespace" />\n`;
  xml += `    <xsd:element name="root" msdata:IsDataSet="true">\n`;
  xml += `      <xsd:complexType>\n`;
  xml += `        <xsd:choice maxOccurs="unbounded">\n`;
  xml += `          <xsd:element name="data">\n`;
  xml += `            <xsd:complexType>\n`;
  xml += `              <xsd:sequence>\n`;
  xml += `                <xsd:element name="value" type="xsd:string" minOccurs="0" msdata:Ordinal="1" />\n`;
  xml += `                <xsd:element name="comment" type="xsd:string" minOccurs="0" msdata:Ordinal="2" />\n`;
  xml += `              </xsd:sequence>\n`;
  xml += `              <xsd:attribute name="name" type="xsd:string" use="required" msdata:Ordinal="1" />\n`;
  xml += `              <xsd:attribute name="type" type="xsd:string" msdata:Ordinal="3" />\n`;
  xml += `              <xsd:attribute name="mimetype" type="xsd:string" msdata:Ordinal="4" />\n`;
  xml += `            </xsd:complexType>\n`;
  xml += `          </xsd:element>\n`;
  xml += `          <xsd:element name="resheader">\n`;
  xml += `            <xsd:complexType>\n`;
  xml += `              <xsd:sequence>\n`;
  xml += `                <xsd:element name="value" type="xsd:string" minOccurs="0" msdata:Ordinal="1" />\n`;
  xml += `              </xsd:sequence>\n`;
  xml += `              <xsd:attribute name="name" type="xsd:string" use="required" />\n`;
  xml += `            </xsd:complexType>\n`;
  xml += `          </xsd:element>\n`;
  xml += `        </xsd:choice>\n`;
  xml += `      </xsd:complexType>\n`;
  xml += `    </xsd:element>\n`;
  xml += `  </xsd:schema>\n`;

  const headers = entries.find((e) => Array.isArray(e._resxHeaders))?._resxHeaders || [];
  for (const h of headers) {
    xml += `  <resheader name="${escapeXmlAttr(h.name)}">\n    <value>${escapeXmlText(h.value)}</value>\n  </resheader>\n`;
  }

  entries.forEach(entry => {
    if (entry.isHeader) return;
    const name = escapeXmlAttr(entry.msgctxt || '');
    const segs = entry.sentenceSegments || [];
    const hasTranslation = segs.some(s => String(s.translation || '').trim() !== '');
    const value = hasTranslation ? joinSegmentTranslationsForExport(segs) : (entry.msgid ?? '');
    if (!name) return;

    xml += `  <data name="${name}" xml:space="preserve">\n`;
    xml += `    <value>${escapeXmlText(value)}</value>\n`;

    if (entry.comments && entry.comments.length > 0) {
      entry.comments.forEach(c => {
        xml += `    <comment>${escapeXmlText(c)}</comment>\n`;
      });
    }

    xml += `  </data>\n`;
  });

  xml += `</root>\n`;
  return xml;
}
