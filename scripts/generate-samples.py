#!/usr/bin/env python3
import zipfile, io, os, zlib

DECL = b'<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'

def esc(s):
    return s.replace('&', '&amp;').replace('<', '&lt;').replace('>', '&gt;')

def rPr(bold, italic, underline, sz=24):
    parts = ['<w:rPr>']
    if bold: parts.append('<w:b/>')
    if italic: parts.append('<w:i/>')
    if underline: parts.append('<w:u w:val="single"/>')
    parts.append(f'<w:sz w:val="{sz}"/><w:szCs w:val="{sz}"/>')
    parts.append('</w:rPr>')
    return ''.join(parts)

def run(text, bold=False, italic=False, underline=False, sz=24):
    return f'<w:r>{rPr(bold, italic, underline, sz)}<w:t xml:space="preserve">{esc(text)}</w:t></w:r>'

def xlsx_r(text, bold=False, italic=False, underline=False):
    parts = ['<r>']
    rpr_parts = ['<rPr>']
    if bold:
        rpr_parts.append('<b/>')
    if italic:
        rpr_parts.append('<i/>')
    if underline:
        rpr_parts.append('<u val="single"/>')
    rpr_parts.append('</rPr>')
    parts.append(''.join(rpr_parts))
    parts.append(f'<t xml:space="preserve">{esc(text)}</t></r>')
    return ''.join(parts)

def si_plain(text):
    return f'  <si><t xml:space="preserve">{esc(text)}</t></si>'

def si_rich(*runs):
    return '  <si>' + ''.join(runs) + '</si>'

def p(*runs):
    return '<w:p>' + ''.join(runs) + '</w:p>'

def cell(text, bold=False):
    return f'<w:tc><w:tcPr><w:tcW w:w="3000" w:type="dxa"/></w:tcPr><w:p>{run(text, bold)}</w:p></w:tc>'

def row(*cells):
    return '<w:tr>' + ''.join(cells) + '</w:tr>'

# ── DOCX ──────────────────────────────────────────────

docx_body = (
    p(run('Locversia DOCX Test Document', bold=True, sz=32),
      run(' - Formatting & Tables', italic=True, sz=32)) +
    p(run('This document demonstrates '),
      run('bold', bold=True),
      run(', '),
      run('italic', italic=True),
      run(', and '),
      run('underline', underline=True),
      run(' formatting within a single line.')) +
    p(run('Here is a second paragraph with a '),
      run('bold and italic', bold=True, italic=True),
      run(' combination, followed by some normal text that continues at length to ensure the parser handles longer content gracefully across multiple runs within the same paragraph.')) +
    p(run('Below this text there is a table. The table has two columns and three rows (including a header row).', underline=True)) +
    '<w:tbl><w:tblPr><w:tblW w:w="5000" w:type="dxa"/><w:tblBorders><w:top w:val="single" w:sz="4"/><w:bottom w:val="single" w:sz="4"/><w:left w:val="single" w:sz="4"/><w:right w:val="single" w:sz="4"/><w:insideH w:val="single" w:sz="4"/><w:insideV w:val="single" w:sz="4"/></w:tblBorders></w:tblPr>' + \
    row(cell('Column A Header', bold=True), cell('Column B Header', bold=True)) + \
    row(cell('Row 1 Data A'), cell('Row 1 Data B')) + \
    row(cell('Row 2 Data A'), cell('Row 2 Data B')) + \
    '</w:tbl>' +
    p(run('This final paragraph appears after the table. It contains a '),
      run('bold run', bold=True),
      run(' and a '),
      run('italic run', italic=True),
      run(' to confirm that text after complex structures is still parsed correctly.')) +
    p(run('Dirty split runs: '),
      run('bo', bold=True),
      run('ld', bold=True),
      run(' text with fragmented bold properties.'))
)

docx_xml = DECL + b'<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>' + docx_body.encode() + b'</w:body></w:document>'

docx_zip = zipfile.ZipFile('samples/sample.docx', 'w', zipfile.ZIP_DEFLATED)
docx_zip.writestr('[Content_Types].xml',
    DECL + b'<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>')
docx_zip.writestr('_rels/.rels',
    DECL + b'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>')
docx_zip.writestr('word/document.xml', docx_xml)
docx_zip.close()
print(f'Generated samples/sample.docx ({os.path.getsize("samples/sample.docx")} bytes)')

# ── XLSX ──────────────────────────────────────────────

ss_items = [
    'Hello from Locversia XLSX! This is a test spreadsheet with multiple strings.',
    'The quick brown fox jumps over the lazy dog.',
    si_rich(xlsx_r('Bold', bold=True), xlsx_r(' and ', bold=False), xlsx_r('italic', italic=True)),
    'Italic text cell content',
    'Mixed formatting demonstration string',
    'Column A Header',
    'Column B Header',
    'Row 1 Data A',
    'Row 1 Data B',
    'Row 2 Data A',
    'Row 2 Data B',
    'This is a much longer string that contains enough text to verify that the parser correctly handles strings with substantial content spanning multiple lines or exceeding typical short string lengths.',
    'Short string'
]

si_entries_list = []
for item in ss_items:
    if isinstance(item, str):
        if item.lstrip().startswith('<si>'):
            si_entries_list.append(item)
        else:
            si_entries_list.append(si_plain(item))
    else:
        si_entries_list.append(item)

si_entries = '\n'.join(si_entries_list)
ss_xml = DECL + f'<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="{len(ss_items)}" uniqueCount="{len(ss_items)}">\n{si_entries}\n</sst>'.encode()

xlsx_zip = zipfile.ZipFile('samples/sample.xlsx', 'w', zipfile.ZIP_DEFLATED)
xlsx_zip.writestr('[Content_Types].xml',
    DECL + b'<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/></Types>')
xlsx_zip.writestr('_rels/.rels',
    DECL + b'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>')
xlsx_zip.writestr('xl/workbook.xml',
    DECL + b'<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Sheet1" sheetId="1" r:id="rId1"/></sheets></workbook>')
xlsx_zip.writestr('xl/_rels/workbook.xml.rels',
    DECL + b'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings" Target="sharedStrings.xml"/></Relationships>')
sheet_rows = ''.join(f'    <row r="{i+1}"><c r="A{i+1}" t="s"><v>{i}</v></c></row>\n' for i in range(len(ss_items)))
xlsx_zip.writestr('xl/worksheets/sheet1.xml',
    DECL.decode() + f'<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>\n{sheet_rows}</sheetData></worksheet>')
xlsx_zip.writestr('xl/sharedStrings.xml', ss_xml)
xlsx_zip.close()
print(f'Generated samples/sample.xlsx ({os.path.getsize("samples/sample.xlsx")} bytes)')

# ── XLIFF ──────────────────────────────────────────────

xliff_entries = [
    ('1', 'Hello from Locversia XLIFF! This is a test XLIFF file with multiple translatable strings.', ''),
    ('2', 'The quick brown fox jumps over the lazy dog.', ''),
    ('3', 'XLIFF (XML Localisation Interchange File Format) is an industry-standard format.', ''),
    ('4', 'This file demonstrates a basic XLIFF 1.2 structure with trans-unit elements.', ''),
    ('5', 'Column A Header', ''),
    ('6', 'Column B Header', ''),
    ('7', 'Row 1 Data A', ''),
    ('8', 'Row 1 Data B', ''),
    ('9', 'Row 2 Data A', ''),
    ('10', 'Row 2 Data B', ''),
    ('11', 'This is a much longer string that contains enough text to verify that the parser correctly handles strings with substantial content spanning multiple lines or exceeding typical short string lengths.', ''),
    ('12', 'Nested formatting and special characters: &lt;b&gt;bold&lt;/b&gt;, &amp;amp; ampersand.', ''),
    ('13', 'Short string', '')
]

xliff_parts = ['<?xml version="1.0" encoding="UTF-8"?>']
xliff_parts.append('<xliff version="1.2" xmlns="urn:oasis:names:tc:xliff:document:1.2">')
xliff_parts.append('  <file source-language="en" target-language="es" datatype="plaintext">')
xliff_parts.append('    <body>')
for eid, src, tgt in xliff_entries:
    xliff_parts.append(f'      <trans-unit id="{eid}">')
    xliff_parts.append(f'        <source>{esc(src)}</source>')
    xliff_parts.append(f'        <target>{esc(tgt or src)}</target>')
    xliff_parts.append(f'      </trans-unit>')
xliff_parts.append('    </body>')
xliff_parts.append('  </file>')
xliff_parts.append('</xliff>')

with open('samples/sample.xliff', 'w', encoding='utf-8') as f:
    f.write('\n'.join(xliff_parts))
print(f'Generated samples/sample.xliff ({os.path.getsize("samples/sample.xliff")} bytes)')

# ── CSV ────────────────────────────────────────────────

csv_items = [
    ('greeting.hello', 'Hello from Locversia CSV! This is a test CSV file with multiple translatable strings.', ''),
    ('common.fox', 'The quick brown fox jumps over the lazy dog.', ''),
    ('format.description', 'CSV (Comma-Separated Values) is a simple, widely supported tabular format.', ''),
    ('test.multiline', 'This file demonstrates a basic CSV structure with key, source, and target columns.', ''),
    ('table.header_a', 'Column A Header', ''),
    ('table.header_b', 'Column B Header', ''),
    ('table.row1_a', 'Row 1 Data A', ''),
    ('table.row1_b', 'Row 1 Data B', ''),
    ('table.row2_a', 'Row 2 Data A', ''),
    ('table.row2_b', 'Row 2 Data B', ''),
    ('test.long_string', 'This is a much longer string that contains enough text to verify that the parser correctly handles strings with substantial content spanning multiple lines or exceeding typical short string lengths.', ''),
    ('test.special_chars', 'Cells with commas, "quotes", and newlines are properly escaped in standard CSV.', ''),
    ('test.short', 'Short string', '')
]

def esc_csv(s):
    if ',' in s or '"' in s or '\n' in s:
        return '"' + s.replace('"', '""') + '"'
    return s

with open('samples/sample.csv', 'w', encoding='utf-8') as f:
    f.write('key,source,target\n')
    for key, src, tgt in csv_items:
        f.write(f'{esc_csv(key)},{esc_csv(src)},{esc_csv(tgt)}\n')
print(f'Generated samples/sample.csv ({os.path.getsize("samples/sample.csv")} bytes)')

# ── ODT ──────────────────────────────────────────────

ODT_TEXT_NS = 'urn:oasis:names:tc:opendocument:xmlns:text:1.0'
ODT_OFFICE_NS = 'urn:oasis:names:tc:opendocument:xmlns:office:1.0'
ODT_STYLE_NS = 'urn:oasis:names:tc:opendocument:xmlns:style:1.0'
ODT_MANIFEST_NS = 'urn:oasis:names:tc:opendocument:xmlns:manifest:1.0'

odt_entries = [
    'Locversia ODT Test Document',
    'This is a test OpenDocument Text file with multiple paragraphs.',
    'The quick brown fox jumps over the lazy dog.',
    'ODT (OpenDocument Text) is the standard format for LibreOffice and OpenOffice.',
    'This document demonstrates basic paragraph parsing for translation.',
    'Here is a paragraph with bold and italic formatting on specific words within the line.',
    'A shorter paragraph.',
    'Another paragraph that contains a longer string of text to verify the parser correctly handles substantial content spanning multiple lines or exceeding typical short string lengths.',
    'Final paragraph - end of test document.'
]

odt_parts = []
odt_parts.append('<?xml version="1.0" encoding="UTF-8"?>')
odt_parts.append(f'<office:document-content xmlns:office="{ODT_OFFICE_NS}" xmlns:text="{ODT_TEXT_NS}" xmlns:style="{ODT_STYLE_NS}" office:version="1.2">')
odt_parts.append('  <office:body>')
odt_parts.append('    <office:text>')
for entry in odt_entries:
    es_entry = entry.replace('&', '&amp;').replace('<', '&lt;').replace('>', '&gt;').replace('"', '&quot;')
    odt_parts.append(f'      <text:p>{es_entry}</text:p>')
odt_parts.append('    </office:text>')
odt_parts.append('  </office:body>')
odt_parts.append('</office:document-content>')

odt_content_xml = '\n'.join(odt_parts)

odt_manifest_xml = f'''<?xml version="1.0" encoding="UTF-8"?>
<manifest:manifest xmlns:manifest="{ODT_MANIFEST_NS}" manifest:version="1.2">
  <manifest:file-entry manifest:full-path="/" manifest:version="1.2" manifest:media-type="application/vnd.oasis.opendocument.text"/>
  <manifest:file-entry manifest:full-path="content.xml" manifest:media-type="text/xml"/>
</manifest:manifest>'''

odt_zip = zipfile.ZipFile('samples/sample.odt', 'w', zipfile.ZIP_DEFLATED)
odt_zip.writestr('mimetype', 'application/vnd.oasis.opendocument.text', compress_type=zipfile.ZIP_STORED)
odt_zip.writestr('META-INF/manifest.xml', odt_manifest_xml)
odt_zip.writestr('content.xml', odt_content_xml)
odt_zip.close()
print(f'Generated samples/sample.odt ({os.path.getsize("samples/sample.odt")} bytes)')

# ── ODS ──────────────────────────────────────────────

ODS_TABLE_NS = 'urn:oasis:names:tc:opendocument:xmlns:table:1.0'

ods_entries = [
    'Hello from Locversia ODS! This is a test spreadsheet.',
    'The quick brown fox jumps over the lazy dog.',
    'ODS (OpenDocument Spreadsheet) is the standard format for LibreOffice Calc.',
    'Column A Header',
    'Column B Header',
    'Row 1 Data A',
    'Row 1 Data B',
    'Row 2 Data A',
    'Row 2 Data B',
    'This is a much longer string that contains enough text to verify parser handles longer content.',
    'Short string'
]

ods_cells = '\n'.join(
    f'      <table:table-row><table:table-cell office:value-type="string"><text:p>{esc(s)}</text:p></table:table-cell></table:table-row>'
    for s in ods_entries
)

ods_content_xml = f'''<?xml version="1.0" encoding="UTF-8"?>
<office:document-content xmlns:office="{ODT_OFFICE_NS}" xmlns:text="{ODT_TEXT_NS}" xmlns:table="{ODS_TABLE_NS}" office:version="1.2">
  <office:body>
    <office:spreadsheet>
      <table:table table:name="Sheet1">
{ods_cells}
      </table:table>
    </office:spreadsheet>
  </office:body>
</office:document-content>'''

ods_manifest_xml = f'''<?xml version="1.0" encoding="UTF-8"?>
<manifest:manifest xmlns:manifest="{ODT_MANIFEST_NS}" manifest:version="1.2">
  <manifest:file-entry manifest:full-path="/" manifest:version="1.2" manifest:media-type="application/vnd.oasis.opendocument.spreadsheet"/>
  <manifest:file-entry manifest:full-path="content.xml" manifest:media-type="text/xml"/>
</manifest:manifest>'''

ods_zip = zipfile.ZipFile('samples/sample.ods', 'w', zipfile.ZIP_DEFLATED)
ods_zip.writestr('mimetype', 'application/vnd.oasis.opendocument.spreadsheet', compress_type=zipfile.ZIP_STORED)
ods_zip.writestr('META-INF/manifest.xml', ods_manifest_xml)
ods_zip.writestr('content.xml', ods_content_xml)
ods_zip.close()
print(f'Generated samples/sample.ods ({os.path.getsize("samples/sample.ods")} bytes)')

# ── TXT ──────────────────────────────────────────────

txt_content = """Hello from Locversia TXT! This is a test text file.
The quick brown fox jumps over the lazy dog.
TXT (Plain Text) is the most universal format.
This is a much longer string that contains enough text to verify parser handles longer content.
Short string"""

with open('samples/sample.txt', 'w', encoding='utf-8') as f:
    f.write(txt_content)
print(f'Generated samples/sample.txt ({os.path.getsize("samples/sample.txt")} bytes)')

# ── ODP ──────────────────────────────────────────────

ODP_DRAW_NS = 'urn:oasis:names:tc:opendocument:xmlns:drawing:1.0'

odp_entries = [
    'Hello from Locversia ODP! This is a test presentation.',
    'The quick brown fox jumps over the lazy dog.',
    'ODP (OpenDocument Presentation) is the standard format for LibreOffice Impress.',
    'This is a much longer string that contains enough text to verify parser handles longer content.',
    'Short string'
]

odp_paras = '\n'.join(f'      <text:p>{esc(s)}</text:p>' for s in odp_entries)

odp_content_xml = f'''<?xml version="1.0" encoding="UTF-8"?>
<office:document-content xmlns:office="{ODT_OFFICE_NS}" xmlns:text="{ODT_TEXT_NS}" xmlns:draw="{ODP_DRAW_NS}" office:version="1.2">
  <office:body>
    <office:presentation>
      <draw:page draw:name="Slide1">
{odp_paras}
      </draw:page>
    </office:presentation>
  </office:body>
</office:document-content>'''

odp_manifest_xml = f'''<?xml version="1.0" encoding="UTF-8"?>
<manifest:manifest xmlns:manifest="{ODT_MANIFEST_NS}" manifest:version="1.2">
  <manifest:file-entry manifest:full-path="/" manifest:version="1.2" manifest:media-type="application/vnd.oasis.opendocument.presentation"/>
  <manifest:file-entry manifest:full-path="content.xml" manifest:media-type="text/xml"/>
</manifest:manifest>'''

odp_zip = zipfile.ZipFile('samples/sample.odp', 'w', zipfile.ZIP_DEFLATED)
odp_zip.writestr('mimetype', 'application/vnd.oasis.opendocument.presentation', compress_type=zipfile.ZIP_STORED)
odp_zip.writestr('META-INF/manifest.xml', odp_manifest_xml)
odp_zip.writestr('content.xml', odp_content_xml)
odp_zip.close()
print(f'Generated samples/sample.odp ({os.path.getsize("samples/sample.odp")} bytes)')

# ── HTML ─────────────────────────────────────────────
# Comprehensive inline-tag gallery for parser + editor QA (chips, attribute rows, round-trip).

html_sample = '''<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="description" content="Comprehensive Locversia HTML tag, attribute, and round-trip sample.">
  <title>Locversia HTML Tag Gallery</title>
</head>
<body>
  <p>Hello from <strong>Locversia</strong> with an <a href="https://traduversia.com/en/docs">official link</a>.</p>
  <p>Line one<br>Line two with <em>emphasis</em> and <span class="hint" title="Inline tooltip">inline note</span>.</p>
  <p>See the <img src="assets/diagram.png" alt="Architecture diagram"> below.</p>
  <p>Also visit <a href="https://traduversia.com/support" aria-label="Support portal">support</a> for help.</p>
  <p>Formula H<sub>2</sub>O is <mark>highlighted</mark>. Press <kbd>Ctrl+S</kbd> or run <code>npm test</code>. <small>Fine print.</small> Was <s>wrong</s>, <del>removed</del>, <ins>added</ins>. Style: <b>bold</b>, <i>italic</i>, <u>underlined</u>, x<sup>2</sup>.</p>
  <p>The <abbr title="Application Programming Interface">API</abbr> on <time datetime="2026-06-28">June 28, 2026</time>. <cite>The Manual</cite> says <q cite="https://example.com/ref">quote text</q>.</p>
  <p>Hard break ends here.</p>
  <hr>
  <p>Soft break with hy<wbr>phenation continues.</p>
  <p>Watch <video src="demo.mp4" controls><source src="demo.webm" type="video/webm"><track kind="captions" src="captions-en.vtt"></video> now.</p>
  <p>Listen <audio src="demo.mp3" controls></audio> here.</p>
  <p>Icon <svg viewBox="0 0 10 10" aria-label="Star icon"><rect width="10" height="10"/></svg> shown.</p>
  <p>Frame <iframe src="https://example.com/embed" title="Demo frame"></iframe> below.</p>
  <p>Legacy <embed src="assets/plugin.swf"> plugin.</p>
  <p>Object <object data="assets/manual.pdf" type="application/pdf"></object> file.</p>
  <p>Math <math><mi>x</mi><mo>+</mo><mi>y</mi></math> expression.</p>
</body>
</html>
'''

with open('samples/sample.html', 'w', encoding='utf-8') as f:
    f.write(html_sample)
print(f'Generated samples/sample.html ({os.path.getsize("samples/sample.html")} bytes)')

# ── Torture corpus (demo-prep S3 — short, edge-case-dense) ─────────────────

XLIFF_INLINE_TORTURE_BODY = """
      <trans-unit id="torture-nested">
        <source>Start <g id="1" ctype="bold">bold <ph id="2" ctype="x-html" equiv-text="*"/> nested</g> and <x id="3"/> end.</source>
        <target>Start <g id="1" ctype="bold">fett <ph id="2" ctype="x-html" equiv-text="*"/> nested</g> and <x id="3"/> end.</target>
      </trans-unit>
      <trans-unit id="torture-bpt">
        <source>Pair <bpt id="4" ctype="bold" rid="4"/>word<ept id="4"/> here.</source>
        <target>Paar <bpt id="4" ctype="bold" rid="4"/>Wort<ept id="4"/> hier.</target>
      </trans-unit>"""

def build_xliff_torture(extra_namespaces=''):
    ns_attr = f' {extra_namespaces}' if extra_namespaces else ''
    return f'''<?xml version="1.0" encoding="UTF-8"?>
<xliff version="1.2" xmlns="urn:oasis:names:tc:xliff:document:1.2"{ns_attr}>
  <file source-language="en-US" target-language="de-DE" datatype="plaintext">
    <body>{XLIFF_INLINE_TORTURE_BODY}
    </body>
  </file>
</xliff>'''

def compress_mqxlz(data: bytes) -> bytes:
    """Zlib-wrapped DEFLATE — matches browser CompressionStream('deflate') / memoQ .mqxlz."""
    return zlib.compress(data, level=9)

# torture-po.po — game tags, multiline, msgctxt, escapes
torture_po = '''msgid ""
msgstr ""
"Content-Type: text/plain; charset=UTF-8\\n"
"Language: en\\n"

#: torture.png
msgctxt "ctx.torture"
msgid "Line with <color=purple>tag</color> and \\"quotes\\""
msgstr "Línea con <color=purple>etiqueta</color> y \\"comillas\\""

msgid ""
"Multiline "
"source"
msgstr ""
"Fuente "
"multilínea"

msgid "Brace {var} and <br/> self-close"
msgstr "Llave {var} y <br/> autocierre"

msgid "Escaped\\\\nnot newline"
msgstr "Escapado\\\\nno salto"
'''
with open('samples/torture-po.po', 'w', encoding='utf-8') as f:
    f.write(torture_po)
print(f'Generated samples/torture-po.po ({os.path.getsize("samples/torture-po.po")} bytes)')

# torture-html.html — inline tags, attributes, split runs, entities
torture_html = '''<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="description" content="Torture sample for inline tags and attributes.">
  <title>Torture HTML</title>
</head>
<body>
  <p><strong>Bold</strong>, <em>italic</em>, and <a href="https://example.com" aria-label="Example link">link</a>.</p>
  <p>Split <b>bo</b><b>ld</b> runs; <img src="icon.png" alt="icon">; H<sub>2</sub>O.</p>
  <p>Entity &amp; test.<br>Second line.</p>
  <hr>
  <p><code>npm test</code> with <kbd>Ctrl+S</kbd>.</p>
</body>
</html>
'''
with open('samples/torture-html.html', 'w', encoding='utf-8') as f:
    f.write(torture_html)
print(f'Generated samples/torture-html.html ({os.path.getsize("samples/torture-html.html")} bytes)')

# torture-docx.docx — split runs, combo formatting, compact table
torture_docx_body = (
    p(run('Torture: '),
      run('bo', bold=True),
      run('ld', bold=True),
      run(' + '),
      run('bi', bold=True, italic=True),
      run(' + '),
      run('underline', underline=True)) +
    p(run('Cell A1', bold=True), run(' | Cell B1', italic=True)) +
    '<w:tbl><w:tblPr><w:tblW w:w="4000" w:type="dxa"/></w:tblPr>' +
    row(cell('A', bold=True), cell('B', bold=True)) +
    row(cell('1'), cell('2')) +
    '</w:tbl>' +
    p(run('After table: '),
      run('it', italic=True),
      run('alic', italic=True))
)
torture_docx_xml = DECL + b'<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>' + torture_docx_body.encode() + b'</w:body></w:document>'
torture_docx_zip = zipfile.ZipFile('samples/torture-docx.docx', 'w', zipfile.ZIP_DEFLATED)
torture_docx_zip.writestr('[Content_Types].xml',
    DECL + b'<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>')
torture_docx_zip.writestr('_rels/.rels',
    DECL + b'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>')
torture_docx_zip.writestr('word/document.xml', torture_docx_xml)
torture_docx_zip.close()
print(f'Generated samples/torture-docx.docx ({os.path.getsize("samples/torture-docx.docx")} bytes)')

# torture-xlsx.xlsx — rich-text split runs + plain specials
torture_ss_items = [
    si_rich(xlsx_r('Bo', bold=True), xlsx_r('ld', bold=True), xlsx_r(' ', bold=False), xlsx_r('it', italic=True), xlsx_r('alic', italic=True)),
    si_plain('Ampersand & "quotes" in plain cell'),
    si_plain('Short')
]
torture_si_entries = '\n'.join(torture_ss_items)
torture_ss_xml = DECL + f'<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="{len(torture_ss_items)}" uniqueCount="{len(torture_ss_items)}">\n{torture_si_entries}\n</sst>'.encode()
torture_xlsx_zip = zipfile.ZipFile('samples/torture-xlsx.xlsx', 'w', zipfile.ZIP_DEFLATED)
torture_xlsx_zip.writestr('[Content_Types].xml',
    DECL + b'<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/></Types>')
torture_xlsx_zip.writestr('_rels/.rels',
    DECL + b'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>')
torture_xlsx_zip.writestr('xl/workbook.xml',
    DECL + b'<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Torture" sheetId="1" r:id="rId1"/></sheets></workbook>')
torture_xlsx_zip.writestr('xl/_rels/workbook.xml.rels',
    DECL + b'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings" Target="sharedStrings.xml"/></Relationships>')
torture_sheet_rows = ''.join(f'    <row r="{i+1}"><c r="A{i+1}" t="s"><v>{i}</v></c></row>\n' for i in range(len(torture_ss_items)))
torture_xlsx_zip.writestr('xl/worksheets/sheet1.xml',
    DECL.decode() + f'<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>\n{torture_sheet_rows}</sheetData></worksheet>')
torture_xlsx_zip.writestr('xl/sharedStrings.xml', torture_ss_xml)
torture_xlsx_zip.close()
print(f'Generated samples/torture-xlsx.xlsx ({os.path.getsize("samples/torture-xlsx.xlsx")} bytes)')

# torture-sdlxliff.sdlxliff — Trados namespace + inline tag torture
torture_sdlxliff = build_xliff_torture('xmlns:sdl="http://sdl.com/FileTypes/SdlXliff/1.0"')
with open('samples/torture-sdlxliff.sdlxliff', 'w', encoding='utf-8') as f:
    f.write(torture_sdlxliff)
print(f'Generated samples/torture-sdlxliff.sdlxliff ({os.path.getsize("samples/torture-sdlxliff.sdlxliff")} bytes)')

# torture-mqxliff.mqxliff — memoQ namespace + inline tag torture
torture_mqxliff = build_xliff_torture('xmlns:mq="urn:memoq:1.0"')
with open('samples/torture-mqxliff.mqxliff', 'w', encoding='utf-8') as f:
    f.write(torture_mqxliff)
print(f'Generated samples/torture-mqxliff.mqxliff ({os.path.getsize("samples/torture-mqxliff.mqxliff")} bytes)')

# sample.mqxlz — deflate-wrapped torture-mqxliff (memoQ compressed export)
mqxlz_bytes = compress_mqxlz(torture_mqxliff.encode('utf-8'))
with open('samples/sample.mqxlz', 'wb') as f:
    f.write(mqxlz_bytes)
print(f'Generated samples/sample.mqxlz ({os.path.getsize("samples/sample.mqxlz")} bytes)')

# ── Tag-density torture (demo-prep S3t — Tier 1 profiles) ─────────────────

XLIFF_INLINE_TAG_DENSITY_BODY = """
      <trans-unit id="tags-deep-g">
        <source>Root <g id="1" ctype="bold">L1 <g id="2" ctype="italic">L2 <ph id="3" ctype="x-html" equiv-text="*"/> mid</g> tail</g> end.</source>
        <target>Wurzel <g id="1" ctype="bold">E1 <g id="2" ctype="italic">E2 <ph id="3" ctype="x-html" equiv-text="*"/> mitte</g> rest</g> aus.</target>
      </trans-unit>
      <trans-unit id="tags-bpt-stack">
        <source><bpt id="4" ctype="bold" rid="4"/>A<bpt id="5" ctype="italic" rid="5"/>B<ept id="5"/><ept id="4"/> done.</source>
        <target><bpt id="4" ctype="bold" rid="4"/>A<bpt id="5" ctype="italic" rid="5"/>B<ept id="5"/><ept id="4"/> fertig.</target>
      </trans-unit>
      <trans-unit id="tags-mixed">
        <source>Open <g id="6" ctype="x-html">chip <x id="7"/> break</g> close.</source>
        <target>Offen <g id="6" ctype="x-html">Chip <x id="7"/> Bruch</g> zu.</target>
      </trans-unit>"""

def build_xliff_tag_density(extra_namespaces=''):
    ns_attr = f' {extra_namespaces}' if extra_namespaces else ''
    return f'''<?xml version="1.0" encoding="UTF-8"?>
<xliff version="1.2" xmlns="urn:oasis:names:tc:xliff:document:1.2"{ns_attr}>
  <file source-language="en-US" target-language="de-DE" datatype="plaintext">
    <body>{XLIFF_INLINE_TAG_DENSITY_BODY}
    </body>
  </file>
</xliff>'''

# torture-tags-po.po — high tag count, vars, gender-style blocks, tag-only tail
torture_tags_po = '''msgid ""
msgstr ""
"Content-Type: text/plain; charset=UTF-8\\n"
"Language: en\\n"

msgid "{hero} sees <color=red>danger</color>, <color=cyan>hope</color>, and <color=gold>{item}</color> near <color=purple>Western Hero</color>."
msgstr "{hero} ve <color=red>peligro</color>, <color=cyan>esperanza</color> y <color=gold>{item}</color> cerca de <color=purple>Héroe del Oeste</color>."

msgid "Gender block: {player} met <color=blue>him</color> or <color=pink>her</color> at {place}."
msgstr "Bloque de género: {player} conoció a <color=blue>él</color> o <color=pink>ella</color> en {place}."

msgid "<color=orange>Tag</color><color=green>only</color><color=red>tail</color>"
msgstr "<color=orange>Etiqueta</color><color=green>solo</color><color=red>cola</color>"

msgid "Stack <color=red>red <color=yellow>yellow</color> red</color> nested colors with {var}."
msgstr "Pila <color=red>rojo <color=yellow>amarillo</color> rojo</color> anidada con {var}."
'''
with open('samples/torture-tags-po.po', 'w', encoding='utf-8') as f:
    f.write(torture_tags_po)
print(f'Generated samples/torture-tags-po.po ({os.path.getsize("samples/torture-tags-po.po")} bytes)')

# torture-tags-html.html — deep + crossed-style inline nesting
torture_tags_html = '''<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <title>Tag density HTML</title>
</head>
<body>
  <p><strong><em><u>Triple nested emphasis</u></em></strong> and <b>bold <i>both</i></b> then <i>italic <b>cross</b></i>.</p>
  <p>Split <strong>st</strong><strong>rong</strong> runs; <span class="a"><span class="b">nested spans</span></span>.</p>
  <p><code>npm test</code> with <kbd>Ctrl</kbd>+<kbd>S</kbd> and <mark>highlight</mark>.</p>
</body>
</html>
'''
with open('samples/torture-tags-html.html', 'w', encoding='utf-8') as f:
    f.write(torture_tags_html)
print(f'Generated samples/torture-tags-html.html ({os.path.getsize("samples/torture-tags-html.html")} bytes)')

# torture-tags-docx.docx — split runs, combo formatting, crossed-style stacks
torture_tags_docx_body = (
    p(run('{hero} tags: '),
      run('bo', bold=True),
      run('ld', bold=True),
      run(' + '),
      run('bi', bold=True, italic=True),
      run(' + '),
      run('u', underline=True),
      run(' stack '),
      run('w', bold=True),
      run('or', bold=True, italic=True),
      run('d', italic=True)) +
    p(run('Underline '),
      run('biu', bold=True, italic=True, underline=True),
      run(' combo.')) +
    p(run('Plain tail after tags.'))
)
torture_tags_docx_xml = DECL + b'<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>' + torture_tags_docx_body.encode() + b'</w:body></w:document>'
torture_tags_docx_zip = zipfile.ZipFile('samples/torture-tags-docx.docx', 'w', zipfile.ZIP_DEFLATED)
torture_tags_docx_zip.writestr('[Content_Types].xml',
    DECL + b'<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>')
torture_tags_docx_zip.writestr('_rels/.rels',
    DECL + b'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>')
torture_tags_docx_zip.writestr('word/document.xml', torture_tags_docx_xml)
torture_tags_docx_zip.close()
print(f'Generated samples/torture-tags-docx.docx ({os.path.getsize("samples/torture-tags-docx.docx")} bytes)')

# torture-tags-xlsx.xlsx — rich-text split runs + crossed-style stacks
torture_tags_ss_items = [
    si_rich(
        xlsx_r('Bo', bold=True), xlsx_r('ld', bold=True), xlsx_r(' ', bold=False),
        xlsx_r('it', italic=True), xlsx_r('alic', italic=True),
        xlsx_r(' + ', bold=False),
        xlsx_r('bi', bold=True, italic=True)
    ),
    si_rich(
        xlsx_r('W', bold=True), xlsx_r('or', bold=True, italic=True), xlsx_r('d', italic=True)
    ),
    si_plain('Plain after rich tags')
]
torture_tags_si_entries = '\n'.join(torture_tags_ss_items)
torture_tags_ss_xml = DECL + f'<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="{len(torture_tags_ss_items)}" uniqueCount="{len(torture_tags_ss_items)}">\n{torture_tags_si_entries}\n</sst>'.encode()
torture_tags_xlsx_zip = zipfile.ZipFile('samples/torture-tags-xlsx.xlsx', 'w', zipfile.ZIP_DEFLATED)
torture_tags_xlsx_zip.writestr('[Content_Types].xml',
    DECL + b'<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/></Types>')
torture_tags_xlsx_zip.writestr('_rels/.rels',
    DECL + b'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>')
torture_tags_xlsx_zip.writestr('xl/workbook.xml',
    DECL + b'<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Tags" sheetId="1" r:id="rId1"/></sheets></workbook>')
torture_tags_xlsx_zip.writestr('xl/_rels/workbook.xml.rels',
    DECL + b'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings" Target="sharedStrings.xml"/></Relationships>')
torture_tags_xlsx_zip.writestr('xl/worksheets/sheet1.xml',
    DECL + b'<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="A2" t="s"><v>1</v></c><c r="A3" t="s"><v>2</v></c></row></sheetData></worksheet>')
torture_tags_xlsx_zip.writestr('xl/sharedStrings.xml', torture_tags_ss_xml)
torture_tags_xlsx_zip.close()
print(f'Generated samples/torture-tags-xlsx.xlsx ({os.path.getsize("samples/torture-tags-xlsx.xlsx")} bytes)')

# torture-tags-sdlxliff / torture-tags-mqxliff — deep inline stacks (Trados/memoQ)
torture_tags_sdlxliff = build_xliff_tag_density('xmlns:sdl="http://sdl.com/FileTypes/SdlXliff/1.0"')
with open('samples/torture-tags-sdlxliff.sdlxliff', 'w', encoding='utf-8') as f:
    f.write(torture_tags_sdlxliff)
print(f'Generated samples/torture-tags-sdlxliff.sdlxliff ({os.path.getsize("samples/torture-tags-sdlxliff.sdlxliff")} bytes)')

torture_tags_mqxliff = build_xliff_tag_density('xmlns:mq="urn:memoq:1.0"')
with open('samples/torture-tags-mqxliff.mqxliff', 'w', encoding='utf-8') as f:
    f.write(torture_tags_mqxliff)
print(f'Generated samples/torture-tags-mqxliff.mqxliff ({os.path.getsize("samples/torture-tags-mqxliff.mqxliff")} bytes)')

torture_tags_mqxlz_bytes = compress_mqxlz(torture_tags_mqxliff.encode('utf-8'))
with open('samples/torture-tags.mqxlz', 'wb') as f:
    f.write(torture_tags_mqxlz_bytes)
print(f'Generated samples/torture-tags.mqxlz ({os.path.getsize("samples/torture-tags.mqxlz")} bytes)')

# ── Torture corpus Tier 2/3 (demo-prep S4) ─────────────────────────────────

# torture-csv.csv — commas, quotes, embedded newlines, unicode
torture_csv = '''key,source,target
edge.comma,"Cell with comma, inside","Celda con coma, dentro"
edge.quotes,"He said ""hi""","Dijo ""hola"""
edge.newline,"Line one\\nLine two","Línea uno\\nLínea dos"
edge.unicode,"Café — €","Café — €"
'''
with open('samples/torture-csv.csv', 'w', encoding='utf-8') as f:
    f.write(torture_csv)
print(f'Generated samples/torture-csv.csv ({os.path.getsize("samples/torture-csv.csv")} bytes)')

# torture-json.json — quotes, slashes, unicode (sorted keys for round-trip)
torture_json = '''{
  "edge.quotes": "Say \\"hello\\"",
  "edge.slash": "Path\\\\to\\\\file",
  "edge.unicode": "Emoji ok"
}
'''
with open('samples/torture-json.json', 'w', encoding='utf-8') as f:
    f.write(torture_json)
print(f'Generated samples/torture-json.json ({os.path.getsize("samples/torture-json.json")} bytes)')

# torture-properties.properties — unicode, escapes, line continuation
torture_properties = '''# Torture sample
edge.unicode=Café ñ
edge.escape=Line one\\nLine two
edge.continuation=part1\\
part2
'''
with open('samples/torture-properties.properties', 'w', encoding='utf-8') as f:
    f.write(torture_properties)
print(f'Generated samples/torture-properties.properties ({os.path.getsize("samples/torture-properties.properties")} bytes)')

# torture-txt.txt — blank lines, tab, trailing spaces
torture_txt = '''Line one with content.

Line after blank line.
Tab\there.
Trailing space line.   
'''
with open('samples/torture-txt.txt', 'w', encoding='utf-8') as f:
    f.write(torture_txt)
print(f'Generated samples/torture-txt.txt ({os.path.getsize("samples/torture-txt.txt")} bytes)')

# torture-xliff.xliff / torture-mxliff.mxliff — inline tag stacks (Tier 2 CAT)
torture_xliff = build_xliff_torture()
with open('samples/torture-xliff.xliff', 'w', encoding='utf-8') as f:
    f.write(torture_xliff)
print(f'Generated samples/torture-xliff.xliff ({os.path.getsize("samples/torture-xliff.xliff")} bytes)')

torture_mxliff = build_xliff_torture('xmlns:m="urn:memsource:1.0"')
with open('samples/torture-mxliff.mxliff', 'w', encoding='utf-8') as f:
    f.write(torture_mxliff)
print(f'Generated samples/torture-mxliff.mxliff ({os.path.getsize("samples/torture-mxliff.mxliff")} bytes)')

# torture-md.md — headings, links, lists, table, blockquote (one span per block)
torture_md = '''# Torture heading

Paragraph without inline markup.

[link text](https://example.com)

*emphasis line*

- List item one
- Item two

> Blockquote line.

| H1 | H2 |
| -- | -- |
| A  | B  |
'''
with open('samples/torture-md.md', 'w', encoding='utf-8') as f:
    f.write(torture_md)
print(f'Generated samples/torture-md.md ({os.path.getsize("samples/torture-md.md")} bytes)')

# torture-odt.odt — special chars, short paragraphs
torture_odt_entries = [
    'Torture ODT: "quotes" and café',
    'Ampersand & entity test.',
    'Final short paragraph.'
]
torture_odt_parts = ['<?xml version="1.0" encoding="UTF-8"?>', f'<office:document-content xmlns:office="{ODT_OFFICE_NS}" xmlns:text="{ODT_TEXT_NS}" xmlns:style="{ODT_STYLE_NS}" office:version="1.2">', '  <office:body>', '    <office:text>']
for entry in torture_odt_entries:
    es_entry = entry.replace('&', '&amp;').replace('<', '&lt;').replace('>', '&gt;').replace('"', '&quot;')
    torture_odt_parts.append(f'      <text:p>{es_entry}</text:p>')
torture_odt_parts += ['    </office:text>', '  </office:body>', '</office:document-content>']
torture_odt_content = '\n'.join(torture_odt_parts)
torture_odt_zip = zipfile.ZipFile('samples/torture-odt.odt', 'w', zipfile.ZIP_DEFLATED)
torture_odt_zip.writestr('mimetype', 'application/vnd.oasis.opendocument.text', compress_type=zipfile.ZIP_STORED)
torture_odt_zip.writestr('META-INF/manifest.xml', odt_manifest_xml)
torture_odt_zip.writestr('content.xml', torture_odt_content)
torture_odt_zip.close()
print(f'Generated samples/torture-odt.odt ({os.path.getsize("samples/torture-odt.odt")} bytes)')

# torture-ods.ods — unicode and punctuation in cells
torture_ods_entries = [
    'Cell "quoted"',
    'Café €',
    'Row 3 value'
]
torture_ods_cells = '\n'.join(
    f'      <table:table-row><table:table-cell office:value-type="string"><text:p>{esc(s)}</text:p></table:table-cell></table:table-row>'
    for s in torture_ods_entries
)
torture_ods_content = f'''<?xml version="1.0" encoding="UTF-8"?>
<office:document-content xmlns:office="{ODT_OFFICE_NS}" xmlns:text="{ODT_TEXT_NS}" xmlns:table="{ODS_TABLE_NS}" office:version="1.2">
  <office:body>
    <office:spreadsheet>
      <table:table table:name="Torture">
{torture_ods_cells}
      </table:table>
    </office:spreadsheet>
  </office:body>
</office:document-content>'''
torture_ods_zip = zipfile.ZipFile('samples/torture-ods.ods', 'w', zipfile.ZIP_DEFLATED)
torture_ods_zip.writestr('mimetype', 'application/vnd.oasis.opendocument.spreadsheet', compress_type=zipfile.ZIP_STORED)
torture_ods_zip.writestr('META-INF/manifest.xml', ods_manifest_xml)
torture_ods_zip.writestr('content.xml', torture_ods_content)
torture_ods_zip.close()
print(f'Generated samples/torture-ods.ods ({os.path.getsize("samples/torture-ods.ods")} bytes)')

# torture-odp.odp — slide paragraphs with entities
torture_odp_entries = [
    'Slide: bold & italic words',
    'Entity &amp; preserved in source text',
    'Short closing line'
]
torture_odp_paras = '\n'.join(f'      <text:p>{esc(s)}</text:p>' for s in torture_odp_entries)
torture_odp_content = f'''<?xml version="1.0" encoding="UTF-8"?>
<office:document-content xmlns:office="{ODT_OFFICE_NS}" xmlns:text="{ODT_TEXT_NS}" xmlns:draw="{ODP_DRAW_NS}" office:version="1.2">
  <office:body>
    <office:presentation>
      <draw:page draw:name="Slide1">
{torture_odp_paras}
      </draw:page>
    </office:presentation>
  </office:body>
</office:document-content>'''
torture_odp_zip = zipfile.ZipFile('samples/torture-odp.odp', 'w', zipfile.ZIP_DEFLATED)
torture_odp_zip.writestr('mimetype', 'application/vnd.oasis.opendocument.presentation', compress_type=zipfile.ZIP_STORED)
torture_odp_zip.writestr('META-INF/manifest.xml', odp_manifest_xml)
torture_odp_zip.writestr('content.xml', torture_odp_content)
torture_odp_zip.close()
print(f'Generated samples/torture-odp.odp ({os.path.getsize("samples/torture-odp.odp")} bytes)')

# torture-epub.epub — single XHTML chapter with inline tags and attributes
torture_ch1_xhtml = '''<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml">
<head><title>Torture</title></head>
<body>
  <p><strong>Bold</strong> and <em>italic</em> with <a href="https://example.com">link</a>.</p>
  <p>Entity &amp; test.<br/>Line two.</p>
  <p><img src="icon.png" alt="Diagram icon"/></p>
</body>
</html>'''
torture_epub_opf = '''<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" unique-identifier="bookid" version="3.0">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:identifier id="bookid">urn:uuid:locversia-torture-001</dc:identifier>
    <dc:title>Torture EPUB</dc:title>
    <dc:language>en</dc:language>
  </metadata>
  <manifest>
    <item id="ch1" href="ch1.xhtml" media-type="application/xhtml+xml"/>
  </manifest>
  <spine>
    <itemref idref="ch1"/>
  </spine>
</package>'''
torture_container_xml = '''<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>'''
torture_epub_zip = zipfile.ZipFile('samples/torture-epub.epub', 'w', zipfile.ZIP_DEFLATED)
torture_epub_zip.writestr('mimetype', 'application/epub+zip', compress_type=zipfile.ZIP_STORED)
torture_epub_zip.writestr('META-INF/container.xml', torture_container_xml)
torture_epub_zip.writestr('OEBPS/content.opf', torture_epub_opf)
torture_epub_zip.writestr('OEBPS/ch1.xhtml', torture_ch1_xhtml)
torture_epub_zip.close()
print(f'Generated samples/torture-epub.epub ({os.path.getsize("samples/torture-epub.epub")} bytes)')

print('Done.')
