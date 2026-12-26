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

test('language prefixes pair automatically', () => {
    const plan = screenshotDropPlan([
        { name: 'es_01.png' },
        { name: 'en_01.png' },
        { name: 'en-home.png' },
        { name: 'es-home.png' }
    ]);
    assert.equal(plan.needsSetup, false);
    assert.equal(plan.pairs.length, 2);
    assert.equal(plan.pairs[0].source.name, 'en_01.png');
    assert.equal(plan.pairs[0].target.name, 'es_01.png');
    assert.equal(plan.pairs[1].source.name, 'en-home.png');
    assert.equal(plan.pairs[1].target.name, 'es-home.png');
    assert.equal(plan.detectedSourceLang, 'en');
    assert.equal(plan.detectedTargetLang, 'es');
});

test('Spanish origen/destino tokens pair automatically', () => {
    const plan = screenshotDropPlan([
        { name: 'origen_01.png' },
        { name: 'destino_01.png' },
        { name: '02_destino.png' },
        { name: '02_origen.png' }
    ]);
    assert.equal(plan.needsSetup, false);
    assert.equal(plan.pairs.length, 2);
    assert.equal(plan.pairs[0].source.name, 'origen_01.png');
    assert.equal(plan.pairs[0].target.name, 'destino_01.png');
    assert.equal(plan.pairs[1].source.name, '02_origen.png');
    assert.equal(plan.pairs[1].target.name, '02_destino.png');
});

test('partial auto-pairs are preserved alongside unmatched files', () => {
    const plan = screenshotDropPlan([
        { name: 'Source_01.png' },
        { name: 'Target_01.png' },
        { name: 'extra.png' }
    ]);
    assert.equal(plan.needsSetup, true);
    assert.equal(plan.pairs.length, 1);
    assert.equal(plan.pairs[0].source.name, 'Source_01.png');
    assert.equal(plan.pairs[0].target.name, 'Target_01.png');
    assert.equal(plan.unmatched.length, 1);
    assert.equal(plan.unmatched[0].name, 'extra.png');
});

test('language subfolders pair automatically', () => {
    const plan = screenshotDropPlan([
        { name: '01_home.png', webkitRelativePath: 'LQA/es/01_home.png' },
        { name: '01_home.png', webkitRelativePath: 'LQA/en/01_home.png' },
        { name: 'step1.png', webkitRelativePath: 'LQA/en/onboarding/step1.png' },
        { name: 'step1.png', webkitRelativePath: 'LQA/es/onboarding/step1.png' }
    ]);
    assert.equal(plan.needsSetup, false);
    assert.equal(plan.pairs.length, 2);
    assert.equal(plan.pairs[0].source.webkitRelativePath, 'LQA/en/01_home.png');
    assert.equal(plan.pairs[0].target.webkitRelativePath, 'LQA/es/01_home.png');
    assert.equal(plan.pairs[1].source.webkitRelativePath, 'LQA/en/onboarding/step1.png');
    assert.equal(plan.pairs[1].target.webkitRelativePath, 'LQA/es/onboarding/step1.png');
});

test('language subfolders respect selected sourceLang and targetLang', () => {
    const plan = screenshotDropPlan(
        [
            { name: 'checkout.png', _relativePath: 'LQA/fr-FR/checkout.png' },
            { name: 'checkout.png', _relativePath: 'LQA/es-ES/checkout.png' }
        ],
        { sourceLang: 'fr-FR', targetLang: 'es-ES' }
    );
    assert.equal(plan.needsSetup, false);
    assert.equal(plan.pairs.length, 1);
    assert.equal(plan.pairs[0].source._relativePath, 'LQA/fr-FR/checkout.png');
    assert.equal(plan.pairs[0].target._relativePath, 'LQA/es-ES/checkout.png');
    assert.equal(plan.detectedSourceLang, 'fr-FR');
    assert.equal(plan.detectedTargetLang, 'es-ES');
});

test('side subfolders (source/target and origen/destino) pair automatically', () => {
    const plan = screenshotDropPlan([
        { name: 'home.png', webkitRelativePath: 'LQA/target/home.png' },
        { name: 'home.png', webkitRelativePath: 'LQA/source/home.png' },
        { name: '1.png', _relativePath: 'LQA/destino/1.png' },
        { name: '1.png', _relativePath: 'LQA/origen/1.png' }
    ]);
    assert.equal(plan.needsSetup, false);
    assert.equal(plan.pairs.length, 2);
    assert.equal(plan.pairs[0].source._relativePath, 'LQA/origen/1.png');
    assert.equal(plan.pairs[0].target._relativePath, 'LQA/destino/1.png');
    assert.equal(plan.pairs[1].source.webkitRelativePath, 'LQA/source/home.png');
    assert.equal(plan.pairs[1].target.webkitRelativePath, 'LQA/target/home.png');
});

test('flat folder and three-language folder fall back cleanly to setup', () => {
    const flat = screenshotDropPlan([
        { name: '01.png', webkitRelativePath: 'my_shots/01.png' },
        { name: '02.png', webkitRelativePath: 'my_shots/02.png' }
    ]);
    assert.equal(flat.needsSetup, true);
    assert.equal(flat.pairs.length, 0);

    const triLang = screenshotDropPlan([
        { name: 'home.png', webkitRelativePath: 'LQA/en/home.png' },
        { name: 'home.png', webkitRelativePath: 'LQA/es/home.png' },
        { name: 'home.png', webkitRelativePath: 'LQA/fr/home.png' }
    ]);
    assert.equal(triLang.needsSetup, true);
    assert.equal(triLang.pairs.length, 0);
});
