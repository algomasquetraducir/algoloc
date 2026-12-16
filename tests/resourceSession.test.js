// tests/resourceSession.test.js
// Main TM / glossary survive Recents, reload, and return-to-modes.

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
    isResourcePanelActive,
    shouldClearResourceTables,
    selectLatestProjectForResourceMigration,
    RESOURCE_CLEAR_ALGOLOC_IMPORT,
    RESOURCE_PRESERVE_REASONS
} from '../src/core/resourceLifecycle.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const src = (rel) => readFileSync(join(root, rel), 'utf8');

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

console.log('\nresourceLifecycle — clear policy');
{
    for (const reason of RESOURCE_PRESERVE_REASONS) {
        assert(!shouldClearResourceTables(reason), `preserve ${reason}`);
    }
    assert(shouldClearResourceTables(RESOURCE_CLEAR_ALGOLOC_IMPORT), 'algoloc import replaces tables');
    assert(!shouldClearResourceTables(''), 'empty reason does not wipe');
    assert(!shouldClearResourceTables('file-reload'), 'reloading a source file does not wipe');
}

console.log('\nresourceLifecycle — pre-v11 TM/glossary attach to latest project');
{
    assertEqual(selectLatestProjectForResourceMigration([]), null, 'empty project list');
    assertEqual(selectLatestProjectForResourceMigration(null), null, 'null project list');
    const latest = selectLatestProjectForResourceMigration([
        { id: 1, lastModified: 100 },
        { id: 3, lastModified: 400 },
        { id: 2, lastModified: 200 }
    ]);
    assertEqual(latest?.id, 3, 'most recently modified project inherits global rows');
    const missingDates = selectLatestProjectForResourceMigration([{ id: 8 }, { id: 9, lastModified: 1 }]);
    assertEqual(missingDates?.id, 9, 'missing lastModified sorts as oldest');
}

console.log('\nresourceLifecycle — panel active (reload loses in-memory emptyActive)');
{
    assert(isResourcePanelActive({ emptyActive: true, entryCount: 0 }), 'working empty is active');
    assert(isResourcePanelActive({ emptyActive: false, entryCount: 2 }), 'Dexie units keep the panel after reload');
    assert(isResourcePanelActive({ emptyActive: false, entryCount: 1 }), 'one glossary term keeps the panel');
    assert(!isResourcePanelActive({ emptyActive: false, entryCount: 0 }), 'zero rows without emptyActive is inactive');
    assert(isResourcePanelActive({ emptyActive: true, entryCount: 4 }), 'emptyActive with rows still active');
}

console.log('\nresourceSession — ensureEmpty must not wipe Dexie');
{
    const session = src('src/core/resourceSession.js');
    const ensureStart = session.indexOf('export async function ensureEmptyTmGlossary');
    const ensureEnd = session.indexOf('export async function clearTmGlossaryForNewSession');
    const ensureBody = session.slice(ensureStart, ensureEnd);
    assert(ensureStart >= 0 && ensureEnd > ensureStart, 'ensureEmptyTmGlossary is defined before clear helper');
    assert(!ensureBody.includes('clearResourceTables'), 'ensureEmptyTmGlossary does not clear tables');
    assert(!ensureBody.includes('clearTmGlossaryForNewSession'), 'ensureEmptyTmGlossary does not call full wipe');
    assert(session.includes('saveTmConfig'), 'ensureEmpty can mark working empty');
}

console.log('\ncall sites — continue-here must not wipe TM/glossary');
{
    const main = src('src/main.js');
    assert(!main.includes('resetTmGlossarySession'), 'boot does not reset TM/glossary session');
    assert(!main.includes('clearTmGlossaryForNewSession'), 'boot does not clear resource tables');
    assert(main.includes('openDatabase()'), 'boot still opens Dexie');

    const app = src('src/ui/app.js');
    assert(!app.includes('resetTmGlossarySession'), 'return-to-modes does not reset TM/glossary');
    assert(!app.includes('clearTmGlossaryForNewSession'), 'return-to-modes does not clear tables');
    assert(app.includes('ensureEmptyTmGlossary'), 'mode switch still ensures working empty if needed');

    const persist = src('src/core/projectStore.js');
    const persistStart = persist.indexOf('export async function persistNewProject');
    const persistEnd = persist.indexOf('export async function commitLoadedDocument');
    const persistBody = persist.slice(persistStart, persistEnd);
    assert(!persistBody.includes('tm.clear'), 'persistNewProject does not clear TM');
    assert(!persistBody.includes('glossary.clear'), 'persistNewProject does not clear glossary');
    assert(!persistBody.includes('clearResourceTables'), 'persistNewProject does not clear resource tables');
    assert(!persistBody.includes('bulkAddTmEntries'), 'a new file does not copy TM from the previous project');
    assert(!persistBody.includes('bulkAddGlossaryEntries'), 'a new file does not copy glossary from the previous project');

    const deleteStart = persist.indexOf('export async function deleteStoredProject');
    const deleteEnd = persist.indexOf('export async function pruneStoredProjects');
    const deleteBody = persist.slice(deleteStart, deleteEnd);
    assert(deleteBody.includes("instance.tm.where('projectId')"), 'removing a Recent deletes that project TM');
    assert(deleteBody.includes("instance.glossary.where('projectId')"), 'removing a Recent deletes that project glossary');

    const hydrate = src('src/core/fileManager.js');
    const hydrateStart = hydrate.indexOf('export async function hydrateStoredProject');
    const hydrateEnd = hydrate.indexOf('export async function loadDocxFile');
    const hydrateBody = hydrate.slice(hydrateStart, hydrateEnd);
    assert(hydrateStart >= 0 && hydrateEnd > hydrateStart, 'hydrateStoredProject is present');
    assert(!hydrateBody.includes('tm.clear'), 'reopening a Recent does not clear TM');
    assert(!hydrateBody.includes('glossary.clear'), 'reopening a Recent does not clear glossary');
    assert(!hydrateBody.includes('clearTmGlossaryForNewSession'), 'reopening a Recent does not wipe resources');
    assert(hydrateBody.includes('onEditorProjectReady'), 'reopening a Recent still reveals the editor');

    const recents = src('src/ui/projectRecents.js');
    const putAwayStart = recents.indexOf('export async function putAwayCurrentProject');
    const putAwayEnd = recents.indexOf('export async function renderProjectRecents');
    const putAwayBody = recents.slice(putAwayStart, putAwayEnd);
    assert(!putAwayBody.includes('resetTmGlossarySession'), 'put-away does not wipe TM/glossary');
    assert(!putAwayBody.includes('clearTmGlossaryForNewSession'), 'put-away does not clear tables');
}

console.log('\nalgoloc import still replaces TM/glossary from the bundle');
{
    const exp = src('src/ui/export.js');
    assert(exp.includes('replaceResourceTablesIfNeeded'), 'algoloc load uses replace helper');
    assert(exp.includes('RESOURCE_CLEAR_ALGOLOC_IMPORT'), 'algoloc load uses import-clear reason');
    assert(exp.includes('importTmGlossaryFromZip'), 'algoloc load restores TM/glossary from zip');
    assertEqual(
        shouldClearResourceTables(RESOURCE_CLEAR_ALGOLOC_IMPORT),
        true,
        'import reason is the only wipe'
    );
}

console.log('\nper-project TM/glossary queries');
{
    const dbSrc = src('src/core/db.js');
    assert(dbSrc.includes('version(11)'), 'Dexie v11 adds projectId to TM/glossary');
    assert(dbSrc.includes('version(12)'), 'Dexie v12 adds termHidden for extraction');
    assert(dbSrc.includes('termHidden:'), 'termHidden store is declared');
    assert(dbSrc.includes('[projectId+origin]'), 'compound project+origin index');
    assert(dbSrc.includes('selectLatestProjectForResourceMigration'), 'v11 migrates global rows onto the latest Recent');
    assert(dbSrc.includes("instance.tm.where('projectId')"), 'algoloc replace deletes only this project TM');
    assert(!dbSrc.includes('instance.tm.clear()'), 'resource tables are never globally cleared');

    const tm = src('src/core/tmStore.js');
    const fetchTm = tm.slice(tm.indexOf('export async function fetchAllTmEntries'), tm.indexOf('export async function rebindTmLangPair'));
    assert(fetchTm.includes("where('projectId')"), 'TM fetch is scoped to the open project');
    assert(tm.includes('[projectId+origin]'), 'Main TM upsert/import uses this project only');
    assert(!tm.includes("tm.where('origin').equals('Main')"), 'Main TM is not queried globally');

    const glossary = src('src/core/glossaryStore.js');
    const fetchGloss = glossary.slice(
        glossary.indexOf('export async function fetchAllGlossaryEntries'),
        glossary.indexOf('export async function isGlossaryPanelActive')
    );
    assert(fetchGloss.includes("where('projectId')"), 'glossary fetch is scoped to the open project');
    assert(!glossary.includes("glossary.where('origin').equals('Main')"), 'Main glossary is not queried globally');

    const session = src('src/core/resourceSession.js');
    assert(session.includes('clearResourceTables(getState(\'currentProjectId\'))'), 'algoloc wipe passes the open project id');
    assert(session.includes('countTmEntriesForProject'), 'working empty follows this project count');
}

console.log(`\nresourceSession: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
