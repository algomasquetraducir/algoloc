// tests/v260RegexStress.test.js
// Comprehensive multi-format, real-sample, performance, and AI-safeguard stress suite for v2.6.0.

import fs from 'node:fs';
import path from 'node:path';
import { JSDOM } from 'jsdom';
import {
    replaceTextOutsideTags,
    planReplacePreview,
    compileSafeRegex
} from '../src/core/regexReplace.js';
import {
    PO_TAG_PROFILE,
    HTML_TAG_PROFILE,
    XLIFF_TAG_PROFILE,
    OFFICE_TAG_PROFILE
} from '../src/core/tags/tagProfiles.js';
import { extractTags } from '../src/core/inlineTokens.js';
import {
    countCaptureGroups,
    validateRegexReplacement,
    wouldWipeWholeSegments,
    parseRegexDraftResponse
} from '../src/core/ai/regexDraft.js';
import { parsePoContent } from '../src/core/parsers/po.js';
import { parseDocxContent } from '../src/core/parsers/docx.js';
import { parseXliffContent } from '../src/core/parsers/xliff.js';
import { parseSdlXliffContent } from '../src/core/parsers/sdlxliff.js';
import { parseMqxlfContent } from '../src/core/parsers/mqxliff.js';
import { parseHtmlProject } from '../src/core/parsers/html.js';
import { parseJsonProject } from '../src/core/parsers/json.js';
import { parseMdContent } from '../src/core/parsers/md.js';

const dom = new JSDOM('');
globalThis.window = dom.window;
globalThis.document = dom.window.document;
globalThis.Node = dom.window.Node;
globalThis.DOMParser = dom.window.DOMParser;
globalThis.XMLSerializer = dom.window.XMLSerializer;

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
    assert(
        actual === expected,
        `${name} (expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)})`
    );
}

function tagMultiset(text, profile) {
    return extractTags(String(text ?? ''), profile)
        .map((t) => t.token)
        .sort()
        .join('\u0001');
}

console.log('\n── v260RegexStress.test.js ──\n');

console.log('1. Multi-format inline tag protection');
// DOCX / Office
assertEqual(
    replaceTextOutsideTags('Pulsa <b>Guardar</b> <i>ahora</i> (10%) y <sup>1</sup>.', '(\\d+)%', '$1 %', {
        useRegex: true,
        profile: OFFICE_TAG_PROFILE
    }).text,
    'Pulsa <b>Guardar</b> <i>ahora</i> (10 %) y <sup>1</sup>.',
    'DOCX/Office tags untouched during regex replace'
);
assertEqual(
    replaceTextOutsideTags('Ver <b>"Ajustes"</b> y <u>"Ayuda"</u>.', '"([^"]+)"', '«$1»', {
        useRegex: true,
        profile: OFFICE_TAG_PROFILE
    }).text,
    'Ver <b>«Ajustes»</b> y <u>«Ayuda»</u>.',
    'DOCX/Office quotes inside formatted spans converted safely'
);

// XLIFF / SDLXLIFF / MQXLIFF
assertEqual(
    replaceTextOutsideTags('Click <g id="1">"Save"</g> <x id="2"/> <ph id="3"/> <bpt id="4">x</bpt>10%<ept id="4">y</ept>', '"([^"]+)"', '«$1»', {
        useRegex: true,
        profile: XLIFF_TAG_PROFILE
    }).text,
    'Click <g id="1">«Save»</g> <x id="2"/> <ph id="3"/> <bpt id="4">x</bpt>10%<ept id="4">y</ept>',
    'XLIFF <g>, <x/>, <ph/>, <bpt>/<ept> attributes stay intact'
);

// PO / printf / game
assertEqual(
    replaceTextOutsideTags('Player {player} won %1$s (%s, %(count)d) <color=red>"gold"</color>\\n15%', '"([^"]+)"', '«$1»', {
        useRegex: true,
        profile: PO_TAG_PROFILE
    }).text,
    'Player {player} won %1$s (%s, %(count)d) <color=red>«gold»</color>\\n15%',
    'PO printf, {player}, and <color=red> stay intact'
);

// HTML multi-attribute tags + entities
assertEqual(
    replaceTextOutsideTags(
        'Visit <a href="https://example.com?a=1&b=2" class="btn">"Home"</a> &amp; 10%&nbsp;off',
        '"([^"]+)"',
        '«$1»',
        { useRegex: true, profile: HTML_TAG_PROFILE }
    ).text,
    'Visit <a href="https://example.com?a=1&b=2" class="btn">«Home»</a> &amp; 10%&nbsp;off',
    'HTML multi-attribute anchor and entities stay intact'
);

// JSON / ICU MessageFormat
const icu = '{count, plural, one {# item} other {# items}}';
const icuAfter = replaceTextOutsideTags(icu, '\\bitem\\b', 'element', { useRegex: true });
assertEqual(icuAfter.ok, true, 'ICU regex runs cleanly');
// Note: whole ICU {...} is treated as a protected placeholder span so syntax never breaks!
assertEqual(icuAfter.text, icu, 'ICU MessageFormat block stays protected from destructive regex');

// Markdown links
const md = 'See [Save](https://example.com/save) now — save 10%.';
const mdAfter = replaceTextOutsideTags(md, '(\\d+)%', '$1 %', { useRegex: true });
assertEqual(mdAfter.text, 'See [Save](https://example.com/save) now — save 10 %.', 'Markdown link preserved');

// Multiline, RTL Arabic, Hebrew, CJK, Spanish inverted punctuation
assertEqual(
    replaceTextOutsideTags('Line one  here\nLine two  there', ' {2,}', ' ', { useRegex: true }).text,
    'Line one here\nLine two there',
    'Multiline double-space collapse preserves newline'
);
assertEqual(
    replaceTextOutsideTags('مرحبا 10%', '(\\d+)%', '$1 %', { useRegex: true }).text,
    'مرحبا 10 %',
    'RTL Arabic percent spacing works'
);
assertEqual(
    replaceTextOutsideTags('שלום "עולם"', '"([^"]+)"', '«$1»', { useRegex: true }).text,
    'שלום «עולם»',
    'RTL Hebrew quote swap works'
);
assertEqual(
    replaceTextOutsideTags('設定 "保存"', '"([^"]+)"', '「$1」', { useRegex: true }).text,
    '設定 「保存」',
    'CJK quote swap works'
);
assertEqual(
    replaceTextOutsideTags('¡Hola!  ¿Cómo  estás?', ' {2,}', ' ', { useRegex: true }).text,
    '¡Hola! ¿Cómo estás?',
    'Spanish accented & inverted punctuation preserved'
);

// Decimal & currency patterns
assertEqual(
    replaceTextOutsideTags('Cost is 3.5 or 12.75 EUR.', '(\\d+)\\.(\\d+)', '$1,$2', { useRegex: true }).text,
    'Cost is 3,5 or 12,75 EUR.',
    'decimal point -> decimal comma'
);
assertEqual(
    replaceTextOutsideTags('Total: $100 and $49.99.', '\\$(\\d+(?:[.,]\\d+)?)', '$1 $', { useRegex: true }).text,
    'Total: 100 $ and 49.99 $.',
    'currency $100 -> 100 $'
);
assertEqual(
    replaceTextOutsideTags('The app opens apple application files.', '\\bapp\\b', 'aplicación', { useRegex: true }).text,
    'The aplicación opens apple application files.',
    'whole-word \\bapp\\b skips apple and application'
);

console.log('\n2. Real sample files from samples/ (tag multiset invariant)');
const samplesDir = path.resolve(process.cwd(), 'samples');

async function checkSampleBlocks(label, blocks, profile) {
    const rows = [];
    let id = 1;
    for (const block of blocks || []) {
        if (!block || block.isHeader) continue;
        const text = String(block.msgstr || block.target || block.msgid || block.source || '');
        if (!text.trim()) continue;
        rows.push({ segmentId: id++, displayId: String(id - 1), blockId: 0, sentenceIndex: 0, target: text, validated: false });
    }
    assert(rows.length > 0, `${label}: parsed ${rows.length} non-empty rows`);

    const stressPatterns = [
        { query: '"([^"]*)"', replacement: '«$1»' },
        { query: '(\\d+)%', replacement: '$1 %' },
        { query: ' {2,}', replacement: ' ' },
        { query: '\\b([a-zA-Z]{4})\\b', replacement: '[$1]' }
    ];

    let allTagsIntact = true;
    for (const sp of stressPatterns) {
        const plan = planReplacePreview(rows, { ...sp, useRegex: true, profile });
        if (!plan.ok) {
            allTagsIntact = false;
            break;
        }
        for (const item of plan.items) {
            if (tagMultiset(item.before, profile) !== tagMultiset(item.after, profile)) {
                allTagsIntact = false;
                console.log(`    TAG DRIFT in ${label} (${sp.query}): ${item.before} -> ${item.after}`);
            }
        }
    }
    assert(allTagsIntact, `${label}: inline tag multiset 100% preserved across all 4 stress regexes`);
}

const toList = (parsed) => (Array.isArray(parsed) ? parsed : (parsed?.entries || []));
await checkSampleBlocks('torture-tags-po.po', toList(parsePoContent(fs.readFileSync(path.join(samplesDir, 'torture-tags-po.po'), 'utf8'))), PO_TAG_PROFILE);
await checkSampleBlocks('mision02_es.po', toList(parsePoContent(fs.readFileSync(path.join(samplesDir, 'mision02_es.po'), 'utf8'))), PO_TAG_PROFILE);
await checkSampleBlocks('torture-tags-html.html', toList(parseHtmlProject(fs.readFileSync(path.join(samplesDir, 'torture-tags-html.html'), 'utf8'))), HTML_TAG_PROFILE);
const docxBuf = fs.readFileSync(path.join(samplesDir, 'torture-tags-docx.docx'));
await checkSampleBlocks('torture-tags-docx.docx', toList(await parseDocxContent(docxBuf.buffer.slice(docxBuf.byteOffset, docxBuf.byteOffset + docxBuf.byteLength))), OFFICE_TAG_PROFILE);
await checkSampleBlocks('sample.xliff', toList(parseXliffContent(fs.readFileSync(path.join(samplesDir, 'sample.xliff'), 'utf8'))), XLIFF_TAG_PROFILE);
await checkSampleBlocks('torture-tags-sdlxliff.sdlxliff', toList(parseSdlXliffContent(fs.readFileSync(path.join(samplesDir, 'torture-tags-sdlxliff.sdlxliff'), 'utf8'))), XLIFF_TAG_PROFILE);
await checkSampleBlocks('torture-tags-mqxliff.mqxliff', toList(parseMqxlfContent(fs.readFileSync(path.join(samplesDir, 'torture-tags-mqxliff.mqxliff'), 'utf8'))), XLIFF_TAG_PROFILE);
await checkSampleBlocks('torture-json.json', toList(parseJsonProject(fs.readFileSync(path.join(samplesDir, 'torture-json.json'), 'utf8'))), PO_TAG_PROFILE);
await checkSampleBlocks('sample.md', toList(parseMdContent(fs.readFileSync(path.join(samplesDir, 'sample.md'), 'utf8'))), HTML_TAG_PROFILE);

console.log('\n3. 1,000-segment performance test');
const perfRows = Array.from({ length: 1000 }, (_, i) => ({
    segmentId: i + 1,
    displayId: String(i + 1),
    blockId: i,
    sentenceIndex: 0,
    target: i % 2 === 0
        ? `Save <b>${(i % 90) + 10}%</b> on {plan} — offer #${i}`
        : `Standard description for item ${i} with no percent sign`,
    validated: i % 5 === 0
}));
const t0 = performance.now();
const perfPlan = planReplacePreview(perfRows, {
    query: '(\\d+)%',
    replacement: '$1 %',
    useRegex: true,
    profile: OFFICE_TAG_PROFILE
});
const elapsedMs = performance.now() - t0;
assertEqual(perfPlan.ok, true, '1,000-segment preview ok');
assertEqual(perfPlan.items.length, 500, '1,000-segment preview finds exact 500 matches');
assert(elapsedMs < 250, `1,000-segment preview runs fast (${elapsedMs.toFixed(1)} ms < 250 ms)`);

console.log('\n4. Extra AI regex safeguards');
assertEqual(countCaptureGroups('(\\d+)/(\\d+)/(\\d{4})'), 3, 'counts 3 plain capture groups');
assertEqual(countCaptureGroups('(?:foo)(bar)\\(baz\\)[(]'), 1, 'ignores non-capturing, escaped, and char-class parens');
assertEqual(countCaptureGroups('(?=a)(?!b)(?<=c)(?<!d)(?<year>\\d{4})'), 1, 'counts named group, ignores lookarounds');

assertEqual(validateRegexReplacement('(\\d+)%', '$1 %').ok, true, 'allows valid $1 reference');
assertEqual(validateRegexReplacement('(\\d+)%', '$0').ok, false, 'rejects $0 reference');
assertEqual(validateRegexReplacement('(\\d+)%', '$0').errorCode, 'bad_group', 'reports bad_group for $0');
assertEqual(validateRegexReplacement('(\\d+)%', '$2').ok, false, 'rejects out-of-range $2 when only 1 group');
assertEqual(validateRegexReplacement('(\\d+)%', '$$2').ok, true, 'allows escaped literal $$2');
assertEqual(validateRegexReplacement('cat', '[$&]').ok, true, 'allows $& full match ref');

const parsedBadZero = parseRegexDraftResponse('FIND: "\\bword\\b"\nREPLACE: «$0»\nCASE: insensitive');
assertEqual(parsedBadZero.ok, false, 'parseRegexDraftResponse rejects $0 replacement');
assertEqual(parsedBadZero.errorCode, 'bad_group', 'parseRegexDraftResponse reports bad_group');

const parsedBadGroup = parseRegexDraftResponse('FIND: (\\d+)%\nREPLACE: $1 $2\nCASE: insensitive');
assertEqual(parsedBadGroup.ok, false, 'parseRegexDraftResponse rejects $2 with 1 capture group');

assertEqual(wouldWipeWholeSegments([{ before: 'Hello world', after: '' }]), true, 'blocks wipe to empty');
assertEqual(wouldWipeWholeSegments([{ before: 'Hello world', after: '   ' }]), true, 'blocks wipe to whitespace');
assertEqual(wouldWipeWholeSegments([{ before: 'Hello  world', after: 'Hello world' }]), false, 'allows partial whitespace cleanup');
assertEqual(wouldWipeWholeSegments([{ before: '', after: '' }]), false, 'ignores already-empty rows');

const safeCheck = compileSafeRegex('a{1,3}');
assertEqual(safeCheck.ok, true, 'bounded non-nested quantifier allowed');

console.log('\n5. No-op match distinction & bottom inline notice');
const noopRegex = planReplacePreview(
    [
        { segmentId: 1, displayId: '1', blockId: 0, sentenceIndex: 0, target: 'Discount 15% today' },
        { segmentId: 2, displayId: '2', blockId: 1, sentenceIndex: 0, target: 'No percent here' }
    ],
    { query: '(\\d+)%', replacement: '$1%', useRegex: true }
);
assertEqual(noopRegex.ok, true, 'no-op regex preview ok');
assertEqual(noopRegex.items.length, 0, 'no-op $1% produces 0 changed rows');
assertEqual(noopRegex.matchedCount, 1, 'no-op $1% reports matchedCount=1');

const noopWord = planReplacePreview(
    [{ segmentId: 1, displayId: '1', blockId: 0, sentenceIndex: 0, target: 'Hello world' }],
    { query: '(\\w+)', replacement: '$1', useRegex: true }
);
assertEqual(noopWord.items.length, 0, 'no-op $1 produces 0 changed rows');
assertEqual(noopWord.matchedCount, 1, 'no-op $1 reports matchedCount=1');

const noopLiteral = planReplacePreview(
    [{ segmentId: 1, displayId: '1', blockId: 0, sentenceIndex: 0, target: 'foo bar' }],
    { query: 'foo', replacement: 'foo', useRegex: false }
);
assertEqual(noopLiteral.items.length, 0, 'literal identical replacement produces 0 changed rows');
assertEqual(noopLiteral.matchedCount, 1, 'literal identical replacement reports matchedCount=1');

const tagOnlyMatch = planReplacePreview(
    [{ segmentId: 1, displayId: '1', blockId: 0, sentenceIndex: 0, target: 'Click <g id="1">here</g>' }],
    { query: 'id="1"', replacement: 'id="2"', useRegex: false, profile: XLIFF_TAG_PROFILE }
);
assertEqual(tagOnlyMatch.items.length, 0, 'match inside protected tag produces 0 changed rows');
assertEqual(tagOnlyMatch.matchedCount, 0, 'match inside protected tag reports matchedCount=0');

const tagOnlyRegexMatch = planReplacePreview(
    [{ segmentId: 1, displayId: '1', blockId: 0, sentenceIndex: 0, target: 'Click <b id="1">here</b>' }],
    { query: 'id="1"', replacement: 'id="2"', useRegex: true, profile: OFFICE_TAG_PROFILE }
);
assertEqual(tagOnlyRegexMatch.items.length, 0, 'regex match inside protected tag produces 0 changed rows');
assertEqual(tagOnlyRegexMatch.matchedCount, 0, 'regex match inside protected tag reports matchedCount=0');

const noMatchAtAll = planReplacePreview(
    [{ segmentId: 1, displayId: '1', blockId: 0, sentenceIndex: 0, target: 'Hello world' }],
    { query: 'xyz', replacement: 'abc', useRegex: true }
);
assertEqual(noMatchAtAll.items.length, 0, 'zero matches produces 0 changed rows');
assertEqual(noMatchAtAll.matchedCount, 0, 'zero matches reports matchedCount=0');

const { setInlineNotice } = await import('../src/ui/inlineNotice.js');
const host = document.createElement('div');
const topRow = document.createElement('div');
topRow.id = 'top-row';
host.appendChild(topRow);
setInlineNotice(host, 'Pattern matched, no change.', { position: 'append', tone: 'info' });
const note = host.querySelector('[data-inline-notice]');
assert(Boolean(note), 'setInlineNotice creates notice element');
assertEqual(host.firstElementChild, topRow, 'append position keeps top row first (no top banner shift)');
assertEqual(host.lastElementChild, note, 'append position places notice at bottom');
assertEqual(note?.getAttribute('role'), 'status', 'info tone uses role=status');
assertEqual(note?.getAttribute('aria-live'), 'polite', 'info tone uses aria-live=polite');
assertEqual(note?.classList.contains('is-info'), true, 'info tone adds .is-info');

setInlineNotice(host, 'Invalid regex.', { position: 'append', tone: 'error' });
assertEqual(host.lastElementChild, note, 'updating notice keeps it at bottom');
assertEqual(note?.getAttribute('role'), 'alert', 'error tone uses role=alert');
assertEqual(note?.hasAttribute('aria-live'), false, 'error tone removes aria-live');
assertEqual(note?.classList.contains('is-info'), false, 'error tone removes .is-info');

setInlineNotice(host, '');
assertEqual(host.querySelector('[data-inline-notice]'), null, 'empty message removes notice');

console.log(`\n────────────────────────────────────────\nRegex stress & safeguards v2.6.0 tests: ${passed}/${total} passed`);
if (failed > 0) process.exit(1);
