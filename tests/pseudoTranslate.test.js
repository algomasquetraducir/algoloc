// tests/pseudoTranslate.test.js
// Tests for tag- and printf-safe pseudo-translation and non-mutating block cloning.

import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';

const dom = new JSDOM('<!doctype html><html><body></body></html>');
globalThis.DOMParser = dom.window.DOMParser;
globalThis.XMLSerializer = dom.window.XMLSerializer;
globalThis.Node = dom.window.Node;

import {
    pseudoTranslateText,
    buildPseudoTranslatedBlocks,
    buildPseudoExportFilename
} from '../src/core/pseudoTranslate.js';
import { getTagProfileForFormat } from '../src/core/tags/tagProfiles.js';
import { reconstructPo } from '../src/core/parsers/po.js';
import { reconstructJson } from '../src/core/parsers/json.js';
import { reconstructXliff } from '../src/core/parsers/xliff.js';
import { parseHtmlProject, reconstructHtml } from '../src/core/parsers/html.js';

let passed = 0;
function test(name, fn) {
    return Promise.resolve()
        .then(fn)
        .then(() => {
            passed += 1;
            console.log(`  PASS  ${name}`);
        });
}

console.log('pseudoTranslate.test.js');

await test('transforms ASCII letters to accented Latin, expands ~30%, and wraps in brackets', () => {
    const source = 'Save your project changes';
    const noExpandNoBrackets = pseudoTranslateText(source, { expand: false, brackets: false });
    assert.notEqual(noExpandNoBrackets, source);
    assert.ok(!noExpandNoBrackets.startsWith('['));
    assert.equal(noExpandNoBrackets.length, source.length);

    const expanded = pseudoTranslateText(source, { expand: true, brackets: false });
    const letterCount = source.replace(/[^A-Za-z]/g, '').length;
    const delta = expanded.length - source.length;
    assert.ok(delta >= Math.round(letterCount * 0.2), `Expected >=20% growth, got ${delta} for ${letterCount}`);
    assert.ok(delta <= Math.round(letterCount * 0.4), `Expected <=40% growth, got ${delta} for ${letterCount}`);

    const bracketed = pseudoTranslateText(source, { expand: true, brackets: true });
    assert.ok(bracketed.startsWith('[') && bracketed.endsWith(']'));
});

await test('preserves PO placeholders, printf tokens, named vars, and leading/trailing whitespace', () => {
    const poProfile = getTagProfileForFormat('po');
    const source = '  Hello {name}, you have %1$s items from %(sender)s (%d)!  ';
    const out = pseudoTranslateText(source, { profile: poProfile, expand: true, brackets: true });
    assert.ok(out.startsWith('  [') && out.endsWith(']  '));
    assert.ok(out.includes('{name}'));
    assert.ok(out.includes('%1$s'));
    assert.ok(out.includes('%(sender)s'));
    assert.ok(out.includes('%d'));
});

await test('preserves HTML tags, entities, and escape sequences', () => {
    const htmlProfile = getTagProfileForFormat('html');
    const source = 'Click <a href="https://example.com" title="Go">here</a>&nbsp;&amp;&nbsp;done\\n';
    const out = pseudoTranslateText(source, { profile: htmlProfile, expand: true, brackets: true });
    assert.ok(out.includes('<a href="https://example.com" title="Go">'));
    assert.ok(out.includes('</a>'));
    assert.ok(out.includes('&nbsp;'));
    assert.ok(out.includes('&amp;'));
    assert.ok(out.includes('\\n'));
});

await test('preserves XLIFF inline tags and Office formatting tags', () => {
    const xliffProfile = getTagProfileForFormat('xliff');
    const xliffSrc = 'Open <g id="1">Settings</g> and press <x id="2"/>.';
    const xliffOut = pseudoTranslateText(xliffSrc, { profile: xliffProfile, expand: true, brackets: true });
    assert.ok(xliffOut.includes('<g id="1">'));
    assert.ok(xliffOut.includes('</g>'));
    assert.ok(xliffOut.includes('<x id="2"/>'));

    const officeProfile = getTagProfileForFormat('docx');
    const officeSrc = 'Use <b>bold</b> and <i>italic</i> text.';
    const officeOut = pseudoTranslateText(officeSrc, { profile: officeProfile, expand: true, brackets: true });
    assert.ok(officeOut.includes('<b>'));
    assert.ok(officeOut.includes('</b>'));
    assert.ok(officeOut.includes('<i>'));
    assert.ok(officeOut.includes('</i>'));
});

await test('preserves spreadsheet double-brace placeholders', () => {
    const sheetProfile = getTagProfileForFormat('xlsx');
    const out = pseudoTranslateText('Score: {{points}} / {max}', {
        profile: sheetProfile,
        expand: true,
        brackets: true
    });
    assert.ok(out.includes('{{points}}'));
    assert.ok(out.includes('{max}'));
});

await test('empty and whitespace-only strings pass through unchanged', () => {
    assert.equal(pseudoTranslateText(''), '');
    assert.equal(pseudoTranslateText('   '), '   ');
});

await test('buildPseudoTranslatedBlocks does not mutate original blocks or segments', () => {
    const original = [
        {
            msgid: 'Save changes',
            msgstr: 'Guardar cambios',
            sentenceSegments: [
                { original: 'Save changes', translation: 'Guardar cambios', isTranslated: true }
            ]
        },
        {
            msgid: '%d file',
            msgid_plural: '%d files',
            msgstrPlural: ['%d archivo', '%d archivos'],
            sentenceSegments: [
                { original: '%d file', translation: '%d archivo', isTranslated: true }
            ]
        }
    ];
    const snapshot = JSON.stringify(original);
    const pseudo = buildPseudoTranslatedBlocks(original, {
        profile: getTagProfileForFormat('po'),
        expand: true,
        brackets: true
    });

    assert.equal(JSON.stringify(original), snapshot, 'Original documentBlocks must remain untouched');
    assert.ok(pseudo[0].sentenceSegments[0].translation.startsWith('['));
    assert.ok(pseudo[1].msgstrPlural[0].includes('%d'));
    assert.ok(pseudo[1].msgstrPlural[1].includes('%d'));

    const poOut = reconstructPo(pseudo);
    assert.ok(poOut.includes('msgstr "['));
    assert.ok(poOut.includes('%d'));
});

await test('reconstructJson and reconstructXliff work cleanly on pseudo blocks', () => {
    const jsonBlocks = [
        {
            msgctxt: 'welcome',
            msgid: 'Welcome {user}',
            msgstr: 'Hola {user}',
            sentenceSegments: [{ original: 'Welcome {user}', translation: 'Hola {user}', isTranslated: true }]
        }
    ];
    const pseudoJson = buildPseudoTranslatedBlocks(jsonBlocks, { profile: getTagProfileForFormat('json') });
    const parsedJson = JSON.parse(reconstructJson(pseudoJson));
    assert.ok(parsedJson.welcome.startsWith('['));
    assert.ok(parsedJson.welcome.includes('{user}'));
    assert.equal(jsonBlocks[0].msgstr, 'Hola {user}');

    const xliffXml = '<?xml version="1.0"?><xliff version="1.2"><body><trans-unit id="1"><source>Hello %s</source><target>Hola %s</target></trans-unit></body></xliff>';
    const xliffBlocks = [
        {
            id: '1',
            msgid: 'Hello %s',
            msgstr: 'Hola %s',
            sentenceSegments: [{ original: 'Hello %s', translation: 'Hola %s', isTranslated: true }]
        }
    ];
    const pseudoXliff = buildPseudoTranslatedBlocks(xliffBlocks, { profile: getTagProfileForFormat('xliff') });
    const xmlOut = reconstructXliff(pseudoXliff, 'en', 'es', xliffXml);
    assert.ok(xmlOut.includes('%s'));
    assert.ok(xmlOut.includes('<target>['));
    assert.equal(xliffBlocks[0].sentenceSegments[0].translation, 'Hola %s');
});

await test('fresh HTML re-parse reconstruction leaves original htmlDoc untouched', () => {
    const rawHtml = '<html><body><p>Hello <b>world</b></p></body></html>';
    const live = parseHtmlProject(rawHtml);
    const liveBefore = live.doc.body.innerHTML;
    const pseudoBlocks = buildPseudoTranslatedBlocks(live.entries, {
        profile: getTagProfileForFormat('html')
    });
    const fresh = parseHtmlProject(rawHtml);
    const out = reconstructHtml(pseudoBlocks, fresh.htmlNodeMap, fresh.doc);
    assert.ok(out.includes('<b>'));
    assert.ok(out.includes('['));
    assert.equal(live.doc.body.innerHTML, liveBefore, 'Live htmlDoc must remain untouched');
});

await test('buildPseudoExportFilename appends -pseudo before extension', () => {
    assert.equal(buildPseudoExportFilename('messages.po'), 'messages-pseudo.po');
    assert.equal(buildPseudoExportFilename('my.app.xliff'), 'my.app-pseudo.xliff');
    assert.equal(buildPseudoExportFilename('README'), 'README-pseudo');
    assert.equal(buildPseudoExportFilename('messages-pseudo.po'), 'messages-pseudo.po');
});

console.log(`\n${passed} passed`);
