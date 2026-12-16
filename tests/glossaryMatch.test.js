// tests/glossaryMatch.test.js
// Glossary span resolution and source highlight HTML composition.

import {
    findTermOccurrences,
    resolveNonOverlappingSpans,
    findTermSpansInSource,
    renderSourceWithGlossaryHighlights
} from '../src/core/glossaryMatch.js';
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

const EN_ES_PAIR = buildLangPair('en-US', 'es-ES');

function entry(term, target, extra = {}) {
    return {
        id: extra.id ?? term.length,
        term,
        target,
        pos: extra.pos || '',
        definition: extra.definition || '',
        notes: extra.notes || '',
        langPair: EN_ES_PAIR,
        origin: extra.origin || 'Main'
    };
}

console.log('\nfindTermSpansInSource — single term');
{
    const entries = [entry('scroll', 'pergamino')];
    const spans = findTermSpansInSource(entries, 'Take this scroll across the island.');
    assertEqual(spans.length, 1, 'one span');
    assertEqual(spans[0].start, 10, 'start offset');
    assertEqual(spans[0].end, 16, 'end offset');
    assertEqual(spans[0].matchedText, 'scroll', 'matched text');
}

console.log('\nfindTermSpansInSource — overlap longest wins');
{
    const entries = [
        entry('bench press', 'press de banca'),
        entry('bench', 'banco'),
        entry('press', 'prensa')
    ];
    const spans = findTermSpansInSource(entries, 'Do a bench press today.');
    assertEqual(spans.length, 1, 'compound only in overlap zone');
    assertEqual(spans[0].matchedText, 'bench press', 'longest match');
    assertEqual(spans[0].start, 5, 'compound start');
}

console.log('\nfindTermSpansInSource — non-overlapping multiple');
{
    const entries = [
        entry('bench press', 'press de banca'),
        entry('press', 'prensa')
    ];
    const spans = findTermSpansInSource(entries, 'press the bench press');
    assertEqual(spans.length, 2, 'two spans');
    assertEqual(spans[0].matchedText, 'press', 'first press');
    assertEqual(spans[0].start, 0, 'first at start');
    assertEqual(spans[1].matchedText, 'bench press', 'compound later');
}

console.log('\nfindTermSpansInSource — word boundary');
{
    const entries = [entry('scroll', 'pergamino')];
    const spans = findTermSpansInSource(entries, 'Scrolling is fun.');
    assertEqual(spans.length, 0, 'no substring match');
}

console.log('\nfindTermSpansInSource — case insensitive');
{
    const entries = [entry('scroll', 'pergamino')];
    const spans = findTermSpansInSource(entries, 'Take the Scroll now.');
    assertEqual(spans.length, 1, 'case-insensitive hit');
    assertEqual(spans[0].matchedText, 'Scroll', 'preserves source casing');
}

console.log('\nfindTermSpansInSource — hyphenated term');
{
    const entries = [entry('bench-press', 'press de banca')];
    const spans = findTermSpansInSource(entries, 'Try the bench-press station.');
    assertEqual(spans.length, 1, 'hyphenated term matches');
    assertEqual(spans[0].matchedText, 'bench-press', 'hyphenated literal');
}

console.log('\nfindTermSpansInSource — empty source');
{
    const entries = [entry('scroll', 'pergamino')];
    assertEqual(findTermSpansInSource(entries, '').length, 0, 'empty string');
    assertEqual(findTermSpansInSource(entries, '   ').length, 0, 'whitespace only');
}

console.log('\nfindTermSpansInSource — duplicate term twice');
{
    const entries = [entry('scroll', 'pergamino')];
    const spans = findTermSpansInSource(entries, 'scroll the scroll');
    assertEqual(spans.length, 2, 'two occurrences');
    assertEqual(spans[0].start, 0, 'first occurrence');
    assertEqual(spans[1].start, 11, 'second occurrence');
}

console.log('\nresolveNonOverlappingSpans — greedy scan');
{
    const occurrences = findTermOccurrences(
        [entry('bench press', 'a'), entry('bench', 'b'), entry('press', 'c')],
        'bench press'
    );
    const resolved = resolveNonOverlappingSpans(occurrences, 'bench press'.length);
    assertEqual(resolved.length, 1, 'one resolved span');
    assertEqual(resolved[0].matchedText, 'bench press', 'longest at position 0');
}

console.log('\nrenderSourceWithGlossaryHighlights — basic mark');
{
    const entries = [entry('scroll', 'pergamino', { id: 7 })];
    const spans = findTermSpansInSource(entries, 'Take scroll.');
    const html = renderSourceWithGlossaryHighlights('Take scroll.', spans);
    assert(html.includes('class="glossary-term-hit"'), 'mark class present');
    assert(html.includes('data-glossary-id="7"'), 'glossary id on mark');
    assert(html.includes('data-insert-text="pergamino"'), 'insert text on mark');
    assert(html.includes('<mark'), 'mark element');
    assert(html.includes('scroll</mark>'), 'matched text inside mark');
}

console.log('\nrenderSourceWithGlossaryHighlights — tag in middle');
{
    const plain = 'Take {tag} scroll.';
    const entries = [entry('scroll', 'pergamino')];
    const spans = findTermSpansInSource(entries, plain);
    const html = renderSourceWithGlossaryHighlights(plain, spans);
    assert(html.includes('inline-var'), 'tag chip preserved');
    assert(html.includes('glossary-term-hit'), 'scroll highlighted in text run');
    assert(html.indexOf('inline-var') < html.indexOf('glossary-term-hit'), 'tag before highlight');
}

console.log('\nrenderSourceWithGlossaryHighlights — preserves source chip tooltip');
{
    const plain = 'Take {tag} scroll.';
    const entries = [entry('scroll', 'pergamino')];
    const spans = findTermSpansInSource(entries, plain);
    const html = renderSourceWithGlossaryHighlights(plain, spans, undefined, {
        chipTitle: 'Shortcut tip',
        chipAriaLabel: 'Source tag'
    });
    assert(html.includes('data-tooltip="Shortcut tip"'), 'chip tooltip preserved with glossary marks');
    assert(html.includes('aria-label="Source tag"'), 'chip aria preserved with glossary marks');
}

console.log('\nrenderSourceWithGlossaryHighlights — term split by tag (V1)');
{
    const plain = 'bench{tag}press';
    const entries = [entry('bench press', 'press de banca')];
    const spans = findTermSpansInSource(entries, plain);
    const html = renderSourceWithGlossaryHighlights(plain, spans);
    assertEqual(spans.length, 0, 'compound does not match across tag');
    assert(!html.includes('glossary-term-hit'), 'no highlight when term split by tag');
}

console.log(`\n${'─'.repeat(40)}`);
console.log(`glossaryMatch: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
