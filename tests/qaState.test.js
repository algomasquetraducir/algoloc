// tests/qaState.test.js
// QA run cache helpers.

import {
    setQaRunResults,
    getQaIssuesForSegment,
    clearQaState,
    hasQaRun
} from '../src/core/qaState.js';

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

console.log('\nqaState — hasQaRun / clear');

clearQaState();
assert(hasQaRun() === false, 'starts without a run');

setQaRunResults([
    { checkId: 'empty_target', severity: 'warning', segmentId: 1, messageKey: 'qa_issue_empty_target' },
    { checkId: 'tag_mismatch', severity: 'warning', segmentId: 1, messageKey: 'qa_issue_tag_mismatch', messageVars: { detail: 'x' } },
    { checkId: 'double_space', severity: 'warning', segmentId: 2, messageKey: 'qa_issue_double_space' }
]);
assert(hasQaRun() === true, 'setQaRunResults marks hasQaRun');

console.log('\nqaState — getQaIssuesForSegment');

const seg1Default = getQaIssuesForSegment(1);
assert(
    seg1Default.length === 1 && seg1Default[0].checkId === 'tag_mismatch',
    'default prefs omit empty_target and return tag_mismatch'
);

const seg1All = getQaIssuesForSegment(1, {
    enabledChecks: {
        empty_target: true,
        tag_mismatch: true,
        glossary_target: true,
        number_mismatch: true,
        whitespace_edge: true,
        double_space: true
    }
});
assert(seg1All.length === 2, 'segment 1 has two issues when empty_target is enabled');

const seg1TagsOnly = getQaIssuesForSegment(1, {
    enabledChecks: {
        empty_target: false,
        tag_mismatch: true,
        glossary_target: true,
        number_mismatch: true,
        whitespace_edge: true,
        double_space: true
    }
});
assert(seg1TagsOnly.length === 1 && seg1TagsOnly[0].checkId === 'tag_mismatch', 'respects enabledChecks');

assert(getQaIssuesForSegment(99).length === 0, 'unknown segment returns empty');

clearQaState();
assert(getQaIssuesForSegment(1).length === 0, 'cleared state returns empty');

console.log(`\nqaState: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
