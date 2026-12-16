// tests/aiPhaseD.test.js
// Phase D: plan helpers, ETA, filter, lock sync.

import {
    segmentInPretranslateScope,
    tryAutoCopySource,
    pickConsensusTmTarget,
    buildDedupeKey,
    estimateEta,
    estimateSoftTimeBand,
    formatEtaMinutes
} from '../src/core/ai/aiJobPlan.js';
import {
    dispatchAiJobLock,
    isCurrentAiJobLocked,
    resetAiJobLockStore,
    getAiJobLockState
} from '../src/core/ai/aiJobLockStore.js';
import {
    AI_DRAFTS_VIEW_FILTER,
    segmentMatchesFilters
} from '../src/core/editorFilterUtils.js';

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

console.log('\naiPhaseD — scope / auto-copy / TM consensus');
{
    assert(
        segmentInPretranslateScope({ target: '', validated: false }) === true,
        'empty unvalidated in scope'
    );
    assert(
        segmentInPretranslateScope({ target: 'Hi', validated: false }) === false,
        'non-empty out of empty scope'
    );
    assert(
        segmentInPretranslateScope({ target: '', validated: true }) === false,
        'validated never in scope'
    );

    assert(tryAutoCopySource('https://example.com')?.origin === 'copy', 'URL auto-copy');
    assert(tryAutoCopySource('a@b.co')?.origin === 'copy', 'email auto-copy');
    assert(tryAutoCopySource('...')?.origin === 'copy', 'punct auto-copy');
    assert(tryAutoCopySource('Hello world') === null, 'normal text not copied');

    assert(
        pickConsensusTmTarget([{ source: 'a', target: 'A', score: 101 }])?.target === 'A',
        '101% TM'
    );
    assert(
        pickConsensusTmTarget([
            { source: 'a', target: 'A', score: 100 },
            { source: 'a', target: 'A', score: 100 }
        ])?.target === 'A',
        'agreeing 100%'
    );
    assert(
        pickConsensusTmTarget([
            { source: 'a', target: 'A', score: 100 },
            { source: 'a', target: 'B', score: 100 }
        ]) === null,
        'conflicting 100% no consensus'
    );
}

console.log('\naiPhaseD — dedupe / ETA');
{
    const k1 = buildDedupeKey({
        source: 'Hi',
        tokenSignature: '<b>',
        contextLabel: 'body',
        prevSource: 'P',
        nextSource: 'N'
    });
    const k2 = buildDedupeKey({
        source: 'Hi',
        tokenSignature: '<b>',
        contextLabel: 'body',
        prevSource: 'OTHER',
        nextSource: 'N'
    });
    assert(k1 !== k2, 'neighbor changes dedupe key');

    const eta = estimateEta([1000, 2000, 3000], 3);
    assert(eta.avgMs === 2000, 'avg ms');
    assert(eta.etaMs === 6000, 'eta ms');
    assert(estimateEta([], 5).etaMs === null, 'no samples');
    assert(formatEtaMinutes(5000) === 'lt1', 'lt1 format');
    assert(formatEtaMinutes(120000) === '2', 'minutes format');

    const band = estimateSoftTimeBand(100, 'cloud');
    assert(band.minMinutes >= 1 && band.maxMinutes > band.minMinutes, 'soft band');
}

console.log('\naiPhaseD — AI drafts filter + lock store');
{
    assert(
        segmentMatchesFilters(
            { source: 'a', target: 'b', aiDraft: true },
            { query: '', searchSource: true, searchTarget: true, viewFilter: AI_DRAFTS_VIEW_FILTER, caseSensitive: false }
        ),
        'ai draft matches filter'
    );
    assert(
        !segmentMatchesFilters(
            { source: 'a', target: 'b', aiDraft: false },
            { query: '', searchSource: true, searchTarget: true, viewFilter: AI_DRAFTS_VIEW_FILTER, caseSensitive: false }
        ),
        'non-ai draft excluded'
    );

    resetAiJobLockStore();
    assert(isCurrentAiJobLocked() === false, 'reset unlocked');
    dispatchAiJobLock({ type: 'AI_JOB_PREPARE', jobId: 7, projectId: 1, total: 5 });
    assert(isCurrentAiJobLocked() === true, 'prepare locks');
    assert(getAiJobLockState().jobId === 7, 'job id stored');
    dispatchAiJobLock({ type: 'AI_JOB_COMPLETE', done: 5, total: 5 });
    assert(isCurrentAiJobLocked() === false, 'complete unlocks');
    resetAiJobLockStore();
}

console.log(`\naiPhaseD: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
