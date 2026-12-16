// Focus restore after AI chrome dumps onto the header logo.

import { JSDOM } from 'jsdom';

const dom = new JSDOM(
    `<!DOCTYPE html><html><body>
      <a href="?" class="brand-link" id="brand-return-link">algoloc</a>
      <button type="button" id="file-menu">File</button>
      <div id="editor-container">
        <div class="segment-row state-active" data-block-id="0" data-sentence-index="0">
          <div class="text-box target-editor" contenteditable="true">Hello</div>
        </div>
      </div>
      <div id="ai-suggestion-box">
        <button type="button" id="apply-btn">Apply</button>
      </div>
    </body></html>`,
    { url: 'https://algoloc.test/' }
);

global.window = dom.window;
global.document = dom.window.document;
global.HTMLElement = dom.window.HTMLElement;
global.Element = dom.window.Element;

const {
    isFocusOnEditorChrome,
    focusSegmentTarget,
    blurEditorChromeIfDumped,
    restoreSegmentTargetFocus
} = await import('../src/ui/editorFocus.js');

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

console.log('\n── editorFocus.test.js ──\n');

{
    const logo = document.getElementById('brand-return-link');
    const file = document.getElementById('file-menu');
    const apply = document.getElementById('apply-btn');
    const target = document.querySelector('.text-box.target-editor');

    logo.focus();
    assert(isFocusOnEditorChrome(), 'logo counts as dumped chrome');
    assert(isFocusOnEditorChrome(document.body), 'body counts as dumped chrome');
    assert(isFocusOnEditorChrome(null), 'null focus counts as dumped chrome');

    file.focus();
    assert(!isFocusOnEditorChrome(), 'File menu is not chrome dump');

    apply.focus();
    assert(!isFocusOnEditorChrome(), 'suggestion Apply is not chrome dump');

    target.focus();
    assert(!isFocusOnEditorChrome(), 'segment target is not chrome dump');
    assert(isFocusOnEditorChrome(document.body), 'passing body still counts as chrome');
}

{
    const logo = document.getElementById('brand-return-link');
    const row = document.querySelector('.segment-row');
    const target = row.querySelector('.text-box.target-editor');

    logo.focus();
    assert(isFocusOnEditorChrome(), 'setup: logo focused');
    assert(restoreSegmentTargetFocus(row), 'restore moves focus to the target');
    assert(document.activeElement === target, 'activeElement is the target after restore');
    assert(!isFocusOnEditorChrome(), 'logo ring is gone after restore');
}

{
    const logo = document.getElementById('brand-return-link');
    const apply = document.getElementById('apply-btn');
    const row = document.querySelector('.segment-row');
    const target = row.querySelector('.text-box.target-editor');

    apply.focus();
    apply.setAttribute('hidden', '');
    logo.focus();
    assert(restoreSegmentTargetFocus(row), 'hiding Apply then dumping to logo restores target');
    assert(document.activeElement === target, 'target focused after hidden Apply dump');
    apply.removeAttribute('hidden');
}

{
    const logo = document.getElementById('brand-return-link');
    const row = document.querySelector('.segment-row');
    const target = row.querySelector('.text-box.target-editor');

    document.body.classList.add('ai-job-locked');
    target.setAttribute('contenteditable', 'false');
    logo.focus();
    assert(!focusSegmentTarget(row), 'does not steal into a locked target');
    assert(document.activeElement === logo, 'logo still focused while locked');
    blurEditorChromeIfDumped();
    assert(document.activeElement !== logo, 'blur clears the logo when there is no editable target');
    document.body.classList.remove('ai-job-locked');
    target.setAttribute('contenteditable', 'true');
}

console.log(`\neditorFocus: ${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
