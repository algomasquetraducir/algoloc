// tests/screenshotRoom.test.js
// Screenshot Room state helpers, Review-mode cards + Save/Cancel, Hide/Show marks, progressive Escape, draft cleanup, single-pair fast path, and Setup pairing.

import { JSDOM } from 'jsdom';

const dom = new JSDOM(`<!DOCTYPE html>
<html lang="en">
<body>
  <div id="editor-app">
    <section id="screenshot-room" class="screenshot-room" hidden aria-labelledby="screenshot-room-title">
      <div class="screenshot-room-bar">
        <button type="button" class="btn-secondary btn-panel-action" id="screenshot-room-back">Back to start</button>
        <div class="screenshot-room-heading">
          <h2 id="screenshot-room-title" class="screenshot-room-title">Screenshots</h2>
          <span id="screenshot-room-subtitle" class="screenshot-room-subtitle" hidden></span>
        </div>
        <button type="button" class="btn-secondary btn-panel-action" id="screenshot-room-report">Download report</button>
      </div>
      <div class="screenshot-room-body">
        <div class="screenshot-stage" id="screenshot-stage"></div>
        <aside class="screenshot-side">
          <form class="screenshot-form" id="screenshot-form"></form>
        </aside>
      </div>
    </section>
    <input type="file" id="screenshotFolderInput" webkitdirectory directory multiple>
    <input type="file" id="screenshotFilesInput" multiple>
    <input type="file" id="screenshotSetupAddInput" multiple>
    <div id="toast-container" class="hidden"><div id="app-toast"><span id="app-toast-text"></span></div></div>
  </div>
</body>
</html>`, { url: 'https://algoloc.test/' });

global.window = dom.window;
global.document = dom.window.document;
global.HTMLElement = dom.window.HTMLElement;
global.Element = dom.window.Element;
global.HTMLButtonElement = dom.window.HTMLButtonElement;
global.HTMLTextAreaElement = dom.window.HTMLTextAreaElement;
global.HTMLInputElement = dom.window.HTMLInputElement;
global.Event = dom.window.Event;
global.KeyboardEvent = dom.window.KeyboardEvent;
global.MouseEvent = dom.window.MouseEvent;
global.WheelEvent = dom.window.WheelEvent;
global.CustomEvent = dom.window.CustomEvent;
global.File = dom.window.File;
global.Blob = dom.window.Blob;

let blobSeq = 1;
const originalCreateObjectURL = global.URL.createObjectURL;
const originalRevokeObjectURL = global.URL.revokeObjectURL;
global.URL.createObjectURL = () => `blob:test-${blobSeq++}`;
global.URL.revokeObjectURL = () => {};

const {
    nextUnreviewedPair,
    resolveEscapeAction,
    shouldInterceptWheel,
    clampPan,
    formatZoomLabel,
    moveMarkRect,
    resizeMarkRect
} = await import('../src/core/screenshotState.js');
const { buildScreenshotReportHtml } = await import('../src/core/screenshotReport.js');
const { t } = await import('../src/core/i18n.js');
const { setState } = await import('../src/core/state.js');
const {
    initScreenshotRoom,
    openScreenshotFiles,
    closeScreenshotRoom
} = await import('../src/ui/screenshotRoom.js');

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

function makeImgFile(name) {
    return new File(['<svg viewBox="0 0 100 100"></svg>'], name, { type: 'image/svg+xml' });
}

function stubTargetFrameRects() {
    const stage = document.getElementById('screenshot-stage');
    stage.querySelectorAll('.shot-frame, .shot-zoom').forEach((el) => {
        el.getBoundingClientRect = () => ({ left: 0, top: 0, width: 400, height: 300, right: 400, bottom: 300 });
    });
}

function dispatchPointer(el, type, { clientX = 100, clientY = 100, button = 0, pointerId = 1 } = {}) {
    const ev = new dom.window.MouseEvent(type, { bubbles: true, cancelable: true, clientX, clientY, button });
    Object.defineProperty(ev, 'pointerId', { value: pointerId });
    el.dispatchEvent(ev);
}

console.log('\n── screenshotRoom.test.js ──\n');

// 1. Pure state helper tests
{
    assertEqual(nextUnreviewedPair(3, [], new Set([0]), 0), 1, 'nextUnreviewedPair advances to pair 1');
    assertEqual(nextUnreviewedPair(3, [{ pair: 1 }], new Set([0, 2]), 2), -1, 'nextUnreviewedPair returns -1 when all reviewed');
    assertEqual(nextUnreviewedPair(3, [], new Set([2]), 2), 0, 'nextUnreviewedPair wraps from end to pair 0');

    assertEqual(
        resolveEscapeAction({ view: 'review', activeId: 1, editing: true, isBlank: true, typing: true, deleteArmed: false }),
        'delete-blank',
        'Escape deletes blank active mark even while typing'
    );
    assertEqual(
        resolveEscapeAction({ view: 'review', activeId: 1, editing: true, isBlank: false, typing: true, deleteArmed: false }),
        'blur-input',
        'Escape blurs filled input first'
    );
    assertEqual(
        resolveEscapeAction({ view: 'review', activeId: 1, editing: false, isBlank: false, typing: false, deleteArmed: true }),
        'cancel-delete',
        'Escape cancels armed delete before deselecting'
    );
    assertEqual(
        resolveEscapeAction({ view: 'review', activeId: 1, editing: true, isBlank: false, typing: false, deleteArmed: false }),
        'commit-edit',
        'Escape commits open edit form cleanly after blur'
    );
    assertEqual(
        resolveEscapeAction({ view: 'review', activeId: 1, editing: false, isBlank: false, typing: false, deleteArmed: false }),
        'deselect-mark',
        'Escape deselects highlighted card when not editing'
    );
    assertEqual(
        resolveEscapeAction({ view: 'review', activeId: null, editing: false, isBlank: false, typing: false, deleteArmed: false, singlePair: false }),
        'to-overview',
        'Escape from multi-pair review returns to overview'
    );
    assertEqual(
        resolveEscapeAction({ view: 'review', activeId: null, editing: false, isBlank: false, typing: false, deleteArmed: false, singlePair: true }),
        'close-room',
        'Escape from single-pair review closes room directly'
    );

    assertEqual(shouldInterceptWheel({ overFrame: false, scale: 1, deltaY: -100, ctrlOrMeta: false }), false, 'wheel outside frame passes through');
    assertEqual(shouldInterceptWheel({ overFrame: true, scale: 1, deltaY: 120, ctrlOrMeta: false }), false, 'wheel down at 1x zoom passes through for page scroll');
    assertEqual(shouldInterceptWheel({ overFrame: true, scale: 1, deltaY: 120, ctrlOrMeta: true }), true, 'ctrl+wheel over frame zooms even downward');
    assertEqual(shouldInterceptWheel({ overFrame: true, scale: 2, deltaY: 120, ctrlOrMeta: false }), true, 'wheel over zoomed frame zooms');

    const clamped = clampPan({ panX: 500, panY: -400, scale: 2, frameWidth: 400, frameHeight: 300 });
    assertEqual(clamped.panX, 200, 'clampPan clamps panX to max horizontal offset');
    assertEqual(clamped.panY, -150, 'clampPan clamps panY to min vertical offset');
    assertEqual(clampPan({ panX: 50, panY: 50, scale: 1, frameWidth: 400, frameHeight: 300 }).panX, 0, 'clampPan zeroes at 1x');

    setState({ currentLanguage: 'en' });
    assertEqual(formatZoomLabel(1, t), 'Zoom', 'formatZoomLabel at 1x in EN');
    assertEqual(formatZoomLabel(2, t), 'Zoom (200%)', 'formatZoomLabel at 2x in EN');
    setState({ currentLanguage: 'es' });
    assertEqual(formatZoomLabel(2, t), 'Ampliar (200 %)', 'formatZoomLabel at 2x in ES keeps space before %');
    setState({ currentLanguage: 'en' });

    // moveMarkRect clamps pins and keeps area boxes fully inside [0..1]
    const movedPin = moveMarkRect({ kind: 'pin', x: 0.9, y: 0.1 }, 0.3, -0.4);
    assertEqual(movedPin.x, 1, 'moveMarkRect clamps pin x to 1');
    assertEqual(movedPin.y, 0, 'moveMarkRect clamps pin y to 0');
    const movedArea = moveMarkRect({ kind: 'area', x: 0.7, y: 0.6, w: 0.25, h: 0.3 }, 0.2, 0.3);
    assert(Math.abs(movedArea.x - 0.75) < 1e-6 && movedArea.w === 0.25, 'moveMarkRect clamps area x preserving width');
    assert(Math.abs(movedArea.y - 0.7) < 1e-6 && movedArea.h === 0.3, 'moveMarkRect clamps area y preserving height');

    // resizeMarkRect supports se, ne, sw handles with minSize and [0..1] bounds
    const se = resizeMarkRect({ x: 0.2, y: 0.2, w: 0.2, h: 0.2 }, 'se', { x: 0.6, y: 0.7 });
    assert(Math.abs(se.w - 0.4) < 1e-6 && Math.abs(se.h - 0.5) < 1e-6, 'resizeMarkRect se expands box');
    const seMin = resizeMarkRect({ x: 0.2, y: 0.2, w: 0.2, h: 0.2 }, 'se', { x: 0.05, y: 0.05 });
    assert(seMin.w >= 0.015 && seMin.h >= 0.015, 'resizeMarkRect enforces minimum box size');
    const ne = resizeMarkRect({ x: 0.2, y: 0.3, w: 0.2, h: 0.2 }, 'ne', { x: 0.5, y: 0.1 });
    assert(Math.abs(ne.y - 0.1) < 1e-6 && Math.abs(ne.h - 0.4) < 1e-6 && Math.abs(ne.w - 0.3) < 1e-6, 'resizeMarkRect ne moves top and right');
    const sw = resizeMarkRect({ x: 0.3, y: 0.2, w: 0.2, h: 0.2 }, 'sw', { x: 0.1, y: 0.6 });
    assert(Math.abs(sw.x - 0.1) < 1e-6 && Math.abs(sw.w - 0.4) < 1e-6 && Math.abs(sw.h - 0.4) < 1e-6, 'resizeMarkRect sw moves left and bottom');
}

// 2. DOM integration tests
initScreenshotRoom();

// 2a. Single-pair fast path opens directly in Review, supports ✓ No issues state
{
    await openScreenshotFiles([
        { source: makeImgFile('Source_01.svg'), target: makeImgFile('Target_01.svg') }
    ], { persist: false });

    const body = document.querySelector('.screenshot-room-body');
    const stage = document.getElementById('screenshot-stage');
    const form = document.getElementById('screenshot-form');
    assert(body.classList.contains('is-review'), 'single pair skips overview and opens directly in Review');
    assert(!stage.querySelector('.shot-pager'), 'bottom pager is hidden when only 1 pair');
    assert(Boolean(form.querySelector('.shot-empty-card')), 'empty Review sidebar shows onboarding empty card');

    const clearBtn = form.querySelector('.shot-empty-card [data-shot="clear"]');
    assertEqual(clearBtn?.textContent, 'Mark as no issues', 'sidebar empty card contains Mark as no issues button');
    clearBtn.click();
    assert(body.classList.contains('is-review'), 'single pair stays in Review after clicking Mark as no issues');
    assertEqual(form.querySelector('[data-shot="clear"]')?.getAttribute('data-cleared'), 'true', 'Mark as no issues shows cleared checkmark state');
    assertEqual(form.querySelector('[data-shot="clear"]')?.textContent, 'Marked as no issues', 'button updates label in place');

    form.querySelector('[data-shot="clear"]').click();
    assertEqual(form.querySelector('[data-shot="clear"]')?.getAttribute('data-cleared'), 'false', 'clicking Marked as no issues again toggles clear state off');

    closeScreenshotRoom({ fromHistory: true });
}

// 2b. Review-mode cards, Save/Cancel, revert on edit cancel, inline card delete, Hide/Show marks, Escape, draft cleanup
{
    await openScreenshotFiles([
        { source: makeImgFile('Source_01.svg'), target: makeImgFile('Target_01.svg') },
        { source: makeImgFile('Source_02.svg'), target: makeImgFile('Target_02.svg') }
    ], { persist: false });

    const stage = document.getElementById('screenshot-stage');
    const form = document.getElementById('screenshot-form');
    const subtitle = document.getElementById('screenshot-room-subtitle');
    assert(!subtitle.hidden && subtitle.textContent.includes('2'), 'subtitle displays project title');

    // Open pair 1
    stage.querySelector('[data-shot="open"][data-pair="0"]').click();
    assertEqual(stage.querySelector('.shot-card[data-side="target"] .shot-card-filename')?.textContent, 'Target_01.svg', 'target filename shown in card header');

    // Place a pin -> compose form has Save & Cancel (and NO delete button)
    stubTargetFrameRects();
    let targetZoom = stage.querySelector('.shot-frame[data-side="target"] .shot-zoom');
    dispatchPointer(targetZoom, 'pointerdown', { clientX: 80, clientY: 60 });
    dispatchPointer(targetZoom, 'pointerup', { clientX: 80, clientY: 60 });
    assertEqual(stage.querySelectorAll('.shot-pin').length, 1, 'pin added on click');
    assertEqual(document.getElementById('shot-save-btn')?.textContent, 'Save', 'compose form shows Save button');
    assertEqual(document.getElementById('shot-cancel-btn')?.textContent, 'Cancel', 'compose form shows Cancel button');
    assert(!form.querySelector('.shot-compose-card .rw-delete'), 'compose form has no dangerous delete button');

    // Cancel on new pin discards it
    document.getElementById('shot-cancel-btn').click();
    assertEqual(stage.querySelectorAll('.shot-pin').length, 0, 'Cancel on new pin removes pin completely');
    assert(Boolean(form.querySelector('.shot-empty-card')), 'canceling only new pin returns to empty onboarding card');

    // Add Pin 1, type comment + shouldRead, click Save -> renders compact card
    stubTargetFrameRects();
    targetZoom = stage.querySelector('.shot-frame[data-side="target"] .shot-zoom');
    dispatchPointer(targetZoom, 'pointerdown', { clientX: 80, clientY: 60 });
    dispatchPointer(targetZoom, 'pointerup', { clientX: 80, clientY: 60 });
    document.getElementById('shot-comment').value = 'Clipped label';
    document.getElementById('shot-should').value = 'Save';
    document.getElementById('shot-save-btn').click();

    assert(!document.getElementById('shot-comment'), 'Save closes the compose form');
    assertEqual(form.querySelectorAll('.shot-issue-card').length, 1, 'saved issue renders as a succinct card');
    assert(form.querySelector('.shot-issue-card')?.textContent.includes('Clipped label'), 'saved card displays comment');
    assert(form.querySelector('.shot-issue-card')?.textContent.includes('Save'), 'saved card displays Should read');

    // Drag an area box (Issue 2) and save with Ctrl+Enter
    stubTargetFrameRects();
    targetZoom = stage.querySelector('.shot-frame[data-side="target"] .shot-zoom');
    dispatchPointer(targetZoom, 'pointerdown', { clientX: 40, clientY: 40 });
    dispatchPointer(targetZoom, 'pointermove', { clientX: 160, clientY: 120 });
    dispatchPointer(targetZoom, 'pointerup', { clientX: 160, clientY: 120 });
    assertEqual(stage.querySelectorAll('.shot-area').length, 1, 'area box added on drag');
    const areaComment = document.getElementById('shot-comment');
    areaComment.value = 'Button overlaps icon';
    areaComment.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true }));
    assertEqual(form.querySelectorAll('.shot-issue-card').length, 2, 'Ctrl+Enter saves second card cleanly');

    // Edit Issue 1 via pencil button, mutate text, then Cancel -> reverts original text!
    form.querySelector('[data-shot="edit-mark"]').click();
    document.getElementById('shot-comment').value = 'Accidental overwrite';
    document.getElementById('shot-cancel-btn').click();
    assert(form.querySelector('.shot-issue-card')?.textContent.includes('Clipped label'), 'Cancel on existing edit reverts original comment');
    assert(!form.querySelector('.shot-issue-card')?.textContent.includes('Accidental overwrite'), 'reverted edit drops unsaved changes');

    // Tiny drag / pointercancel must not leave .shot-draft behind
    stubTargetFrameRects();
    targetZoom = stage.querySelector('.shot-frame[data-side="target"] .shot-zoom');
    dispatchPointer(targetZoom, 'pointerdown', { clientX: 20, clientY: 20 });
    dispatchPointer(targetZoom, 'pointermove', { clientX: 21, clientY: 28 });
    assertEqual(targetZoom.querySelectorAll('.shot-draft').length, 1, 'draft appears during drag');
    dispatchPointer(targetZoom, 'pointercancel', { clientX: 21, clientY: 28 });
    assertEqual(targetZoom.querySelectorAll('.shot-draft').length, 0, 'pointercancel cleans up .shot-draft');

    // Toggle Hide marks via button + check tooltip sync
    const hideBtn = stage.querySelector('[data-shot="hide-marks"]');
    hideBtn.click();
    assert(stage.classList.contains('is-marks-hidden'), 'Hide marks adds is-marks-hidden');
    assertEqual(hideBtn.textContent, 'Show markers', 'button text switches to Show markers');
    assertEqual(hideBtn.getAttribute('aria-pressed'), 'true', 'aria-pressed switches to true');
    assertEqual(hideBtn.getAttribute('data-tooltip'), 'Show markers and boxes on the target screenshot again (H)', 'data-tooltip syncs to Show markers tooltip');

    // Clicking a saved card while marks are hidden auto-reveals marks and highlights the card
    form.querySelector('.shot-issue-card').click();
    assert(!stage.classList.contains('is-marks-hidden'), 'clicking card auto-reveals hidden marks');
    assert(form.querySelector('.shot-issue-card')?.classList.contains('is-active'), 'clicked card becomes active');

    // Toggle Zoom while hidden: hideMarks persists and button shows Zoom (200%)
    stage.querySelector('[data-shot="hide-marks"]').click();
    stage.querySelector('[data-shot="zoom"]').click();
    assert(stage.classList.contains('is-marks-hidden'), 'hideMarks persists across zoom toggle');
    assertEqual(stage.querySelector('[data-shot="zoom"]')?.textContent, 'Zoom (200%)', 'Zoom button shows active percentage');
    stage.querySelector('[data-shot="zoom"]').click();

    // Progressive Escape: open edit -> blur -> commit edit -> deselect card
    form.querySelector('[data-shot="edit-mark"]').click();
    const editInput = document.getElementById('shot-comment');
    editInput.focus();
    editInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    assert(document.activeElement !== editInput, '1st Escape blurs comment input');
    assert(Boolean(document.getElementById('shot-comment')), '1st Escape keeps edit form open');

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    assert(!document.getElementById('shot-comment'), '2nd Escape commits & closes edit form');
    assert(form.querySelector('.shot-issue-card')?.classList.contains('is-active'), '2nd Escape keeps card highlighted');

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    assert(!form.querySelector('.shot-issue-card.is-active'), '3rd Escape deselects highlighted card');

    // Delete via card X -> inline confirm -> Delete
    form.querySelectorAll('[data-shot="arm-delete-card"]')[1].click();
    assert(Boolean(form.querySelector('[data-shot="confirm-delete-card"]')), 'clicking card X shows inline delete confirmation');
    form.querySelector('[data-shot="confirm-delete-card"]').click();
    assertEqual(form.querySelectorAll('.shot-issue-card').length, 1, 'confirming card delete removes issue');

    // H shortcut toggles Hide marks
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'h', bubbles: true }));
    assert(stage.classList.contains('is-marks-hidden'), 'H key hides marks when not typing');

    // Report HTML export still includes pins even while hidden
    const reportHtml = buildScreenshotReportHtml({
        title: 'Test',
        lang: 'en',
        pairs: [{ source: 's', target: 't', sourceName: 'Source_01.svg', targetName: 'Target_01.svg' }],
        marks: [
            { id: 1, pair: 0, kind: 'pin', x: 0.2, y: 0.2, category: 'fluency', severity: 'minor', text: 'Clipped label', shouldRead: 'Save' }
        ],
        cleared: new Set(),
        pictures: new Map([['s', '<svg></svg>'], ['t', '<svg></svg>']]),
        t
    });
    assert(reportHtml.includes('class="r-pin"'), 'report export keeps pins while marks hidden');

    // Switching to Next screen via bottom pager resets hideMarks & disables Hide marks when 0 issues
    assert(Boolean(stage.querySelector('.shot-pager')), 'bottom pager renders below screenshots for 2+ pairs');
    stage.querySelector('.shot-pager [data-shot="next"]').click();
    assert(!stage.classList.contains('is-marks-hidden'), 'switching to Next resets hideMarks');
    assert(stage.querySelector('[data-shot="hide-marks"]')?.disabled, 'Hide marks disabled on screen with 0 issues');

    // Mark as no issues in sidebar toggles in place without leaving Review, and updates header progress
    form.querySelector('[data-shot="clear"]').click();
    assert(document.querySelector('.screenshot-room-body')?.classList.contains('is-review'), 'Mark as no issues stays in Review without teleporting to Overview');
    assertEqual(form.querySelector('[data-shot="clear"]')?.getAttribute('data-cleared'), 'true', 'sidebar button updates to cleared state in place');
    assert(subtitle.textContent.includes('2 of 2 reviewed'), 'header subtitle shows updated 2 of 2 reviewed progress');

    // Bottom screen picker lists per-screen status and jumps back to screen 1
    const picker = stage.querySelector('.shot-pager-picker-slot .list-picker');
    const pickerOptions = [...picker.querySelectorAll('.list-picker-option')].map((el) => el.textContent);
    assert(pickerOptions[0].includes('Target_01.svg') && pickerOptions[0].includes('1 issue'), 'screen picker shows Target_01.svg issue count');
    assert(pickerOptions[1].includes('Target_02.svg') && pickerOptions[1].includes('✓ No issues'), 'screen picker shows Target_02.svg cleared checkmark');
    picker.querySelector('.list-picker-option[data-value="0"]').click();
    assertEqual(stage.querySelector('.shot-card[data-side="target"] .shot-card-filename')?.textContent, 'Target_01.svg', 'selecting option in screen picker jumps to pair 1');

    closeScreenshotRoom({ fromHistory: true });
}

// 2d. Setup view: partial auto-pairing, hidden Unassigned when empty, ready label, Swap sides
{
    await openScreenshotFiles(
        [makeImgFile('loose-a.svg'), makeImgFile('loose-b.svg')],
        {
            setup: true,
            initialPairs: [{ source: makeImgFile('Source_01.svg'), target: makeImgFile('Target_01.svg') }],
            persist: false
        }
    );

    const stage = document.getElementById('screenshot-stage');
    assertEqual(stage.querySelectorAll('.shot-setup-pool .shot-setup-card').length, 2, 'only unmatched files appear in Unassigned pool');
    assertEqual(stage.querySelectorAll('.shot-setup-pair-row').length, 1, 'initial pair pre-populates first paired row');

    // Assign loose-a to Source, loose-b to Target
    stage.querySelector('.shot-setup-pool [data-shot="to-source"]').click();
    stage.querySelector('.shot-setup-pool [data-shot="to-target"]').click();

    assert(!stage.querySelector('.shot-setup-pool'), 'Unassigned pool and heading hide once all files are assigned');
    assertEqual(stage.querySelector('.shot-overview-progress')?.textContent, '2 pairs ready to review', 'setup shows pluralized ready copy instead of 0 of N reviewed');

    // Swap sides swaps source and target filenames
    const beforeFirstSrc = stage.querySelector('.shot-setup-pair-row .shot-setup-card figcaption')?.textContent;
    stage.querySelector('[data-shot="setup-swap"]').click();
    const afterFirstSrc = stage.querySelector('.shot-setup-pair-row .shot-setup-card figcaption')?.textContent;
    assert(beforeFirstSrc !== afterFirstSrc && afterFirstSrc === 'Target_01.svg', 'Swap sides exchanges Source and Target columns');

    closeScreenshotRoom({ fromHistory: true });
}

// 2e. Dragging pins, resizing area handles, click-outside deselect, and mid-drag Escape cancel
{
    await openScreenshotFiles([
        { source: makeImgFile('Source_01.svg'), target: makeImgFile('Target_01.svg') }
    ], { persist: false });

    const stage = document.getElementById('screenshot-stage');
    stubTargetFrameRects();
    let targetZoom = stage.querySelector('.shot-frame[data-side="target"] .shot-zoom');

    // Create a pin at (80, 60) -> (0.2, 0.2)
    dispatchPointer(targetZoom, 'pointerdown', { clientX: 80, clientY: 60 });
    dispatchPointer(targetZoom, 'pointerup', { clientX: 80, clientY: 60 });
    stubTargetFrameRects();
    let pinEl = stage.querySelector('.shot-pin');
    assertEqual(parseFloat(pinEl?.style.left), 20, 'initial pin left is 20%');
    assertEqual(parseFloat(pinEl?.style.top), 20, 'initial pin top is 20%');

    // Drag pin from (80, 60) to (200, 150) -> (0.5, 0.5)
    dispatchPointer(pinEl, 'pointerdown', { clientX: 80, clientY: 60 });
    dispatchPointer(pinEl, 'pointermove', { clientX: 200, clientY: 150 });
    dispatchPointer(pinEl, 'pointerup', { clientX: 200, clientY: 150 });
    pinEl = stage.querySelector('.shot-pin');
    assertEqual(parseFloat(pinEl?.style.left), 50, 'dragged pin moved left to 50%');
    assertEqual(parseFloat(pinEl?.style.top), 50, 'dragged pin moved top to 50%');

    // Save pin comment so we can draw an area box
    const comment = document.getElementById('shot-comment');
    comment.value = 'First pin';
    document.getElementById('shot-save-btn').click();

    // Draw area box from (40, 30) to (120, 90) -> (0.1, 0.1, w: 0.2, h: 0.2)
    stubTargetFrameRects();
    targetZoom = stage.querySelector('.shot-frame[data-side="target"] .shot-zoom');
    dispatchPointer(targetZoom, 'pointerdown', { clientX: 40, clientY: 30 });
    dispatchPointer(targetZoom, 'pointermove', { clientX: 120, clientY: 90 });
    dispatchPointer(targetZoom, 'pointerup', { clientX: 120, clientY: 90 });
    stubTargetFrameRects();
    let areaEl = stage.querySelector('.shot-area');
    assertEqual(parseFloat(areaEl?.style.width), 20, 'initial area width is 20%');
    assertEqual(parseFloat(areaEl?.style.height), 20, 'initial area height is 20%');

    // Drag SE resize handle from (120, 90) to (240, 180) -> (w: 0.5, h: 0.5)
    const seHandle = areaEl.querySelector('[data-resize-handle="se"]');
    assert(Boolean(seHandle), 'area box renders SE resize handle');
    dispatchPointer(seHandle, 'pointerdown', { clientX: 120, clientY: 90 });
    dispatchPointer(seHandle, 'pointermove', { clientX: 240, clientY: 180 });
    dispatchPointer(seHandle, 'pointerup', { clientX: 240, clientY: 180 });
    areaEl = stage.querySelector('.shot-area');
    assertEqual(parseFloat(areaEl?.style.width), 50, 'resized area width updated to 50%');
    assertEqual(parseFloat(areaEl?.style.height), 50, 'resized area height updated to 50%');

    // Save area box so activeId is highlighted without an open edit form
    const areaComment = document.getElementById('shot-comment');
    areaComment.value = 'Area note';
    document.getElementById('shot-save-btn').click();
    stubTargetFrameRects();
    targetZoom = stage.querySelector('.shot-frame[data-side="target"] .shot-zoom');

    // Clicking empty space while a saved mark is selected deselects it instead of adding a new pin
    assert(Boolean(stage.querySelector('.shot-area.is-active')), 'area box starts highlighted after save');
    dispatchPointer(targetZoom, 'pointerdown', { clientX: 350, clientY: 250 });
    dispatchPointer(targetZoom, 'pointerup', { clientX: 350, clientY: 250 });
    assert(!stage.querySelector('.shot-area.is-active'), 'clicking empty space deselects active mark');
    assertEqual(stage.querySelectorAll('.shot-pin').length, 1, 'clicking empty space to deselect does not add a new pin');

    // Pressing Escape mid-drag cancels moving a pin and snaps it back
    stubTargetFrameRects();
    pinEl = stage.querySelector('.shot-pin');
    dispatchPointer(pinEl, 'pointerdown', { clientX: 200, clientY: 150 });
    dispatchPointer(pinEl, 'pointermove', { clientX: 320, clientY: 240 });
    assertEqual(parseFloat(pinEl.style.left), 80, 'pin visually moves during drag');
    document.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    assertEqual(parseFloat(pinEl.style.left), 50, 'Escape mid-drag snaps pin back to starting left');
    assertEqual(parseFloat(pinEl.style.top), 50, 'Escape mid-drag snaps pin back to starting top');

    closeScreenshotRoom({ fromHistory: true });
}

global.URL.createObjectURL = originalCreateObjectURL;
global.URL.revokeObjectURL = originalRevokeObjectURL;

console.log(`\nscreenshotRoom: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
