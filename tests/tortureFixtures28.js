// Programmatic real-world torture fixture builders for all 28 AlgoLoc formats
// (excluding subtitle formats). Used by tests/formatTorture28.test.js.

import JSZip from 'jszip';

export const BOM = '\uFEFF';

/**
 * Deflates UTF-8 text using zlib wrapper (legacy memoQ .mqxlz format).
 * @param {string} text
 * @returns {Promise<ArrayBuffer>}
 */
export async function deflateUtf8(text) {
  const stream = new Blob([text]).stream().pipeThrough(new CompressionStream('deflate'));
  const reader = stream.getReader();
  const chunks = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    total += value.length;
  }
  const out = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) {
    out.set(c, off);
    off += c.length;
  }
  return out.buffer.slice(out.byteOffset, out.byteOffset + out.byteLength);
}

/**
 * Compiles a GNU gettext binary .mo buffer (little-endian or big-endian).
 * @param {Array<{ msgctxt?: string, msgid: string, msgid_plural?: string, msgstr: string[] }>} messages
 * @param {{ littleEndian?: boolean }} [options]
 * @returns {ArrayBuffer}
 */
export function buildBinaryMo(messages, { littleEndian = true } = {}) {
  const enc = new TextEncoder();
  const magic = 0x950412de;
  const rows = messages.map((m) => {
    const ctx = m.msgctxt ? `${m.msgctxt}\u0004` : '';
    const origStr = m.msgid_plural != null ? `${ctx}${m.msgid}\u0000${m.msgid_plural}` : `${ctx}${m.msgid}`;
    const transStr = (m.msgstr || []).join('\u0000');
    return {
      orig: enc.encode(origStr),
      trans: enc.encode(transStr)
    };
  });

  // Sort by unsigned UTF-8 byte order of orig, matching GNU gettext spec
  rows.sort((a, b) => {
    const len = Math.min(a.orig.length, b.orig.length);
    for (let i = 0; i < len; i++) {
      if (a.orig[i] !== b.orig[i]) return a.orig[i] - b.orig[i];
    }
    return a.orig.length - b.orig.length;
  });

  const count = rows.length;
  const headerSize = 28;
  const origTableOff = headerSize;
  const transTableOff = origTableOff + count * 8;
  let dataOff = transTableOff + count * 8;

  const origMeta = rows.map((r) => {
    const meta = { len: r.orig.length, off: dataOff };
    dataOff += r.orig.length + 1;
    return meta;
  });
  const transMeta = rows.map((r) => {
    const meta = { len: r.trans.length, off: dataOff };
    dataOff += r.trans.length + 1;
    return meta;
  });

  const buf = new ArrayBuffer(dataOff);
  const view = new DataView(buf);
  const bytes = new Uint8Array(buf);
  view.setUint32(0, magic, littleEndian);
  view.setUint32(4, 0, littleEndian);
  view.setUint32(8, count, littleEndian);
  view.setUint32(12, origTableOff, littleEndian);
  view.setUint32(16, transTableOff, littleEndian);
  view.setUint32(20, 0, littleEndian);
  view.setUint32(24, 0, littleEndian);

  for (let i = 0; i < count; i++) {
    view.setUint32(origTableOff + i * 8, origMeta[i].len, littleEndian);
    view.setUint32(origTableOff + i * 8 + 4, origMeta[i].off, littleEndian);
    view.setUint32(transTableOff + i * 8, transMeta[i].len, littleEndian);
    view.setUint32(transTableOff + i * 8 + 4, transMeta[i].off, littleEndian);
    bytes.set(rows[i].orig, origMeta[i].off);
    bytes.set(rows[i].trans, transMeta[i].off);
  }
  return buf;
}

export function buildPoTorture() {
  return [
    `${BOM}# Translator comment`,
    '#. Developer note: keep %s and %(name)s intact',
    '#: ui/toolbar.js:12',
    'msgid ""',
    'msgstr ""',
    '"Content-Type: text/plain; charset=UTF-8\\n"',
    '"Plural-Forms: nplurals=2; plural=(n != 1);\\n"',
    '',
    '#. First Save button',
    '#: ui/file.js:10',
    'msgctxt "menu"',
    'msgid "Save"',
    'msgstr ""',
    '',
    '#. Second Save button (same source, different context)',
    '#: ui/energy.js:42',
    'msgctxt "energy"',
    'msgid "Save"',
    'msgstr ""',
    '',
    '#. Multiline context',
    '#: ui/ctx.js:8',
    'msgctxt ""',
    '"dialog."',
    '"confirm"',
    'msgid "Continue %1$s?"',
    'msgstr ""',
    '',
    '#. Plural item counter',
    '#: ui/cart.js:99',
    'msgid "%d file for %(name)s"',
    'msgid_plural "%d files for %(name)s"',
    'msgstr[0] "%d archivo para %(name)s"',
    'msgstr[1] "%d archivos para %(name)s"',
    '',
    '#. Fuzzy entry with escapes and unicode',
    '#, fuzzy',
    '#: ui/escapes.js:5',
    'msgid "Path C:\\\\new\\t\\"quoted\\"\\nLine 2 مرحبا 中文 🎉"',
    'msgstr "Ruta antigua"'
  ].join('\r\n') + '\r\n';
}

export function buildHtmlTorture() {
  return `${BOM}<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <title>Torture Page &amp; Demo</title>
  <meta name="description" content="Sample description with &amp; entity">
  <style>body { background: url(javascript:alert(1)); color: #111; }</style>
  <script>alert('xss-head')</script>
</head>
<body>
  <h1>Save</h1>
  <p>Press <strong class="warn" data-x="1">Save</strong> or visit <a href="https://example.com/a" title="First link">Guide A</a> and <a href="https://example.com/b" title="Second link">Guide B</a> with <em lang="fr">caf&eacute;</em>&nbsp;&amp;&nbsp;&#8212; <img src="a.png" alt="First image"><img src="b.png" alt="Second image">.</p>
  <p>Untouched paragraph with <b>bold</b> and <a href="https://keep.example">keep link</a>.</p>
  <p>RTL مرحبا שלום CJK 中文 🎉👨‍👩‍👧‍👦 A &amp; B &lt; C</p>
  <script>alert('xss-body')</script>
  <img src="x" onerror="alert(1)" alt="Bad image">
  <a href="javascript:alert(1)" onclick="alert(2)">Evil link</a>
  <svg onload="alert(3)"><circle r="5"/></svg>
</body>
</html>`;
}

export async function buildEpubTorture() {
  const zip = new JSZip();
  zip.file('mimetype', 'application/epub+zip', { compression: 'STORE' });
  zip.file('META-INF/container.xml', `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>`);
  zip.file('OEBPS/content.opf', `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="uid">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:identifier id="uid">urn:uuid:12345678</dc:identifier>
    <dc:title>Torture Book</dc:title>
    <dc:language>en</dc:language>
  </metadata>
  <manifest>
    <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
    <item id="ch2" href="chapter2.xhtml" media-type="application/xhtml+xml"/>
    <item id="ch1" href="chapter1.xhtml" media-type="application/xhtml+xml"/>
    <item id="css" href="style.css" media-type="text/css"/>
  </manifest>
  <spine>
    <itemref idref="ch1"/>
    <itemref idref="ch2"/>
  </spine>
</package>`);
  zip.file('OEBPS/style.css', 'body { font-family: serif; } @import url("https://evil.example/a.css");');
  zip.file('OEBPS/nav.xhtml', `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops">
<head><title>Navigation</title></head>
<body>
  <nav epub:type="toc"><ol><li><a href="chapter1.xhtml">Chapter One</a></li><li><a href="chapter2.xhtml">Chapter Two</a></li></ol></nav>
</body>
</html>`);
  zip.file('OEBPS/chapter1.xhtml', `<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml">
<head><title>Chapter 1</title><link rel="stylesheet" href="style.css"/></head>
<body>
  <h1>Save</h1>
  <p>Read <strong class="lead">carefully</strong> and <img src="cover.png" alt="Cover A"/> plus <img src="map.png" alt="Map B"/>.</p>
  <p>Untouched EPUB line with <em>emphasis</em>.</p>
  <script>alert('epub-xss')</script>
</body>
</html>`);
  zip.file('OEBPS/chapter2.xhtml', `<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml">
<head><title>Chapter 2</title></head>
<body>
  <h1>Save</h1>
  <p>Second chapter with 中文 &amp; مرحبا 🎉.</p>
</body>
</html>`);
  return await zip.generateAsync({ type: 'arraybuffer' });
}

export function buildXliffTorture(extraNs = '', { includeBom = true } = {}) {
  const nsAttr = extraNs ? ` ${extraNs}` : '';
  const body = `<?xml version="1.0" encoding="UTF-8"?>
<xliff version="1.2" xmlns="urn:oasis:names:tc:xliff:document:1.2"${nsAttr}>
  <file original="ui/main.strings" source-language="en-US" target-language="es-ES" datatype="plaintext">
    <body>
      <trans-unit id="tu-1">
        <source>Save</source>
        <target state="translated">Guardar</target>
        <note>Toolbar button</note>
      </trans-unit>
      <trans-unit id="tu-2">
        <source>Save</source>
        <target state="needs-review-translation">Ahorrar</target>
        <note>Energy mode</note>
      </trans-unit>
      <trans-unit id="tu-3">
        <source>Click <g id="1" ctype="bold">here</g> with <ph id="2" equiv-text="&lt;b&gt; &amp; &quot;x&quot;">{0}</ph> and <bx id="3"/><mrk mtype="protected">Brand</mrk><ex id="3"/> <x id="4"/>.</source>
        <target state="new"/>
        <note>Rich inline codes</note>
      </trans-unit>
      <trans-unit id="tu-4">
        <source>Pair <bpt id="5" rid="5">&lt;b&gt;</bpt>bold<ept id="5">&lt;/b&gt;</ept> and A &amp; B &lt; C.</source>
        <target/>
      </trans-unit>
      <trans-unit id="tu-5">
        <source>Untouched source with RTL مرحبا 中文 🎉.</source>
        <target/>
      </trans-unit>
    </body>
  </file>
  <file original="ui/settings.strings" source-language="en-US" target-language="es-ES" datatype="plaintext">
    <body>
      <trans-unit id="tu-6">
        <source>Second file. Keep intact.</source>
        <target/>
      </trans-unit>
    </body>
  </file>
</xliff>`;
  return (includeBom ? BOM : '') + body;
}

export async function buildMqxlzZipTorture() {
  const xml = buildXliffTorture('xmlns:mq="urn:memoq:1.0"', { includeBom: false });
  const zip = new JSZip();
  zip.file('document.mqxliff', xml);
  return await zip.generateAsync({ type: 'arraybuffer' });
}

export async function buildDocxTorture() {
  const zip = new JSZip();
  zip.file('[Content_Types].xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
</Types>`);
  zip.file('_rels/.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`);
  zip.file('word/_rels/document.xml.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/header" Target="header1.xml"/>
  <Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/footer" Target="footer1.xml"/>
  <Relationship Id="rId4" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/footnotes" Target="footnotes.xml"/>
  <Relationship Id="rId5" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/comments" Target="comments.xml"/>
  <Relationship Id="rId6" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="https://example.com" TargetMode="External"/>
</Relationships>`);
  zip.file('word/document.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <w:body>
    <w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Save</w:t></w:r></w:p>
    <w:p><w:r><w:t>Save</w:t></w:r></w:p>
    <w:p>
      <w:r><w:rPr><w:b/></w:rPr><w:t>Bold</w:t></w:r>
      <w:r><w:t xml:space="preserve"> and </w:t></w:r>
      <w:r><w:rPr><w:i/></w:rPr><w:t>italic</w:t></w:r>
      <w:r><w:t xml:space="preserve"> and </w:t></w:r>
      <w:r><w:rPr><w:u/></w:rPr><w:t>underlined</w:t></w:r>
      <w:r><w:t xml:space="preserve"> plus </w:t></w:r>
      <w:r><w:rPr><w:vertAlign w:val="superscript"/></w:rPr><w:t>2</w:t></w:r>
      <w:hyperlink r:id="rId6"><w:r><w:t xml:space="preserve"> link</w:t></w:r></w:hyperlink>
    </w:p>
    <w:p><w:r><w:t>Untouched paragraph with مرحبا 中文 🎉</w:t></w:r><w:r><w:footnoteReference w:id="1"/></w:r></w:p>
    <w:tbl>
      <w:tr>
        <w:tc><w:p><w:r><w:t>Cell A</w:t></w:r></w:p></w:tc>
        <w:tc><w:p><w:r><w:t>Cell B</w:t></w:r></w:p></w:tc>
      </w:tr>
    </w:tbl>
  </w:body>
</w:document>`);
  zip.file('word/header1.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:hdr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:p><w:r><w:t>Document Header</w:t></w:r></w:p></w:hdr>`);
  zip.file('word/footer1.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:ftr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:p><w:r><w:t>Document Footer</w:t></w:r></w:p></w:ftr>`);
  zip.file('word/footnotes.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:footnotes xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:footnote w:id="1"><w:p><w:r><w:t>Footnote text</w:t></w:r></w:p></w:footnote></w:footnotes>`);
  zip.file('word/comments.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:comments xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:comment w:id="0" w:author="QA"><w:p><w:r><w:t>Reviewer comment</w:t></w:r></w:p></w:comment></w:comments>`);
  return await zip.generateAsync({ type: 'arraybuffer' });
}

export async function buildOdtTorture() {
  const zip = new JSZip();
  zip.file('mimetype', 'application/vnd.oasis.opendocument.text', { compression: 'STORE' });
  zip.file('content.xml', `<?xml version="1.0" encoding="UTF-8"?>
<office:document-content
  xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0"
  xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0"
  xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0">
  <office:body>
    <office:text>
      <text:h text:outline-level="1">Save</text:h>
      <text:p>Save</text:p>
      <text:p>Styled <text:span text:style-name="T1">span</text:span> and <text:a xlink:href="https://example.com" xmlns:xlink="http://www.w3.org/1999/xlink">link</text:a> end.</text:p>
      <text:p>Untouched ODT line with 中文 🎉.</text:p>
      <text:list>
        <text:list-item><text:p>List item one</text:p></text:list-item>
        <text:list-item><text:p>List item two</text:p></text:list-item>
      </text:list>
      <table:table table:name="Table1">
        <table:table-row>
          <table:table-cell><text:p>ODT Cell 1</text:p></table:table-cell>
          <table:table-cell><text:p>ODT Cell 2</text:p></table:table-cell>
        </table:table-row>
      </table:table>
      <text:p>Body with footnote<text:note text:note-class="footnote"><text:note-body><text:p>ODT Footnote</text:p></text:note-body></text:note>.</text:p>
    </office:text>
  </office:body>
</office:document-content>`);
  return await zip.generateAsync({ type: 'arraybuffer' });
}

export async function buildXlsxTorture() {
  const zip = new JSZip();
  zip.file('xl/workbook.xml', `<?xml version="1.0" encoding="UTF-8"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets>
    <sheet name="Main" sheetId="1" r:id="rId1"/>
    <sheet name="Extra" sheetId="2" r:id="rId2"/>
  </sheets>
</workbook>`);
  zip.file('xl/_rels/workbook.xml.rels', `<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet10.xml"/>
</Relationships>`);
  zip.file('xl/sharedStrings.xml', `<?xml version="1.0" encoding="UTF-8"?>
<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="4" uniqueCount="4">
  <si><t>Save</t></si>
  <si><t>Save</t></si>
  <si><r><rPr><b/></rPr><t>Bold</t></r><r><rPr><u/></rPr><t xml:space="preserve"> under</t></r></si>
  <si><t>Untouched 中文 🎉</t></si>
</sst>`);
  zip.file('xl/worksheets/sheet1.xml', `<?xml version="1.0" encoding="UTF-8"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <sheetData>
    <row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c></row>
    <row r="2"><c r="A2" t="s"><v>2</v></c><c r="B2"><f>SUM(C1:C2)</f><v>42</v></c></row>
    <row r="3"><c r="A3" t="inlineStr"><is><t>Inline Save</t></is></c></row>
  </sheetData>
</worksheet>`);
  zip.file('xl/worksheets/sheet10.xml', `<?xml version="1.0" encoding="UTF-8"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <sheetData>
    <row r="1"><c r="A1" t="s"><v>3</v></c></row>
  </sheetData>
</worksheet>`);
  return await zip.generateAsync({ type: 'arraybuffer' });
}

export async function buildOdsTorture() {
  const zip = new JSZip();
  zip.file('mimetype', 'application/vnd.oasis.opendocument.spreadsheet', { compression: 'STORE' });
  const emptyCols = '<table:table-cell table:number-columns-repeated="25"/>';
  zip.file('content.xml', `<?xml version="1.0" encoding="UTF-8"?>
<office:document-content
  xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0"
  xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0"
  xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0">
  <office:body>
    <office:spreadsheet>
      <table:table table:name="Sheet1">
        <table:table-row>
          <table:table-cell><text:p>Save</text:p></table:table-cell>
          <table:table-cell><text:p>Save</text:p></table:table-cell>
          <table:table-cell table:formula="of:=SUM([.C2:.C3])" office:value-type="float" office:value="5"><text:p>5</text:p></table:table-cell>
        </table:table-row>
        <table:table-row>
          <table:table-cell><text:p>Untouched ODS</text:p></table:table-cell>
          ${emptyCols}
          <table:table-cell><text:p>Column AA text</text:p></table:table-cell>
        </table:table-row>
      </table:table>
    </office:spreadsheet>
  </office:body>
</office:document-content>`);
  return await zip.generateAsync({ type: 'arraybuffer' });
}

export function buildCsvTorture() {
  return [
    `${BOM}key,source,target`,
    'k1,Save,',
    'k2,Save,',
    'k3,"Line 1, with ""quotes""\nLine 2 here",',
    'k4,Untouched CSV 🎉,Conservado'
  ].join('\r\n') + '\r\n';
}

export async function buildPptxTorture() {
  const zip = new JSZip();
  zip.file('ppt/presentation.xml', `<?xml version="1.0" encoding="UTF-8"?>
<p:presentation xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <p:sldIdLst><p:sldId id="256" r:id="rId1"/></p:sldIdLst>
</p:presentation>`);
  zip.file('ppt/_rels/presentation.xml.rels', `<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide1.xml"/>
</Relationships>`);
  zip.file('ppt/slides/_rels/slide1.xml.rels', `<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/notesSlide" Target="../notesSlides/notesSlide1.xml"/>
</Relationships>`);
  zip.file('ppt/slides/slide1.xml', `<?xml version="1.0" encoding="UTF-8"?>
<p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">
  <p:cSld><p:spTree>
    <p:sp><p:txBody><a:p><a:r><a:rPr lang="en-US"/><a:t>Save</a:t></a:r></a:p></p:txBody></p:sp>
    <p:grpSp>
      <p:sp><p:txBody><a:p><a:r><a:rPr lang="en-US"/><a:t>Save</a:t></a:r></a:p></p:txBody></p:sp>
      <p:sp><p:txBody><a:p><a:r><a:rPr lang="en-US" i="1"/><a:t>Grouped italic.</a:t></a:r><a:r><a:rPr lang="en-US"/><a:t> Second sentence.</a:t></a:r></a:p></p:txBody></p:sp>
    </p:grpSp>
    <p:graphicFrame><a:graphic><a:graphicData><a:tbl>
      <a:tr><a:tc><a:txBody><a:p><a:r><a:rPr lang="en-US"/><a:t>Table cell</a:t></a:r></a:p></a:txBody></a:tc></a:tr>
    </a:tbl></a:graphicData></a:graphic></p:graphicFrame>
  </p:spTree></p:cSld>
</p:sld>`);
  zip.file('ppt/notesSlides/notesSlide1.xml', `<?xml version="1.0" encoding="UTF-8"?>
<p:notes xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">
  <p:cSld><p:spTree><p:sp><p:txBody><a:p><a:r><a:rPr lang="en-US"/><a:t>Speaker note here</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld>
</p:notes>`);
  return await zip.generateAsync({ type: 'arraybuffer' });
}

export async function buildOdpTorture() {
  const zip = new JSZip();
  zip.file('mimetype', 'application/vnd.oasis.opendocument.presentation', { compression: 'STORE' });
  zip.file('content.xml', `<?xml version="1.0" encoding="UTF-8"?>
<office:document-content
  xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0"
  xmlns:draw="urn:oasis:names:tc:opendocument:xmlns:drawing:1.0"
  xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0">
  <office:body><office:presentation>
    <draw:page draw:name="page1">
      <draw:frame><draw:text-box><text:p>Save</text:p></draw:text-box></draw:frame>
      <draw:frame><draw:text-box><text:p>Save</text:p></draw:text-box></draw:frame>
      <draw:frame><draw:text-box><text:p><text:span>First </text:span><text:span>span.</text:span><text:span> Second sentence.</text:span></text:p></draw:text-box></draw:frame>
      <draw:frame><draw:text-box><text:p>Untouched ODP slide 中文</text:p></draw:text-box></draw:frame>
    </draw:page>
  </office:presentation></office:body>
</office:document-content>`);
  return await zip.generateAsync({ type: 'arraybuffer' });
}

export function buildIdmlXmlTorture() {
  return `${BOM}<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<idmap:Document xmlns:idmap="http://ns.adobe.com/AdobeInDesign/idml/1.0/">
  <Story Self="s1">
    <Content></Content>
    <Content>Save</Content>
    <Content>   </Content>
    <Content>Save</Content>
    <Content>Untouched Story 1 中文 🎉</Content>
  </Story>
  <Story Self="s2">
    <Content>Story 2 text A &amp; B</Content>
  </Story>
  <Metadata><Content>Orphan non-story</Content></Metadata>
</idmap:Document>`;
}

export async function buildIdmlZipTorture() {
  const zip = new JSZip();
  zip.file('mimetype', 'application/vnd.adobe.indesign-idml-package', { compression: 'STORE' });
  zip.file('designmap.xml', `<?xml version="1.0" encoding="UTF-8"?><Document><Story src="Stories/Story_u1.xml"/></Document>`);
  zip.file('Stories/Story_u1.xml', `<?xml version="1.0" encoding="UTF-8"?>
<idPkg:Story xmlns:idPkg="http://ns.adobe.com/AdobeInDesign/idml/1.0/packaging">
  <Story Self="u1">
    <Content></Content>
    <Content>Save</Content>
    <Content>Save</Content>
    <Content>Untouched ZIP IDML</Content>
  </Story>
</idPkg:Story>`);
  return await zip.generateAsync({ type: 'arraybuffer' });
}

export function buildDitaTorture() {
  return `${BOM}<?xml version="1.0" encoding="UTF-8"?>
<concept id="torture" xmlns="http://dita.oasis-open.org/architecture/2005/">
  <title>Save</title>
  <conbody>
    <section>
      <title>Section Title</title>
      <p>Save</p>
      <p>Paragraph two with A &amp; B.</p>
    </section>
    <ul>
      <li>Item 1</li>
      <li>Item 2</li>
    </ul>
    <image href="a.png" alt="First alt"/>
    <image href="b.png" alt="Second alt"/>
  </conbody>
</concept>`;
}

export function buildDitamapTorture() {
  return `${BOM}<?xml version="1.0" encoding="UTF-8"?>
<map id="m1" xmlns="http://dita.oasis-open.org/architecture/2005/">
  <title>Guide Title</title>
  <topicref navtitle="Save" href="a.dita"/>
  <topicref navtitle="Save" href="b.dita"/>
  <topicref navtitle="Untouched Map" href="c.dita"/>
</map>`;
}

export function buildMdTorture() {
  return [
    `${BOM}# Save`,
    '',
    'Save',
    '',
    '---',
    '',
    'Read [the docs](https://example.com) and `inlineCode()` with ![Banner](img.png).',
    '',
    '| Col A | Col B |',
    '| --- | --- |',
    '| Cell 1 | Cell 2 |',
    '',
    '```js',
    'const keep = "untouched";',
    '```',
    '',
    '> Blockquote line 中文 🎉'
  ].join('\r\n') + '\r\n';
}

export function buildJsonTorture() {
  return BOM + JSON.stringify({
    nav: {
      save: 'Save',
      cancel: 'Cancel'
    },
    toolbar: {
      save: 'Save'
    },
    items: '{count, plural, one {# item} other {# items}}',
    untouched: 'Keep 中文 🎉'
  }, null, 2);
}

export function buildArbTorture() {
  return BOM + JSON.stringify({
    '@@locale': 'en',
    saveBtn: 'Save',
    '@saveBtn': {
      description: 'Saves the file',
      type: 'text'
    },
    saveEnergy: 'Save',
    '@saveEnergy': {
      description: 'Enables battery saver'
    },
    welcomeUser: 'Hello {user}!',
    '@welcomeUser': {
      description: 'Greeting message',
      placeholders: {
        user: {
          type: 'String',
          example: 'Ada'
        }
      }
    }
  }, null, 2);
}

export function buildPropertiesTorture() {
  return [
    `${BOM}# Comment line`,
    'btn.save=Save',
    'energy.save: Save',
    'path.example=C:\\\\new\\\\dir',
    'escaped.backslash=Ends with \\\\',
    'next.line=Should NOT be eaten',
    'continued=Line one \\',
    '  and line two',
    'unicode.hi=\\u0048\\u0069 中文'
  ].join('\r\n') + '\r\n';
}

export function buildResxTorture() {
  return `${BOM}<?xml version="1.0" encoding="utf-8"?>
<root>
  <resheader name="resmimetype"><value>text/microsoft-resx</value></resheader>
  <resheader name="version"><value>2.0</value></resheader>
  <data name="SaveBtn" xml:space="preserve">
    <value>Save</value>
    <comment>Main save button</comment>
  </data>
  <data name="SaveEnergy" xml:space="preserve">
    <value>Save</value>
    <comment>Battery mode</comment>
  </data>
  <data name="Entities" xml:space="preserve">
    <value>A &amp; B &lt; C</value>
  </data>
  <data name="BinaryIcon" type="System.Drawing.Bitmap" mimetype="application/x-microsoft.net.object.binary.base64">
    <value>BASE64DATA</value>
  </data>
</root>`;
}

export function buildWxlTorture(ns = 'http://schemas.microsoft.com/wix/2006/localization', culture = 'fr-FR') {
  return `${BOM}<?xml version="1.0" encoding="utf-8"?>
<WixLocalization xmlns="${ns}" Culture="${culture}">
  <String Id="Save1">Save</String>
  <String Id="Save2">Save</String>
  <String Id="Entities">A &amp; B &lt; C</String>
</WixLocalization>`;
}

export function buildQtTsTorture() {
  return `${BOM}<?xml version="1.0" encoding="utf-8"?>
<!DOCTYPE TS>
<TS version="2.1" language="es_ES">
  <context>
    <name>MainWindow</name>
    <message>
      <source>Save</source>
      <comment>Menu item</comment>
      <translation type="unfinished">Guardar borrador</translation>
    </message>
    <message>
      <source>Save</source>
      <comment>Power saving</comment>
      <translation type="unfinished"/>
    </message>
  </context>
  <context>
    <name>Dialog</name>
    <message>
      <source>A &amp; B &lt; C</source>
      <translation>A &amp; B &lt; C</translation>
    </message>
  </context>
</TS>`;
}

export function buildTxtTorture() {
  return [
    `${BOM}  Save`,
    '',
    'Save',
    'First sentence. Second sentence.',
    'Price is $100 today.'
  ].join('\r\n');
}

export function buildLargePo(count = 500) {
  const blocks = ['msgid ""\nmsgstr ""\n"Content-Type: text/plain; charset=UTF-8\\n"'];
  for (let i = 1; i <= count; i++) {
    blocks.push(`#. Note ${i}\n#: src/file${i}.js:${i}\nmsgid "Segment number ${i} with {user}."\nmsgstr ""`);
  }
  return blocks.join('\n\n') + '\n';
}

export function buildLargeXliff(count = 500) {
  const tus = [];
  for (let i = 1; i <= count; i++) {
    tus.push(`      <trans-unit id="tu-${i}"><source>Segment ${i} with <ph id="1"/> text.</source><target/></trans-unit>`);
  }
  return `<?xml version="1.0" encoding="UTF-8"?>\n<xliff version="1.2" xmlns="urn:oasis:names:tc:xliff:document:1.2"><file original="big.txt" source-language="en" target-language="es" datatype="plaintext"><body>\n${tus.join('\n')}\n</body></file></xliff>`;
}

export async function buildLargeDocx(count = 500) {
  const zip = new JSZip();
  const paras = [];
  for (let i = 1; i <= count; i++) {
    paras.push(`<w:p><w:r><w:t>Paragraph </w:t></w:r><w:r><w:rPr><w:b/></w:rPr><w:t>${i}</w:t></w:r></w:p>`);
  }
  zip.file('word/document.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${paras.join('')}</w:body></w:document>`);
  return await zip.generateAsync({ type: 'arraybuffer' });
}
