// tests/aiPhaseC.test.js
// Phase C pure helpers: context summary, hashes, job lock store, shortcut.

import {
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

console.log('\naiPhaseC — job lock store + shortcuts');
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
    assert(Boolean(defaultShortcutConfig.applyAiCandidate1), 'applyAiCandidate1 kept');
    assert(!('applyAiCandidate2' in defaultShortcutConfig), 'applyAiCandidate2 removed');
    assert(!('applyAiCandidate3' in defaultShortcutConfig), 'applyAiCandidate3 removed');
}

console.log(`\naiPhaseC: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
