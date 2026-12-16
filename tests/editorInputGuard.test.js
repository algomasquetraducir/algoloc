// tests/editorInputGuard.test.js
import { JSDOM } from 'jsdom';

const dom = new JSDOM('<!DOCTYPE html><html><body></body></html>');
global.window = dom.window;
global.document = dom.window.document;

let passed = 0;
let failed = 0;

function assert(cond, msg) {
    if (cond) {
        passed += 1;
        console.log(`  ✓ ${msg}`);
    } else {
        failed += 1;
        console.log(`  ✗ ${msg}`);
    }
}

function assertEqual(a, b, msg) {
    assert(a === b, `${msg} (expected ${JSON.stringify(b)}, got ${JSON.stringify(a)})`);
}

const {
    isCompositionInputEvent,
    isPendingDiacriticChar,
    caretLooksLikePendingDiacritic,
    shouldDeferEditorDomProjection
} = await import('../src/core/editorInputGuard.js');

console.log('\neditorInputGuard — composition / IME');
{
    assertEqual(isCompositionInputEvent({ isComposing: true }), true, 'isComposing defers');
    assertEqual(
        isCompositionInputEvent({ isComposing: false, inputType: 'insertCompositionText' }),
        true,
        'insertCompositionText defers'
    );
    assertEqual(
        isCompositionInputEvent({ isComposing: false, inputType: 'insertFromComposition' }),
        true,
        'insertFromComposition defers'
    );
    assertEqual(
        isCompositionInputEvent({ isComposing: false, inputType: 'insertText', data: 'a' }),
        false,
        'plain insertText does not defer via composition helper'
    );
}

console.log('\neditorInputGuard — dead-key / combining diacritics');
{
    assertEqual(isPendingDiacriticChar('\u00B4'), true, 'spacing acute ´');
    assertEqual(isPendingDiacriticChar('\u0301'), true, 'combining acute');
    assertEqual(isPendingDiacriticChar('\u0303'), true, 'combining tilde');
    assertEqual(isPendingDiacriticChar('~'), true, 'spacing tilde dead key');
    assertEqual(isPendingDiacriticChar('^'), true, 'circumflex dead key');
    assertEqual(isPendingDiacriticChar('¨'), true, 'diaeresis dead key');
    assertEqual(isPendingDiacriticChar('e'), false, 'base letter is not pending');
    assertEqual(isPendingDiacriticChar("'"), false, 'ASCII apostrophe is not treated as dead key');
    assertEqual(isPendingDiacriticChar('é'), false, 'precomposed é is finished');
}

console.log('\neditorInputGuard — caret pending detection');
{
    assertEqual(caretLooksLikePendingDiacritic('qu\u00B4', 3), true, 'qué in progress (´)');
    assertEqual(caretLooksLikePendingDiacritic('que', 3), false, 'finished que');
    assertEqual(caretLooksLikePendingDiacritic('a\u0301', 2), true, 'combining mark pending');
    assertEqual(caretLooksLikePendingDiacritic('café', 4), false, 'café complete');
    assertEqual(caretLooksLikePendingDiacritic('', 0), false, 'empty');
}

console.log('\neditorInputGuard — shouldDeferEditorDomProjection');
{
    assertEqual(
        shouldDeferEditorDomProjection({ isComposing: true }, false, 'x', 1),
        true,
        'active composition defers projection'
    );
    assertEqual(
        shouldDeferEditorDomProjection({ inputType: 'insertText' }, true, 'x', 1),
        true,
        'tracked composing target defers'
    );
    assertEqual(
        shouldDeferEditorDomProjection({ inputType: 'insertText', data: '\u00B4' }, false, 'qu\u00B4', 3),
        true,
        'dead-key ´ before base letter defers (qué)'
    );
    assertEqual(
        shouldDeferEditorDomProjection({ inputType: 'insertText', data: 'e' }, false, 'qué', 3),
        false,
        'completed qué does not defer'
    );
    assertEqual(
        shouldDeferEditorDomProjection({ inputType: 'insertText', data: ' ' }, false, 'hola ', 5),
        false,
        'normal space does not defer'
    );
}

console.log('\neditorInputGuard — isWhitespaceAutocorrectEvent');
{
    const { isWhitespaceAutocorrectEvent } = await import('../src/core/editorInputGuard.js');

    // macOS "Add period with double-space": '. ' replaces two typed spaces.
    assertEqual(
        isWhitespaceAutocorrectEvent('insertReplacementText', '. ', '  '),
        true,
        'double-space period substitution is blocked'
    );
    assertEqual(
        isWhitespaceAutocorrectEvent('insertReplacementText', '.', ' '),
        true,
        'single-space period substitution is blocked'
    );
    assertEqual(
        isWhitespaceAutocorrectEvent('insertReplacementText', '. ', ' \u200B '),
        true,
        'ZWSP caret sinks in the replaced range are ignored'
    );
    assertEqual(
        isWhitespaceAutocorrectEvent('insertReplacementText', '. ', ''),
        true,
        'period shape blocked even when target ranges are unavailable'
    );

    // Spellcheck corrections replace words and must pass through.
    assertEqual(
        isWhitespaceAutocorrectEvent('insertReplacementText', 'hola', 'hloa'),
        false,
        'word spellcheck correction is allowed'
    );
    assertEqual(
        isWhitespaceAutocorrectEvent('insertReplacementText', 'don\u2019t', 'dont'),
        false,
        'smart apostrophe word correction is allowed'
    );

    // Normal typing is never touched.
    assertEqual(
        isWhitespaceAutocorrectEvent('insertText', '.', ''),
        false,
        'typing a real period is allowed'
    );
    assertEqual(
        isWhitespaceAutocorrectEvent('insertText', ' ', ''),
        false,
        'typing a space is allowed'
    );
}

console.log(`\neditorInputGuard: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
