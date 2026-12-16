// tests/segmentUndo.test.js
import {
    seedSegmentUndoBaseline,
    recordSegmentEdit,
    undoSegmentEdit,
    redoSegmentEdit,
    clearSegmentUndo,
    recordBatchEdit,
    newerUndoIsBatch,
    undoBatchEdit,
    newerRedoIsBatch,
    notePlainWithoutUndo,
    clearBatchHistory
} from '../src/core/segmentUndo.js';

let passed = 0;
let failed = 0;
let total = 0;

function assert(condition, name) {
    total++;
    if (condition) passed++;
    else failed++;
    console.log(`  ${condition ? '✓' : '✗'} ${name}`);
}

function assertEqual(actual, expected, name) {
    assert(actual === expected, `${name} (expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)})`);
}

console.log('\n── segmentUndo.test.js ──\n');

const box = { id: 'target-a' };

console.log('baseline + undo/redo');
seedSegmentUndoBaseline(box, '');
recordSegmentEdit(box, 'hello');
recordSegmentEdit(box, 'hello world');
assertEqual(undoSegmentEdit(box), 'hello', 'undo to previous');
assertEqual(undoSegmentEdit(box), '', 'undo to empty baseline');
assertEqual(undoSegmentEdit(box), null, 'empty stack');
assertEqual(redoSegmentEdit(box), 'hello', 'redo once');
assertEqual(redoSegmentEdit(box), 'hello world', 'redo twice');
assertEqual(redoSegmentEdit(box), null, 'redo empty');

console.log('\nnew edit clears redo');
undoSegmentEdit(box);
recordSegmentEdit(box, 'branch');
assertEqual(redoSegmentEdit(box), null, 'redo cleared after branch');
assertEqual(undoSegmentEdit(box), 'hello', 'undo after branch');

clearSegmentUndo(box);
assertEqual(undoSegmentEdit(box), null, 'cleared history');

console.log('\nbatch is newer than local typing');
clearBatchHistory();
const boxB = { id: 'target-b' };
seedSegmentUndoBaseline(boxB, '');
recordSegmentEdit(boxB, 'hello');
notePlainWithoutUndo(boxB, 'hi');
recordBatchEdit([{
    segmentId: 1,
    before: { plain: 'hello', validated: false, propagatedFrom: '', propagationLocked: false },
    after: { plain: 'hi', validated: false, propagatedFrom: '', propagationLocked: false }
}]);
assert(newerUndoIsBatch(boxB), 'replace wins over older typing');
const batch = undoBatchEdit();
assertEqual(batch?.changes[0].before.plain, 'hello', 'batch undo restores previous plain');
assert(newerRedoIsBatch(boxB), 'redo offers the batch');
recordSegmentEdit(boxB, 'typed after');
assert(!newerRedoIsBatch(boxB), 'a new edit drops the batch redo');
clearBatchHistory();
clearSegmentUndo(boxB);

console.log('\ntyping after a batch wins');
const boxC = { id: 'target-c' };
seedSegmentUndoBaseline(boxC, '');
recordSegmentEdit(boxC, 'alpha');
recordBatchEdit([{
    segmentId: 2,
    before: { plain: 'alpha', validated: false, propagatedFrom: '', propagationLocked: false },
    after: { plain: 'beta', validated: false, propagatedFrom: '', propagationLocked: false }
}]);
notePlainWithoutUndo(boxC, 'beta');
recordSegmentEdit(boxC, 'beta extra');
assert(!newerUndoIsBatch(boxC), 'typing after replace wins');
assertEqual(undoSegmentEdit(boxC), 'beta', 'undo returns the replaced text');
clearBatchHistory();
clearSegmentUndo(boxC);

console.log(`\n${'─'.repeat(40)}`);
console.log(`segmentUndo tests: ${passed}/${total} passed${failed ? `, ${failed} FAILED` : ''}`);
if (failed > 0) process.exit(1);
