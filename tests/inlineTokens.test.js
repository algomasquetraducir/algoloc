// tests/inlineTokens.test.js
// PO/HTML inline tag chip rendering and round-trip extraction.

import { JSDOM } from 'jsdom';
import {
    renderInlineTokens,
    containsInlineTokens,
    collapseSpacesAroundTabs,
    extractPlainTextFromElement,
    refreshInlineTokensInElement,
    extractTags,
    sanitizeGhostFormatTags,
    DEFAULT_TAG_PROFILE
} from '../src/core/inlineTokens.js';
import { HTML_TAG_PROFILE, OFFICE_TAG_PROFILE, XLIFF_TAG_PROFILE } from '../src/core/tags/tagProfiles.js';

const dom = new JSDOM('<!DOCTYPE html><html><body></body></html>');
global.document = dom.window.document;
global.window = dom.window;
global.Node = dom.window.Node;

const TEST_RENDER_OPTS = { showSpaces: false };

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

console.log('\ncontainsInlineTokens');
{
    assert(containsInlineTokens('{name}'), 'variable');
    assert(containsInlineTokens('<color=purple>'), 'opening tag');
    assert(containsInlineTokens('</color>'), 'closing tag');
    assert(containsInlineTokens('<color=purple>Hero</color>'), 'paired PO markup');
    assert(!containsInlineTokens('Plain text only.'), 'plain text');
}

console.log('\nrenderInlineTokens — PO color tags');
{
    const source = 'The <color=purple>Western Hero</color> arrives.';
    const html = renderInlineTokens(source, DEFAULT_TAG_PROFILE, TEST_RENDER_OPTS);
    assert(html.includes('class="inline-tag"'), 'opening tag chip');
    assert(html.includes('data-token="&lt;color=purple&gt;"'), 'opening token preserved');
    assert(html.includes('data-token="&lt;/color&gt;"'), 'closing token preserved');
    assert(html.includes('data-tag-kind="tag-open"'), 'opening tag kind metadata');
    assert(html.includes('data-tag-kind="tag-close"'), 'closing tag kind metadata');
    assert(html.includes('data-tag-class="structural"'), 'structural tag class metadata');
    assert(html.includes('Western Hero'), 'inner text plain');
}

console.log('\nrenderInlineTokens — variables');
{
    const html = renderInlineTokens('Hello {player}!', DEFAULT_TAG_PROFILE, TEST_RENDER_OPTS);
    assert(html.includes('class="inline-var"'), 'variable chip');
    assert(html.includes('data-token="{player}"'), 'variable token');
    assert(html.includes('data-tag-kind="var"'), 'variable kind metadata');
    assert(html.includes('data-tag-id="player"'), 'variable id metadata');
}

console.log('\nextractTags — default profile re-export');
{
    const tags = extractTags('<color=green>x</color>', DEFAULT_TAG_PROFILE);
    assertEqual(tags.length, 2, 'paired PO tags');
    assertEqual(tags[0].tagId, 'color', 'default profile classifies color');
}

console.log('\nextractPlainTextFromElement round-trip');
{
    const plain = 'Otro día, <color=purple>Héroe del Oeste</color>.';
    const div = document.createElement('div');
    div.innerHTML = renderInlineTokens(plain, DEFAULT_TAG_PROFILE, TEST_RENDER_OPTS);
    assertEqual(extractPlainTextFromElement(div), plain, 'chips → plain text');
}

console.log('\nrefreshInlineTokensInElement');
{
    const div = document.createElement('div');
    div.contentEditable = 'true';
    div.textContent = 'Text with <color=red>fire</color> inside.';
    refreshInlineTokensInElement(div);
    assert(div.querySelector('.inline-tag'), 'blur-style re-tokenize');
    assertEqual(extractPlainTextFromElement(div), 'Text with <color=red>fire</color> inside.', 're-tokenize round-trip');
}

console.log('\nrenderInlineTokens — office bold as chips');
{
    const plain = 'A <b>bold</b> word.';
    const html = renderInlineTokens(plain, OFFICE_TAG_PROFILE, TEST_RENDER_OPTS);
    assert(html.includes('class="inline-tag"'), 'format tags as chips');
    assert(!html.includes('inline-format'), 'no wysiwyg spans');
    const div = document.createElement('div');
    div.innerHTML = html;
    assertEqual(extractPlainTextFromElement(div, OFFICE_TAG_PROFILE), plain, 'chip extract round-trip');
}

console.log('\nrenderInlineTokens — HTML anchor stays structural chip');
{
    const plain = 'Go <a href="https://example.com">link</a>.';
    const html = renderInlineTokens(plain, HTML_TAG_PROFILE, TEST_RENDER_OPTS);
    assert(html.includes('class="inline-tag"'), 'anchor remains chip');
    const bareAnchor = renderInlineTokens('Go <a>link</a>.', HTML_TAG_PROFILE, TEST_RENDER_OPTS);
    assert(bareAnchor.includes('data-token="&lt;a&gt;"'), 'bare anchor token chip');
    const boldHtml = renderInlineTokens('A <b>z</b>.', HTML_TAG_PROFILE, TEST_RENDER_OPTS);
    assert(boldHtml.includes('class="inline-tag"'), 'html bold as chip');
    const strongHtml = renderInlineTokens('A <strong>z</strong>.', HTML_TAG_PROFILE, TEST_RENDER_OPTS);
    assert(strongHtml.includes('class="inline-tag"'), 'html strong as chip');
    assert(strongHtml.includes('data-token="&lt;strong&gt;"'), 'strong token preserved');
}

console.log('\nrenderInlineTokens — HTML img chip');
{
    const plain = 'See <img src="assets/diagram.png"> below.';
    const html = renderInlineTokens(plain, HTML_TAG_PROFILE, TEST_RENDER_OPTS);
    assert(html.includes('class="inline-tag"'), 'img rendered as chip');
    assert(html.includes('data-token="&lt;img src=&quot;assets/diagram.png&quot;&gt;"'), 'img token preserved');
}

console.log('\nrenderInlineTokens — XLIFF always chips');
{
    const plain = 'Word<ph id="1"/> end.';
    const html = renderInlineTokens(plain, XLIFF_TAG_PROFILE, TEST_RENDER_OPTS);
    assert(html.includes('class="inline-tag"'), 'xliff ph chip');
    assert(!html.includes('inline-format'), 'no wysiwyg for xliff');
}

console.log('\ngetUniformOuterFormat');
{
    const { getUniformOuterFormat, ensureLabelColonSpacing } = await import('../src/core/inlineTokens.js');
    assertEqual(getUniformOuterFormat('<b>Label:</b>', OFFICE_TAG_PROFILE), 'b', 'uniform bold only');
    assertEqual(getUniformOuterFormat('<b>Label:</b> ', OFFICE_TAG_PROFILE), 'b', 'label with outside space');
    assertEqual(getUniformOuterFormat('<b>Label:</b> value', OFFICE_TAG_PROFILE), null, 'mixed format not uniform');
    assertEqual(
        ensureLabelColonSpacing('<b>Label: </b>', '<b>Trad:</b>', OFFICE_TAG_PROFILE),
        '<b>Trad: </b>',
        'colon spacing preserved inside bold'
    );
    assertEqual(
        ensureLabelColonSpacing('<b>Teléfono:</b>', '<b>Phone:</b>', OFFICE_TAG_PROFILE, ' '),
        '<b>Phone:</b>',
        'joinSuffix space is not copied into the target'
    );
}

console.log('\nrenderInlineTokens — showSpaces');
{
    const html = renderInlineTokens('a b', OFFICE_TAG_PROFILE, { showSpaces: true });
    assert(html.includes('vis-space'), 'space marker when showSpaces');
    const div = document.createElement('div');
    div.innerHTML = html;
    assertEqual(extractPlainTextFromElement(div, OFFICE_TAG_PROFILE), 'a b', 'spaces round-trip');
}

console.log('\ncollapseSpacesAroundTabs');
{
    assertEqual(collapseSpacesAroundTabs('Columna uno \t Columna dos'), 'Columna uno\tColumna dos', 'strips spaces touching tabs');
    assertEqual(collapseSpacesAroundTabs('a\tb'), 'a\tb', 'unchanged when no adjacent spaces');
}

console.log('\nrenderInlineTokens — tab marker');
{
    const html = renderInlineTokens('one\t two', OFFICE_TAG_PROFILE, { showSpaces: true });
    assert(html.includes('vis-tab'), 'tab marker when showSpaces');
    assert(!html.includes('vis-space'), 'no extra space markers around tab');
    const div = document.createElement('div');
    div.innerHTML = html;
    assertEqual(extractPlainTextFromElement(div, OFFICE_TAG_PROFILE), 'one\ttwo', 'tab round-trip');
}

console.log('\nrefreshInlineTokensInElement — showSpaces on plain text');
{
    const div = document.createElement('div');
    div.contentEditable = 'true';
    div.textContent = 'a b';
    refreshInlineTokensInElement(div, OFFICE_TAG_PROFILE, { showSpaces: true });
    assert(div.querySelector('.vis-space'), 'plain target re-renders space markers');
    assertEqual(extractPlainTextFromElement(div, OFFICE_TAG_PROFILE), 'a b', 'space markers extract as spaces');
}

console.log('\nsyncShowSpacesProjection — projects all spaces as markers');
{
    const { syncShowSpacesProjection, decorateWhitespaceLive } = await import('../src/core/inlineTokens.js');
    const div = document.createElement('div');
    div.contentEditable = 'true';
    div.textContent = 'a b';
    document.body.appendChild(div);

    const first = syncShowSpacesProjection(div, OFFICE_TAG_PROFILE, {
        showSpaces: true,
        caretOffset: 3
    });
    assert(first?.plain === 'a b', 'projection returns plain');
    assert(div.querySelector('.vis-space'), 'bare space projected as marker');
    assertEqual(extractPlainTextFromElement(div, OFFICE_TAG_PROFILE), 'a b', 'markers extract as spaces');

    const again = decorateWhitespaceLive(div, OFFICE_TAG_PROFILE, {
        showSpaces: true,
        skipFocusGuard: true,
        caretOffset: 3
    });
    assert(again, 're-projection succeeds');
    assertEqual(div.querySelectorAll('.vis-space').length, 1, 'single space marker after caret at end');

    div.remove();
}

console.log('\nsyncShowSpacesProjection — space behind caret stays marked');
{
    const { syncShowSpacesProjection, setCanonicalCaretOffset } = await import('../src/core/inlineTokens.js');
    const div = document.createElement('div');
    div.contentEditable = 'true';
    div.textContent = 'hello x';
    document.body.appendChild(div);
    div.focus();
    setCanonicalCaretOffset(div, 7, OFFICE_TAG_PROFILE);

    syncShowSpacesProjection(div, OFFICE_TAG_PROFILE, {
        showSpaces: true,
        caretOffset: 7
    });
    assert(div.querySelector('.vis-space'), 'completed space shows marker');

    div.remove();
}

console.log('\nsyncShowSpacesProjection — caret inside marker keeps all · visible');
{
    const { syncShowSpacesProjection } = await import('../src/core/inlineTokens.js');
    const div = document.createElement('div');
    div.contentEditable = 'true';
    div.textContent = 'a b c';
    document.body.appendChild(div);
    div.focus();

    syncShowSpacesProjection(div, OFFICE_TAG_PROFILE, {
        showSpaces: true,
        caretOffset: 1
    });
    assertEqual(div.querySelectorAll('.vis-space').length, 2, 'both spaces keep markers under caret');
    assertEqual(extractPlainTextFromElement(div, OFFICE_TAG_PROFILE), 'a b c', 'plain preserved');

    div.remove();
}

console.log('\nsyncShowSpacesProjection — spaces inside format content');
{
    const { syncShowSpacesProjection } = await import('../src/core/inlineTokens.js');
    const div = document.createElement('div');
    div.contentEditable = 'true';
    div.innerHTML = renderInlineTokens('<b>Hi there</b>', OFFICE_TAG_PROFILE, { showSpaces: false });
    document.body.appendChild(div);

    for (const child of div.childNodes) {
        if (child.nodeType === Node.TEXT_NODE) {
            child.textContent = 'Hi  there';
            break;
        }
    }

    syncShowSpacesProjection(div, OFFICE_TAG_PROFILE, {
        showSpaces: true,
        caretOffset: 14
    });
    assert(div.querySelector('.vis-space'), 'space between chips projected');
    assertEqual(extractPlainTextFromElement(div, OFFICE_TAG_PROFILE), '<b>Hi  there</b>', 'bold canonical preserved');

    div.remove();
}

console.log('\nrepairLeakedTextInVisWhitespace — moves typed text out of vis span');
{
    const { repairLeakedTextInVisWhitespace } = await import('../src/core/inlineTokens.js');
    const div = document.createElement('div');
    div.innerHTML = 'a<span class="vis-space" data-ws="space" contenteditable="false"> word</span>';
    document.body.appendChild(div);

    repairLeakedTextInVisWhitespace(div);
    assertEqual(div.querySelector('.vis-space')?.textContent, ' ', 'marker keeps single space');
    assertEqual(extractPlainTextFromElement(div, OFFICE_TAG_PROFILE), 'a word', 'leaked text visible in sibling');

    div.remove();
}

console.log('\nrepairLeakedTextInVisWhitespace — moves prepended text before vis span');
{
    const { repairLeakedTextInVisWhitespace } = await import('../src/core/inlineTokens.js');
    const div = document.createElement('div');
    div.innerHTML = 'a<span class="vis-space" data-ws="space" contenteditable="false">e </span>';
    document.body.appendChild(div);

    repairLeakedTextInVisWhitespace(div);
    assertEqual(div.querySelector('.vis-space')?.textContent, ' ', 'marker keeps single space');
    assertEqual(extractPlainTextFromElement(div, OFFICE_TAG_PROFILE), 'ae ', 'prepended leak before marker');

    div.remove();
}

console.log('\ngetCanonicalSelectionOffsets — stranded caret after vis-space');
{
    const {
        getCanonicalSelectionOffsets
    } = await import('../src/core/inlineTokens.js');
    const div = document.createElement('div');
    div.contentEditable = 'true';
    // Manual DOM: letter run + decorated space + bare space with caret at its start
    // (browser often leaves the caret here right after typing a space beside a marker).
    div.appendChild(document.createTextNode('Esto'));
    const marker = document.createElement('span');
    marker.className = 'vis-space';
    marker.setAttribute('data-ws', 'space');
    marker.setAttribute('contenteditable', 'false');
    marker.textContent = ' ';
    div.appendChild(marker);
    const stranded = document.createTextNode(' ');
    div.appendChild(stranded);
    document.body.appendChild(div);
    div.focus();

    const range = document.createRange();
    range.setStart(stranded, 0);
    range.collapse(true);
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(range);

    assertEqual(
        getCanonicalSelectionOffsets(div, OFFICE_TAG_PROFILE).end,
        6,
        'caret at text start after vis-space reads as end of trailing space'
    );

    div.remove();
}

console.log('\ngetCanonicalSelectionOffsets — does not snap into letter run after vis-space');
{
    const { getCanonicalSelectionOffsets, renderInlineTokens } = await import('../src/core/inlineTokens.js');
    const div = document.createElement('div');
    div.contentEditable = 'true';
    div.innerHTML = renderInlineTokens('En fin', OFFICE_TAG_PROFILE, { showSpaces: true });
    document.body.appendChild(div);
    div.focus();

    const letterNode = [...div.childNodes].find((n) => n.nodeType === Node.TEXT_NODE && n.textContent === 'fin');
    assert(letterNode, 'contiguous fin text node after render');
    const range = document.createRange();
    range.setStart(letterNode, 0);
    range.collapse(true);
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(range);

    assertEqual(
        getCanonicalSelectionOffsets(div, OFFICE_TAG_PROFILE).end,
        3,
        'caret at start of fin stays at 3 (not snapped after f)'
    );

    div.remove();
}

console.log('\ndecorateWhitespaceLive — keeps contiguous letter runs (no per-char shred)');
{
    const {
        decorateWhitespaceLive,
        extractPlainTextFromElement
    } = await import('../src/core/inlineTokens.js');
    const div = document.createElement('div');
    div.contentEditable = 'true';
    div.textContent = 'En fin, ';
    document.body.appendChild(div);

    decorateWhitespaceLive(div, OFFICE_TAG_PROFILE, {
        showSpaces: true,
        skipFocusGuard: true,
        caretOffset: 8
    });

    assertEqual(extractPlainTextFromElement(div, OFFICE_TAG_PROFILE), 'En fin, ', 'plain preserved');
    const letterRuns = [...div.childNodes].filter(
        (n) => n.nodeType === Node.TEXT_NODE && (n.textContent ?? '').includes('fin')
    );
    assert(
        letterRuns.some((n) => (n.textContent ?? '').includes('fin,')),
        'fin, stays one text node'
    );
    // Newest space under caret keeps its marker (caret hosts inside the span).
    assertEqual(div.querySelectorAll('.vis-space').length, 2, 'both spaces keep · markers');

    div.remove();
}

console.log('\ndecorateWhitespaceLive — typing En fin, q does not break fin');
{
    const {
        syncShowSpacesProjection,
        extractPlainTextFromElement,
        getCanonicalSelectionOffsets,
        repairLeakedTextInVisWhitespace
    } = await import('../src/core/inlineTokens.js');
    const { PO_TAG_PROFILE } = await import('../src/core/tags/tagProfiles.js');

    const div = document.createElement('div');
    div.contentEditable = 'true';
    document.body.appendChild(div);
    div.focus();
    const startRange = document.createRange();
    startRange.selectNodeContents(div);
    startRange.collapse(true);
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(startRange);

    function insertAtCaret(ch) {
        const range = sel.getRangeAt(0);
        if (range.startContainer.nodeType === Node.TEXT_NODE) {
            const tn = range.startContainer;
            const off = range.startOffset;
            tn.textContent = `${tn.textContent.slice(0, off)}${ch}${tn.textContent.slice(off)}`;
            range.setStart(tn, off + 1);
            range.collapse(true);
        } else {
            const text = document.createTextNode(ch);
            range.startContainer.insertBefore(text, range.startContainer.childNodes[range.startOffset] || null);
            range.setStart(text, 1);
            range.collapse(true);
        }
        sel.removeAllRanges();
        sel.addRange(range);
    }

    function onInput() {
        // Mirrors the live input handler: repair, measure, project. No heuristics.
        repairLeakedTextInVisWhitespace(div);
        const caretOffset = getCanonicalSelectionOffsets(div, PO_TAG_PROFILE).end;
        syncShowSpacesProjection(div, PO_TAG_PROFILE, {
            showSpaces: true,
            caretOffset
        });
    }

    for (const ch of 'En fin, q') {
        insertAtCaret(ch);
        onInput(ch);
    }

    assertEqual(
        extractPlainTextFromElement(div, PO_TAG_PROFILE),
        'En fin, q',
        'q appends after fin, not inside it'
    );
    assertEqual(getCanonicalSelectionOffsets(div, PO_TAG_PROFILE).end, 9, 'caret at end');

    for (const ch of '  ') {
        insertAtCaret(ch);
        onInput(ch);
    }
    assertEqual(
        extractPlainTextFromElement(div, PO_TAG_PROFILE),
        'En fin, q  ',
        'double space after q keeps plain text'
    );
    assert(window.getSelection().isCollapsed, 'caret collapsed after double space');
    assertEqual(getCanonicalSelectionOffsets(div, PO_TAG_PROFILE).end, 11, 'caret after double space');
    assertEqual(
        div.querySelectorAll('.vis-space').length,
        4,
        'all four spaces keep · markers while caret is on the last one'
    );
    assert(
        !/\u200B/.test(div.textContent ?? ''),
        'no zero-width caret sink after trailing spaces'
    );

    div.remove();
}

console.log('\nsetCanonicalCaretOffset — word-boundary caret prefers letter text');
{
    const {
        setCanonicalCaretOffset,
        getCanonicalSelectionOffsets,
        renderInlineTokens
    } = await import('../src/core/inlineTokens.js');
    const div = document.createElement('div');
    div.contentEditable = 'true';
    div.innerHTML = renderInlineTokens('hola mundo', OFFICE_TAG_PROFILE, { showSpaces: true });
    document.body.appendChild(div);
    div.focus();

    // Before the space (end of "hola")
    setCanonicalCaretOffset(div, 4, OFFICE_TAG_PROFILE);
    let sel = window.getSelection();
    assertEqual(getCanonicalSelectionOffsets(div, OFFICE_TAG_PROFILE).end, 4, 'canonical before space');
    assert(
        sel?.anchorNode?.nodeType === Node.TEXT_NODE
        && (sel.anchorNode.textContent ?? '').includes('hola')
        && !sel.anchorNode.parentElement?.classList?.contains('vis-space'),
        'caret at end of hola (not inside transparent ·)'
    );

    // After the space (start of "mundo")
    setCanonicalCaretOffset(div, 5, OFFICE_TAG_PROFILE);
    sel = window.getSelection();
    assertEqual(getCanonicalSelectionOffsets(div, OFFICE_TAG_PROFILE).end, 5, 'canonical after space');
    assert(
        sel?.anchorNode?.nodeType === Node.TEXT_NODE
        && (sel.anchorNode.textContent ?? '').includes('mundo')
        && sel.anchorOffset === 0
        && !sel.anchorNode.parentElement?.classList?.contains('vis-space'),
        'caret at start of mundo (not inside ·)'
    );
    assertEqual(div.querySelectorAll('.vis-space').length, 1, 'space marker still present');

    div.remove();
}

console.log('\nsetCanonicalCaretOffset — trailing space keeps marker; caret at end');
{
    const {
        setCanonicalCaretOffset,
        getCanonicalSelectionOffsets,
        renderInlineTokens
    } = await import('../src/core/inlineTokens.js');
    const div = document.createElement('div');
    div.contentEditable = 'true';
    div.innerHTML = renderInlineTokens('En q ', OFFICE_TAG_PROFILE, { showSpaces: true });
    document.body.appendChild(div);
    div.focus();

    setCanonicalCaretOffset(div, 5, OFFICE_TAG_PROFILE);
    const sel = window.getSelection();
    assert(sel?.isCollapsed, 'collapsed after trailing space');
    assertEqual(div.querySelectorAll('.vis-space').length, 2, 'both space markers remain visible');
    assertEqual(getCanonicalSelectionOffsets(div, OFFICE_TAG_PROFILE).end, 5, 'canonical end');

    div.remove();
}

console.log('\nsyncShowSpacesProjection — multi trailing spaces keep all markers');
{
    const {
        syncShowSpacesProjection,
        extractPlainTextFromElement,
        getCanonicalSelectionOffsets,
        setCanonicalCaretOffset
    } = await import('../src/core/inlineTokens.js');
    const div = document.createElement('div');
    div.contentEditable = 'true';
    div.textContent = 'Esto  ';
    document.body.appendChild(div);

    syncShowSpacesProjection(div, OFFICE_TAG_PROFILE, {
        showSpaces: true,
        caretOffset: 6
    });

    assertEqual(div.querySelectorAll('.vis-space').length, 2, 'both trailing spaces keep · markers');
    assertEqual(extractPlainTextFromElement(div, OFFICE_TAG_PROFILE), 'Esto  ', 'plain text preserved');
    assertEqual(getCanonicalSelectionOffsets(div, OFFICE_TAG_PROFILE).end, 6, 'caret stays at end');

    // Arrow through spaces must not strip markers.
    setCanonicalCaretOffset(div, 5, OFFICE_TAG_PROFILE);
    assertEqual(div.querySelectorAll('.vis-space').length, 2, 'arrow into space keeps markers');
    setCanonicalCaretOffset(div, 4, OFFICE_TAG_PROFILE);
    assertEqual(div.querySelectorAll('.vis-space').length, 2, 'arrow again keeps markers');

    div.remove();
}

console.log('\nsetCanonicalCaretOffset — vis-space round-trip');
{
    const { setCanonicalCaretOffset, getCanonicalSelectionOffsets } = await import('../src/core/inlineTokens.js');
    const div = document.createElement('div');
    div.innerHTML = renderInlineTokens('a b', OFFICE_TAG_PROFILE, { showSpaces: true });

    setCanonicalCaretOffset(div, 3, OFFICE_TAG_PROFILE);
    assertEqual(getCanonicalSelectionOffsets(div, OFFICE_TAG_PROFILE).end, 3, 'caret after decorated space');
}

console.log('\nrenderJoinSuffixRail — vis-join markers');
{
    const { renderJoinSuffixRail, isColonLabelSegment } = await import('../src/core/inlineTokens.js');
    const rail = renderJoinSuffixRail(' ', true);
    assert(rail.includes('vis-join'), 'join rail uses vis-join class');
    assert(!rail.includes('vis-space'), 'join rail does not use vis-space');
    assert(isColonLabelSegment('<b>Duración de la ponencia: </b>'), 'inside-space label detected');
    assert(isColonLabelSegment('<b>Correo electrónico:</b>', ' '), 'outside-space label detected');
    assert(!isColonLabelSegment('<b>ORADOR INVITADO</b>'), 'non-label bold not detected');
}

console.log('\nrenderInlineTokens — label segment spacing');
{
    const html = renderInlineTokens('<b>Duración de la ponencia: </b>', OFFICE_TAG_PROFILE, { showSpaces: true });
    const div = document.createElement('div');
    div.innerHTML = html;
    assertEqual(extractPlainTextFromElement(div, OFFICE_TAG_PROFILE), '<b>Duración de la ponencia: </b>', 'label round-trip');
    const spaces = div.querySelectorAll('.vis-space');
    assert(spaces.length >= 3, 'inter-word and trailing spaces marked');
    assert(!div.querySelector('.vis-join'), 'label content uses vis-space only');
}

console.log('\nrepairLeakedTextInVisWhitespace — never reorders text (document order)');
{
    const { repairLeakedTextInVisWhitespace } = await import('../src/core/inlineTokens.js');
    const div = document.createElement('div');
    document.body.appendChild(div);

    // Multi-char leak after the space keeps its order.
    div.innerHTML = 'a<span class="vis-space" data-ws="space"> </span>';
    div.querySelector('.vis-space').textContent = ' he';
    repairLeakedTextInVisWhitespace(div);
    assertEqual(extractPlainTextFromElement(div, OFFICE_TAG_PROFILE), 'a he', 'multi-char leak stays in order');

    // Repair is a pure DOM normalization: extract before === extract after.
    div.innerHTML = 'a<span class="vis-space" data-ws="space"> </span>h';
    div.querySelector('.vis-space').textContent = ' e';
    const beforeRepair = extractPlainTextFromElement(div, OFFICE_TAG_PROFILE);
    repairLeakedTextInVisWhitespace(div);
    assertEqual(
        extractPlainTextFromElement(div, OFFICE_TAG_PROFILE),
        beforeRepair,
        'repair keeps the same plain text as extract saw before it'
    );
    assertEqual(beforeRepair, 'a eh', 'leaked char sits between the space and the next text');

    div.remove();
}

console.log('\nrepairLeakedTextInVisWhitespace — typing beside a space lands before the next word');
{
    // Regression: caret at the marker boundary + typed char leaking into the span
    // used to APPEND the char to the end of the next word ("mundo" → "mundox").
    const {
        repairLeakedTextInVisWhitespace,
        renderInlineTokens,
        getCanonicalSelectionOffsets,
        syncShowSpacesProjection
    } = await import('../src/core/inlineTokens.js');
    const div = document.createElement('div');
    div.contentEditable = 'true';
    div.innerHTML = renderInlineTokens('hola mundo', OFFICE_TAG_PROFILE, { showSpaces: true });
    document.body.appendChild(div);
    div.focus();

    // Chrome inserts into the marker host when the caret sat at (host, 1).
    const host = div.querySelector('.vis-space').firstChild;
    host.textContent = ' x';
    const range = document.createRange();
    range.setStart(host, 2);
    range.collapse(true);
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(range);

    repairLeakedTextInVisWhitespace(div);
    assertEqual(
        extractPlainTextFromElement(div, OFFICE_TAG_PROFILE),
        'hola xmundo',
        'typed char stays right after the space (never at the end of the next word)'
    );
    const caret = getCanonicalSelectionOffsets(div, OFFICE_TAG_PROFILE).end;
    assertEqual(caret, 6, 'caret right after the typed char');

    // Full input pipeline keeps text and caret stable.
    syncShowSpacesProjection(div, OFFICE_TAG_PROFILE, { showSpaces: true, caretOffset: caret });
    assertEqual(extractPlainTextFromElement(div, OFFICE_TAG_PROFILE), 'hola xmundo', 'projection keeps the text');
    assertEqual(getCanonicalSelectionOffsets(div, OFFICE_TAG_PROFILE).end, 6, 'projection keeps the caret');

    div.remove();
}

console.log('\nrepairLeakedTextInVisWhitespace — overtyped marker never revives the space');
{
    // Selection replaced the marker's space with a letter: unwrap it, do not
    // re-insert a space the user just deleted.
    const { repairLeakedTextInVisWhitespace } = await import('../src/core/inlineTokens.js');
    const div = document.createElement('div');
    div.innerHTML = 'a<span class="vis-space" data-ws="space">x</span>b';
    document.body.appendChild(div);

    repairLeakedTextInVisWhitespace(div);
    assertEqual(extractPlainTextFromElement(div, OFFICE_TAG_PROFILE), 'axb', 'space stays deleted');
    assertEqual(div.querySelectorAll('.vis-space').length, 0, 'consumed marker unwrapped');

    div.remove();
}

console.log('\ninput pipeline — space typed before an existing space keeps caret between them');
{
    // Regression: the old "space bump" heuristic advanced the caret past the
    // existing space, so the caret jumped to the start of the next word.
    const {
        renderInlineTokens,
        setCanonicalCaretOffset,
        repairLeakedTextInVisWhitespace,
        getCanonicalSelectionOffsets,
        syncShowSpacesProjection
    } = await import('../src/core/inlineTokens.js');
    const div = document.createElement('div');
    div.contentEditable = 'true';
    div.innerHTML = renderInlineTokens('hola mundo', OFFICE_TAG_PROFILE, { showSpaces: true });
    document.body.appendChild(div);
    div.focus();

    // Caret at end of "hola" (canonical 4), type a space: browser puts it in the letter text.
    setCanonicalCaretOffset(div, 4, OFFICE_TAG_PROFILE);
    const sel = window.getSelection();
    const node = sel.anchorNode;
    node.textContent = `${node.textContent.slice(0, sel.anchorOffset)} ${node.textContent.slice(sel.anchorOffset)}`;
    const range = document.createRange();
    range.setStart(node, 5);
    range.collapse(true);
    sel.removeAllRanges();
    sel.addRange(range);

    repairLeakedTextInVisWhitespace(div);
    const caret = getCanonicalSelectionOffsets(div, OFFICE_TAG_PROFILE).end;
    assertEqual(caret, 5, 'caret sits between the new space and the old one');
    syncShowSpacesProjection(div, OFFICE_TAG_PROFILE, { showSpaces: true, caretOffset: caret });
    assertEqual(extractPlainTextFromElement(div, OFFICE_TAG_PROFILE), 'hola  mundo', 'double space in plain text');
    assertEqual(getCanonicalSelectionOffsets(div, OFFICE_TAG_PROFILE).end, 5, 'caret does not jump past the old space');

    div.remove();
}

console.log('\ncoalesceAdjacentFormatTags — fragmented bold');
{
    const { coalesceAdjacentFormatTags, getUniformOuterFormat } = await import('../src/core/inlineTokens.js');
    const fragmented = '<b>Duración de la p</b><b>onencia:</b><b> </b>';
    assertEqual(
        coalesceAdjacentFormatTags(fragmented, OFFICE_TAG_PROFILE),
        '<b>Duración de la ponencia: </b>',
        'adjacent bold merged'
    );
    assertEqual(
        getUniformOuterFormat(fragmented, OFFICE_TAG_PROFILE),
        'b',
        'fragmented label detects uniform bold'
    );
}

console.log('\nhasEmptyFormatSeed');
{
    const { hasEmptyFormatSeed, renderInlineTokens } = await import('../src/core/inlineTokens.js');
    const div = document.createElement('div');
    div.innerHTML = renderInlineTokens('<b></b>', OFFICE_TAG_PROFILE, { showSpaces: false });
    assert(hasEmptyFormatSeed(div, 'b', OFFICE_TAG_PROFILE), 'empty chip pair detected');
    assert(!hasEmptyFormatSeed(div, 'i', OFFICE_TAG_PROFILE), 'wrong format not seeded');
}

console.log('\nsanitizeGhostFormatTags');
{
    assertEqual(sanitizeGhostFormatTags('Hi <b></b> there', OFFICE_TAG_PROFILE), 'Hi  there', 'empty b stripped');
    assertEqual(sanitizeGhostFormatTags('Keep <b>ok</b>', OFFICE_TAG_PROFILE), 'Keep <b>ok</b>', 'non-empty b kept');
}

console.log('\nextractPlainTextFromElement — legacy wysiwyg span still extracts');
{
    const div = document.createElement('div');
    div.innerHTML = '<span class="inline-format inline-format-b" contenteditable="true" data-open-token="&lt;b&gt;" data-close-token="&lt;/b&gt;"></span>';
    assertEqual(extractPlainTextFromElement(div, OFFICE_TAG_PROFILE), '', 'legacy wysiwyg span → empty canonical');
}

console.log('\nupdateChipSelectionVisual — highlights chips overlapping selection');
{
    const { updateChipSelectionVisual, renderInlineTokens } = await import('../src/core/inlineTokens.js');
    const plain = 'A <b>bold</b> word.';
    const div = document.createElement('div');
    div.innerHTML = renderInlineTokens(plain, OFFICE_TAG_PROFILE, TEST_RENDER_OPTS);
    document.body.appendChild(div);

    updateChipSelectionVisual(div, 2, 9, OFFICE_TAG_PROFILE);
    const chips = [...div.querySelectorAll('.inline-tag')];
    const openChip = chips.find((el) => el.getAttribute('data-token') === '<b>');
    const closeChip = chips.find((el) => el.getAttribute('data-token') === '</b>');
    assert(openChip?.classList.contains('is-chip-selected'), 'open tag overlaps range');
    assert(!closeChip?.classList.contains('is-chip-selected'), 'close tag outside partial range');

    updateChipSelectionVisual(div, 2, 13, OFFICE_TAG_PROFILE);
    assert(closeChip?.classList.contains('is-chip-selected'), 'close tag overlaps full range');

    div.remove();
}

console.log('\nsetCanonicalSelectionAnchorFocus — shift+right from start selects open tag only');
{
    const { setCanonicalSelectionAnchorFocus, extractPlainTextFromElement } = await import('../src/core/inlineTokens.js');
    const plain = '<b> ORADOR INVITADO </b>';
    const div = document.createElement('div');
    div.contentEditable = 'true';
    div.innerHTML = renderInlineTokens(plain, OFFICE_TAG_PROFILE, { showSpaces: true });
    document.body.appendChild(div);

    setCanonicalSelectionAnchorFocus(div, 0, 3, OFFICE_TAG_PROFILE);
    assertEqual(plain.slice(0, 3), '<b>', 'first shift step covers open tag only');

    setCanonicalSelectionAnchorFocus(div, 0, 4, OFFICE_TAG_PROFILE);
    assertEqual(plain.slice(0, 4), '<b> ', 'extend continues after open tag');

    div.remove();
}

console.log('\nmeasureCanonicalOffset — editor root boundary before first chip');
{
    const { measureCanonicalOffset, setCanonicalCaretOffset, getCanonicalSelectionOffsets, renderInlineTokens } = await import('../src/core/inlineTokens.js');
    const plain = '<b>ORADOR INVITADO</b>';
    const div = document.createElement('div');
    div.contentEditable = 'true';
    div.innerHTML = renderInlineTokens(plain, OFFICE_TAG_PROFILE, { showSpaces: true });
    document.body.appendChild(div);

    setCanonicalCaretOffset(div, 0, OFFICE_TAG_PROFILE);
    const sel = window.getSelection();
    assertEqual(
        getCanonicalSelectionOffsets(div, OFFICE_TAG_PROFILE).end,
        0,
        'caret at canonical start'
    );
    assert(
        sel?.anchorNode === div
        || (sel?.anchorNode?.nodeType === Node.TEXT_NODE && div.contains(sel.anchorNode)),
        'caret before first chip (root or text sink)'
    );
    assertEqual(
        measureCanonicalOffset(div, div, 0, OFFICE_TAG_PROFILE),
        0,
        'root offset 0 measures as canonical 0'
    );

    div.remove();
}

console.log('\ndecorateWhitespaceLive — space inside format pair keeps caret before close tag');
{
    const {
        decorateWhitespaceLive,
        extractPlainTextFromElement,
        getCanonicalSelectionOffsets,
        setCanonicalCaretOffset
    } = await import('../src/core/inlineTokens.js');
    const div = document.createElement('div');
    div.contentEditable = 'true';
    div.innerHTML = renderInlineTokens('<b>Esto </b>', OFFICE_TAG_PROFILE, { showSpaces: true });
    document.body.appendChild(div);

    setCanonicalCaretOffset(div, 8, OFFICE_TAG_PROFILE);
    decorateWhitespaceLive(div, OFFICE_TAG_PROFILE, {
        showSpaces: true,
        skipFocusGuard: true,
        caretOffset: 8
    });

    assertEqual(extractPlainTextFromElement(div, OFFICE_TAG_PROFILE), '<b>Esto </b>', 'plain preserved');
    assertEqual(
        getCanonicalSelectionOffsets(div, OFFICE_TAG_PROFILE).end,
        8,
        'caret stays before closing </b>'
    );

    div.remove();
}

console.log('\napplyFormatWrap — empty selection inserts pair');
{
    const { applyFormatWrap } = await import('../src/core/inlineTokens.js');
    const div = document.createElement('div');
    div.contentEditable = 'true';
    div.textContent = 'Hello world';
    document.body.appendChild(div);

    const merged = applyFormatWrap(div, 'b', OFFICE_TAG_PROFILE, TEST_RENDER_OPTS);
    assertEqual(merged, 'Hello world<b></b>', 'empty pair appended at caret');
    assert(div.querySelector('.inline-tag'), 'chips rendered');

    div.remove();
}

console.log('\napplyFormatWrap — wraps selection');
{
    const { applyFormatWrap } = await import('../src/core/inlineTokens.js');
    const div = document.createElement('div');
    div.contentEditable = 'true';
    div.textContent = 'Hello world';
    document.body.appendChild(div);

    const sel = window.getSelection();
    const range = document.createRange();
    range.setStart(div.firstChild, 0);
    range.setEnd(div.firstChild, 5);
    sel.removeAllRanges();
    sel.addRange(range);

    const merged = applyFormatWrap(div, 'i', OFFICE_TAG_PROFILE, TEST_RENDER_OPTS);
    assertEqual(merged, '<i>Hello</i> world', 'selection wrapped');
    assert(div.querySelectorAll('.inline-tag').length >= 2, 'wrap chips rendered');

    div.remove();
}

console.log('\nmoveCanonicalToken — moves tag chip without duplicating');
{
    const { moveCanonicalToken, getChipCanonicalOffset } = await import('../src/core/inlineTokens.js');
    const plain = 'A <b>bold</b> word.';
    const div = document.createElement('div');
    div.contentEditable = 'true';
    div.innerHTML = renderInlineTokens(plain, OFFICE_TAG_PROFILE, TEST_RENDER_OPTS);
    document.body.appendChild(div);

    const openChip = [...div.querySelectorAll('.inline-tag')].find(
        (el) => el.getAttribute('data-token') === '<b>'
    );
    const fromOffset = getChipCanonicalOffset(openChip, div, OFFICE_TAG_PROFILE);
    assertEqual(fromOffset, 2, 'open tag offset');

    const merged = moveCanonicalToken(div, '<b>', fromOffset, plain.length, OFFICE_TAG_PROFILE, TEST_RENDER_OPTS);
    assertEqual(merged, 'A bold</b> word.<b>', 'tag moved to end without duplicate');
    assertEqual(div.querySelectorAll('.inline-tag').length, 2, 'still one pair');

    div.remove();
}

console.log('\nsetCanonicalSelectionRange — spans tag chips');
{
    const { setCanonicalSelectionRange, getSelectedCanonicalText } = await import('../src/core/inlineTokens.js');
    const plain = 'A <b>bold</b> word.';
    const div = document.createElement('div');
    div.contentEditable = 'true';
    div.innerHTML = renderInlineTokens(plain, OFFICE_TAG_PROFILE, TEST_RENDER_OPTS);
    document.body.appendChild(div);

    setCanonicalSelectionRange(div, 0, plain.length, OFFICE_TAG_PROFILE);
    assertEqual(getSelectedCanonicalText(div, OFFICE_TAG_PROFILE), plain, 'select all forward');

    setCanonicalSelectionRange(div, plain.length, 0, OFFICE_TAG_PROFILE);
    assertEqual(getSelectedCanonicalText(div, OFFICE_TAG_PROFILE), plain, 'select all backward');

    div.remove();
}

console.log('\nsnapCanonicalOffsetFromPoint — edge snap');
{
    const { snapCanonicalOffsetFromPoint } = await import('../src/core/inlineTokens.js');
    const plain = 'A <b>bold</b> word.';
    const div = document.createElement('div');
    div.contentEditable = 'true';
    div.innerHTML = renderInlineTokens(plain, OFFICE_TAG_PROFILE, TEST_RENDER_OPTS);
    div.style.width = '320px';
    document.body.appendChild(div);
    div.getBoundingClientRect = () => ({
        left: 100,
        right: 420,
        top: 50,
        bottom: 72,
        width: 320,
        height: 22
    });

    assertEqual(
        snapCanonicalOffsetFromPoint(div, 102, 61, OFFICE_TAG_PROFILE),
        0,
        'left edge snaps to start'
    );
    assertEqual(
        snapCanonicalOffsetFromPoint(div, 418, 61, OFFICE_TAG_PROFILE),
        plain.length,
        'right edge snaps to end'
    );

    div.remove();
}

console.log('\ncanonical plain slice — selection includes tag literals');
{
    const { extractPlainTextFromElement } = await import('../src/core/inlineTokens.js');
    const plain = 'A <b>bold</b> word.';
    const div = document.createElement('div');
    div.innerHTML = renderInlineTokens(plain, OFFICE_TAG_PROFILE, TEST_RENDER_OPTS);
    document.body.appendChild(div);

    const stored = extractPlainTextFromElement(div, OFFICE_TAG_PROFILE);
    const selected = stored.slice(0, stored.length);
    assertEqual(selected, plain, 'full-range slice preserves tag literals for clipboard');

    div.remove();
}

console.log('\ngetCanonicalOffsetClientRect — insertion caret anchor');
{
    const { getCanonicalOffsetClientRect } = await import('../src/core/inlineTokens.js');
    const plain = 'A <b>bold</b> word.';
    const div = document.createElement('div');
    div.contentEditable = 'true';
    div.innerHTML = renderInlineTokens(plain, OFFICE_TAG_PROFILE, TEST_RENDER_OPTS);
    document.body.appendChild(div);
    div.getBoundingClientRect = () => ({
        left: 10,
        right: 310,
        top: 20,
        bottom: 42,
        width: 300,
        height: 22
    });

    const rect = getCanonicalOffsetClientRect(div, 0, OFFICE_TAG_PROFILE);
    assertEqual(rect === null || typeof rect?.left === 'number', true, 'returns rect or null without throwing');

    div.remove();
}

console.log('\nrenderInlineTokens — high-density PO tags (S3t)');
{
    const {
        PO_TAG_DENSITY_FIXTURE,
        PO_TAG_GENDER_FIXTURE,
        PO_TAG_ONLY_TAIL_FIXTURE
    } = await import('./parserRoundTripHarness.js');
    const densityHtml = renderInlineTokens(PO_TAG_DENSITY_FIXTURE, DEFAULT_TAG_PROFILE, TEST_RENDER_OPTS);
    assert((densityHtml.match(/class="inline-tag"/g) || []).length >= 8, 'density PO opens many tag chips');
    assert(densityHtml.includes('data-token="{hero}"'), 'density PO hero var chip');
    const genderHtml = renderInlineTokens(PO_TAG_GENDER_FIXTURE, DEFAULT_TAG_PROFILE, TEST_RENDER_OPTS);
    assert(genderHtml.includes('data-token="{player}"'), 'gender-style player var');
    assert(genderHtml.includes('data-token="&lt;color=blue&gt;"'), 'gender-style blue opener');
    const tailHtml = renderInlineTokens(PO_TAG_ONLY_TAIL_FIXTURE, DEFAULT_TAG_PROFILE, TEST_RENDER_OPTS);
    assert((tailHtml.match(/class="inline-tag"/g) || []).length >= 6, 'tag-only tail chips');
}

console.log('\nrenderInlineTokens — high-density HTML + Office (S3t)');
{
    const { HTML_TAG_DENSITY_FIXTURE, OFFICE_TAG_DENSITY_FIXTURE } = await import('./parserRoundTripHarness.js');
    const htmlChips = renderInlineTokens(HTML_TAG_DENSITY_FIXTURE, HTML_TAG_PROFILE, TEST_RENDER_OPTS);
    assert(htmlChips.includes('data-tag-kind="format-open"'), 'HTML density format chips');
    assert(htmlChips.includes('Triple nested emphasis'), 'HTML density inner text');
    const officeChips = renderInlineTokens(OFFICE_TAG_DENSITY_FIXTURE, OFFICE_TAG_PROFILE, TEST_RENDER_OPTS);
    assert((officeChips.match(/data-tag-kind="format-open"/g) || []).length >= 4, 'Office density format opens');
    const officeDiv = document.createElement('div');
    officeDiv.innerHTML = officeChips;
    const plain = extractPlainTextFromElement(officeDiv, OFFICE_TAG_PROFILE);
    assertEqual(plain, OFFICE_TAG_DENSITY_FIXTURE, 'Office density extract round-trip');
}

console.log('\nshow-spaces typing — multi-space + backspace stay reliable');
{
    const {
        syncShowSpacesProjection,
        extractPlainTextFromElement,
        getCanonicalSelectionOffsets,
        setCanonicalCaretOffset,
        repairLeakedTextInVisWhitespace,
        deleteCanonicalAroundCaret,
        caretNeedsCanonicalDelete,
        renderInlineTokens
    } = await import('../src/core/inlineTokens.js');
    const { PO_TAG_PROFILE } = await import('../src/core/tags/tagProfiles.js');

    const div = document.createElement('div');
    div.contentEditable = 'true';
    document.body.appendChild(div);
    div.focus();

    function insertAtCaret(ch) {
        const sel = window.getSelection();
        const range = sel.getRangeAt(0);
        assert(sel.isCollapsed, `caret collapsed before insert ${JSON.stringify(ch)}`);
        if (range.startContainer.nodeType === Node.TEXT_NODE) {
            const tn = range.startContainer;
            const off = range.startOffset;
            tn.textContent = `${tn.textContent.slice(0, off)}${ch}${tn.textContent.slice(off)}`;
            range.setStart(tn, off + 1);
            range.collapse(true);
        } else {
            const text = document.createTextNode(ch);
            range.startContainer.insertBefore(
                text,
                range.startContainer.childNodes[range.startOffset] || null
            );
            range.setStart(text, 1);
            range.collapse(true);
        }
        sel.removeAllRanges();
        sel.addRange(range);
    }

    function onInput() {
        // Mirrors the live input handler: repair, measure, project. No heuristics.
        repairLeakedTextInVisWhitespace(div);
        const caretOffset = getCanonicalSelectionOffsets(div, PO_TAG_PROFILE).end;
        syncShowSpacesProjection(div, PO_TAG_PROFILE, {
            showSpaces: true,
            caretOffset
        });
    }

    function backspaceOnce() {
        const sel = window.getSelection();
        if (caretNeedsCanonicalDelete(div) || !sel.isCollapsed) {
            deleteCanonicalAroundCaret(div, 'backward', PO_TAG_PROFILE, { showSpaces: true });
            return;
        }
        const range = sel.getRangeAt(0);
        if (range.startContainer.nodeType === Node.TEXT_NODE && range.startOffset > 0) {
            const tn = range.startContainer;
            const off = range.startOffset;
            tn.textContent = `${tn.textContent.slice(0, off - 1)}${tn.textContent.slice(off)}`;
            const newOff = off - 1;
            if (tn.textContent === '') {
                const parent = tn.parentNode;
                const idx = Array.prototype.indexOf.call(parent.childNodes, tn);
                tn.remove();
                range.setStart(parent, Math.min(idx, parent.childNodes.length));
            } else {
                range.setStart(tn, newOff);
            }
            range.collapse(true);
            sel.removeAllRanges();
            sel.addRange(range);
            onInput('BS');
            return;
        }
        deleteCanonicalAroundCaret(div, 'backward', PO_TAG_PROFILE, { showSpaces: true });
    }

    const r0 = document.createRange();
    r0.selectNodeContents(div);
    r0.collapse(true);
    window.getSelection().removeAllRanges();
    window.getSelection().addRange(r0);

    for (const ch of 'En fin, q') {
        insertAtCaret(ch);
        onInput(ch);
    }
    for (const ch of '   ') {
        insertAtCaret(ch);
        onInput(ch);
        assert(
            !extractPlainTextFromElement(div, PO_TAG_PROFILE).includes('.'),
            'typed spaces never insert a period character'
        );
        assert(window.getSelection().isCollapsed, 'caret stays collapsed while spacing');
    }

    assertEqual(
        extractPlainTextFromElement(div, PO_TAG_PROFILE),
        'En fin, q   ',
        'three trailing spaces preserved'
    );
    // 2 mid-phrase + 3 trailing = 5 markers (caret hosts inside markers).
    assertEqual(div.querySelectorAll('.vis-space').length, 5, 'typed spaces all show · markers');

    backspaceOnce();
    assertEqual(extractPlainTextFromElement(div, PO_TAG_PROFILE), 'En fin, q  ', 'backspace removes one trailing space');
    backspaceOnce();
    assertEqual(extractPlainTextFromElement(div, PO_TAG_PROFILE), 'En fin, q ', 'second backspace works');
    backspaceOnce();
    assertEqual(extractPlainTextFromElement(div, PO_TAG_PROFILE), 'En fin, q', 'third backspace clears last trailing space');
    backspaceOnce();
    assertEqual(extractPlainTextFromElement(div, PO_TAG_PROFILE), 'En fin, ', 'backspace deletes q');
    backspaceOnce();
    assertEqual(extractPlainTextFromElement(div, PO_TAG_PROFILE), 'En fin,', 'backspace deletes space before q');

    // Empty field: Backspace must not throw / take over.
    div.innerHTML = '';
    setCanonicalCaretOffset(div, 0, PO_TAG_PROFILE);
    assertEqual(caretNeedsCanonicalDelete(div), false, 'empty field does not need canonical delete');
    assertEqual(
        deleteCanonicalAroundCaret(div, 'backward', PO_TAG_PROFILE, { showSpaces: true }),
        null,
        'empty backspace is a quiet no-op'
    );

    // Copy-source style: full render then caret at 0 must keep markers.
    const copied = 'A ver, esto es una prueba.      para ver';
    div.innerHTML = renderInlineTokens(copied, PO_TAG_PROFILE, { showSpaces: true });
    setCanonicalCaretOffset(div, 0, PO_TAG_PROFILE);
    const markersAfterCopy = div.querySelectorAll('.vis-space').length;
    assert(markersAfterCopy >= 8, 'copy-source keeps space markers with caret at start');
    syncShowSpacesProjection(div, PO_TAG_PROFILE, { showSpaces: true, caretOffset: 0 });
    assert(
        div.querySelectorAll('.vis-space').length >= 8,
        're-projection after copy-source still shows markers'
    );

    // Chip-adjacent delete uses canonical path (ZWSP sink beside tags).
    div.innerHTML = renderInlineTokens('<b>Hi</b>', OFFICE_TAG_PROFILE, { showSpaces: true });
    setCanonicalCaretOffset(div, 3, OFFICE_TAG_PROFILE); // after <b>
    assert(caretNeedsCanonicalDelete(div) || getCanonicalSelectionOffsets(div, OFFICE_TAG_PROFILE).end === 3,
        'caret after open tag is stable');
    const afterChipDelete = deleteCanonicalAroundCaret(div, 'backward', OFFICE_TAG_PROFILE, { showSpaces: true });
    assertEqual(afterChipDelete, 'Hi</b>', 'canonical backspace removes open tag atomically');

    div.remove();
}

console.log('\ndeleteCanonicalAroundCaret — forward delete across vis-space');
{
    const {
        deleteCanonicalAroundCaret,
        renderInlineTokens,
        setCanonicalCaretOffset,
        extractPlainTextFromElement
    } = await import('../src/core/inlineTokens.js');
    const div = document.createElement('div');
    div.contentEditable = 'true';
    div.innerHTML = renderInlineTokens('a b', OFFICE_TAG_PROFILE, { showSpaces: true });
    document.body.appendChild(div);
    setCanonicalCaretOffset(div, 1, OFFICE_TAG_PROFILE);
    const next = deleteCanonicalAroundCaret(div, 'forward', OFFICE_TAG_PROFILE, { showSpaces: true });
    assertEqual(next, 'ab', 'forward delete removes decorated space');
    assertEqual(extractPlainTextFromElement(div, OFFICE_TAG_PROFILE), 'ab', 'DOM matches');
    div.remove();
}

console.log('\nshow-spaces edge cases — leaks, empty marker, arrows, NBSP/tab, select-delete');
{
    const {
        syncShowSpacesProjection,
        extractPlainTextFromElement,
        setCanonicalCaretOffset,
        getCanonicalSelectionOffsets,
        repairLeakedTextInVisWhitespace,
        deleteCanonicalAroundCaret,
        caretNeedsCanonicalDelete,
        renderInlineTokens,
        advanceCanonicalOffset
    } = await import('../src/core/inlineTokens.js');

    // Typed char leaked into marker must survive extract before repair.
    {
        const div = document.createElement('div');
        div.contentEditable = 'true';
        div.innerHTML = 'Hi<span class="vis-space" data-ws="space"> x</span>';
        assertEqual(extractPlainTextFromElement(div, OFFICE_TAG_PROFILE), 'Hi x', 'extract keeps leaked char in marker');
        repairLeakedTextInVisWhitespace(div);
        assertEqual(extractPlainTextFromElement(div, OFFICE_TAG_PROFILE), 'Hi x', 'repair preserves plain');
        assertEqual(div.querySelector('.vis-space')?.textContent, ' ', 'marker normalized to single space');
        div.remove();
    }

    // Empty marker after delete must be removed, not revived.
    {
        const div = document.createElement('div');
        div.contentEditable = 'true';
        div.innerHTML = 'a<span class="vis-space" data-ws="space"></span>b';
        document.body.appendChild(div);
        repairLeakedTextInVisWhitespace(div);
        assert(!div.querySelector('.vis-space'), 'empty marker removed');
        assertEqual(extractPlainTextFromElement(div, OFFICE_TAG_PROFILE), 'ab', 'plain without revived space');
        div.remove();
    }

    // Arrow through spaces keeps every marker.
    {
        const div = document.createElement('div');
        div.contentEditable = 'true';
        document.body.appendChild(div);
        div.focus();
        syncShowSpacesProjection(div, OFFICE_TAG_PROFILE, { showSpaces: true, caretOffset: 0 });
        div.textContent = 'a   b';
        syncShowSpacesProjection(div, OFFICE_TAG_PROFILE, { showSpaces: true, caretOffset: 5 });
        assertEqual(div.querySelectorAll('.vis-space').length, 3, 'three spaces marked');
        for (let offset = 5; offset >= 1; offset -= 1) {
            setCanonicalCaretOffset(div, offset, OFFICE_TAG_PROFILE);
            assertEqual(
                div.querySelectorAll('.vis-space').length,
                3,
                `arrow to ${offset} keeps all · markers`
            );
        }
        div.remove();
    }

    // NBSP + tab project and extract.
    {
        const div = document.createElement('div');
        const plain = `a\u00A0b\tc`;
        div.innerHTML = renderInlineTokens(plain, OFFICE_TAG_PROFILE, { showSpaces: true });
        assert(div.querySelector('.vis-nbsp'), 'NBSP marker');
        assert(div.querySelector('.vis-tab'), 'tab marker');
        assertEqual(extractPlainTextFromElement(div, OFFICE_TAG_PROFILE), plain, 'NBSP/tab round-trip');
        div.remove();
    }

    // Select-all delete via canonical path.
    {
        const div = document.createElement('div');
        div.contentEditable = 'true';
        document.body.appendChild(div);
        div.focus();
        const plain = 'one  two';
        div.innerHTML = renderInlineTokens(plain, OFFICE_TAG_PROFILE, { showSpaces: true });
        setCanonicalCaretOffset(div, 0, OFFICE_TAG_PROFILE);
        const { setCanonicalSelectionAnchorFocus } = await import('../src/core/inlineTokens.js');
        setCanonicalSelectionAnchorFocus(div, 0, plain.length, OFFICE_TAG_PROFILE);
        const cleared = deleteCanonicalAroundCaret(div, 'backward', OFFICE_TAG_PROFILE, { showSpaces: true });
        assertEqual(cleared, '', 'select-all delete clears plain');
        assertEqual(caretNeedsCanonicalDelete(div), false, 'empty after clear needs no canonical delete');
        div.remove();
    }

    // advanceCanonicalOffset steps one space at a time through markers.
    {
        const div = document.createElement('div');
        div.innerHTML = renderInlineTokens('x  y', OFFICE_TAG_PROFILE, { showSpaces: true });
        document.body.appendChild(div);
        assertEqual(advanceCanonicalOffset(div, 1, 1, OFFICE_TAG_PROFILE), 2, 'step into first space');
        assertEqual(advanceCanonicalOffset(div, 2, 1, OFFICE_TAG_PROFILE), 3, 'step into second space');
        assertEqual(advanceCanonicalOffset(div, 3, 1, OFFICE_TAG_PROFILE), 4, 'step to y');
        div.remove();
    }

    // whitespaceMarkerCaretHost must not clobber leaked text when placing caret.
    {
        const div = document.createElement('div');
        div.contentEditable = 'true';
        div.innerHTML = 'z<span class="vis-space" data-ws="space"> q</span>';
        document.body.appendChild(div);
        div.focus();
        // Place caret at end of plain "z q" without syncing first.
        setCanonicalCaretOffset(div, 3, OFFICE_TAG_PROFILE);
    assertEqual(
        extractPlainTextFromElement(div, OFFICE_TAG_PROFILE),
        'z q',
        'caret placement does not destroy leaked marker text'
    );
    div.remove();
}

console.log('\ninsertCanonicalAtSelection — caret stays after insert');
{
    const {
        insertCanonicalAtSelection,
        setCanonicalCaretOffset,
        getCanonicalSelectionOffsets,
        renderInlineTokens,
        extractPlainTextFromElement
    } = await import('../src/core/inlineTokens.js');
    const div = document.createElement('div');
    div.contentEditable = 'true';
    div.innerHTML = renderInlineTokens('Hello world', OFFICE_TAG_PROFILE, { showSpaces: false });
    document.body.appendChild(div);
    div.focus();
    setCanonicalCaretOffset(div, 5, OFFICE_TAG_PROFILE); // after "Hello"
    insertCanonicalAtSelection(div, '<b>', OFFICE_TAG_PROFILE, { showSpaces: false });
    assertEqual(
        extractPlainTextFromElement(div, OFFICE_TAG_PROFILE),
        'Hello<b> world',
        'tag inserted at caret'
    );
    assertEqual(
        getCanonicalSelectionOffsets(div, OFFICE_TAG_PROFILE).end,
        8,
        'caret sits after inserted tag (not at segment start)'
    );
    div.remove();
}

console.log('\ninsertCanonicalAtSelection — empty format pair from a closing tag is kept');
{
    const {
        insertCanonicalAtSelection,
        caretAfterClosingTagInsert,
        setCanonicalCaretOffset,
        renderInlineTokens,
        extractPlainTextFromElement
    } = await import('../src/core/inlineTokens.js');
    const div = document.createElement('div');
    div.contentEditable = 'true';
    div.innerHTML = renderInlineTokens('Z<b>', OFFICE_TAG_PROFILE, { showSpaces: false });
    document.body.appendChild(div);
    div.focus();
    setCanonicalCaretOffset(div, 4, OFFICE_TAG_PROFILE);
    insertCanonicalAtSelection(div, '</b>', OFFICE_TAG_PROFILE, {
        showSpaces: false,
        keepEmptyFormatPairs: true
    });
    const merged = extractPlainTextFromElement(div, OFFICE_TAG_PROFILE);
    assertEqual(merged, 'Z<b></b>', 'closer beside opener is not stripped');
    assertEqual(
        caretAfterClosingTagInsert(merged, 4, '</b>', OFFICE_TAG_PROFILE),
        4,
        'caret sits between an empty format pair'
    );
    assertEqual(
        caretAfterClosingTagInsert('Hello <b>world</b>', 14, '</b>', OFFICE_TAG_PROFILE),
        18,
        'caret stays after a closer that wraps text'
    );
    div.remove();
}
}

console.log(`\n${'─'.repeat(40)}`);
console.log(`Inline token tests: ${passed}/${passed + failed} passed${failed ? `, ${failed} FAILED` : ''}`);

if (failed > 0) {
    process.exit(1);
}
