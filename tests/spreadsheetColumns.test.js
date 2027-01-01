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
    columnChoices,
    countImportableSegments,
    detectCsvDelimiter,
    guessColumnRoles,
    needsColumnSetup,
    parseCsvGrid,
    parseHeaderLanguage,
    previewAllColumnsGrid,
    previewColumnRows,
    summarizeImportableSegments,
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

console.log('\n── v2.9.0 language-pair autodetection, hidden cols, and all-columns grid ──');
{
    assertEqual(parseHeaderLanguage('en_US').full, 'en-us', 'parses underscore locale en_US');
    assertEqual(parseHeaderLanguage('es-419').full, 'es-419', 'parses regional locale es-419');
    assertEqual(parseHeaderLanguage('Español').base, 'es', 'parses Spanish native name');
    assertEqual(parseHeaderLanguage('Français').base, 'fr', 'parses French native name');
    assertEqual(parseHeaderLanguage('EN (source)').base, 'en', 'parses parenthetical qualifier EN (source)');

    const multiRows = [
        ['Key', 'EN', 'FR', 'DE', 'es-419', 'IT'],
        ['btn_save', 'Save', 'Enregistrer', 'Speichern', 'Guardar', 'Salva'],
        ['btn_cancel', 'Cancel', 'Annuler', 'Abbrechen', '', 'Annulla']
    ];
    const matchedPair = guessColumnRoles(multiRows, { sourceLang: 'en-US', targetLang: 'es-419' });
    assertEqual(matchedPair.sourceCol, 1, 'language-pair match picks EN for en-US');
    assertEqual(matchedPair.targetCol, 4, 'language-pair match picks es-419 instead of FR');
    assertEqual(matchedPair.confidence, 'high', 'language-pair match sets high confidence');

    const unmatchedPair = guessColumnRoles(multiRows, { sourceLang: '', targetLang: '' });
    assertEqual(unmatchedPair.confidence, 'low', 'ambiguous 5-lang sheet without lang pair sets low confidence');

    const withHidden = [
        ['Key', 'Source', 'Target', 'OldTarget'],
        ['id1', 'Hello', 'Hola', 'Old']
    ];
    const hiddenGuess = guessColumnRoles(withHidden, { hiddenCols: [2] });
    assert(hiddenGuess.targetCol === 3, 'skips hidden column in auto-pick when another visible column exists');
    const choices = columnChoices(withHidden, { headerRow: true, hiddenCols: [2] });
    assert(choices[2].hidden === true, 'columnChoices marks hidden column');
    assert(columnChoiceLabel(choices[2], { hiddenLabel: 'hidden' }).includes('(hidden)'), 'columnChoiceLabel appends (hidden)');

    const noHeaderChoices = columnChoices(withHidden, { headerRow: false });
    assertEqual(noHeaderChoices[0].header, '', 'headerRow: false clears header text');

    const wideRow = Array.from({ length: 34 }, (_, i) => `Col${i + 1}`);
    const wideData = Array.from({ length: 34 }, (_, i) => `Val${i + 1}`);
    const mini = previewAllColumnsGrid([wideRow, wideData], { headerRow: true, maxRows: 4, maxCols: 30 });
    assertEqual(mini.columns.length, 30, 'previewAllColumnsGrid caps visible columns to 30');
    assertEqual(mini.truncatedCols, 4, 'previewAllColumnsGrid reports 4 truncated columns');
    assertEqual(mini.rows.length, 1, 'previewAllColumnsGrid keeps non-empty sample rows');
}

console.log('\n── v2.9.0 non-ISO aliases, multilingual priority & Option B header-driven modal ──');
{
    assertEqual(parseHeaderLanguage('SP').base, 'es', 'maps SP alias to es');
    assertEqual(parseHeaderLanguage('GE').base, 'de', 'maps GE alias to de');
    assertEqual(parseHeaderLanguage('JP').base, 'ja', 'maps JP alias to ja');
    assertEqual(parseHeaderLanguage('KR').base, 'ko', 'maps KR alias to ko');
    assertEqual(parseHeaderLanguage('CN').base, 'zh', 'maps CN alias to zh');
    assertEqual(parseHeaderLanguage('BR').full, 'pt-br', 'maps BR alias to pt-br');

    // Multilingual sheet with a generic "Translation" header alongside explicit "Spanish" column
    const multilingualGeneric = [
        ['ID', 'Max chars', 'Translation', 'English', 'French', 'German', 'Spanish'],
        ['k1', '20', '', 'Play', 'Jouer', 'Spielen', '']
    ];
    const mgGuess = guessColumnRoles(multilingualGeneric, { sourceLang: 'en-US', targetLang: 'es-ES' });
    assertEqual(mgGuess.sourceCol, 3, 'multilingual sheet picks English over generic');
    assertEqual(mgGuess.targetCol, 6, 'multilingual sheet picks Spanish over generic Translation column');
    assertEqual(mgGuess.maxCharsCol, 1, 'multilingual sheet still picks Max chars');

    // Non-ISO SP/GE/FR sheet with en-US -> es-ES
    const nonIsoRows = [
        ['EN', 'FR', 'GE', 'SP'],
        ['Save', 'Enregistrer', 'Speichern', '']
    ];
    const niGuess = guessColumnRoles(nonIsoRows, { sourceLang: 'en-US', targetLang: 'es-ES' });
    assertEqual(niGuess.sourceCol, 0, 'non-ISO sheet picks EN');
    assertEqual(niGuess.targetCol, 3, 'non-ISO sheet picks SP for es-ES');
    assertEqual(niGuess.confidence, 'high', 'non-ISO sheet sets high confidence');

    const sheetsCount = countImportableSegments([
        { hidden: false, rows: [['EN', 'ES'], ['Hello', ''], ['World', '']] },
        { hidden: true, rows: [['EN', 'ES'], ['Hidden', '']] }
    ], { sourceCol: 0, headerRow: true, includeHiddenSheets: false });
    assertEqual(sheetsCount, 2, 'countImportableSegments skips hidden sheets by default');
    const sheetsCountIncl = countImportableSegments([
        { hidden: false, rows: [['EN', 'ES'], ['Hello', ''], ['World', '']] },
        { hidden: true, rows: [['EN', 'ES'], ['Hidden', '']] }
    ], { sourceCol: 0, headerRow: true, includeHiddenSheets: true });
    assertEqual(sheetsCountIncl, 3, 'countImportableSegments counts hidden sheets when opted in');

    // Option B header-driven modal DOM tests
    const modalDom = new JSDOM(`<!doctype html><html><body>
      <div id="sheetColumnModal" class="modal hidden">
        <div class="modal-content sheet-column-modal">
          <button id="sheetColumnCloseBtn"></button>
          <p id="sheetColumnSheets" class="is-hidden"></p>
          <div id="sheetColumnBar" class="sheet-column-bar is-hidden">
            <div id="sheetColumnSheetSwitchWrap" class="sheet-column-sheet-switch is-hidden"><select id="sheetColumnPreviewSheet"></select></div>
            <label id="sheetColumnIncludeHiddenWrap" class="sheet-column-check is-hidden"><input type="checkbox" id="sheetColumnIncludeHidden"><span id="sheetColumnIncludeHiddenLabel"></span></label>
          </div>
          <div id="sheetColumnAllWrap"><table id="sheetColumnAllTable"><thead id="sheetColumnAllHead"></thead><tbody id="sheetColumnAllBody"></tbody></table></div>
          <p id="sheetColumnAllTruncNote" class="is-hidden"></p>
          <span id="sheetColumnFooterSummary"></span>
          <button id="sheetColumnCancel"></button>
          <button id="sheetColumnOpen"></button>
        </div>
      </div>
    </body></html>`, { url: 'http://localhost/' });

    const prevWin = global.window;
    const prevDoc = global.document;
    const prevNode = global.Node;
    const prevEl = global.Element;
    const prevHtml = global.HTMLElement;
    const prevInput = global.HTMLInputElement;
    const prevDetails = global.HTMLDetailsElement;
    const prevEv = global.Event;
    global.window = modalDom.window;
    global.document = modalDom.window.document;
    global.Node = modalDom.window.Node;
    global.Element = modalDom.window.Element;
    global.HTMLElement = modalDom.window.HTMLElement;
    global.HTMLInputElement = modalDom.window.HTMLInputElement;
    global.HTMLDetailsElement = modalDom.window.HTMLDetailsElement;
    global.Event = modalDom.window.Event;

    try {
        const { askSpreadsheetColumns, formatColumnChipValue } = await import('../src/ui/spreadsheetColumnDialog.js');

        // formatColumnChipValue deduplicates redundant headers and keeps distinct ones
        assertEqual(formatColumnChipValue(2, 'Source', 'source', 'Source', 'Choose a column'), 'C', 'deduplicates exact English Source header');
        assertEqual(formatColumnChipValue(3, 'Target', 'target', 'Target', 'Choose a column'), 'D', 'deduplicates exact English Target header');
        assertEqual(formatColumnChipValue(1, 'Contexto', 'context', 'Contexto', 'Choose a column'), 'B', 'deduplicates exact Spanish Context header');
        assertEqual(formatColumnChipValue(4, 'Max chars', 'maxChars', 'Max chars', 'Choose a column'), 'E', 'deduplicates Max chars header');
        assertEqual(formatColumnChipValue(5, 'Máx. líneas', 'maxLines', 'Max lines', 'Choose a column'), 'F', 'deduplicates accented Spanish Max lines alias');
        assertEqual(formatColumnChipValue(2, 'EN', 'source', 'Source', 'Choose a column'), 'C · EN', 'keeps distinct EN header');
        assertEqual(formatColumnChipValue(6, 'Dev Note', 'context', 'Context', 'Choose a column'), 'G · Dev Note', 'keeps distinct Dev Note header');
        assertEqual(formatColumnChipValue(2, '', 'source', 'Source', 'Choose a column'), 'C', 'falls back to column letter when header empty');
        assertEqual(formatColumnChipValue(-1, 'Source', 'source', 'Source', 'Choose a column'), 'Choose a column', 'returns missing label for unassigned role');
        const pickRole = (colIdx, roleValue) => {
            const picker = document.querySelector(`.list-picker--col-role[data-col-index="${colIdx}"]`);
            const trigger = picker.querySelector('.list-picker-trigger');
            trigger.click();
            const openList = document.querySelector('.list-picker-list.is-portaled') || picker.querySelector('.list-picker-list');
            const opt = openList.querySelector(`.list-picker-option[data-value="${roleValue}"]`);
            opt.click();
        };
        const currentRole = (colIdx) => document.querySelector(`.list-picker--col-role[data-col-index="${colIdx}"]`)?.value;

        const sheets = [
            {
                name: 'Main',
                hidden: false,
                rows: [
                    ['Key', 'Context', 'Source', 'Target', 'Max chars', 'Max lines'],
                    ['btn_start', 'Title button', 'Start', '', '16', '2']
                ]
            },
            {
                name: 'Archive',
                hidden: true,
                rows: [
                    ['Key', 'Context', 'Source', 'Target', 'Max chars', 'Max lines'],
                    ['old_1', 'Old', 'Old text', '', '', '']
                ]
            }
        ];
        const promise = askSpreadsheetColumns(sheets[0].rows, { sheetCount: 2, sheets });

        // Header pickers exist for every column, Context appears before Max chars / Max lines
        const firstPickerTrigger = document.querySelector('.list-picker--col-role[data-col-index="0"] .list-picker-trigger');
        firstPickerTrigger.click();
        const openRoleList = document.querySelector('.list-picker-list.is-portaled');
        assert(openRoleList?.classList.contains('list-picker-list--col-role'), 'portaled role menu carries list-picker-list--col-role class');
        const optOrder = Array.from(document.querySelectorAll('.list-picker-list.is-portaled .list-picker-option, .list-picker--col-role[data-col-index="0"] .list-picker-option'))
            .map((o) => o.dataset.value);
        assertEqual(optOrder.join(','), 'skip,source,target,key,context,maxChars,maxLines', 'role options ordered Skip, Source, Target, String ID, Context, Max chars, Max lines');
        firstPickerTrigger.click();

        // summarizeImportableSegments computes total, translated, and activeSheets cleanly
        const sumStats = summarizeImportableSegments([
            { hidden: false, rows: [['ID', 'EN', 'ES'], ['k1', 'Hi', 'Hola'], ['k2', 'Bye', ''], ['k3', '', 'Skip']] },
            { hidden: false, rows: [['ID', 'EN', 'ES'], ['k4', 'Save', '']] }
        ], { sourceCol: 1, targetCol: 2, headerRow: true });
        assertEqual(sumStats.total, 3, 'summarizeImportableSegments counts non-empty source rows');
        assertEqual(sumStats.translated, 1, 'summarizeImportableSegments counts pre-translated target rows');
        assertEqual(sumStats.activeSheets, 2, 'summarizeImportableSegments counts contributing sheets');

        // buildColumnEntries maps keyCol into block.msgctxt
        const keyedEntries = buildColumnEntries(
            [['String ID', 'English', 'Spanish'], ['btn_play', 'Play', 'Jugar']],
            { keyCol: 0, sourceCol: 1, targetCol: 2, headerRow: true }
        );
        assertEqual(keyedEntries[0].msgctxt, 'btn_play', 'buildColumnEntries sets msgctxt from keyCol');

        // Plural "IDs (don't translate)" header and machine-key first-column fallback
        const pluralIdRoles = guessColumnRoles([
            ["IDs (don't translate)", 'English', 'Translation', 'Comments'],
            ['STR_START', 'Start', 'Empezar', 'Button'],
            ['STR_QUIT', 'Quit', 'Salir', '']
        ], { sourceLang: 'en-US', targetLang: 'es-ES' });
        assertEqual(pluralIdRoles.keyCol, 0, 'detects plural IDs header as keyCol');
        assertEqual(pluralIdRoles.sourceCol, 1, 'picks English as sourceCol next to IDs');
        assertEqual(pluralIdRoles.targetCol, 2, 'picks Translation as targetCol');
        assertEqual(pluralIdRoles.contextCol, 3, 'picks Comments as contextCol');

        const shapeKeyRoles = guessColumnRoles([
            ['Code', 'English', 'Spanish'],
            ['STR_START', 'Start', ''],
            ['STR_QUIT', 'Quit', ''],
            ['STR_SAVE', 'Save', '']
        ], { sourceLang: 'en-US', targetLang: 'es-ES' });
        assertEqual(shapeKeyRoles.keyCol, 0, 'detects machine-key first column as keyCol');

        const speakerProseRoles = guessColumnRoles([
            ['Speaker', 'English', 'Spanish'],
            ['Hero', 'Hello there', ''],
            ['Knight', 'Follow me', ''],
            ['Wizard', 'Watch out', '']
        ], { sourceLang: 'en-US', targetLang: 'es-ES' });
        assertEqual(speakerProseRoles.keyCol, -1, 'does not misclassify Speaker prose column as keyCol');

        // On a 6-column sheet, footer shows segment count & skipped hidden sheets without a wide-sheet column pair
        const footerText6 = document.getElementById('sheetColumnFooterSummary').textContent;
        assert(footerText6.includes('1 segment to import'), 'footer shows segment to import wording');
        assert(footerText6.includes('1 hidden sheet skipped'), 'footer shows skipped hidden sheet count');
        assertEqual(document.querySelectorAll('#sheetColumnFooterSummary .sheet-footer-col-jump').length, 0, '6-column sheet omits wide-sheet footer jump buttons');

        // Reassign col 4 (Max chars) to Source -> clears Max chars and old Source (col 2)
        pickRole(4, 'source');
        assertEqual(currentRole(4), 'source', 'col 4 becomes Source');
        assertEqual(currentRole(2), 'skip', 'previous Source col 2 becomes Skip');

        // Assign Source onto Target col 3 -> swaps cleanly
        pickRole(3, 'source');
        assertEqual(currentRole(3), 'source', 'swap moves Source to col 3');
        assertEqual(currentRole(4), 'target', 'swap moves Target to col 4');
        assert(!document.getElementById('sheetColumnOpen').disabled, 'Open stays enabled after swap');

        // Setting Source to Skip disables Open and shows quiet missing-role notice in footer
        pickRole(3, 'skip');
        assert(document.getElementById('sheetColumnOpen').disabled, 'Open disables when Source is set to Skip');
        assert(document.getElementById('sheetColumnFooterSummary').classList.contains('is-missing'), 'footer gets is-missing class when Source is unassigned');
        assert(document.getElementById('sheetColumnFooterSummary').textContent.includes('Select both a source and a target column.'), 'footer displays missing-role notice when Source missing');

        // Re-assign Source & check Include hidden sheets updates footer count
        pickRole(2, 'source');
        assert(!document.getElementById('sheetColumnOpen').disabled, 'Open re-enables once Source is picked');
        const hiddenToggle = document.getElementById('sheetColumnIncludeHidden');
        hiddenToggle.checked = true;
        hiddenToggle.dispatchEvent(new Event('change'));
        assert(document.getElementById('sheetColumnFooterSummary').textContent.includes('2 segments across 2 sheets'), 'footer updates to 2 segments across 2 sheets when hidden sheet included');

        // Sheet with long clipped header/cell + pre-translated target shows translated count and hover titles
        document.getElementById('sheetColumnCancel').click();
        await promise;

        const longHeader = 'Very_Long_Spreadsheet_Header_Name_For_Testing';
        const longCell = 'This is a deliberately very long localization string meant to exceed sixty-four characters so clipping adds a hover tooltip.';
        const pretranslatedPromise = askSpreadsheetColumns([
            [longHeader, 'English', 'Spanish'],
            ['id_1', longCell, 'Cadena ya traducida'],
            ['id_2', 'Second', '']
        ], { sourceLang: 'en-US', targetLang: 'es-ES' });
        assert(document.getElementById('sheetColumnFooterSummary').textContent.includes('2 segments to import'), 'footer shows 2 segments to import');
        assert(document.getElementById('sheetColumnFooterSummary').textContent.includes('1 translated'), 'footer shows 1 translated for pre-translated target column');
        const firstHeadLabel = document.querySelector('#sheetColumnAllHead .sheet-all-col-label');
        assertEqual(firstHeadLabel?.title, longHeader, 'clipped column header gets full text title tooltip');
        const clippedCell = document.querySelector('#sheetColumnAllBody tr td:nth-child(2)');
        assertEqual(clippedCell?.title, longCell, 'clipped preview cell gets full text title tooltip');
        document.getElementById('sheetColumnCancel').click();
        await pretranslatedPromise;

        // Leading-prefix multilingual headers, parenthesized locale codes, and CJK char-limit headers
        const prefixHeaders = ['ID', 'source', 'Text(ja)', '文字数制限', 'target  en', 'target  fr', 'target  es', 'target  zh-Hans'];
        const prefixRolesEnEs = guessColumnRoles([
            prefixHeaders,
            ['k1', 'raw', 'こんにちは', '40', 'Hello', 'Bonjour', 'Hola', '你好']
        ], { sourceLang: 'en-US', targetLang: 'es-ES' });
        assertEqual(prefixRolesEnEs.keyCol, 0, 'leading-prefix sheet detects ID as keyCol');
        assertEqual(prefixRolesEnEs.maxCharsCol, 3, 'detects CJK char limit header 文字数制限');
        assertEqual(prefixRolesEnEs.sourceCol, 4, 'picks target  en as sourceCol for en-US');
        assertEqual(prefixRolesEnEs.targetCol, 6, 'picks target  es as targetCol for es-ES');

        const prefixRolesJaEs = guessColumnRoles([
            prefixHeaders,
            ['k1', 'raw', 'こんにちは', '40', 'Hello', 'Bonjour', 'Hola', '你好']
        ], { sourceLang: 'ja-JP', targetLang: 'es-ES' });
        assertEqual(prefixRolesJaEs.sourceCol, 2, 'picks Text(ja) as sourceCol for ja-JP');
        assertEqual(prefixRolesJaEs.targetCol, 6, 'picks target  es as targetCol for ja-JP -> es-ES');

        // buildColumnEntries stamps mappedCols only on the first entry
        const multiMappedEntries = buildColumnEntries(
            [['ID', 'EN', 'ES'], ['k1', 'One', ''], ['k2', 'Two', '']],
            { keyCol: 0, sourceCol: 1, targetCol: 2, headerRow: true }
        );
        assertEqual(multiMappedEntries[0].mappedCols.join(','), '1,2,0', 'first entry carries mappedCols');
        assertEqual(multiMappedEntries[1].mappedCols, undefined, 'subsequent entries omit mappedCols to keep memory lean');

        // Multi-sheet workbook with cover tab defaults to first high-confidence translation sheet & renders up to 8 rows
        const coverSheets = [
            {
                name: 'Cover',
                hidden: false,
                rows: [['Doc Title', 'Updated', 'Owner'], ['Spec', '2026-01-01', 'Team']]
            },
            {
                name: 'Strings',
                hidden: false,
                rows: [
                    ['String ID', 'English', 'Spanish'],
                    ...Array.from({ length: 10 }, (_, idx) => [`id_${idx + 1}`, `Line ${idx + 1}`, ''])
                ]
            }
        ];
        const coverPromise = askSpreadsheetColumns(coverSheets[0].rows, {
            sheetCount: 2,
            sheets: coverSheets,
            sourceLang: 'en-US',
            targetLang: 'es-ES'
        });
        assertEqual(document.querySelectorAll('#sheetColumnAllBody tr').length, 8, 'modal preview shows up to 8 data rows');
        assert(document.getElementById('sheetColumnAllBody').textContent.includes('Line 8'), 'modal defaults to Strings sheet past cover tab');
        document.getElementById('sheetColumnCancel').click();
        await coverPromise;

        const figsPromise = askSpreadsheetColumns([
            ['String ID', 'Developer notes', 'English', 'French', 'Italian', 'German', 'Spanish', 'Char limit', 'Line limit'],
            ['btn_start', 'Title button', 'Start', '', '', '', '', '16', '']
        ], { sourceLang: 'en-US', targetLang: 'es-ES' });
        assert(document.getElementById('sheetColumnBar').classList.contains('is-hidden'), 'hides bar on single visible sheet without hidden sheets');
        assertEqual(document.querySelectorAll('#sheetColumnFooterSummary .sheet-footer-col-jump').length, 0, 'omits C -> G jump prefix from clean footer');
        assertEqual(document.getElementById('sheetColumnFooterSummary').textContent, '1 segment to import', '9-column FIGS sheet displays clean segment count footer');
        document.getElementById('sheetColumnCancel').click();
        await figsPromise;
    } finally {
        global.window = prevWin;
        global.document = prevDoc;
        global.Node = prevNode;
        global.Element = prevEl;
        global.HTMLElement = prevHtml;
        global.HTMLInputElement = prevInput;
        global.HTMLDetailsElement = prevDetails;
        global.Event = prevEv;
    }
}

console.log(`\nResults: ${passed}/${total} passed`);
if (failed > 0) {
    console.log(`FAILED: ${failed} tests`);
    process.exit(1);
}
console.log('All tests passed! ✓');
