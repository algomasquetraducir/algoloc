// tests/multiFileV300.test.js
// AlgoLoc v3.0.0: multi-file utilities, .algoloc v3/v4 schema, cross-file stats leverage,
// non-mutating reconstruction + MO compilation, feedback report grouping, QA file scoping,
// keyboard shortcuts, and index.html / style.css structural contracts.

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import JSZip from 'jszip';
import { JSDOM } from 'jsdom';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const indexHtml = readFileSync(join(root, 'index.html'), 'utf8');
const styleCss = readFileSync(join(root, 'src/style.css'), 'utf8');

const dom = new JSDOM('<!DOCTYPE html><html><body></body></html>', { url: 'https://algoloc.test/' });
global.window = dom.window;
global.document = dom.window.document;
global.Node = dom.window.Node;
global.Element = dom.window.Element;
global.HTMLElement = dom.window.HTMLElement;
global.DOMParser = dom.window.DOMParser;
global.localStorage = dom.window.localStorage;

const {
    normalizeRelativePath,
    splitFilePath,
    disambiguateFileNames,
    deriveMultiFileProjectName,
    computeSegmentStats,
    combineFileSummaries,
    safeZipRelativePath,
    replaceFileExtension
} = await import('../src/core/projectFileUtils.js');

const {
    ALGOLOC_VERSION,
    ALGOLOC_VERSION_MULTI,
    isValidAlgolocSnapshot,
    isValidAlgolocZipBytes
} = await import('../src/core/algolocSchema.js');

const { analyzeMultiFileProjectStats } = await import('../src/core/projectStats.js');
const { buildFeedbackReportHtml } = await import('../src/core/feedbackReport.js');
const {
    setQaRunResults,
    getSegmentIdsWithQaIssues,
    clearQaState
} = await import('../src/core/qaState.js');
const {
    defaultShortcutConfig,
    detectShortcutConflicts
} = await import('../src/core/shortcutRegistry.js');
const {
    reconstructFileBlobFromRecord,
    compileMoBlobFromBlocks
} = await import('../src/core/fileManager.js');
const { getState, setState } = await import('../src/core/state.js');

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

console.log('\n── multiFileV300.test.js ──\n');

console.log('1. projectFileUtils');
{
    assertEqual(normalizeRelativePath('./en\\ui/app.json'), 'en/ui/app.json', 'normalizes slashes and leading ./');
    assertEqual(normalizeRelativePath('../../etc/passwd'), 'etc/passwd', 'strips unsafe .. traversal');
    const split = splitFilePath('locales/en/ui.json');
    assertEqual(split.dir, 'locales/en/', 'splits dir with trailing slash');
    assertEqual(split.base, 'ui.json', 'splits basename');

    const dedup = disambiguateFileNames(
        [{ name: 'ui.json' }, { name: 'ui.json' }, { name: 'docs/ui.json', relativePath: 'docs/ui.json' }],
        ['ui.json']
    );
    assertEqual(dedup[0].relativePath, 'ui (2).json', 'disambiguates against existing path');
    assertEqual(dedup[1].relativePath, 'ui (3).json', 'disambiguates sequential duplicate');
    assertEqual(dedup[2].relativePath, 'docs/ui.json', 'keeps distinct folder path untouched');

    assertEqual(
        deriveMultiFileProjectName([{ relativePath: 'site/home.html' }, { relativePath: 'site/about.html' }]),
        'site',
        'derives shared root folder name'
    );
    assertEqual(
        deriveMultiFileProjectName([{ fileName: 'home.html' }, { fileName: 'about.html' }, { fileName: 'faq.html' }]),
        'home.html',
        'derives flat multi-file name from lead file without (+N)'
    );

    const s1 = computeSegmentStats([
        { source: 'Hello world', validated: true },
        { source: 'Save changes', validated: false }
    ]);
    const s2 = computeSegmentStats([
        { source: 'Open file', validated: true },
        { source: 'Close tab', validated: true }
    ]);
    assertEqual(s1.percentage, 50, 'single file 50%');
    const comb = combineFileSummaries([s1, s2]);
    assertEqual(comb.totalSegments, 4, 'combined segments');
    assertEqual(comb.validatedSegments, 3, 'combined validated segments');
    assertEqual(comb.percentage, 75, 'combined 75%');
    assertEqual(safeZipRelativePath('../a/b.po'), 'a/b.po', 'safeZipRelativePath strips traversal');
    assertEqual(replaceFileExtension('locales/en/app.po', '.mo'), 'locales/en/app.mo', 'replaceFileExtension swaps .po to .mo');
}

console.log('\n2. algolocSchema v3 & v4 validation');
{
    assertEqual(ALGOLOC_VERSION, 3, 'v3 constant intact');
    assertEqual(ALGOLOC_VERSION_MULTI, 4, 'v4 constant defined');

    const v3 = {
        version: 3,
        project: { name: 'a.po', format: 'po' },
        segments: [],
        documentBlocks: []
    };
    const v4 = {
        version: 4,
        project: { name: 'site' },
        activeFileIndex: 0,
        files: [
            { fileName: 'a.po', format: 'po', segments: [], documentBlocks: [] },
            { fileName: 'b.json', format: 'json', segments: [], documentBlocks: [] }
        ]
    };
    const v2 = { version: 2, project: { name: 'old', format: 'po' }, segments: [], documentBlocks: [] };
    assert(isValidAlgolocSnapshot(v3), 'accepts v3 snapshot');
    assert(isValidAlgolocSnapshot(v4), 'accepts v4 multi-file snapshot');
    assert(!isValidAlgolocSnapshot(v2), 'rejects legacy v2 snapshot');
    assert(!isValidAlgolocSnapshot({ version: 4, project: {}, files: [] }), 'rejects empty v4 files array');

    const zip3 = new JSZip();
    zip3.file('project.json', JSON.stringify(v3));
    const buf3 = await zip3.generateAsync({ type: 'uint8array' });
    assert(await isValidAlgolocZipBytes(buf3), 'accepts real v3 ZIP bytes');

    const zip4 = new JSZip();
    zip4.file('project.json', JSON.stringify(v4));
    const buf4 = await zip4.generateAsync({ type: 'uint8array' });
    assert(await isValidAlgolocZipBytes(buf4), 'accepts real v4 ZIP bytes');

    const zipBad = new JSZip();
    zipBad.file('readme.txt', 'not a project');
    const bufBad = await zipBad.generateAsync({ type: 'uint8array' });
    assert(!(await isValidAlgolocZipBytes(bufBad)), 'rejects unrelated ZIP');
}

console.log('\n3. analyzeMultiFileProjectStats cross-file repetitions');
{
    const multi = analyzeMultiFileProjectStats({
        files: [
            {
                id: 1,
                fileName: 'a.json',
                relativePath: 'en/a.json',
                format: 'json',
                segments: [
                    { id: 1, source: 'Save changes now', target: 'Guardar cambios ahora', validated: true },
                    { id: 2, source: 'Unique alpha phrase', target: '', validated: false }
                ]
            },
            {
                id: 2,
                fileName: 'b.json',
                relativePath: 'en/b.json',
                format: 'json',
                segments: [
                    { id: 3, source: 'Save changes now', target: '', validated: false },
                    { id: 4, source: 'Unique beta phrase', target: '', validated: false }
                ]
            }
        ],
        tmEntries: [],
        langPair: { sourceLang: 'en', targetLang: 'es' }
    });
    assertEqual(multi.perFile.length, 2, 'returns 2 per-file entries');
    assertEqual(multi.combined.progress.totalSegments, 4, 'combined total segments = 4');
    assertEqual(multi.combined.hasTm, false, 'reports hasTm false when TM empty');
    const repRow = multi.combined.rows.find((r) => r.key === 'repetitions');
    assertEqual(repRow?.segments, 1, 'counts cross-file repeated segment once as repetition');
    assertEqual(repRow?.words, 3, 'counts cross-file repetition words = 3');
}

console.log('\n4. Non-mutating reconstructFileBlobFromRecord + compileMoBlobFromBlocks');
{
    setState({ currentFileName: 'sentinel.txt', currentFileType: 'txt' });
    const jsonBlocks = [
        {
            isHeader: false,
            msgctxt: 'hello',
            msgid: 'Hello',
            sentenceSegments: [{ original: 'Hello', translation: 'Hola', isTranslated: true, validated: true }]
        }
    ];
    const jsonOut = await reconstructFileBlobFromRecord(
        { fileName: 'ui.json', format: 'json', formatState: {} },
        jsonBlocks
    );
    assert(Boolean(jsonOut), 'reconstructs JSON blob');
    const parsedJson = JSON.parse(await jsonOut.blob.text());
    assertEqual(parsedJson.hello, 'Hola', 'JSON blob contains translated value');
    assertEqual(getState('currentFileName'), 'sentinel.txt', 'does not mutate active currentFileName');

    const poBlocks = [
        {
            isHeader: false,
            headerLines: [],
            msgid: 'Save',
            msgstr: 'Guardar',
            sentenceSegments: [{ original: 'Save', translation: 'Guardar', isTranslated: true, validated: true }]
        }
    ];
    const moOut = compileMoBlobFromBlocks(poBlocks, 'messages.po');
    assertEqual(moOut.filename, 'messages.mo', 'MO output filename replaces .po');
    const moBytes = new Uint8Array(await moOut.blob.arrayBuffer());
    assert(moBytes.length >= 28, 'MO binary has valid header size');
    assertEqual(new DataView(moBytes.buffer).getUint32(0, true), 0x950412de, 'MO magic number valid');
}

console.log('\n5. feedbackReport multi-file grouping');
{
    const baseT = (k) => k;
    const singleHtml = buildFeedbackReportHtml({
        projectName: 'single.json',
        sourceLang: 'en',
        targetLang: 'es',
        segments: [
            { id: 1, blockId: 0, sentenceIndex: 0, source: 'Hello', target: 'Hola' }
        ],
        feedback: [],
        t: baseT,
        lang: 'en'
    });
    assert(!singleHtml.includes('class="file-group-heading"'), 'single-file report omits file-group headings');

    const multiHtml = buildFeedbackReportHtml({
        projectName: 'site',
        sourceLang: 'en',
        targetLang: 'es',
        segments: [
            { id: 1, blockId: 0, sentenceIndex: 0, filePath: 'en/home.html', source: 'Home', target: 'Inicio' },
            { id: 2, blockId: 0, sentenceIndex: 0, filePath: 'en/about.html', source: 'About', target: 'Acerca de' }
        ],
        feedback: [],
        t: baseT,
        lang: 'en'
    });
    assert(multiHtml.includes('class="file-group-heading" data-file-group="en/home.html"'), 'multi-file report renders first file heading');
    assert(multiHtml.includes('class="file-group-heading" data-file-group="en/about.html"'), 'multi-file report renders second file heading');
}

console.log('\n6. qaState file scoping');
{
    clearQaState();
    setQaRunResults(
        [
            { segmentId: 10, fileId: 1, filePath: 'a.po', checkId: 'numbers', detail: '' },
            { segmentId: 20, fileId: 2, filePath: 'b.po', checkId: 'numbers', detail: '' }
        ],
        [
            { id: 10, fileId: 1, source: '1', target: '2' },
            { id: 20, fileId: 2, source: '3', target: '4' }
        ],
        { scope: 'all' }
    );
    const f1 = getSegmentIdsWithQaIssues(1);
    const f2 = getSegmentIdsWithQaIssues(2);
    const all = getSegmentIdsWithQaIssues();
    assert(f1.has(10) && !f1.has(20), 'scopes QA issue ids to file 1');
    assert(f2.has(20) && !f2.has(10), 'scopes QA issue ids to file 2');
    assert(all.has(10) && all.has(20), 'unscoped returns all issue ids');
    clearQaState();
}

console.log('\n7. shortcutRegistry conflicts');
{
    assert(Boolean(defaultShortcutConfig.prevFile), 'prevFile shortcut registered');
    assert(Boolean(defaultShortcutConfig.nextFile), 'nextFile shortcut registered');
    const conflicts = detectShortcutConflicts(defaultShortcutConfig);
    assertEqual(conflicts.length, 0, 'zero shortcut conflicts across all defaults');
}

console.log('\n8. index.html & src/style.css v3.0.0 contracts');
{
    const shellDom = new JSDOM(indexHtml, { url: 'https://algoloc.test/' });
    const doc = shellDom.window.document;

    assert(doc.getElementById('sourceFile')?.hasAttribute('multiple'), '#sourceFile accepts multiple');
    assert(doc.getElementById('addProjectFilesInput')?.hasAttribute('multiple'), '#addProjectFilesInput accepts multiple');
    assert(Boolean(doc.getElementById('drop-lqa-pairing-tip')), '#drop-lqa-pairing-tip preserved');
    assert(Boolean(doc.getElementById('stat-file-switcher')), '#stat-file-switcher present');
    assert(Boolean(doc.getElementById('editor-eof-bar')), '#editor-eof-bar present');
    assert(Boolean(doc.getElementById('qa-scope-bar')), '#qa-scope-bar present');
    assert(Boolean(doc.getElementById('projectStatsFilesWrap')), '#projectStatsFilesWrap present');
    assert(Boolean(doc.querySelector('#projectStatsModal .modal-actions #projectStatsCopyBtn')), 'Copy summary stays in bottom modal-actions');
    assert(Boolean(doc.querySelector('#projectStatsModal .modal-actions #projectStatsExportCsvBtn')), 'Export CSV stays in bottom modal-actions');

    const enabledFileMenuItems = [...doc.querySelectorAll('#editor-file-menu [role="menuitem"]')]
        .filter((el) => el.getAttribute('aria-disabled') !== 'true');
    assertEqual(enabledFileMenuItems.length, 1, 'only 1 File menu item enabled at boot');
    assertEqual(enabledFileMenuItems[0]?.id, 'editor-load-file-btn', 'enabled File item is #editor-load-file-btn');

    assert(styleCss.includes('.drop-mode-tabs'), 'CSS defines .drop-mode-tabs');
    assert(styleCss.includes('.drop-recents-progress-bar'), 'CSS defines .drop-recents-progress-bar');
    assert(styleCss.includes('.stat-file-switcher'), 'CSS defines .stat-file-switcher');
    assert(styleCss.includes('.editor-eof-bar'), 'CSS defines .editor-eof-bar');
    assert(styleCss.includes('.qa-scope-bar'), 'CSS defines .qa-scope-bar');
    assert(styleCss.includes('.inline-notice.is-dismissible'), 'CSS defines dismissible inline notice');
    assert(styleCss.includes('.stats-file-row.is-active th'), 'CSS highlights first column on active stats row');
    assert(styleCss.includes('position: fixed;') && styleCss.includes('--switcher-top'), 'file switcher popover uses fixed positioning to avoid header clipping');

    // Regression: setInlineNotice supports tone=info + dismissible close button
    const { setInlineNotice } = await import('../src/ui/inlineNotice.js');
    const host = document.createElement('div');
    setInlineNotice(host, 'Imported 2 memory units.', { tone: 'info', dismissible: true });
    const notice = host.querySelector('[data-inline-notice]');
    assert(Boolean(notice?.classList.contains('is-info')), 'dismissible info notice carries .is-info');
    assert(Boolean(notice?.classList.contains('is-dismissible')), 'dismissible info notice carries .is-dismissible');
    assertEqual(notice?.getAttribute('role'), 'status', 'info notice uses role=status');
    const dismissBtn = notice?.querySelector('.inline-notice-dismiss');
    assert(Boolean(dismissBtn), 'dismissible notice renders close button');
    dismissBtn?.click();
    assertEqual(host.querySelector('[data-inline-notice]'), null, 'clicking close removes inline notice');
}

console.log(`\nmultiFileV300: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
