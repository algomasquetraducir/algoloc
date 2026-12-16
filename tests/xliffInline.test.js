// tests/xliffInline.test.js
// XLIFF inline serialize/deserialize and source-tag table (Phase B).

import { JSDOM } from 'jsdom';
import {
    serializeXliffInlineContent,
    buildXliffSourceTagTable,
    inlineCanonicalToXml,
    deserializeXliffInlineFragment,
    isWellFormedXliffInline,
    XLIFF_NS
} from '../src/core/tags/xliffInline.js';
import { parseXliffBase, reconstructXliffBase } from '../src/core/parsers/_xliffBase.js';

const dom = new JSDOM('<!DOCTYPE html><html><body></body></html>');
global.document = dom.window.document;
global.Node = dom.window.Node;
global.DOMParser = dom.window.DOMParser;
global.XMLSerializer = dom.window.XMLSerializer;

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

function parseSourceInner(xmlFragment) {
    const doc = new DOMParser().parseFromString(
        `<xliff xmlns="${XLIFF_NS}"><file><body><trans-unit><source>${xmlFragment}</source></trans-unit></body></file></xliff>`,
        'application/xml'
    );
    return doc.getElementsByTagNameNS(XLIFF_NS, 'source')[0];
}

console.log('\nserializeXliffInlineContent — ph + g');
{
    const sourceEl = parseSourceInner('Click <g id="1" ctype="x-html">here</g> to <ph id="2"/> continue.');
    const canonical = serializeXliffInlineContent(sourceEl, XLIFF_NS);
    assertEqual(
        canonical,
        'Click <g id="1" ctype="x-html">here</g> to <ph id="2"/> continue.',
        'inline elements preserved in order'
    );
}

console.log('\nbuildXliffSourceTagTable — exact attribute clone');
{
    const sourceEl = parseSourceInner('Text <ph id="2" ctype="x-html" equiv-text="*"/> end.');
    const table = buildXliffSourceTagTable(sourceEl, XLIFF_NS);
    assertEqual(table['2']?.selfClosing, '<ph id="2" ctype="x-html" equiv-text="*"/>', 'ph attrs exact');
}

console.log('\nbuildXliffSourceTagTable — paired g');
{
    const sourceEl = parseSourceInner('<g id="5" ctype="bold">word</g>');
    const table = buildXliffSourceTagTable(sourceEl, XLIFF_NS);
    assertEqual(table['5']?.open, '<g id="5" ctype="bold">', 'g open exact');
    assertEqual(table['5']?.close, '</g>', 'g close exact');
}

console.log('\ninlineCanonicalToXml — escapes text, keeps tags');
{
    const xml = inlineCanonicalToXml('A & B <ph id="1"/> tail.');
    assertEqual(xml, 'A &amp; B <ph id="1"/> tail.', 'text escaped, tag verbatim');
}

console.log('\nisWellFormedXliffInline');
{
    assert(isWellFormedXliffInline('<g id="1">x</g>'), 'balanced g');
    assert(!isWellFormedXliffInline('<g id="1">x'), 'unclosed g');
    assert(isWellFormedXliffInline('plain'), 'plain text');
}

console.log('\ndeserializeXliffInlineFragment round-trip');
{
    const canonical = 'Go <g id="1">inside</g> now.';
    const fragment = deserializeXliffInlineFragment(document, XLIFF_NS, canonical);
    const wrapper = document.createElement('div');
    wrapper.appendChild(fragment);
    const roundTrip = serializeXliffInlineContent(
        parseSourceInner(wrapper.innerHTML).childNodes.length
            ? (() => {
                const doc = new DOMParser().parseFromString(
                    `<xliff xmlns="${XLIFF_NS}"><source>${wrapper.innerHTML}</source></xliff>`,
                    'application/xml'
                );
                return doc.getElementsByTagNameNS(XLIFF_NS, 'source')[0];
            })()
            : parseSourceInner(wrapper.innerHTML),
        XLIFF_NS
    );
    assertEqual(roundTrip, canonical, 'fragment serialize round-trip');
}

console.log('\nparseXliffBase + reconstructXliffBase — inline round-trip');
{
    const xliff = `<?xml version="1.0" encoding="UTF-8"?>
<xliff version="1.2" xmlns="${XLIFF_NS}">
  <file source-language="en" target-language="es" datatype="plaintext">
    <body>
      <trans-unit id="1">
        <source>Click <g id="1" ctype="x-html">here</g> to <ph id="2"/> continue.</source>
        <target>Click <g id="1" ctype="x-html">aquí</g> to <ph id="2"/> continue.</target>
      </trans-unit>
      <trans-unit id="2">
        <source>Plain only.</source>
        <target>Solo texto.</target>
      </trans-unit>
    </body>
  </file>
</xliff>`;

    const parsed = parseXliffBase(xliff);
    assertEqual(parsed.entries.length, 2, 'two entries');
    assert(
        parsed.entries[0].msgid.includes('<g id="1" ctype="x-html">'),
        'source keeps g opener with attrs'
    );
    assert(parsed.entries[0].msgid.includes('<ph id="2"/>'), 'source keeps ph');
    assertEqual(parsed.entries[0].xliffSourceTagTable['1']?.open, '<g id="1" ctype="x-html">', 'source tag table g');
    assertEqual(parsed.entries[0].xliffSourceTagTable['2']?.selfClosing, '<ph id="2"/>', 'source tag table ph');

    const out = reconstructXliffBase(parsed.entries, parsed.sourceLang, parsed.targetLang);
    assert(out.includes('<g id="1" ctype="x-html">'), 'reconstruct embeds g in source');
    assert(out.includes('<ph id="2"/>'), 'reconstruct embeds ph');
    assert(out.includes('aquí</g>'), 'reconstruct target inner text');

    const reparsed = parseXliffBase(out);
    assertEqual(reparsed.entries[0].msgid, parsed.entries[0].msgid, 'source round-trip exact');
    assertEqual(
        reparsed.entries[0].sentenceSegments[0].translation,
        parsed.entries[0].sentenceSegments[0].translation,
        'target round-trip exact'
    );
    assertEqual(reparsed.entries[1].msgid, 'Plain only.', 'plain entry unchanged');
}

console.log('\nnested g tags');
{
    const sourceEl = parseSourceInner('<g id="1">outer <g id="2">inner</g></g>');
    const canonical = serializeXliffInlineContent(sourceEl, XLIFF_NS);
    assertEqual(canonical, '<g id="1">outer <g id="2">inner</g></g>', 'nested g canonical');
    assert(isWellFormedXliffInline(canonical), 'nested g well-formed');
}

console.log(`\n${'─'.repeat(40)}`);
console.log(`XLIFF inline tests: ${passed}/${passed + failed} passed${failed ? `, ${failed} FAILED` : ''}`);

if (failed > 0) {
    process.exit(1);
}
