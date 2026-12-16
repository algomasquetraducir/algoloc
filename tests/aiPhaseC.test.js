// tests/aiPhaseC.test.js
// Phase C pure helpers: alternatives parse, context summary, hashes.

import {
    parseModelAlternatives,
    parseAssistResponse,
    summarizeContextPack,
    hashForAiMeta,
    createAiRunId
} from '../src/core/ai/segmentTranslate.js';
import { buildContextPack } from '../src/core/ai/contextPack.js';
import { isCurrentAiJobLocked, dispatchAiJobLock, resetAiJobLockStore } from '../src/core/ai/aiJobLockStore.js';
import { defaultShortcutConfig, shortcutRegistry } from '../src/core/shortcutRegistry.js';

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

console.log('\naiPhaseC — parseModelAlternatives');
{
    assert(
        parseModelAlternatives('["Uno","Dos","Tres"]').join('|') === 'Uno|Dos|Tres',
        'JSON array'
    );
    assert(
        parseModelAlternatives('```json\n["A","B"]\n```').join('|') === 'A|B',
        'fenced JSON'
    );
    assert(
        parseModelAlternatives('1. Alpha\n2. Beta\n3. Gamma').length === 3,
        'numbered lines'
    );
    assert(parseModelAlternatives('').length === 0, 'empty');
    assert(parseModelAlternatives('["only"]').length === 1, 'single');
}

console.log('\naiPhaseC — parseAssistResponse');
{
    const rewrite = parseAssistResponse('{"kind":"rewrite","text":"Hola"}');
    assert(rewrite.kind === 'rewrite' && rewrite.text === 'Hola', 'JSON rewrite');
    const answer = parseAssistResponse('{"kind":"answer","text":"Means OK."}');
    assert(answer.kind === 'answer' && answer.text.includes('OK'), 'JSON answer');
    const fenced = parseAssistResponse('```json\n{"kind":"rewrite","text":"Corto"}\n```');
    assert(fenced.kind === 'rewrite' && fenced.text === 'Corto', 'fenced assist JSON');
    const plain = parseAssistResponse('Just some advice.');
    assert(plain.kind === 'answer' && plain.text === 'Just some advice.', 'plain falls back to answer');
}

console.log('\naiPhaseC — summarizeContextPack / hash');
{
    const pack = buildContextPack({
        source: 'Hello',
        glossaryHits: [{ term: 'Hello', target: 'Hola' }],
        tmMatches: [{ source: 'Hello', target: 'Hola', score: 94 }],
        neighbors: [{ role: 'prev', source: 'Prev' }]
    });
    const summary = summarizeContextPack(pack);
    assert(summary.glossaryCount === 1, 'glossary count');
    assert(summary.tmBestScore === 94, 'tm score');
    assert(summary.neighborCount === 1, 'neighbor count');
    assert(hashForAiMeta('abc') === hashForAiMeta('abc'), 'hash stable');
    assert(hashForAiMeta('abc') !== hashForAiMeta('abd'), 'hash differs');
    assert(createAiRunId().startsWith('seg_'), 'run id prefix');
}

console.log('\naiPhaseC — job lock store + shortcut');
{
    resetAiJobLockStore();
    assert(isCurrentAiJobLocked() === false, 'idle unlocked');
    dispatchAiJobLock({ type: 'AI_JOB_PREPARE', jobId: 1, projectId: 1, total: 10 });
    assert(isCurrentAiJobLocked() === true, 'preparing locked');
    dispatchAiJobLock({ type: 'AI_JOB_COMPLETE', done: 10, total: 10 });
    assert(isCurrentAiJobLocked() === false, 'complete unlocked');
    resetAiJobLockStore();

    assert(defaultShortcutConfig.aiTranslateSegment?.key === 'A', 'default AI shortcut');
    assert(shortcutRegistry.aiTranslateSegment?.labelKey === 'shortcut_ai_translate', 'registry label');
}

console.log(`\naiPhaseC: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
