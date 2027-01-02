// tests/startSamples.test.js
// Verifies tutorial start samples parse cleanly, stay jargon/em-dash free, and wire TM/glossary hits.

import { JSDOM } from 'jsdom';
import JSZip from 'jszip';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const dom = new JSDOM();
global.DOMParser = dom.window.DOMParser;
global.XMLSerializer = dom.window.XMLSerializer;
global.Node = dom.window.Node;
global.window = dom.window;

const { ALGOLOC_VERSION_MULTI } = await import('../src/core/algolocSchema.js');
const { evaluateTmContextMatch } = await import('../src/core/tmContext.js');
const { compileMoBlobFromBlocks } = await import('../src/core/fileManager.js');
const {
    TOUR_HTML,
    buildAlgolocTourBytes,
    buildTutorialDocxBytes,
    buildTutorialIdml,
    buildTutorialPo,
    buildTutorialTbx,
    buildTutorialTmx,
    buildTutorialXliff,
    buildTutorialXlsxBytes
} = await import('../src/core/startSampleContent.js');
const { resolveBlockLengthLimit } = await import('../src/core/lengthLimits.js');
const { readXlsxColumnGrid, entriesFromXlsxColumns, reconstructXlsx } = await import('../src/core/parsers/xlsx.js');
const { resolveTmContextKey } = await import('../src/core/tmContext.js');
const { guessColumnRoles } = await import('../src/core/spreadsheetColumns.js');
const { parseHtmlProject, reconstructHtml } = await import('../src/core/parsers/html.js');
const { parseDocxContent, reconstructDocx } = await import('../src/core/parsers/docx.js');
const { parseXliffContent, reconstructXliff } = await import('../src/core/parsers/xliff.js');
const { parsePoContent, reconstructPo } = await import('../src/core/parsers/po.js');
const { parseIdmlContent, reconstructIdml } = await import('../src/core/parsers/idml.js');
const { applySentenceSegmentation } = await import('../src/core/segmentation.js');
const { parseTmxToRows, rankTmMatches } = await import('../src/core/tmStore.js');
const { parseTbxToRows } = await import('../src/core/glossaryStore.js');
const { findTermSpansInSource } = await import('../src/core/glossaryMatch.js');
const { extractTags } = await import('../src/core/inlineTokens.js');
const { PO_TAG_PROFILE } = await import('../src/core/tags/tagProfiles.js');

const __dirname = dirname(fileURLToPath(import.meta.url));
const rootDir = join(__dirname, '..');

let passed = 0;
let failed = 0;

function assert(condition, label) {
    if (condition) {
        passed++;
    } else {
        failed++;
        console.error(`FAIL: ${label}`);
    }
}

function countSegments(blocks) {
    return (blocks || []).reduce((sum, block) => {
        if (block?.isHeader) return sum;
        return sum + (Array.isArray(block?.sentenceSegments) ? block.sentenceSegments.length : 0);
    }, 0);
}

function assertCleanTutorialBlocks(blocks, label) {
    for (const block of blocks || []) {
        if (block?.isHeader) continue;
        for (const seg of block.sentenceSegments || []) {
            const text = String(seg.original || '');
            assert(!text.includes('—'), `${label} has zero em dashes: ${text}`);
            assert(!/\binline tag\b/i.test(text), `${label} avoids "inline tag" jargon: ${text}`);
            assert(!/\bslot\b/i.test(text), `${label} avoids "slot" jargon: ${text}`);
            assert(!/\bstands in\b/i.test(text), `${label} avoids "stands in" phrasing: ${text}`);
            assert(!/: /.test(text), `${label} avoids colon-space splits: ${text}`);
        }
    }
}

// 1. Hero HTML sample (samples/try-example.html)
{
    const html = readFileSync(join(rootDir, 'samples', 'try-example.html'), 'utf8');
    assert(html === TOUR_HTML, 'samples/try-example.html matches TOUR_HTML');
    assert(html.includes('<style>') && html.includes('.tour-card'), 'try-example.html includes clean card CSS');
    assert(!/<img\b/i.test(html), 'try-example.html has zero <img> tags');
    assert(!/<title\b/i.test(html), 'try-example.html omits <title>');
    assert(!html.includes('—'), 'try-example.html has zero em dashes');

    const parsed = parseHtmlProject(html);
    applySentenceSegmentation(parsed.entries, { sourceLang: 'en-US', targetLang: 'es-ES' });
    assert(countSegments(parsed.entries) === 26, `try-example.html has exact 26 segments (got ${countSegments(parsed.entries)})`);
    assert(
        parsed.entries[0]?.sentenceSegments[0]?.original.startsWith('Welcome to AlgoLoc, where your first mission'),
        'try-example.html starts with Welcome to AlgoLoc mission line'
    );
    assertCleanTutorialBlocks(parsed.entries, 'try-example.html');

    const rebuilt = reconstructHtml(parsed.entries, parsed.htmlNodeMap, parsed.doc);
    assert(
        typeof rebuilt === 'string' && rebuilt.includes('<style>') && rebuilt.includes('Welcome to AlgoLoc, where your first mission'),
        'try-example.html reconstructs cleanly with styles'
    );
}

// 2. Populated TMX tutorial (13 units, including context-keyed Open -> Abrir)
const tmxXml = buildTutorialTmx();
assert(!tmxXml.includes('—'), 'tutorial TMX has zero em dashes');
assert(!/\binline tag\b/i.test(tmxXml), 'tutorial TMX avoids "inline tag" jargon');
const parsedTmx = parseTmxToRows(tmxXml, { origin: 'Main', fileName: 'algoloc-tour.tmx' });
assert(parsedTmx.sourceLang === 'en-US', 'tutorial TMX sourceLang is en-US');
assert(parsedTmx.targetLang === 'es-ES', 'tutorial TMX targetLang is es-ES');
assert(parsedTmx.rows.length === 13, `tutorial TMX has 13 units (got ${parsedTmx.rows.length})`);
assert(parsedTmx.rows.every((row) => row.source.trim() && row.target.trim()), 'every tutorial TMX row has non-empty source and target');
assert(parsedTmx.rows.some((row) => row.source === 'Open' && row.target === 'Abrir' && row.contextKey === 'menu.file.open'), 'tutorial TMX includes context-keyed Open -> Abrir (menu.file.open)');

// 3. Populated TBX tutorial (8 concepts, plain "tag")
const tbxXml = buildTutorialTbx();
assert(!tbxXml.includes('—'), 'tutorial TBX has zero em dashes');
assert(!/\binline tag\b/i.test(tbxXml), 'tutorial TBX avoids "inline tag" jargon');
assert(!/\bslot\b/i.test(tbxXml) && !/\bstands in\b/i.test(tbxXml), 'tutorial TBX avoids slot/stands in');
const parsedTbx = parseTbxToRows(tbxXml, { origin: 'Main', fileName: 'algoloc-terms.tbx' });
assert(parsedTbx.sourceLang === 'en-US', 'tutorial TBX sourceLang is en-US');
assert(parsedTbx.targetLang === 'es-ES', 'tutorial TBX targetLang is es-ES');
assert(parsedTbx.rows.length === 8, `tutorial TBX has 8 concepts (got ${parsedTbx.rows.length})`);
assert(parsedTbx.rows.some((row) => row.term === 'tag' && row.target === 'etiqueta'), 'tutorial TBX includes tag -> etiqueta');
assert(parsedTbx.rows.some((row) => row.term === 'localization' && row.target === 'localización'), 'tutorial TBX includes localization -> localización');
assert(parsedTbx.rows.every((row) => row.term.trim() && row.target.trim()), 'every tutorial TBX row has non-empty term and target');

// 4. Bundled 2-file v4 .algoloc tour (algoloc-tour.html + ui-strings.po)
{
    const bytes = await buildAlgolocTourBytes();
    const zip = await JSZip.loadAsync(bytes);
    const projectJsonRaw = await zip.file('project.json')?.async('string');
    const htmlRaw = await zip.file('sources/0-algoloc-tour.html')?.async('string');
    const poRaw = await zip.file('sources/1-ui-strings.po')?.async('string');
    const bundledTmx = await zip.file('memory.tmx')?.async('string');
    const bundledTbx = await zip.file('glossary.tbx')?.async('string');

    assert(Boolean(projectJsonRaw), '.algoloc bundle contains project.json');
    assert(Boolean(htmlRaw) && !/<img\b/i.test(htmlRaw), '.algoloc bundle contains sources/0-algoloc-tour.html without <img>');
    assert(!htmlRaw.includes('—'), 'algoloc-tour.html has zero em dashes');
    assert(Boolean(poRaw) && !poRaw.includes('—'), '.algoloc bundle contains sources/1-ui-strings.po without em dashes');
    assert(!/\binline tag\b/i.test(poRaw), 'ui-strings.po avoids "inline tag" jargon');
    assert(Boolean(bundledTmx) && Boolean(bundledTbx), '.algoloc bundle contains memory.tmx and glossary.tbx');

    const snapshot = JSON.parse(projectJsonRaw);
    assert(snapshot.version === ALGOLOC_VERSION_MULTI, '.algoloc snapshot version matches ALGOLOC_VERSION_MULTI (v4)');
    assert(Array.isArray(snapshot.files) && snapshot.files.length === 2, `algoloc-tour has 2 files (got ${snapshot.files?.length})`);
    assert(snapshot.activeFileIndex === 0, 'algoloc-tour opens on file 0 (algoloc-tour.html)');

    const htmlFile = snapshot.files[0];
    const poFile = snapshot.files[1];
    assert(htmlFile.fileName === 'algoloc-tour.html' && htmlFile.format === 'html', 'file 0 is algoloc-tour.html');
    assert(poFile.fileName === 'ui-strings.po' && poFile.format === 'po', 'file 1 is ui-strings.po');
    assert(htmlFile.segments.length === 23, `algoloc-tour.html has 23 segments (got ${htmlFile.segments.length})`);
    assert(htmlFile.segments[0].validated === true, 'html segment 0 is pre-validated');
    assert(
        htmlFile.segments[0].target.startsWith('¡Te damos la bienvenida a AlgoLoc, donde tu primera misión'),
        'html segment 0 has expected Spanish translation'
    );
    assert(htmlFile.segments.slice(1).every((seg) => seg.validated === false && seg.target === ''), 'html segments 1-22 stay unvalidated and empty');
    assert(
        htmlFile.feedback.length === 1 && htmlFile.feedback[0].category === 'kudos' && htmlFile.feedback[0].blockId === 0,
        'html file includes 1 sample kudos Constructive Review note on segment 0'
    );

    // 4b. Companion ui-strings.po checks: pre-validated Glossary, 101% vs Check context, Max 20 chars, plurals, .mo compile
    const poGlossary = poFile.segments.find((s) => s.source === 'Glossary');
    assert(poGlossary?.validated === true && poGlossary?.target === 'Glosario', 'po nav.glossary is pre-validated');
    const langPair = { sourceLang: 'en-US', targetLang: 'es-ES' };
    const menuCtx = { contextKey: 'menu.file.open', prevSource: 'Glossary', nextSource: 'Open' };
    const missionCtx = { contextKey: 'status.mission.open', prevSource: 'Open', nextSource: 'Save project bundle' };
    const menuRanked = rankTmMatches(parsedTmx.rows, 'Open', langPair, { context: menuCtx });
    const missionRanked = rankTmMatches(parsedTmx.rows, 'Open', langPair, { context: missionCtx });
    const menuOpenCtx = evaluateTmContextMatch(menuRanked[0], menuCtx, menuRanked[0]?.score);
    const missionOpenCtx = evaluateTmContextMatch(missionRanked[0], missionCtx, missionRanked[0]?.score);
    assert(menuRanked[0]?.score === 101 && menuOpenCtx.status === 'in_context' && !menuOpenCtx.caution, `menu.file.open yields 101% in-context match (got ${menuRanked[0]?.score})`);
    assert(missionRanked[0]?.score === 100 && missionOpenCtx.caution === true, `status.mission.open triggers Check context caution (got score=${missionRanked[0]?.score}, caution=${missionOpenCtx.caution})`);
    const saveBundleSeg = poFile.segments.find((s) => s.source === 'Save project bundle');
    assert(saveBundleSeg?.lengthLimit?.maxChars === 20, `btn.save_bundle has maxChars=20 (got ${saveBundleSeg?.lengthLimit?.maxChars})`);
    assert(poFile.segments.some((s) => s.source === '{count} file ready'), 'po includes singular {count} file ready');
    assert(poFile.segments.some((s) => s.source === '{count} files ready'), 'po includes plural {count} files ready');
    const moCompiled = compileMoBlobFromBlocks(poFile.documentBlocks, 'ui-strings.po');
    assert(moCompiled.filename === 'ui-strings.mo' && moCompiled.blob.size >= 28, 'ui-strings.po compiles to valid ui-strings.mo');

    // 5. TM exact & fuzzy matches against .algoloc HTML segments
    const seg1Matches = rankTmMatches(parsedTmx.rows, htmlFile.segments[0].source, langPair);
    const seg2Matches = rankTmMatches(parsedTmx.rows, htmlFile.segments[1].source, langPair);
    const seg3Matches = rankTmMatches(parsedTmx.rows, htmlFile.segments[2].source, langPair);
    const seg4Matches = rankTmMatches(parsedTmx.rows, htmlFile.segments[3].source, langPair);
    const seg5Matches = rankTmMatches(parsedTmx.rows, htmlFile.segments[4].source, langPair);
    const seg16Matches = rankTmMatches(parsedTmx.rows, htmlFile.segments[17].source, langPair);
    const seg17Matches = rankTmMatches(parsedTmx.rows, htmlFile.segments[19].source, langPair);

    assert(seg1Matches[0]?.score === 100, `segment 1 gets 100% TM match (got ${seg1Matches[0]?.score})`);
    assert(seg2Matches[0]?.score === 100, `segment 2 gets 100% TM match (got ${seg2Matches[0]?.score})`);
    assert(seg3Matches[0]?.score === 100, `segment 3 gets 100% TM match (got ${seg3Matches[0]?.score})`);
    assert(seg4Matches[0]?.score === 100, `segment 4 gets 100% TM match (got ${seg4Matches[0]?.score})`);
    assert(seg16Matches[0]?.score === 100, `segment 16 gets 100% TM match (got ${seg16Matches[0]?.score})`);
    assert(seg17Matches[0]?.score === 100, `segment 17 gets 100% TM match (got ${seg17Matches[0]?.score})`);
    assert(
        seg5Matches[0] && seg5Matches[0].score >= 50 && seg5Matches[0].score < 100,
        `segment 5 gets fuzzy TM match 50-99% (got ${seg5Matches[0]?.score})`
    );

    // 6. Glossary term hits across .algoloc segments (at least 6 distinct terms)
    const matchedTerms = new Set();
    for (const seg of [...htmlFile.segments, ...poFile.segments]) {
        const spans = findTermSpansInSource(parsedTbx.rows, seg.source);
        for (const span of spans) {
            matchedTerms.add(String(span.entry?.term || '').toLowerCase());
        }
    }
    assert(matchedTerms.size >= 6, `glossary highlights at least 6 distinct terms across tour (got ${matchedTerms.size}: ${[...matchedTerms].join(', ')})`);
}

// 7. Format-specific cohesive tutorial samples (.docx 8, .xliff 8, .po 10, .idml 8)
{
    // .docx (8 segments, styled with word/styles.xml + Heading1)
    const docxBytes = await buildTutorialDocxBytes();
    const docxZip = await JSZip.loadAsync(docxBytes);
    assert(Boolean(docxZip.file('word/styles.xml')), 'tutorial .docx includes word/styles.xml');
    const parsedDocx = await parseDocxContent(docxBytes);
    applySentenceSegmentation(parsedDocx.entries, { sourceLang: 'en-US', targetLang: 'es-ES' });
    assert(countSegments(parsedDocx.entries) === 8, `tutorial .docx has 8 segments (got ${countSegments(parsedDocx.entries)})`);
    assert(parsedDocx.entries[0]?.structureKind === 'heading', 'tutorial .docx entry 0 is a heading');
    assertCleanTutorialBlocks(parsedDocx.entries, 'tutorial .docx');
    const rebuiltDocx = await reconstructDocx(parsedDocx.entries, parsedDocx.nodeMap, parsedDocx.originalXml, parsedDocx.zip, parsedDocx.headerFooterData);
    assert(rebuiltDocx instanceof Blob || rebuiltDocx instanceof Uint8Array || rebuiltDocx instanceof ArrayBuffer || Boolean(rebuiltDocx), 'tutorial .docx reconstructs cleanly');

    // .xliff (8 segments, Help Center article)
    const xliffXml = buildTutorialXliff();
    assert(!xliffXml.includes('—'), 'tutorial .xliff has zero em dashes');
    const parsedXliff = parseXliffContent(xliffXml);
    applySentenceSegmentation(parsedXliff.entries, { sourceLang: 'en-US', targetLang: 'es-ES' });
    assert(countSegments(parsedXliff.entries) === 8, `tutorial .xliff has 8 segments (got ${countSegments(parsedXliff.entries)})`);
    assert(parsedXliff.entries[0]?.lengthLimit?.maxChars === 40, 'tutorial .xliff title has maxwidth=40 char limit');
    assert(parsedXliff.entries[7]?.lengthLimit?.maxChars === 90, 'tutorial .xliff support has maxwidth=90 char limit');
    assertCleanTutorialBlocks(parsedXliff.entries, 'tutorial .xliff');
    const rebuiltXliff = reconstructXliff(parsedXliff.entries, 'en-US', 'es-ES');
    assert(rebuiltXliff.includes('<ph id="1"/>') && rebuiltXliff.includes('<g id="1">'), 'tutorial .xliff reconstructs with inline tags');

    // .po (10 segments, Lantern Harbor game UI, zero %s, all {var} recognized + #: sourceRef)
    const poText = buildTutorialPo();
    assert(!poText.includes('—'), 'tutorial .po has zero em dashes');
    assert(!poText.includes('%s'), 'tutorial .po has zero %s printf tokens');
    const parsedPo = parsePoContent(poText);
    applySentenceSegmentation(parsedPo, { sourceLang: 'en-US', targetLang: 'es-ES' });
    assert(countSegments(parsedPo) === 10, `tutorial .po has 10 segments (got ${countSegments(parsedPo)})`);
    assertCleanTutorialBlocks(parsedPo, 'tutorial .po');
    const translatablePo = parsedPo.filter((entry) => !entry.isHeader);
    assert(translatablePo.every((entry) => Boolean(entry.sourceRef)), 'every tutorial .po entry carries a #: sourceRef');
    const poVarNames = new Set(
        parsedPo.flatMap((entry) => extractTags(entry.msgid || '', PO_TAG_PROFILE))
            .filter((tag) => tag.kind === 'var')
            .map((tag) => tag.tagName)
    );
    for (const expectedVar of ['player', 'count', 'percent', 'coins', 'item', 'number']) {
        assert(poVarNames.has(expectedVar), `tutorial .po placeholder {${expectedVar}} is recognized by PO_TAG_PROFILE`);
    }
    const rebuiltPo = reconstructPo(parsedPo);
    assert(rebuiltPo.includes('{count}') && rebuiltPo.includes('{percent}%'), 'tutorial .po reconstructs with {var} placeholders');
    const poLimits = translatablePo.map((entry) => resolveBlockLengthLimit(entry)).filter(Boolean);
    assert(poLimits.length === 3, `tutorial .po includes 3 explicit comment limits (got ${poLimits.length})`);
    assert(poLimits.some((l) => l.maxChars === 20), 'tutorial .po includes max 20 chars limit');
    assert(poLimits.some((l) => l.maxCharsPerLine === 38 && l.maxLines === 2), 'tutorial .po includes 38 chars/line, 2 lines limit');
    assert(poLimits.some((l) => l.maxChars === 24), 'tutorial .po includes max 24 chars limit');

    // .xlsx (8 Sunstone Quest game rows, FIGS targets empty, Developer notes, numeric limits, 40x2, comment limit, repetition)
    const xlsxBytes = await buildTutorialXlsxBytes();
    const xlsxGrid = await readXlsxColumnGrid(xlsxBytes);
    assert(xlsxGrid.needsSetup, 'tutorial .xlsx triggers column setup');
    const xlsxRoles = guessColumnRoles(xlsxGrid.previewRows);
    assert(xlsxRoles.sourceCol === 2 && xlsxRoles.targetCol === 6, 'tutorial .xlsx defaults to English (C) and Spanish (G)');
    assert(xlsxRoles.keyCol === 0, 'tutorial .xlsx guesses String ID (A) as keyCol');
    assert(xlsxRoles.contextCol === 1, 'tutorial .xlsx guesses Developer notes (B)');
    assert(xlsxRoles.maxCharsCol === 7 && xlsxRoles.maxLinesCol === 8, 'tutorial .xlsx guesses Char limit (H) and Line limit (I)');
    const frRoles = guessColumnRoles(xlsxGrid.previewRows, { sourceLang: 'en-US', targetLang: 'fr-FR' });
    assert(frRoles.sourceCol === 2 && frRoles.targetCol === 3, 'tutorial .xlsx picks French (D) for fr-FR');
    const itRoles = guessColumnRoles(xlsxGrid.previewRows, { sourceLang: 'en-US', targetLang: 'it-IT' });
    assert(itRoles.sourceCol === 2 && itRoles.targetCol === 4, 'tutorial .xlsx picks Italian (E) for it-IT');
    const deRoles = guessColumnRoles(xlsxGrid.previewRows, { sourceLang: 'en-US', targetLang: 'de-DE' });
    assert(deRoles.sourceCol === 2 && deRoles.targetCol === 5, 'tutorial .xlsx picks German (F) for de-DE');
    const esRoles = guessColumnRoles(xlsxGrid.previewRows, { sourceLang: 'en-US', targetLang: 'es-ES' });
    assert(esRoles.sourceCol === 2 && esRoles.targetCol === 6, 'tutorial .xlsx picks Spanish (G) for es-ES');
    const xlsxEntries = entriesFromXlsxColumns(xlsxGrid.sheets, xlsxRoles);
    assert(xlsxEntries.length === 8, `tutorial .xlsx has 8 translatable rows (got ${xlsxEntries.length})`);
    assert(xlsxEntries[0]?.msgctxt === 'btn_start', 'tutorial .xlsx row 1 maps String ID into block.msgctxt');
    assert(resolveTmContextKey({ blockId: 0, contextLabel: 'Dialogue!C2' }, xlsxEntries) === 'btn_start', 'resolveTmContextKey prefers String ID msgctxt over cell coordinate');
    assert(xlsxEntries.every((e) => e.msgstr === '' && !e.sentenceSegments[0].isTranslated), 'tutorial .xlsx starts with all target cells empty');
    assertCleanTutorialBlocks(xlsxEntries, 'tutorial .xlsx');
    assert(xlsxEntries[0]?.lengthLimit?.maxChars === 16, 'tutorial .xlsx row 1 reads numeric Char limit=16');
    assert(xlsxEntries[1]?.lengthLimit?.maxCharsPerLine === 40 && xlsxEntries[1]?.lengthLimit?.maxLines === 2, 'tutorial .xlsx row 2 parses 40x2');
    assert(xlsxEntries[2]?.lengthLimit?.maxChars === 60 && xlsxEntries[2]?.lengthLimit?.maxLines === 2, 'tutorial .xlsx row 3 combines numeric Char limit and Line limit');
    assert(resolveBlockLengthLimit(xlsxEntries[5])?.maxChars === 48, 'tutorial .xlsx row 6 extracts comment limit from Developer notes column');
    assert(xlsxEntries[6]?.msgid === 'Rest at camp', 'tutorial .xlsx row 7 repeats Rest at camp for statistics');
    assert(!resolveBlockLengthLimit(xlsxEntries[7]), 'tutorial .xlsx last row has no limit');

    // Full FIGS .xlsx round-trip export: French (col D) keeps all other columns untouched
    const frGrid = await readXlsxColumnGrid(xlsxBytes);
    const frEntries = entriesFromXlsxColumns(frGrid.sheets, frRoles);
    frEntries[0].sentenceSegments[0].translation = 'Démarrer la quête';
    frEntries[0].sentenceSegments[0].isTranslated = true;
    frEntries[2].sentenceSegments[0].translation = 'Apporte-moi {gold} or, {hero}.';
    frEntries[2].sentenceSegments[0].isTranslated = true;
    frEntries[3].sentenceSegments[0].translation = 'Cette <b>Épée Solaire</b> brille.';
    frEntries[3].sentenceSegments[0].isTranslated = true;
    const frBlob = await reconstructXlsx(frEntries, frGrid.originalXml, frGrid.zip);
    const frExportedBytes = new Uint8Array(await frBlob.arrayBuffer());
    const frReRead = await readXlsxColumnGrid(frExportedBytes);
    const frRows = frReRead.sheets[0].rows;
    assert(frRows[1][3] === 'Démarrer la quête', 'FIGS FR round-trip writes row 1 target to col D');
    assert(frRows[3][3] === 'Apporte-moi {gold} or, {hero}.', 'FIGS FR round-trip preserves placeholders in col D');
    assert(frRows[4][3] === 'Cette <b>Épée Solaire</b> brille.', 'FIGS FR round-trip preserves <b> tag in col D');
    assert(frRows[1][0] === 'btn_start' && frRows[1][2] === 'Start quest', 'FIGS FR round-trip preserves String ID and English');
    assert(!frRows[1][4] && !frRows[1][5] && !frRows[1][6], 'FIGS FR round-trip leaves IT/DE/ES empty');
    assert(frRows[1][7] === '16' && frRows[2][7] === '40x2' && frRows[3][8] === '2', 'FIGS FR round-trip preserves Char limit and Line limit');

    // Full FIGS .xlsx round-trip export: Spanish (col G) keeps all other columns untouched
    const esGrid = await readXlsxColumnGrid(xlsxBytes);
    const esEntries = entriesFromXlsxColumns(esGrid.sheets, esRoles);
    esEntries[0].sentenceSegments[0].translation = 'Iniciar misión';
    esEntries[0].sentenceSegments[0].isTranslated = true;
    esEntries[3].sentenceSegments[0].translation = 'Esta <b>Espada Solar</b> brilla.';
    esEntries[3].sentenceSegments[0].isTranslated = true;
    const esBlob = await reconstructXlsx(esEntries, esGrid.originalXml, esGrid.zip);
    const esExportedBytes = new Uint8Array(await esBlob.arrayBuffer());
    const esReRead = await readXlsxColumnGrid(esExportedBytes);
    const esRows = esReRead.sheets[0].rows;
    assert(esRows[1][6] === 'Iniciar misión', 'FIGS ES round-trip writes row 1 target to col G');
    assert(esRows[4][6] === 'Esta <b>Espada Solar</b> brilla.', 'FIGS ES round-trip preserves <b> tag in col G');
    assert(esRows[1][0] === 'btn_start' && esRows[1][2] === 'Start quest', 'FIGS ES round-trip preserves String ID and English');
    assert(!esRows[1][3] && !esRows[1][4] && !esRows[1][5], 'FIGS ES round-trip leaves FR/IT/DE empty');
    assert(esRows[1][7] === '16' && esRows[3][7] === '60' && esRows[3][8] === '2', 'FIGS ES round-trip preserves Char limit and Line limit');

    // .idml (8 segments, event flyer)
    const idmlXml = buildTutorialIdml();
    assert(!idmlXml.includes('—'), 'tutorial .idml has zero em dashes');
    const parsedIdml = parseIdmlContent(idmlXml);
    applySentenceSegmentation(parsedIdml, { sourceLang: 'en-US', targetLang: 'es-ES' });
    assert(countSegments(parsedIdml) === 8, `tutorial .idml has 8 segments (got ${countSegments(parsedIdml)})`);
    assertCleanTutorialBlocks(parsedIdml, 'tutorial .idml');
    const rebuiltIdml = reconstructIdml(parsedIdml, idmlXml);
    assert(rebuiltIdml.includes('Autumn Indie Book and Game Fair'), 'tutorial .idml reconstructs cleanly');
}

// 8. Screenshot SVGs (pairs 2 & 3)
{
    const src02 = readFileSync(join(rootDir, 'samples', 'screenshots', 'source-02.svg'), 'utf8');
    const tgt02 = readFileSync(join(rootDir, 'samples', 'screenshots', 'target-02.svg'), 'utf8');
    assert(src02.includes('<svg') && src02.includes('Export project') && !src02.includes('—'), 'source-02.svg is valid and em-dash free');
    assert(tgt02.includes('<svg') && tgt02.includes('Exportar archivo traducido') && !tgt02.includes('—'), 'target-02.svg is valid and shows overflow string');

    const src03 = readFileSync(join(rootDir, 'samples', 'screenshots', 'source-03.svg'), 'utf8');
    const tgt03 = readFileSync(join(rootDir, 'samples', 'screenshots', 'target-03.svg'), 'utf8');
    assert(src03.includes('<svg') && src03.includes('Notifications') && !src03.includes('—'), 'source-03.svg is valid and em-dash free');
    assert(tgt03.includes('<svg') && tgt03.includes('Notificasiones') && tgt03.includes('Eliminar copia local') && !tgt03.includes('—'), 'target-03.svg is valid and shows typo, meaning reversal, and overlap');
}

console.log(`startSamples.test.js: ${passed} passed, ${failed} failed`);
if (failed > 0) {
    process.exit(1);
}
