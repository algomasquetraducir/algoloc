// tests/keyboardSelection.test.js
// Canonical caret/selection stepping across inline tag chips (jsdom).

import { JSDOM } from 'jsdom';
import {
    KEYBOARD_FIXTURES,
    mountKeyboardEditor,
    stepCaretFrom,
    stepSelectionExtend,
    walkCaretSteps,
    walkSelectionExtend
} from './keyboardSelectionHarness.js';
import { extractPlainTextFromElement } from '../src/core/inlineTokens.js';
import { OFFICE_TAG_PROFILE } from '../src/core/tags/tagProfiles.js';

const dom = new JSDOM('<!DOCTYPE html><html><body></body></html>');
global.document = dom.window.document;
global.window = dom.window;
global.Node = dom.window.Node;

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

console.log('\nkeyboardSelection — caret steps forward/backward without skipping past ends');
for (const fixture of KEYBOARD_FIXTURES) {
    const editor = mountKeyboardEditor(fixture.plain, fixture.profile, {
        showSpaces: fixture.showSpaces === true
    });
    const plain = extractPlainTextFromElement(editor, fixture.profile);

    const forward = walkCaretSteps(editor, fixture.profile, 1);
    assertEqual(forward[0], 0, `${fixture.id}: starts at 0`);
    assertEqual(forward[forward.length - 1], plain.length, `${fixture.id}: ends at plain length`);

    for (let i = 1; i < forward.length; i += 1) {
        assert(
            forward[i] > forward[i - 1],
            `${fixture.id}: forward step ${i} advances`
        );
    }

    const backward = walkCaretSteps(editor, fixture.profile, -1);
    assertEqual(backward[backward.length - 1], 0, `${fixture.id}: backward ends at 0`);

    for (let i = 1; i < backward.length; i += 1) {
        assert(
            backward[i] < backward[i - 1],
            `${fixture.id}: backward step ${i} retreats`
        );
    }

    editor.remove();
}

console.log('\nkeyboardSelection — Shift+arrow grows selection (atomic tag chips)');
{
    const fixture = KEYBOARD_FIXTURES.find((item) => item.id === 'office-inline');
    const editor = mountKeyboardEditor(fixture.plain, fixture.profile);
    const plain = extractPlainTextFromElement(editor, fixture.profile);
    const anchor = 2;

    const slices = walkSelectionExtend(editor, fixture.profile, anchor, 4, 1);
    assertEqual(slices[0], '', 'collapsed before extend');
    assertEqual(slices[1], '<b>', 'first Shift+→ selects open tag from anchor');
    assertEqual(slices[2], '<b>b', 'second Shift+→ continues into bold text');
    assertEqual(slices[3], '<b>bo', 'third Shift+→ continues');

    editor.remove();
}

console.log('\nkeyboardSelection — Shift+arrow backward from end');
{
    const plain = 'A <b>bold</b> word.';
    const editor = mountKeyboardEditor(plain, OFFICE_TAG_PROFILE);
    const len = plain.length;
    const anchor = len;
    const slices = walkSelectionExtend(editor, OFFICE_TAG_PROFILE, anchor, 3, -1);

    assertEqual(slices[1], plain.slice(len - 1, len), 'first Shift+← char');
    assertEqual(slices[2], plain.slice(len - 2, len), 'second Shift+← char');

    editor.remove();
}

console.log('\nkeyboardSelection — selection across tag literals preserves plain text');
{
    const plain = 'A <b>bold</b> word.';
    const editor = mountKeyboardEditor(plain, OFFICE_TAG_PROFILE);

    const { selected } = stepSelectionExtend(editor, OFFICE_TAG_PROFILE, 2, 2, 11);
    assertEqual(selected, plain.slice(2, 13), 'slice includes <b>bold</b> literals');

    const stepped = stepCaretFrom(editor, OFFICE_TAG_PROFILE, 5, 1);
    assertEqual(stepped, 6, 'caret offset steps +1 in canonical model');

    editor.remove();
}

console.log('\nkeyboardSelection — show-spaces fixture steps without jumping');
{
    const fixture = KEYBOARD_FIXTURES.find((item) => item.id === 'office-bold-padding');
    const editor = mountKeyboardEditor(fixture.plain, fixture.profile, { showSpaces: true });
    const plain = extractPlainTextFromElement(editor, fixture.profile);

    const stepped = stepCaretFrom(editor, fixture.profile, 4, 1);
    assertEqual(stepped, 5, 'show-spaces: single right step');

    const forward = walkCaretSteps(editor, fixture.profile, 1);
    assertEqual(forward[forward.length - 1], plain.length, 'show-spaces: reaches end without skip');

    editor.remove();
}

console.log('\nkeyboardSelection — shift from segment start does not jump past open tag');
{
    const plain = '<b> ORADOR INVITADO </b>';
    const editor = mountKeyboardEditor(plain, OFFICE_TAG_PROFILE, { showSpaces: true });
    const slices = walkSelectionExtend(editor, OFFICE_TAG_PROFILE, 0, 1, 1);
    assertEqual(slices[1], '<b>', 'one canonical step selects open tag only');
    assert(slices[1].length < plain.length - 1, 'does not select rest of segment');

    const continued = walkSelectionExtend(editor, OFFICE_TAG_PROFILE, 0, 2, 1);
    assertEqual(continued[2], '<b> ', 'second step extends past open tag');
    editor.remove();
}

console.log('\nkeyboardSelection — Shift+Down/Up clamps to end/start when no further line');
{
    // jsdom has no layout, so every position acts like the first/last visual
    // line — exactly the case where Chrome's native Shift+Down does nothing
    // and we must clamp like a textarea (regression: Shift+Down at the start
    // of a one-line segment selected nothing).
    const { stepCanonicalOffsetVertical, setCanonicalSelectionAnchorFocus, getCanonicalSelectionOffsets } =
        await import('../src/core/inlineTokens.js');
    const plain = 'hola mundo feliz';
    const editor = mountKeyboardEditor(plain, OFFICE_TAG_PROFILE, { showSpaces: true });

    const downFromStart = stepCanonicalOffsetVertical(editor, 0, 1, OFFICE_TAG_PROFILE);
    assertEqual(downFromStart, plain.length, 'Shift+Down from 0 reaches plain end');

    const downFromMiddle = stepCanonicalOffsetVertical(editor, 7, 1, OFFICE_TAG_PROFILE);
    assertEqual(downFromMiddle, plain.length, 'Shift+Down from middle reaches plain end');

    const upFromEnd = stepCanonicalOffsetVertical(editor, plain.length, -1, OFFICE_TAG_PROFILE);
    assertEqual(upFromEnd, 0, 'Shift+Up from end reaches 0');

    // Full flow: anchor 0, step focus down, apply the selection.
    const focus = stepCanonicalOffsetVertical(editor, 0, 1, OFFICE_TAG_PROFILE);
    setCanonicalSelectionAnchorFocus(editor, 0, focus, OFFICE_TAG_PROFILE);
    const range = getCanonicalSelectionOffsets(editor, OFFICE_TAG_PROFILE);
    assertEqual(range.start, 0, 'selection starts at 0');
    assertEqual(range.end, plain.length, 'selection covers the line');

    editor.remove();
}

console.log('\nkeyboardSelection — double-click word range (wordRangeAtOffset)');
{
    const { wordRangeAtOffset } = await import('../src/core/utils/text.js');
    const plain = 'hola  mundo, qué tal';

    let r = wordRangeAtOffset(plain, 2);
    assertEqual(plain.slice(r.start, r.end), 'hola', 'click inside a word selects it');

    r = wordRangeAtOffset(plain, 4);
    assertEqual(plain.slice(r.start, r.end), 'hola', 'click at word end selects the word before');

    r = wordRangeAtOffset(plain, 5);
    assertEqual(plain.slice(r.start, r.end), '  ', 'click on whitespace selects the whitespace run');

    r = wordRangeAtOffset(plain, 11);
    assertEqual(plain.slice(r.start, r.end), 'mundo', 'offset at word/punctuation boundary picks the word');

    r = wordRangeAtOffset(plain, 14);
    assertEqual(plain.slice(r.start, r.end), 'qué', 'accented word selected whole (Unicode letters)');

    r = wordRangeAtOffset(plain, plain.length);
    assertEqual(plain.slice(r.start, r.end), 'tal', 'click at very end selects the last word');

    r = wordRangeAtOffset('a <b>bold</b> c', 2);
    assertEqual('a <b>bold</b> c'.slice(r.start, r.end), '<', 'tag punctuation selects the punctuation run only');

    r = wordRangeAtOffset('', 0);
    assertEqual(r.start === 0 && r.end === 0, true, 'empty text yields empty range');

    r = wordRangeAtOffset('v2_beta test', 1);
    assertEqual('v2_beta test'.slice(r.start, r.end), 'v2_beta', 'digits and underscore are word chars');
}

console.log('\nkeyboardSelection — Option/Ctrl word stepping (advanceCanonicalWordOffset)');
{
    const { advanceCanonicalWordOffset } = await import('../src/core/inlineTokens.js');

    // Plain words.
    const plain = 'hola mundo, qué tal';
    const editor = mountKeyboardEditor(plain, OFFICE_TAG_PROFILE, { showSpaces: true });
    assertEqual(advanceCanonicalWordOffset(editor, 0, 1, OFFICE_TAG_PROFILE), 4, 'right from 0 → end of "hola"');
    assertEqual(advanceCanonicalWordOffset(editor, 4, 1, OFFICE_TAG_PROFILE), 10, 'right again → end of "mundo"');
    assertEqual(advanceCanonicalWordOffset(editor, 10, 1, OFFICE_TAG_PROFILE), 15, 'right skips ", " → end of "qué"');
    assertEqual(advanceCanonicalWordOffset(editor, plain.length, -1, OFFICE_TAG_PROFILE), 16, 'left from end → start of "tal"');
    assertEqual(advanceCanonicalWordOffset(editor, 16, -1, OFFICE_TAG_PROFILE), 12, 'left again → start of "qué"');
    assertEqual(advanceCanonicalWordOffset(editor, 12, -1, OFFICE_TAG_PROFILE), 5, 'left skips ", " → start of "mundo"');
    assertEqual(advanceCanonicalWordOffset(editor, 0, -1, OFFICE_TAG_PROFILE), 0, 'left at 0 stays at 0');
    assertEqual(
        advanceCanonicalWordOffset(editor, plain.length, 1, OFFICE_TAG_PROFILE),
        plain.length,
        'right at end stays at end'
    );
    editor.remove();

    // Tag chips are atomic words.
    const tagPlain = 'A <b>bold</b> word.';
    const tagEditorBox = mountKeyboardEditor(tagPlain, OFFICE_TAG_PROFILE);
    assertEqual(advanceCanonicalWordOffset(tagEditorBox, 1, 1, OFFICE_TAG_PROFILE), 5, 'right over <b> chip lands after it');
    assertEqual(advanceCanonicalWordOffset(tagEditorBox, 5, 1, OFFICE_TAG_PROFILE), 9, 'right consumes "bold"');
    assertEqual(advanceCanonicalWordOffset(tagEditorBox, 9, 1, OFFICE_TAG_PROFILE), 13, 'right over </b> chip lands after it');
    assertEqual(advanceCanonicalWordOffset(tagEditorBox, 13, -1, OFFICE_TAG_PROFILE), 9, 'left over </b> chip lands before it');
    assertEqual(advanceCanonicalWordOffset(tagEditorBox, 9, -1, OFFICE_TAG_PROFILE), 5, 'left consumes "bold" to its start');
    tagEditorBox.remove();
}

console.log('\nkeyboardSelection — surrogate pairs never split (emoji)');
{
    const { advanceCanonicalOffset, setCanonicalCaretOffset, getCanonicalSelectionOffsets } =
        await import('../src/core/inlineTokens.js');
    const plain = 'a 😀 b';
    const editor = mountKeyboardEditor(plain, OFFICE_TAG_PROFILE, { showSpaces: true });

    // 😀 occupies offsets 2–4; stepping from 2 must cross both units.
    assertEqual(advanceCanonicalOffset(editor, 2, 1, OFFICE_TAG_PROFILE), 4, 'right steps over the whole emoji');
    assertEqual(advanceCanonicalOffset(editor, 4, -1, OFFICE_TAG_PROFILE), 2, 'left steps back over the whole emoji');

    const forward = walkCaretSteps(editor, OFFICE_TAG_PROFILE, 1);
    assert(!forward.includes(3), 'walk never lands inside the surrogate pair');
    assertEqual(forward[forward.length - 1], plain.length, 'walk reaches the end');

    setCanonicalCaretOffset(editor, 4, OFFICE_TAG_PROFILE);
    assertEqual(getCanonicalSelectionOffsets(editor, OFFICE_TAG_PROFILE).end, 4, 'caret placeable right after emoji');

    editor.remove();
}

console.log(`\nkeyboardSelection: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
