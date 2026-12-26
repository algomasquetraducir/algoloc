// tests/projectStore.test.js
import {
    flattenBlocksToSegments,
    hasTranslatableBlocks,
    normalizeSegmentNote,
    selectPruneIds,
    isResumableProject,
    isDoorProject,
    cloneJsonValue,
    MAX_RECENT_PROJECTS
} from '../src/core/projectStore.js';
import { resolveContextLabel, resolveBlockKey } from '../src/core/contextLabel.js';

let passed = 0;
let failed = 0;
let total = 0;

function assert(condition, name) {
    total++;
    if (condition) passed++;
    else failed++;
    console.log(`  ${condition ? '✓' : '✗'} ${name}`);
}

function assertEqual(actual, expected, name) {
    assert(actual === expected, `${name} (expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)})`);
}

console.log('\n── projectStore.test.js ──\n');

console.log('resolveContextLabel');
{
    assertEqual(resolveContextLabel({ msgctxt: 'ui.buttons' }, 1), 'ui.buttons', 'msgctxt wins');
    assertEqual(resolveContextLabel({ sourceRef: '03.png' }, 1), '03.png', 'sourceRef');
    assertEqual(resolveContextLabel({ cellRef: 'Sheet1!D14' }, 2), 'Sheet1!D14', 'cellRef');
    assertEqual(resolveContextLabel({ structureKind: 'paragraph', unitIndex: 3 }, 1), 'Paragraph 3', 'paragraph label');
    assertEqual(resolveContextLabel({ structureKind: 'heading', structureLevel: 2, unitIndex: 4 }, 1), 'Heading 2', 'heading label');
    assertEqual(resolveContextLabel({ source: 'word/header1.xml' }, 1), 'Header (word/header1.xml)', 'docx header badge');
    assertEqual(resolveContextLabel({ source: 'word/footer2.xml' }, 1), 'Footer (word/footer2.xml)', 'docx footer badge');
    assertEqual(resolveContextLabel({ pptxSlide: 2 }, 1), 'Slide 2', 'pptx slide badge');
    assertEqual(resolveContextLabel({ pptxSlide: 2, pptxNotes: true }, 1), 'Slide 2 · Notes', 'pptx notes badge');
    assertEqual(resolveContextLabel({ tagPath: 'body > p' }, 1), 'body > p', 'html tagPath');
    assertEqual(resolveContextLabel({ xliffFile: 'test', msgctxt: '1' }, 1), 'File (test) · 1', 'xliff file badge');
    assertEqual(
        resolveContextLabel({ epubChapter: 'OEBPS/ch1.xhtml', tagPath: 'body > h1' }, 1),
        'OEBPS/ch1.xhtml · body > h1',
        'epub chapter + tagPath'
    );
    assertEqual(resolveContextLabel({ _epubFile: 'OEBPS/ch2.xhtml' }, 1), 'Chapter (OEBPS/ch2.xhtml)', 'epub chapter only');
    assertEqual(resolveContextLabel({}, 5), 'String 5', 'string fallback');
    assertEqual(resolveBlockKey({ sourceRef: '01.png' }, 0), '01.png', 'resolveBlockKey alias');
}

console.log('\nflattenBlocksToSegments');
{
    const blocks = [
        { isHeader: true, sentenceSegments: [{ original: '', translation: 'header' }] },
        {
            msgctxt: 'greeting',
            sentenceSegments: [
                { original: 'Hello. ', translation: 'Hola. ', isTranslated: true },
                { original: 'Welcome!', translation: '', isTranslated: false }
            ]
        },
        {
            source: 'body',
            structureKind: 'paragraph',
            unitIndex: 1,
            importFuzzy: true,
            sentenceSegments: [{ original: 'Save', translation: 'Guardar', isTranslated: true }]
        }
    ];

    const rows = flattenBlocksToSegments(blocks);
    assertEqual(rows.length, 3, 'three sentence rows (header skipped)');
    assertEqual(rows[0].blockId, 0, 'first block id 0');
    assertEqual(rows[0].contextLabel, 'greeting', 'first context label');
    assertEqual(rows[0].sentenceIndex, 0, 'first sentence index');
    assertEqual(rows[0].source, 'Hello. ', 'first source');
    assertEqual(rows[0].target, 'Hola. ', 'first target');
    assertEqual(rows[0].validated, true, 'first validated');
    assertEqual(rows[0].note, '', 'default note empty');
    assertEqual(rows[0].aiDraft, false, 'default aiDraft false');
    assertEqual(rows[1].sentenceIndex, 1, 'second sentence index');
    assertEqual(rows[2].blockId, 1, 'second block id');
    assertEqual(rows[2].contextLabel, 'Paragraph 1', 'paragraph context label');
    assertEqual(rows[2].importFuzzy, true, 'importFuzzy flag from block');
}

console.log('\nflattenBlocksToSegments — joinSuffix');
{
    const blocks = [
        {
            sentenceSegments: [
                { original: 'Duración:', translation: '', joinSuffix: ' ' },
                { original: '35 minutos.', translation: '', isTranslated: false }
            ]
        }
    ];
    const rows = flattenBlocksToSegments(blocks);
    assertEqual(rows[0].joinSuffix, ' ', 'first segment join suffix');
    assertEqual(rows[1].joinSuffix, '', 'last segment has no join suffix');
}

console.log('\nflattenBlocksToSegments — DOCX header/footer');
{
    const blocks = [
        { isHeader: true, sentenceSegments: [{ original: '', translation: 'PO header' }] },
        {
            source: 'word/header1.xml',
            isDocxAuxPart: true,
            structureKind: 'paragraph',
            unitIndex: 1,
            sentenceSegments: [{ original: 'Header text', translation: '', isTranslated: false }]
        },
        {
            source: 'body',
            sentenceSegments: [{ original: 'Body text', translation: '', isTranslated: false }]
        },
        {
            source: 'word/footer1.xml',
            isDocxAuxPart: true,
            structureKind: 'paragraph',
            unitIndex: 1,
            sentenceSegments: [{ original: 'Footer text', translation: '', isTranslated: false }]
        }
    ];

    const rows = flattenBlocksToSegments(blocks);
    assertEqual(rows.length, 3, 'docx header/body/footer rows (PO header skipped)');
    assertEqual(rows[0].contextLabel, 'Header (word/header1.xml)', 'header context badge');
    assertEqual(rows[0].source, 'Header text', 'header source text');
    assertEqual(rows[1].contextLabel, 'String 2', 'body fallback label (2nd translatable block)');
    assertEqual(rows[2].contextLabel, 'Footer (word/footer1.xml)', 'footer context badge');
}

console.log('\nhasTranslatableBlocks');
{
    assert(hasTranslatableBlocks([{ sentenceSegments: [{ original: 'Hi', translation: '' }] }]), 'non-empty segments');
    assert(!hasTranslatableBlocks([{ isHeader: true, sentenceSegments: [{ original: '', translation: 'h' }] }]), 'header only');
    assert(!hasTranslatableBlocks([]), 'empty array');
}

console.log('\nnormalizeSegmentNote');
{
    assertEqual(normalizeSegmentNote('  check term  '), 'check term', 'trims whitespace');
    assertEqual(normalizeSegmentNote(undefined), '', 'empty for undefined');
    assertEqual(normalizeSegmentNote(''), '', 'empty string');
}

console.log('\nrecent project prune');
{
    assertEqual(MAX_RECENT_PROJECTS, 5, 'keeps five working copies');
    assertEqual(selectPruneIds([]).length, 0, 'empty list prunes nothing');
    const six = [1, 2, 3, 4, 5, 6].map((id) => ({ id, lastModified: id * 10 }));
    assertEqual(selectPruneIds(six).join(','), '1', 'drops the oldest beyond the cap');
    assertEqual(selectPruneIds(six.slice(0, 5)).length, 0, 'five or fewer stay');
    assert(
        isResumableProject({ documentBlocks: [{ msgid: 'Hi' }] }),
        'snapshot with blocks is resumable'
    );
    assert(!isResumableProject({ documentBlocks: [] }), 'empty snapshot is not resumable');
    assert(!isResumableProject(null), 'missing row is not resumable');
    assert(isDoorProject({ format: 'tmx' }), 'a tmx file is its own door');
    assert(isDoorProject({ format: 'tbx' }), 'a tbx file is its own door');
    assert(isDoorProject({ format: 'screenshots' }), 'a screenshot review is its own door');
    assert(!isDoorProject({ format: 'html', documentBlocks: [{ msgid: 'Hi' }] }), 'a document is not a door');
    const cloned = cloneJsonValue({ a: 1, nested: { b: 'x' } });
    assertEqual(cloned.nested.b, 'x', 'cloneJsonValue copies nested data');
    cloned.nested.b = 'y';
    assertEqual(cloneJsonValue({ a: 1, nested: { b: 'x' } }).nested.b, 'x', 'clone is detached');
}

console.log('\nsnapshot segment note mapping');
{
    const mapped = { note: normalizeSegmentNote('  saved note  ') };
    assertEqual(mapped.note, 'saved note', 'snapshot note normalized on restore');
}

console.log('\nisValidAlgolocZipBytes');
{
    const { default: JSZip } = await import('jszip');
    const { ALGOLOC_VERSION, isValidAlgolocZipBytes } = await import('../src/core/algolocSchema.js');

    const goodZip = new JSZip();
    goodZip.file(
        'project.json',
        JSON.stringify({
            version: ALGOLOC_VERSION,
            project: { name: 'a.po', format: 'po' },
            segments: [],
            documentBlocks: []
        })
    );
    assertEqual(await isValidAlgolocZipBytes(await goodZip.generateAsync({ type: 'uint8array' })), true, 'accepts valid algoloc zip');

    const noProjectZip = new JSZip();
    noProjectZip.file('hello.txt', 'hi');
    assertEqual(await isValidAlgolocZipBytes(await noProjectZip.generateAsync({ type: 'uint8array' })), false, 'rejects zip without project.json');

    const bogusZip = new JSZip();
    bogusZip.file('project.json', JSON.stringify({ foo: 'bar' }));
    assertEqual(await isValidAlgolocZipBytes(await bogusZip.generateAsync({ type: 'uint8array' })), false, 'rejects zip with bogus project.json');

    const wrongVerZip = new JSZip();
    wrongVerZip.file(
        'project.json',
        JSON.stringify({ version: 1, project: { format: 'po' }, segments: [], documentBlocks: [] })
    );
    assertEqual(await isValidAlgolocZipBytes(await wrongVerZip.generateAsync({ type: 'uint8array' })), false, 'rejects zip with unsupported schema version');

    assertEqual(await isValidAlgolocZipBytes(new Uint8Array([1, 2, 3, 4])), false, 'rejects corrupt non-zip bytes');
}

console.log(`\n${'─'.repeat(40)}`);
console.log(`Project store tests: ${passed}/${total} passed${failed ? `, ${failed} FAILED` : ''}`);

if (failed > 0) {
    process.exit(1);
}
