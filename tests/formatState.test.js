// tests/formatState.test.js
import { JSDOM } from 'jsdom';
import { setState, resetProjectState, getState } from '../src/core/state.js';
import {
    collectFormatState,
    applyFormatState,
    isCloneableFormatValue,
    FORMAT_STATE_KEYS
} from '../src/core/formatState.js';
import { parseHtmlProject } from '../src/core/parsers/html.js';

const dom = new JSDOM('<!DOCTYPE html><html><body></body></html>');
globalThis.window = dom.window;
globalThis.document = dom.window.document;
globalThis.DOMParser = dom.window.DOMParser;
globalThis.Node = dom.window.Node;
globalThis.HTMLElement = dom.window.HTMLElement;
globalThis.Element = dom.window.Element;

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

console.log('\n── formatState.test.js ──\n');

resetProjectState();

console.log('isCloneableFormatValue');
assert(isCloneableFormatValue('hi'), 'string ok');
assert(isCloneableFormatValue({ a: 1 }), 'plain object ok');
assert(!isCloneableFormatValue(document.createElement('div')), 'HTMLDivElement rejected');

console.log('\ncollectFormatState strips live HTML maps');
{
    const html = '<html><body><p>Hello <b>world</b></p></body></html>';
    const { entries, htmlNodeMap, doc } = parseHtmlProject(html);
    setState({
        currentRawHtml: html,
        htmlNodeMap,
        htmlDoc: doc,
        documentBlocks: entries,
        currentFileType: 'html'
    });
    const collected = collectFormatState();
    assert(!('htmlNodeMap' in collected), 'htmlNodeMap not persisted');
    assert(!('htmlDoc' in collected), 'htmlDoc not persisted');
    assert(!('epubXhtmlMap' in collected), 'epubXhtmlMap not persisted');
    assertEqual(collected.currentRawHtml, html, 'currentRawHtml kept');
    // Must be structured-cloneable for IndexedDB
    const clone = structuredClone(collected);
    assertEqual(clone.currentRawHtml, html, 'structuredClone succeeds');
}

console.log('\napplyFormatState rebuilds htmlNodeMap from raw HTML');
{
    resetProjectState();
    const html = '<html><body><p>Resume me</p></body></html>';
    applyFormatState({ currentRawHtml: html });
    const map = getState('htmlNodeMap');
    const doc = getState('htmlDoc');
    assert(Array.isArray(map) && map.length > 0, 'htmlNodeMap rebuilt');
    assert(doc && doc.body, 'htmlDoc rebuilt');
    assert(map.every((item) => item.node && item.node.nodeType === 1), 'map entries have live nodes');
}

console.log('\nFORMAT_STATE_KEYS excludes runtime DOM keys');
assert(!FORMAT_STATE_KEYS.includes('htmlNodeMap'), 'no htmlNodeMap key');
assert(!FORMAT_STATE_KEYS.includes('htmlDoc'), 'no htmlDoc key');
assert(!FORMAT_STATE_KEYS.includes('epubXhtmlMap'), 'no epubXhtmlMap key');

console.log(`\n${'─'.repeat(40)}`);
console.log(`formatState tests: ${passed}/${total} passed${failed ? `, ${failed} FAILED` : ''}`);
if (failed > 0) process.exit(1);
