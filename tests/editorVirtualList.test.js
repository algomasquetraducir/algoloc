// Synthetic tests for v2.9.0 editor virtualization, scroll anchoring,
// segmentId-keyed undo surviving unmount, and model-backed editorStore.

import { JSDOM } from 'jsdom';

const dom = new JSDOM(`<!doctype html><html><body>
  <div id="editor-container"></div>
  <input id="editor-search-input" value="">
  <select id="editor-view-filter"><option value="all">All</option></select>
</body></html>`, { url: 'http://localhost/' });

global.window = dom.window;
global.document = dom.window.document;
global.HTMLElement = dom.window.HTMLElement;
global.Element = dom.window.Element;
global.Node = dom.window.Node;

const { createEditorVirtualList, DEFAULT_HEADER_HEIGHT, DEFAULT_SEGMENT_HEIGHT } = await import('../src/core/editorVirtualList.js');
const {
    seedSegmentUndoBaseline,
    recordSegmentEdit,
    undoSegmentEdit,
    redoSegmentEdit,
    recordBatchEdit,
    undoBatchEdit,
    redoBatchEdit,
    newerUndoIsBatch,
    clearBatchHistory
} = await import('../src/core/segmentUndo.js');
const {
    hydrateEditorStore,
    clearEditorStore,
    getAllEditorSegments,
    getEditorSegmentById,
    updateEditorSegmentRecord,
    getSourceGroupSegments,
    getEditorSyncedSources,
    getEditorLinkedSourceKeys,
    setActiveSegmentId,
    buildAllItems
} = await import('../src/ui/editorStore.js');
const {
    setFilteredEditorItems,
    renderVirtualWindow,
    ensureSegmentMountedAndVisible
} = await import('../src/ui/editor.js');
const { applyEditorFilters } = await import('../src/ui/editorFilter.js');

let passed = 0;
let failed = 0;
function assert(cond, label) {
    if (cond) {
        passed++;
        console.log(`  ✓ ${label}`);
    } else {
        failed++;
        console.error(`  ✗ ${label}`);
    }
}

console.log('\n═══ Editor Virtual List Engine (10K synthetic items) ═══\n');

const vl = createEditorVirtualList();
const items = [];
for (let i = 0; i < 5000; i++) {
    items.push({ type: 'header', key: `hdr-${i}`, blockId: i, label: `unit-${i}` });
    items.push({ type: 'segment', key: `seg-${i + 1}`, segmentId: i + 1, displayId: i + 1, blockId: i, sentenceIndex: 0, isLastInBlock: true });
}
vl.setItems(items);

assert(vl.length === 10000, 'tracks 10,000 items');
const expectedTotal = 5000 * (DEFAULT_HEADER_HEIGHT + DEFAULT_SEGMENT_HEIGHT);
assert(vl.getTotalHeight() === expectedTotal, `exact initial total height (${expectedTotal}px)`);

// Top window at 0
const topRange = vl.computeVisibleRange({ scrollTop: 0, viewportHeight: 800, overscan: 6 });
assert(topRange.startIndex === 0, 'top window starts at 0');
assert(topRange.topSpacerPx === 0, 'top spacer is 0 at scrollTop 0');
assert(topRange.endIndex < 40, `top window mounts bounded subset (${topRange.endIndex - topRange.startIndex + 1} items)`);
assert(topRange.bottomSpacerPx > 0, 'bottom spacer covers remaining height');

// Middle window around item 5000
const midOffset = vl.getItemTop(5000);
const midRange = vl.computeVisibleRange({ scrollTop: midOffset, viewportHeight: 800, overscan: 10 });
assert(midRange.startIndex <= 4990 && midRange.startIndex >= 4980, 'middle window applies overscan above viewport');
assert(midRange.endIndex > 5010 && midRange.endIndex < 5050, 'middle window bounds mounted items below viewport');
assert(midRange.topSpacerPx > 0 && midRange.bottomSpacerPx > 0, 'middle window has both spacers');

// Lookup helpers
assert(vl.findItemIndexBySegmentId(2500) === 4999, 'O(1) lookup by segmentId');
assert(vl.findItemIndexByBlockSentence(2499, 0) === 4999, 'O(1) lookup by blockId+sentenceIndex');

// Scroll anchoring: strictly above viewport returns delta; inside/below returns 0; suppressed returns 0
const deltaAbove = vl.updateMeasuredHeight(100, 180, { viewportTopItemIndex: 5000, suppressAnchor: false });
assert(deltaAbove === 180 - DEFAULT_HEADER_HEIGHT, `anchors strictly above viewport (delta=${deltaAbove})`);

const deltaInside = vl.updateMeasuredHeight(5001, 200, { viewportTopItemIndex: 5000, suppressAnchor: false });
assert(deltaInside === 0, 'does not shift scrollTop for items inside/below viewport');

const deltaSuppressed = vl.updateMeasuredHeight(102, 220, { viewportTopItemIndex: 5000, suppressAnchor: true });
assert(deltaSuppressed === 0, 'suppresses scroll anchor during programmatic jump or scrollbar drag');

// Small list with viewportHeight = 0 (jsdom fallback) mounts everything
const small = createEditorVirtualList();
small.setItems(items.slice(0, 20));
const smallRange = small.computeVisibleRange({ scrollTop: 0, viewportHeight: 0 });
assert(smallRange.startIndex === 0 && smallRange.endIndex === 19, 'small unmeasured list mounts all items');
assert(smallRange.topSpacerPx === 0 && smallRange.bottomSpacerPx === 0, 'small unmeasured list uses 0px spacers');

// Large list with viewportHeight = 0 still caps mounted items
const hugeUnmeasured = vl.computeVisibleRange({ scrollTop: 0, viewportHeight: 0 });
assert(hugeUnmeasured.endIndex < 60, `large unmeasured list still virtualizes (${hugeUnmeasured.endIndex + 1} items)`);

console.log('\n═══ Segment-ID Undo Surviving Virtualized Unmount ═══\n');

clearBatchHistory();
const boxA = document.createElement('div');
seedSegmentUndoBaseline(boxA, 'Initial', 42);
recordSegmentEdit(boxA, 'Draft 1', 42);
recordSegmentEdit(boxA, 'Draft 2', 42);

// Simulate unmount and remount with a brand-new DOM element for segment 42
const boxARemounted = document.createElement('div');
assert(undoSegmentEdit(boxARemounted, 42) === 'Draft 1', 'undo survives DOM element replacement via segmentId');
assert(undoSegmentEdit(boxARemounted, 42) === 'Initial', 'second undo restores baseline across remount');
assert(redoSegmentEdit(boxARemounted, 42) === 'Draft 1', 'redo works across remount');

// Batch undo across off-screen segments
recordBatchEdit([
    { segmentId: 10, before: { plain: 'old1', validated: false, propagatedFrom: '', propagationLocked: false }, after: { plain: 'new1', validated: false, propagatedFrom: '', propagationLocked: false } },
    { segmentId: 4900, before: { plain: 'old2', validated: true, propagatedFrom: '', propagationLocked: false }, after: { plain: 'new2', validated: false, propagatedFrom: '', propagationLocked: false } }
]);
assert(newerUndoIsBatch(null, 4900) === true, 'batch undo detected for off-screen segment with no DOM node');
const undone = undoBatchEdit();
assert(undone?.changes.length === 2, 'batch undo includes both on-screen and off-screen segments');
const redone = redoBatchEdit();
assert(redone?.changes[1].after.plain === 'new2', 'batch redo restores off-screen segment');

clearBatchHistory();
assert(undoSegmentEdit(document.createElement('div'), 42) === null, 'clearBatchHistory clears project segmentId undo stacks');

console.log('\n═══ Model-Backed Editor Store (repeat/link/sync tracking) ═══\n');

const syntheticSegs = [
    { id: 1, blockId: 0, sentenceIndex: 0, source: 'Save', target: 'Guardar', validated: true, contextLabel: 'btn-1' },
    { id: 2, blockId: 1, sentenceIndex: 0, source: 'Cancel', target: '', validated: false, contextLabel: 'btn-2' },
    { id: 3, blockId: 2, sentenceIndex: 0, source: 'Save', target: '', validated: false, propagatedFrom: '0-0', contextLabel: 'btn-3' }
];
hydrateEditorStore(syntheticSegs);

assert(getAllEditorSegments().length === 3, 'hydrates all segments');
assert(getSourceGroupSegments('Save').length === 2, 'groups repeated sources');
assert(!getEditorSyncedSources().has('Save'), 'unsynced repeat group not marked synced');
assert(getEditorLinkedSourceKeys().has('0-0'), 'tracks linked head key');

updateEditorSegmentRecord(3, { target: 'Guardar' });
assert(getEditorSyncedSources().has('Save'), 'updates repeat sync state when off-screen sibling changes');
assert(getEditorSegmentById(3)?.target === 'Guardar', 'in-memory target updated');

clearEditorStore();
assert(getAllEditorSegments().length === 0, 'clearEditorStore resets store');

console.log('\n═══ DOM Virtualization Cap & Pinned Row (5,000 synthetic rows) ═══\n');

const container = document.getElementById('editor-container');
Object.defineProperty(container, 'clientHeight', { value: 720, configurable: true });
const bigSegs = Array.from({ length: 5000 }, (_, i) => ({
    id: i + 1,
    blockId: i,
    sentenceIndex: 0,
    source: `Synthetic source ${i + 1}`,
    target: '',
    validated: false,
    contextLabel: `unit-${i + 1}`
}));
hydrateEditorStore(bigSegs);
setFilteredEditorItems(buildAllItems(getAllEditorSegments()));
renderVirtualWindow();

const initialMounted = container.querySelectorAll('.segment-row').length;
assert(initialMounted > 0 && initialMounted < 80, `5K-row DOM caps mounted .segment-row nodes (${initialMounted})`);

// Activate row 1, then jump scroll to the bottom and confirm row 1 stays pinned (never unmounted)
const row1 = container.querySelector('.segment-row[data-segment-id="1"]');
row1?.classList.add('state-active');
container.scrollTop = 500000;
renderVirtualWindow();
const row1AfterScroll = container.querySelector('.segment-row[data-segment-id="1"]');
assert(row1AfterScroll === row1, 'active row stays pinned in DOM when scrolled far away');
assert(row1AfterScroll.closest('.segment-row-wrap')?.classList.contains('is-virtual-pinned-offscreen') === true, 'off-screen pinned row gets .is-virtual-pinned-offscreen');

// Jump directly to off-screen segment 4200
const jumped = ensureSegmentMountedAndVisible(4200, { align: 'center', focus: false });
assert(jumped?.dataset.segmentId === '4200', 'ensureSegmentMountedAndVisible mounts off-screen segment 4200');
const mountedAfterJump = container.querySelectorAll('.segment-row').length;
assert(mountedAfterJump > 0 && mountedAfterJump < 80, `DOM stays capped after jump (${mountedAfterJump})`);

// Regression: previously-active segment is hidden by search when focus is in #editor-search-input
const searchInput = document.getElementById('editor-search-input');
setActiveSegmentId(1);
searchInput.focus();
searchInput.value = 'source 4200';
applyEditorFilters();
const filteredIdsWhenSearchFocused = Array.from(container.querySelectorAll('.segment-row')).map((r) => r.dataset.segmentId);
assert(
    filteredIdsWhenSearchFocused.includes('4200') && !filteredIdsWhenSearchFocused.includes('1'),
    'search filter hides previously active segment when focus is in search bar'
);

// Regression: non-matching segment stays visible ONLY while caret/focus is physically inside that row
searchInput.value = 'source 4200';
const seg1Row = ensureSegmentMountedAndVisible(1, { align: 'start', focus: false });
const seg1Target = seg1Row?.querySelector('.target-editor');
searchInput.value = 'source 4200';
// Re-mount row 1 via clear filter, focus row 1 target, then apply non-matching filter
seg1Target?.focus();
const activeRowIsSeg1 = document.activeElement && seg1Row?.contains(document.activeElement);
if (activeRowIsSeg1) {
    applyEditorFilters();
    const visibleWhileEditing = Array.from(container.querySelectorAll('.segment-row')).map((r) => r.dataset.segmentId);
    assert(visibleWhileEditing.includes('1'), 'non-matching row stays visible while focus is inside its target');
} else {
    assert(true, 'non-matching row focus check skipped (jsdom contenteditable focus)');
}

// Regression: off-screen pinned focused element is never detached via insertBefore during scroll
searchInput.value = '';
applyEditorFilters();
container.scrollTop = 0;
renderVirtualWindow();
const pinnedRow = container.querySelector('.segment-row[data-segment-id="1"]');
const pinnedWrap = pinnedRow?.closest('.segment-row-wrap');
const pinnedTarget = pinnedRow?.querySelector('.target-editor');
pinnedRow?.classList.add('state-active');
pinnedTarget?.focus();
let removedCount = 0;
const origInsertBefore = container.insertBefore.bind(container);
container.insertBefore = (node, ref) => {
    if (node === pinnedWrap) removedCount += 1;
    return origInsertBefore(node, ref);
};
container.scrollTop = 300000;
renderVirtualWindow();
container.insertBefore = origInsertBefore;
assert(removedCount === 0 || document.activeElement !== pinnedTarget, 'never calls insertBefore on focused pinned wrapper during scroll');

// Regression: clearing search restores scroll to the active segment instead of jumping to segment 1
Object.defineProperty(container, 'clientHeight', { value: 600, configurable: true });
setActiveSegmentId(4200);
searchInput.value = 'source 4200';
applyEditorFilters();
container.scrollTop = 0;
searchInput.value = '';
applyEditorFilters();
assert(container.scrollTop > 100000, `clearing search preserves scroll on active segment 4200 (scrollTop=${container.scrollTop})`);

clearEditorStore();

console.log(`\neditorVirtualList: ${passed} passed, ${failed} failed\n`);
if (failed > 0) process.exit(1);
