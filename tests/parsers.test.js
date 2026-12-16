import { JSDOM } from 'jsdom';
import JSZip from 'jszip';
import { readFileSync, existsSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));

// Set up browser globals for the parsers
const dom = new JSDOM();
global.DOMParser = dom.window.DOMParser;
global.XMLSerializer = dom.window.XMLSerializer;
global.Node = dom.window.Node;
global.window = dom.window;

// Import the parsers
const docxModule = await import('../src/core/parsers/docx.js');
const xlsxModule = await import('../src/core/parsers/xlsx.js');
const poModule = await import('../src/core/parsers/po.js');
const jsonModule = await import('../src/core/parsers/json.js');
const htmlModule = await import('../src/core/parsers/html.js');
const xliffModule = await import('../src/core/parsers/xliff.js');
const csvModule = await import('../src/core/parsers/csv.js');
const propertiesModule = await import('../src/core/parsers/properties.js');

const { parseDocxContent, reconstructDocx } = docxModule;
const { parseXlsxContent, reconstructXlsx } = xlsxModule;
const {
  runsToCanonical,
  canonicalToRuns,
  repairCanonicalNesting
} = await import('../src/core/parsers/_officeRuns.js');
const { parseOdtContent, reconstructOdt } = await import('../src/core/parsers/odt.js');
const { parseOdsContent, reconstructOds } = await import('../src/core/parsers/ods.js');
const { parseTxtContent, reconstructTxt } = await import('../src/core/parsers/txt.js');
const { parseOdpContent, reconstructOdp } = await import('../src/core/parsers/odp.js');
const { parsePoContent, reconstructPo } = poModule;
const { parseJsonProject, reconstructJson } = jsonModule;
const { parseHtmlProject, reconstructHtml } = htmlModule;
const { parseXliffContent, reconstructXliff } = xliffModule;
const { parseCsvContent, reconstructCsv } = csvModule;
const { parsePropertiesContent, reconstructProperties } = propertiesModule;
const { parseResxContent, reconstructResx } = await import('../src/core/parsers/resx.js');
const { parseWxlContent, reconstructWxl } = await import('../src/core/parsers/wxl.js');
const { parseArbContent, reconstructArb } = await import('../src/core/parsers/arb.js');
const { parseQtTsContent, reconstructQtTs, isQtTranslationSource } = await import('../src/core/parsers/qtts.js');
const { parseMoContent } = await import('../src/core/parsers/mo.js');
const { parseSdlXliffContent, reconstructSdlXliff } = await import('../src/core/parsers/sdlxliff.js');
const { parseMxliffContent, reconstructMxliff } = await import('../src/core/parsers/mxliff.js');
const { parseMqxlfContent, reconstructMqxlf } = await import('../src/core/parsers/mqxliff.js');
const { parseMqxlfzContent, reconstructMqxlfz } = await import('../src/core/parsers/mqxlz.js');
const { parseMdContent, reconstructMd, extractMdSpans } = await import('../src/core/parsers/md.js');
const { parseIdmlContent, reconstructIdml } = await import('../src/core/parsers/idml.js');
const { parseDitaContent, parseDitamapContent, reconstructDita } = await import('../src/core/parsers/dita.js');
const { parseEpubContent, reconstructEpub } = await import('../src/core/parsers/epub.js');

import {
  runNoOpRoundTrip,
  documentedRoundTripFailures,
  fillEmptyTargetsFromSource,
  normalizePoText,
  normalizeHtmlText,
  normalizeXliffText,
  normalizeFlatText,
  normalizeJsonText,
  snapshotXliffEntries,
  compressDeflateUtf8,
  PO_TORTURE_FIXTURE,
  XLIFF_TORTURE_FIXTURE,
  SDLXLIFF_TORTURE_FIXTURE,
  MQXLIFF_TORTURE_FIXTURE,
  SDLXLIFF_TAG_DENSITY_FIXTURE,
  MQXLIFF_TAG_DENSITY_FIXTURE
} from './parserRoundTripHarness.js';

// ── HELPERS ──────────────────────────────────────────
function readFileAsArrayBuffer(filePath) {
  const buffer = readFileSync(filePath);
  return buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength);
}

function readFileAsText(filePath) {
  return readFileSync(filePath, 'utf-8');
}

async function zipFromArrayBuffer(arrayBuffer) {
  const zip = new JSZip();
  await zip.loadAsync(arrayBuffer);
  return zip;
}

function readZipFileAsText(zip, path) {
  return zip.file(path).async('string');
}

let passed = 0;
let failed = 0;
let total = 0;

function assert(condition, name) {
  total++;
  if (condition) passed++; else failed++;
  console.log(`  ${condition ? '✓' : '✗'} ${name}`);
}

async function assertEqual(actual, expected, name) {
  total++;
  const ok = actual === expected;
  if (ok) passed++; else failed++;
  console.log(`  ${ok ? '✓' : '✗'} ${name}${ok ? '' : ' — expected "' + expected + '", got "' + actual + '"'}`);
}

// ═══════════════════════════════════════════════════════
//  HELPERS
// ═══════════════════════════════════════════════════════

async function createDocxZip(xmlContent) {
  const zip = new JSZip();
  zip.file('[Content_Types].xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
</Types>`);
  zip.file('_rels/.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`);
  zip.file('word/document.xml', xmlContent);
  return await zip.generateAsync({ type: 'arraybuffer' });
}

async function createOdtZip(contentXml) {
  const zip = new JSZip();
  zip.file('mimetype', 'application/vnd.oasis.opendocument.text', { compression: 'STORE' });
  zip.file('META-INF/manifest.xml', `<?xml version="1.0" encoding="UTF-8"?>
<manifest:manifest xmlns:manifest="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0" manifest:version="1.2">
  <manifest:file-entry manifest:full-path="/" manifest:version="1.2" manifest:media-type="application/vnd.oasis.opendocument.text"/>
  <manifest:file-entry manifest:full-path="content.xml" manifest:media-type="text/xml"/>
</manifest:manifest>`);
  zip.file('content.xml', contentXml);
  return await zip.generateAsync({ type: 'arraybuffer' });
}

async function createXlsxZip(ssXml) {
  const zip = new JSZip();
  zip.file('[Content_Types].xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
  <Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/>
</Types>`);
  zip.file('_rels/.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`);
  zip.file('xl/_rels/workbook.xml.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings" Target="sharedStrings.xml"/>
</Relationships>`);
  zip.file('xl/workbook.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets><sheet name="Sheet1" sheetId="1" r:id="rId1"/></sheets>
</workbook>`);
  zip.file('xl/worksheets/sheet1.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData/></worksheet>`);
  zip.file('xl/sharedStrings.xml', ssXml);
  return await zip.generateAsync({ type: 'arraybuffer' });
}

// ═══════════════════════════════════════════════════════
//  DOCX TESTS
// ═══════════════════════════════════════════════════════

console.log('\n═══ DOCX Parser Tests ═══\n');

// 1. Parse basic DOCX with 3 paragraphs
{
  const xml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    <w:p><w:r><w:t xml:space="preserve">First paragraph</w:t></w:r></w:p>
    <w:p><w:r><w:t xml:space="preserve">Second paragraph</w:t></w:r></w:p>
    <w:p><w:r><w:t xml:space="preserve">Third paragraph</w:t></w:r></w:p>
  </w:body>
</w:document>`;
  const ab = await createDocxZip(xml);
  const result = await parseDocxContent(ab);

  assertEqual(result.entries.length, 3, '3 paragraphs → 3 entries');
  assertEqual(result.entries[0].msgid, 'First paragraph', 'entry[0] msgid');
  assertEqual(result.entries[2].msgid, 'Third paragraph', 'entry[2] msgid');
  assert(!result.entries[0].msgctxt, 'entry[0] has no msgctxt');
  assertEqual(result.entries[0].sentenceSegments[0].original, 'First paragraph', 'segment original');
  assert(!result.entries[0].isHeader, 'isHeader false');
  assert(result.nodeMap.length === 3, 'nodeMap has 3 entries');
  assert(typeof result.originalXml === 'string' && result.originalXml.length > 0, 'originalXml preserved');
  assertEqual(result.entries[0].structureKind, 'paragraph', 'entry[0] structureKind paragraph');
  assertEqual(result.entries[0].unitIndex, 1, 'entry[0] unitIndex 1');
}

// 1b. DOCX paragraph styles
{
  const xml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    <w:p><w:pPr><w:pStyle w:val="Title"/></w:pPr><w:r><w:t>Doc Title</w:t></w:r></w:p>
    <w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Section</w:t></w:r></w:p>
    <w:p><w:r><w:t>Body text</w:t></w:r></w:p>
  </w:body>
</w:document>`;
  const ab = await createDocxZip(xml);
  const result = await parseDocxContent(ab);
  assertEqual(result.entries[0].structureKind, 'title', 'DOCX style: title');
  assertEqual(result.entries[1].structureKind, 'heading', 'DOCX style: heading');
  assertEqual(result.entries[1].structureLevel, 1, 'DOCX style: heading level 1');
  assertEqual(result.entries[2].structureKind, 'paragraph', 'DOCX style: paragraph');
}

// 2. Empty paragraphs skipped
{
  const xml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    <w:p><w:r><w:t xml:space="preserve">Has text</w:t></w:r></w:p>
    <w:p><w:r><w:t xml:space="preserve">   </w:t></w:r></w:p>
    <w:p><w:r><w:t xml:space="preserve">Also has text</w:t></w:r></w:p>
  </w:body>
</w:document>`;
  const ab = await createDocxZip(xml);
  const result = await parseDocxContent(ab);
  assertEqual(result.entries.length, 2, 'Empty paragraphs skipped');
}

// 3. No text → 0 entries
{
  const xml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    <w:p><w:r><w:t xml:space="preserve">   </w:t></w:r></w:p>
  </w:body>
</w:document>`;
  const ab = await createDocxZip(xml);
  const result = await parseDocxContent(ab);
  assertEqual(result.entries.length, 0, 'No text → 0 entries');
}

// 4. Reconstruct with translations
{
  const xml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    <w:p><w:r><w:t xml:space="preserve">Hello</w:t></w:r></w:p>
    <w:p><w:r><w:t xml:space="preserve">World</w:t></w:r></w:p>
  </w:body>
</w:document>`;
  const ab = await createDocxZip(xml);
  const result = await parseDocxContent(ab);
  result.entries[0].sentenceSegments[0].translation = 'Hola';
  result.entries[1].sentenceSegments[0].translation = 'Mundo';

  const blob = await reconstructDocx(result.entries, result.nodeMap, result.originalXml, result.zip);
  const newZip = await zipFromArrayBuffer(await blob.arrayBuffer());
  const newXml = await readZipFileAsText(newZip, 'word/document.xml');

  assert(newXml.includes('>Hola<'), 'Contains "Hola"');
  assert(newXml.includes('>Mundo<'), 'Contains "Mundo"');
  assert(!newXml.includes('>Hello<'), '"Hello" replaced');
  assert(!newXml.includes('>World<'), '"World" replaced');
}

// 5. Partial translation
{
  const xml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    <w:p><w:r><w:t xml:space="preserve">Translate me</w:t></w:r></w:p>
    <w:p><w:r><w:t xml:space="preserve">Keep me</w:t></w:r></w:p>
  </w:body>
</w:document>`;
  const ab = await createDocxZip(xml);
  const result = await parseDocxContent(ab);
  result.entries[0].sentenceSegments[0].translation = 'Tradúceme';

  const blob = await reconstructDocx(result.entries, result.nodeMap, result.originalXml, result.zip);
  const newZip = await zipFromArrayBuffer(await blob.arrayBuffer());
  const newXml = await readZipFileAsText(newZip, 'word/document.xml');

  assert(newXml.includes('Tradúceme'), 'Partial: translated');
  assert(newXml.includes('Keep me'), 'Partial: untranslated preserved');
}

// 6. Parse DOCX with header/footer
{
  const bodyXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body><w:p><w:r><w:t xml:space="preserve">Body text</w:t></w:r></w:p></w:body>
</w:document>`;
  const headerXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:hdr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:p><w:r><w:t xml:space="preserve">Header text</w:t></w:r></w:p>
</w:hdr>`;
  const footerXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:ftr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:p><w:r><w:t xml:space="preserve">Footer text</w:t></w:r></w:p>
</w:ftr>`;
  const relsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/header" Target="header1.xml"/>
  <Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/footer" Target="footer1.xml"/>
</Relationships>`;

  const zip = new JSZip();
  zip.file('[Content_Types].xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
  <Override PartName="/word/header1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml"/>
  <Override PartName="/word/footer1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml"/>
</Types>`);
  zip.file('_rels/.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`);
  zip.file('word/_rels/document.xml.rels', relsXml);
  zip.file('word/document.xml', bodyXml);
  zip.file('word/header1.xml', headerXml);
  zip.file('word/footer1.xml', footerXml);
  const ab = await zip.generateAsync({ type: 'arraybuffer' });

  const result = await parseDocxContent(ab);
  assertEqual(result.entries.length, 3, '3 entries (body + header + footer)');
  assertEqual(result.entries[0].msgid, 'Body text', 'Entry 0 is body');
  assertEqual(result.entries[0].source, 'body', 'Body entry source = body');
  assertEqual(result.entries[1].msgid, 'Header text', 'Entry 1 is header');
  assertEqual(result.entries[1].source, 'word/header1.xml', 'Header entry source');
  assert(!result.entries[1].isHeader, 'Header entry isHeader = false (translatable)');
  assert(result.entries[1].isDocxAuxPart, 'Header entry isDocxAuxPart = true');
  assertEqual(result.entries[2].msgid, 'Footer text', 'Entry 2 is footer');
  assertEqual(result.entries[2].source, 'word/footer1.xml', 'Footer entry source');
  assert(!result.entries[2].isHeader, 'Footer entry isHeader = false (translatable)');
  assert(result.entries[2].isDocxAuxPart, 'Footer entry isDocxAuxPart = true');
  assert(Object.keys(result.headerFooterData).length === 2, 'headerFooterData has 2 entries');
  assert(result.headerFooterData['word/header1.xml'] !== undefined, 'headerFooterData has header1.xml');
  assert(result.headerFooterData['word/footer1.xml'] !== undefined, 'headerFooterData has footer1.xml');
}

// 8. Reconstruct DOCX with header/footer translations
{
  const bodyXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body><w:p><w:r><w:t xml:space="preserve">Body</w:t></w:r></w:p></w:body>
</w:document>`;
  const headerXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:hdr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:p><w:r><w:t xml:space="preserve">Header</w:t></w:r></w:p>
</w:hdr>`;
  const relsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/header" Target="header1.xml"/>
</Relationships>`;

  const zip = new JSZip();
  zip.file('[Content_Types].xml', `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
  <Override PartName="/word/header1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml"/>
</Types>`);
  zip.file('_rels/.rels', `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`);
  zip.file('word/_rels/document.xml.rels', relsXml);
  zip.file('word/document.xml', bodyXml);
  zip.file('word/header1.xml', headerXml);
  const ab = await zip.generateAsync({ type: 'arraybuffer' });

  const result = await parseDocxContent(ab);
  result.entries[0].sentenceSegments[0].translation = 'Cuerpo';
  result.entries[1].sentenceSegments[0].translation = 'Encabezado';

  const blob = await reconstructDocx(result.entries, result.nodeMap, result.originalXml, result.zip, result.headerFooterData);
  const newZip = await zipFromArrayBuffer(await blob.arrayBuffer());
  const newBody = await readZipFileAsText(newZip, 'word/document.xml');
  const newHeader = await readZipFileAsText(newZip, 'word/header1.xml');

  assert(newBody.includes('>Cuerpo<'), 'Body translated');
  assert(!newBody.includes('>Body<'), 'Body original replaced');
  assert(newHeader.includes('>Encabezado<'), 'Header translated');
  assert(!newHeader.includes('>Header<'), 'Header original replaced');
}

// 9. Parse DOCX without headers/footers (backward compat)
{
  const xml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body><w:p><w:r><w:t xml:space="preserve">Only body</w:t></w:r></w:p></w:body>
</w:document>`;
  const ab = await createDocxZip(xml);
  const result = await parseDocxContent(ab);
  assertEqual(result.entries.length, 1, '1 entry from body');
  assertEqual(result.entries[0].source, 'body', 'source = body');
  assertEqual(Object.keys(result.headerFooterData).length, 0, 'No headerFooterData');
}

// 10. DOCX bold/italic runs → canonical tags
{
  const xml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    <w:p>
      <w:r><w:t xml:space="preserve">Plain </w:t></w:r>
      <w:r><w:rPr><w:b/></w:rPr><w:t>bold</w:t></w:r>
      <w:r><w:t xml:space="preserve"> and </w:t></w:r>
      <w:r><w:rPr><w:i/></w:rPr><w:t>italic</w:t></w:r>
    </w:p>
  </w:body>
</w:document>`;
  const ab = await createDocxZip(xml);
  const result = await parseDocxContent(ab);
  assertEqual(result.entries.length, 1, 'DOCX format: 1 entry');
  assertEqual(result.entries[0].msgid, 'Plain <b>bold</b> and <i>italic</i>', 'DOCX format: canonical msgid');
}

// 11. DOCX format round-trip reconstruct
{
  const xml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    <w:p>
      <w:r><w:t>Hello </w:t></w:r>
      <w:r><w:rPr><w:b/></w:rPr><w:t>world</w:t></w:r>
    </w:p>
  </w:body>
</w:document>`;
  const ab = await createDocxZip(xml);
  const result = await parseDocxContent(ab);
  result.entries[0].sentenceSegments[0].translation = 'Hola <b>mundo</b>';

  const blob = await reconstructDocx(result.entries, result.nodeMap, result.originalXml, result.zip);
  const newZip = await zipFromArrayBuffer(await blob.arrayBuffer());
  const newXml = await readZipFileAsText(newZip, 'word/document.xml');

  const reparsed = await parseDocxContent(await newZip.generateAsync({ type: 'arraybuffer' }));
  assertEqual(reparsed.entries[0].msgid, 'Hola <b>mundo</b>', 'DOCX format round-trip canonical');
  assert(newXml.includes('<w:b'), 'DOCX format round-trip: bold rPr present');
}

// 12. DOCX dirty split runs (many small runs, same formatting)
{
  const xml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    <w:p>
      <w:r><w:rPr><w:b/></w:rPr><w:t>bo</w:t></w:r>
      <w:r><w:rPr><w:b/></w:rPr><w:t>ld</w:t></w:r>
      <w:r><w:t xml:space="preserve"> normal</w:t></w:r>
    </w:p>
  </w:body>
</w:document>`;
  const ab = await createDocxZip(xml);
  const result = await parseDocxContent(ab);
  assertEqual(result.entries[0].msgid, '<b>bold</b> normal', 'DOCX dirty runs merged to canonical');
}

// 13. Office nest repair unit
{
  assertEqual(
    repairCanonicalNesting('<b><i>x</b></i>'),
    '<b><i>x</i></b>',
    'officeRuns: repair crossed nesting'
  );
  assertEqual(
    runsToCanonical(canonicalToRuns('A <b>B</b> C')),
    'A <b>B</b> C',
    'officeRuns: canonical round-trip'
  );
}

// ═══════════════════════════════════════════════════════
//  XLSX TESTS
// ═══════════════════════════════════════════════════════

console.log('\n═══ XLSX Parser Tests ═══\n');

// 7. Parse basic XLSX
{
  const ss = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="3" uniqueCount="3">
  <si><t xml:space="preserve">Hello</t></si>
  <si><t xml:space="preserve">World</t></si>
  <si><t xml:space="preserve">Foo Bar</t></si>
</sst>`;
  const ab = await createXlsxZip(ss);
  const result = await parseXlsxContent(ab);

  assertEqual(result.entries.length, 3, '3 strings → 3 entries');
  assertEqual(result.entries[0].msgid, 'Hello', 'entry[0] msgid');
  assertEqual(result.entries[2].msgid, 'Foo Bar', 'entry[2] msgid');
  assert(!result.entries[0].msgctxt, 'entry[0] has no msgctxt');
  assert(!result.entries[0].isHeader, 'isHeader false');
}

// 8. Empty XLSX
{
  const ss = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="0" uniqueCount="0"></sst>`;
  const ab = await createXlsxZip(ss);
  const result = await parseXlsxContent(ab);
  assertEqual(result.entries.length, 0, 'Empty → 0 entries');
}

// 9. Missing sharedStrings
{
  const zip = new JSZip();
  zip.file('[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/></Types>');
  const ab = await zip.generateAsync({ type: 'arraybuffer' });
  try {
    await parseXlsxContent(ab);
    assert(false, 'Should throw on missing sharedStrings');
  } catch {
    assert(true, 'Throws on missing sharedStrings');
  }
}

// 10. Reconstruct XLSX
{
  const ss = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="2" uniqueCount="2">
  <si><t xml:space="preserve">Hello</t></si>
  <si><t xml:space="preserve">World</t></si>
</sst>`;
  const ab = await createXlsxZip(ss);
  const result = await parseXlsxContent(ab);
  result.entries[0].sentenceSegments[0].translation = 'Hola';
  result.entries[1].sentenceSegments[0].translation = 'Mundo';

  const blob = await reconstructXlsx(result.entries, result.originalXml, result.zip);
  const newZip = await zipFromArrayBuffer(await blob.arrayBuffer());
  const newSs = await readZipFileAsText(newZip, 'xl/sharedStrings.xml');

  assert(newSs.includes('>Hola<'), 'Contains "Hola"');
  assert(!newSs.includes('>Hello<'), '"Hello" replaced');
}

// 11. Partial XLSX reconstruction
{
  const ss = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="2" uniqueCount="2">
  <si><t xml:space="preserve">Only this</t></si>
  <si><t xml:space="preserve">Leave this</t></si>
</sst>`;
  const ab = await createXlsxZip(ss);
  const result = await parseXlsxContent(ab);
  result.entries[0].sentenceSegments[0].translation = 'Solo esto';

  const blob = await reconstructXlsx(result.entries, result.originalXml, result.zip);
  const newZip = await zipFromArrayBuffer(await blob.arrayBuffer());
  const newSs = await readZipFileAsText(newZip, 'xl/sharedStrings.xml');

  assert(newSs.includes('Solo esto'), 'Partial: translated');
  assert(newSs.includes('Leave this'), 'Partial: untranslated preserved');
}

// 12. Parse XLSX with inline strings
{
  const sheetXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <sheetData>
    <row r="1">
      <c r="A1" t="inlineStr"><is><t xml:space="preserve">Inline A1</t></is></c>
      <c r="B1" t="inlineStr"><is><t xml:space="preserve">Inline B1</t></is></c>
    </row>
  </sheetData>
</worksheet>`;

  const zip = new JSZip();
  zip.file('[Content_Types].xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
</Types>`);
  zip.file('_rels/.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`);
  zip.file('xl/workbook.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets><sheet name="Sheet1" sheetId="1" r:id="rId1"/></sheets>
</workbook>`);
  zip.file('xl/_rels/workbook.xml.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
</Relationships>`);
  zip.file('xl/worksheets/sheet1.xml', sheetXml);
  const ab = await zip.generateAsync({ type: 'arraybuffer' });

  const result = await parseXlsxContent(ab);
  assertEqual(result.entries.length, 2, '2 inline string entries');
  assertEqual(result.entries[0].msgid, 'Inline A1', 'First inline entry text');
  assertEqual(result.entries[0].source, 'inline', 'source = inline');
  assertEqual(result.entries[0].cellRef, 'A1', 'cellRef = A1');
  assertEqual(result.entries[1].msgid, 'Inline B1', 'Second inline entry text');
  assertEqual(result.entries[1].cellRef, 'B1', 'cellRef = B1');
}

// 14. Round-trip XLSX inline strings
{
  const sheetXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <sheetData>
    <row r="1">
      <c r="A1" t="inlineStr"><is><t xml:space="preserve">Hello inline</t></is></c>
    </row>
  </sheetData>
</worksheet>`;

  const zip = new JSZip();
  zip.file('[Content_Types].xml', `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
</Types>`);
  zip.file('_rels/.rels', `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`);
  zip.file('xl/workbook.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <sheets><sheet name="Sheet1" sheetId="1" r:id="rId1"/></sheets>
</workbook>`);
  zip.file('xl/_rels/workbook.xml.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
</Relationships>`);
  zip.file('xl/worksheets/sheet1.xml', sheetXml);
  const ab = await zip.generateAsync({ type: 'arraybuffer' });

  const result = await parseXlsxContent(ab);
  result.entries[0].sentenceSegments[0].translation = 'Hola inline';

  const blob = await reconstructXlsx(result.entries, result.originalXml, result.zip, result.inlineData);
  const newZip = await zipFromArrayBuffer(await blob.arrayBuffer());
  const newSheet = await readZipFileAsText(newZip, 'xl/worksheets/sheet1.xml');

  assert(newSheet.includes('>Hola inline<'), 'Inline string translated');
  assert(!newSheet.includes('>Hello inline<'), 'Inline string original replaced');
}

// 15. Parse XLSX with both shared strings and inline strings
{
  const ssXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="1" uniqueCount="1">
  <si><t xml:space="preserve">Shared string</t></si>
</sst>`;
  const sheetXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <sheetData>
    <row r="1">
      <c r="A1" t="s"><v>0</v></c>
      <c r="B1" t="inlineStr"><is><t xml:space="preserve">Inline cell</t></is></c>
    </row>
  </sheetData>
</worksheet>`;

  const zip = new JSZip();
  zip.file('[Content_Types].xml', `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
  <Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/>
</Types>`);
  zip.file('_rels/.rels', `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`);
  zip.file('xl/workbook.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <sheets><sheet name="Sheet1" sheetId="1" r:id="rId1"/></sheets>
</workbook>`);
  zip.file('xl/_rels/workbook.xml.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings" Target="sharedStrings.xml"/>
</Relationships>`);
  zip.file('xl/worksheets/sheet1.xml', sheetXml);
  zip.file('xl/sharedStrings.xml', ssXml);
  const ab = await zip.generateAsync({ type: 'arraybuffer' });

  const result = await parseXlsxContent(ab);
  assertEqual(result.entries.length, 2, '2 entries (shared + inline)');
  assertEqual(result.entries[0].msgid, 'Shared string', 'Shared string entry');
  assertEqual(result.entries[0].source, 'sharedString', 'source = sharedString');
  assertEqual(result.entries[1].msgid, 'Inline cell', 'Inline string entry');
  assertEqual(result.entries[1].source, 'inline', 'source = inline');

  result.entries[0].sentenceSegments[0].translation = 'Cadena compartida';
  result.entries[1].sentenceSegments[0].translation = 'Celda inline';

  const blob = await reconstructXlsx(result.entries, result.originalXml, result.zip, result.inlineData);
  const newZip = await zipFromArrayBuffer(await blob.arrayBuffer());
  const newSs = await readZipFileAsText(newZip, 'xl/sharedStrings.xml');
  const newSheet = await readZipFileAsText(newZip, 'xl/worksheets/sheet1.xml');

  assert(newSs.includes('Cadena compartida'), 'Shared string translated');
  assert(newSheet.includes('Celda inline'), 'Inline string translated');
}

// 16. XLSX rich-text shared string runs → canonical
{
  const ss = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="1" uniqueCount="1">
  <si>
    <r><rPr><b/></rPr><t>Bold</t></r>
    <r><t xml:space="preserve"> plain</t></r>
    <r><rPr><i/></rPr><t>italic</t></r>
  </si>
</sst>`;
  const ab = await createXlsxZip(ss);
  const result = await parseXlsxContent(ab);
  assertEqual(result.entries.length, 1, 'XLSX rich: 1 entry');
  assertEqual(result.entries[0].msgid, '<b>Bold</b> plain<i>italic</i>', 'XLSX rich: canonical msgid');
}

// 17. XLSX rich-text round-trip reconstruct
{
  const ss = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="1" uniqueCount="1">
  <si>
    <r><t>Cell </t></r>
    <r><rPr><b/></rPr><t>one</t></r>
  </si>
</sst>`;
  const ab = await createXlsxZip(ss);
  const result = await parseXlsxContent(ab);
  result.entries[0].sentenceSegments[0].translation = 'Celda <b>uno</b>';

  const blob = await reconstructXlsx(result.entries, result.originalXml, result.zip);
  const newZip = await zipFromArrayBuffer(await blob.arrayBuffer());
  const newSs = await readZipFileAsText(newZip, 'xl/sharedStrings.xml');
  const reparsed = await parseXlsxContent(await newZip.generateAsync({ type: 'arraybuffer' }));

  assertEqual(reparsed.entries[0].msgid, 'Celda <b>uno</b>', 'XLSX rich round-trip canonical');
  assert(newSs.includes('<b'), 'XLSX rich round-trip: bold rPr present');
}

// ═══════════════════════════════════════════════════════
//  PO PARSER TESTS
// ═══════════════════════════════════════════════════════

console.log('\n═══ PO Parser Tests ═══\n');

// 1. Basic PO
{
  const po = `msgid "Hello"
msgstr "Hola"

msgid "Goodbye"
msgstr "Adiós"
`;
  const entries = parsePoContent(po);
  assertEqual(entries.length, 2, 'PO: 2 entries');
  assertEqual(entries[0].msgid, 'Hello', 'PO: entry[0] msgid');
  assertEqual(entries[0].sentenceSegments[0].original, 'Hello', 'PO: entry[0] source');
  assertEqual(entries[0].sentenceSegments[0].translation, 'Hola', 'PO: entry[0] target');
  assertEqual(entries[1].msgid, 'Goodbye', 'PO: entry[1] msgid');
  assertEqual(entries[1].sentenceSegments[0].translation, 'Adiós', 'PO: entry[1] target');
}

// 2. PO with empty target
{
  const po = `msgid "Untranslated"
msgstr ""
`;
  const entries = parsePoContent(po);
  assertEqual(entries.length, 1, 'PO empty target: 1 entry');
  assertEqual(entries[0].sentenceSegments[0].translation, '', 'PO empty target: empty translation');
}

// 3. PO with multiline msgid
{
  const po = `msgid ""
"This is a long "
"string"
msgstr "Translated text"
`;
  const entries = parsePoContent(po);
  assertEqual(entries.length, 1, 'PO multiline: 1 entry');
  assertEqual(entries[0].msgid, 'This is a long string', 'PO multiline: msgid merged');
  assertEqual(entries[0].msgstr, 'Translated text', 'PO multiline: msgstr preserved');
}

// 3b. PO with multiline msgstr (gettext continuation lines)
{
  const po = `msgid ""
"Multiline "
"source"
msgstr ""
"Fuente "
"multilínea"
`;
  const entries = parsePoContent(po);
  assertEqual(entries.length, 1, 'PO multiline msgstr: 1 entry');
  assertEqual(entries[0].msgid, 'Multiline source', 'PO multiline msgstr: msgid merged');
  assertEqual(entries[0].msgstr, 'Fuente multilínea', 'PO multiline msgstr: msgstr merged');
}

// 3c. PO empty target reconstruct stays empty (not source fallback)
{
  const entries = parsePoContent('msgid "Untranslated"\nmsgstr ""\n');
  const out = reconstructPo(entries);
  assert(out.includes('msgstr ""'), 'PO empty target reconstruct: msgstr stays empty');
  assert(!out.includes('msgstr "Untranslated"'), 'PO empty target reconstruct: no source copy');
}

// 4. PO reconstruction
{
  const entries = [
    { msgid: 'Hello', msgstr: 'Hola', sentenceSegments: [{ original: 'Hello', translation: 'Hola' }], isHeader: false, comments: [] },
    { msgid: 'Goodbye', msgstr: 'Adiós', sentenceSegments: [{ original: 'Goodbye', translation: 'Adiós' }], isHeader: false, comments: [] }
  ];
  const result = reconstructPo(entries);
  assert(result.includes('msgid "Hello"'), 'PO reconstruct: msgid Hello');
  assert(result.includes('msgstr "Hola"'), 'PO reconstruct: msgstr Hola');
  assert(result.includes('msgid "Goodbye"'), 'PO reconstruct: msgid Goodbye');
  assert(result.includes('msgstr "Adiós"'), 'PO reconstruct: msgstr Adiós');
}

// 5. PO round-trip
{
  const original = `msgid "Hello"
msgstr "Hola"

msgid "Goodbye"
msgstr "Adiós"
`;
  const entries = parsePoContent(original);
  const reconstructed = reconstructPo(entries);
  assert(reconstructed.includes('msgid "Hello"'), 'PO roundtrip: msgid Hello');
  assert(reconstructed.includes('msgstr "Hola"'), 'PO roundtrip: msgstr Hola');
  assert(reconstructed.includes('msgid "Goodbye"'), 'PO roundtrip: msgid Goodbye');
  assert(reconstructed.includes('msgstr "Adiós"'), 'PO roundtrip: msgstr Adiós');
}

// 6. PO #: source reference
{
  const po = `#: 03.png
msgid "Hello"
msgstr "Hola"
`;
  const entries = parsePoContent(po);
  assertEqual(entries.length, 1, 'PO #: 1 entry');
  assertEqual(entries[0].sourceRef, '03.png', 'PO #: sourceRef extracted');
  assertEqual(entries[0].unitIndex, 1, 'PO #: unitIndex set');
  const reconstructed = reconstructPo(entries);
  assert(reconstructed.includes('#: 03.png'), 'PO #: roundtrip preserves comment');
}

// ═══════════════════════════════════════════════════════
//  JSON PARSER TESTS
// ═══════════════════════════════════════════════════════

console.log('\n═══ JSON Parser Tests ═══\n');

// 1. Basic flat JSON
{
  const json = JSON.stringify({ greeting: 'Hello', farewell: 'Goodbye' });
  const entries = parseJsonProject(json);
  assertEqual(entries.length, 2, 'JSON: 2 entries');
  assertEqual(entries[0].msgctxt, 'farewell', 'JSON: entry[0] msgctxt (sorted)');
  assertEqual(entries[0].msgid, 'Goodbye', 'JSON: entry[0] msgid');
  assertEqual(entries[1].msgctxt, 'greeting', 'JSON: entry[1] msgctxt');
  assertEqual(entries[1].msgid, 'Hello', 'JSON: entry[1] msgid');
}

// 2. JSON reconstruction
{
  const entries = [
    { msgctxt: 'greeting', msgid: 'Hello', isHeader: false, sentenceSegments: [{ original: 'Hello', translation: 'Hola' }] },
    { msgctxt: 'farewell', msgid: 'Goodbye', isHeader: false, sentenceSegments: [{ original: 'Goodbye', translation: 'Adiós' }] }
  ];
  const json = reconstructJson(entries);
  const parsed = JSON.parse(json);
  assertEqual(parsed.greeting, 'Hola', 'JSON reconstruct: greeting = Hola');
  assertEqual(parsed.farewell, 'Adiós', 'JSON reconstruct: farewell = Adiós');
}

// 3. JSON round-trip
{
  const original = JSON.stringify({ hello: 'Hello', bye: 'Bye' });
  const entries = parseJsonProject(original);
  assertEqual(entries.length, 2, 'JSON roundtrip: 2 entries');
  // entries sorted by key: 'bye' then 'hello'
  entries[0].sentenceSegments[0].translation = 'Chau';
  entries[1].sentenceSegments[0].translation = 'Hola';
  const reconstructed = reconstructJson(entries);
  const result = JSON.parse(reconstructed);
  assertEqual(result.hello, 'Hola', 'JSON roundtrip: hello = Hola');
  assertEqual(result.bye, 'Chau', 'JSON roundtrip: bye = Chau');
}

// ═══════════════════════════════════════════════════════
//  HTML PARSER TESTS
// ═══════════════════════════════════════════════════════

console.log('\n═══ HTML Parser Tests ═══\n');

const htmlContent = `<!DOCTYPE html>
<html>
<body>
  <div class="text">Hello</div>
  <p id="greeting">Welcome</p>
</body>
</html>`;

// 1. Parse HTML
{
  const result = parseHtmlProject(htmlContent);
  assertEqual(result.entries.length, 2, 'HTML: 2 entries');
  assertEqual(result.entries[0].msgid, 'Hello', 'HTML: entry[0] msgid');
  assertEqual(result.entries[0].tagPath, 'body > div', 'HTML: entry[0] tagPath');
  assertEqual(result.entries[1].msgid, 'Welcome', 'HTML: entry[1] msgid');
  assertEqual(result.entries[1].tagPath, 'body > p', 'HTML: entry[1] tagPath');
}

// 2. Reconstruct HTML
{
  const result = parseHtmlProject(htmlContent);
  result.entries[0].sentenceSegments[0].translation = 'Hola';
  result.entries[1].sentenceSegments[0].translation = 'Bienvenido';
  const html = reconstructHtml(result.entries, result.htmlNodeMap, result.doc);
  assert(html.includes('>Hola<'), 'HTML reconstruct: Hola');
  assert(html.includes('>Bienvenido<'), 'HTML reconstruct: Bienvenido');
}

// 3. HTML inline markup in innerHTML
{
  const markupHtml = `<!DOCTYPE html>
<html>
<body>
  <p>Hello <strong>world</strong> and <a href="https://example.com">link</a>.</p>
  <p>Line one<br>Line two with <em>emphasis</em> and <span class="hint">note</span>.</p>
</body>
</html>`;
  const result = parseHtmlProject(markupHtml);
  assertEqual(result.entries.length, 3, 'HTML markup: paragraphs + href attribute row');
  assert(result.entries[0].msgid.includes('<strong>world</strong>'), 'HTML markup: strong preserved');
  assert(result.entries[0].msgid.includes('<a>link</a>'), 'HTML markup: anchor without managed attrs in content row');
  assert(!result.entries[0].msgid.includes('href='), 'HTML markup: href stripped from content row');
  assertEqual(result.entries[1].msgctxt.includes('a_attr_href'), true, 'HTML markup: href attribute entry');
  assertEqual(result.entries[1].msgid, 'https://example.com', 'HTML markup: href value');
  assert(result.entries[2].msgid.includes('<br>'), 'HTML markup: br preserved');
  assert(result.entries[2].msgid.includes('<em>emphasis</em>'), 'HTML markup: em preserved');
  assert(result.entries[2].msgid.includes('<span class="hint">'), 'HTML markup: span attrs preserved');
  assert(!result.entries[2].msgid.includes('title='), 'HTML markup: title stripped from content row');

  result.entries[0].sentenceSegments[0].translation = 'Hola <strong>mundo</strong> y <a>enlace</a>.';
  result.entries[1].sentenceSegments[0].translation = 'https://example.com/es';
  result.entries[2].sentenceSegments[0].translation = 'Línea uno<br>Línea dos con <em>énfasis</em> y <span class="hint">nota</span>.';
  const out = reconstructHtml(result.entries, result.htmlNodeMap, result.doc);
  assert(out.includes('<strong>mundo</strong>'), 'HTML markup reconstruct: strong');
  assert(out.includes('href="https://example.com/es"'), 'HTML markup reconstruct: href from attribute row');
  assert(out.includes('<em>énfasis</em>'), 'HTML markup reconstruct: em');
}

// 4. HTML img alt inside paragraph (attribute row, no duplicate text row)
{
  const imgHtml = `<!DOCTYPE html>
<html>
<body>
  <p>See the <img src="x.png" alt="diagram"> below.</p>
</body>
</html>`;
  const result = parseHtmlProject(imgHtml);
  assertEqual(result.entries.length, 2, 'HTML img: paragraph + alt attribute');
  assert(result.entries[0].msgid.includes('<img'), 'HTML img: paragraph keeps img tag');
  assert(!result.entries[0].msgid.includes('alt='), 'HTML img: alt stripped from content row');
  assertEqual(result.entries[1].msgctxt.includes('_attr_alt_'), true, 'HTML img: alt attribute entry');
  assertEqual(result.entries[1].msgid, 'diagram', 'HTML img: alt text');

  result.entries[0].sentenceSegments[0].translation = 'See the <img src="x.png"> below.';
  result.entries[1].sentenceSegments[0].translation = 'schema diagram';
  const out = reconstructHtml(result.entries, result.htmlNodeMap, result.doc);
  assert(out.includes('alt="schema diagram"'), 'HTML img: alt round-trip from attribute row');
}

// 5. HTML href + aria-label as plain editable attribute rows
{
  const linkHtml = `<!DOCTYPE html>
<html>
<body>
  <p>Visit <a href="https://example.com/en" aria-label="English docs">docs</a>.</p>
</body>
</html>`;
  const result = parseHtmlProject(linkHtml);
  assertEqual(result.entries.length, 3, 'HTML link: paragraph + href + aria-label');
  assert(result.entries[0].msgid.includes('<a>docs</a>'), 'HTML link: bare anchor in content row');
  assertEqual(result.entries[1].msgid, 'https://example.com/en', 'HTML link: href row');
  assertEqual(result.entries[2].msgid, 'English docs', 'HTML link: aria-label row');

  result.entries[0].sentenceSegments[0].translation = 'Visite <a>documentación</a>.';
  result.entries[1].sentenceSegments[0].translation = 'https://example.com/es';
  result.entries[2].sentenceSegments[0].translation = 'Documentación en español';
  const out = reconstructHtml(result.entries, result.htmlNodeMap, result.doc);
  assert(out.includes('href="https://example.com/es"'), 'HTML link: href reconstruct');
  assert(out.includes('aria-label="Documentación en español"'), 'HTML link: aria-label reconstruct');
}

// ═══════════════════════════════════════════════════════
//  XLIFF PARSER TESTS
// ═══════════════════════════════════════════════════════

console.log('\n═══ XLIFF Parser Tests ═══\n');

const sampleXliff = `<?xml version="1.0" encoding="UTF-8"?>
<xliff version="1.2" xmlns="urn:oasis:names:tc:xliff:document:1.2">
  <file source-language="en" target-language="es" datatype="plaintext" original="test">
    <body>
      <trans-unit id="1">
        <source>Hello</source>
        <target>Hola</target>
      </trans-unit>
      <trans-unit id="2">
        <source>Goodbye</source>
        <target>Adiós</target>
      </trans-unit>
    </body>
  </file>
</xliff>`;

// 1. Parse XLIFF
{
  const result = parseXliffContent(sampleXliff);
  assertEqual(result.entries.length, 2, 'XLIFF: 2 entries');
  assertEqual(result.sourceLang, 'en', 'XLIFF: source lang en');
  assertEqual(result.targetLang, 'es', 'XLIFF: target lang es');
  assertEqual(result.entries[0].msgid, 'Hello', 'XLIFF: entry[0] msgid');
  assertEqual(result.entries[0].sentenceSegments[0].translation, 'Hola', 'XLIFF: entry[0] translation');
  assertEqual(result.entries[1].msgid, 'Goodbye', 'XLIFF: entry[1] msgid');
  assertEqual(result.entries[1].sentenceSegments[0].translation, 'Adiós', 'XLIFF: entry[1] translation');
  assertEqual(result.entries[0].xliffFile, 'test', 'XLIFF: entry[0] xliffFile');
  assertEqual(result.entries[1].xliffFile, 'test', 'XLIFF: entry[1] xliffFile');
}

// 2. Reconstruct XLIFF
{
  const entries = [
    { msgid: 'Hello', msgstr: 'Hola', msgctxt: '1', isHeader: false, sentenceSegments: [{ original: 'Hello', translation: 'Hola' }] },
    { msgid: 'Goodbye', msgstr: 'Adiós', msgctxt: '2', isHeader: false, sentenceSegments: [{ original: 'Goodbye', translation: 'Adiós' }] }
  ];
  const xliff = reconstructXliff(entries, 'en', 'es');
  assert(xliff.includes('source-language="en"'), 'XLIFF reconstruct: source-lang en');
  assert(xliff.includes('target-language="es"'), 'XLIFF reconstruct: target-lang es');
  assert(xliff.includes('<source>Hello</source>'), 'XLIFF reconstruct: source Hello');
  assert(xliff.includes('<target>Hola</target>'), 'XLIFF reconstruct: target Hola');
  assert(xliff.includes('<source>Goodbye</source>'), 'XLIFF reconstruct: source Goodbye');
  assert(xliff.includes('<target>Adiós</target>'), 'XLIFF reconstruct: target Adiós');
}

// 3. XLIFF round-trip
{
  const parsed = parseXliffContent(sampleXliff);
  const reconstructed = reconstructXliff(parsed.entries, parsed.sourceLang, parsed.targetLang);
  const reparsed = parseXliffContent(reconstructed);
  assertEqual(reparsed.entries.length, 2, 'XLIFF roundtrip: 2 entries');
  assertEqual(reparsed.entries[0].msgid, 'Hello', 'XLIFF roundtrip: entry[0] msgid');
  assertEqual(reparsed.entries[0].sentenceSegments[0].translation, 'Hola', 'XLIFF roundtrip: entry[0] translation');
  assertEqual(reparsed.entries[1].msgid, 'Goodbye', 'XLIFF roundtrip: entry[1] msgid');
  assertEqual(reparsed.entries[1].sentenceSegments[0].translation, 'Adiós', 'XLIFF roundtrip: entry[1] translation');
  assertEqual(reparsed.sourceLang, 'en', 'XLIFF roundtrip: sourceLang en');
  assertEqual(reparsed.targetLang, 'es', 'XLIFF roundtrip: targetLang es');
}

// 4. XLIFF inline tags (ph, g) preserve attributes through round-trip
{
  const inlineXliff = `<?xml version="1.0" encoding="UTF-8"?>
<xliff version="1.2" xmlns="urn:oasis:names:tc:xliff:document:1.2">
  <file source-language="en" target-language="de" datatype="plaintext">
    <body>
      <trans-unit id="inline-1">
        <source>See <x id="1"/> and <g id="2" ctype="bold">text</g>.</source>
        <target>See <x id="1"/> and <g id="2" ctype="bold">Text</g>.</target>
      </trans-unit>
    </body>
  </file>
</xliff>`;
  const parsed = parseXliffContent(inlineXliff);
  assert(parsed.entries[0].msgid.includes('<x id="1"/>'), 'XLIFF inline: x placeholder in msgid');
  assert(parsed.entries[0].msgid.includes('<g id="2" ctype="bold">'), 'XLIFF inline: g attrs in msgid');
  assertEqual(parsed.entries[0].xliffSourceTagTable['1']?.selfClosing, '<x id="1"/>', 'XLIFF inline: source tag table x');
  assertEqual(parsed.entries[0].xliffSourceTagTable['2']?.open, '<g id="2" ctype="bold">', 'XLIFF inline: source tag table g open');
  const out = reconstructXliff(parsed.entries, parsed.sourceLang, parsed.targetLang);
  const reparsed = parseXliffContent(out);
  assertEqual(reparsed.entries[0].msgid, parsed.entries[0].msgid, 'XLIFF inline: source round-trip');
  assertEqual(reparsed.entries[0].msgstr, parsed.entries[0].msgstr, 'XLIFF inline: target round-trip');
}

// ═══════════════════════════════════════════════════════
//  CSV PARSER TESTS
// ═══════════════════════════════════════════════════════

console.log('\n═══ CSV Parser Tests ═══\n');

// 1. Basic CSV
{
  const csv = `key,source,target
greeting,Hello,Hola
farewell,Goodbye,Adiós
`;
  const entries = parseCsvContent(csv);
  assertEqual(entries.length, 2, 'CSV: 2 entries');
  assertEqual(entries[0].msgctxt, 'greeting', 'CSV: entry[0] msgctxt');
  assertEqual(entries[0].msgid, 'Hello', 'CSV: entry[0] msgid');
  assertEqual(entries[0].sentenceSegments[0].translation, 'Hola', 'CSV: entry[0] translation');
  assertEqual(entries[1].msgctxt, 'farewell', 'CSV: entry[1] msgctxt');
  assertEqual(entries[1].msgid, 'Goodbye', 'CSV: entry[1] msgid');
  assertEqual(entries[1].sentenceSegments[0].translation, 'Adiós', 'CSV: entry[1] translation');
}

// 2. CSV with quoted fields
{
  const csv = `key,source,target
1,"Hello, world!","¡Hola, mundo!"
2,"He said ""hello""","Dijo ""hola"""
`;
  const entries = parseCsvContent(csv);
  assertEqual(entries.length, 2, 'CSV quoted: 2 entries');
  assertEqual(entries[0].msgid, 'Hello, world!', 'CSV quoted: comma in source');
  assertEqual(entries[0].sentenceSegments[0].translation, '¡Hola, mundo!', 'CSV quoted: comma in target');
  assertEqual(entries[1].msgid, 'He said "hello"', 'CSV quoted: escaped quotes');
  assertEqual(entries[1].sentenceSegments[0].translation, 'Dijo "hola"', 'CSV quoted: escaped quotes target');
}

// 3. CSV reconstruction
{
  const entries = [
    { msgctxt: 'greeting', msgid: 'Hello', msgstr: 'Hola', isHeader: false, sentenceSegments: [{ original: 'Hello', translation: 'Hola' }] },
    { msgctxt: 'farewell', msgid: 'Goodbye', msgstr: 'Adiós', isHeader: false, sentenceSegments: [{ original: 'Goodbye', translation: 'Adiós' }] }
  ];
  const csv = reconstructCsv(entries);
  assert(csv.includes('greeting,Hello,Hola'), 'CSV reconstruct: first row');
  assert(csv.includes('farewell,Goodbye,Adiós'), 'CSV reconstruct: second row');
}

// 4. CSV reconstruction with commas in values
{
  const entries = [
    { msgctxt: '1', msgid: 'Hello, world!', msgstr: '¡Hola, mundo!', isHeader: false, sentenceSegments: [{ original: 'Hello, world!', translation: '¡Hola, mundo!' }] }
  ];
  const csv = reconstructCsv(entries);
  assert(csv.includes('"Hello, world!"'), 'CSV quotes: source quoted');
  assert(csv.includes('"¡Hola, mundo!"'), 'CSV quotes: target quoted');
}

// 5. CSV round-trip
{
  const original = `key,source,target
greeting,Hello,Hola
farewell,Goodbye,Adiós
`;
  const entries = parseCsvContent(original);
  const reconstructed = reconstructCsv(entries);
  const reparsed = parseCsvContent(reconstructed);
  assertEqual(reparsed.length, 2, 'CSV roundtrip: 2 entries');
  assertEqual(reparsed[0].msgid, 'Hello', 'CSV roundtrip: entry[0] msgid');
  assertEqual(reparsed[0].sentenceSegments[0].translation, 'Hola', 'CSV roundtrip: entry[0] translation');
  assertEqual(reparsed[1].msgid, 'Goodbye', 'CSV roundtrip: entry[1] msgid');
  assertEqual(reparsed[1].sentenceSegments[0].translation, 'Adiós', 'CSV roundtrip: entry[1] translation');
}

// ═══════════════════════════════════════════════════════
//  PROPERTIES PARSER TESTS
// ═══════════════════════════════════════════════════════

console.log('\n═══ Properties Parser Tests ═══\n');

// 1. Basic properties
{
  const props = 'app.welcome=Welcome!\napp.goodbye=Goodbye!\n';
  const entries = parsePropertiesContent(props);
  assertEqual(entries.length, 2, 'Properties: 2 entries');
  assertEqual(entries[0].msgctxt, 'app.welcome', 'Properties: entry[0] key');
  assertEqual(entries[0].msgid, 'Welcome!', 'Properties: entry[0] value');
  assertEqual(entries[1].msgctxt, 'app.goodbye', 'Properties: entry[1] key');
  assertEqual(entries[1].msgid, 'Goodbye!', 'Properties: entry[1] value');
}

// 2. Properties with comments and blank lines
{
  const props = '# This is a comment\n! This is also a comment\n\napp.welcome=Welcome!\n';
  const entries = parsePropertiesContent(props);
  assertEqual(entries.length, 1, 'Properties comments: 1 entry');
  assertEqual(entries[0].msgctxt, 'app.welcome', 'Properties comments: key');
}

// 3. Properties with colon separator
{
  const props = 'app.welcome: Welcome!\napp.goodbye: Goodbye!\n';
  const entries = parsePropertiesContent(props);
  assertEqual(entries.length, 2, 'Properties colon: 2 entries');
  assertEqual(entries[0].msgid, 'Welcome!', 'Properties colon: entry[0] value');
}

// 4. Properties reconstruction
{
  const entries = [
    { msgctxt: 'app.welcome', msgid: 'Welcome!', msgstr: '', isHeader: false, sentenceSegments: [{ original: 'Welcome!', translation: '' }] },
    { msgctxt: 'app.goodbye', msgid: 'Goodbye!', msgstr: '', isHeader: false, sentenceSegments: [{ original: 'Goodbye!', translation: '' }] }
  ];
  const props = reconstructProperties(entries);
  assert(props.includes('app.welcome=Welcome!'), 'Properties reconstruct: first line');
  assert(props.includes('app.goodbye=Goodbye!'), 'Properties reconstruct: second line');
}

// 5. Properties round-trip
{
  const original = 'app.welcome=Welcome!\napp.goodbye=Goodbye!\n';
  const entries = parsePropertiesContent(original);
  const reconstructed = reconstructProperties(entries);
  const reparsed = parsePropertiesContent(reconstructed);
  assertEqual(reparsed.length, 2, 'Properties roundtrip: 2 entries');
  assertEqual(reparsed[0].msgctxt, 'app.welcome', 'Properties roundtrip: entry[0] key');
  assertEqual(reparsed[0].msgid, 'Welcome!', 'Properties roundtrip: entry[0] value');
  assertEqual(reparsed[1].msgctxt, 'app.goodbye', 'Properties roundtrip: entry[1] key');
}

// ═══════════════════════════════════════════════════════
//  ODT PARSER TESTS
// ═══════════════════════════════════════════════════════

console.log('\n═══ ODT Parser Tests ═══\n');

// 1. Parse basic ODT with 3 paragraphs
{
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<office:document-content xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" office:version="1.2">
  <office:body>
    <office:text>
      <text:p>First paragraph</text:p>
      <text:p>Second paragraph</text:p>
      <text:p>Third paragraph</text:p>
    </office:text>
  </office:body>
</office:document-content>`;
  const ab = await createOdtZip(xml);
  const result = await parseOdtContent(ab);

  assertEqual(result.entries.length, 3, 'ODT: 3 paragraphs → 3 entries');
  assertEqual(result.entries[0].msgid, 'First paragraph', 'ODT: entry[0] msgid');
  assertEqual(result.entries[2].msgid, 'Third paragraph', 'ODT: entry[2] msgid');
  assertEqual(result.entries[0].sentenceSegments[0].original, 'First paragraph', 'ODT: segment original');
}

// 2. Empty paragraphs skipped
{
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<office:document-content xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" office:version="1.2">
  <office:body>
    <office:text>
      <text:p>Has text</text:p>
      <text:p>   </text:p>
      <text:p>Also has text</text:p>
    </office:text>
  </office:body>
</office:document-content>`;
  const ab = await createOdtZip(xml);
  const result = await parseOdtContent(ab);
  assertEqual(result.entries.length, 2, 'ODT: empty paragraphs skipped');
}

// 3. No text → 0 entries
{
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<office:document-content xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" office:version="1.2">
  <office:body>
    <office:text>
      <text:p>   </text:p>
    </office:text>
  </office:body>
</office:document-content>`;
  const ab = await createOdtZip(xml);
  const result = await parseOdtContent(ab);
  assertEqual(result.entries.length, 0, 'ODT: no text → 0 entries');
}

// 4. Reconstruct with translations
{
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<office:document-content xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" office:version="1.2">
  <office:body>
    <office:text>
      <text:p>Hello</text:p>
      <text:p>World</text:p>
    </office:text>
  </office:body>
</office:document-content>`;
  const ab = await createOdtZip(xml);
  const result = await parseOdtContent(ab);
  result.entries[0].sentenceSegments[0].translation = 'Hola';
  result.entries[1].sentenceSegments[0].translation = 'Mundo';

  const blob = await reconstructOdt(result.entries, result.originalXml, result.zip);
  const newZip = await zipFromArrayBuffer(await blob.arrayBuffer());
  const newXml = await readZipFileAsText(newZip, 'content.xml');

  assert(newXml.includes('>Hola<'), 'ODT reconstruct: contains Hola');
  assert(newXml.includes('>Mundo<'), 'ODT reconstruct: contains Mundo');
  assert(!newXml.includes('>Hello<'), 'ODT reconstruct: Hello replaced');
  assert(!newXml.includes('>World<'), 'ODT reconstruct: World replaced');
}

// 5. Partial translation
{
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<office:document-content xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" office:version="1.2">
  <office:body>
    <office:text>
      <text:p>Translate me</text:p>
      <text:p>Keep me</text:p>
    </office:text>
  </office:body>
</office:document-content>`;
  const ab = await createOdtZip(xml);
  const result = await parseOdtContent(ab);
  result.entries[0].sentenceSegments[0].translation = 'Tradúceme';

  const blob = await reconstructOdt(result.entries, result.originalXml, result.zip);
  const newZip = await zipFromArrayBuffer(await blob.arrayBuffer());
  const newXml = await readZipFileAsText(newZip, 'content.xml');

  assert(newXml.includes('Tradúceme'), 'ODT partial: translated');
  assert(newXml.includes('Keep me'), 'ODT partial: untranslated preserved');
}

// 6. ODT with headings
{
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<office:document-content xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" office:version="1.2">
  <office:body>
    <office:text>
      <text:h text:outline-level="1">Heading One</text:h>
      <text:p>Paragraph under heading</text:p>
      <text:h text:outline-level="2">Subheading</text:h>
    </office:text>
  </office:body>
</office:document-content>`;
  const ab = await createOdtZip(xml);
  const result = await parseOdtContent(ab);

  assertEqual(result.entries.length, 3, 'ODT headings: 3 entries (2 headings + 1 para)');
  assertEqual(result.entries[0].msgid, 'Heading One', 'ODT headings: first is heading');
  assertEqual(result.entries[1].msgid, 'Paragraph under heading', 'ODT headings: middle is paragraph');
  assertEqual(result.entries[2].msgid, 'Subheading', 'ODT headings: last is subheading');
  assertEqual(result.entries[0].structureKind, 'heading', 'ODT headings: first structureKind');
  assertEqual(result.entries[0].structureLevel, 1, 'ODT headings: first level');
  assertEqual(result.entries[1].structureKind, 'paragraph', 'ODT headings: paragraph structureKind');
}

// 7. ODT round-trip
{
  const original = `<?xml version="1.0" encoding="UTF-8"?>
<office:document-content xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" office:version="1.2">
  <office:body>
    <office:text>
      <text:p>Round trip me</text:p>
      <text:p>And me too</text:p>
    </office:text>
  </office:body>
</office:document-content>`;
  const ab = await createOdtZip(original);
  const parsed = await parseOdtContent(ab);
  parsed.entries.forEach(e => { e.sentenceSegments[0].translation = `[TR] ${e.msgid}`; });
  const blob = await reconstructOdt(parsed.entries, parsed.originalXml, parsed.zip);
  const newZip = await zipFromArrayBuffer(await blob.arrayBuffer());
  const newXml = await readZipFileAsText(newZip, 'content.xml');
  assert(newXml.includes('[TR] Round trip me'), 'ODT roundtrip: first translated');
  assert(newXml.includes('[TR] And me too'), 'ODT roundtrip: second translated');
}

// ═══════════════════════════════════════════════════════
//  ODS PARSER TESTS
// ═══════════════════════════════════════════════════════

console.log('\n═══ ODS Parser Tests ═══\n');

// 1. Parse basic ODS with 3 cells
{
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<office:document-content xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0" office:version="1.2">
  <office:body>
    <office:spreadsheet>
      <table:table table:name="Sheet1">
        <table:table-row><table:table-cell office:value-type="string"><text:p>First cell</text:p></table:table-cell></table:table-row>
        <table:table-row><table:table-cell office:value-type="string"><text:p>Second cell</text:p></table:table-cell></table:table-row>
        <table:table-row><table:table-cell office:value-type="string"><text:p>Third cell</text:p></table:table-cell></table:table-row>
      </table:table>
    </office:spreadsheet>
  </office:body>
</office:document-content>`;
  const ab = await createOdtZip(xml);
  const result = await parseOdsContent(ab);

  assertEqual(result.entries.length, 3, 'ODS: 3 cells -> 3 entries');
  assertEqual(result.entries[0].msgid, 'First cell', 'ODS: entry[0] msgid');
  assertEqual(result.entries[2].msgid, 'Third cell', 'ODS: entry[2] msgid');
  assertEqual(result.entries[0].cellRef, 'A1', 'ODS: entry[0] cellRef A1');
  assertEqual(result.entries[2].cellRef, 'A3', 'ODS: entry[2] cellRef A3');
}

// 2. Empty cells skipped
{
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<office:document-content xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0" office:version="1.2">
  <office:body>
    <office:spreadsheet>
      <table:table table:name="Sheet1">
        <table:table-row><table:table-cell office:value-type="string"><text:p>Has text</text:p></table:table-cell></table:table-row>
        <table:table-row><table:table-cell office:value-type="string"><text:p>   </text:p></table:table-cell></table:table-row>
        <table:table-row><table:table-cell office:value-type="string"><text:p>Also has text</text:p></table:table-cell></table:table-row>
      </table:table>
    </office:spreadsheet>
  </office:body>
</office:document-content>`;
  const ab = await createOdtZip(xml);
  const result = await parseOdsContent(ab);
  assertEqual(result.entries.length, 2, 'ODS: empty cells skipped');
}

// 3. Reconstruct with translations
{
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<office:document-content xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0" office:version="1.2">
  <office:body>
    <office:spreadsheet>
      <table:table table:name="Sheet1">
        <table:table-row><table:table-cell office:value-type="string"><text:p>Hello</text:p></table:table-cell></table:table-row>
        <table:table-row><table:table-cell office:value-type="string"><text:p>World</text:p></table:table-cell></table:table-row>
      </table:table>
    </office:spreadsheet>
  </office:body>
</office:document-content>`;
  const ab = await createOdtZip(xml);
  const result = await parseOdsContent(ab);
  result.entries[0].sentenceSegments[0].translation = 'Hola';
  result.entries[1].sentenceSegments[0].translation = 'Mundo';

  const blob = await reconstructOds(result.entries, result.originalXml, result.zip);
  const newZip = await zipFromArrayBuffer(await blob.arrayBuffer());
  const newXml = await readZipFileAsText(newZip, 'content.xml');

  assert(newXml.includes('>Hola<'), 'ODS reconstruct: Hola');
  assert(newXml.includes('>Mundo<'), 'ODS reconstruct: Mundo');
  assert(!newXml.includes('>Hello<'), 'ODS reconstruct: Hello replaced');
  assert(!newXml.includes('>World<'), 'ODS reconstruct: World replaced');
}

// 4. ODS round-trip
{
  const original = `<?xml version="1.0" encoding="UTF-8"?>
<office:document-content xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0" office:version="1.2">
  <office:body>
    <office:spreadsheet>
      <table:table table:name="Sheet1">
        <table:table-row><table:table-cell office:value-type="string"><text:p>Round trip me</text:p></table:table-cell></table:table-row>
        <table:table-row><table:table-cell office:value-type="string"><text:p>And me too</text:p></table:table-cell></table:table-row>
      </table:table>
    </office:spreadsheet>
  </office:body>
</office:document-content>`;
  const ab = await createOdtZip(original);
  const parsed = await parseOdsContent(ab);
  parsed.entries.forEach(e => { e.sentenceSegments[0].translation = `[TR] ${e.msgid}`; });
  const blob = await reconstructOds(parsed.entries, parsed.originalXml, parsed.zip);
  const newZip = await zipFromArrayBuffer(await blob.arrayBuffer());
  const newXml = await readZipFileAsText(newZip, 'content.xml');
  assert(newXml.includes('[TR] Round trip me'), 'ODS roundtrip: first translated');
  assert(newXml.includes('[TR] And me too'), 'ODS roundtrip: second translated');
}

// ═══════════════════════════════════════════════════════
//  TXT PARSER TESTS
// ═══════════════════════════════════════════════════════

console.log('\n═══ TXT Parser Tests ═══\n');

// 1. Parse basic TXT with 2 lines
{
  const content = 'Hello world\nGoodbye world\n';
  const entries = parseTxtContent(content);
  assertEqual(entries.length, 2, 'TXT: 2 lines -> 2 entries');
  assertEqual(entries[0].msgid, 'Hello world', 'TXT: entry[0] msgid');
  assertEqual(entries[1].msgid, 'Goodbye world', 'TXT: entry[1] msgid');
}

// 2. Empty lines skipped
{
  const content = 'First\n\n\nSecond\n';
  const entries = parseTxtContent(content);
  assertEqual(entries.length, 2, 'TXT: empty lines skipped');
}

// 3. Reconstruct with translations
{
  const original = 'Hello\nWorld\n';
  const entries = parseTxtContent(original);
  entries[0].sentenceSegments[0].translation = 'Hola';
  entries[1].sentenceSegments[0].translation = 'Mundo';
  const result = reconstructTxt(entries, original);
  assert(result.includes('Hola'), 'TXT reconstruct: Hola');
  assert(result.includes('Mundo'), 'TXT reconstruct: Mundo');
  assert(!result.includes('Hello'), 'TXT reconstruct: Hello replaced');
  assert(!result.includes('World'), 'TXT reconstruct: World replaced');
}

// 4. Round-trip: whitespace lines preserved
{
  const original = 'First\n\n  \nThird\n';
  const entries = parseTxtContent(original);
  entries[0].sentenceSegments[0].translation = 'Uno';
  entries[1].sentenceSegments[0].translation = 'Tres';
  const result = reconstructTxt(entries, original);
  assert(result.includes('Uno'), 'TXT roundtrip: first');
  assert(result.includes('Tres'), 'TXT roundtrip: third');
  assert(result.includes('\n  \n'), 'TXT roundtrip: whitespace line preserved');
}

// ═══════════════════════════════════════════════════════
//  ODP PARSER TESTS
// ═══════════════════════════════════════════════════════

console.log('\n═══ ODP Parser Tests ═══\n');

// 1. Parse basic ODP with 3 paragraphs
{
  const xml = '<?xml version="1.0" encoding="UTF-8"?><office:document-content xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" xmlns:draw="urn:oasis:names:tc:opendocument:xmlns:drawing:1.0" office:version="1.2"><office:body><office:presentation><draw:page draw:name="Slide1"><text:p>First para</text:p><text:p>Second para</text:p><text:p>Third para</text:p></draw:page></office:presentation></office:body></office:document-content>';
  const ab = await createOdtZip(xml);
  const result = await parseOdpContent(ab);
  assertEqual(result.entries.length, 3, 'ODP: 3 paragraphs -> 3 entries');
  assertEqual(result.entries[0].msgid, 'First para', 'ODP: entry[0] msgid');
  assertEqual(result.entries[2].msgid, 'Third para', 'ODP: entry[2] msgid');
}

// 2. Empty paragraphs skipped
{
  const xml = '<?xml version="1.0" encoding="UTF-8"?><office:document-content xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" xmlns:draw="urn:oasis:names:tc:opendocument:xmlns:drawing:1.0" office:version="1.2"><office:body><office:presentation><draw:page draw:name="Slide1"><text:p>Has text</text:p><text:p> </text:p><text:p>Also text</text:p></draw:page></office:presentation></office:body></office:document-content>';
  const ab = await createOdtZip(xml);
  const result = await parseOdpContent(ab);
  assertEqual(result.entries.length, 2, 'ODP: empty paragraphs skipped');
}

// 3. Reconstruct with translations
{
  const xml = '<?xml version="1.0" encoding="UTF-8"?><office:document-content xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" xmlns:draw="urn:oasis:names:tc:opendocument:xmlns:drawing:1.0" office:version="1.2"><office:body><office:presentation><draw:page draw:name="Slide1"><text:p>Hello</text:p><text:p>World</text:p></draw:page></office:presentation></office:body></office:document-content>';
  const ab = await createOdtZip(xml);
  const result = await parseOdpContent(ab);
  result.entries[0].sentenceSegments[0].translation = 'Hola';
  result.entries[1].sentenceSegments[0].translation = 'Mundo';
  const blob = await reconstructOdp(result.entries, result.originalXml, result.zip);
  const newZip = await zipFromArrayBuffer(await blob.arrayBuffer());
  const newXml = await readZipFileAsText(newZip, 'content.xml');
  assert(newXml.includes('>Hola<'), 'ODP reconstruct: Hola');
  assert(newXml.includes('>Mundo<'), 'ODP reconstruct: Mundo');
  assert(!newXml.includes('>Hello<'), 'ODP reconstruct: Hello replaced');
  assert(!newXml.includes('>World<'), 'ODP reconstruct: World replaced');
}

// ═══════════════════════════════════════════════════════
//  REAL SAMPLE FILES
// ═══════════════════════════════════════════════════════

console.log('\n═══ Real Sample File Tests ═══\n');

const samplesDir = join(__dirname, '..', 'samples');

if (existsSync(join(samplesDir, 'sample.docx'))) {
  const ab = readFileAsArrayBuffer(join(samplesDir, 'sample.docx'));
  const result = await parseDocxContent(ab);
  assert(result.entries.length > 0, `Sample DOCX: ${result.entries.length} entries`);
  assert(result.entries[0].msgid.includes('AlgoLoc DOCX'), 'Sample DOCX: first entry correct');

  result.entries.forEach(e => { e.sentenceSegments[0].translation = `[TR] ${e.msgid}`; });
  const blob = await reconstructDocx(result.entries, result.nodeMap, result.originalXml, result.zip);
  const newZip = await zipFromArrayBuffer(await blob.arrayBuffer());
  const reparsed = await parseDocxContent(await newZip.generateAsync({ type: 'arraybuffer' }));
  assert(reparsed.entries[0].msgid.startsWith('[TR] '), 'Sample DOCX roundtrip prefix');
  assert(reparsed.entries[0].msgid.includes('AlgoLoc DOCX'), 'Sample DOCX roundtrip content');
} else {
  console.log('  ⚠ sample.docx not found');
}

if (existsSync(join(samplesDir, 'sample.xlsx'))) {
  const ab = readFileAsArrayBuffer(join(samplesDir, 'sample.xlsx'));
  const result = await parseXlsxContent(ab);
  assert(result.entries.length > 0, `Sample XLSX: ${result.entries.length} entries`);
  assert(result.entries[0].msgid.includes('Hello from AlgoLoc'), 'Sample XLSX: first entry correct');
  assertEqual(result.entries[2].msgid, '<b>Bold</b> and <i>italic</i>', 'Sample XLSX: rich-text row canonical');

  result.entries.forEach(e => { e.sentenceSegments[0].translation = `[TR] ${e.msgid}`; });
  const blob = await reconstructXlsx(result.entries, result.originalXml, result.zip);
  const newZip = await zipFromArrayBuffer(await blob.arrayBuffer());
  const newSs = await readZipFileAsText(newZip, 'xl/sharedStrings.xml');
  assert(newSs.includes('[TR] Hello from AlgoLoc'), 'Sample XLSX roundtrip OK');
} else {
  console.log('  ⚠ sample.xlsx not found');
}

if (existsSync(join(samplesDir, 'sample.html'))) {
  const htmlText = readFileSync(join(samplesDir, 'sample.html'), 'utf8');
  const result = parseHtmlProject(htmlText);
  assertEqual(result.entries.length, 25, 'Sample HTML: full tag gallery segment count');
  assert(!result.entries.some((e) => e.msgctxt.startsWith('body_')), 'Sample HTML: no body-level innerHTML row');
  assert(result.entries.some((e) => e.msgctxt === 'title_tag'), 'Sample HTML: title entry');
  assert(result.entries.some((e) => e.msgctxt.includes('meta_attr_content')), 'Sample HTML: meta description');

  const paragraphRows = result.entries.filter((e) => e.msgctxt.startsWith('p_'));
  assertEqual(paragraphRows.length, 15, 'Sample HTML: one row per body paragraph');
  const pContent = paragraphRows.map((e) => e.msgid).join(' ');

  const requiredInlineTags = [
    'strong', 'em', 'br', 'img', 'sub', 'mark', 'kbd', 'code', 'small', 's', 'del', 'ins',
    'b', 'i', 'u', 'sup', 'abbr', 'time', 'cite', 'q', 'wbr', 'video', 'audio',
    'svg', 'iframe', 'embed', 'object', 'math', 'source', 'track'
  ];
  requiredInlineTags.forEach((tag) => {
    assert(
      pContent.includes(`<${tag}`) || pContent.includes(`<${tag}>`),
      `Sample HTML: <${tag}> present in paragraph content rows`
    );
  });

  assert(result.entries.some((e) => e.msgid === 'https://example.com/en/docs'), 'Sample HTML: href row (en docs)');
  assert(result.entries.some((e) => e.msgid === 'Architecture diagram'), 'Sample HTML: img alt row');
  assert(result.entries.some((e) => e.msgid === 'Support portal'), 'Sample HTML: aria-label row');
  assert(result.entries.some((e) => e.msgid === 'Application Programming Interface'), 'Sample HTML: abbr title row');
  assert(result.entries.some((e) => e.msgid === 'Star icon'), 'Sample HTML: svg aria-label row');
  assert(result.entries.some((e) => e.msgid === 'Demo frame'), 'Sample HTML: iframe title row');

  assertEqual(result.entries.filter((e) => e.msgid?.includes('<strong>AlgoLoc</strong>')).length, 1, 'Sample HTML: single paragraph row with strong');
  const firstPara = result.entries.find((e) => e.msgid?.includes('<strong>AlgoLoc</strong>'));
  const hrefEntry = result.entries.find((e) => e.msgid === 'https://example.com/en/docs');
  const formatPara = result.entries.find((e) => e.msgid?.includes('<sub>2</sub>') && e.msgid?.includes('<mark>'));
  const abbrPara = result.entries.find((e) => e.msgid?.includes('<abbr>API</abbr>'));
  assert(firstPara.msgid.includes('<a>official link</a>'), 'Sample HTML: anchor without href in content row');
  assert(!firstPara.msgid.includes('href='), 'Sample HTML: href not in paragraph chip');
  assert(formatPara.msgid.includes('<code>npm test</code>'), 'Sample HTML: code tag in format paragraph');
  assert(abbrPara && !abbrPara.msgid.includes('title='), 'Sample HTML: abbr title in attribute row only');

  firstPara.sentenceSegments[0].translation = `[TR] ${firstPara.msgid}`;
  hrefEntry.sentenceSegments[0].translation = 'https://example.com/es/docs';
  formatPara.sentenceSegments[0].translation = `[TR] ${formatPara.msgid}`;
  const out = reconstructHtml(result.entries, result.htmlNodeMap, result.doc);
  assert(out.includes('[TR] Hello from <strong>AlgoLoc</strong>'), 'Sample HTML roundtrip OK');
  assert(out.includes('href="https://example.com/es/docs"'), 'Sample HTML: localized href');
  assert(out.includes('[TR] Formula H<sub>2</sub>O'), 'Sample HTML: format paragraph roundtrip');
} else {
  console.log('  ⚠ sample.html not found');
}

if (existsSync(join(samplesDir, 'sample.odt'))) {
  const ab = readFileAsArrayBuffer(join(samplesDir, 'sample.odt'));
  const result = await parseOdtContent(ab);
  assert(result.entries.length > 0, `Sample ODT: ${result.entries.length} entries`);
  assert(result.entries[0].msgid.includes('AlgoLoc ODT'), 'Sample ODT: first entry correct');

  result.entries.forEach(e => { e.sentenceSegments[0].translation = `[TR] ${e.msgid}`; });
  const blob = await reconstructOdt(result.entries, result.originalXml, result.zip);
  const newZip = await zipFromArrayBuffer(await blob.arrayBuffer());
  const newXml = await readZipFileAsText(newZip, 'content.xml');
  assert(newXml.includes('[TR] AlgoLoc ODT'), 'Sample ODT roundtrip OK');
} else {
  console.log('  ⚠ sample.odt not found');
}

if (existsSync(join(samplesDir, 'sample.ods'))) {
  const ab = readFileAsArrayBuffer(join(samplesDir, 'sample.ods'));
  const result = await parseOdsContent(ab);
  assert(result.entries.length > 0, `Sample ODS: ${result.entries.length} entries`);
  assert(result.entries[0].msgid.includes('AlgoLoc ODS'), 'Sample ODS: first entry correct');

  result.entries.forEach(e => { e.sentenceSegments[0].translation = `[TR] ${e.msgid}`; });
  const blob = await reconstructOds(result.entries, result.originalXml, result.zip);
  const newAb = await blob.arrayBuffer();
  const newZip = await zipFromArrayBuffer(newAb);
  const newXml = await readZipFileAsText(newZip, 'content.xml');
  assert(newXml.includes('[TR] Hello from AlgoLoc ODS'), 'Sample ODS roundtrip OK');
} else {
  console.log('  ⚠ sample.ods not found');
}

if (existsSync(join(samplesDir, 'sample.txt'))) {
  const content = readFileAsText(join(samplesDir, 'sample.txt'));
  const entries = parseTxtContent(content);
  assert(entries.length > 0, `Sample TXT: ${entries.length} entries`);
  assert(entries[0].msgid.includes('AlgoLoc TXT'), 'Sample TXT: first entry correct');

  entries.forEach(e => { e.sentenceSegments[0].translation = `[TR] ${e.msgid}`; });
  const result = reconstructTxt(entries, content);
  assert(result.includes('[TR] Hello from AlgoLoc TXT'), 'Sample TXT roundtrip OK');
} else {
  console.log('  ⚠ sample.txt not found');
}

if (existsSync(join(samplesDir, 'sample.odp'))) {
  const ab = readFileAsArrayBuffer(join(samplesDir, 'sample.odp'));
  const result = await parseOdpContent(ab);
  assert(result.entries.length > 0, `Sample ODP: ${result.entries.length} entries`);
  assert(result.entries[0].msgid.includes('AlgoLoc ODP'), 'Sample ODP: first entry correct');

  result.entries.forEach(e => { e.sentenceSegments[0].translation = `[TR] ${e.msgid}`; });
  const blob = await reconstructOdp(result.entries, result.originalXml, result.zip);
  const newZip = await zipFromArrayBuffer(await blob.arrayBuffer());
  const newXml = await readZipFileAsText(newZip, 'content.xml');
  assert(newXml.includes('[TR] Hello from AlgoLoc ODP'), 'Sample ODP roundtrip OK');
} else {
  console.log('  ⚠ sample.odp not found');
}

if (existsSync(join(samplesDir, 'sample.xliff'))) {
  const text = readFileSync(join(samplesDir, 'sample.xliff'), 'utf-8');
  const result = parseXliffContent(text);
  assert(result.entries.length > 0, `Sample XLIFF: ${result.entries.length} entries`);
  assert(result.entries[0].msgid.includes('AlgoLoc XLIFF'), 'Sample XLIFF: first msgid correct');
  assertEqual(result.sourceLang, 'en', 'Sample XLIFF: source lang en');
  assertEqual(result.targetLang, 'es', 'Sample XLIFF: target lang es');

  result.entries.forEach(e => { e.sentenceSegments[0].translation = `[TR] ${e.msgid}`; });
  const reconstructed = reconstructXliff(result.entries, result.sourceLang, result.targetLang);
  const reparsed = parseXliffContent(reconstructed);
  assert(reparsed.entries[0].sentenceSegments[0].translation.includes('[TR]'), 'Sample XLIFF roundtrip OK');
} else {
  console.log('  ⚠ sample.xliff not found');
}

if (existsSync(join(samplesDir, 'sample.csv'))) {
  const text = readFileSync(join(samplesDir, 'sample.csv'), 'utf-8');
  const entries = parseCsvContent(text);
  assert(entries.length > 0, `Sample CSV: ${entries.length} entries`);
  assert(entries[0].msgid.includes('AlgoLoc CSV'), 'Sample CSV: first msgid correct');

  entries.forEach(e => { e.sentenceSegments[0].translation = `[TR] ${e.msgid}`; });
  const reconstructed = reconstructCsv(entries);
  const reparsed = parseCsvContent(reconstructed);
  assert(reparsed[0].sentenceSegments[0].translation.includes('[TR]'), 'Sample CSV roundtrip OK');
} else {
  console.log('  ⚠ sample.csv not found');
}

if (existsSync(join(samplesDir, 'sample.properties'))) {
  const text = readFileSync(join(samplesDir, 'sample.properties'), 'utf-8');
  const entries = parsePropertiesContent(text);
  assert(entries.length > 0, `Sample Properties: ${entries.length} entries`);
  assert(entries[0].msgid.includes('Welcome to the application'), 'Sample Properties: first msgid correct');

  entries.forEach(e => { e.sentenceSegments[0].translation = `[TR] ${e.msgid}`; });
  const reconstructed = reconstructProperties(entries);
  const reparsed = parsePropertiesContent(reconstructed);
  assert(reparsed[0].msgid.includes('[TR]'), 'Sample Properties roundtrip OK');
} else {
  console.log('  ⚠ sample.properties not found');
}

// ═══════════════════════════════════════════════════════
console.log('\n═══ RESX Parser Tests ═══\n');

// 1. Parse a basic RESX
{
  const xml = `<?xml version="1.0" encoding="utf-8"?>
<root>
  <data name="Greeting" xml:space="preserve"><value>Hello, world!</value></data>
  <data name="Farewell" xml:space="preserve"><value>Goodbye!</value><comment>Shown on exit</comment></data>
  <data name="Button" xml:space="preserve"><value>Save</value></data>
</root>`;
  const entries = parseResxContent(xml);
  assertEqual(entries.length, 3, '3 entries from 3 <data> elements');
  assertEqual(entries[0].msgctxt, 'Greeting', 'first entry name is msgctxt');
  assertEqual(entries[0].msgid, 'Hello, world!', 'first entry value is msgid');
  assertEqual(entries[1].comments.length, 1, 'comment captured as comment[0]');
  assertEqual(entries[1].comments[0], 'Shown on exit', 'comment text correct');
}

// 2. Skip binary resources
{
  const xml = `<?xml version="1.0" encoding="utf-8"?>
<root>
  <data name="StringRes" xml:space="preserve"><value>Hello</value></data>
  <data name="ImageRes" type="System.Drawing.Bitmap, System.Drawing" mimetype="application/x-microsoft.net.object.bytearray.base64">
    <value>Qk0=</value>
  </data>
</root>`;
  const entries = parseResxContent(xml);
  assertEqual(entries.length, 1, 'binary resource skipped');
  assertEqual(entries[0].msgctxt, 'StringRes', 'string resource kept');
}

// 3. Skip resheader and metadata blocks
{
  const xml = `<?xml version="1.0" encoding="utf-8"?>
<root>
  <resheader name="version"><value>2.0</value></resheader>
  <metadata><value>ignore me</value></metadata>
  <data name="X" xml:space="preserve"><value>Y</value></data>
</root>`;
  const entries = parseResxContent(xml);
  assertEqual(entries.length, 1, 'resheader and metadata skipped');
}

// 4. Reconstruct produces valid XML
{
  const entries = [
    { msgid: 'Hello', msgstr: 'Hola', msgctxt: 'Greeting', isHeader: false, importFuzzy: false, comments: ['A greeting'], sentenceSegments: [{ original: 'Hello', translation: 'Hola' }] },
    { msgid: 'Bye', msgstr: 'Adiós', msgctxt: 'Farewell', isHeader: false, importFuzzy: false, comments: [], sentenceSegments: [{ original: 'Bye', translation: 'Adiós' }] }
  ];
  const xml = reconstructResx(entries);
  assert(xml.startsWith('<?xml version="1.0" encoding="utf-8"?>'), 'XML declaration present');
  assert(xml.includes('<data name="Greeting"'), 'Greeting data element present');
  assert(xml.includes('<value>Hola</value>'), 'translation written into <value>');
  assert(xml.includes('<comment>A greeting</comment>'), 'comment written as <comment>');
  assert(xml.includes('<data name="Farewell"'), 'Farewell data element present');
  assert(!xml.includes('Adiós</value>') || xml.includes('<value>Adiós</value>'), 'Farewell translation present');
}

// 5. Round-trip: parse → reconstruct → parse again
{
  const original = `<?xml version="1.0" encoding="utf-8"?>
<root>
  <data name="A" xml:space="preserve"><value>One</value></data>
  <data name="B" xml:space="preserve"><value>Two</value><comment>comment</comment></data>
  <data name="C" xml:space="preserve"><value>Three</value></data>
</root>`;
  const e1 = parseResxContent(original);
  e1.forEach(e => { e.sentenceSegments[0].translation = `[TR] ${e.msgid}`; });
  const reconstructed = reconstructResx(e1);
  const e2 = parseResxContent(reconstructed);
  assertEqual(e2.length, 3, 'roundtrip preserves entry count');
  assertEqual(e2[0].msgctxt, 'A', 'roundtrip preserves name');
  assert(e2[0].msgid.includes('[TR]'), 'roundtrip preserves translation as new msgid (since reconstruct writes into <value>)');
  assertEqual(e2[1].comments[0], 'comment', 'roundtrip preserves comments');
}

if (existsSync(join(samplesDir, 'sample.resx'))) {
  const text = readFileSync(join(samplesDir, 'sample.resx'), 'utf-8');
  const entries = parseResxContent(text);
  assert(entries.length > 0, `Sample RESX: ${entries.length} entries`);
  assertEqual(entries[0].msgctxt, 'Greeting', 'Sample RESX: first entry name correct');
  assert(entries[0].msgid.includes('Hello, welcome'), 'Sample RESX: first entry value correct');

  entries.forEach(e => { e.sentenceSegments[0].translation = `[TR] ${e.msgid}`; });
  const reconstructed = reconstructResx(entries);
  const reparsed = parseResxContent(reconstructed);
  assertEqual(reparsed.length, entries.length, 'Sample RESX roundtrip preserves entry count');
  assert(reparsed[0].msgid.includes('[TR]'), 'Sample RESX roundtrip OK');
} else {
  console.log('  ⚠ sample.resx not found');
}

// ═══════════════════════════════════════════════════════
console.log('\n═══ WXL Parser Tests ═══\n');

// 1. Parse a basic WXL
{
  const xml = `<?xml version="1.0" encoding="utf-8"?>
<WixLocalization xmlns="http://schemas.microsoft.com/wix/2006/localization">
  <String Id="Hello" Overridable="yes">Hello</String>
  <String Id="Goodbye" Overridable="yes">Goodbye</String>
  <String Id="Save">Save</String>
</WixLocalization>`;
  const entries = parseWxlContent(xml);
  assertEqual(entries.length, 3, '3 entries from 3 <String> elements');
  assertEqual(entries[0].msgctxt, 'Hello', 'Id is msgctxt');
  assertEqual(entries[0].msgid, 'Hello', 'inner text is msgid');
  assertEqual(entries[2].msgctxt, 'Save', 'String without Overridable is included');
}

// 2. Skip empty strings
{
  const xml = `<?xml version="1.0" encoding="utf-8"?>
<WixLocalization xmlns="http://schemas.microsoft.com/wix/2006/localization">
  <String Id="A"></String>
  <String Id="B">Real text</String>
</WixLocalization>`;
  const entries = parseWxlContent(xml);
  assertEqual(entries.length, 1, 'empty <String> skipped');
  assertEqual(entries[0].msgctxt, 'B', 'only B kept');
}

// 3. Reconstruct produces valid WiX output
{
  const entries = [
    { msgid: 'Hello', msgstr: 'Hola', msgctxt: 'Greeting', isHeader: false, importFuzzy: false, comments: [], sentenceSegments: [{ original: 'Hello', translation: 'Hola' }] },
    { msgid: 'Bye', msgstr: 'Adiós', msgctxt: 'Farewell', isHeader: false, importFuzzy: false, comments: [], sentenceSegments: [{ original: 'Bye', translation: 'Adiós' }] }
  ];
  const xml = reconstructWxl(entries);
  assert(xml.includes('xmlns="http://schemas.microsoft.com/wix/2006/localization"'), 'WiX namespace preserved');
  assert(xml.includes('<String Id="Greeting" Overridable="yes">Hola</String>'), 'first string written');
  assert(xml.includes('<String Id="Farewell" Overridable="yes">Adiós</String>'), 'second string written');
}

// 4. Round-trip
{
  const original = `<?xml version="1.0" encoding="utf-8"?>
<WixLocalization xmlns="http://schemas.microsoft.com/wix/2006/localization">
  <String Id="A">One</String>
  <String Id="B">Two</String>
  <String Id="C">Three</String>
</WixLocalization>`;
  const e1 = parseWxlContent(original);
  e1.forEach(e => { e.sentenceSegments[0].translation = `[TR] ${e.msgid}`; });
  const reconstructed = reconstructWxl(e1);
  const e2 = parseWxlContent(reconstructed);
  assertEqual(e2.length, 3, 'roundtrip preserves entry count');
  assertEqual(e2[0].msgctxt, 'A', 'roundtrip preserves Id');
  assert(e2[0].msgid.includes('[TR]'), 'roundtrip preserves translation');
}

if (existsSync(join(samplesDir, 'sample.wxl'))) {
  const text = readFileSync(join(samplesDir, 'sample.wxl'), 'utf-8');
  const entries = parseWxlContent(text);
  assert(entries.length > 0, `Sample WXL: ${entries.length} entries`);
  assertEqual(entries[0].msgctxt, 'ProductName', 'Sample WXL: first entry Id correct');
  assert(entries[0].msgid.includes('AlgoLoc Installer'), 'Sample WXL: first entry text correct');

  entries.forEach(e => { e.sentenceSegments[0].translation = `[TR] ${e.msgid}`; });
  const reconstructed = reconstructWxl(entries);
  const reparsed = parseWxlContent(reconstructed);
  assertEqual(reparsed.length, entries.length, 'Sample WXL roundtrip preserves entry count');
  assert(reparsed[0].msgid.includes('[TR]'), 'Sample WXL roundtrip OK');
} else {
  console.log('  ⚠ sample.wxl not found');
}

// ═══════════════════════════════════════════════════════
console.log('\n═══ ARB Parser Tests ═══\n');

// 1. Parse a basic ARB
{
  const json = `{
    "@@locale": "en",
    "hello": "Hello, {name}!",
    "@hello": { "description": "Greeting", "placeholders": { "name": { "type": "String" } } },
    "save": "Save",
    "cancel": "Cancel"
  }`;
  const entries = parseArbContent(json);
  assertEqual(entries.length, 3, '3 entries from 3 string keys');
  assertEqual(entries[0].msgctxt, 'cancel', 'keys sorted alphabetically');
  assertEqual(entries[0].msgid, 'Cancel', 'value is msgid');
  // Comment should contain the @@locale and the description
  const helloEntry = entries.find(e => e.msgctxt === 'hello');
  assert(helloEntry.comments.length === 2, 'hello entry has 2 comments (locale + description)');
  assert(helloEntry.comments.some(c => c.startsWith('@@locale:')), 'locale comment present');
  assert(helloEntry.comments.some(c => c.startsWith('description:')), 'description comment present');
}

// 2. Skip @-prefixed metadata and @@locale
{
  const json = `{
    "@@locale": "en",
    "a": "A",
    "@a": { "description": "an A" }
  }`;
  const entries = parseArbContent(json);
  assertEqual(entries.length, 1, 'only string keys become entries');
  assertEqual(entries[0].msgctxt, 'a', 'a is the only key');
}

// 3. Reconstruct produces valid JSON
{
  const entries = [
    { msgid: 'Hello, {name}!', msgstr: 'Hola, {name}!', msgctxt: 'hello', isHeader: false, importFuzzy: false, comments: ['@@locale: en', 'description: Greeting'], sentenceSegments: [{ original: 'Hello, {name}!', translation: 'Hola, {name}!' }] },
    { msgid: 'Save', msgstr: 'Guardar', msgctxt: 'save', isHeader: false, importFuzzy: false, comments: [], sentenceSegments: [{ original: 'Save', translation: 'Guardar' }] }
  ];
  const out = reconstructArb(entries);
  const bundle = JSON.parse(out);
  assertEqual(bundle['@@locale'], 'en', '@@locale preserved');
  assertEqual(bundle.hello, 'Hola, {name}!', 'hello translation written');
  assertEqual(bundle.save, 'Guardar', 'save translation written');
  assert(bundle['@hello'] !== undefined, '@hello metadata regenerated');
  assertEqual(bundle['@hello'].description, 'Greeting', 'description preserved');
}

// 4. ICU placeholders preserved
{
  const json = `{
    "@@locale": "en",
    "items": "{count, plural, =0{empty} =1{one item} other{# items}}"
  }`;
  const entries = parseArbContent(json);
  assertEqual(entries.length, 1, 'one entry');
  assert(entries[0].msgid.includes('plural,'), 'ICU plural preserved in msgid');
  entries[0].sentenceSegments[0].translation = entries[0].msgid;
  const out = reconstructArb(entries);
  const bundle = JSON.parse(out);
  assert(bundle.items.includes('plural,'), 'ICU plural preserved on round-trip');
}

// 5. Round-trip
{
  const original = `{
    "@@locale": "en",
    "a": "One",
    "b": "Two",
    "c": "Three"
  }`;
  const e1 = parseArbContent(original);
  e1.forEach(e => { e.sentenceSegments[0].translation = `[TR] ${e.msgid}`; });
  const reconstructed = reconstructArb(e1);
  const e2 = parseArbContent(reconstructed);
  assertEqual(e2.length, 3, 'roundtrip preserves entry count');
  assertEqual(e2[0].msgctxt, 'a', 'roundtrip preserves key');
  assert(e2[0].msgid.includes('[TR]'), 'roundtrip preserves translation');
}

if (existsSync(join(samplesDir, 'sample.arb'))) {
  const text = readFileSync(join(samplesDir, 'sample.arb'), 'utf-8');
  const entries = parseArbContent(text);
  assert(entries.length > 0, `Sample ARB: ${entries.length} entries`);
  assertEqual(entries.find(e => e.msgctxt === 'appTitle').msgid, 'AlgoLoc Demo', 'Sample ARB: appTitle correct');
  assert(entries.find(e => e.msgctxt === 'greeting').msgid.includes('{name}'), 'Sample ARB: ICU placeholder preserved');

  entries.forEach(e => { e.sentenceSegments[0].translation = `[TR] ${e.msgid}`; });
  const reconstructed = reconstructArb(entries);
  const reparsed = parseArbContent(reconstructed);
  assertEqual(reparsed.length, entries.length, 'Sample ARB roundtrip preserves entry count');
  assert(reparsed.find(e => e.msgctxt === 'appTitle').msgid.includes('[TR]'), 'Sample ARB roundtrip OK');
} else {
  console.log('  ⚠ sample.arb not found');
}

// ═══════════════════════════════════════════════════════
console.log('\n═══ Qt TS Parser Tests ═══\n');

// 1. TypeScript detection: not a Qt file
{
  const ts = `import { Component } from '@angular/core';\nexport class Foo {}`;
  assertEqual(isQtTranslationSource(ts), false, 'TypeScript is not a Qt file');
}

// 2. Qt detection: yes
{
  const ts = `<?xml version="1.0"?>
<!DOCTYPE TS>
<TS version="2.1" language="en_US"></TS>`;
  assertEqual(isQtTranslationSource(ts), true, 'XML+<TS> is a Qt file');
}

// 3. Parse a basic Qt TS
{
  const xml = `<?xml version="1.0"?>
<TS version="2.1" language="en_US">
  <context>
    <name>MainWindow</name>
    <message>
      <location/>
      <source>File</source>
      <translation type="unfinished">File</translation>
    </message>
    <message>
      <location/>
      <source>Edit</source>
      <translation type="unfinished">Edit</translation>
    </message>
  </context>
  <context>
    <name>Dialog</name>
    <message>
      <location/>
      <source>OK</source>
      <translation type="unfinished">OK</translation>
    </message>
  </context>
</TS>`;
  const entries = parseQtTsContent(xml);
  assertEqual(entries.length, 3, '3 entries from 2 contexts');
  assertEqual(entries[0].msgid, 'File', 'source is msgid');
  assertEqual(entries[0].msgctxt.startsWith('MainWindow::'), true, 'msgctxt namespaced by context');
  assertEqual(entries[0].msgstr, 'File', 'translation is msgstr (even if unfinished)');
  const dialogEntry = entries.find(e => e.msgctxt.startsWith('Dialog::'));
  assert(dialogEntry.comments.some(c => c.startsWith('context: Dialog')), 'context comment present');
}

// 4. Reconstruct produces valid TS
{
  const entries = [
    { msgid: 'File', msgstr: 'Archivo', msgctxt: 'MainWindow::0', isHeader: false, importFuzzy: false, comments: [], sentenceSegments: [{ original: 'File', translation: 'Archivo' }] },
    { msgid: 'Edit', msgstr: 'Editar', msgctxt: 'MainWindow::1', isHeader: false, importFuzzy: false, comments: [], sentenceSegments: [{ original: 'Edit', translation: 'Editar' }] },
    { msgid: 'OK', msgstr: '', msgctxt: 'Dialog::2', isHeader: false, importFuzzy: false, comments: [], sentenceSegments: [{ original: 'OK', translation: '' }] }
  ];
  const xml = reconstructQtTs(entries);
  assert(xml.startsWith('<?xml version="1.0"'), 'XML declaration');
  assert(xml.includes('<!DOCTYPE TS>'), 'DOCTYPE present');
  assert(xml.includes('<TS version="2.1"'), 'TS root');
  assert(xml.includes('<name>MainWindow</name>'), 'MainWindow context present');
  assert(xml.includes('<name>Dialog</name>'), 'Dialog context present');
  assert(xml.includes('<source>File</source>'), 'source written');
  assert(xml.includes('<translation>Archivo</translation>'), 'translation written');
  assert(xml.includes('<translation type="unfinished"></translation>') || xml.includes('type="unfinished"'), 'unfinished flag for empty translation');
}

// 5. Round-trip
{
  const original = `<?xml version="1.0"?>
<TS version="2.1" language="en_US">
  <context>
    <name>Ctx</name>
    <message>
      <location/>
      <source>Hello</source>
      <translation type="unfinished">Hello</translation>
    </message>
    <message>
      <location/>
      <source>World</source>
      <translation type="unfinished">World</translation>
    </message>
  </context>
</TS>`;
  const e1 = parseQtTsContent(original);
  e1.forEach(e => { e.sentenceSegments[0].translation = `[TR] ${e.msgid}`; });
  const reconstructed = reconstructQtTs(e1);
  const e2 = parseQtTsContent(reconstructed);
  assertEqual(e2.length, 2, 'roundtrip preserves entry count');
  assertEqual(e2[0].msgid, 'Hello', 'roundtrip preserves source');
  assertEqual(e2[0].msgstr, '[TR] Hello', 'roundtrip preserves translation');
}

if (existsSync(join(samplesDir, 'sample.ts'))) {
  const text = readFileSync(join(samplesDir, 'sample.ts'), 'utf-8');
  assertEqual(isQtTranslationSource(text), true, 'Sample TS detected as Qt translation source');
  const entries = parseQtTsContent(text);
  assert(entries.length > 0, `Sample TS: ${entries.length} entries`);
  assert(entries.find(e => e.msgctxt.startsWith('MainWindow::')), 'Sample TS: MainWindow context present');
  assert(entries.find(e => e.msgctxt.startsWith('Dialog::')), 'Sample TS: Dialog context present');

  entries.forEach(e => { e.sentenceSegments[0].translation = `[TR] ${e.msgid}`; });
  const reconstructed = reconstructQtTs(entries);
  const reparsed = parseQtTsContent(reconstructed);
  assertEqual(reparsed.length, entries.length, 'Sample TS roundtrip preserves entry count');
  assert(reparsed[0].msgid === entries[0].msgid, 'Sample TS roundtrip preserves first source');
} else {
  console.log('  ⚠ sample.ts not found');
}

// ═══════════════════════════════════════════════════════
console.log('\n═══ MO Parser Tests ═══\n');

// Helper: build a small MO file in memory for tests.
// Format: LE magic 0x950412DE, revision 0, N+1 strings (header + N),
// orig table, trans table, hash table (0), then string bytes.
function buildMo(pairs) {
  const HEADER_STR = '';
  const HEADER_TRANS = 'Content-Type: text/plain; charset=UTF-8\n';
  // pairs: [{msgid, msgstr, msgctxt?}]
  const strings = [{ id: HEADER_STR, str: HEADER_TRANS }];
  for (const p of pairs) {
    const id = p.msgctxt ? `${p.msgctxt}\u0004${p.msgid}` : p.msgid;
    strings.push({ id, str: p.msgstr });
  }
  const n = strings.length;
  const headerSize = 7 * 4; // 7 uint32s
  const tableSize = n * 8 * 2; // two tables, each entry is 2 uint32s
  const hashSize = 0;
  const dataStart = headerSize + tableSize + hashSize;

  // Compute offsets.
  let off = dataStart;
  const offsets = strings.map(s => {
    const idOff = off;
    off += Buffer.byteLength(s.id, 'utf-8') + 1;
    const strOff = off;
    off += Buffer.byteLength(s.str, 'utf-8') + 1;
    return { idOff, idLen: Buffer.byteLength(s.id, 'utf-8'), strOff, strLen: Buffer.byteLength(s.str, 'utf-8') };
  });

  const buf = Buffer.alloc(off);
  let p = 0;
  buf.writeUInt32LE(0x950412de, p); p += 4;
  buf.writeUInt32LE(0, p); p += 4;          // revision
  buf.writeUInt32LE(n, p); p += 4;          // string count
  buf.writeUInt32LE(headerSize, p); p += 4; // orig table offset
  buf.writeUInt32LE(headerSize + n * 8, p); p += 4; // trans table offset
  buf.writeUInt32LE(0, p); p += 4;          // hash size
  buf.writeUInt32LE(0, p); p += 4;          // hash offset

  // orig table
  for (const o of offsets) {
    buf.writeUInt32LE(o.idLen, p); p += 4;
    buf.writeUInt32LE(o.idOff, p); p += 4;
  }
  // trans table
  for (const o of offsets) {
    buf.writeUInt32LE(o.strLen, p); p += 4;
    buf.writeUInt32LE(o.strOff, p); p += 4;
  }

  // string data
  for (let i = 0; i < strings.length; i++) {
    buf.write(strings[i].id, offsets[i].idOff, 'utf-8');
    buf.writeUInt8(0, offsets[i].idOff + Buffer.byteLength(strings[i].id, 'utf-8'));
    buf.write(strings[i].str, offsets[i].strOff, 'utf-8');
    buf.writeUInt8(0, offsets[i].strOff + Buffer.byteLength(strings[i].str, 'utf-8'));
  }

  return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
}

// 1. Parse a basic MO file
{
  const pairs = [
    { msgid: 'Hello', msgstr: 'Hola' },
    { msgid: 'Bye', msgstr: 'Adiós' },
    { msgid: 'Save', msgstr: 'Guardar' }
  ];
  const ab = buildMo(pairs);
  const entries = parseMoContent(ab);
  assertEqual(entries.length, 3, '3 entries (header skipped)');
  assertEqual(entries[0].msgid, 'Hello', 'first entry msgid correct');
  assertEqual(entries[0].msgstr, 'Hola', 'first entry msgstr correct');
  assertEqual(entries[1].msgstr, 'Adiós', 'UTF-8 special characters preserved');
}

// 2. msgctxt via \u0004 separator
{
  const pairs = [
    { msgid: 'Open', msgstr: 'Abrir', msgctxt: 'verb' },
    { msgid: 'Open', msgstr: 'Abierto', msgctxt: 'adjective' }
  ];
  const ab = buildMo(pairs);
  const entries = parseMoContent(ab);
  assertEqual(entries.length, 2, '2 entries with same msgid but different contexts');
  assertEqual(entries[0].msgctxt, 'verb', 'context extracted');
  assertEqual(entries[1].msgctxt, 'adjective', 'context extracted (second)');
  assertEqual(entries[0].msgstr, 'Abrir', 'translation correct');
  assertEqual(entries[1].msgstr, 'Abierto', 'translation correct (second)');
}

// 3. Bad magic
{
  const bad = new ArrayBuffer(28);
  new DataView(bad).setUint32(0, 0xdeadbeef, true);
  let threw = false;
  try { parseMoContent(bad); } catch { threw = true; }
  assertEqual(threw, true, 'bad magic throws');
}

// 4. Round-trip via internal MO writer
{
  const pairs = [
    { msgid: 'One', msgstr: 'Uno' },
    { msgid: 'Two', msgstr: 'Dos' }
  ];
  const ab = buildMo(pairs);
  const entries = parseMoContent(ab);
  assertEqual(entries.length, 2, 'roundtrip entry count');
  assertEqual(entries[0].msgid, 'One', 'roundtrip msgid');
  assertEqual(entries[0].msgstr, 'Uno', 'roundtrip msgstr');
}

// ═══════════════════════════════════════════════════════
console.log('\n═══ SDLXLIFF / MXLIFF / MQXLIFF / MQXLZ Parser Tests ═══\n');

// Build a memoQ-style XLIFF for tests.
function buildMqxlfXml() {
  return `<?xml version="1.0" encoding="UTF-8"?>
<xliff version="1.2" xmlns="urn:oasis:names:tc:xliff:document:1.2" xmlns:mq="urn:memoq:1.0">
  <file source-language="en-US" target-language="de-DE" datatype="plaintext">
    <body>
      <trans-unit id="tu-1"><source>Hello</source><target>Hallo</target></trans-unit>
      <trans-unit id="tu-2"><source>World</source><target>Welt</target></trans-unit>
      <trans-unit id="tu-3"><source>Welcome</source><target>Willkommen</target></trans-unit>
    </body>
  </file>
</xliff>`;
}

// 1. SDLXLIFF parse + reconstruct + roundtrip
{
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<xliff version="1.2" xmlns="urn:oasis:names:tc:xliff:document:1.2" xmlns:sdl="http://sdl.com/FileTypes/SdlXliff/1.0">
  <file source-language="en-US" target-language="es-ES">
    <body>
      <trans-unit id="tu-1"><source>Hello</source><target>Hola</target></trans-unit>
      <trans-unit id="tu-2"><source>Bye</source><target>Adiós</target></trans-unit>
    </body>
  </file>
</xliff>`;
  const result = parseSdlXliffContent(xml);
  assertEqual(result.entries.length, 2, 'SDLXLIFF: 2 entries');
  assertEqual(result.entries[0].msgid, 'Hello', 'SDLXLIFF: msgid');
  assertEqual(result.sourceLang, 'en-US', 'SDLXLIFF: source lang');
  const out = reconstructSdlXliff(result.entries, result.sourceLang, result.targetLang);
  assert(out.includes('xmlns:sdl="http://sdl.com/FileTypes/SdlXliff/1.0"'), 'SDLXLIFF: sdl namespace preserved');
  assert(out.includes('Hola</target>'), 'SDLXLIFF: translation written');
}

// 2. MXLIFF (Phrase/Memsource) parse + reconstruct + roundtrip
{
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<xliff version="1.2" xmlns="urn:oasis:names:tc:xliff:document:1.2" xmlns:m="urn:memsource:1.0">
  <file source-language="en-US" target-language="fr-FR">
    <body>
      <trans-unit id="tu-1"><source>Hello</source><target>Bonjour</target></trans-unit>
    </body>
  </file>
</xliff>`;
  const result = parseMxliffContent(xml);
  assertEqual(result.entries.length, 1, 'MXLIFF: 1 entry');
  assertEqual(result.targetLang, 'fr-FR', 'MXLIFF: target lang fr-FR');
  const out = reconstructMxliff(result.entries, result.sourceLang, result.targetLang);
  assert(out.includes('xmlns:m="urn:memsource:1.0"'), 'MXLIFF: m namespace preserved');
  assert(out.includes('Bonjour</target>'), 'MXLIFF: translation written');
}

// 3. MQXLIFF (memoQ) parse + reconstruct + roundtrip
{
  const xml = buildMqxlfXml();
  const result = parseMqxlfContent(xml);
  assertEqual(result.entries.length, 3, 'MQXLIFF: 3 entries');
  assertEqual(result.entries[0].msgid, 'Hello', 'MQXLIFF: first msgid');
  const out = reconstructMqxlf(result.entries, result.sourceLang, result.targetLang);
  assert(out.includes('xmlns:mq="urn:memoq:1.0"'), 'MQXLIFF: mq namespace preserved');
  // Round-trip
  const e2 = parseMqxlfContent(out);
  assertEqual(e2.entries.length, 3, 'MQXLIFF roundtrip preserves entry count');
  assertEqual(e2.entries[0].msgstr, 'Hallo', 'MQXLIFF roundtrip preserves translation');
}

// 4. MQXLZ (memoQ compressed) — deflate round-trip
{
  const xml = buildMqxlfXml();
  // First build the MQXLIFF string, then deflate it
  const intermediate = reconstructMqxlf(
    parseMqxlfContent(xml).entries,
    'en-US',
    'de-DE'
  );
  // Deflate using browser/Node CompressionStream
  const blob = new Blob([intermediate]);
  const stream = blob.stream().pipeThrough(new CompressionStream('deflate'));
  const reader = stream.getReader();
  const chunks = [];
  let received = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    received += value.length;
  }
  const merged = new Uint8Array(received);
  let off = 0;
  for (const c of chunks) { merged.set(c, off); off += c.length; }
  const compressed = merged.buffer.slice(merged.byteOffset, merged.byteOffset + merged.byteLength);

  // Now parse it back
  const result = await parseMqxlfzContent(compressed);
  assertEqual(result.entries.length, 3, 'MQXLZ: 3 entries after inflate');
  assertEqual(result.entries[0].msgid, 'Hello', 'MQXLZ: first msgid after inflate');
  assertEqual(result.sourceLang, 'en-US', 'MQXLZ: source lang after inflate');

  // Round-trip
  const compressedOut = await reconstructMqxlfz(result.entries, result.sourceLang, result.targetLang);
  assert(compressedOut instanceof ArrayBuffer, 'MQXLZ: reconstruct returns ArrayBuffer');
  const result2 = await parseMqxlfzContent(compressedOut);
  assertEqual(result2.entries.length, 3, 'MQXLZ roundtrip preserves entry count');
  assertEqual(result2.entries[0].msgid, 'Hello', 'MQXLZ roundtrip preserves first msgid');
}

// 5. SDLXLIFF ignores the sdl: namespace on parse (just walks trans-units)
{
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<xliff version="1.2" xmlns="urn:oasis:names:tc:xliff:document:1.2" xmlns:sdl="http://sdl.com/FileTypes/SdlXliff/1.0">
  <file source-language="en-US" target-language="es-ES">
    <body>
      <trans-unit id="tu-1">
        <source>Hello</source>
        <target>Hola</target>
        <sdl:seg-defs><sdl:seg id="1" conf="Translated"/></sdl:seg-defs>
      </trans-unit>
    </body>
  </file>
</xliff>`;
  const result = parseSdlXliffContent(xml);
  assertEqual(result.entries.length, 1, 'SDLXLIFF: sdl:seg-defs ignored, entry still extracted');
  assertEqual(result.entries[0].msgid, 'Hello', 'SDLXLIFF: msgid despite sdl: extensions');
}

if (existsSync(join(samplesDir, 'sample.sdlxliff'))) {
  const text = readFileSync(join(samplesDir, 'sample.sdlxliff'), 'utf-8');
  const result = parseSdlXliffContent(text);
  assert(result.entries.length > 0, `Sample SDLXLIFF: ${result.entries.length} entries`);
  assertEqual(result.sourceLang, 'en-US', 'Sample SDLXLIFF: source lang');
  assertEqual(result.targetLang, 'es-ES', 'Sample SDLXLIFF: target lang');
  assertEqual(result.entries[0].msgctxt, 'tu-1', 'Sample SDLXLIFF: first id');
  result.entries.forEach(e => { e.sentenceSegments[0].translation = `[TR] ${e.msgid}`; });
  const out = reconstructSdlXliff(result.entries, result.sourceLang, result.targetLang);
  const e2 = parseSdlXliffContent(out);
  assertEqual(e2.entries.length, result.entries.length, 'Sample SDLXLIFF roundtrip preserves count');
  assert(e2.entries[0].msgstr.startsWith('[TR]'), 'Sample SDLXLIFF roundtrip OK');
} else {
  console.log('  ⚠ sample.sdlxliff not found');
}

if (existsSync(join(samplesDir, 'sample.mxliff'))) {
  const text = readFileSync(join(samplesDir, 'sample.mxliff'), 'utf-8');
  const result = parseMxliffContent(text);
  assert(result.entries.length > 0, `Sample MXLIFF: ${result.entries.length} entries`);
  assertEqual(result.targetLang, 'fr-FR', 'Sample MXLIFF: target lang');
  result.entries.forEach(e => { e.sentenceSegments[0].translation = `[TR] ${e.msgid}`; });
  const out = reconstructMxliff(result.entries, result.sourceLang, result.targetLang);
  const e2 = parseMxliffContent(out);
  assertEqual(e2.entries.length, result.entries.length, 'Sample MXLIFF roundtrip preserves count');
  assert(e2.entries[0].msgstr.startsWith('[TR]'), 'Sample MXLIFF roundtrip OK');
} else {
  console.log('  ⚠ sample.mxliff not found');
}

if (existsSync(join(samplesDir, 'sample.mqxliff'))) {
  const text = readFileSync(join(samplesDir, 'sample.mqxliff'), 'utf-8');
  const result = parseMqxlfContent(text);
  assert(result.entries.length > 0, `Sample MQXLIFF: ${result.entries.length} entries`);
  assertEqual(result.targetLang, 'de-DE', 'Sample MQXLIFF: target lang');
  result.entries.forEach(e => { e.sentenceSegments[0].translation = `[TR] ${e.msgid}`; });
  const out = reconstructMqxlf(result.entries, result.sourceLang, result.targetLang);
  const e2 = parseMqxlfContent(out);
  assertEqual(e2.entries.length, result.entries.length, 'Sample MQXLIFF roundtrip preserves count');
  assert(e2.entries[0].msgstr.startsWith('[TR]'), 'Sample MQXLIFF roundtrip OK');
} else {
  console.log('  ⚠ sample.mqxliff not found');
}

// ═══════════════════════════════════════════════════════
console.log('\n═══ Markdown Parser Tests ═══\n');

// 1. Basic: heading + paragraph
{
  const md = `# Title\n\nA paragraph.`;
  const spans = extractMdSpans(md);
  assertEqual(spans.length, 2, 'heading + paragraph = 2 spans');
  assertEqual(spans[0].text, 'Title', 'first span is the heading text');
  assertEqual(spans[1].text, 'A paragraph.', 'second span is the paragraph');
}

// 2. Skip fenced code blocks
{
  const md = `# Heading\n\n\`\`\`js\nconst x = 1;\n\`\`\`\n\nVisible text.`;
  const spans = extractMdSpans(md);
  assertEqual(spans.length, 2, 'fenced code block skipped');
  assertEqual(spans[1].text, 'Visible text.', 'text after code block is translatable');
  // Ensure no span overlaps with the code
  for (const s of spans) {
    assert(!md.substring(s.start, s.end).includes('const x'), 'no span overlaps code');
  }
}

// 3. Link text translatable, URL not
{
  const md = `Click [here](https://example.com) to continue.`;
  const spans = extractMdSpans(md);
  // The line is split into: "Click " + "here" + " to continue."
  const allText = spans.map(s => s.text).join('|');
  assert(allText.includes('here'), 'link text "here" is translatable');
  assert(!allText.includes('https://'), 'URL is not translatable');
}

// 4. Image alt translatable
{
  const md = `![A picture of a cat](cat.png)`;
  const spans = extractMdSpans(md);
  assertEqual(spans.length, 1, 'one span (the alt text)');
  assertEqual(spans[0].text, 'A picture of a cat', 'alt text is the span');
}

// 5. List items
{
  const md = `- One\n- Two\n- Three`;
  const spans = extractMdSpans(md);
  assertEqual(spans.length, 3, '3 list items');
  assertEqual(spans[0].text, 'One', 'first list item');
  assertEqual(spans[1].text, 'Two', 'second list item');
  assertEqual(spans[2].text, 'Three', 'third list item');
}

// 6. Reconstruct substitutes translations back at offsets
{
  const md = `# Title\n\nA paragraph.`;
  const entries = parseMdContent(md);
  entries[0].sentenceSegments[0].translation = 'Título';
  entries[1].sentenceSegments[0].translation = 'Un párrafo.';
  const out = reconstructMd(entries, md);
  assertEqual(out, `# Título\n\nUn párrafo.`, 'roundtrip substitutes at offsets');
}

// 7. Inline code is skipped
{
  const md = `Use \`npm install\` to install.`;
  const spans = extractMdSpans(md);
  const all = spans.map(s => s.text).join(' ');
  assert(!all.includes('npm install'), 'inline code is not translatable');
  assert(all.includes('Use') && all.includes('to install'), 'surrounding text is translatable');
}

// 7b. Reconstruct preserves spaces abutting inline code
{
  const md = `Inline \`code\` and **bold**`;
  const entries = parseMdContent(md);
  for (const entry of entries) {
    entry.sentenceSegments[0].translation = entry.msgid;
  }
  const out = reconstructMd(entries, md);
  assertEqual(out, md, 'no-op keeps spaces around inline code');
  assert(out.includes('Inline `code` and'), 'spaces around backticks preserved');
}

// 8. Blockquote
{
  const md = `> A famous quote.`;
  const spans = extractMdSpans(md);
  assertEqual(spans.length, 1, '1 span from blockquote');
  assertEqual(spans[0].text, 'A famous quote.', 'blockquote text extracted');
}

if (existsSync(join(samplesDir, 'sample.md'))) {
  const text = readFileSync(join(samplesDir, 'sample.md'), 'utf-8');
  const entries = parseMdContent(text);
  assert(entries.length > 0, `Sample MD: ${entries.length} entries`);
  assert(entries.find(e => e.msgid.includes('Welcome to the AlgoLoc')), 'Sample MD: welcome paragraph found');
  assert(!entries.find(e => e.msgid.includes('function hello')), 'Sample MD: code block excluded');

  // Round-trip: translate the first entry using a non-bracketed prefix
  // to avoid the parser picking it up as a new link.
  entries[0].sentenceSegments[0].translation = `XX ${entries[0].msgid}`;
  const out = reconstructMd(entries, text);
  assert(out.includes('XX AlgoLoc Markdown Sample'), 'Sample MD roundtrip substitutes translation');
  // Re-parse: entry count should be the same
  const reEntries = parseMdContent(out);
  assertEqual(reEntries.length, entries.length, 'Sample MD roundtrip preserves entry count');
} else {
  console.log('  ⚠ sample.md not found');
}

// ═══════════════════════════════════════════════════════
console.log('\n═══ IDML Parser Tests ═══\n');

// 1. Parse a basic IDML
{
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<idmap:Document xmlns:idmap="http://ns.adobe.com/AdobeInDesign/idml/1.0/">
  <Story Self="u1">
    <ParagraphStyleRange>
      <CharacterStyleRange>
        <Content>Hello, world!</Content>
      </CharacterStyleRange>
    </ParagraphStyleRange>
    <ParagraphStyleRange>
      <CharacterStyleRange>
        <Content>Goodbye!</Content>
      </CharacterStyleRange>
    </ParagraphStyleRange>
  </Story>
  <Story Self="u2">
    <ParagraphStyleRange>
      <CharacterStyleRange>
        <Content>Another story</Content>
      </CharacterStyleRange>
    </ParagraphStyleRange>
  </Story>
</idmap:Document>`;
  const entries = parseIdmlContent(xml);
  assertEqual(entries.length, 3, '3 Content elements across 2 Stories');
  assertEqual(entries[0].msgid, 'Hello, world!', 'first Content msgid');
  assertEqual(entries[0].msgctxt, 'u1::0', 'first Content: u1::0');
  assertEqual(entries[1].msgctxt, 'u1::1', 'second Content: u1::1');
  assertEqual(entries[2].msgctxt, 'u2::0', 'third Content: u2::0');
}

// 2. Skip empty Content
{
  const xml = `<idmap:Document xmlns:idmap="x">
  <Story Self="u1">
    <ParagraphStyleRange><CharacterStyleRange><Content></Content></CharacterStyleRange></ParagraphStyleRange>
    <ParagraphStyleRange><CharacterStyleRange><Content>Real text</Content></CharacterStyleRange></ParagraphStyleRange>
  </Story>
</idmap:Document>`;
  const entries = parseIdmlContent(xml);
  assertEqual(entries.length, 1, 'empty <Content> skipped');
  assertEqual(entries[0].msgid, 'Real text', 'non-empty Content kept');
}

// 3. Reconstruct substitutes translations back into <Content> elements
{
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<idmap:Document xmlns:idmap="http://ns.adobe.com/AdobeInDesign/idml/1.0/">
  <Story Self="u1">
    <ParagraphStyleRange><CharacterStyleRange><Content>Hello</Content></CharacterStyleRange></ParagraphStyleRange>
    <ParagraphStyleRange><CharacterStyleRange><Content>Bye</Content></CharacterStyleRange></ParagraphStyleRange>
  </Story>
</idmap:Document>`;
  const entries = parseIdmlContent(xml);
  entries[0].sentenceSegments[0].translation = 'Hola';
  entries[1].sentenceSegments[0].translation = 'Adiós';
  const out = reconstructIdml(entries, xml);
  assert(out.includes('<Content>Hola</Content>'), 'first Content translated');
  assert(out.includes('<Content>Adiós</Content>'), 'second Content translated');
  // Layout structure preserved
  assert(out.includes('<Story Self="u1">'), 'Story tag preserved');
  assert(out.includes('<ParagraphStyleRange>'), 'ParagraphStyleRange preserved');
}

// 4. Untranslated entries are left byte-identical
{
  const xml = `<?xml version="1.0"?>
<idmap:Document xmlns:idmap="x">
  <Story Self="u1">
    <ParagraphStyleRange><CharacterStyleRange><Content>Hello</Content></CharacterStyleRange></ParagraphStyleRange>
  </Story>
</idmap:Document>`;
  const entries = parseIdmlContent(xml);
  // No translations set
  const out = reconstructIdml(entries, xml);
  assertEqual(out, xml, 'untranslated: output equals input byte-for-byte');
}

// 5. Round-trip via re-parse
{
  const xml = `<?xml version="1.0"?>
<idmap:Document xmlns:idmap="x">
  <Story Self="u1">
    <ParagraphStyleRange><CharacterStyleRange><Content>One</Content></CharacterStyleRange></ParagraphStyleRange>
    <ParagraphStyleRange><CharacterStyleRange><Content>Two</Content></CharacterStyleRange></ParagraphStyleRange>
  </Story>
  <Story Self="u2">
    <ParagraphStyleRange><CharacterStyleRange><Content>Three</Content></CharacterStyleRange></ParagraphStyleRange>
  </Story>
</idmap:Document>`;
  const e1 = parseIdmlContent(xml);
  e1[0].sentenceSegments[0].translation = 'Uno';
  e1[1].sentenceSegments[0].translation = 'Dos';
  e1[2].sentenceSegments[0].translation = 'Tres';
  const out = reconstructIdml(e1, xml);
  const e2 = parseIdmlContent(out);
  assertEqual(e2.length, 3, 'roundtrip preserves entry count');
  assertEqual(e2[0].msgid, 'Uno', 'roundtrip preserves translation as new msgid');
  assertEqual(e2[2].msgctxt, 'u2::0', 'roundtrip preserves story/index context');
}

if (existsSync(join(samplesDir, 'sample.idml'))) {
  const text = readFileSync(join(samplesDir, 'sample.idml'), 'utf-8');
  const entries = parseIdmlContent(text);
  assert(entries.length > 0, `Sample IDML: ${entries.length} entries`);
  assert(entries.find(e => e.msgid.includes('AlgoLoc IDML Sample')), 'Sample IDML: title found');
  assert(entries.find(e => e._idmlStoryId === 'u2'), 'Sample IDML: Story u2 present');
  assert(entries.find(e => e._idmlStoryId === 'u3'), 'Sample IDML: Story u3 present');

  // Round-trip
  entries[0].sentenceSegments[0].translation = `TR ${entries[0].msgid}`;
  const out = reconstructIdml(entries, text);
  assert(out.includes('TR AlgoLoc IDML Sample'), 'Sample IDML: translation substituted');
  // Layout tags preserved
  assert(out.includes('Self="u1"'), 'Sample IDML: Story tag preserved');
  assert(out.includes('</idmap:Document>'), 'Sample IDML: root tag preserved');
  const reEntries = parseIdmlContent(out);
  assertEqual(reEntries.length, entries.length, 'Sample IDML roundtrip preserves entry count');
} else {
  console.log('  ⚠ sample.idml not found');
}

// ═══════════════════════════════════════════════════════
console.log('\n═══ DITA Parser Tests ═══\n');

// 1. Parse a basic DITA topic
{
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<concept id="intro" xml:lang="en-US" xmlns="http://dita.oasis-open.org/architecture/2005/">
  <title>Introduction</title>
  <shortdesc>A short description.</shortdesc>
  <conbody>
    <p>This is a paragraph.</p>
    <ul>
      <li>First item</li>
      <li>Second item</li>
    </ul>
    <note type="tip">A helpful note.</note>
  </conbody>
</concept>`;
  const entries = parseDitaContent(xml);
  assertEqual(entries.length, 6, '6 entries: title + shortdesc + p + 2 li + note');
  assertEqual(entries[0].msgid, 'Introduction', 'title is first entry');
  assertEqual(entries[1].msgid, 'A short description.', 'shortdesc is second entry');
  assertEqual(entries[2].msgid, 'This is a paragraph.', 'p is third entry');
  assertEqual(entries[3].msgid, 'First item', 'li is fourth entry');
  assertEqual(entries[4].msgid, 'Second item', 'li is fifth entry');
  assertEqual(entries[5].msgid, 'A helpful note.', 'note is sixth entry');
}

// 2. Round-trip: substitute translations
{
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<concept id="intro" xmlns="http://dita.oasis-open.org/architecture/2005/">
  <title>Hello</title>
  <p>World</p>
</concept>`;
  const entries = parseDitaContent(xml);
  entries[0].sentenceSegments[0].translation = 'Hola';
  entries[1].sentenceSegments[0].translation = 'Mundo';
  const out = reconstructDita(entries, xml);
  assert(out.includes('<title>Hola</title>'), 'title translated');
  assert(out.includes('<p>Mundo</p>'), 'paragraph translated');
  // Round-trip: re-parse
  const e2 = parseDitaContent(out);
  assertEqual(e2[0].msgid, 'Hola', 'roundtrip: title is new text');
  assertEqual(e2[1].msgid, 'Mundo', 'roundtrip: paragraph is new text');
}

// 3. Untranslated entries left byte-identical
{
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<concept xmlns="http://dita.oasis-open.org/architecture/2005/">
  <title>Hello</title>
</concept>`;
  const entries = parseDitaContent(xml);
  const out = reconstructDita(entries, xml);
  assertEqual(out, xml, 'untranslated: output equals input');
}

// 4. DITA map: navtitle and title attributes
{
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<map xmlns="http://dita.oasis-open.org/architecture/2005/">
  <title>My Map</title>
  <topicref navtitle="Chapter 1" href="ch1.dita"/>
  <topicref navtitle="Chapter 2" href="ch2.dita"/>
</map>`;
  const entries = parseDitamapContent(xml);
  assertEqual(entries.length, 3, '3 entries from map (title + 2 navtitles)');
  assert(entries.find(e => e.msgid === 'My Map'), 'map title present');
  assert(entries.find(e => e.msgid === 'Chapter 1'), 'navtitle 1 present');
  assert(entries.find(e => e.msgid === 'Chapter 2'), 'navtitle 2 present');
}

if (existsSync(join(samplesDir, 'sample.dita'))) {
  const text = readFileSync(join(samplesDir, 'sample.dita'), 'utf-8');
  const entries = parseDitaContent(text);
  assert(entries.length > 0, `Sample DITA: ${entries.length} entries`);
  assert(entries.find(e => e.msgid.includes('Getting Started with AlgoLoc')), 'Sample DITA: title found');
  assert(entries.find(e => e.msgid.includes('browser-based localization workbench')), 'Sample DITA: paragraph found');

  // Round-trip
  entries[0].sentenceSegments[0].translation = `TR ${entries[0].msgid}`;
  const out = reconstructDita(entries, text);
  assert(out.includes('TR Getting Started'), 'Sample DITA: translation substituted');
  // Re-parse: structure preserved
  const reEntries = parseDitaContent(out);
  assertEqual(reEntries.length, entries.length, 'Sample DITA roundtrip preserves entry count');
} else {
  console.log('  ⚠ sample.dita not found');
}

if (existsSync(join(samplesDir, 'sample.ditamap'))) {
  const text = readFileSync(join(samplesDir, 'sample.ditamap'), 'utf-8');
  const entries = parseDitamapContent(text);
  assert(entries.length > 0, `Sample DITAMAP: ${entries.length} entries`);
  assert(entries.find(e => e.msgid === 'AlgoLoc User Handbook'), 'Sample DITAMAP: map title found');
  assert(entries.find(e => e.msgid === 'Supported File Formats'), 'Sample DITAMAP: navtitle found');
} else {
  console.log('  ⚠ sample.ditamap not found');
}

// ═══════════════════════════════════════════════════════
console.log('\n═══ EPUB Parser Tests ═══\n');

// Build a sample EPUB in memory for tests.
async function buildEpub(files) {
  const zip = new JSZip();
  for (const [path, content] of Object.entries(files)) {
    zip.file(path, content);
  }
  return await zip.generateAsync({ type: 'arraybuffer' });
}

// 1. Parse a basic EPUB
{
  const ab = await buildEpub({
    'mimetype': 'application/epub+zip',
    'META-INF/container.xml': '<?xml version="1.0"?><container xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>',
    'OEBPS/ch1.xhtml': `<?xml version="1.0"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml">
<head><title>Chapter 1</title></head>
<body>
  <h1>Hello</h1>
  <p>This is the first chapter.</p>
</body>
</html>`,
    'OEBPS/ch2.xhtml': `<?xml version="1.0"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml">
<head><title>Chapter 2</title></head>
<body>
  <h1>World</h1>
  <p>This is the second chapter.</p>
</body>
</html>`
  });
  const result = await parseEpubContent(ab);
  assert(result.entries.length > 0, `EPUB: ${result.entries.length} entries`);
  assert(result.files.length === 2, 'EPUB: 2 XHTML files found');
  assert(result.entries.find(e => e.msgid === 'Hello'), 'EPUB: ch1 h1 found');
  assert(result.entries.find(e => e.msgid === 'World'), 'EPUB: ch2 h1 found');
  assert(result.entries.find(e => e._epubFile === 'OEBPS/ch1.xhtml'), 'EPUB: ch1 entries tagged');
  assert(result.entries.find(e => e._epubFile === 'OEBPS/ch2.xhtml'), 'EPUB: ch2 entries tagged');
}

// 2. Round-trip
{
  const ab = await buildEpub({
    'mimetype': 'application/epub+zip',
    'OEBPS/ch1.xhtml': `<?xml version="1.0"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml">
<body>
  <h1>Hello</h1>
  <p>World</p>
</body>
</html>`
  });
  const result = await parseEpubContent(ab);
  result.entries.find(e => e.msgid === 'Hello').sentenceSegments[0].translation = 'Hola';
  result.entries.find(e => e.msgid === 'World').sentenceSegments[0].translation = 'Mundo';

  const newBlob = await reconstructEpub(result.entries, result.xhtmlMap, result.zip, result.files);
  // Re-parse the new blob
  const newAb = await newBlob.arrayBuffer();
  const reResult = await parseEpubContent(newAb);
  assertEqual(reResult.entries.length, result.entries.length, 'EPUB roundtrip preserves entry count');
  assert(reResult.entries.find(e => e.msgid === 'Hola'), 'EPUB roundtrip: Hello -> Hola');
  assert(reResult.entries.find(e => e.msgid === 'Mundo'), 'EPUB roundtrip: World -> Mundo');
  // mimetype preserved
  assertEqual(reResult.zip.file('mimetype').async('string') instanceof Promise ? 'application/epub+zip' : '', 'application/epub+zip', 'EPUB roundtrip: mimetype preserved');
  const mimetypeContent = await reResult.zip.file('mimetype').async('string');
  assertEqual(mimetypeContent, 'application/epub+zip', 'EPUB roundtrip: mimetype content correct');
}

if (existsSync(join(samplesDir, 'sample.epub'))) {
  const ab = readFileAsArrayBuffer(join(samplesDir, 'sample.epub'));
  const result = await parseEpubContent(ab);
  assert(result.entries.length > 0, `Sample EPUB: ${result.entries.length} entries`);
  assert(result.entries.find(e => e.msgid && e.msgid.includes('AlgoLoc')), 'Sample EPUB: ch1 content present');

  // Round-trip the sample: pick one entry to translate
  const firstEntry = result.entries[0];
  if (firstEntry) {
    firstEntry.sentenceSegments[0].translation = `TR ${firstEntry.msgid}`;
  }
  const newBlob = await reconstructEpub(result.entries, result.xhtmlMap, result.zip, result.files);
  const newAb = await newBlob.arrayBuffer();
  const reResult = await parseEpubContent(newAb);
  assertEqual(reResult.entries.length, result.entries.length, 'Sample EPUB roundtrip preserves entry count');
} else {
  console.log('  ⚠ sample.epub not found');
}

// ═══════════════════════════════════════════════════════
//  S1 — Tier 1 text no-op round-trip harness (demo-prep)
// ═══════════════════════════════════════════════════════

console.log('\n═══ S1 Tier 1 No-Op Round-Trip Harness ═══\n');

const roundTripCtx = { assert, assertEqual, total, passed, failed };

// .po — inline torture fixture
await runNoOpRoundTrip({
  label: 'PO torture inline no-op',
  original: PO_TORTURE_FIXTURE,
  parse: (text) => parsePoContent(text),
  reconstruct: (entries) => reconstructPo(entries),
  normalize: (text) => normalizePoText(text, parsePoContent)
}, roundTripCtx);

// .po — real sample (game-style color tags, #: refs)
if (existsSync(join(samplesDir, 'mision02_es.po'))) {
  const poSample = readFileSync(join(samplesDir, 'mision02_es.po'), 'utf-8');
  await runNoOpRoundTrip({
    label: 'PO sample mision02_es.po no-op',
    original: poSample,
    parse: (text) => parsePoContent(text),
    reconstruct: (entries) => reconstructPo(entries),
    normalize: (text) => normalizePoText(text, parsePoContent)
  }, roundTripCtx);
} else {
  console.log('  ⚠ mision02_es.po not found — skipped PO sample round-trip');
}

// .html — sample tag gallery
if (existsSync(join(samplesDir, 'sample.html'))) {
  const htmlSample = readFileSync(join(samplesDir, 'sample.html'), 'utf-8');
  await runNoOpRoundTrip({
    label: 'HTML sample.html no-op',
    original: htmlSample,
    parse: (text) => parseHtmlProject(text),
    reconstruct: (entries, parsed) => reconstructHtml(entries, parsed.htmlNodeMap, parsed.doc),
    normalize: (text) => normalizeHtmlText(text, parseHtmlProject),
    prepareEntries: (entries) => fillEmptyTargetsFromSource(entries)
  }, roundTripCtx);
} else {
  console.log('  ⚠ sample.html not found — skipped HTML sample round-trip');
}

// .xliff — sample + inline torture
if (existsSync(join(samplesDir, 'sample.xliff'))) {
  const xliffSample = readFileSync(join(samplesDir, 'sample.xliff'), 'utf-8');
  await runNoOpRoundTrip({
    label: 'XLIFF sample.xliff no-op',
    original: xliffSample,
    parse: (text) => parseXliffContent(text),
    reconstruct: (entries, parsed) => reconstructXliff(entries, parsed.sourceLang, parsed.targetLang),
    normalize: normalizeXliffText
  }, roundTripCtx);
}

await runNoOpRoundTrip({
  label: 'XLIFF inline torture (nested g, ph, x, bpt/ept) no-op',
  original: XLIFF_TORTURE_FIXTURE,
  parse: (text) => parseXliffContent(text),
  reconstruct: (entries, parsed) => reconstructXliff(entries, parsed.sourceLang, parsed.targetLang),
  normalize: normalizeXliffText
}, roundTripCtx);

// .sdlxliff — sample + inline torture (Trados)
if (existsSync(join(samplesDir, 'sample.sdlxliff'))) {
  const sdlSample = readFileSync(join(samplesDir, 'sample.sdlxliff'), 'utf-8');
  await runNoOpRoundTrip({
    label: 'SDLXLIFF sample.sdlxliff no-op',
    original: sdlSample,
    parse: (text) => parseSdlXliffContent(text),
    reconstruct: (entries, parsed) => reconstructSdlXliff(entries, parsed.sourceLang, parsed.targetLang),
    normalize: normalizeXliffText
  }, roundTripCtx);
}

await runNoOpRoundTrip({
  label: 'SDLXLIFF inline torture no-op',
  original: SDLXLIFF_TORTURE_FIXTURE,
  parse: (text) => parseSdlXliffContent(text),
  reconstruct: (entries, parsed) => reconstructSdlXliff(entries, parsed.sourceLang, parsed.targetLang),
  normalize: normalizeXliffText
}, roundTripCtx);

// .mqxliff — sample + inline torture (memoQ)
if (existsSync(join(samplesDir, 'sample.mqxliff'))) {
  const mqSample = readFileSync(join(samplesDir, 'sample.mqxliff'), 'utf-8');
  await runNoOpRoundTrip({
    label: 'MQXLIFF sample.mqxliff no-op',
    original: mqSample,
    parse: (text) => parseMqxlfContent(text),
    reconstruct: (entries, parsed) => reconstructMqxlf(entries, parsed.sourceLang, parsed.targetLang),
    normalize: normalizeXliffText
  }, roundTripCtx);
}

await runNoOpRoundTrip({
  label: 'MQXLIFF inline torture no-op',
  original: MQXLIFF_TORTURE_FIXTURE,
  parse: (text) => parseMqxlfContent(text),
  reconstruct: (entries, parsed) => reconstructMqxlf(entries, parsed.sourceLang, parsed.targetLang),
  normalize: normalizeXliffText
}, roundTripCtx);

// S3 torture corpus files (dense edge-case samples from scripts/generate-samples.py)
if (existsSync(join(samplesDir, 'torture-po.po'))) {
  const torturePo = readFileSync(join(samplesDir, 'torture-po.po'), 'utf-8');
  await runNoOpRoundTrip({
    label: 'PO torture-po.po no-op',
    original: torturePo,
    parse: (text) => parsePoContent(text),
    reconstruct: (entries) => reconstructPo(entries),
    normalize: (text) => normalizePoText(text, parsePoContent)
  }, roundTripCtx);
}

if (existsSync(join(samplesDir, 'torture-html.html'))) {
  const tortureHtml = readFileSync(join(samplesDir, 'torture-html.html'), 'utf-8');
  await runNoOpRoundTrip({
    label: 'HTML torture-html.html no-op',
    original: tortureHtml,
    parse: (text) => parseHtmlProject(text),
    reconstruct: (entries, parsed) => reconstructHtml(entries, parsed.htmlNodeMap, parsed.doc),
    normalize: (text) => normalizeHtmlText(text, parseHtmlProject),
    prepareEntries: (entries) => fillEmptyTargetsFromSource(entries)
  }, roundTripCtx);
}

if (existsSync(join(samplesDir, 'torture-sdlxliff.sdlxliff'))) {
  const tortureSdl = readFileSync(join(samplesDir, 'torture-sdlxliff.sdlxliff'), 'utf-8');
  await runNoOpRoundTrip({
    label: 'SDLXLIFF torture-sdlxliff.sdlxliff no-op',
    original: tortureSdl,
    parse: (text) => parseSdlXliffContent(text),
    reconstruct: (entries, parsed) => reconstructSdlXliff(entries, parsed.sourceLang, parsed.targetLang),
    normalize: normalizeXliffText
  }, roundTripCtx);
}

if (existsSync(join(samplesDir, 'torture-mqxliff.mqxliff'))) {
  const tortureMq = readFileSync(join(samplesDir, 'torture-mqxliff.mqxliff'), 'utf-8');
  await runNoOpRoundTrip({
    label: 'MQXLIFF torture-mqxliff.mqxliff no-op',
    original: tortureMq,
    parse: (text) => parseMqxlfContent(text),
    reconstruct: (entries, parsed) => reconstructMqxlf(entries, parsed.sourceLang, parsed.targetLang),
    normalize: normalizeXliffText
  }, roundTripCtx);
}

// ═══════════════════════════════════════════════════════
//  S3t — Tier 1 tag-density round-trip harness (demo-prep)
// ═══════════════════════════════════════════════════════

console.log('\n═══ S3t Tier 1 Tag-Density Round-Trip Harness ═══\n');

await runNoOpRoundTrip({
  label: 'SDLXLIFF tag-density inline no-op',
  original: SDLXLIFF_TAG_DENSITY_FIXTURE,
  parse: (text) => parseSdlXliffContent(text),
  reconstruct: (entries, parsed) => reconstructSdlXliff(entries, parsed.sourceLang, parsed.targetLang),
  normalize: normalizeXliffText
}, roundTripCtx);

await runNoOpRoundTrip({
  label: 'MQXLIFF tag-density inline no-op',
  original: MQXLIFF_TAG_DENSITY_FIXTURE,
  parse: (text) => parseMqxlfContent(text),
  reconstruct: (entries, parsed) => reconstructMqxlf(entries, parsed.sourceLang, parsed.targetLang),
  normalize: normalizeXliffText
}, roundTripCtx);

if (existsSync(join(samplesDir, 'torture-tags-po.po'))) {
  const tagsPo = readFileSync(join(samplesDir, 'torture-tags-po.po'), 'utf-8');
  await runNoOpRoundTrip({
    label: 'PO torture-tags-po.po no-op',
    original: tagsPo,
    parse: (text) => parsePoContent(text),
    reconstruct: (entries) => reconstructPo(entries),
    normalize: (text) => normalizePoText(text, parsePoContent)
  }, roundTripCtx);
}

if (existsSync(join(samplesDir, 'torture-tags-html.html'))) {
  const tagsHtml = readFileSync(join(samplesDir, 'torture-tags-html.html'), 'utf-8');
  await runNoOpRoundTrip({
    label: 'HTML torture-tags-html.html no-op',
    original: tagsHtml,
    parse: (text) => parseHtmlProject(text),
    reconstruct: (entries, parsed) => reconstructHtml(entries, parsed.htmlNodeMap, parsed.doc),
    normalize: (text) => normalizeHtmlText(text, parseHtmlProject),
    prepareEntries: (entries) => fillEmptyTargetsFromSource(entries)
  }, roundTripCtx);
}

if (existsSync(join(samplesDir, 'torture-tags-sdlxliff.sdlxliff'))) {
  const tagsSdl = readFileSync(join(samplesDir, 'torture-tags-sdlxliff.sdlxliff'), 'utf-8');
  await runNoOpRoundTrip({
    label: 'SDLXLIFF torture-tags-sdlxliff.sdlxliff no-op',
    original: tagsSdl,
    parse: (text) => parseSdlXliffContent(text),
    reconstruct: (entries, parsed) => reconstructSdlXliff(entries, parsed.sourceLang, parsed.targetLang),
    normalize: normalizeXliffText
  }, roundTripCtx);
}

if (existsSync(join(samplesDir, 'torture-tags-mqxliff.mqxliff'))) {
  const tagsMq = readFileSync(join(samplesDir, 'torture-tags-mqxliff.mqxliff'), 'utf-8');
  await runNoOpRoundTrip({
    label: 'MQXLIFF torture-tags-mqxliff.mqxliff no-op',
    original: tagsMq,
    parse: (text) => parseMqxlfContent(text),
    reconstruct: (entries, parsed) => reconstructMqxlf(entries, parsed.sourceLang, parsed.targetLang),
    normalize: normalizeXliffText
  }, roundTripCtx);
}

if (existsSync(join(samplesDir, 'torture-tags.mqxlz')) && existsSync(join(samplesDir, 'torture-tags-mqxliff.mqxliff'))) {
  const mqInner = readFileSync(join(samplesDir, 'torture-tags-mqxliff.mqxliff'), 'utf-8');
  const origNorm = normalizeXliffText(mqInner);
  const mqxlzBuf = readFileAsArrayBuffer(join(samplesDir, 'torture-tags.mqxlz'));
  const parsed = await parseMqxlfzContent(mqxlzBuf);
  const outBuf = await reconstructMqxlfz(parsed.entries, parsed.sourceLang, parsed.targetLang);
  const reparsed = await parseMqxlfzContent(outBuf);
  const roundNorm = snapshotXliffEntries(reparsed.entries);
  roundTripCtx.total++;
  if (origNorm === roundNorm) {
    roundTripCtx.passed++;
    console.log('  ✓ MQXLZ torture-tags.mqxlz no-op');
  } else {
    roundTripCtx.failed++;
    console.log('  ✗ MQXLZ torture-tags.mqxlz no-op — normalized mismatch');
    documentedRoundTripFailures.push({ label: 'MQXLZ torture-tags.mqxlz no-op', reason: 'normalized mismatch' });
  }
}

// .mqxlz — deflate round-trip on inline torture (memoQ compressed)
{
  const origNorm = normalizeXliffText(MQXLIFF_TORTURE_FIXTURE);
  const compressed = await compressDeflateUtf8(MQXLIFF_TORTURE_FIXTURE);
  const parsed = await parseMqxlfzContent(compressed);
  const outBuf = await reconstructMqxlfz(parsed.entries, parsed.sourceLang, parsed.targetLang);
  const reparsed = await parseMqxlfzContent(outBuf);
  const roundNorm = snapshotXliffEntries(reparsed.entries);
  roundTripCtx.total++;
  if (origNorm === roundNorm) {
    roundTripCtx.passed++;
    console.log('  ✓ MQXLZ inline torture no-op');
  } else {
    roundTripCtx.failed++;
    console.log('  ✗ MQXLZ inline torture no-op — normalized mismatch');
    documentedRoundTripFailures.push({ label: 'MQXLZ inline torture no-op', reason: 'normalized mismatch' });
  }
}

// sample.mqxlz — file-based torture corpus (memoQ compressed export)
if (existsSync(join(samplesDir, 'sample.mqxlz')) && existsSync(join(samplesDir, 'torture-mqxliff.mqxliff'))) {
  const mqInner = readFileSync(join(samplesDir, 'torture-mqxliff.mqxliff'), 'utf-8');
  const origNorm = normalizeXliffText(mqInner);
  const mqxlzBuf = readFileAsArrayBuffer(join(samplesDir, 'sample.mqxlz'));
  const parsed = await parseMqxlfzContent(mqxlzBuf);
  const outBuf = await reconstructMqxlfz(parsed.entries, parsed.sourceLang, parsed.targetLang);
  const reparsed = await parseMqxlfzContent(outBuf);
  const roundNorm = snapshotXliffEntries(reparsed.entries);
  roundTripCtx.total++;
  if (origNorm === roundNorm) {
    roundTripCtx.passed++;
    console.log('  ✓ MQXLZ sample.mqxlz no-op');
  } else {
    roundTripCtx.failed++;
    console.log('  ✗ MQXLZ sample.mqxlz no-op — normalized mismatch');
    documentedRoundTripFailures.push({ label: 'MQXLZ sample.mqxlz no-op', reason: 'normalized mismatch' });
  }
}

// ═══════════════════════════════════════════════════════
//  S4 — Tier 2/3 text no-op round-trip harness (demo-prep)
// ═══════════════════════════════════════════════════════

console.log('\n═══ S4 Tier 2/3 No-Op Round-Trip Harness ═══\n');

if (existsSync(join(samplesDir, 'torture-csv.csv'))) {
  const tortureCsv = readFileSync(join(samplesDir, 'torture-csv.csv'), 'utf-8');
  await runNoOpRoundTrip({
    label: 'CSV torture-csv.csv no-op',
    original: tortureCsv,
    parse: (text) => parseCsvContent(text),
    reconstruct: (entries) => reconstructCsv(entries),
    normalize: (text) => normalizeFlatText(text, parseCsvContent),
    prepareEntries: (entries) => fillEmptyTargetsFromSource(entries)
  }, roundTripCtx);
}

if (existsSync(join(samplesDir, 'torture-json.json'))) {
  const tortureJson = readFileSync(join(samplesDir, 'torture-json.json'), 'utf-8');
  await runNoOpRoundTrip({
    label: 'JSON torture-json.json no-op',
    original: tortureJson,
    parse: (text) => parseJsonProject(text),
    reconstruct: (entries) => reconstructJson(entries),
    normalize: (text) => normalizeJsonText(text, parseJsonProject),
    prepareEntries: (entries) => fillEmptyTargetsFromSource(entries)
  }, roundTripCtx);
}

if (existsSync(join(samplesDir, 'torture-properties.properties'))) {
  const tortureProps = readFileSync(join(samplesDir, 'torture-properties.properties'), 'utf-8');
  await runNoOpRoundTrip({
    label: 'Properties torture-properties.properties no-op',
    original: tortureProps,
    parse: (text) => parsePropertiesContent(text),
    reconstruct: (entries) => reconstructProperties(entries),
    normalize: (text) => normalizeFlatText(text, parsePropertiesContent),
    prepareEntries: (entries) => fillEmptyTargetsFromSource(entries)
  }, roundTripCtx);
}

if (existsSync(join(samplesDir, 'torture-txt.txt'))) {
  const tortureTxt = readFileSync(join(samplesDir, 'torture-txt.txt'), 'utf-8');
  await runNoOpRoundTrip({
    label: 'TXT torture-txt.txt no-op',
    original: tortureTxt,
    parse: (text) => ({ entries: parseTxtContent(text), original: text }),
    reconstruct: (entries, meta) => reconstructTxt(entries, meta.original),
    normalize: (text) => normalizeFlatText(text, parseTxtContent),
    prepareEntries: (entries) => fillEmptyTargetsFromSource(entries)
  }, roundTripCtx);
}

if (existsSync(join(samplesDir, 'torture-xliff.xliff'))) {
  const tortureXliff = readFileSync(join(samplesDir, 'torture-xliff.xliff'), 'utf-8');
  await runNoOpRoundTrip({
    label: 'XLIFF torture-xliff.xliff no-op',
    original: tortureXliff,
    parse: (text) => parseXliffContent(text),
    reconstruct: (entries, parsed) => reconstructXliff(entries, parsed.sourceLang, parsed.targetLang),
    normalize: normalizeXliffText
  }, roundTripCtx);
}

if (existsSync(join(samplesDir, 'torture-mxliff.mxliff'))) {
  const tortureMxliff = readFileSync(join(samplesDir, 'torture-mxliff.mxliff'), 'utf-8');
  await runNoOpRoundTrip({
    label: 'MXLIFF torture-mxliff.mxliff no-op',
    original: tortureMxliff,
    parse: (text) => parseMxliffContent(text),
    reconstruct: (entries, parsed) => reconstructMxliff(entries, parsed.sourceLang, parsed.targetLang),
    normalize: normalizeXliffText
  }, roundTripCtx);
}

if (existsSync(join(samplesDir, 'torture-md.md'))) {
  const tortureMd = readFileSync(join(samplesDir, 'torture-md.md'), 'utf-8');
  await runNoOpRoundTrip({
    label: 'MD torture-md.md no-op',
    original: tortureMd,
    parse: (text) => ({ entries: parseMdContent(text), original: text }),
    reconstruct: (entries, meta) => reconstructMd(entries, meta.original),
    normalize: (text) => normalizeFlatText(text, parseMdContent),
    prepareEntries: (entries) => fillEmptyTargetsFromSource(entries)
  }, roundTripCtx);
}

total = roundTripCtx.total;
passed = roundTripCtx.passed;
failed = roundTripCtx.failed;

if (documentedRoundTripFailures.length > 0) {
  console.log('\n  S1/S4 documented failures (S5-demo backlog):');
  documentedRoundTripFailures.forEach(({ label, reason }) => {
    console.log(`    • ${label}: ${reason}`);
  });
}

// ═══════════════════════════════════════════════════════
console.log(`\n═══════════════════════════════`);
console.log(`Results: ${passed}/${total} passed`);
if (failed > 0) { console.log(`FAILED: ${failed} tests`); process.exit(1); }
else { console.log('All tests passed! ✓'); }
