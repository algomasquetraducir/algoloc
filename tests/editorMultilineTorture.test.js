// tests/editorMultilineTorture.test.js
// Permanent torture suite for multiline contenteditable caret handling, trailing-newline
// sentinel `<br data-caret-tail="1">`, browser bogus trailing `<br>`, Show spaces ON & OFF,
// selection/navigation, undo/redo, copy/cut/paste, dead-key accents, length limits, and
// multi-subsegment round-trip export integrity.

import { JSDOM } from 'jsdom';
import JSZip from 'jszip';

const dom = new JSDOM('<!DOCTYPE html><html><body></body></html>', { url: 'https://algoloc.test/' });
global.window = dom.window;
global.document = dom.window.document;
global.Node = dom.window.Node;
global.Element = dom.window.Element;
global.HTMLElement = dom.window.HTMLElement;
global.DOMParser = dom.window.DOMParser;
global.XMLSerializer = dom.window.XMLSerializer;

const {
    renderInlineTokens,
    extractPlainTextFromElement,
    getCanonicalSelectionOffsets,
    setCanonicalCaretOffset,
    setCanonicalSelectionAnchorFocus,
    advanceCanonicalOffset,
    advanceCanonicalWordOffset,
    getChipCanonicalOffset,
    syncCaretTailSentinel,
    syncShowSpacesProjection,
    refreshInlineTokensInElement,
    insertCanonicalAtSelection,
    deleteCanonicalAroundCaret,
    caretNeedsCanonicalDelete,
    getSelectedCanonicalText,
    getCanonicalOffsetClientRect
} = await import('../src/core/inlineTokens.js');
const {
    OFFICE_TAG_PROFILE,
    PO_TAG_PROFILE,
    HTML_TAG_PROFILE,
    XLIFF_TAG_PROFILE
} = await import('../src/core/tags/tagProfiles.js');
const {
    shouldDeferEditorDomProjection,
    caretLooksLikePendingDiacritic
} = await import('../src/core/editorInputGuard.js');
const {
    seedSegmentUndoBaseline,
    recordSegmentEdit,
    undoSegmentEdit,
    redoSegmentEdit
} = await import('../src/core/segmentUndo.js');
const { evaluateLengthLimit } = await import('../src/core/lengthLimits.js');
const {
    applySentenceSegmentation,
    joinSegmentTranslationsForExport
} = await import('../src/core/segmentation.js');
const { parsePoContent, reconstructPo } = await import('../src/core/parsers/po.js');
const { parseHtmlProject, reconstructHtml } = await import('../src/core/parsers/html.js');
const { parseDocxContent, reconstructDocx } = await import('../src/core/parsers/docx.js');
const { parseXliffContent, reconstructXliff } = await import('../src/core/parsers/xliff.js');
const { parseTxtContent, reconstructTxt } = await import('../src/core/parsers/txt.js');

let passed = 0;
let failed = 0;

function assert(condition, message) {
    if (condition) {
        passed += 1;
        console.log(`  ✓ ${message}`);
    } else {
        failed += 1;
        console.error(`  ✗ ${message}`);
    }
}

function assertEqual(actual, expected, message) {
    assert(actual === expected, `${message} (expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)})`);
}

function makeEditor(plain, profile = PO_TAG_PROFILE, showSpaces = false) {
    const el = document.createElement('div');
    el.className = 'text-box target-editor';
    el.setAttribute('contenteditable', 'true');
    el.innerHTML = renderInlineTokens(plain, profile, { showSpaces });
    document.body.appendChild(el);
    return el;
}

function countTailSentinels(el) {
    return el.querySelectorAll('br[data-caret-tail="1"]').length;
}

function isTailAtEnd(el) {
    const tails = el.querySelectorAll('br[data-caret-tail="1"]');
    return tails.length === 1 && el.lastChild === tails[0];
}

function simulateEnter(el, from, to, profile, showSpaces) {
    const plain = extractPlainTextFromElement(el, profile);
    const next = `${plain.slice(0, from)}\n${plain.slice(to)}`;
    el.innerHTML = renderInlineTokens(next, profile, { showSpaces });
    setCanonicalCaretOffset(el, from + 1, profile);
    if (showSpaces) {
        syncShowSpacesProjection(el, profile, { showSpaces: true, caretOffset: from + 1 });
    } else {
        syncCaretTailSentinel(el, next);
    }
    return next;
}

function walkOffsets(el, profile, direction) {
    const plain = extractPlainTextFromElement(el, profile);
    const start = direction > 0 ? 0 : plain.length;
    setCanonicalCaretOffset(el, start, profile);
    const offsets = [getCanonicalSelectionOffsets(el, profile).end];
    let cur = offsets[0];
    for (let guard = 0; guard < 200; guard += 1) {
        const next = advanceCanonicalOffset(el, cur, direction, profile);
        if (next === cur) break;
        offsets.push(next);
        cur = next;
    }
    return offsets;
}

function assertCaretNotAfterTail(el, label) {
    const sel = window.getSelection();
    if (!sel?.rangeCount) return;
    const { anchorNode, anchorOffset } = sel;
    if (anchorNode === el) {
        const last = el.lastChild;
        if (last?.nodeType === Node.ELEMENT_NODE && last.tagName === 'BR' && last.getAttribute('data-caret-tail') === '1') {
            assert(anchorOffset < el.childNodes.length, `${label}: caret never lands after <br data-caret-tail="1">`);
        }
    }
}

for (const showSpaces of [false, true]) {
    const mode = showSpaces ? 'showSpaces=ON' : 'showSpaces=OFF';
    console.log(`\n═══ 1. Enter / Shift+Enter positions (${mode}) ═══`);
    {
        const cases = [
            { name: 'empty segment', init: '', from: 0, to: 0, profile: PO_TAG_PROFILE },
            { name: 'start of line', init: 'Hello', from: 0, to: 0, profile: PO_TAG_PROFILE },
            { name: 'middle before space', init: 'Hello world', from: 5, to: 5, profile: PO_TAG_PROFILE },
            { name: 'middle after space', init: 'Hello world', from: 6, to: 6, profile: PO_TAG_PROFILE },
            { name: 'inside <b>...</b>', init: '<b>bold</b>', from: 5, to: 5, profile: OFFICE_TAG_PROFILE },
            { name: 'end plain text', init: 'Line 1', from: 6, to: 6, profile: PO_TAG_PROFILE },
            { name: 'end trailing space', init: 'Line 1 ', from: 7, to: 7, profile: PO_TAG_PROFILE },
            { name: 'end trailing NBSP', init: 'Line 1\u00A0', from: 7, to: 7, profile: PO_TAG_PROFILE },
            { name: 'end trailing tab', init: 'Line 1\t', from: 7, to: 7, profile: PO_TAG_PROFILE },
            { name: 'end trailing tag chip', init: 'Go <b>now</b>', from: 13, to: 13, profile: OFFICE_TAG_PROFILE },
            { name: 'end trailing placeholder', init: 'Hi {name}', from: 9, to: 9, profile: PO_TAG_PROFILE },
            { name: 'replacing selection', init: 'Hello world', from: 5, to: 11, profile: PO_TAG_PROFILE }
        ];

        for (const c of cases) {
            const el = makeEditor(c.init, c.profile, showSpaces);
            const expected = `${c.init.slice(0, c.from)}\n${c.init.slice(c.to)}`;
            const actual = simulateEnter(el, c.from, c.to, c.profile, showSpaces);
            assertEqual(actual, expected, `${c.name}: canonical text`);
            assertEqual(extractPlainTextFromElement(el, c.profile), expected, `${c.name}: extracted text matches`);
            assert(!extractPlainTextFromElement(el, c.profile).includes('\u200B'), `${c.name}: zero ZWSP leak`);

            if (expected.endsWith('\n')) {
                assert(isTailAtEnd(el), `${c.name}: single tail sentinel at end`);
            } else {
                assertEqual(countTailSentinels(el), 0, `${c.name}: no tail sentinel when not ending in \\n`);
            }

            const caret = getCanonicalSelectionOffsets(el, c.profile).end;
            assertEqual(caret, c.from + 1, `${c.name}: caret offset is from+1`);
            assertCaretNotAfterTail(el, `${mode} ${c.name}`);
            el.remove();
        }

        // Double and triple Enter at end
        const multi = makeEditor('A', PO_TAG_PROFILE, showSpaces);
        simulateEnter(multi, 1, 1, PO_TAG_PROFILE, showSpaces);
        simulateEnter(multi, 2, 2, PO_TAG_PROFILE, showSpaces);
        simulateEnter(multi, 3, 3, PO_TAG_PROFILE, showSpaces);
        assertEqual(extractPlainTextFromElement(multi, PO_TAG_PROFILE), 'A\n\n\n', 'triple Enter preserves 3 newlines');
        assert(isTailAtEnd(multi), 'triple Enter keeps exactly one tail sentinel at end');
        assertEqual(getCanonicalSelectionOffsets(multi, PO_TAG_PROFILE).end, 4, 'caret at 4 after triple Enter');
        multi.remove();
    }

    console.log(`\n═══ 2. Typing, deleting & bogus <br> handling (${mode}) ═══`);
    {
        // Typing on line 2 removes sentinel; deleting back to \n restores it; deleting \n removes it.
        const el = makeEditor('Line 1\n', PO_TAG_PROFILE, showSpaces);
        assert(isTailAtEnd(el), 'open empty line 2 starts with sentinel');

        // Type 'X' on line 2
        insertCanonicalAtSelection(el, 'X', PO_TAG_PROFILE, { showSpaces });
        const afterType = extractPlainTextFromElement(el, PO_TAG_PROFILE);
        assertEqual(afterType, 'Line 1\nX', 'typing X lands on line 2');
        assertEqual(countTailSentinels(el), 0, 'typing X removes tail sentinel');

        // Delete 'X' back to trailing \n
        setCanonicalCaretOffset(el, afterType.length, PO_TAG_PROFILE);
        const backToNl = deleteCanonicalAroundCaret(el, 'backward', PO_TAG_PROFILE, { showSpaces });
        assertEqual(backToNl, 'Line 1\n', 'deleting X restores trailing newline');
        assert(isTailAtEnd(el), 'deleting X back to \\n restores tail sentinel');

        // Delete '\n' back to single line
        const backToLine1 = deleteCanonicalAroundCaret(el, 'backward', PO_TAG_PROFILE, { showSpaces });
        assertEqual(backToLine1, 'Line 1', 'deleting \\n returns to Line 1');
        assertEqual(countTailSentinels(el), 0, 'deleting \\n removes tail sentinel');

        // Forward Delete at end of "Line 1\n" is a safe no-op
        el.innerHTML = renderInlineTokens('Line 1\n', PO_TAG_PROFILE, { showSpaces });
        setCanonicalCaretOffset(el, 7, PO_TAG_PROFILE);
        const fwdNoop = deleteCanonicalAroundCaret(el, 'forward', PO_TAG_PROFILE, { showSpaces });
        assertEqual(fwdNoop, null, 'forward delete at end of trailing \\n is no-op');
        assert(isTailAtEnd(el), 'tail sentinel intact after forward delete no-op');

        // Backspace on empty segment is a safe no-op
        el.innerHTML = '';
        const emptyNoop = deleteCanonicalAroundCaret(el, 'backward', PO_TAG_PROFILE, { showSpaces });
        assertEqual(emptyNoop, null, 'backspace on empty segment is no-op');

        // Browser bare trailing <br> placeholders never leak phantom \n
        for (const bogusHtml of ['<br>', 'Hello<br>', 'Hello\n<br>']) {
            el.innerHTML = bogusHtml;
            const expectedPlain = bogusHtml === 'Hello\n<br>' ? 'Hello\n' : (bogusHtml === 'Hello<br>' ? 'Hello' : '');
            assertEqual(
                extractPlainTextFromElement(el, PO_TAG_PROFILE),
                expectedPlain,
                `bogus trailing <br> in ${JSON.stringify(bogusHtml)} yields ${JSON.stringify(expectedPlain)}`
            );
            refreshInlineTokensInElement(el, PO_TAG_PROFILE, { showSpaces });
            assertEqual(
                extractPlainTextFromElement(el, PO_TAG_PROFILE),
                expectedPlain,
                `refresh cleans bogus <br> in ${JSON.stringify(bogusHtml)}`
            );
            if (expectedPlain.endsWith('\n')) {
                assert(isTailAtEnd(el), `refresh leaves managed tail sentinel for ${JSON.stringify(bogusHtml)}`);
            } else {
                assertEqual(countTailSentinels(el), 0, `refresh leaves zero tail sentinels for ${JSON.stringify(bogusHtml)}`);
                assertEqual(el.querySelectorAll('br').length, 0, `refresh removes bare bogus <br> for ${JSON.stringify(bogusHtml)}`);
            }
        }

        // Misplaced sentinel in the middle never emits '\n'
        el.innerHTML = 'Hello\n<br data-caret-tail="1">x';
        assertEqual(extractPlainTextFromElement(el, PO_TAG_PROFILE), 'Hello\nx', 'misplaced tail sentinel ignored');
        syncCaretTailSentinel(el, 'Hello\nx');
        assertEqual(countTailSentinels(el), 0, 'syncCaretTailSentinel removes misplaced sentinel');

        // Mid-text bare <br> is preserved as real '\n'
        el.innerHTML = 'Hello<br>World';
        assertEqual(extractPlainTextFromElement(el, PO_TAG_PROFILE), 'Hello\nWorld', 'mid-text <br> extracts as real \\n');

        // setCanonicalCaretOffset never places caret after <br data-caret-tail="1">
        el.innerHTML = renderInlineTokens('Hello\n', PO_TAG_PROFILE, { showSpaces });
        setCanonicalCaretOffset(el, 999, PO_TAG_PROFILE);
        assertEqual(getCanonicalSelectionOffsets(el, PO_TAG_PROFILE).end, 6, 'clamped caret offset is plain.length');
        assertCaretNotAfterTail(el, `${mode} clamped end`);

        // getCanonicalOffsetClientRect falls back to sentinel rect when needed
        const sentinel = el.querySelector('br[data-caret-tail="1"]');
        if (sentinel) {
            sentinel.getBoundingClientRect = () => ({ left: 10, top: 40, bottom: 60, right: 10, width: 0, height: 20 });
            const rect = getCanonicalOffsetClientRect(el, 6, PO_TAG_PROFILE);
            assert(rect && rect.height === 20 && rect.top === 40, 'client rect falls back to tail sentinel on empty line 2');
        }

        el.remove();
    }

    console.log(`\n═══ 3. Navigation & forward/reverse selection (${mode}) ═══`);
    {
        const sample = 'Hi <b>{name}</b>\nA\u00A0B\tC\n';
        const el = makeEditor(sample, OFFICE_TAG_PROFILE, showSpaces);
        const plain = extractPlainTextFromElement(el, OFFICE_TAG_PROFILE);
        assertEqual(plain, sample, 'complex multiline fixture round-trips exactly');

        const fwd = walkOffsets(el, OFFICE_TAG_PROFILE, 1);
        assertEqual(fwd[0], 0, 'forward walk starts at 0');
        assertEqual(fwd[fwd.length - 1], plain.length, 'forward walk reaches plain.length');
        assert(fwd.every((v, i) => i === 0 || v > fwd[i - 1]), 'forward walk strictly increasing');

        const bwd = walkOffsets(el, OFFICE_TAG_PROFILE, -1);
        assertEqual(bwd[0], plain.length, 'backward walk starts at plain.length');
        assertEqual(bwd[bwd.length - 1], 0, 'backward walk reaches 0');
        assert(bwd.every((v, i) => i === 0 || v < bwd[i - 1]), 'backward walk strictly decreasing');

        // Forward Shift+ArrowRight across atomic closing chip + newline
        setCanonicalSelectionAnchorFocus(el, 15, 17, OFFICE_TAG_PROFILE);
        assertEqual(getSelectedCanonicalText(el, OFFICE_TAG_PROFILE), '</b>\n', 'forward Shift+Arrow crosses atomic chip + newline');

        // Reverse Shift+ArrowLeft from empty trailing line back onto line 2
        setCanonicalSelectionAnchorFocus(el, plain.length, plain.length - 2, OFFICE_TAG_PROFILE);
        assertEqual(getSelectedCanonicalText(el, OFFICE_TAG_PROFILE), 'C\n', 'reverse Shift+Arrow from empty line 3');

        // Shift+Home from empty trailing line selects all
        setCanonicalSelectionAnchorFocus(el, plain.length, 0, OFFICE_TAG_PROFILE);
        assertEqual(getSelectedCanonicalText(el, OFFICE_TAG_PROFILE), sample, 'Shift+Home from empty trailing line selects whole segment');

        // Shift+End from line 1 selects all
        setCanonicalSelectionAnchorFocus(el, 0, plain.length, OFFICE_TAG_PROFILE);
        assertEqual(getSelectedCanonicalText(el, OFFICE_TAG_PROFILE), sample, 'Shift+End from start selects whole segment');

        // Word stepping across lines and chips
        const wordStart = advanceCanonicalWordOffset(el, 17, 1, OFFICE_TAG_PROFILE);
        assertEqual(wordStart, 18, 'word step right from line 2 start consumes A');
        const chipOffset = getChipCanonicalOffset(el.querySelector('.inline-tag'), el, OFFICE_TAG_PROFILE);
        assertEqual(chipOffset, 3, 'chip canonical offset exact with trailing sentinel');

        el.remove();
    }

    console.log(`\n═══ 4. Backspace / Delete touching chips, placeholders, spaces, NBSP, tab, newline (${mode}) ═══`);
    {
        const cases = [
            { label: 'backspace chip', init: 'A <b>x</b>', caret: 5, dir: 'backward', expected: 'A x</b>' },
            { label: 'forward delete chip', init: 'A <b>x</b>', caret: 2, dir: 'forward', expected: 'A x</b>' },
            { label: 'backspace placeholder', init: 'Hi {user}!', caret: 9, dir: 'backward', expected: 'Hi !' },
            { label: 'forward delete placeholder', init: 'Hi {user}!', caret: 3, dir: 'forward', expected: 'Hi !' },
            { label: 'backspace space', init: 'a b', caret: 2, dir: 'backward', expected: 'ab' },
            { label: 'backspace NBSP', init: 'a\u00A0b', caret: 2, dir: 'backward', expected: 'ab' },
            { label: 'backspace tab', init: 'a\tb', caret: 2, dir: 'backward', expected: 'ab' },
            { label: 'backspace newline', init: 'a\nb', caret: 2, dir: 'backward', expected: 'ab' },
            { label: 'forward delete newline', init: 'a\nb', caret: 1, dir: 'forward', expected: 'ab' },
            { label: 'backspace newline before trailing', init: 'a\n\n', caret: 3, dir: 'backward', expected: 'a\n' }
        ];

        for (const c of cases) {
            const profile = c.init.includes('{user}') ? PO_TAG_PROFILE : OFFICE_TAG_PROFILE;
            const el = makeEditor(c.init, profile, showSpaces);
            setCanonicalCaretOffset(el, c.caret, profile);
            // Verify caretNeedsCanonicalDelete runs without throwing
            const _needs = caretNeedsCanonicalDelete(el);
            assert(typeof _needs === 'boolean', `${c.label}: caretNeedsCanonicalDelete boolean`);
            const next = deleteCanonicalAroundCaret(el, c.dir, profile, { showSpaces });
            assertEqual(next, c.expected, `${c.label}: result`);
            assertEqual(extractPlainTextFromElement(el, profile), c.expected, `${c.label}: DOM extracts identically`);
            assertEqual(isTailAtEnd(el), c.expected.endsWith('\n'), `${c.label}: tail sentinel matches endsWith(\\n)`);
            el.remove();
        }
    }

    console.log(`\n═══ 5. Undo / Redo across newlines & sentinel sync (${mode}) ═══`);
    {
        const el = makeEditor('Hello', PO_TAG_PROFILE, showSpaces);
        seedSegmentUndoBaseline(el, 'Hello');

        recordSegmentEdit(el, 'Hello\n');
        recordSegmentEdit(el, 'Hello\nWorld');

        const u1 = undoSegmentEdit(el);
        assertEqual(u1, 'Hello\n', 'undo 1 restores trailing newline state');
        el.innerHTML = renderInlineTokens(u1, PO_TAG_PROFILE, { showSpaces });
        assert(isTailAtEnd(el), 'undo 1 renders tail sentinel');

        const u2 = undoSegmentEdit(el);
        assertEqual(u2, 'Hello', 'undo 2 restores single-line state');
        el.innerHTML = renderInlineTokens(u2, PO_TAG_PROFILE, { showSpaces });
        assertEqual(countTailSentinels(el), 0, 'undo 2 removes tail sentinel');

        const r1 = redoSegmentEdit(el);
        assertEqual(r1, 'Hello\n', 'redo 1 restores trailing newline state');
        el.innerHTML = renderInlineTokens(r1, PO_TAG_PROFILE, { showSpaces });
        assert(isTailAtEnd(el), 'redo 1 restores tail sentinel');

        const r2 = redoSegmentEdit(el);
        assertEqual(r2, 'Hello\nWorld', 'redo 2 restores line 2 text');
        el.innerHTML = renderInlineTokens(r2, PO_TAG_PROFILE, { showSpaces });
        assertEqual(countTailSentinels(el), 0, 'redo 2 clears tail sentinel');

        el.remove();
    }

    console.log(`\n═══ 6. Copy / Cut / Paste multiline & CRLF normalization (${mode}) ═══`);
    {
        const el = makeEditor('', OFFICE_TAG_PROFILE, showSpaces);
        const pastedRaw = 'Line 1\r\n<b>Line 2</b>\r\n';
        const normalized = pastedRaw.replace(/\r\n?/g, '\n');
        const merged = insertCanonicalAtSelection(el, normalized, OFFICE_TAG_PROFILE, { showSpaces });
        assertEqual(merged, 'Line 1\n<b>Line 2</b>\n', 'CRLF multiline paste normalized cleanly');
        assert(isTailAtEnd(el), 'multiline paste ending in \\n shows tail sentinel');

        setCanonicalSelectionAnchorFocus(el, 0, merged.length, OFFICE_TAG_PROFILE);
        const copied = getSelectedCanonicalText(el, OFFICE_TAG_PROFILE);
        assertEqual(copied, 'Line 1\n<b>Line 2</b>\n', 'copied canonical text has no <br> or ZWSP');
        assert(!copied.includes('<br') && !copied.includes('\u200B'), 'clipboard payload pure');
        el.remove();
    }

    console.log(`\n═══ 7. macOS dead-key accents & IME composition (${mode}) ═══`);
    {
        const el = makeEditor('Hola\n', PO_TAG_PROFILE, showSpaces);
        assert(isTailAtEnd(el), 'ready on empty line 2');
        assert(caretLooksLikePendingDiacritic('Hola\n´', 6), 'spacing acute on empty line 2 detected');
        assert(
            shouldDeferEditorDomProjection(null, false, 'Hola\n´', 6),
            'projection deferred while ´ is pending on line 2'
        );
        assert(
            shouldDeferEditorDomProjection({ isComposing: true }, false, 'Hola\ne', 6),
            'projection deferred during formal IME composition'
        );
        assert(
            !shouldDeferEditorDomProjection(null, false, 'Hola\né', 6),
            'projection resumes after composed é commits on line 2'
        );
        assert(
            !shouldDeferEditorDomProjection(null, false, 'Hola\nñ', 6),
            'projection resumes after composed ñ commits on line 2'
        );
        el.remove();
    }

    console.log(`\n═══ 8. Length limits never double-count sentinel (${mode}) ═══`);
    {
        const el = makeEditor('Hola\n', PO_TAG_PROFILE, showSpaces);
        const extracted = extractPlainTextFromElement(el, PO_TAG_PROFILE);
        assertEqual(extracted, 'Hola\n', 'extracted preserves single trailing \\n');
        const ev = evaluateLengthLimit(extracted, { maxCharsPerLine: 40, maxLines: 2 }, PO_TAG_PROFILE);
        assertEqual(ev.totalChars, 4, 'totalChars ignores trailing sentinel newline');
        assertEqual(ev.lineCount, 1, 'lineCount ignores empty open trailing line');

        el.innerHTML = 'Hola<br>';
        const evBogus = evaluateLengthLimit(extractPlainTextFromElement(el, PO_TAG_PROFILE), { maxLines: 1 }, PO_TAG_PROFILE);
        assertEqual(evBogus.totalChars, 4, 'bogus <br> adds 0 chars');
        assertEqual(evBogus.lineCount, 1, 'bogus <br> adds 0 lines');
        el.remove();
    }
}

console.log('\n═══ 9. Multi-subsegment & round-trip export integrity (PO, HTML, DOCX, XLIFF, TXT) ═══');
{
    const subSegs = [
        { original: 'First sentence.', joinSuffix: ' ', translation: '' },
        { original: 'Second sentence.', joinSuffix: '', translation: '' }
    ];
    for (const showSpaces of [false, true]) {
        const box1 = makeEditor('Primera frase.', PO_TAG_PROFILE, showSpaces);
        simulateEnter(box1, 14, 14, PO_TAG_PROFILE, showSpaces);
        // Delete back to remove trailing \n so subsegment join stays clean
        deleteCanonicalAroundCaret(box1, 'backward', PO_TAG_PROFILE, { showSpaces });

        const box2 = makeEditor('Segunda frase.', PO_TAG_PROFILE, showSpaces);
        subSegs[0].translation = extractPlainTextFromElement(box1, PO_TAG_PROFILE);
        subSegs[1].translation = extractPlainTextFromElement(box2, PO_TAG_PROFILE);

        const joined = joinSegmentTranslationsForExport(subSegs);
        assertEqual(
            joined,
            'Primera frase. Segunda frase.',
            `subsegment join exact after Enter+Backspace (${showSpaces ? 'ON' : 'OFF'})`
        );
        assert(!joined.includes('\u200B') && !joined.includes('<br'), 'zero sentinel/ZWSP leak in subsegment export');
        box1.remove();
        box2.remove();
    }

    // PO round-trip (subsegments joined by \n joinSuffix — zero double \n after Enter+Backspace)
    const poSrc = 'msgid "Line one\\nLine two"\nmsgstr ""\n';
    const poParsed = parsePoContent(poSrc);
    const poEntries = Array.isArray(poParsed) ? poParsed : poParsed.entries;
    applySentenceSegmentation(poEntries, { sourceLang: 'en', targetLang: 'es' });
    const poEl0 = makeEditor('Línea uno', PO_TAG_PROFILE, true);
    simulateEnter(poEl0, 9, 9, PO_TAG_PROFILE, true);
    deleteCanonicalAroundCaret(poEl0, 'backward', PO_TAG_PROFILE, { showSpaces: true });
    const poEl1 = makeEditor('Línea dos', PO_TAG_PROFILE, true);
    poEntries[0].sentenceSegments[0].translation = extractPlainTextFromElement(poEl0, PO_TAG_PROFILE);
    poEntries[0].sentenceSegments[1].translation = extractPlainTextFromElement(poEl1, PO_TAG_PROFILE);
    const poOut = reconstructPo(poEntries);
    assert(poOut.includes('msgstr "Línea uno\\nLínea dos"'), 'PO export preserves real \\n between subsegments without phantom trailing \\n');
    poEl0.remove();
    poEl1.remove();

    // PO round-trip (single unsplit segment with embedded real \n)
    const poSingle = parsePoContent('msgid "A\\nB"\nmsgstr ""\n');
    const poSingleEntries = Array.isArray(poSingle) ? poSingle : poSingle.entries;
    const poSingleEl = makeEditor('Uno\nDos', PO_TAG_PROFILE, true);
    poSingleEntries[0].sentenceSegments[0].translation = extractPlainTextFromElement(poSingleEl, PO_TAG_PROFILE);
    assert(reconstructPo(poSingleEntries).includes('msgstr "Uno\\nDos"'), 'PO single-segment export preserves embedded \\n');
    poSingleEl.remove();

    // HTML round-trip
    const htmlParsed = parseHtmlProject('<!DOCTYPE html><html><body><p>Hello world. Bye.</p></body></html>');
    applySentenceSegmentation(htmlParsed.entries, { sourceLang: 'en', targetLang: 'es' });
    const htmlEl0 = makeEditor('Hola mundo.', HTML_TAG_PROFILE, true);
    const htmlEl1 = makeEditor('Adiós.', HTML_TAG_PROFILE, false);
    htmlParsed.entries[0].sentenceSegments[0].translation = extractPlainTextFromElement(htmlEl0, HTML_TAG_PROFILE);
    htmlParsed.entries[0].sentenceSegments[1].translation = extractPlainTextFromElement(htmlEl1, HTML_TAG_PROFILE);
    const htmlOut = reconstructHtml(htmlParsed.entries, htmlParsed.htmlNodeMap, htmlParsed.doc);
    assert(htmlOut.includes('Hola mundo. Adiós.'), 'HTML export joins subsegments cleanly');
    assert(!htmlOut.includes('data-caret-tail'), 'HTML export never contains data-caret-tail');
    htmlEl0.remove();
    htmlEl1.remove();

    // DOCX round-trip
    const dZip = new JSZip();
    dZip.file('[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>');
    dZip.file('_rels/.rels', '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>');
    dZip.file('word/document.xml', '<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Hello world. Next line.</w:t></w:r></w:p></w:body></w:document>');
    const dBuf = await dZip.generateAsync({ type: 'arraybuffer' });
    const dParsed = await parseDocxContent(dBuf);
    applySentenceSegmentation(dParsed.entries, { sourceLang: 'en', targetLang: 'es' });
    const dEl0 = makeEditor('Hola mundo.', OFFICE_TAG_PROFILE, true);
    const dEl1 = makeEditor('Siguiente línea.', OFFICE_TAG_PROFILE, true);
    dParsed.entries[0].sentenceSegments[0].translation = extractPlainTextFromElement(dEl0, OFFICE_TAG_PROFILE);
    dParsed.entries[0].sentenceSegments[1].translation = extractPlainTextFromElement(dEl1, OFFICE_TAG_PROFILE);
    const dOutBlob = await reconstructDocx(dParsed.entries, dParsed.nodeMap, dParsed.originalXml, dParsed.zip, dParsed.headerFooterData);
    const dOutZip = await JSZip.loadAsync(await dOutBlob.arrayBuffer());
    const dOutXml = await dOutZip.file('word/document.xml').async('string');
    assert(dOutXml.includes('Hola mundo. Siguiente línea.'), 'DOCX export joins subsegments cleanly');
    assert(!dOutXml.includes('data-caret-tail') && !dOutXml.includes('\u200B'), 'DOCX export free of sentinel/ZWSP');
    dEl0.remove();
    dEl1.remove();

    // XLIFF round-trip
    const xlfSrc = `<?xml version="1.0" encoding="UTF-8"?><xliff version="1.2" xmlns="urn:oasis:names:tc:xliff:document:1.2"><file source-language="en" target-language="es" datatype="plaintext" original="t"><body><trans-unit id="1"><source>Hello. World.</source><target></target></trans-unit></body></file></xliff>`;
    const xlfParsed = parseXliffContent(xlfSrc);
    applySentenceSegmentation(xlfParsed.entries, { sourceLang: 'en', targetLang: 'es' });
    const xEl0 = makeEditor('Hola.', XLIFF_TAG_PROFILE, true);
    const xEl1 = makeEditor('Mundo.', XLIFF_TAG_PROFILE, false);
    xlfParsed.entries[0].sentenceSegments[0].translation = extractPlainTextFromElement(xEl0, XLIFF_TAG_PROFILE);
    xlfParsed.entries[0].sentenceSegments[1].translation = extractPlainTextFromElement(xEl1, XLIFF_TAG_PROFILE);
    const xlfOut = reconstructXliff(xlfParsed.entries, 'en', 'es', xlfParsed.originalXml || xlfSrc);
    assert(xlfOut.includes('Hola. Mundo.'), 'XLIFF export joins subsegments cleanly');
    assert(!xlfOut.includes('data-caret-tail') && !xlfOut.includes('\u200B'), 'XLIFF export free of sentinel/ZWSP');
    xEl0.remove();
    xEl1.remove();

    // TXT round-trip
    const txtSrc = 'First line\nSecond line';
    const txtEntries = parseTxtContent(txtSrc);
    applySentenceSegmentation(txtEntries, { sourceLang: 'en', targetLang: 'es' });
    const tEl0 = makeEditor('Primera línea', PO_TAG_PROFILE, true);
    const tEl1 = makeEditor('Segunda línea', PO_TAG_PROFILE, false);
    txtEntries[0].sentenceSegments[0].translation = extractPlainTextFromElement(tEl0, PO_TAG_PROFILE);
    txtEntries[1].sentenceSegments[0].translation = extractPlainTextFromElement(tEl1, PO_TAG_PROFILE);
    const txtOut = reconstructTxt(txtEntries, txtSrc);
    assertEqual(txtOut, 'Primera línea\nSegunda línea', 'TXT export round-trips cleanly with zero phantom newlines');
    tEl0.remove();
    tEl1.remove();
}

console.log(`\n────────────────────────────────────────\nMultiline caret & Show spaces torture suite: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
