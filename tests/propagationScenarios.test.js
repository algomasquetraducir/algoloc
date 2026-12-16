// tests/propagationScenarios.test.js
// Propagation planner + repeat-count scenarios (including real DOCX sample when present).

import { JSDOM } from 'jsdom';
import { readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
    buildSourceRepeatCounts,
    planAutoPropagation,
    buildSegmentKey
} from '../src/core/autoPropagation.js';
import { flattenBlocksToSegments } from '../src/core/projectStore.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const samplesDir = join(__dirname, '..', 'samples');

const dom = new JSDOM();
global.DOMParser = dom.window.DOMParser;
global.XMLSerializer = dom.window.XMLSerializer;
global.Node = dom.window.Node;
global.window = dom.window;

const { parseDocxContent } = await import('../src/core/parsers/docx.js');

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

function rowsToPlannerSegments(rows) {
    return rows.map((row) => ({
        key: buildSegmentKey(row.blockId, row.sentenceIndex),
        sourcePlain: row.source,
        targetPlain: row.target,
        validated: Boolean(row.validated),
        propagationLocked: Boolean(row.propagationLocked),
        propagatedFrom: row.propagatedFrom ?? ''
    }));
}

console.log('\nplanAutoPropagation — validate then manual re-propagate');
{
    const rows = [
        { blockId: 0, sentenceIndex: 0, source: 'Repeated phrase.', target: 'Frase A.', validated: true, propagationLocked: false },
        { blockId: 1, sentenceIndex: 0, source: 'Repeated phrase.', target: 'Frase A.', validated: false, propagationLocked: false, propagatedFrom: '0-0' },
        { blockId: 2, sentenceIndex: 0, source: 'Repeated phrase.', target: '', validated: false, propagationLocked: false },
        { blockId: 3, sentenceIndex: 0, source: 'Unique.', target: '', validated: false, propagationLocked: false }
    ];
    const segments = rowsToPlannerSegments(rows);

    const afterValidate = planAutoPropagation(segments, 'Repeated phrase.', '0-0', 'Frase A.');
    assertEqual(afterValidate.emptyKeys.length, 1, 'validate fills one empty sibling');
    assertEqual(afterValidate.emptyKeys[0], '2-0', 'empty sibling key');

    segments[1].propagatedFrom = '0-0';
    segments[2].targetPlain = 'Frase A.';
    const manual = planAutoPropagation(segments, 'Repeated phrase.', '0-0', 'Frase nueva.');
    assertEqual(manual.connectedKeys.length, 1, 'connected sibling updates silently');
    assertEqual(manual.connectedKeys[0], '1-0', 'connected sibling key');
    assertEqual(manual.populated.length, 1, 'unconnected filled sibling needs confirm');
    assertEqual(manual.populated[0].key, '2-0', 'unconnected sibling key');
}

console.log('\nplanAutoPropagation — locked sibling only on manual');
{
    const rows = [
        { blockId: 0, sentenceIndex: 0, source: 'Same', target: 'New', validated: false, propagationLocked: false },
        { blockId: 1, sentenceIndex: 0, source: 'Same', target: 'Custom', validated: false, propagationLocked: true }
    ];
    const segments = rowsToPlannerSegments(rows);
    const autoPlan = planAutoPropagation(segments, 'Same', '0-0', 'New');
    assertEqual(autoPlan.populated.length, 0, 'auto skips locked populated');
    assertEqual(autoPlan.lockedPopulated.length, 0, 'auto does not expose locked bucket');

    const manualPlan = planAutoPropagation(segments, 'Same', '0-0', 'New', {
        includeLocked: true,
        includeValidated: true
    });
    assertEqual(manualPlan.lockedPopulated.length, 1, 'manual exposes locked populated');
    assertEqual(manualPlan.lockedPopulated[0].key, '1-0', 'locked key');
}

console.log('\nplanAutoPropagation — manual includes validated and locked siblings');
{
    const segments = [
        { key: '0-0', sourcePlain: 'Same', targetPlain: 'New text', validated: true, propagationLocked: false },
        { key: '1-0', sourcePlain: 'Same', targetPlain: 'Old', validated: true, propagationLocked: false },
        { key: '2-0', sourcePlain: 'Same', targetPlain: 'Custom', validated: true, propagationLocked: true }
    ];
    const autoPlan = planAutoPropagation(segments, 'Same', '0-0', 'New text');
    assertEqual(autoPlan.populated.length, 0, 'auto skips validated siblings');

    const manualPlan = planAutoPropagation(segments, 'Same', '0-0', 'New text', {
        includeLocked: true,
        includeValidated: true
    });
    assertEqual(manualPlan.populated.length, 1, 'manual offers validated overwrite');
    assertEqual(manualPlan.populated[0].key, '1-0', 'validated sibling key');
    assertEqual(manualPlan.lockedPopulated.length, 1, 'manual offers locked validated overwrite');
    assertEqual(manualPlan.lockedPopulated[0].key, '2-0', 'locked validated sibling key');
}

console.log('\nplanAutoPropagation — skip siblings that already match');
{
    const segments = [
        { key: '0-0', sourcePlain: 'Same', targetPlain: 'Match', validated: false, propagationLocked: false },
        { key: '1-0', sourcePlain: 'Same', targetPlain: 'Match', validated: true, propagationLocked: false }
    ];
    const manualPlan = planAutoPropagation(segments, 'Same', '0-0', 'Match', {
        includeLocked: true,
        includeValidated: true
    });
    assertEqual(manualPlan.emptyKeys.length, 0, 'no empty siblings');
    assertEqual(manualPlan.populated.length, 0, 'no overwrite when target already matches');
    assertEqual(manualPlan.lockedPopulated.length, 0, 'no locked overwrite when target matches');
}

console.log('\nponencia-copia.docx — duplicate source detection');
{
    const docxPath = join(samplesDir, 'ponencia-copia.docx');
    if (!existsSync(docxPath)) {
        console.log('  ⚠ ponencia-copia.docx not found — skipping');
    } else {
        const buf = readFileSync(docxPath);
        const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
        const result = await parseDocxContent(ab);
        const rows = flattenBlocksToSegments(result.entries);
        const repeatCounts = buildSourceRepeatCounts(rows);
        const repeated = [...repeatCounts.entries()].filter(([, count]) => count >= 2);

        assert(rows.length > 0, 'ponencia parses to translatable rows');
        assert(repeated.length > 0, 'ponencia contains at least one repeated source string');
        console.log(`  ℹ ${rows.length} segments, ${repeated.length} repeated source keys (top: ${repeated.slice(0, 3).map(([s, c]) => `${JSON.stringify(s.slice(0, 40))}×${c}`).join('; ')})`);
    }
}

console.log(`\n${'─'.repeat(40)}`);
console.log(`Propagation scenario tests: ${passed}/${passed + failed} passed${failed ? `, ${failed} FAILED` : ''}`);

if (failed > 0) {
    process.exit(1);
}
