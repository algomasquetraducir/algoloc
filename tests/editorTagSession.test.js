// tests/editorTagSession.test.js
// Drives the real target-editor key and delete handlers (not just offset math):
// caret steps, selections, tag insert/move, undo, and the pinned-selection pin.

import { JSDOM } from 'jsdom';
import { OFFICE_TAG_PROFILE } from '../src/core/tags/tagProfiles.js';

const dom = new JSDOM('<!DOCTYPE html><html><body></body></html>', { url: 'http://localhost/' });
global.window = dom.window;
global.document = dom.window.document;
global.Node = dom.window.Node;
global.Element = dom.window.Element;
global.Text = dom.window.Text;
global.HTMLElement = dom.window.HTMLElement;
global.Event = dom.window.Event;
global.KeyboardEvent = dom.window.KeyboardEvent;
global.MouseEvent = dom.window.MouseEvent;
global.InputEvent = dom.window.InputEvent;
global.ClipboardEvent = dom.window.ClipboardEvent;
global.DataTransfer = dom.window.DataTransfer;
global.getSelection = () => dom.window.getSelection();

if (typeof global.localStorage === 'undefined') {
    const store = new Map();
    global.localStorage = {
        getItem: (key) => (store.has(key) ? store.get(key) : null),
        setItem: (key, value) => store.set(key, String(value)),
        removeItem: (key) => store.delete(key)
    };
}
global.localStorage.setItem('algoloc_show_spaces', 'true');

const { setState } = await import('../src/core/state.js');
setState({ currentFileType: 'docx' });

const {
    renderInlineTokens,
    extractPlainTextFromElement,
    setCanonicalCaretOffset,
    getCanonicalSelectionOffsets,
    deleteCanonicalAroundCaret,
    refreshInlineTokensInElement,
    caretAfterClosingTagInsert,
    insertCanonicalAtSelection,
    getEditorTagProfile
} = await import('../src/core/inlineTokens.js');
const { recordSegmentEdit } = await import('../src/core/segmentUndo.js');
const {
    bindTagEditorEvents,
    insertNextSourceTagAtCaret,
    releasePinnedTargetSelection
} = await import('../src/ui/tagEditor.js');
const { bindEditorContainerEvents } = await import('../src/ui/editor.js');

const profile = getEditorTagProfile();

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

const container = document.createElement('div');
container.id = 'editor-container';
const row = document.createElement('div');
row.className = 'segment-row';
row.dataset.sourcePlain = '<b>Duración</b>';
const sourceBox = document.createElement('div');
sourceBox.className = 'text-box source-readonly';
const box = document.createElement('div');
box.className = 'text-box target-editor';
box.contentEditable = 'true';
row.appendChild(sourceBox);
row.appendChild(box);
container.appendChild(row);
document.body.appendChild(container);

bindTagEditorEvents(container);
bindEditorContainerEvents();

const showSpaces = { showSpaces: true };

function text() {
    return extractPlainTextFromElement(box, profile);
}

function caret() {
    return getCanonicalSelectionOffsets(box, profile);
}

function setPlain(plain, offset) {
    box.innerHTML = renderInlineTokens(plain, profile, showSpaces);
    row.dataset.targetPlain = plain;
    recordSegmentEdit(box, plain);
    box.focus();
    setCanonicalCaretOffset(box, offset ?? plain.length, profile);
    releasePinnedTargetSelection(box);
}

function key(opts) {
    const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...opts });
    box.dispatchEvent(event);
    return event;
}

function arrow(name, extra = {}) {
    return key({ key: name, code: name, ...extra });
}

function tick() {
    return new Promise((resolve) => setTimeout(resolve, 0));
}

function selectionText() {
    const range = caret();
    const start = Math.min(range.start, range.end);
    const end = Math.max(range.start, range.end);
    return text().slice(start, end);
}

/** A selection may cover a whole tag, never half of one. */
function selectionKeepsTagsWhole(selected) {
    const stripped = selected.replace(/<\/?[A-Za-z0-9]+>/g, '');
    return !stripped.includes('<') && !stripped.includes('>');
}

console.log('\neditor session — caret walk with show spaces');
{
    assertEqual(profile.id, OFFICE_TAG_PROFILE.id, 'docx uses the office tag profile');
    const rich = 'One <b>Two</b> Three';
    setPlain(rich, 0);
    const jumps = [];
    let guard = 0;
    while (caret().end < text().length && guard < 40) {
        const from = caret().end;
        arrow('ArrowRight');
        const to = caret().end;
        assert(to > from, `right step ${guard} advances`);
        if (to - from > 1) jumps.push(text().slice(from, to));
        guard += 1;
    }
    assertEqual(jumps.join('|'), '<b>|</b>', 'right arrow jumps only whole tags');
    assertEqual(caret().end, rich.length, 'walk ends at the end');
    arrow('ArrowRight');
    assertEqual(caret().end, rich.length, 'right at the end stays');
    arrow('Home');
    assertEqual(caret().end, 0, 'Home');
    arrow('ArrowLeft');
    assertEqual(caret().end, 0, 'left at the start stays');
    arrow('End');
    assertEqual(caret().end, rich.length, 'End');
    arrow('ArrowLeft');
    assertEqual(caret().end, rich.length - 1, 'left from the end steps one');
}

console.log('\neditor session — word step and shift selection');
{
    setPlain('Hello <b>X</b> world', 0);
    arrow('ArrowRight', { altKey: true });
    assertEqual(caret().end, 5, 'option-right lands after Hello');
    arrow('ArrowRight', { altKey: true });
    assertEqual(text().slice(0, caret().end), 'Hello <b>', 'option-right then jumps the tag');

    const rich = 'One <b>Two</b> Three';
    setPlain(rich, rich.indexOf('Two'));
    for (let i = 0; i < 4; i += 1) {
        arrow('ArrowRight', { shiftKey: true });
        assert(selectionKeepsTagsWhole(selectionText()), `shift step ${i + 1} does not split a tag`);
    }
    assert(selectionText().includes('</b>'), 'shift across the closer takes the whole tag');
    arrow('ArrowLeft');
    assertEqual(caret().start, caret().end, 'plain arrow collapses the selection');

    setPlain(rich, 0);
    key({ key: 'a', code: 'KeyA', metaKey: true });
    assertEqual(caret().start, 0, 'select all starts at 0');
    assertEqual(caret().end, rich.length, 'select all ends at the end');
}

console.log('\neditor session — insert tag, then the next arrow steps forward');
{
    row.dataset.sourcePlain = '<b>Duración</b>';
    sourceBox.innerHTML = renderInlineTokens(row.dataset.sourcePlain, profile, { showSpaces: false });
    setPlain('Hello world! more text', 6);
    for (let i = 0; i < 5; i += 1) arrow('ArrowRight', { shiftKey: true });
    assertEqual(selectionText(), 'world', 'selection is the word world');
    key({ key: '\u2020', code: 'KeyT', metaKey: true, altKey: true });
    assertEqual(text(), 'Hello <b>! more text', 'mac shortcut replaces the selection with the next tag');
    const afterInsert = caret().end;
    arrow('ArrowRight');
    assertEqual(caret().end, afterInsert + 1, 'arrow after insert steps from the new caret');

    setPlain('Z', 1);
    key({ key: 't', code: 'KeyT', ctrlKey: true, altKey: true });
    key({ key: 't', code: 'KeyT', metaKey: true, altKey: true });
    assertEqual(text(), 'Z<b></b>', 'open then close stays as a pair');
    assertEqual(caret().end, 4, 'caret sits between the empty pair');
    const beforeExtra = text();
    key({ key: 't', code: 'KeyT', metaKey: true, altKey: true });
    assertEqual(text(), beforeExtra, 'shortcut does nothing once every source tag is present');

    setPlain('Hello <b>world', 'Hello <b>world'.length);
    key({ key: 't', code: 'KeyT', metaKey: true, altKey: true });
    assertEqual(text(), 'Hello <b>world</b>', 'closer after real text stays after that text');
    assertEqual(caret().end, text().length, 'caret stays after a closer that wraps text');
}

console.log('\neditor session — double-click source chip');
{
    setPlain('XYZ', 1);
    const closer = [...sourceBox.querySelectorAll('.inline-tag')].find((chip) => chip.getAttribute('data-token') === '</b>');
    closer.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true }));
    assertEqual(text(), 'X</b>YZ', 'double-click inserts that tag at the caret');
    assertEqual(caret().end, 5, 'caret sits after the double-clicked tag');

    setPlain('Hello world tail', 6);
    for (let i = 0; i < 5; i += 1) arrow('ArrowRight', { shiftKey: true });
    const opener = [...sourceBox.querySelectorAll('.inline-tag')].find((chip) => chip.getAttribute('data-token') === '<b>');
    opener.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true }));
    assertEqual(text(), 'Hello world<b> tail', 'double-click during a selection inserts at its end');
    const after = caret().end;
    arrow('ArrowRight');
    assertEqual(caret().end, after + 1, 'arrow after double-click steps forward');
}

console.log('\neditor session — move tag, undo, redo');
{
    setPlain('AB<b>CD', 5);
    key({ key: 'ArrowRight', code: 'ArrowRight', metaKey: true, altKey: true });
    assertEqual(text(), 'ABC<b>D', 'move tag right one step');
    for (let i = 0; i < 2; i += 1) arrow('ArrowRight', { shiftKey: true });
    assert(caret().start !== caret().end, 'shift selection is active before undo');
    key({ key: 'z', code: 'KeyZ', metaKey: true });
    await tick();
    await tick();
    assertEqual(text(), 'AB<b>CD', 'undo restores the tag');
    const end = text().length;
    assertEqual(caret().end, end, 'undo leaves the caret at the end');
    arrow('ArrowRight');
    assertEqual(caret().end, end, 'arrow after undo does not jump back into the old selection');
    key({ key: 'z', code: 'KeyZ', metaKey: true, shiftKey: true });
    await tick();
    await tick();
    assertEqual(text(), 'ABC<b>D', 'redo puts the moved tag back');

    setPlain('<b>Hi', 3);
    key({ key: 'ArrowLeft', code: 'ArrowLeft', metaKey: true, altKey: true });
    assertEqual(text(), '<b>Hi', 'move left at the start does not corrupt');
    setPlain('Hi<b>', 5);
    key({ key: 'ArrowRight', code: 'ArrowRight', metaKey: true, altKey: true });
    assertEqual(text(), 'Hi<b>', 'move right at the end does not corrupt');
}

console.log('\neditor session — delete beside a tag and across a selection');
{
    setPlain('Hi<b>!', 5);
    box.dispatchEvent(new InputEvent('beforeinput', {
        bubbles: true,
        cancelable: true,
        inputType: 'deleteContentBackward'
    }));
    assertEqual(text(), 'Hi!', 'backspace beside a tag removes the whole tag');
    assertEqual(caret().end, 2, 'caret sits where the tag was');
    arrow('ArrowRight');
    assertEqual(caret().end, 3, 'arrow after backspace steps one');

    setPlain('Hi<b>!', 2);
    box.dispatchEvent(new InputEvent('beforeinput', {
        bubbles: true,
        cancelable: true,
        inputType: 'deleteContentForward'
    }));
    assertEqual(text(), 'Hi!', 'delete beside a tag removes the whole tag');

    setPlain('Hello world! more text', 6);
    for (let i = 0; i < 5; i += 1) arrow('ArrowRight', { shiftKey: true });
    box.dispatchEvent(new InputEvent('beforeinput', {
        bubbles: true,
        cancelable: true,
        inputType: 'deleteContentBackward'
    }));
    assertEqual(text(), 'Hello ! more text', 'backspace deletes the selection');
    const after = caret().end;
    arrow('ArrowRight');
    assertEqual(caret().end, after + 1, 'arrow after deleting a selection steps forward');
}

console.log('\neditor session — bold shortcut then arrow');
{
    setPlain('Hello world', 6);
    for (let i = 0; i < 5; i += 1) arrow('ArrowRight', { shiftKey: true });
    key({ key: 'b', code: 'KeyB', metaKey: true });
    assertEqual(text(), 'Hello <b>world</b>', 'bold wraps the selection');
    const after = caret().end;
    arrow('ArrowRight');
    assertEqual(caret().end, after, 'arrow after bold stays at the end of the segment');
}

console.log('\neditor session — copy keeps tag literals; composing keys are ignored');
{
    setPlain('One <b>Two</b>', 0);
    key({ key: 'a', code: 'KeyA', metaKey: true });
    const clip = typeof DataTransfer === 'function'
        ? new DataTransfer()
        : {
            store: new Map(),
            setData(type, value) { this.store.set(type, String(value)); },
            getData(type) { return this.store.get(type) || ''; }
        };
    const copyEvent = new Event('copy', { bubbles: true, cancelable: true });
    Object.defineProperty(copyEvent, 'clipboardData', { value: clip });
    box.dispatchEvent(copyEvent);
    assertEqual(clip.getData('text/plain'), 'One <b>Two</b>', 'copy writes canonical tag text');

    const before = text();
    const compose = new KeyboardEvent('keydown', {
        bubbles: true,
        cancelable: true,
        key: 't',
        code: 'KeyT',
        metaKey: true,
        altKey: true,
        isComposing: true
    });
    box.dispatchEvent(compose);
    assertEqual(text(), before, 'IME composition does not insert a tag');
}

console.log('\neditor session — canonical model the handlers rely on');
{
    assertEqual(
        caretAfterClosingTagInsert('Z<b> </b>', 5, '</b>', profile),
        5,
        'caret sits before a closer that only has space inside'
    );
    assertEqual(
        caretAfterClosingTagInsert('See </color>', 4, '</color>', profile),
        12,
        'a non-format closer does not pull the caret backward'
    );

    const host = document.createElement('div');
    host.innerHTML = renderInlineTokens('Z<b>', profile, { showSpaces: false });
    document.body.appendChild(host);
    setCanonicalCaretOffset(host, 4, profile);
    const kept = insertCanonicalAtSelection(host, '</b>', profile, { showSpaces: false, keepEmptyFormatPairs: true });
    assertEqual(kept, 'Z<b></b>', 'explicit insert keeps an empty pair');
    assertEqual(extractPlainTextFromElement(host, profile), 'Z<b></b>', 'reading the editor keeps that pair');
    refreshInlineTokensInElement(host, profile, { showSpaces: false });
    assertEqual(extractPlainTextFromElement(host, profile), 'Z', 'blur still drops an abandoned empty pair');
    host.remove();

    const stripped = document.createElement('div');
    stripped.innerHTML = renderInlineTokens('Z<b>', profile, { showSpaces: false });
    document.body.appendChild(stripped);
    setCanonicalCaretOffset(stripped, 4, profile);
    assertEqual(
        insertCanonicalAtSelection(stripped, '</b>', profile, { showSpaces: false }),
        'Z',
        'insert without the tag-insert flag still strips an empty pair'
    );
    stripped.remove();

    setPlain('Hi<b>!', 5);
    assertEqual(
        deleteCanonicalAroundCaret(box, 'backward', profile, showSpaces),
        'Hi!',
        'canonical backspace removes one tag'
    );
    assert(insertNextSourceTagAtCaret(row, box) === true || text().includes('<b>'), 'next-tag helper still inserts');
}

console.log(`\n${'─'.repeat(40)}`);
console.log(`Editor tag session: ${passed}/${passed + failed} passed${failed ? `, ${failed} FAILED` : ''}`);

if (failed > 0) process.exit(1);
