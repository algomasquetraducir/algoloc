// src/core/resourceLifecycle.js
// Main TM and glossary belong to the open Dexie project (one Recent working copy).

/** Wipe this project's TM/glossary only when a .algoloc bundle replaces them. */
export const RESOURCE_CLEAR_ALGOLOC_IMPORT = 'algoloc-import';

/** Continue-here events: other Recents keep their own units and terms. */
export const RESOURCE_PRESERVE_REASONS = Object.freeze([
    'app-boot',
    'workspace-home',
    'persist-new-project',
    'hydrate-stored-project'
]);

/**
 * Whether this project's Main TM / glossary should be emptied before a zip restore.
 * Recents, reload, a new source file, and return-to-modes do not wipe other projects.
 * @param {string} reason
 * @returns {boolean}
 */
export function shouldClearResourceTables(reason) {
    return reason === RESOURCE_CLEAR_ALGOLOC_IMPORT;
}

/**
 * Picks the project that should inherit pre-v11 (browser-global) TM/glossary rows.
 * @param {Array<{ id?: number, lastModified?: number }>} projects
 * @returns {{ id?: number, lastModified?: number } | null}
 */
export function selectLatestProjectForResourceMigration(projects) {
    if (!Array.isArray(projects) || projects.length === 0) return null;
    return projects.slice().sort((a, b) => (Number(b.lastModified) || 0) - (Number(a.lastModified) || 0))[0] || null;
}

/**
 * Working-empty (onboarding) or real units/terms both count as an active panel.
 * @param {{ emptyActive?: boolean, entryCount?: number }} [state]
 * @returns {boolean}
 */
export function isResourcePanelActive({ emptyActive = false, entryCount = 0 } = {}) {
    return Boolean(emptyActive) || Number(entryCount) > 0;
}
