// src/core/resourceSession.js
// Empty Main TM/glossary on first project open. Scoped to the open Dexie project.

import { getState } from './state.js';
import { clearResourceTables } from './db.js';
import { shouldClearResourceTables } from './resourceLifecycle.js';
import {
    clearTmConfig,
    countTmEntriesForProject,
    resolveTmLangPair,
    saveTmConfig
} from './tmStore.js';
import {
    clearGlossaryConfig,
    countGlossaryEntriesForProject,
    resolveGlossaryLangPair,
    saveGlossaryConfig
} from './glossaryStore.js';

/**
 * Creates empty Main TM and glossary for the open project when none exist yet.
 * Silent. Does not wipe another Recent's TMX/TBX or this project's stored units.
 */
export async function ensureEmptyTmGlossary() {
    const projectId = getState('currentProjectId');
    if (!projectId) return;

    const { sourceLang, targetLang } = await resolveTmLangPair(projectId);
    const tmCount = await countTmEntriesForProject(projectId);
    saveTmConfig({ sourceLang, targetLang, emptyActive: tmCount === 0 });

    const glossaryPair = await resolveGlossaryLangPair(projectId);
    const glossaryCount = await countGlossaryEntriesForProject(projectId);
    saveGlossaryConfig({
        sourceLang: glossaryPair.sourceLang,
        targetLang: glossaryPair.targetLang,
        emptyActive: glossaryCount === 0
    });
}

/**
 * Wipes this project's Dexie TM/glossary rows and in-memory lang config.
 * Call only when replacing from a .algoloc bundle. Other Recents keep theirs.
 */
export async function clearTmGlossaryForNewSession() {
    clearTmConfig();
    clearGlossaryConfig();
    await clearResourceTables(getState('currentProjectId'));
}

/**
 * Replaces Main TM/glossary when a .algoloc import is about to restore from the zip.
 * @param {string} reason
 */
export async function replaceResourceTablesIfNeeded(reason) {
    if (!shouldClearResourceTables(reason)) return;
    await clearTmGlossaryForNewSession();
}

/**
 * Resets TM/glossary UI panels to the working empty state.
 */
export async function refreshTmGlossaryPanelsEmpty() {
    const { renderTmPanel } = await import('../ui/tmPanel.js');
    const { renderGlossaryPanel } = await import('../ui/glossaryPanel.js');
    await renderTmPanel('');
    await renderGlossaryPanel('');
}

/**
 * Full wipe plus empty panels. Prefer {@link replaceResourceTablesIfNeeded} for algoloc import.
 */
export async function resetTmGlossarySession() {
    await clearTmGlossaryForNewSession();
    await refreshTmGlossaryPanelsEmpty();
}
