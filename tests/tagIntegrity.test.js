// tests/tagIntegrity.test.js
// Pre-export tag balance validation and repair.

import {
    validateTagIntegrity,
    repairTagIntegrity,
    auditDocumentTagIntegrity,
    repairDocumentTagIntegrity
} from '../src/core/tags/tagIntegrity.js';
import { PO_TAG_PROFILE, OFFICE_TAG_PROFILE, HTML_TAG_PROFILE } from '../src/core/tags/tagProfiles.js';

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

console.log('\nvalidateTagIntegrity — balanced PO color tags');
{
    const result = validateTagIntegrity('<color=red>Hero</color>', PO_TAG_PROFILE);
    assert(result.valid, 'balanced pair is valid');
}

console.log('\nvalidateTagIntegrity — unclosed PO tag');
{
    const result = validateTagIntegrity('Hi <color=red>Hero', PO_TAG_PROFILE);
    assert(!result.valid, 'unclosed opener fails');
    assert(result.issues.some((i) => i.kind === 'unclosed'), 'reports unclosed');
}

console.log('\nrepairTagIntegrity — closes orphan PO opener');
{
    const repaired = repairTagIntegrity('Hi <color=red>Hero', PO_TAG_PROFILE);
    assertEqual(repaired, 'Hi <color=red>Hero</color>', 'appends closer');
    assert(validateTagIntegrity(repaired, PO_TAG_PROFILE).valid, 'valid after repair');
}

console.log('\nrepairTagIntegrity — Office unclosed bold');
{
    const repaired = repairTagIntegrity('Word <b>bold', OFFICE_TAG_PROFILE);
    assertEqual(repaired, 'Word <b>bold</b>', 'closes b');
}

console.log('\nvalidateTagIntegrity — game tag without equals');
{
    const text = 'Pick <red>danger</red> or <br/> line.';
    const tags = validateTagIntegrity(text, PO_TAG_PROFILE);
    assert(tags.valid, 'red pair and br self-closing valid');
}

console.log('\nvalidateTagIntegrity — HTML strong pair');
{
    const result = validateTagIntegrity('Hi <strong>there</strong>', HTML_TAG_PROFILE);
    assert(result.valid, 'balanced strong');
    const broken = validateTagIntegrity('Hi <strong>there', HTML_TAG_PROFILE);
    assert(!broken.valid, 'unclosed strong fails');
    const repaired = repairTagIntegrity('Hi <strong>there', HTML_TAG_PROFILE);
    assertEqual(repaired, 'Hi <strong>there</strong>', 'closes strong');
}

console.log('\nauditDocumentTagIntegrity — document blocks');
{
    const blocks = [{
        msgid: 'A',
        sentenceSegments: [{ original: '<color=green>x', translation: 'ok' }]
    }];
    const audit = auditDocumentTagIntegrity(blocks, 'po');
    assertEqual(audit.issueCount, 1, 'one broken field');
}

console.log('\nrepairDocumentTagIntegrity — mutates blocks');
{
    const blocks = [{
        msgid: 'A',
        sentenceSegments: [{ original: 'x', translation: '<b>y' }]
    }];
    const count = repairDocumentTagIntegrity(blocks, 'docx');
    assert(count > 0, 'repaired at least one field');
    assertEqual(blocks[0].sentenceSegments[0].translation, '<b>y</b>', 'target closed');
}

console.log('\nvalidateTagIntegrity — high-density PO tags (S3t)');
{
    const {
        PO_TAG_DENSITY_FIXTURE,
        PO_TAG_GENDER_FIXTURE,
        PO_TAG_ONLY_TAIL_FIXTURE
    } = await import('./parserRoundTripHarness.js');
    assert(validateTagIntegrity(PO_TAG_DENSITY_FIXTURE, PO_TAG_PROFILE).valid, 'density PO valid');
    assert(validateTagIntegrity(PO_TAG_GENDER_FIXTURE, PO_TAG_PROFILE).valid, 'gender-style PO valid');
    assert(validateTagIntegrity(PO_TAG_ONLY_TAIL_FIXTURE, PO_TAG_PROFILE).valid, 'tag-only tail valid');
}

console.log('\nvalidateTagIntegrity — high-density HTML + Office (S3t)');
{
    const { HTML_TAG_DENSITY_FIXTURE, OFFICE_TAG_DENSITY_FIXTURE } = await import('./parserRoundTripHarness.js');
    assert(validateTagIntegrity(HTML_TAG_DENSITY_FIXTURE, HTML_TAG_PROFILE).valid, 'HTML density valid');
    assert(validateTagIntegrity(OFFICE_TAG_DENSITY_FIXTURE, OFFICE_TAG_PROFILE).valid, 'Office density valid');
}

console.log('\nrepairTagIntegrity — crossed Office nesting (S3t)');
{
    const repaired = repairTagIntegrity('<b><i>x</b></i> tail', OFFICE_TAG_PROFILE);
    assertEqual(repaired, '<b><i>x</i></b> tail', 'crossed stack repaired');
    assert(validateTagIntegrity(repaired, OFFICE_TAG_PROFILE).valid, 'repaired Office valid');
}

console.log(`\n${'─'.repeat(40)}`);
console.log(`Tag integrity tests: ${passed}/${passed + failed} passed${failed ? `, ${failed} FAILED` : ''}`);

if (failed > 0) {
    process.exit(1);
}
