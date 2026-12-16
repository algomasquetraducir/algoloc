import JSZip from 'jszip';
import { writeFileSync, unlinkSync, existsSync } from 'fs';

const DECL = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const NS_W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const NS_R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';

function esc(s) { return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }

function rPr(bold, italic, underline, sz) {
  let s = '<w:rPr>';
  if (bold) s += '<w:b/>';
  if (italic) s += '<w:i/>';
  if (underline) s += '<w:u w:val="single"/>';
  s += `<w:sz w:val="${sz || 24}"/><w:szCs w:val="${sz || 24}"/>`;
  s += '</w:rPr>';
  return s;
}

function run(text, bold, italic, underline, sz) {
  return `<w:r>${rPr(bold, italic, underline, sz)}<w:t xml:space="preserve">${esc(text)}</w:t></w:r>`;
}

function paragraph(...runs) {
  return `<w:p>${runs.join('')}</w:p>`;
}

function cell(text, bold) {
  return `<w:tc><w:tcPr><w:tcW w:w="3000" w:type="dxa"/></w:tcPr><w:p>${run(text, bold)}</w:p></w:tc>`;
}

function row(...cells) {
  return `<w:tr>${cells.join('')}</w:tr>`;
}

// ── DOCX ──────────────────────────────────────────────

const docxBody = paragraph(
  run('Locversia DOCX Test Document', true, false, false, 32),
  run(' — Formatting & Tables', false, true, false, 32)
) +
paragraph(
  run('This document demonstrates ', false, false, false),
  run('bold', true, false, false),
  run(', ', false, false, false),
  run('italic', false, true, false),
  run(', and ', false, false, false),
  run('underline', false, false, true),
  run(' formatting within a single line.')
) +
paragraph(
  run('Here is a second paragraph with a ', false, false, false),
  run('bold and italic', true, true, false),
  run(' combination, followed by some normal text that continues at length to ensure the parser handles longer content gracefully across multiple runs within the same paragraph.')
) +
paragraph(
  run('Below this text there is a table. The table has two columns and three rows (including a header row). The parser should extract "Column A Header", "Column B Header", "Row 1 Data A", "Row 1 Data B", "Row 2 Data A", and "Row 2 Data B" as six separate entries.', false, false, true)
) +
`<w:tbl>
  <w:tblPr><w:tblW w:w="5000" w:type="dxa"/><w:tblBorders><w:top w:val="single" w:sz="4"/><w:bottom w:val="single" w:sz="4"/><w:left w:val="single" w:sz="4"/><w:right w:val="single" w:sz="4"/><w:insideH w:val="single" w:sz="4"/><w:insideV w:val="single" w:sz="4"/></w:tblBorders></w:tblPr>
  ${row(cell('Column A Header', true), cell('Column B Header', true))}
  ${row(cell('Row 1 Data A', false), cell('Row 1 Data B', false))}
  ${row(cell('Row 2 Data A', false), cell('Row 2 Data B', false))}
</w:tbl>` +
paragraph(
  run('This final paragraph appears after the table. It contains a ', false, false, false),
  run('bold run', true, false, false),
  run(' and a ', false, false, false),
  run('italic run', false, true, false),
  run(' to confirm that text after complex structures is still parsed correctly.', false, false, false)
);

const docxXml = `${DECL}
<w:document xmlns:w="${NS_W}">
  <w:body>${docxBody}</w:body>
</w:document>`;

const docxZip = new JSZip();
docxZip.file('[Content_Types].xml', `${DECL}
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
</Types>`);
docxZip.file('_rels/.rels', `${DECL}
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`);
docxZip.file('word/document.xml', docxXml);

const docxBuf = await docxZip.generateAsync({ type: 'nodebuffer' });
writeFileSync('samples/sample.docx', docxBuf);
console.log('Generated samples/sample.docx —', docxBuf.length, 'bytes');

// ── XLSX ──────────────────────────────────────────────

const ssItems = [
  'Hello from Locversia XLSX! This is a test spreadsheet with multiple strings.',
  'The quick brown fox jumps over the lazy dog.',
  'Bold text cell content',
  'Italic text cell content',
  'Mixed formatting demonstration string',
  'Column A Header',
  'Column B Header',
  'Row 1 Data A',
  'Row 1 Data B',
  'Row 2 Data A',
  'Row 2 Data B',
  'This is a much longer string that contains enough text to verify that the parser correctly handles strings with substantial content spanning multiple lines or exceeding typical short string lengths. It simulates a real-world translation scenario where cells contain full sentences or paragraphs rather than just single words.',
  'Short string'
];

const siEntries = ssItems.map(t =>
  `  <si><t xml:space="preserve">${esc(t)}</t></si>`
).join('\n');

const ssXml = `${DECL}
<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="${ssItems.length}" uniqueCount="${ssItems.length}">
${siEntries}
</sst>`;

const xlsxZip = new JSZip();
xlsxZip.file('[Content_Types].xml', `${DECL}
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
  <Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/>
</Types>`);
xlsxZip.file('_rels/.rels', `${DECL}
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`);
xlsxZip.file('xl/workbook.xml', `${DECL}
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets><sheet name="Sheet1" sheetId="1" r:id="rId1"/></sheets>
</workbook>`);
xlsxZip.file('xl/_rels/workbook.xml.rels', `${DECL}
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings" Target="sharedStrings.xml"/>
</Relationships>`);
xlsxZip.file('xl/worksheets/sheet1.xml', `${DECL}
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <sheetData/>
</worksheet>`);
xlsxZip.file('xl/sharedStrings.xml', ssXml);

const xlsxBuf = await xlsxZip.generateAsync({ type: 'nodebuffer' });
writeFileSync('samples/sample.xlsx', xlsxBuf);
console.log('Generated samples/sample.xlsx —', xlsxBuf.length, 'bytes');

console.log('Done.');
