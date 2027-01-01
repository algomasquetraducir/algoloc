// tests/v280StatsAndLimits.test.js
// Permanent test suite for AlgoLoc v2.8.0:
// - Project Statistics & TM/repetition leverage bands + TSV/CSV export
// - Zero-false-positive character & line limit parsing, stripping, evaluation, formatting
// - Spreadsheet numeric cells (XLSX/ODS), header disambiguation, 40x2 notation
// - QA length_limit warning & Dexie segment flattening

import { JSDOM } from 'jsdom';
import JSZip from 'jszip';

const dom = new JSDOM('<!DOCTYPE html><html><body></body></html>', { url: 'https://algoloc.test/' });
global.DOMParser = dom.window.DOMParser;
global.XMLSerializer = dom.window.XMLSerializer;
global.Node = dom.window.Node;
global.window = dom.window;
global.document = dom.window.document;
global.localStorage = dom.window.localStorage;

const {
    normalizeLengthLimit,
    parseLimitCellValue,
    parseMaxLinesCellValue,
    parseXliffLengthLimit,
    parseXliff2LengthLimit,
    parseCommentLengthLimit,
    resolveBlockLengthLimit,
    stripMarkupForLimitCount,
    countVisibleChars,
    evaluateLengthLimit,
    formatCharCountReadout,
    buildLimitTooltipText
} = await import('../src/core/lengthLimits.js');
const {
    analyzeProjectStats,
    formatStatsSummaryTsv,
    formatStatsCsv
} = await import('../src/core/projectStats.js');
const {
    guessColumnRoles,
    buildColumnEntries,
    previewColumnRows,
    headerKind
} = await import('../src/core/spreadsheetColumns.js');
const { readXlsxColumnGrid, entriesFromXlsxColumns } = await import('../src/core/parsers/xlsx.js');
const { readOdsColumnGrid, entriesFromOdsColumns } = await import('../src/core/parsers/ods.js');
const { parseXliffContent } = await import('../src/core/parsers/xliff.js');
const { parseXliff2Content } = await import('../src/core/parsers/xliff2.js');
const { flattenBlocksToSegments } = await import('../src/core/projectStore.js');
const { resolveContextLabel } = await import('../src/core/contextLabel.js');
const { runQaOnSegment } = await import('../src/core/qaChecks.js');
const { QA_CHECK_IDS } = await import('../src/core/qaPrefs.js');
const { HTML_TAG_PROFILE, PO_TAG_PROFILE, OFFICE_TAG_PROFILE, SPREADSHEET_TAG_PROFILE } = await import('../src/core/tags/tagProfiles.js');

let passed = 0;
let failed = 0;

function assert(condition, message) {
    if (condition) {
        passed += 1;
        console.log(`  ✓ ${message}`);
    } else {
        failed += 1;
        console.error(`  ✗ ${message}`);
    }
}

function assertEqual(actual, expected, message) {
    assert(actual === expected, `${message} (expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)})`);
}

function checksOnly(...ids) {
    const allowed = new Set(ids);
    return Object.fromEntries(QA_CHECK_IDS.map((id) => [id, allowed.has(id)]));
}

console.log('\n═══ v2.8.0: lengthLimits ═══');
{
    assertEqual(normalizeLengthLimit({ maxChars: 0 }), null, '0 is rejected');
    assertEqual(normalizeLengthLimit({ maxChars: -5 }), null, 'negative is rejected');
    assertEqual(normalizeLengthLimit({ maxChars: 20.5 }), null, 'decimal is rejected');
    assertEqual(normalizeLengthLimit({ maxChars: '40', source: 'spreadsheet' })?.maxChars, 40, 'numeric string normalized');

    const p1 = parseLimitCellValue('40');
    assertEqual(p1?.maxChars, 40, 'plain integer -> maxChars');
    const p2 = parseLimitCellValue('40', { perLineMode: true });
    assertEqual(p2?.maxCharsPerLine, 40, 'perLineMode integer -> maxCharsPerLine');
    const p3 = parseLimitCellValue('40x2');
    assert(p3?.maxCharsPerLine === 40 && p3?.maxLines === 2, '40x2 -> chars/line + lines');
    const p4 = parseLimitCellValue('38 × 3');
    assert(p4?.maxCharsPerLine === 38 && p4?.maxLines === 3, '38 × 3 -> chars/line + lines');
    const p5 = parseLimitCellValue('全角20x1行');
    assert(p5?.maxCharsPerLine === 20 && p5?.maxLines === 1, 'CJK fullwidth 20x1 line notation parsed');
    const p6 = parseLimitCellValue('半角40×2行');
    assert(p6?.maxCharsPerLine === 40 && p6?.maxLines === 2, 'CJK halfwidth 40×2 line notation parsed');
    const p7 = parseLimitCellValue('20文字×2行');
    assert(p7?.maxCharsPerLine === 20 && p7?.maxLines === 2, 'CJK chars×lines notation parsed');
    assertEqual(parseLimitCellValue('120px'), null, 'pixel unit rejected');
    assertEqual(parseLimitCellValue('50%'), null, 'percent rejected');
    assertEqual(parseLimitCellValue('max 40'), null, 'prose rejected in cell value');
    assertEqual(parseMaxLinesCellValue('2'), 2, 'max lines integer accepted');
    assertEqual(parseMaxLinesCellValue('2 lines'), null, 'max lines prose rejected');
}

console.log('\n═══ v2.8.0: XLIFF 1.2 & 2.0 limits ═══');
{
    const xliff = `<?xml version="1.0" encoding="UTF-8"?>
<xliff version="1.2" xmlns="urn:oasis:names:tc:xliff:document:1.2">
  <file source-language="en" target-language="es" datatype="plaintext" original="test">
    <body>
      <trans-unit id="u1" maxwidth="30" size-unit="char"><source>Save</source></trans-unit>
      <trans-unit id="u2" maxwidth="120" size-unit="pixel"><source>Skip pixels</source></trans-unit>
      <trans-unit id="u3" maxwidth="100"><source>Skip omitted unit</source></trans-unit>
      <trans-unit id="u4" maxwidth="40" size-unit="byte"><source>Skip bytes</source></trans-unit>
      <trans-unit id="u5" maxwidth="25" size-unit="character"><source>Accept character</source></trans-unit>
    </body>
  </file>
</xliff>`;
    const parsed = parseXliffContent(xliff);
    assertEqual(parsed.entries[0]?.lengthLimit?.maxChars, 30, 'XLIFF size-unit="char" extracted');
    assertEqual(parsed.entries[1]?.lengthLimit, undefined, 'XLIFF size-unit="pixel" skipped');
    assertEqual(parsed.entries[2]?.lengthLimit, undefined, 'XLIFF omitted size-unit skipped');
    assertEqual(parsed.entries[3]?.lengthLimit, undefined, 'XLIFF size-unit="byte" skipped');
    assertEqual(parsed.entries[4]?.lengthLimit?.maxChars, 25, 'XLIFF size-unit="character" extracted');

    const xliff2 = `<?xml version="1.0" encoding="UTF-8"?>
<xliff version="2.0" srcLang="en" trgLang="es" xmlns="urn:oasis:names:tc:xliff:document:2.0" xmlns:slr="urn:oasis:names:tc:xliff:sizerestriction:2.0">
  <file id="f1">
    <unit id="u1" slr:sizeRestriction="0,42">
      <segment><source>Hello</source></segment>
    </unit>
    <unit id="u2" slr:sizeRestriction="200" slr:storageRestriction="bytes">
      <segment><source>Bytes skipped</source></segment>
    </unit>
  </file>
</xliff>`;
    const parsed2 = parseXliff2Content(xliff2);
    assertEqual(parsed2.entries[0]?.lengthLimit?.maxChars, 42, 'XLIFF 2.0 slr:sizeRestriction extracted');
    assertEqual(parsed2.entries[1]?.lengthLimit, undefined, 'XLIFF 2.0 bytes profile skipped');

    // Direct DOM test for parseXliffLengthLimit and parseXliff2LengthLimit
    const doc = new DOMParser().parseFromString('<trans-unit><source maxwidth="18" size-unit="characters">Hi</source></trans-unit>', 'application/xml');
    assertEqual(parseXliffLengthLimit(doc.documentElement)?.maxChars, 18, 'XLIFF source maxwidth fallback works');
    const doc2 = new DOMParser().parseFromString('<unit sizeRestriction="15" size-unit="char"><segment/></unit>', 'application/xml');
    assertEqual(parseXliff2LengthLimit(doc2.documentElement, null)?.maxChars, 15, 'XLIFF2 direct unit sizeRestriction works');
}

console.log('\n═══ v2.8.0: Developer comments (strict) ═══');
{
    assertEqual(parseCommentLengthLimit('#. Button label (max 20 characters)')?.maxChars, 20, 'EN max N characters');
    assertEqual(parseCommentLengthLimit(['maxlength: 35'])?.maxChars, 35, 'maxlength: N');
    assertEqual(parseCommentLengthLimit(['char limit: 40'])?.maxChars, 40, 'char limit: N');
    assertEqual(parseCommentLengthLimit(['límite de caracteres: 28'])?.maxChars, 28, 'ES límite de caracteres');
    const cpl = parseCommentLengthLimit(['Dialog box (max 38 chars/line, 2 lines)']);
    assert(cpl?.maxCharsPerLine === 38 && cpl?.maxLines === 2, 'chars/line + lines parsed');
    const x2 = parseCommentLengthLimit(['limit: 40x2 chars']);
    assert(x2?.maxCharsPerLine === 40 && x2?.maxLines === 2, 'limit: 40x2 chars parsed');
    const esLines = parseCommentLengthLimit(['Máximo 30 caracteres por línea, 2 líneas']);
    assert(esLines?.maxCharsPerLine === 30 && esLines?.maxLines === 2, 'ES caracteres por línea + líneas');

    // Zero false positives
    assertEqual(parseCommentLengthLimit(['Keep width under 240px']), null, 'px ignored');
    assertEqual(parseCommentLengthLimit(['Version 2.0 release notes for 2026']), null, 'versions/years ignored');
    assertEqual(parseCommentLengthLimit(['Must be at least 50% complete']), null, 'percentages ignored');
    assertEqual(parseCommentLengthLimit(['Button 3 in row 12']), null, 'bare numbers ignored');
    assertEqual(parseCommentLengthLimit(['Max width: 180 pixels']), null, 'max width pixels ignored');

    // Explicit beats comment per field
    const merged = resolveBlockLengthLimit({
        lengthLimit: { maxChars: 25, source: 'xliff' },
        comments: ['max 40 characters, max 2 lines']
    });
    assert(merged?.maxChars === 25 && merged?.maxLines === 2 && merged?.source === 'xliff', 'explicit merges over comment');
}

console.log('\n═══ v2.8.0: Markup stripping, evaluation & formatting ═══');
{
    assertEqual(stripMarkupForLimitCount('Hello <b>{name}</b>!', PO_TAG_PROFILE), 'Hello {name}!', 'PO keeps {name}, strips <b>');
    assertEqual(stripMarkupForLimitCount('Hi %s<br/>Bye', PO_TAG_PROFILE), 'Hi %s\nBye', 'PO keeps %s and turns <br/> into newline');
    assertEqual(stripMarkupForLimitCount('Click <b>here</b>', OFFICE_TAG_PROFILE), 'Click here', 'Office strips <b>');
    assertEqual(stripMarkupForLimitCount('Bring me {gold} gold and I will forge your sword, {hero}.', SPREADSHEET_TAG_PROFILE).length, 57, 'Spreadsheet keeps {gold} and {hero} counted (57 chars)');
    assertEqual(stripMarkupForLimitCount('This <b>Sun Sword</b> glows bright in dark caves.', SPREADSHEET_TAG_PROFILE).length, 42, 'Spreadsheet strips <b> and </b> (42 chars)');
    assertEqual(countVisibleChars('Bring me {gold} gold and I will forge your sword, {hero}.', SPREADSHEET_TAG_PROFILE), 57, 'countVisibleChars keeps {gold} and {hero}');
    assertEqual(countVisibleChars('This <b>Sun Sword</b> glows bright in dark caves.', SPREADSHEET_TAG_PROFILE), 42, 'countVisibleChars strips <b> and </b>');
    assertEqual(countVisibleChars('Hello\n', SPREADSHEET_TAG_PROFILE), 5, 'countVisibleChars ignores single trailing newline');
    assertEqual(countVisibleChars('<a href="https://example.com">Go</a>', HTML_TAG_PROFILE), 2, 'countVisibleChars strips HTML link attributes');
    assertEqual(stripMarkupForLimitCount('<a href="https://x.test">Go</a>', HTML_TAG_PROFILE), 'Go', 'HTML strips <a>');

    const ev1 = evaluateLengthLimit('<b>Hello</b> {name}', { maxChars: 15 }, PO_TAG_PROFILE);
    assert(ev1?.totalChars === 12 && !ev1.exceeded, 'totalChars ignores <b> and counts {name}');
    assertEqual(formatCharCountReadout(ev1), '12 / 15', 'spaced slash readout for total chars');

    const ev2 = evaluateLengthLimit('Short\nA much longer second line', { maxCharsPerLine: 20, maxLines: 2 }, PO_TAG_PROFILE);
    assert(ev2?.longestLine === 25 && ev2.lineCount === 2 && ev2.exceedsLineChars && !ev2.exceedsLines && ev2.exceeded, 'multi-line evaluation');
    assertEqual(formatCharCountReadout(ev2), '25 / 20 · 2 / 2', 'spaced slash readout for chars/line · lines');
    assert(buildLimitTooltipText(ev2).includes('25 / 20') && buildLimitTooltipText(ev2).includes('Over limit'), 'tooltip includes breakdown');

    // Trailing contenteditable <br> sentinel newline must not add a phantom extra line
    const evTrail = evaluateLengthLimit('Enciende\n', { maxCharsPerLine: 40, maxLines: 2 }, PO_TAG_PROFILE);
    assert(evTrail?.totalChars === 8 && evTrail.lineCount === 1 && !evTrail.exceeded, 'trailing sentinel newline ignored');
    assertEqual(formatCharCountReadout(evTrail), '8 / 40 · 1 / 2', 'trailing newline reads 8 / 40 · 1 / 2');
    const evEmptyTrail = evaluateLengthLimit('\n', { maxCharsPerLine: 40, maxLines: 2 }, PO_TAG_PROFILE);
    assert(evEmptyTrail?.totalChars === 0 && evEmptyTrail.lineCount === 0, 'bare sentinel newline reads 0 lines');
    const evStartLine2 = evaluateLengthLimit('Line 1\n\n', { maxCharsPerLine: 40, maxLines: 2 }, PO_TAG_PROFILE);
    assertEqual(evStartLine2?.lineCount, 2, 'Shift+Enter starting line 2 reads 2 lines');
    const evThreeLines = evaluateLengthLimit('One\nTwo\nThree', { maxCharsPerLine: 40, maxLines: 2 }, PO_TAG_PROFILE);
    assert(evThreeLines?.lineCount === 3 && evThreeLines.exceedsLines && evThreeLines.exceeded, '3 real lines exceed maxLines 2');
}

console.log('\n═══ v2.8.0: Spreadsheet numeric cells & header disambiguation ═══');
{
    assertEqual(headerKind('max'), '', 'bare "max" stays ambiguous');
    assertEqual(headerKind('Max chars'), 'max_chars', '"Max chars" recognized');
    assertEqual(headerKind('max_length'), 'max_chars', '"max_length" recognized');
    assertEqual(headerKind('chars/line'), 'max_chars', '"chars/line" recognized');
    assertEqual(headerKind('Max lines'), 'max_lines', '"Max lines" recognized');

    const rows = [
        ['key', 'source', 'target', 'chars/line', 'max_lines'],
        ['k1', 'Hi', '', '40', '2'],
        ['k2', 'Bye', '', '30x3', '']
    ];
    const roles = guessColumnRoles(rows);
    assert(roles.maxCharsCol === 3 && roles.maxLinesCol === 4, 'unambiguous headers auto-selected');
    const entries = buildColumnEntries(rows, roles);
    assert(entries[0]?.lengthLimit?.maxCharsPerLine === 40 && entries[0]?.lengthLimit?.maxLines === 2, 'per-line header + max_lines combined');
    assert(entries[1]?.lengthLimit?.maxCharsPerLine === 30 && entries[1]?.lengthLimit?.maxLines === 3, '40x2 style overrides cleanly');
    const preview = previewColumnRows(rows, roles);
    assertEqual(preview[0]?.limitText, '40 × 2', 'preview formats combined limit');

    // Bare "max" does NOT auto-select
    const ambig = guessColumnRoles([['id', 'source', 'max', 'target'], ['1', 'Hi', '20', '']]);
    assert(ambig.maxCharsCol === -1 && ambig.maxLinesCol === -1, 'ambiguous "max" stays None (-1)');

    // Numeric XLSX cells
    const xZip = new JSZip();
    xZip.file('[Content_Types].xml', `<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/></Types>`);
    xZip.file('xl/_rels/workbook.xml.rels', `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings" Target="sharedStrings.xml"/></Relationships>`);
    xZip.file('xl/workbook.xml', `<?xml version="1.0" encoding="UTF-8"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="S1" sheetId="1" r:id="rId1"/></sheets></workbook>`);
    xZip.file('xl/sharedStrings.xml', `<?xml version="1.0" encoding="UTF-8"?><sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><si><t>source</t></si><si><t>target</t></si><si><t>max_chars</t></si><si><t>Play</t></si></sst>`);
    xZip.file('xl/worksheets/sheet1.xml', `<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="s"><v>2</v></c></row><row r="2"><c r="A2" t="s"><v>3</v></c><c r="C2"><v>12</v></c></row></sheetData></worksheet>`);
    const xGrid = await readXlsxColumnGrid(await xZip.generateAsync({ type: 'arraybuffer' }));
    const xEntries = entriesFromXlsxColumns(xGrid.sheets, guessColumnRoles(xGrid.previewRows));
    assertEqual(xEntries[0]?.lengthLimit?.maxChars, 12, 'XLSX numeric cell read for max_chars');

    // Numeric ODS cells
    const oZip = new JSZip();
    oZip.file('content.xml', `<?xml version="1.0" encoding="UTF-8"?><office:document-content xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0"><office:body><office:spreadsheet><table:table table:name="S1"><table:table-row><table:table-cell office:value-type="string"><text:p>source</text:p></table:table-cell><table:table-cell office:value-type="string"><text:p>target</text:p></table:table-cell><table:table-cell office:value-type="string"><text:p>max_chars</text:p></table:table-cell></table:table-row><table:table-row><table:table-cell office:value-type="string"><text:p>Play</text:p></table:table-cell><table:table-cell office:value-type="string"/><table:table-cell office:value-type="float" office:value="14"/></table:table-row></table:table></office:spreadsheet></office:body></office:document-content>`);
    const oGrid = await readOdsColumnGrid(await oZip.generateAsync({ type: 'arraybuffer' }));
    const oEntries = entriesFromOdsColumns(oGrid.sheets, guessColumnRoles(oGrid.previewRows));
    assertEqual(oEntries[0]?.lengthLimit?.maxChars, 14, 'ODS numeric office:value cell read for max_chars');

    // flattenBlocksToSegments carries lengthLimit
    const flattened = flattenBlocksToSegments(xEntries);
    assertEqual(flattened[0]?.lengthLimit?.maxChars, 12, 'flattenBlocksToSegments preserves lengthLimit');

    // Optional Context / notes column
    assertEqual(headerKind('Context'), 'context', '"Context" recognized as context');
    assertEqual(headerKind('Notes'), 'context', '"Notes" recognized as context');
    assertEqual(headerKind('Comentarios'), 'context', '"Comentarios" recognized as context');
    const ctxRows = [
        ['key', 'Context', 'Source', 'Target'],
        ['boss', 'Boss cutscene (max 30 chars)', 'You are late.', '']
    ];
    const ctxRoles = guessColumnRoles(ctxRows);
    assertEqual(ctxRoles.contextCol, 1, 'Context column auto-detected');
    const ctxEntries = buildColumnEntries(ctxRows, { ...ctxRoles, sheetName: 'GameUI' });
    assertEqual(ctxEntries[0]?.sheetContext, 'Boss cutscene (max 30 chars)', 'sheetContext stored on entry');
    assertEqual(ctxEntries[0]?.comments?.[0], 'Boss cutscene (max 30 chars)', 'comments populated for AI/limits');
    assertEqual(resolveContextLabel(ctxEntries[0], 1), 'GameUI!C2 · Boss cutscene (max 30 chars)', 'context label joins cell ref and note');
    const ctxPreview = previewColumnRows(ctxRows, ctxRoles);
    assertEqual(ctxPreview[0]?.limitText, '30', 'preview shows comment-derived limit from Context column');
}

console.log('\n═══ v2.8.0: QA length_limit ═══');
{
    const overChars = runQaOnSegment(
        { id: 1, source: 'Save', target: 'Guardar partida ahora', lengthLimit: { maxChars: 10 } },
        { enabledChecks: checksOnly('length_limit') }
    );
    assert(overChars.length === 1 && overChars[0].messageKey === 'qa_issue_length_limit_chars', 'QA flags total char overrun');

    const disabled = runQaOnSegment(
        { id: 2, source: 'Save', target: 'Guardar partida ahora', lengthLimit: { maxChars: 10 } },
        { enabledChecks: checksOnly() }
    );
    assertEqual(disabled.length, 0, 'QA respects disabled length_limit toggle');

    const overLines = runQaOnSegment(
        { id: 3, source: 'A\nB', target: 'One\nTwo\nThree', lengthLimit: { maxLines: 2 } },
        { enabledChecks: checksOnly('length_limit') }
    );
    assert(overLines.length === 1 && overLines[0].messageKey === 'qa_issue_length_limit_lines', 'QA flags max lines overrun');
}

console.log('\n═══ v2.8.0: Project Statistics & TM Leverage ═══');
{
    const langPair = { sourceLang: 'en-US', targetLang: 'es-ES' };
    const pairKey = 'en-US|es-ES';
    const tmEntries = [
        { source: 'Header', target: 'Encabezado', prevSource: '', nextSource: 'Save the project now', langPair: pairKey, origin: 'Main' },
        { source: 'Save the project now', target: 'Guarda el proyecto ahora', langPair: pairKey, origin: 'Main' },
        { source: 'Open your workspace settings page', target: 'Abre ajustes', langPair: pairKey, origin: 'Main' },
        { source: 'Export the final document cleanly', target: 'Exporta el documento', langPair: pairKey, origin: 'Main' },
        { source: 'Check the glossary before exporting', target: 'Revisa el glosario', langPair: pairKey, origin: 'Main' }
    ];
    const segments = [
        { blockId: 0, sentenceIndex: 0, source: 'Header', target: 'Encabezado', validated: true }, // 101%
        { blockId: 1, sentenceIndex: 0, source: 'Save the project now', target: '', validated: false }, // 100%
        { blockId: 2, sentenceIndex: 0, source: 'Save the project now', target: '', validated: false }, // 100% beats Repetition
        { blockId: 3, sentenceIndex: 0, source: 'Brand new string here', target: '', validated: false }, // New
        { blockId: 4, sentenceIndex: 0, source: 'Brand new string here', target: '', validated: false }, // Repetition
        { blockId: 5, sentenceIndex: 0, source: 'Open your workspace setting page', target: '', validated: false }, // ~97% (95-99)
        { blockId: 6, sentenceIndex: 0, source: 'Export the final documents today!', target: '', validated: false }, // 85-94 or 75-84
        { blockId: 7, sentenceIndex: 0, source: 'Totally unrelated sentence', target: '', validated: false } // New (<75)
    ];

    const analysis = analyzeProjectStats({ segments, tmEntries, langPair, tagProfile: PO_TAG_PROFILE });
    const rowByKey = Object.fromEntries(analysis.rows.map((r) => [r.key, r]));
    assertEqual(analysis.hasTm, true, 'hasTm true when matching entries exist');
    assertEqual(analysis.progress.validatedSegments, 1, '1 validated segment');
    assertEqual(analysis.progress.totalSegments, 8, '8 total segments');
    assertEqual(rowByKey.context_101.segments, 1, '1 segment at 101%');
    assertEqual(rowByKey.exact_100.segments, 2, '100% beats Repetition for repeated exact match');
    assertEqual(rowByKey.repetitions.segments, 1, '1 unmatched repetition counted');
    assertEqual(rowByKey.fuzzy_95_99.segments, 1, '1 segment in 95-99%');
    assertEqual(rowByKey.fuzzy_85_94.segments + rowByKey.fuzzy_75_84.segments, 1, '1 fuzzy segment in 75-94%');
    assertEqual(rowByKey.new.segments, 2, '2 new segments (unrelated folds into New)');
    assertEqual(analysis.total.segments, 8, 'total row sums to 8 segments');

    // Empty TM
    const noTm = analyzeProjectStats({ segments, tmEntries: [], langPair });
    assertEqual(noTm.hasTm, false, 'hasTm false with empty TM');
    const noTmRows = Object.fromEntries(noTm.rows.map((r) => [r.key, r]));
    assertEqual(noTmRows.repetitions.segments, 2, 'no TM counts both repeated strings');
    assertEqual(noTmRows.new.segments, 6, 'no TM puts remaining 6 in New');

    // Exports
    const tsv = formatStatsSummaryTsv(analysis, { fileName: 'demo.xlsx', langPairLabel: 'en-US → es-ES' });
    assert(tsv.includes('demo.xlsx') && tsv.includes('\t') && tsv.includes('Total\t8'), 'TSV summary formatted cleanly');
    const csv = formatStatsCsv(analysis);
    assert(csv.startsWith('Category,Segments,Words,Characters,%') && csv.includes('Total,8,'), 'CSV formatted cleanly');
}

console.log(`\nv280StatsAndLimits: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
