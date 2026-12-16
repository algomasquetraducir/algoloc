// Column mapping for CSV, XLSX, and ODS. Source and translation are two columns.
// Other cells stay put. Text already in the translation column loads as the target.

import { JSDOM } from 'jsdom';
import JSZip from 'jszip';

const dom = new JSDOM();
global.DOMParser = dom.window.DOMParser;
global.XMLSerializer = dom.window.XMLSerializer;
import { parseCsvContent, reconstructCsv } from '../src/core/parsers/csv.js';
import { readXlsxColumnGrid, entriesFromXlsxColumns, reconstructXlsx } from '../src/core/parsers/xlsx.js';
import { readOdsColumnGrid, entriesFromOdsColumns, reconstructOds } from '../src/core/parsers/ods.js';
import { flattenBlocksToSegments } from '../src/core/projectStore.js';
import { applySentenceSegmentation } from '../src/core/segmentation.js';
import {
    buildColumnEntries,
    columnChoiceLabel,
    detectCsvDelimiter,
    guessColumnRoles,
    needsColumnSetup,
    parseCsvGrid,
    previewColumnRows,
    usedColumnIndexes
} from '../src/core/spreadsheetColumns.js';

let passed = 0;
let failed = 0;
let total = 0;

function assert(condition, name) {
    total += 1;
    if (condition) passed += 1;
    else failed += 1;
    console.log(`  ${condition ? '✓' : '✗'} ${name}`);
}

function assertEqual(actual, expected, name) {
    total += 1;
    const ok = actual === expected;
    if (ok) passed += 1;
    else failed += 1;
    console.log(`  ${ok ? '✓' : '✗'} ${name}${ok ? '' : ` — expected "${expected}", got "${actual}"`}`);
}

const WIDE = `id,notes,source,max,target
hero,keep,Hello,40,Hola
item,also,Goodbye,12,
`;

console.log('\n═══ Spreadsheet columns ═══\n');

{
    const one = parseCsvGrid('Hello\nWorld\n');
    assert(!needsColumnSetup(one.rows), 'One column does not ask for setup');
    assertEqual(detectCsvDelimiter('a;b;c\n1;2;3'), ';', 'Semicolon delimiter when it wins');
}

{
    const grid = parseCsvGrid(WIDE);
    assert(needsColumnSetup(grid.rows), 'Several columns ask for setup');
    const roles = guessColumnRoles(grid.rows);
    assertEqual(roles.sourceCol, 2, 'Guess source from the header');
    assertEqual(roles.targetCol, 4, 'Guess target from the header');
    assert(roles.headerRow, 'Header row is not a segment');
    const entries = buildColumnEntries(grid.rows, roles);
    assertEqual(entries.length, 2, 'Two data rows');
    assertEqual(entries[0].msgid, 'Hello', 'Source is the source column');
    assertEqual(entries[0].sentenceSegments[0].translation, 'Hola', 'Existing target text loads');
    assert(entries[0].sentenceSegments[0].isTranslated, 'Existing target text comes in validated');
    assertEqual(entries[1].sentenceSegments[0].translation, '', 'Empty target stays empty');
    assert(!entries[1].sentenceSegments[0].isTranslated, 'Empty target stays unvalidated');
    assertEqual(entries[0].sourceRef, 'C2', 'Context is the source cell');
    entries[0].sentenceSegments[0].translation = 'Hola!';
    entries[1].sentenceSegments[0].translation = 'Adiós';
    const out = reconstructCsv(entries, { rows: grid.rows, delimiter: grid.delimiter, ...roles });
    assert(out.includes('hero,keep,Hello,40,Hola!'), 'Translation column updates');
    assert(out.includes('item,also,Goodbye,12,Adiós'), 'Empty target receives the new translation');
    assert(out.startsWith('id,notes,source,max,target'), 'Header and other columns stay');
    assert(!out.includes('key,source,target'), 'Export is not rewritten as key,source,target');
}

{
    const legacy = parseCsvContent('key,source,target\ngreeting,Hello,Hola\n');
    const out = reconstructCsv(legacy);
    assert(out.includes('key,source,target'), 'Legacy CSV export stays key,source,target');
    assert(out.includes('greeting,Hello,Hola'), 'Legacy CSV row round-trips');
}

{
    const grid = parseCsvGrid('en-US;notes;es-ES\nHello;keep;Hola\n');
    assertEqual(grid.delimiter, ';', 'Spanish Excel semicolon grid');
    const roles = guessColumnRoles(grid.rows);
    assertEqual(roles.sourceCol, 0, 'First language header is the source');
    assertEqual(roles.targetCol, 2, 'Second language header is the translation');
    const entries = buildColumnEntries(grid.rows, roles);
    entries[0].sentenceSegments[0].translation = 'Hola!';
    const out = reconstructCsv(entries, { rows: grid.rows, delimiter: grid.delimiter, ...roles });
    assert(out.includes('Hello;keep;Hola!'), 'Semicolon file keeps the notes column');
}

{
    const grid = parseCsvGrid('Hello,Hola\nGoodbye,\n');
    assert(!guessColumnRoles(grid.rows).headerRow, 'Plain data is not treated as a header');
    const entries = buildColumnEntries(grid.rows, { sourceCol: 0, targetCol: 1, headerRow: false });
    assertEqual(entries.length, 2, 'First row is a segment when there is no header');
    assertEqual(entries[0].msgid, 'Hello', 'First cell is source');
}

{
    const quoted = parseCsvGrid('source,notes,target\n"Hello, world","keep ""this""","¡Hola, mundo!"\n');
    const roles = guessColumnRoles(quoted.rows);
    const entries = buildColumnEntries(quoted.rows, roles);
    assertEqual(entries[0].msgid, 'Hello, world', 'Quoted comma stays in the source');
    assertEqual(entries[0].sentenceSegments[0].translation, '¡Hola, mundo!', 'Quoted target loads');
    entries[0].sentenceSegments[0].translation = 'Hola, ya';
    const out = reconstructCsv(entries, { rows: quoted.rows, delimiter: ',', ...roles });
    assert(out.includes('"keep ""this"""'), 'Notes quotes survive export');
    assert(out.includes('"Hola, ya"'), 'New translation is quoted');
}

{
    const cols = usedColumnIndexes([
        ['key', 'source', 'target'],
        ['a', 'Hello', '']
    ]);
    assertEqual(cols.join(','), '0,1,2', 'An empty translation column still counts via its header');
    const label = columnChoiceLabel({ letter: 'J', header: 'target', sample: 'Hola' });
    assertEqual(label, 'J · target', 'Choice label shows the letter and the header');
    const bare = columnChoiceLabel({ letter: 'C', header: '', sample: 'Hello' });
    assertEqual(bare, 'C · Hello', 'A column without a header shows a sample');
    const preview = previewColumnRows(
        [['source', 'target'], ['Hello', 'Hola'], ['', 'skip'], ['Goodbye', '']],
        { sourceCol: 0, targetCol: 1, headerRow: true }
    );
    assertEqual(preview.length, 2, 'Preview skips rows with no source');
    assertEqual(preview[1].target, '', 'Preview shows an empty translation');
}

{
    const grid = parseCsvGrid(WIDE);
    const entries = buildColumnEntries(grid.rows, guessColumnRoles(grid.rows));
    applySentenceSegmentation(entries, { sourceLang: 'en', targetLang: 'es' });
    assertEqual(entries[0].sentenceSegments[0].translation, 'Hola', 'Segmentation keeps the text that was in the file');
    assert(entries[0].sentenceSegments[0].isTranslated, 'Segmentation keeps a filled cell validated');
    assert(!entries[1].sentenceSegments[0].isTranslated, 'Segmentation leaves an empty cell unvalidated');
    const segments = flattenBlocksToSegments(entries, (key) => key);
    assertEqual(segments[0].validated, true, 'A filled cell is validated in the editor');
    assertEqual(segments[1].validated, false, 'An empty cell is not validated');
}

async function columnWorkbook() {
    const zip = new JSZip();
    const ss = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="8" uniqueCount="8">
  <si><t>key</t></si><si><t>source</t></si><si><t>notes</t></si><si><t>target</t></si>
  <si><t>id1</t></si><si><t>Hello</t></si><si><t>keep me</t></si><si><t>Hola</t></si>
  <si><t>id2</t></si><si><t>Goodbye</t></si><si><t>also keep</t></si>
</sst>`;
    zip.file('[Content_Types].xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
  <Override PartName="/xl/worksheets/sheet2.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
  <Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/>
</Types>`);
    zip.file('xl/_rels/workbook.xml.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
  <Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet2.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings" Target="sharedStrings.xml"/>
</Relationships>`);
    zip.file('xl/workbook.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets>
    <sheet name="Dialogue" sheetId="1" r:id="rId1"/>
    <sheet name="UI" sheetId="2" r:id="rId3"/>
  </sheets>
</workbook>`);
    zip.file('xl/worksheets/sheet1.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>
  <row r="1">
    <c r="A1" t="s"><v>0</v></c>
    <c r="C1" t="s"><v>1</v></c>
    <c r="D1" t="s"><v>2</v></c>
    <c r="J1" t="s"><v>3</v></c>
  </row>
  <row r="2">
    <c r="A2" t="s"><v>4</v></c>
    <c r="C2" t="s"><v>5</v></c>
    <c r="D2" t="s"><v>6</v></c>
    <c r="J2" t="s"><v>7</v></c>
  </row>
  <row r="3">
    <c r="A3" t="s"><v>8</v></c>
    <c r="C3" t="s"><v>9</v></c>
    <c r="D3" t="s"><v>10</v></c>
  </row>
</sheetData></worksheet>`);
    zip.file('xl/worksheets/sheet2.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>
  <row r="1">
    <c r="A1" t="s"><v>0</v></c>
    <c r="C1" t="s"><v>1</v></c>
    <c r="J1" t="s"><v>3</v></c>
  </row>
  <row r="2">
    <c r="C2" t="s"><v>5</v></c>
    <c r="J2" t="inlineStr"><is><t>Ya</t></is></c>
  </row>
</sheetData></worksheet>`);
    zip.file('xl/sharedStrings.xml', ss);
    return zip.generateAsync({ type: 'arraybuffer' });
}

{
    const grid = await readXlsxColumnGrid(await columnWorkbook());
    assert(grid.needsSetup, 'XLSX with several columns needs setup');
    assertEqual(grid.sheets[0].name, 'Dialogue', 'Sheet name comes from the workbook');
    const roles = guessColumnRoles(grid.previewRows);
    assertEqual(roles.sourceCol, 2, 'XLSX source is column C');
    assertEqual(roles.targetCol, 9, 'XLSX translation is column J');
    const entries = entriesFromXlsxColumns(grid.sheets, roles);
    assertEqual(entries.length, 3, 'Both sheets contribute rows');
    assertEqual(entries[0].msgid, 'Hello', 'XLSX source cell');
    assertEqual(entries[0].sentenceSegments[0].translation, 'Hola', 'XLSX existing translation');
    assert(entries[0].sentenceSegments[0].isTranslated, 'XLSX existing translation comes in validated');
    assertEqual(entries[1].sentenceSegments[0].translation, '', 'Missing J cell is an empty target');
    assertEqual(entries[2].sourceRef, 'UI!C2', 'Second sheet keeps its own cell');
    assertEqual(entries[2].sentenceSegments[0].translation, 'Ya', 'Inline translation loads');
    entries[0].sentenceSegments[0].translation = 'Hola!';
    entries[1].sentenceSegments[0].translation = 'Adiós';
    entries[2].sentenceSegments[0].translation = 'Hola UI';
    const blob = await reconstructXlsx(entries, grid.originalXml, grid.zip, {});
    const out = await JSZip.loadAsync(await blob.arrayBuffer());
    const shared = await out.file('xl/sharedStrings.xml').async('string');
    const sheet1 = await out.file('xl/worksheets/sheet1.xml').async('string');
    const sheet2 = await out.file('xl/worksheets/sheet2.xml').async('string');
    assert(shared.includes('>Hello<'), 'Source shared string is not replaced');
    assert(shared.includes('>keep me<'), 'Notes shared string stays');
    assert(sheet1.includes('r="C2"') && sheet1.includes('<v>5</v>'), 'Source cell still points at Hello');
    assert(sheet1.includes('r="D2"') && sheet1.includes('<v>6</v>'), 'Notes cell is untouched');
    assert(sheet1.includes('r="J2"') && sheet1.includes('Hola!'), 'Translation column is updated');
    assert(sheet1.includes('r="J3"') && sheet1.includes('Adiós'), 'A missing target cell is created');
    assert(sheet2.includes('Hola UI'), 'The same columns apply on the second sheet');
    assert(sheet2.includes('<v>5</v>'), 'Second sheet source cell stays a shared string');
    assert(!sheet1.includes('>Hello<'), 'The source text is not written into the sheet as a replacement');
}

{
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<office:document-content xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0">
  <office:body><office:spreadsheet>
    <table:table table:name="Sheet1">
      <table:table-row>
        <table:table-cell office:value-type="string"><text:p>source</text:p></table:table-cell>
        <table:table-cell office:value-type="string"><text:p>notes</text:p></table:table-cell>
        <table:table-cell office:value-type="string"><text:p>target</text:p></table:table-cell>
      </table:table-row>
      <table:table-row>
        <table:table-cell office:value-type="string"><text:p>Hello</text:p></table:table-cell>
        <table:table-cell office:value-type="string"><text:p>keep me</text:p></table:table-cell>
        <table:table-cell office:value-type="string"><text:p>Hola</text:p></table:table-cell>
      </table:table-row>
      <table:table-row>
        <table:table-cell office:value-type="string"><text:p>Goodbye</text:p></table:table-cell>
        <table:table-cell office:value-type="string"><text:p>also</text:p></table:table-cell>
        <table:table-cell table:number-columns-repeated="1"/>
      </table:table-row>
    </table:table>
  </office:spreadsheet></office:body>
</office:document-content>`;
    const zip = new JSZip();
    zip.file('content.xml', xml);
    const grid = await readOdsColumnGrid(await zip.generateAsync({ type: 'arraybuffer' }));
    assert(grid.needsSetup, 'ODS with several columns needs setup');
    const roles = guessColumnRoles(grid.previewRows);
    assertEqual(roles.sourceCol, 0, 'ODS source column');
    assertEqual(roles.targetCol, 2, 'ODS translation column');
    const entries = entriesFromOdsColumns(grid.sheets, roles);
    assertEqual(entries[0].sentenceSegments[0].translation, 'Hola', 'ODS existing translation loads');
    assert(entries[0].sentenceSegments[0].isTranslated, 'ODS existing translation comes in validated');
    assertEqual(entries[1].sentenceSegments[0].translation, '', 'ODS empty target');
    entries[0].sentenceSegments[0].translation = 'Hola!';
    entries[1].sentenceSegments[0].translation = 'Adiós';
    const blob = await reconstructOds(entries, grid.originalXml, grid.zip);
    const out = await JSZip.loadAsync(await blob.arrayBuffer());
    const content = await out.file('content.xml').async('string');
    assert(content.includes('>Hello<'), 'ODS source cell stays');
    assert(content.includes('>keep me<'), 'ODS notes cell stays');
    assert(content.includes('>Hola!<'), 'ODS translation updates');
    assert(content.includes('>Adiós<'), 'ODS empty target is filled');
}

console.log(`\nResults: ${passed}/${total} passed`);
if (failed > 0) {
    console.log(`FAILED: ${failed} tests`);
    process.exit(1);
}
console.log('All tests passed! ✓');
