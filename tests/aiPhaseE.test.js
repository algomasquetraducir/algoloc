// tests/aiPhaseE.test.js
// Phase E: provenance/revert, secret-exclusion, filter polish (mocked / pure only).

import {
    normalizeAiMeta,
    normalizeAiProjectPreferences,
    segmentFieldsForAlgolocExport,
    canRevertAiDraft,
    isAiDraftUserEdited,
    buildConditionalRevertUpdates,
    syncAiMetaUserEdited,
    assertAlgolocSnapshotHasNoSecrets
} from '../src/core/ai/aiProvenance.js';
import {
    AI_DRAFTS_VIEW_FILTER,
    segmentMatchesFilters
} from '../src/core/editorFilterUtils.js';
import { ALGOLOC_VERSION } from '../src/core/algolocSchema.js';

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

console.log('\naiPhaseE — generatedTarget / priorTarget in normalizeAiMeta');
{
    const longTarget = 'Hola '.repeat(100);
    const meta = normalizeAiMeta({
        runId: 'run-1',
        generatedTarget: longTarget,
        priorTarget: '',
        userEdited: false,
        apiKey: 'sk-leak-should-drop',
        prompt: 'drop me'
    });
    assert(meta?.generatedTarget === longTarget, 'keeps long generatedTarget');
    assert(meta?.priorTarget === '', 'keeps empty priorTarget');
    assert(!('apiKey' in meta) && !('prompt' in meta), 'drops secrets from aiMeta');
}

console.log('\naiPhaseE — conditional revert (equality only)');
{
    const untouched = {
        target: 'Hola',
        aiDraft: true,
        aiMeta: { runId: 'r1', generatedTarget: 'Hola', priorTarget: '' }
    };
    assert(canRevertAiDraft(untouched) === true, 'untouched draft can revert');
    assert(isAiDraftUserEdited(untouched) === false, 'untouched is not user-edited');

    const updates = buildConditionalRevertUpdates(untouched);
    assert(updates?.target === '' && updates.aiDraft === false && updates.aiMeta === null, 'reverts to prior');

    const edited = {
        target: 'Hola mundo',
        aiDraft: true,
        aiMeta: { runId: 'r1', generatedTarget: 'Hola', priorTarget: '' }
    };
    assert(canRevertAiDraft(edited) === false, 'edited draft cannot revert');
    assert(isAiDraftUserEdited(edited) === true, 'edited is user-edited');
    assert(buildConditionalRevertUpdates(edited) === null, 'no overwrite of human edit');

    const noMeta = { target: 'Hola', aiDraft: true, aiMeta: { runId: 'r1' } };
    assert(canRevertAiDraft(noMeta) === false, 'missing generatedTarget cannot revert');

    const validatedAi = {
        target: 'Hola',
        validated: true,
        aiDraft: true,
        aiMeta: { runId: 'r1', generatedTarget: 'Hola', priorTarget: '' }
    };
    assert(canRevertAiDraft(validatedAi) === false, 'validated AI segment cannot revert');
    assert(buildConditionalRevertUpdates(validatedAi) === null, 'no overwrite of validated segment');
}

console.log('\naiPhaseE — syncAiMetaUserEdited');
{
    const base = normalizeAiMeta({
        runId: 'r1',
        generatedTarget: 'Hola',
        priorTarget: '',
        userEdited: false
    });
    const synced = syncAiMetaUserEdited(base, 'Hola editado');
    assert(synced?.userEdited === true, 'marks userEdited when diverged');
    const back = syncAiMetaUserEdited(synced, 'Hola');
    assert(back?.userEdited === false, 'clears userEdited when restored to generated');
}

console.log('\naiPhaseE — secret exclusion on .algoloc snapshot');
{
    assert(ALGOLOC_VERSION === 3, 'schema v3');

    const safe = {
        version: 2,
        project: {
            name: 'Demo',
            aiPreferences: normalizeAiProjectPreferences({
                provider: 'gemini',
                model: 'gemini-2.5-flash',
                projectInstructions: 'Formal',
                apiKey: 'sk-should-never-persist'
            })
        },
        segments: [
            segmentFieldsForAlgolocExport({
                id: 1,
                projectId: 9,
                source: 'Hi',
                target: 'Hola',
                aiDraft: true,
                aiMeta: {
                    runId: 'r1',
                    generatedTarget: 'Hola',
                    priorTarget: '',
                    apiKey: 'drop'
                }
            })
        ]
    };

    let threw = false;
    try {
        assertAlgolocSnapshotHasNoSecrets(safe);
    } catch {
        threw = true;
    }
    assert(!threw, 'safe snapshot passes');
    assert(!('apiKey' in (safe.project.aiPreferences || {})), 'prefs strip apiKey');
    assert(!('id' in safe.segments[0]) && !('projectId' in safe.segments[0]), 'segment ids stripped');
    assert(safe.segments[0].aiMeta?.generatedTarget === 'Hola', 'provenance round-trips');

    const withJobs = { ...safe, aiJobs: [{ id: 1 }] };
    threw = false;
    try {
        assertAlgolocSnapshotHasNoSecrets(withJobs);
    } catch (err) {
        threw = /jobs|credentials/i.test(String(err?.message || err));
    }
    assert(threw, 'rejects aiJobs in snapshot');

    const withKeyField = {
        version: 2,
        project: { name: 'x', aiPreferences: {} },
        segments: [],
        apiKey: 'sk-abcdefghijklmnopqrstuvwxyz012345'
    };
    threw = false;
    try {
        assertAlgolocSnapshotHasNoSecrets(withKeyField);
    } catch {
        threw = true;
    }
    assert(threw, 'rejects top-level apiKey / secret-looking payload');
}

console.log('\naiPhaseE — AI drafts filter (edited still visible)');
{
    const filters = {
        query: '',
        searchSource: true,
        searchTarget: true,
        viewFilter: AI_DRAFTS_VIEW_FILTER,
        caseSensitive: false
    };
    assert(
        segmentMatchesFilters({ source: 'a', target: 'b', aiDraft: true }, filters),
        'untouched AI draft matches'
    );
    assert(
        segmentMatchesFilters(
            { source: 'a', target: 'edited', aiDraft: true },
            filters
        ),
        'edited AI draft still matches filter (review all drafts)'
    );
    assert(
        !segmentMatchesFilters({ source: 'a', target: 'b', aiDraft: false }, filters),
        'non-draft excluded'
    );
}

console.log(`\naiPhaseE: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
