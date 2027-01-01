// Synthetic tests for v2.9.0 large-file guardrails:
// - sparse XLSX empty-cell skip + hidden sheets/columns
// - chunked async XLIFF 1.2 / 2.0 parsing with cancellation
// - chunked async segmentation with cancellation
// - legacy unsupported format notices (.xls, .doc, .sdltm, .ttx, .ppt, .rtf)

import JSZip from 'jszip';
import { JSDOM } from 'jsdom';

const dom = new JSDOM(`<!doctype html><html><body>
  <div id="drop-zone-container">
    <div id="main-drop-zone"><div class="drop-title"></div><div class="drop-desc"></div></div>
    <p id="drop-pablo-bubble-body"></p>
    <p id="drop-rafa-bubble-body"></p>
    <div id="drop-zone-live"></div>
  </div>
  <div id="panel-tm"><div class="resource-empty-drop"></div><div class="resource-empty"><p class="brand-tip-bubble-body" data-i18n="tm_empty"></p></div></div>
  <div id="loadingOverlay" class="loading-overlay hidden"><p id="loadingMessage"></p><p id="loadingDetail"></p><button id="loadingCancelBtn" class="is-hidden"></button></div>
</body></html>`, { url: 'http://localhost/' });

global.window = dom.window;
global.document = dom.window.document;
global.DOMParser = dom.window.DOMParser;
global.XMLSerializer = dom.window.XMLSerializer;
global.HTMLElement = dom.window.HTMLElement;
global.Element = dom.window.Element;
global.Node = dom.window.Node;

await import('../src/core/i18n.js');

const { readXlsxColumnGrid, entriesFromXlsxColumns, parseXlsxHiddenCols } = await import('../src/core/parsers/xlsx.js');
const { parseXliffBaseAsync } = await import('../src/core/parsers/_xliffBase.js');
const { parseXliff2ContentAsync } = await import('../src/core/parsers/xliff2.js');
const { applySentenceSegmentationAsync } = await import('../src/core/segmentation.js');
const { notifyUnsupportedSourceFile } = await import('../src/ui/editorView.js');
const { resourceUnsupportedMessage } = await import('../src/ui/resourceDropReject.js');

let passed = 0;
let failed = 0;
function assert(cond, label) {
    if (cond) {
        passed++;
        console.log(`  ✓ ${label}`);
    } else {
        failed++;
        console.error(`  ✗ ${label}`);
    }
}

console.log('\n═══ XLSX Sparse Empty Cells, Hidden Sheets & Hidden Columns ═══\n');

async function buildSyntheticXlsx() {
    const zip = new JSZip();
    zip.file('xl/workbook.xml', `<?xml version="1.0" encoding="UTF-8"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets>
    <sheet name="Main" sheetId="1" r:id="rId1"/>
    <sheet name="Archive" sheetId="2" state="hidden" r:id="rId2"/>
    <sheet name="Internal" sheetId="3" state="veryHidden" r:id="rId3"/>
  </sheets>
</workbook>`);
    zip.file('xl/_rels/workbook.xml.rels', `<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet2.xml"/>
  <Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet3.xml"/>
</Relationships>`);
    zip.file('xl/sharedStrings.xml', `<?xml version="1.0" encoding="UTF-8"?>
<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="4" uniqueCount="4">
  <si><t>en-US</t></si>
  <si><t>es-ES</t></si>
  <si><t>Hello</t></si>
  <si><t>Hidden tab text</t></si>
</sst>`);
    zip.file('xl/worksheets/sheet1.xml', `<?xml version="1.0" encoding="UTF-8"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <cols>
    <col min="3" max="4" hidden="1"/>
  </cols>
  <sheetData>
    <row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="inlineStr"><is><t>Internal note</t></is></c></row>
    <row r="2"><c r="A2" t="s"><v>2</v></c><c r="B2" s="1"/><c r="D2" t="inlineStr"><is><t>Secret col</t></is></c></row>
    <row r="5000"><c r="ZZ5000" s="5"/></row>
  </sheetData>
</worksheet>`);
    zip.file('xl/worksheets/sheet2.xml', `<?xml version="1.0" encoding="UTF-8"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <sheetData>
    <row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c></row>
    <row r="2"><c r="A2" t="s"><v>3</v></c></row>
  </sheetData>
</worksheet>`);
    zip.file('xl/worksheets/sheet3.xml', `<?xml version="1.0" encoding="UTF-8"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <sheetData>
    <row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c></row>
    <row r="2"><c r="A2" t="inlineStr"><is><t>Very hidden text</t></is></c></row>
  </sheetData>
</worksheet>`);
    return zip.generateAsync({ type: 'arraybuffer' });
}

const xlsxBuf = await buildSyntheticXlsx();
const progressEvents = [];
const grid = await readXlsxColumnGrid(xlsxBuf, {
    onProgress: (info) => progressEvents.push(info)
});

assert(grid.sheetCount === 3, 'detects 3 sheets');
assert(grid.visibleSheetCount === 1, 'detects 1 visible sheet');
assert(grid.hiddenSheetCount === 2, 'detects 2 hidden/veryHidden sheets');
assert(grid.hasHiddenSheets === true, 'flags hasHiddenSheets');
assert(grid.sheets[0].hidden === false, 'Main sheet is visible');
assert(grid.sheets[1].hidden === true && grid.sheets[1].state === 'hidden', 'Archive sheet marked hidden');
assert(grid.sheets[2].hidden === true && grid.sheets[2].state === 'veryHidden', 'Internal sheet marked veryHidden');
assert(grid.sheets[0].rows[4999] === undefined, 'sparse skip ignores empty styled cell at ZZ5000');
assert(JSON.stringify(grid.sheets[0].hiddenCols) === '[2,3]', `parses hidden columns (${JSON.stringify(grid.sheets[0].hiddenCols)})`);
assert(progressEvents.length === 3, 'emits per-sheet progress events');

const entriesDefault = entriesFromXlsxColumns(grid.sheets, { sourceCol: 0, targetCol: 1, headerRow: true });
assert(entriesDefault.length === 1 && entriesDefault[0].msgid === 'Hello', 'skips hidden sheets by default');

const entriesIncluded = entriesFromXlsxColumns(grid.sheets, { sourceCol: 0, targetCol: 1, headerRow: true, includeHiddenSheets: true });
assert(entriesIncluded.length === 3, 'includes hidden sheets when opted in');
assert(entriesIncluded[0].sheetHidden !== true, 'visible sheet entry has no sheetHidden flag');
assert(entriesIncluded[1].sheetHidden === true && entriesIncluded[2].sheetHidden === true, 'hidden sheet entries carry sheetHidden: true');

const docCap = new DOMParser().parseFromString(
    '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><cols><col min="10" max="16384" hidden="1"/></cols></worksheet>',
    'application/xml'
);
const cappedHidden = parseXlsxHiddenCols(docCap);
assert(cappedHidden.length <= 247 && cappedHidden[0] === 9, 'caps runaway Excel hidden column ranges safely');

// Cancellation test on readXlsxColumnGrid
const abortCtrl = new AbortController();
abortCtrl.abort();
let abortedXlsx = false;
try {
    await readXlsxColumnGrid(xlsxBuf, { signal: abortCtrl.signal });
} catch (err) {
    abortedXlsx = err?.name === 'AbortError';
}
assert(abortedXlsx, 'readXlsxColumnGrid aborts cleanly with AbortError');

console.log('\n═══ Chunked Async XLIFF & Segmentation ═══\n');

const unitCount = 40;
const unitsXml = Array.from({ length: unitCount }, (_, i) =>
    `<trans-unit id="${i + 1}"><source>Item ${i + 1}</source><target></target></trans-unit>`
).join('');
const xliff12 = `<?xml version="1.0"?><xliff version="1.2" xmlns="urn:oasis:names:tc:xliff:document:1.2"><file source-language="en" target-language="es"><body>${unitsXml}</body></file></xliff>`;

let parseProgressCount = 0;
const parsed12 = await parseXliffBaseAsync(xliff12, {
    chunkSize: 10,
    onProgress: () => { parseProgressCount++; }
});
assert(parsed12.entries.length === unitCount, 'parseXliffBaseAsync parses all synthetic units');
assert(parseProgressCount >= 2, 'parseXliffBaseAsync yields and emits progress');

const xliff2 = `<?xml version="1.0"?><xliff version="2.0" srcLang="en" trgLang="es" xmlns="urn:oasis:names:tc:xliff:document:2.0"><file id="f1">${Array.from({ length: 20 }, (_, i) => `<unit id="${i + 1}"><segment><source>Unit ${i + 1}</source></segment></unit>`).join('')}</file></xliff>`;
const parsed2 = await parseXliff2ContentAsync(xliff2, { chunkSize: 8 });
assert(parsed2.entries.length === 20, 'parseXliff2ContentAsync parses all synthetic units');

const abortSeg = new AbortController();
abortSeg.abort();
let abortedSeg = false;
try {
    await applySentenceSegmentationAsync(parsed12.entries, {}, { signal: abortSeg.signal, chunkSize: 5 });
} catch (err) {
    abortedSeg = err?.name === 'AbortError';
}
assert(abortedSeg, 'applySentenceSegmentationAsync aborts cleanly');

console.log('\n═══ Tailored Legacy Format Notices ═══\n');

for (const [ext, expectedToken] of [
    ['.xls', '.xlsx'],
    ['.doc', '.docx'],
    ['.sdltm', '.tmx'],
    ['.ttx', '.sdlxliff'],
    ['.ppt', '.pptx'],
    ['.rtf', '.docx']
]) {
    notifyUnsupportedSourceFile(`sample${ext}`);
    const rafaText = document.getElementById('drop-rafa-bubble-body')?.textContent || '';
    assert(rafaText.includes(expectedToken), `drop notice for ${ext} suggests ${expectedToken}`);
}

const tmSdltmMsg = resourceUnsupportedMessage('tm', { name: 'archive.sdltm' });
assert(tmSdltmMsg.includes('.tmx'), 'TM panel drop notice for .sdltm suggests .tmx export');

console.log(`\nlargeFileGuardrails: ${passed} passed, ${failed} failed\n`);
if (failed > 0) process.exit(1);
