// tests/glossaryInflection.test.js
// Conservative English plural/singular expansion for glossary matching.

import {
    isEnglishSourceLang,
    expandEnglishTermVariants,
    expandTermVariantsForMatching
} from '../src/core/glossaryInflection.js';
import { findTermSpansInSource } from '../src/core/glossaryMatch.js';
import { buildLangPair } from '../src/core/tmStore.js';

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

function assertSetEqual(actual, expected, message) {
    const a = [...new Set(actual)].sort();
    const e = [...new Set(expected)].sort();
    assertEqual(JSON.stringify(a), JSON.stringify(e), message);
}

const EN_US = 'en-US';
const ES_ES = 'es-ES';
const EN_ES_PAIR = buildLangPair(EN_US, ES_ES);

function entry(term, target) {
    return { id: 1, term, target, langPair: EN_ES_PAIR, origin: 'Main' };
}

console.log('\nisEnglishSourceLang');
{
    assert(isEnglishSourceLang('en-US'), 'en-US');
    assert(isEnglishSourceLang('en-GB'), 'en-GB');
    assert(isEnglishSourceLang('en'), 'en');
    assert(!isEnglishSourceLang('es-ES'), 'es-ES excluded');
    assert(!isEnglishSourceLang(''), 'empty excluded');
}

console.log('\nexpandEnglishTermVariants — plural generation');
{
    assertSetEqual(expandEnglishTermVariants('scroll'), ['scroll', 'scrolls'], 'scroll + scrolls');
    assertSetEqual(expandEnglishTermVariants('bench'), ['bench', 'benches'], 'bench + benches');
    assertSetEqual(expandEnglishTermVariants('story'), ['stories', 'story'], 'consonant + y');
    assertSetEqual(expandEnglishTermVariants('box'), ['box', 'boxes'], 'box + boxes');
    assertSetEqual(expandEnglishTermVariants('church'), ['church', 'churches'], 'ch + es');
    assertSetEqual(expandEnglishTermVariants('bus'), ['bus', 'buses'], 'bus + buses');
}

console.log('\nexpandEnglishTermVariants — singular generation');
{
    assertSetEqual(expandEnglishTermVariants('scrolls'), ['scroll', 'scrolls'], 'scrolls + scroll');
    assertSetEqual(expandEnglishTermVariants('benches'), ['bench', 'benches'], 'benches + bench');
    assertSetEqual(expandEnglishTermVariants('stories'), ['stories', 'story'], 'ies → y');
    assertSetEqual(expandEnglishTermVariants('boxes'), ['box', 'boxes'], 'boxes + box');
}

console.log('\nexpandEnglishTermVariants — conservative guards');
{
    assertSetEqual(expandEnglishTermVariants('news'), ['news'], 'uncountable news');
    assertSetEqual(expandEnglishTermVariants('scrolling'), ['scrolling'], 'no -ing expansion');
    assertSetEqual(expandEnglishTermVariants('scrollable'), ['scrollable'], 'no scrollable stem');
    assertSetEqual(expandEnglishTermVariants('bench press'), ['bench press'], 'multi-word skipped');
    assertSetEqual(expandEnglishTermVariants('ab'), ['ab'], 'too short');
    assertSetEqual(expandTermVariantsForMatching('scroll', ES_ES), ['scroll'], 'no inflection for Spanish');
}

console.log('\nfindTermSpansInSource — English inflection integration');
{
    const entries = [entry('scroll', 'pergamino')];
    const enOpts = { sourceLang: EN_US };

    const pluralHit = findTermSpansInSource(entries, 'Pick up the scrolls.', enOpts);
    assertEqual(pluralHit.length, 1, 'scroll term matches scrolls in source');
    assertEqual(pluralHit[0].matchedText, 'scrolls', 'preserves source plural surface');

    const singularHit = findTermSpansInSource([entry('scrolls', 'pergaminos')], 'Take this scroll.', enOpts);
    assertEqual(singularHit.length, 1, 'scrolls term matches scroll in source');
    assertEqual(singularHit[0].matchedText, 'scroll', 'preserves source singular surface');

    const noGerund = findTermSpansInSource(entries, 'Scrolling is fun.', enOpts);
    assertEqual(noGerund.length, 0, 'scrolling still excluded');

    const noSubstring = findTermSpansInSource(entries, 'The scrollable menu opens.', enOpts);
    assertEqual(noSubstring.length, 0, 'scrollable still excluded');

    const noSpanish = findTermSpansInSource(entries, 'Pick up the scrolls.', { sourceLang: ES_ES });
    assertEqual(noSpanish.length, 0, 'no English inflection on es-ES source');
}

console.log('\nfindTermSpansInSource — overlap with inflected terms');
{
    const entries = [
        entry('bench press', 'press de banca'),
        entry('bench', 'banco')
    ];
    const spans = findTermSpansInSource(entries, 'Two benches nearby.', { sourceLang: EN_US });
    assertEqual(spans.length, 1, 'bench matches benches');
    assertEqual(spans[0].matchedText, 'benches', 'inflected surface highlighted');
}

console.log(`\n${'─'.repeat(40)}`);
console.log(`glossaryInflection: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
