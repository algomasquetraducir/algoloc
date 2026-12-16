// tests/errorBoundary.test.js
// Global error boundary helpers.

import {
    ErrorContext,
    formatAppErrorMessage,
    getContextMessageKey,
    isErrorHandled,
    markErrorHandled,
    runSafe
} from '../src/core/errorBoundary.js';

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

console.log('\nerrorBoundary — message keys');

assert(getContextMessageKey(ErrorContext.LOAD) === 'error_reading_file', 'load maps to reading key');
assert(getContextMessageKey(ErrorContext.RENDER) === 'error_render_editor', 'render maps to render key');

console.log('\nerrorBoundary — formatAppErrorMessage');

const loadMsg = formatAppErrorMessage('Error reading or parsing file: ', new Error('bad po'));
assert(loadMsg.includes('bad po'), 'load prefix includes error detail');
assert(loadMsg.startsWith('Error reading or parsing file'), 'load prefix preserved');

const renderMsg = formatAppErrorMessage('Could not display segments.', new Error('dexie down'));
assert(renderMsg.includes('Could not display segments'), 'render prefix preserved');
assert(renderMsg.includes('dexie down'), 'render context includes detail');

const globalMsg = formatAppErrorMessage('Something went wrong.', null);
assert(globalMsg === 'Something went wrong.', 'prefix without detail returns prefix only');

const refErr = formatAppErrorMessage(
    'Something went wrong. Your work in this tab should still be here.',
    new ReferenceError('getShortModelLabel is not defined')
);
assert(
    refErr === 'Something went wrong. Your work in this tab should still be here.',
    'ReferenceError detail stays out of the user modal'
);

console.log('\nerrorBoundary — handled marker');

const err = new Error('test');
assert(isErrorHandled(err) === false, 'fresh error is not handled');
markErrorHandled(err);
assert(isErrorHandled(err) === true, 'markErrorHandled flags error');

console.log('\nerrorBoundary — runSafe');

const ok = await runSafe(async () => 42, ErrorContext.RENDER);
assert(ok === 42, 'runSafe returns successful result');

const failedResult = await runSafe(async () => {
    throw new Error('boom');
}, ErrorContext.EXPORT);
assert(failedResult === undefined, 'runSafe returns undefined after handled failure');

console.log(`\nerrorBoundary: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
