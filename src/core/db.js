// src/core/db.js
// Local-first persistence via Dexie (bundled dependency).

import Dexie from 'dexie';
import { getDefaultLangPair } from './langDefaults.js';
import { selectLatestProjectForResourceMigration } from './resourceLifecycle.js';

export { DEFAULT_SOURCE_LANG, DEFAULT_TARGET_LANG } from './langDefaults.js';

/** @type {Dexie} */
let db;

/**
 * Returns the singleton Dexie database instance, creating it on first call.
 * @returns {Dexie}
 */
export function getDb() {
    if (db) return db;

    db = new Dexie('AlgoLocDB');

    db.version(1).stores({
        projects: '++id, name, sourceLang, targetLang, format, fileName, createdAt, lastModified',
        segments: '++id, projectId, blockId, blockKey, sentenceIndex, source, target, state, fuzzy, validated, [projectId+blockId]',
        tm: '++id, source, target, langPair, origin, author, createdAt',
        glossary: '++id, term, target, pos, definition, notes, langPair, origin'
    });

    db.version(2).stores({
        projects: '++id, name, sourceLang, targetLang, format, fileName, createdAt, lastModified',
        segments: '++id, projectId, blockId, contextLabel, sentenceIndex, source, target, state, fuzzy, validated, [projectId+blockId]',
        tm: '++id, source, target, langPair, origin, author, createdAt',
        glossary: '++id, term, target, pos, definition, notes, langPair, origin'
    }).upgrade((tx) =>
        tx.table('segments').toCollection().modify((segment) => {
            if (segment.blockKey !== undefined && segment.contextLabel === undefined) {
                segment.contextLabel = segment.blockKey;
                delete segment.blockKey;
            }
        })
    );

    db.version(3).stores({
        projects: '++id, name, sourceLang, targetLang, format, fileName, createdAt, lastModified',
        segments: '++id, projectId, blockId, contextLabel, sentenceIndex, source, target, state, fuzzy, validated, [projectId+blockId]',
        tm: '++id, source, target, langPair, origin, author, createdAt',
        glossary: '++id, term, target, pos, definition, notes, langPair, origin'
    }).upgrade((tx) =>
        tx.table('segments').toCollection().modify((segment) => {
            if (segment.joinSuffix === undefined) {
                segment.joinSuffix = '';
            }
        })
    );

    db.version(4).stores({
        projects: '++id, name, sourceLang, targetLang, format, fileName, createdAt, lastModified',
        segments: '++id, projectId, blockId, contextLabel, sentenceIndex, source, target, state, fuzzy, validated, [projectId+blockId]',
        tm: '++id, source, target, langPair, origin, author, createdAt',
        glossary: '++id, term, target, pos, definition, notes, langPair, origin'
    }).upgrade((tx) =>
        tx.table('segments').toCollection().modify((segment) => {
            if (segment.propagatedFrom === undefined) {
                segment.propagatedFrom = '';
            }
            if (segment.propagationLocked === undefined) {
                segment.propagationLocked = false;
            }
        })
    );

    db.version(5).stores({
        projects: '++id, name, sourceLang, targetLang, format, fileName, createdAt, lastModified',
        segments: '++id, projectId, blockId, contextLabel, sentenceIndex, source, target, state, importFuzzy, validated, [projectId+blockId]',
        tm: '++id, source, target, langPair, origin, author, createdAt',
        glossary: '++id, term, target, pos, definition, notes, langPair, origin'
    }).upgrade((tx) =>
        tx.table('segments').toCollection().modify((segment) => {
            if (segment.importFuzzy === undefined) {
                segment.importFuzzy = Boolean(segment.fuzzy);
                delete segment.fuzzy;
            }
        })
    );

    db.version(6).stores({
        projects: '++id, name, sourceLang, targetLang, format, fileName, createdAt, lastModified',
        segments: '++id, projectId, blockId, contextLabel, sentenceIndex, source, target, state, importFuzzy, validated, [projectId+blockId]',
        tm: '++id, source, target, langPair, origin, author, createdAt',
        glossary: '++id, term, target, pos, definition, notes, langPair, origin'
    }).upgrade((tx) =>
        tx.table('tm').toCollection().modify((row) => {
            if (row.prevSource === undefined) row.prevSource = '';
            if (row.nextSource === undefined) row.nextSource = '';
        })
    );

    db.version(7).stores({
        projects: '++id, name, sourceLang, targetLang, format, fileName, createdAt, lastModified',
        segments: '++id, projectId, blockId, contextLabel, sentenceIndex, source, target, state, importFuzzy, validated, [projectId+blockId]',
        tm: '++id, source, target, langPair, origin, author, createdAt',
        glossary: '++id, term, target, pos, definition, notes, langPair, origin'
    }).upgrade((tx) =>
        tx.table('segments').toCollection().modify((segment) => {
            if (segment.note === undefined) {
                segment.note = '';
            }
        })
    );

    // v8 — AI mode job queue + segment provenance (unindexed aiDraft / aiMeta).
    db.version(8).stores({
        projects: '++id, name, sourceLang, targetLang, format, fileName, createdAt, lastModified',
        segments: '++id, projectId, blockId, contextLabel, sentenceIndex, source, target, state, importFuzzy, validated, [projectId+blockId]',
        tm: '++id, source, target, langPair, origin, author, createdAt',
        glossary: '++id, term, target, pos, definition, notes, langPair, origin',
        aiJobs: '++id, projectId, status, createdAt, updatedAt',
        aiJobItems: '++id, jobId, segmentId, status, [jobId+status]'
    }).upgrade((tx) =>
        tx.table('segments').toCollection().modify((segment) => {
            if (segment.aiDraft === undefined) segment.aiDraft = false;
            if (segment.aiMeta === undefined) segment.aiMeta = null;
        })
    );

    // v9 — Constructive review Feedback items + one-shot reviewPreviousTarget on segments.
    db.version(9).stores({
        projects: '++id, name, sourceLang, targetLang, format, fileName, createdAt, lastModified',
        segments: '++id, projectId, blockId, contextLabel, sentenceIndex, source, target, state, importFuzzy, validated, [projectId+blockId]',
        tm: '++id, source, target, langPair, origin, author, createdAt',
        glossary: '++id, term, target, pos, definition, notes, langPair, origin',
        aiJobs: '++id, projectId, status, createdAt, updatedAt',
        aiJobItems: '++id, jobId, segmentId, status, [jobId+status]',
        feedback: '++id, projectId, segmentId, [projectId+segmentId]'
    }).upgrade((tx) =>
        tx.table('segments').toCollection().modify((segment) => {
            if (segment.reviewPreviousTarget === undefined) {
                segment.reviewPreviousTarget = null;
            }
        })
    );

    // v10 — Distinguish unset (null) from captured-empty ('') for reviewPreviousTarget.
    db.version(10).stores({
        projects: '++id, name, sourceLang, targetLang, format, fileName, createdAt, lastModified',
        segments: '++id, projectId, blockId, contextLabel, sentenceIndex, source, target, state, importFuzzy, validated, [projectId+blockId]',
        tm: '++id, source, target, langPair, origin, author, createdAt',
        glossary: '++id, term, target, pos, definition, notes, langPair, origin',
        aiJobs: '++id, projectId, status, createdAt, updatedAt',
        aiJobItems: '++id, jobId, segmentId, status, [jobId+status]',
        feedback: '++id, projectId, segmentId, [projectId+segmentId]'
    }).upgrade((tx) =>
        tx.table('segments').toCollection().modify((segment) => {
            // Pre-v10 '' meant unset (capture never stored a real empty previous).
            if (segment.reviewPreviousTarget === undefined || segment.reviewPreviousTarget === '') {
                segment.reviewPreviousTarget = null;
            }
        })
    );

    // v11 — TM and glossary belong to a Dexie project (Recent working copy).
    db.version(11).stores({
        projects: '++id, name, sourceLang, targetLang, format, fileName, createdAt, lastModified',
        segments: '++id, projectId, blockId, contextLabel, sentenceIndex, source, target, state, importFuzzy, validated, [projectId+blockId]',
        tm: '++id, projectId, source, target, langPair, origin, author, createdAt, [projectId+origin], [projectId+langPair]',
        glossary: '++id, projectId, term, target, pos, definition, notes, langPair, origin, [projectId+origin], [projectId+langPair]',
        aiJobs: '++id, projectId, status, createdAt, updatedAt',
        aiJobItems: '++id, jobId, segmentId, status, [jobId+status]',
        feedback: '++id, projectId, segmentId, [projectId+segmentId]'
    }).upgrade(async (tx) => {
        const projects = await tx.table('projects').toArray();
        const latest = selectLatestProjectForResourceMigration(projects);
        const projectId = normalizeProjectId(latest?.id);
        if (!projectId) return;
        await tx.table('tm').toCollection().modify((row) => {
            if (row.projectId === undefined || row.projectId === null) {
                row.projectId = projectId;
            }
        });
        await tx.table('glossary').toCollection().modify((row) => {
            if (row.projectId === undefined || row.projectId === null) {
                row.projectId = projectId;
            }
        });
    });

    // v12 — Hidden term-extraction candidates, per project (additive store only).
    db.version(12).stores({
        projects: '++id, name, sourceLang, targetLang, format, fileName, createdAt, lastModified',
        segments: '++id, projectId, blockId, contextLabel, sentenceIndex, source, target, state, importFuzzy, validated, [projectId+blockId]',
        tm: '++id, projectId, source, target, langPair, origin, author, createdAt, [projectId+origin], [projectId+langPair]',
        glossary: '++id, projectId, term, target, pos, definition, notes, langPair, origin, [projectId+origin], [projectId+langPair]',
        aiJobs: '++id, projectId, status, createdAt, updatedAt',
        aiJobItems: '++id, jobId, segmentId, status, [jobId+status]',
        feedback: '++id, projectId, segmentId, [projectId+segmentId]',
        termHidden: '++id, projectId, term, [projectId+term]'
    });

    // v13 — Screenshot LQA picture pairs (blobs). Marks live on the project row.
    db.version(13).stores({
        projects: '++id, name, sourceLang, targetLang, format, fileName, createdAt, lastModified',
        segments: '++id, projectId, blockId, contextLabel, sentenceIndex, source, target, state, importFuzzy, validated, [projectId+blockId]',
        tm: '++id, projectId, source, target, langPair, origin, author, createdAt, [projectId+origin], [projectId+langPair]',
        glossary: '++id, projectId, term, target, pos, definition, notes, langPair, origin, [projectId+origin], [projectId+langPair]',
        aiJobs: '++id, projectId, status, createdAt, updatedAt',
        aiJobItems: '++id, jobId, segmentId, status, [jobId+status]',
        feedback: '++id, projectId, segmentId, [projectId+segmentId]',
        termHidden: '++id, projectId, term, [projectId+term]',
        shotPairs: '++id, projectId, index, [projectId+index]'
    });

    // v14 — Multi-file projects: projectFiles table + fileId on segments + activeFileId on projects.
    db.version(14).stores({
        projects: '++id, name, sourceLang, targetLang, format, fileName, createdAt, lastModified',
        projectFiles: '++id, projectId, order, [projectId+order]',
        segments: '++id, projectId, fileId, blockId, contextLabel, sentenceIndex, source, target, state, importFuzzy, validated, [projectId+blockId], [projectId+fileId], [fileId+blockId]',
        tm: '++id, projectId, source, target, langPair, origin, author, createdAt, [projectId+origin], [projectId+langPair]',
        glossary: '++id, projectId, term, target, pos, definition, notes, langPair, origin, [projectId+origin], [projectId+langPair]',
        aiJobs: '++id, projectId, status, createdAt, updatedAt',
        aiJobItems: '++id, jobId, segmentId, status, [jobId+status]',
        feedback: '++id, projectId, segmentId, [projectId+segmentId]',
        termHidden: '++id, projectId, term, [projectId+term]',
        shotPairs: '++id, projectId, index, [projectId+index]'
    }).upgrade(async (tx) => {
        const projects = await tx.table('projects').toArray();
        const doorFormats = new Set(['tmx', 'tbx', 'screenshots']);
        const projectFilesTable = tx.table('projectFiles');
        const segmentsTable = tx.table('segments');
        const projectsTable = tx.table('projects');

        for (const project of projects) {
            if (!project || doorFormats.has(project.format)) continue;
            const hasBlocks = Array.isArray(project.documentBlocks) && project.documentBlocks.length > 0;
            if (!hasBlocks) continue;
            const existingFiles = await projectFilesTable.where('projectId').equals(project.id).toArray();
            let fileId;
            if (existingFiles.length > 0) {
                fileId = existingFiles[0].id;
            } else {
                const fileName = project.fileName || project.name || 'translations';
                fileId = await projectFilesTable.add({
                    projectId: project.id,
                    order: 0,
                    fileName,
                    relativePath: fileName,
                    format: project.format || '',
                    documentBlocks: project.documentBlocks,
                    formatState: project.formatState || null,
                    sourcePackage: project.sourcePackage || null,
                    lastModified: project.lastModified || Date.now()
                });
            }
            await projectsTable.update(project.id, {
                activeFileId: fileId,
                fileCount: Math.max(1, existingFiles.length || 1)
            });
            await segmentsTable.where('projectId').equals(project.id).modify((segment) => {
                if (segment.fileId === undefined || segment.fileId === null) {
                    segment.fileId = fileId;
                }
            });
        }
    });

    return db;
}

/** Legacy IndexedDB name from pre-Dexie session backup — safe to delete. */
const LEGACY_BACKUP_DB_NAME = 'PoandaBackup';

/**
 * Removes the obsolete PoandaBackup IndexedDB store (superseded by Dexie AlgoLocDB).
 */
export function deleteLegacyBackupDatabase() {
    if (typeof indexedDB === 'undefined') return;
    indexedDB.deleteDatabase(LEGACY_BACKUP_DB_NAME);
}

/** Opens the database (call during app init). */
export async function openDatabase() {
    deleteLegacyBackupDatabase();
    const instance = getDb();
    await instance.open();
    return instance;
}

/**
 * Coerces a Dexie project id. Returns null when missing or invalid.
 * @param {unknown} projectId
 * @returns {number|null}
 */
export function normalizeProjectId(projectId) {
    const id = Number(projectId);
    return Number.isFinite(id) && id > 0 ? id : null;
}

/**
 * Deletes TM and glossary rows for one project (`.algoloc` import replace).
 * Other Recents keep their own units and terms.
 * @param {unknown} [projectId]
 */
export async function clearResourceTables(projectId) {
    const instance = getDb();
    const id = normalizeProjectId(projectId);
    if (!id) return;
    await Promise.all([
        instance.tm.where('projectId').equals(id).delete(),
        instance.glossary.where('projectId').equals(id).delete()
    ]);
}

/**
 * Creates a new project row in Dexie with default language pair.
 * @param {object} params
 * @param {string} [params.name]
 * @param {string} [params.sourceLang]
 * @param {string} [params.targetLang]
 * @param {string} [params.format]
 * @param {string} [params.fileName]
 * @returns {Promise<number>} New project id
 */
export async function createProject({
    name,
    sourceLang,
    targetLang,
    format = '',
    fileName = '',
    sourcePackage = null,
    formatState = null,
    documentBlocks = null,
    activeFileId = null,
    fileCount = 0
} = {}) {
    const defaults = getDefaultLangPair();
    const now = Date.now();
    const projectName = name || fileName || 'Untitled';

    return getDb().projects.add({
        name: projectName,
        sourceLang: sourceLang ?? defaults.sourceLang,
        targetLang: targetLang ?? defaults.targetLang,
        format,
        fileName,
        createdAt: now,
        lastModified: now,
        sourcePackage,
        formatState,
        documentBlocks,
        activeFileId,
        fileCount
    });
}
