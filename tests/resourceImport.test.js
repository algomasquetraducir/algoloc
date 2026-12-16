// tests/resourceImport.test.js
// Pure TM / glossary import origin and file-type helpers.

import {
    resolveResourceImportOrigin,
    shouldAnnounceResourceImport,
    isTmImportFile,
    isGlossaryImportFile
} from '../src/core/resourceImport.js';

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
    assert(
        actual === expected,
        `${message} (expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)})`
    );
}

console.log('\nresourceImport — origin');
{
    const emptyMain = resolveResourceImportOrigin('Main', 0);
    assertEqual(emptyMain.origin, 'Main', 'empty Main import stays Main');
    assertEqual(emptyMain.divertedToReference, false, 'empty Main is not diverted');

    const filledMain = resolveResourceImportOrigin('Main', 3);
    assertEqual(filledMain.origin, 'Reference', 'non-empty Main import becomes Reference');
    assertEqual(filledMain.divertedToReference, true, 'non-empty Main is diverted');

    const explicitRefOnEmpty = resolveResourceImportOrigin('Reference', 0);
    assertEqual(explicitRefOnEmpty.origin, 'Reference', 'explicit Reference stays Reference when empty');
    assertEqual(explicitRefOnEmpty.divertedToReference, false, 'explicit Reference is not diverted');

    const explicitRefOnFilled = resolveResourceImportOrigin('Reference', 8);
    assertEqual(explicitRefOnFilled.origin, 'Reference', 'explicit Reference stays Reference when filled');
    assertEqual(explicitRefOnFilled.divertedToReference, false, 'explicit Reference on filled is not diverted');
}

console.log('\nresourceImport — announce toast');
{
    assert(!shouldAnnounceResourceImport({ origin: 'Main', divertedToReference: false }), 'filling empty Main is silent');
    assert(shouldAnnounceResourceImport({ origin: 'Reference', divertedToReference: false }), 'explicit Reference still toasts');
    assert(shouldAnnounceResourceImport({ origin: 'Reference', divertedToReference: true }), 'diverted-to-Reference still toasts');
}

console.log('\nresourceImport — file types');
{
    assert(isTmImportFile({ name: 'memory.tmx' }), 'accepts .tmx');
    assert(isTmImportFile({ name: 'Memory.TMX' }), 'accepts uppercase .TMX');
    assert(!isTmImportFile({ name: 'terms.tbx' }), 'rejects .tbx as TM');
    assert(!isTmImportFile(null), 'rejects null TM file');

    assert(isGlossaryImportFile({ name: 'terms.tbx' }), 'accepts .tbx');
    assert(isGlossaryImportFile({ name: 'terms.csv' }), 'accepts .csv');
    assert(isGlossaryImportFile({ name: 'Terms.TBX' }), 'accepts uppercase .TBX');
    assert(!isGlossaryImportFile({ name: 'memory.tmx' }), 'rejects .tmx as glossary');
    assert(!isGlossaryImportFile(null), 'rejects null glossary file');
}

console.log(`\nresourceImport: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
