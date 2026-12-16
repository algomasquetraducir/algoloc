// tests/realSamples.test.js
// Semantic round-trips for samples/real (+ near-real anchors). Never compare ZIP/file bytes.

import { JSDOM } from 'jsdom';
import { readFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const dom = new JSDOM('<!DOCTYPE html><html><body></body></html>', { url: 'https://algoloc.test/' });
global.window = dom.window;
global.document = dom.window.document;
global.DOMParser = dom.window.DOMParser;
global.XMLSerializer = dom.window.XMLSerializer;
global.Node = dom.window.Node;
global.Blob = global.Blob || dom.window.Blob;

const __dirname = dirname(fileURLToPath(import.meta.url));
const samplesDir = join(__dirname, '..', 'samples');
const realDir = join(samplesDir, 'real');

const { parsePoContent, reconstructPo } = await import('../src/core/parsers/po.js');
const { parseJsonProject, reconstructJson } = await import('../src/core/parsers/json.js');
const { parseHtmlProject, reconstructHtml } = await import('../src/core/parsers/html.js');
const { parseXliffContent, reconstructXliff } = await import('../src/core/parsers/xliff.js');
const { parseMdContent, reconstructMd } = await import('../src/core/parsers/md.js');
const { parseEpubContent, reconstructEpub } = await import('../src/core/parsers/epub.js');
const { parseDocxContent, reconstructDocx } = await import('../src/core/parsers/docx.js');

import {
    runNoOpRoundTrip,
    runNoOpBinaryRoundTrip,
    fillEmptyTargetsFromSource,
    normalizePoText,
    normalizeHtmlText,
    normalizeXliffText,
    normalizeFlatText,
    normalizeJsonText,
    snapshotOfficeEntries
} from './parserRoundTripHarness.js';

const ctx = {
    total: 0,
    passed: 0,
    failed: 0,
    assert(condition, message) {
        this.total += 1;
        if (condition) {
            this.passed += 1;
            console.log(`  ✓ ${message}`);
        } else {
            this.failed += 1;
            console.log(`  ✗ ${message}`);
        }
    },
    assertEqual(actual, expected, message) {
        this.assert(
            actual === expected,
            `${message} (expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)})`
        );
    },
    log: console.log.bind(console)
};

function readText(name) {
    return readFileSync(join(realDir, name), 'utf8');
}

function readBuffer(path) {
    const buffer = readFileSync(path);
    return buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength);
}

console.log('\n═══ Real / public samples (semantic round-trip) ═══\n');

await runNoOpRoundTrip(
    {
        label: 'real gettext-demo.po no-op',
        original: readText('gettext-demo.po'),
        parse: (text) => parsePoContent(text),
        reconstruct: (entries) => reconstructPo(entries),
        normalize: (text) => normalizePoText(text, parsePoContent)
    },
    ctx
);

await runNoOpRoundTrip(
    {
        label: 'real article-public.html no-op',
        original: readText('article-public.html'),
        parse: (text) => parseHtmlProject(text),
        reconstruct: (entries, parsed) => reconstructHtml(entries, parsed.htmlNodeMap, parsed.doc),
        normalize: (text) => normalizeHtmlText(text, parseHtmlProject),
        prepareEntries: (entries) => fillEmptyTargetsFromSource(entries)
    },
    ctx
);

await runNoOpRoundTrip(
    {
        label: 'real ui-strings.json no-op',
        original: readText('ui-strings.json'),
        parse: (text) => parseJsonProject(text),
        reconstruct: (entries) => reconstructJson(entries),
        normalize: (text) => normalizeJsonText(text, parseJsonProject),
        prepareEntries: (entries) => fillEmptyTargetsFromSource(entries)
    },
    ctx
);

await runNoOpRoundTrip(
    {
        label: 'real ui-strings.xliff no-op',
        original: readText('ui-strings.xliff'),
        parse: (text) => parseXliffContent(text),
        reconstruct: (entries, parsed) => reconstructXliff(entries, parsed.sourceLang, parsed.targetLang),
        normalize: normalizeXliffText
    },
    ctx
);

await runNoOpRoundTrip(
    {
        label: 'real readme-style.md no-op',
        original: readText('readme-style.md'),
        parse: (text) => ({ entries: parseMdContent(text), original: text }),
        reconstruct: (entries, meta) => reconstructMd(entries, meta.original),
        normalize: (text) => normalizeFlatText(text, parseMdContent),
        prepareEntries: (entries) => fillEmptyTargetsFromSource(entries)
    },
    ctx
);

await runNoOpBinaryRoundTrip(
    {
        label: 'real mini-public.epub semantic no-op',
        originalBuffer: readBuffer(join(realDir, 'mini-public.epub')),
        parseBuffer: (buf) => parseEpubContent(buf),
        reconstruct: (entries, meta) => reconstructEpub(entries, meta.xhtmlMap, meta.zip, meta.files),
        prepareEntries: (entries) => fillEmptyTargetsFromSource(entries)
    },
    ctx
);

{
    const ponencia = join(samplesDir, 'ponencia.docx');
    if (existsSync(ponencia)) {
        await runNoOpBinaryRoundTrip(
            {
                label: 'near-real ponencia.docx semantic no-op',
                originalBuffer: readBuffer(ponencia),
                parseBuffer: (buf) => parseDocxContent(buf),
                reconstruct: (entries, meta) =>
                    reconstructDocx(
                        entries,
                        meta.nodeMap,
                        meta.originalXml,
                        meta.zip,
                        meta.headerFooterData
                    ),
                prepareEntries: (entries) => fillEmptyTargetsFromSource(entries)
            },
            ctx
        );
    } else {
        console.log('  ⚠ ponencia.docx missing — skipped');
    }
}

{
    const mision = join(samplesDir, 'mision02_es.po');
    if (existsSync(mision)) {
        await runNoOpRoundTrip(
            {
                label: 'near-real mision02_es.po no-op',
                original: readFileSync(mision, 'utf8'),
                parse: (text) => parsePoContent(text),
                reconstruct: (entries) => reconstructPo(entries),
                normalize: (text) => normalizePoText(text, parsePoContent)
            },
            ctx
        );
    } else {
        console.log('  ⚠ mision02_es.po missing — skipped');
    }
}

{
    const parsed = await parseEpubContent(readBuffer(join(realDir, 'mini-public.epub')));
    const snap = snapshotOfficeEntries(parsed.entries);
    ctx.assert(typeof snap === 'string' && snap.length > 2, 'EPUB semantic snapshot is JSON string');
}

console.log(`\nrealSamples: ${ctx.passed}/${ctx.total} passed${ctx.failed ? `, ${ctx.failed} FAILED` : ''}`);
if (ctx.failed > 0) process.exit(1);
