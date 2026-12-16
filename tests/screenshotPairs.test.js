import test from 'node:test';
import assert from 'node:assert/strict';
import { screenshotDropPlan } from '../src/core/screenshotPairs.js';

test('named Source_01 and Target_01 skip setup', () => {
    const plan = screenshotDropPlan([
        { name: 'Source_01.png' },
        { name: 'Target_01.png' }
    ]);
    assert.equal(plan.needsSetup, false);
    assert.equal(plan.pairs.length, 1);
});

test('a full Source_XX / Target_XX set skips setup', () => {
    const plan = screenshotDropPlan([
        { name: 'Source_01.png' },
        { name: 'Target_01.png' },
        { name: 'Source_02.jpg' },
        { name: 'Target_02.jpg' },
        { name: '.DS_Store' }
    ]);
    assert.equal(plan.needsSetup, false);
    assert.equal(plan.pairs.length, 2);
});

test('loose pictures need setup', () => {
    const plan = screenshotDropPlan([
        { name: 'hero.png' },
        { name: 'hero-es.png' }
    ]);
    assert.equal(plan.needsSetup, true);
    assert.equal(plan.pairs.length, 0);
});

test('a source without its target needs setup', () => {
    const plan = screenshotDropPlan([
        { name: 'Source_01.png' },
        { name: 'notes.txt' }
    ]);
    assert.equal(plan.needsSetup, true);
    assert.equal(plan.incomplete, 1);
});
