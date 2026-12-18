// Tests editor term selection extraction and Add term modal prefill, focus, and Enter-to-save behavior.

import { JSDOM } from 'jsdom';

const dom = new JSDOM(`<!DOCTYPE html>
<html lang="en">
<body>
  <div id="editor-header-area"></div>
  <div id="editor-app">
    <button type="button" id="unrelatedBtn">Header button</button>
    <div id="editor-container">
      <div class="segment-row">
        <div class="segment-col segment-source">
          <div class="text-box source-readonly">Open the <mark class="glossary-term">save<span class="vis-space" data-ws="space"> </span>file</mark><span class="vis-space" data-ws="space"> </span><span class="inline-tag" data-token="{b}">1</span><span class="vis-space" data-ws="space"> </span>now</div>
        </div>
        <div class="segment-col segment-target">
          <div class="text-box target-editor" contenteditable="true">Abre el archivo<span class="vis-space" data-ws="space"> </span>de guardado\u200B</div>
        </div>
      </div>
    </div>
    <div id="addTermModal" class="modal hidden" role="dialog" aria-modal="true" aria-labelledby="addTermTitle">
      <div class="modal-content add-term-modal-content">
        <h2 id="addTermTitle">Add term</h2>
        <button type="button" id="addTermCloseBtn" class="btn-modal-close">&times;</button>
        <div class="add-term-form">
          <div class="add-term-form-row">
            <div class="add-term-field">
              <label for="addTermSource">Source</label>
              <input type="text" id="addTermSource" autocomplete="off">
            </div>
            <div class="add-term-field">
              <label for="addTermTarget">Target</label>
              <input type="text" id="addTermTarget" autocomplete="off">
            </div>
          </div>
          <p id="addTermShortcutHint" class="settings-help add-term-shortcut-hint"></p>
          <div class="add-term-field">
            <label for="addTermPos">Part of speech</label>
            <select id="addTermPos">
              <option value="noun">Noun</option>
              <option value="verb">Verb</option>
            </select>
          </div>
          <textarea id="addTermDefinition" rows="3"></textarea>
          <textarea id="addTermNotes" rows="3"></textarea>
        </div>
        <button type="button" id="addTermCancelBtn">Cancel</button>
        <button type="button" id="addTermSaveBtn">Save</button>
      </div>
    </div>
    <div id="messageBox" class="modal hidden">
      <div id="messageText"></div>
      <button type="button" id="messageClose">OK</button>
    </div>
  </div>
</body>
</html>`, { url: 'http://localhost/' });

global.window = dom.window;
global.document = dom.window.document;
global.Node = dom.window.Node;
global.Element = dom.window.Element;
global.HTMLElement = dom.window.HTMLElement;
global.CustomEvent = dom.window.CustomEvent;
global.localStorage = dom.window.localStorage;

const { readSelectedTermFromEditor } = await import('../src/core/editorSelection.js');
const { openAddTermModal, initAddTermModal } = await import('../src/ui/addTermModal.js');

let passed = 0;
let failed = 0;

function assert(condition, label) {
    if (condition) {
        passed++;
        console.log(`  ✓ ${label}`);
    } else {
        failed++;
        console.error(`  ✗ ${label}`);
    }
}

function assertEqual(actual, expected, label) {
    assert(actual === expected, `${label} (expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)})`);
}

function selectNodes(startNode, startOffset, endNode, endOffset) {
    const selection = dom.window.getSelection();
    selection.removeAllRanges();
    const range = dom.window.document.createRange();
    range.setStart(startNode, startOffset);
    range.setEnd(endNode, endOffset);
    selection.addRange(range);
    return selection;
}

console.log('\n── addTermSelection.test.js ──\n');

// 1. Empty / collapsed selection
const emptySel = dom.window.getSelection();
emptySel.removeAllRanges();
assertEqual(readSelectedTermFromEditor(emptySel).side, null, 'empty selection has null side');
assertEqual(readSelectedTermFromEditor(emptySel).text, '', 'empty selection returns empty text');

const sourceBox = dom.window.document.querySelector('.text-box.source-readonly');
const targetBox = dom.window.document.querySelector('.text-box.target-editor');
const unrelatedBtn = dom.window.document.getElementById('unrelatedBtn');

// Collapsed caret inside source
const collapsedSel = selectNodes(sourceBox.firstChild, 2, sourceBox.firstChild, 2);
assertEqual(readSelectedTermFromEditor(collapsedSel).side, null, 'collapsed caret returns null side');

// 2. Selection inside source (including <mark> + .vis-space + trailing space)
const markEl = sourceBox.querySelector('mark.glossary-term');
const markEndNode = markEl.lastChild; // "file"
const trailingWsSpan = sourceBox.querySelectorAll('.vis-space')[1];
const sourceSel = selectNodes(markEl.firstChild, 0, trailingWsSpan.firstChild, 1);
const sourceRes = readSelectedTermFromEditor(sourceSel);
assertEqual(sourceRes.side, 'source', 'detects selection inside source cell');
assertEqual(sourceRes.text, 'save file', 'normalizes .vis-space and trims trailing spaces');

// 3. Selection spanning .inline-tag strips chip text cleanly
const inlineTag = sourceBox.querySelector('.inline-tag');
const tagSel = selectNodes(markEndNode, 0, inlineTag.nextSibling.nextSibling, 3);
const tagRes = readSelectedTermFromEditor(tagSel);
assertEqual(tagRes.side, 'source', 'detects selection spanning inline tag inside source');
assertEqual(tagRes.text, 'file now', 'strips inline tag chip text from extracted term');

// 4. Selection inside target strips \u200B caret sink chars and normalizes spaces
const targetFirstText = targetBox.firstChild; // "Abre el archivo"
const targetLastText = targetBox.lastChild; // "de guardado\u200B"
const targetSel = selectNodes(targetFirstText, 8, targetLastText, targetLastText.textContent.length);
const targetRes = readSelectedTermFromEditor(targetSel);
assertEqual(targetRes.side, 'target', 'detects selection inside target cell');
assertEqual(targetRes.text, 'archivo de guardado', 'strips caret sink char and preserves spaces');

// 5. Cross-cell selection (source to target) returns null
const crossSel = selectNodes(sourceBox.firstChild, 0, targetBox.firstChild, 4);
assertEqual(readSelectedTermFromEditor(crossSel).side, null, 'cross-cell selection is rejected');

// 6. Unrelated element selection returns null
const unrelatedSel = selectNodes(unrelatedBtn.firstChild, 0, unrelatedBtn.firstChild, 6);
assertEqual(readSelectedTermFromEditor(unrelatedSel).side, null, 'header selection is rejected');

// 7. Modal prefill & smart focus behavior
initAddTermModal();
const sourceInput = dom.window.document.getElementById('addTermSource');
const targetInput = dom.window.document.getElementById('addTermTarget');
const notesInput = dom.window.document.getElementById('addTermNotes');
const modal = dom.window.document.getElementById('addTermModal');

// Source selected -> Source prefilled, Target focused
unrelatedBtn.focus();
selectNodes(markEl.firstChild, 0, markEndNode, markEndNode.textContent.length);
openAddTermModal();
assert(!modal.classList.contains('hidden'), 'modal opens when source selected');
assertEqual(sourceInput.value, 'save file', 'source input prefilled from active selection');
assertEqual(targetInput.value, '', 'target input stays empty');
assertEqual(dom.window.document.activeElement, targetInput, 'focus moves to target input when source is prefilled');

// Escape closes and restores prior focus
modal.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
assert(modal.classList.contains('hidden'), 'Escape closes add-term modal');
assertEqual(dom.window.document.activeElement, unrelatedBtn, 'closing restores previous focus');

// Target selected -> Target prefilled, Source focused
selectNodes(targetFirstText, 8, targetFirstText, targetFirstText.textContent.length);
openAddTermModal();
assertEqual(sourceInput.value, '', 'source input stays empty when target selected');
assertEqual(targetInput.value, 'archivo', 'target input prefilled from active target selection');
assertEqual(dom.window.document.activeElement, sourceInput, 'focus moves to source input when target is prefilled');

// Empty selection -> both blank, Source focused
emptySel.removeAllRanges();
openAddTermModal();
assertEqual(sourceInput.value, '', 'empty selection leaves source empty');
assertEqual(targetInput.value, '', 'empty selection leaves target empty');
assertEqual(dom.window.document.activeElement, sourceInput, 'empty selection focuses source input');

// Plain Enter in textarea does not submit; plain Enter in Target or Ctrl+Enter anywhere attempts submit
const msgBox = dom.window.document.getElementById('messageBox');
msgBox.classList.add('hidden');
const notesPlainEnter = new dom.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
notesInput.dispatchEvent(notesPlainEnter);
assert(!notesPlainEnter.defaultPrevented, 'plain Enter in Notes textarea is not intercepted');
assert(msgBox.classList.contains('hidden'), 'plain Enter in Notes does not trigger save validation');

const targetPlainEnter = new dom.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
targetInput.dispatchEvent(targetPlainEnter);
assert(targetPlainEnter.defaultPrevented, 'plain Enter in Target input intercepts to save');
assert(!msgBox.classList.contains('hidden'), 'plain Enter in Target runs save validation');

msgBox.classList.add('hidden');
const notesCtrlEnter = new dom.window.KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true, cancelable: true });
notesInput.dispatchEvent(notesCtrlEnter);
assert(notesCtrlEnter.defaultPrevented, 'Ctrl+Enter in Notes intercepts to save');
assert(!msgBox.classList.contains('hidden'), 'Ctrl+Enter in Notes runs save validation');

console.log(`\n${passed}/${passed + failed} passed${failed ? `, ${failed} failed` : ''}\n`);
if (failed > 0) process.exit(1);
