// tests/linkedValidateChoice.test.js
// Validate-time linked-segment choice: when the dialog appears, which button
// it offers, and that both answers are equal (no lime "recommended" commit).

import { JSDOM } from 'jsdom';

const dom = new JSDOM('<!DOCTYPE html><html><body></body></html>', { url: 'http://localhost/' });
global.window = dom.window;
global.document = dom.window.document;
global.Node = dom.window.Node;
global.Element = dom.window.Element;
global.Text = dom.window.Text;
global.HTMLElement = dom.window.HTMLElement;
global.Event = dom.window.Event;
global.MouseEvent = dom.window.MouseEvent;
global.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
global.MutationObserver = dom.window.MutationObserver;

document.body.innerHTML = `
    <div id="editor-container"></div>
    <div id="messageBox" class="modal hidden">
        <div class="modal-content message-modal-content">
            <div id="messageMascot"></div>
            <p id="messageText"></p>
            <div class="modal-actions">
                <button type="button" id="messageCancel" class="btn-modal-neutral is-hidden hidden">Cancel</button>
                <button type="button" id="messageClose" class="btn-modal-primary">OK</button>
            </div>
        </div>
    </div>
`;

const { t, tp } = await import('../src/core/i18n.js');
const { showConfirm } = await import('../src/core/fileManager.js');
const { confirmBeforeValidatePropagation, handlePropagateButtonClick, runValidatePropagationFromRow } = await import('../src/ui/autoPropagation.js');
const { refreshSegmentStatusCorner } = await import('../src/ui/segmentInsert.js');
const { initModalFocusTrap } = await import('../src/ui/modalFocus.js');

initModalFocusTrap();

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

function tick() {
    return new Promise((resolve) => queueMicrotask(resolve));
}

/**
 * @param {Array<{ blockId: number, sentenceIndex: number, source: string, target: string, propagatedFrom?: string }>} rows
 */
function mountRows(rows) {
    const container = document.getElementById('editor-container');
    container.innerHTML = rows.map((row) => `
        <article class="segment-row"
            data-block-id="${row.blockId}"
            data-sentence-index="${row.sentenceIndex}"
            data-source-plain="${row.source}"
            data-propagated-from="${row.propagatedFrom || ''}">
            <div class="text-box target-editor" contenteditable="true">${row.target}</div>
        </article>
    `).join('');
}

function rowAt(index) {
    return document.querySelectorAll('#editor-container .segment-row')[index];
}

function dialogOpen() {
    return !document.getElementById('messageBox').classList.contains('hidden');
}

/**
 * Opens the validate choice and returns the pending promise plus the dialog nodes.
 * @param {HTMLElement} row
 */
async function openChoice(row) {
    const pending = confirmBeforeValidatePropagation(row);
    await tick();
    await tick();
    return { pending };
}

console.log('\nlinked validate — equal choice, focus on the narrower action');
{
    mountRows([
        { blockId: 0, sentenceIndex: 0, source: 'Hello', target: 'Hola nueva' },
        { blockId: 1, sentenceIndex: 0, source: 'Hello', target: 'Hola vieja', propagatedFrom: '0-0' }
    ]);
    const { pending } = await openChoice(rowAt(0));
    assert(dialogOpen(), 'dialog opens when a linked segment would change');
    const cancel = document.getElementById('messageCancel');
    const close = document.getElementById('messageClose');
    assert(cancel.classList.contains('btn-modal-neutral'), 'left button stays neutral');
    assert(close.classList.contains('btn-modal-neutral'), 'right button is neutral too');
    assert(!close.classList.contains('btn-modal-primary'), 'right button is not the lime commit');
    assertEqual(cancel.textContent, t('editor_validate_only_this_button'), 'left label is only this segment');
    assertEqual(close.textContent, t('editor_validate_propagate_linked_button'), 'right label updates linked segments');
    assertEqual(
        document.getElementById('messageText').textContent,
        tp('editor_validate_linked_update_confirm', 1),
        'copy counts the one linked segment that would change'
    );
    assert(document.activeElement === cancel, 'keyboard focus starts on only this segment');
    assert(document.getElementById('messageBox').classList.contains('is-equal-choice'), 'equal choice marks the dialog so focus stays a ring');
    close.click();
    assertEqual(await pending, 'propagate', 'right button updates linked segments');
    assert(!dialogOpen(), 'dialog closes');
    assert(close.classList.contains('btn-modal-primary'), 'later confirms get the lime button back');
    assert(!close.classList.contains('btn-modal-neutral'), 'equal-choice class does not stick');
    assert(!document.getElementById('messageBox').classList.contains('is-equal-choice'), 'equal-choice marker does not stick');
}

console.log('\nlinked validate — only this segment does not propagate');
{
    mountRows([
        { blockId: 0, sentenceIndex: 0, source: 'Hello', target: 'Hola nueva' },
        { blockId: 1, sentenceIndex: 0, source: 'Hello', target: 'Hola vieja', propagatedFrom: '0-0' }
    ]);
    const { pending } = await openChoice(rowAt(0));
    document.getElementById('messageCancel').click();
    assertEqual(await pending, 'validate_only', 'left button validates only this segment');
}

console.log('\nlinked validate — no dialog when nothing linked would change');
{
    mountRows([
        { blockId: 0, sentenceIndex: 0, source: 'Hello', target: 'Hola' },
        { blockId: 1, sentenceIndex: 0, source: 'Hello', target: '', propagatedFrom: '' }
    ]);
    assertEqual(
        await confirmBeforeValidatePropagation(rowAt(0)),
        'propagate',
        'an empty repeat is filled without asking'
    );
    assert(!dialogOpen(), 'empty repeat does not open the choice');

    mountRows([
        { blockId: 0, sentenceIndex: 0, source: 'Hello', target: 'Hola' },
        { blockId: 1, sentenceIndex: 0, source: 'Hello', target: 'Hola', propagatedFrom: '0-0' }
    ]);
    assertEqual(
        await confirmBeforeValidatePropagation(rowAt(0)),
        'propagate',
        'a linked segment that already matches does not ask'
    );
    assert(!dialogOpen(), 'in-sync link does not open the choice');

    mountRows([
        { blockId: 0, sentenceIndex: 0, source: 'Hello', target: '   ' }
    ]);
    assertEqual(
        await confirmBeforeValidatePropagation(rowAt(0)),
        'validate_only',
        'an empty target does not propagate'
    );
}

console.log('\nlinked validate — child chain asks, and the count skips matches');
{
    mountRows([
        { blockId: 0, sentenceIndex: 0, source: 'Hello', target: 'Hola' },
        { blockId: 1, sentenceIndex: 0, source: 'Hello', target: 'Hola cambiada', propagatedFrom: '0-0' },
        { blockId: 2, sentenceIndex: 0, source: 'Hello', target: 'Hola', propagatedFrom: '0-0' },
        { blockId: 3, sentenceIndex: 0, source: 'Hello', target: 'Otra', propagatedFrom: '0-0' }
    ]);
    const { pending } = await openChoice(rowAt(1));
    assertEqual(
        document.getElementById('messageText').textContent,
        tp('editor_validate_linked_child_confirm', 3),
        'child copy counts the chain head and the other linked segments that would change'
    );
    document.getElementById('messageClose').click();
    assertEqual(await pending, 'propagate_family', 'updating from a child stays in the family');

    const { pending: only } = await openChoice(rowAt(1));
    document.getElementById('messageCancel').click();
    assertEqual(await only, 'validate_only', 'only this segment on a child does not rewrite the chain');
}

console.log('\nlinked validate — a normal confirm still uses the lime button');
{
    let result = null;
    showConfirm('Overwrite them?', () => { result = true; }, () => { result = false; });
    await tick();
    const close = document.getElementById('messageClose');
    assert(close.classList.contains('btn-modal-primary'), 'overwrite confirm keeps the lime commit');
    assert(!close.classList.contains('btn-modal-neutral'), 'overwrite confirm is not an equal choice');
    assert(!document.getElementById('messageCancel').hasAttribute('data-initial-focus'), 'normal confirm does not pin focus on cancel');
    close.click();
    assertEqual(result, true, 'lime button still confirms');
}

/**
 * @param {Array<{ blockId: number, sentenceIndex: number, source: string, target: string, propagatedFrom?: string }>} rows
 */
function mountChain(rows) {
    const container = document.getElementById('editor-container');
    container.innerHTML = rows.map((row) => `
        <article class="segment-row"
            data-block-id="${row.blockId}"
            data-sentence-index="${row.sentenceIndex}"
            data-source-plain="${row.source}"
            data-target-plain="${row.target}"
            data-repeat-count="${rows.length}"
            data-propagated-from="${row.propagatedFrom || ''}">
            <div class="segment-status"><div class="status-actions"></div></div>
            <div class="text-box target-editor">${row.target}</div>
        </article>
    `).join('');
}

console.log('\nlinked validate — a later repeat filled first can leave the chain');
{
    mountChain([
        { blockId: 0, sentenceIndex: 0, source: 'Hello', target: 'Hola', propagatedFrom: '1-0' },
        { blockId: 1, sentenceIndex: 0, source: 'Hello', target: 'Hola' }
    ]);
    refreshSegmentStatusCorner(rowAt(1));
    const headBtn = rowAt(1).querySelector('.status-propagate-btn');
    assert(headBtn && !headBtn.classList.contains('is-synced'), 'the segment translated first is not a dead icon');
    assertEqual(headBtn?.dataset.propagateMode, 'unlink', 'that segment offers unlink');
    assertEqual(
        headBtn?.getAttribute('data-tooltip-base'),
        tp('editor_repeat_linked_unlink_aria', 1),
        'the tooltip says this segment can be unlinked'
    );
    await handlePropagateButtonClick(rowAt(1));
    assertEqual(rowAt(0).dataset.propagatedFrom, '', 'the earlier repeat is no longer a child of the later one');
    assertEqual(rowAt(1).dataset.propagationLocked, 'true', 'the later repeat stays out of the chain');
    assertEqual(rowAt(1).dataset.propagatedFrom, '', 'the later repeat is not relinked');

    mountChain([
        { blockId: 0, sentenceIndex: 0, source: 'Hello', target: 'Hola', propagatedFrom: '1-0' },
        { blockId: 1, sentenceIndex: 0, source: 'Hello', target: 'Hola' },
        { blockId: 2, sentenceIndex: 0, source: 'Hello', target: 'Hola', propagatedFrom: '1-0' }
    ]);
    await runValidatePropagationFromRow(rowAt(1), 'validate_only');
    assertEqual(rowAt(0).dataset.propagatedFrom, '', 'only this segment promotes the earliest remaining repeat');
    assertEqual(rowAt(0).dataset.propagationLocked, 'false', 'the new head stays linkable');
    assertEqual(rowAt(2).dataset.propagatedFrom, '0-0', 'the other repeat stays linked to the new head');
    assertEqual(rowAt(1).dataset.propagationLocked, 'true', 'only this segment locks the head that left');
}

console.log(`\nLinked validate choice: ${passed}/${passed + failed} passed`);
if (failed) process.exit(1);
