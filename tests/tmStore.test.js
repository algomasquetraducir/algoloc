// tests/tmStore.test.js
// Pure TM helpers (no Dexie / browser).

import { JSDOM } from 'jsdom';

const dom = new JSDOM();
global.DOMParser = dom.window.DOMParser;

import {
    canCommitToTm,
    findMainTmEntryByContext,
    buildLangPair,
    matchesLangPair,
    buildTagSignature,
    tagSignaturesMatch,
    scoreTmMatch,
    rankTmMatches,
    buildBlockLevelTmRows,
    mergeTmRowsForExport,
    generateTmxXml,
    parseTmxToRows,
    searchTmEntries,
    stripInlineTags,
    REFERENCE_TM_PENALTY,
    TAG_SIGNATURE_PENALTY
} from '../src/core/tmStore.js';
import { findSegmentIndex, buildSegmentNeighbors } from '../src/core/tmContext.js';
import { OFFICE_TAG_PROFILE, XLIFF_TAG_PROFILE, HTML_TAG_PROFILE } from '../src/core/tags/tagProfiles.js';
import { getBlockTranslationPair } from '../src/core/projectStore.js';
import { joinSegmentTranslations } from '../src/core/segmentation.js';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const tmxFixture = (name) => readFileSync(join(__dirname, '..', 'samples', 'tmx', name), 'utf8');

let passed = 0;
let failed = 0;

function assert(condition, message) {
    if (condition) {
        passed += 1;
        console.log(`  ✓ ${message}`);
    } else {
        failed += 1;
        console.log(`  ✗ ${message}`);
    }
}

function assertEqual(actual, expected, message) {
    assert(actual === expected, `${message} (expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)})`);
}

const EN_ES = { sourceLang: 'en-US', targetLang: 'es-ES' };
const EN_ES_PAIR = buildLangPair('en-US', 'es-ES');

console.log('\ncanCommitToTm');
{
    assert(canCommitToTm('Hello', 'Hola'), 'non-empty pair');
    assert(!canCommitToTm('Hello', ''), 'empty target');
    assert(!canCommitToTm('', 'Hola'), 'empty source');
    assert(!canCommitToTm('  ', 'Hola'), 'whitespace source');
}

console.log('\nfindMainTmEntryByContext');
{
    const entries = [
        { id: 1, origin: 'Main', source: 'A', target: 'a', prevSource: '', nextSource: '' },
        { id: 2, origin: 'ref.tmx', source: 'A', target: 'b', prevSource: '', nextSource: '' },
        { id: 3, origin: 'Main', source: 'B', target: 'b', prevSource: 'x', nextSource: 'y' },
        { id: 4, origin: 'Main', source: 'Repeat', target: 'first', prevSource: 'Before A', nextSource: 'After A' },
        { id: 5, origin: 'Main', source: 'Repeat', target: 'second', prevSource: 'Before B', nextSource: 'After B' }
    ];
    assertEqual(
        findMainTmEntryByContext(entries, { source: 'A' })?.id,
        1,
        'Main entry without context'
    );
    assertEqual(
        findMainTmEntryByContext(entries, { source: 'B', prevSource: 'x', nextSource: 'y' })?.target,
        'b',
        'Main entry with context'
    );
    assertEqual(findMainTmEntryByContext(entries, { source: 'missing' }), undefined, 'no match');
    assertEqual(
        findMainTmEntryByContext(entries, {
            source: 'Repeat',
            prevSource: 'Before B',
            nextSource: 'After B'
        })?.target,
        'second',
        'same source different context resolves correct row'
    );
    assertEqual(
        findMainTmEntryByContext(entries, { source: 'Repeat', prevSource: 'Before A', nextSource: 'After A' })?.id,
        4,
        'first repeat occurrence by context'
    );
}

console.log('\nbuildSegmentNeighbors');
{
    const segments = [
        { blockId: 0, sentenceIndex: 0, source: 'First.' },
        { blockId: 0, sentenceIndex: 1, source: 'Middle.' },
        { blockId: 0, sentenceIndex: 2, source: 'Last.' },
        { blockId: 1, sentenceIndex: 0, source: 'Block two.' }
    ];
    assertEqual(findSegmentIndex(segments, 0, 1), 1, 'middle segment index');
    assertEqual(findSegmentIndex(segments, 9, 0), -1, 'missing segment');

    const first = buildSegmentNeighbors(segments, 0, 0);
    assertEqual(first.prevSource, '', 'first segment has empty prev');
    assertEqual(first.nextSource, 'Middle.', 'first segment next neighbor');

    const middle = buildSegmentNeighbors(segments, 0, 1);
    assertEqual(middle.prevSource, 'First.', 'middle prev');
    assertEqual(middle.nextSource, 'Last.', 'middle next');

    const lastInBlock = buildSegmentNeighbors(segments, 0, 2);
    assertEqual(lastInBlock.prevSource, 'Middle.', 'last in block prev');
    assertEqual(lastInBlock.nextSource, 'Block two.', 'last in block crosses blockId order');

    const blockTwo = buildSegmentNeighbors(segments, 1, 0);
    assertEqual(blockTwo.prevSource, 'Last.', 'second block prev from prior block');
    assertEqual(blockTwo.nextSource, '', 'last document segment empty next');
}

console.log('\nmatchesLangPair');
{
    const entry = { langPair: EN_ES_PAIR };
    assert(matchesLangPair(entry, 'en-US', 'es-ES'), 'matching pair');
    assert(!matchesLangPair(entry, 'de-DE', 'es-ES'), 'wrong source lang');
    assert(!matchesLangPair({}, 'en-US', 'es-ES'), 'missing langPair');
}

console.log('\nscoreTmMatch');
{
    const main = { origin: 'Main', source: 'Hello world' };
    const ref = { origin: 'ref.tmx', source: 'Hello world' };
    assertEqual(scoreTmMatch(main, 'Hello world'), 100, 'Main exact match');
    assertEqual(scoreTmMatch(ref, 'Hello world'), 100 - REFERENCE_TM_PENALTY, 'Reference penalized');
}

console.log('\nbuildTagSignature');
{
    const text = 'Click <b>here</b> to continue.';
    assertEqual(
        buildTagSignature(text, OFFICE_TAG_PROFILE),
        'format-open:b/format-close:b',
        'office tag signature'
    );
    assertEqual(buildTagSignature('plain text', OFFICE_TAG_PROFILE), '', 'no tags');
}

console.log('\ntagSignaturesMatch — XLIFF ids ignored');
{
    const a = 'Hello <ph id="1"/> world';
    const b = 'Hello <ph id="2"/> world';
    assert(tagSignaturesMatch(a, b, XLIFF_TAG_PROFILE), 'same ph structure despite id');
    assert(!tagSignaturesMatch(a, 'Hello world', XLIFF_TAG_PROFILE), 'missing ph tag');
}

console.log('\nscoreTmMatch — tag signature penalty');
{
    const segment = 'Click <b>here</b> to continue.';
    const aligned = { origin: 'Main', source: 'Click <b>here</b> to continue.' };
    const misaligned = { origin: 'Main', source: 'Click <i>here</i> to continue.' };
    const alignedScore = scoreTmMatch(aligned, segment, { tagProfile: OFFICE_TAG_PROFILE });
    const misalignedScore = scoreTmMatch(misaligned, segment, { tagProfile: OFFICE_TAG_PROFILE });
    assertEqual(alignedScore, 100, 'tag-aligned exact match');
    assert(misalignedScore < alignedScore, 'tag-mismatch scores lower');
    assert(misalignedScore <= alignedScore - TAG_SIGNATURE_PENALTY, 'includes tag penalty');
}

console.log('\nscoreTmMatch — 101% context');
{
    const entry = {
        origin: 'Main',
        source: 'Repeat',
        prevSource: 'Before A',
        nextSource: 'After A'
    };
    const context = { prevSource: 'Before A', nextSource: 'After A' };
    const wrongContext = { prevSource: 'Before B', nextSource: 'After B' };
    assertEqual(scoreTmMatch(entry, 'Repeat', { context }), 101, 'full context → 101%');
    assertEqual(scoreTmMatch(entry, 'Repeat', { context: wrongContext }), 100, 'wrong context stays 100%');
    assertEqual(scoreTmMatch(entry, 'Repeat'), 100, 'legacy row without context option stays 100%');
}

console.log('\nscoreTmMatch — neighbor whitespace is exact (no trim)');
{
    const entry = {
        origin: 'Main',
        source: 'Repeat',
        prevSource: 'Before',
        nextSource: 'After'
    };
    assertEqual(
        scoreTmMatch(entry, 'Repeat', {
            context: { prevSource: 'Before ', nextSource: 'After' }
        }),
        100,
        'trailing space on prev → 100% not 101%'
    );
    assertEqual(
        scoreTmMatch(entry, 'Repeat', {
            context: { prevSource: 'Before', nextSource: ' After' }
        }),
        100,
        'leading space on next → 100% not 101%'
    );
    assertEqual(
        scoreTmMatch(entry, 'Repeat', {
            context: { prevSource: 'Before\n', nextSource: 'After' }
        }),
        100,
        'newline on prev → 100% not 101%'
    );
}

console.log('\nscoreTmMatch — empty-empty neighbors can yield 101%');
{
    const entry = {
        origin: 'Main',
        source: 'Only',
        prevSource: '',
        nextSource: ''
    };
    assertEqual(
        scoreTmMatch(entry, 'Only', { context: { prevSource: '', nextSource: '' } }),
        101,
        'single-segment empty neighbors → 101% when context passed'
    );
    assertEqual(
        scoreTmMatch(
            { origin: 'Main', source: 'Only', prevSource: '', nextSource: '' },
            'Only',
            { context: { prevSource: 'HasPrev', nextSource: '' } }
        ),
        100,
        'legacy empty context vs real prev stays 100%'
    );
}

console.log('\nrankTmMatches — two Main TUs same source different context');
{
    const entries = [
        {
            id: 10,
            origin: 'Main',
            source: 'Repeat',
            target: 'A',
            prevSource: 'Before A',
            nextSource: 'After A',
            langPair: EN_ES_PAIR
        },
        {
            id: 11,
            origin: 'Main',
            source: 'Repeat',
            target: 'B',
            prevSource: 'Before B',
            nextSource: 'After B',
            langPair: EN_ES_PAIR
        }
    ];
    const atA = rankTmMatches(entries, 'Repeat', EN_ES, {
        context: { prevSource: 'Before A', nextSource: 'After A' }
    });
    assertEqual(atA[0].id, 10, 'matching context TU ranks first');
    assertEqual(atA[0].score, 101, 'matching context → 101%');
    assertEqual(atA[1].id, 11, 'other context TU second');
    assertEqual(atA[1].score, 100, 'non-matching neighbors stay 100%');
}

console.log('\nrankTmMatches — 101% beats 100% for repeated source');
{
    const entries = [
        {
            id: 1,
            origin: 'Main',
            source: 'Repeat',
            target: 'A',
            prevSource: '',
            nextSource: '',
            langPair: EN_ES_PAIR
        },
        {
            id: 2,
            origin: 'Main',
            source: 'Repeat',
            target: 'B',
            prevSource: 'Before',
            nextSource: 'After',
            langPair: EN_ES_PAIR
        }
    ];
    const context = { prevSource: 'Before', nextSource: 'After' };
    const matches = rankTmMatches(entries, 'Repeat', EN_ES, { context });
    assertEqual(matches[0].id, 2, '101% context match ranks first');
    assertEqual(matches[0].score, 101, 'context match score');
    assertEqual(matches[1].score, 100, 'legacy 100% second');
}

console.log('\nrankTmMatches — partial context stays 100%');
{
    const entries = [
        {
            id: 1,
            origin: 'Main',
            source: 'Repeat',
            target: 'A',
            prevSource: 'Before',
            nextSource: 'After',
            langPair: EN_ES_PAIR
        }
    ];
    const partialContext = { prevSource: 'Before', nextSource: 'Wrong' };
    const matches = rankTmMatches(entries, 'Repeat', EN_ES, { context: partialContext });
    assertEqual(matches[0].score, 100, 'only prev matches → 100% not 101%');

    const nextOnly = rankTmMatches(entries, 'Repeat', EN_ES, {
        context: { prevSource: 'Wrong', nextSource: 'After' }
    });
    assertEqual(nextOnly[0].score, 100, 'only next matches → 100% not 101%');
}

// Mirrors src/ui/tmPanel.js getMatchCssClass / label thresholds (pure; avoid UI shell import).
function matchCssClassForScore(score) {
    const s = Number(score);
    if (s >= 101) return 'match-101';
    if (s >= 100) return 'match-100';
    if (s >= 95) return 'match-95';
    if (s >= 75) return 'match-75';
    if (s >= 50) return 'match-50';
    return 'match-new';
}

console.log('\nTM match badge thresholds (tmPanel contract)');
{
    assertEqual(matchCssClassForScore(101), 'match-101', '101 → match-101');
    assertEqual(matchCssClassForScore(102), 'match-101', '>=101 → match-101');
    assertEqual(matchCssClassForScore(100), 'match-100', '100 → match-100');
    assertEqual(matchCssClassForScore(99), 'match-95', '99 → high fuzzy band');
    assertEqual(matchCssClassForScore(94), 'match-75', '94 → fuzzy band');
    assertEqual(matchCssClassForScore(49), 'match-new', 'below 50 → new');
}

console.log('\nrankTmMatches — tag-aligned ranks above higher text match with wrong tags');
{
    const segment = 'Save <b>document</b> now.';
    const entries = [
        { id: 1, origin: 'Main', source: 'Save <b>document</b> now.', target: 'A', langPair: EN_ES_PAIR },
        { id: 2, origin: 'Main', source: 'Save document now.', target: 'B', langPair: EN_ES_PAIR }
    ];
    const matches = rankTmMatches(entries, segment, EN_ES, { tagProfile: OFFICE_TAG_PROFILE });
    assertEqual(matches[0].id, 1, 'tag-aligned exact ranks first');
    assert(matches[0].score >= matches[1].score, 'aligned score >= plain-text fuzzy');
}

console.log('\nrankTmMatches');
{
    const entries = [
        { id: 1, origin: 'Main', source: 'Hello', target: 'Hola', langPair: EN_ES_PAIR },
        { id: 2, origin: 'ref.tmx', source: 'Hello', target: 'Hallo', langPair: EN_ES_PAIR },
        { id: 3, origin: 'Main', source: 'Hello', target: 'Bonjour', langPair: 'en-US|fr-FR' }
    ];
    const matches = rankTmMatches(entries, 'Hello', EN_ES);
    assertEqual(matches.length, 2, 'wrong lang excluded');
    assertEqual(matches[0].origin, 'Main', 'Main ranks above Reference at equal source');
    assertEqual(matches[0].score, 100, 'Main exact score');
    assertEqual(matches[1].score, 100 - REFERENCE_TM_PENALTY, 'Reference penalized score');
}

console.log('\nrankTmMatches — Main 98% beats Reference 100% after penalty');
{
    const segment = 'a'.repeat(50);
    const entries = [
        { id: 1, origin: 'Main', source: 'a'.repeat(49) + 'b', target: 'main', langPair: EN_ES_PAIR },
        { id: 2, origin: 'ref.tmx', source: segment, target: 'ref', langPair: EN_ES_PAIR }
    ];
    const matches = rankTmMatches(entries, segment, EN_ES);
    assertEqual(matches[0].origin, 'Main', 'Main fuzzy beats Reference exact after penalty');
    assert(matches[0].score >= 98, 'Main score ~98%');
    assertEqual(matches[1].score, 100 - REFERENCE_TM_PENALTY, 'Reference exact penalized to 95%');
}

console.log('\njoinSegmentTranslations');
{
    assertEqual(
        joinSegmentTranslations([
            { original: 'Duración: ', translation: 'Duration:' },
            { original: '35 minutos.', translation: '35 minutes.' }
        ]),
        'Duration: 35 minutes.',
        'colon-split targets join with source suffix'
    );
}

console.log('\ngetBlockTranslationPair');
{
    const blocks = [
        {
            msgid: 'Full source',
            sentenceSegments: [{ original: 'Full source', translation: 'Full target' }]
        },
        {
            sentenceSegments: [
                { original: 'Part A: ', translation: 'Parte A:' },
                { original: 'Part B.', translation: 'Parte B.' }
            ]
        }
    ];
    const first = getBlockTranslationPair(blocks, 0);
    assertEqual(first.source, 'Full source', 'msgid source');
    assertEqual(first.target, 'Full target', 'single-segment target');

    const second = getBlockTranslationPair(blocks, 1);
    assertEqual(second.source, 'Part A: Part B.', 'joined sub-segment source');
    assertEqual(second.target, 'Parte A: Parte B.', 'joined sub-segment target');
}

console.log('\nbuildBlockLevelTmRows');
{
    const blocks = [
        {
            sentenceSegments: [
                { original: 'Part A: ', translation: 'Parte A:' },
                { original: 'Part B.', translation: 'Parte B.' }
            ]
        }
    ];
    const allValidated = [
        { blockId: 0, sentenceIndex: 0, validated: true, target: 'Parte A:' },
        { blockId: 0, sentenceIndex: 1, validated: true, target: 'Parte B.' }
    ];
    const partial = [
        { blockId: 0, sentenceIndex: 0, validated: true, target: 'Parte A:' },
        { blockId: 0, sentenceIndex: 1, validated: false, target: 'Parte B.' }
    ];
    const singleSeg = [
        { blockId: 0, sentenceIndex: 0, validated: true, target: 'Solo.' }
    ];

    const blockRows = buildBlockLevelTmRows(blocks, allValidated, EN_ES_PAIR);
    assertEqual(blockRows.length, 1, 'fully validated multi-segment block');
    assertEqual(blockRows[0].source, 'Part A: Part B.', 'block source joined');
    assertEqual(blockRows[0].target, 'Parte A: Parte B.', 'block target joined');

    assertEqual(buildBlockLevelTmRows(blocks, partial, EN_ES_PAIR).length, 0, 'partial block skipped');
    assertEqual(buildBlockLevelTmRows(blocks, singleSeg, EN_ES_PAIR).length, 0, 'single-segment skipped');
}

console.log('\nmergeTmRowsForExport');
{
    const fragments = [
        { source: 'Part A: ', target: 'a', origin: 'Main', langPair: EN_ES_PAIR },
        { source: 'Part B.', target: 'b', origin: 'Main', langPair: EN_ES_PAIR }
    ];
    const block = [
        { source: 'Part A: Part B.', target: 'ab', origin: 'Main', langPair: EN_ES_PAIR }
    ];
    const merged = mergeTmRowsForExport(fragments, block);
    assertEqual(merged.length, 3, 'fragments and block all kept when sources differ');

    const dup = mergeTmRowsForExport(
        [{ source: 'Same', target: 'ref', origin: 'ref.tmx', langPair: EN_ES_PAIR }],
        [{ source: 'Same', target: 'main', origin: 'Main', langPair: EN_ES_PAIR }]
    );
    assertEqual(dup[0].origin, 'Main', 'Main wins dedupe');
    assertEqual(dup[0].target, 'main', 'Main target kept');

    const sameSourceDiffContext = mergeTmRowsForExport(
        [
            {
                source: 'Repeat',
                target: 'a',
                prevSource: 'Before A',
                nextSource: 'After A',
                origin: 'Main',
                langPair: EN_ES_PAIR
            },
            {
                source: 'Repeat',
                target: 'b',
                prevSource: 'Before B',
                nextSource: 'After B',
                origin: 'Main',
                langPair: EN_ES_PAIR
            }
        ],
        []
    );
    assertEqual(sameSourceDiffContext.length, 2, 'same source different context both kept');
}

console.log('\ngenerateTmxXml');
{
    const xml = generateTmxXml([
        { source: 'Hello', target: 'Hola', langPair: EN_ES_PAIR, origin: 'Main' }
    ]);
    assert(xml?.includes('version="1.4"'), 'TMX 1.4b root version');
    assert(xml?.includes('datatype="plaintext"'), 'plaintext datatype');
    assert(xml?.includes('creationdate='), 'creationdate header');
    assert(xml?.includes('creationid="AlgoLoc"'), 'TMX tuv creationid branding');
    assert(xml?.includes('<seg>Hello</seg>'), 'source seg');
    assert(xml?.includes('<seg>Hola</seg>'), 'target seg');
}

console.log('\nTMX context round-trip');
{
    const rows = [
        {
            source: 'Repeat',
            target: 'Primera',
            prevSource: 'Before A',
            nextSource: 'After A',
            langPair: EN_ES_PAIR,
            origin: 'Main'
        }
    ];
    const xml = generateTmxXml(rows);
    assert(xml?.includes('type="x-context-pre"'), 'exports x-context-pre prop');
    assert(xml?.includes('type="x-context-post"'), 'exports x-context-post prop');
    assert(xml?.includes('Before A'), 'prev context in XML');
    assert(xml?.includes('After A'), 'next context in XML');

    const parsed = parseTmxToRows(xml);
    assertEqual(parsed.rows.length, 1, 'one TU parsed');
    assertEqual(parsed.rows[0].prevSource, 'Before A', 'prev context imported');
    assertEqual(parsed.rows[0].nextSource, 'After A', 'next context imported');
    assertEqual(parsed.rows[0].source, 'Repeat', 'source preserved');
    assertEqual(parsed.rows[0].target, 'Primera', 'target preserved');
}

console.log('\nparseTmxToRows — tolerant context prop aliases');
{
    const tmx = `<?xml version="1.0" encoding="UTF-8"?>
<tmx version="1.4">
  <header srclang="en-US" adminlang="en-US" o-tmf="AlgoLoc" datatype="plaintext"></header>
  <body>
    <tu>
      <prop type="x-TM-previous-original">Prev alias</prop>
      <prop type="x-TM-next-original">Next alias</prop>
      <tuv xml:lang="en-US"><seg>Alias test</seg></tuv>
      <tuv xml:lang="es-ES"><seg>Prueba</seg></tuv>
    </tu>
  </body>
</tmx>`;
    const { rows } = parseTmxToRows(tmx);
    assertEqual(rows[0].prevSource, 'Prev alias', 'x-TM-previous-original alias');
    assertEqual(rows[0].nextSource, 'Next alias', 'x-TM-next-original alias');
}

console.log('\nTMX fixtures — AlgoLoc dialect + variants');
{
    const canonical = parseTmxToRows(tmxFixture('algoloc-canonical.tmx'));
    assertEqual(canonical.rows.length, 2, 'canonical has two TUs');
    assertEqual(canonical.sourceLang, 'en-US', 'canonical source lang from first tuv');
    assertEqual(canonical.targetLang, 'es-ES', 'canonical target lang from second tuv');
    assertEqual(canonical.rows[0].prevSource, 'Intro', 'canonical prev context');
    assertEqual(canonical.rows[0].nextSource, 'Outro', 'canonical next context');
    assertEqual(canonical.rows[1].prevSource, '', 'second TU empty prev');
    assertEqual(canonical.rows[1].nextSource, '', 'second TU empty next');

    const roundTrip = parseTmxToRows(
        generateTmxXml([
            {
                source: 'Hello world',
                target: 'Hola mundo',
                prevSource: 'Intro',
                nextSource: 'Outro',
                langPair: EN_ES_PAIR,
                origin: 'Main'
            }
        ])
    );
    assertEqual(roundTrip.rows[0].source, 'Hello world', 'generate→parse source');
    assertEqual(roundTrip.rows[0].prevSource, 'Intro', 'generate→parse context');

    const aliases = parseTmxToRows(tmxFixture('variant-trados-context-aliases.tmx'));
    assertEqual(aliases.rows[0].prevSource, 'Previous segment', 'fixture Trados prev alias');
    assertEqual(aliases.rows[0].nextSource, 'Next segment', 'fixture Trados next alias');

    const oasis = parseTmxToRows(tmxFixture('variant-oasis-sample-lite.tmx'));
    assertEqual(oasis.rows.length, 2, 'oasis lite keeps bilingual TUs');
    assertEqual(oasis.rows[0].source, 'data', 'oasis first source');
    assertEqual(oasis.rows[0].target, 'datos', 'oasis first target (ignores note/props)');
    assertEqual(oasis.rows[1].target, 'menú', 'oasis second target uses first two tuvs only');

    const order = parseTmxToRows(tmxFixture('variant-tuv-order-and-langs.tmx'));
    assertEqual(order.sourceLang, 'de-DE', 'tuv order: first tuv is source lang');
    assertEqual(order.targetLang, 'fr-FR', 'tuv order: second tuv is target lang');
    assertEqual(order.rows[0].source, 'Speichern', 'order source text');
    assertEqual(order.rows[0].target, 'Enregistrer', 'order target text');
}

console.log('\nparseTmxToRows — reject TBX and malformed');
{
    let tbxThrew = false;
    try {
        parseTmxToRows(`<?xml version="1.0"?><martif><termEntry><term>x</term></termEntry></martif>`);
    } catch (err) {
        tbxThrew = /TBX/i.test(String(err?.message || err));
    }
    assert(tbxThrew, 'TBX-shaped XML rejected');

    let badXmlThrew = false;
    try {
        parseTmxToRows('<tmx><not-closed>');
    } catch {
        badXmlThrew = true;
    }
    assert(badXmlThrew, 'malformed XML throws');

    const emptyBody = parseTmxToRows(`<?xml version="1.0"?><tmx version="1.4"><header srclang="en"></header><body></body></tmx>`);
    assertEqual(emptyBody.rows.length, 0, 'empty body yields zero rows');
}

console.log('\nsearchTmEntries concordance');
{
    const entries = [
        {
            id: 1,
            origin: 'Main',
            source: '<b>Duración de la ponencia: </b>',
            target: '<b>Length of the talk: </b>',
            langPair: EN_ES_PAIR
        },
        {
            id: 2,
            origin: 'Main',
            source: 'Unrelated',
            target: 'Otro',
            langPair: EN_ES_PAIR
        }
    ];
    const hits = searchTmEntries(entries, 'duración', EN_ES, { tagProfile: HTML_TAG_PROFILE });
    assertEqual(hits.length, 1, 'finds tagged unit by word');
    assertEqual(hits[0].id, 1, 'returns the containing unit');
    assert(hits[0].concordance === true, 'marks concordance (not a fake fuzzy %)');
    assert(hits[0].score == null, 'does not attach a segment-similarity score');

    const stripped = stripInlineTags('<b>Duración de la ponencia: </b>', HTML_TAG_PROFILE);
    assert(stripped.includes('Duración'), 'stripInlineTags keeps the word');
    assert(!stripped.includes('<b>'), 'stripInlineTags drops tags');
}

console.log(`\n${'─'.repeat(40)}`);
console.log(`TM store tests: ${passed}/${passed + failed} passed${failed ? `, ${failed} FAILED` : ''}`);

if (failed > 0) {
    process.exit(1);
}
