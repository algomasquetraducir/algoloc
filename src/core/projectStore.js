// src/core/projectStore.js
// Dexie persistence: projects row + flattened sentence segments from document blocks.

import { getState, setState } from './state.js';
import { getDb, createProject } from './db.js';
import { getDefaultLangPair } from './langDefaults.js';
import {
    getPendingLoadLangPair,
    clearPendingLoadLangPair
} from './pendingLoadLangs.js';
import { countWords } from './utils/text.js';
import { joinSegmentOriginals, joinSegmentTranslations } from './segmentation.js';
import { resolveContextLabel as buildContextLabel } from './contextLabel.js';
import {
    normalizeAiMeta,
    normalizeAiProjectPreferences
} from './ai/aiProvenance.js';
import {
    normalizeReviewPreviousTarget,
    restoreFeedbackFromExport
} from './feedbackStore.js';
import { collectFormatState } from './formatState.js';
import { normalizeLengthLimit, resolveBlockLengthLimit } from './lengthLimits.js';
import {
    computeSegmentStats,
    deriveMultiFileProjectName,
    disambiguateFileNames,
    normalizeRelativePath
} from './projectFileUtils.js';

export { resolveContextLabel, resolveBlockKey } from './contextLabel.js';

/** How many browser working copies to keep. Oldest beyond this are removed. */
export const MAX_RECENT_PROJECTS = 5;

/** @type {Blob|File|null} */
let pendingSourceBlob = null;

/**
 * Stashes the dropped/opened file so persist can keep a reconstructable copy.
 * @param {Blob|File|null} blob
 */
export function setPendingSourceBlob(blob) {
    pendingSourceBlob = blob || null;
}

/**
 * @returns {Blob|File|null}
 */
export function consumePendingSourceBlob() {
    const blob = pendingSourceBlob;
    pendingSourceBlob = null;
    return blob;
}

/**
 * @param {unknown} value
 * @returns {unknown}
 */
export function cloneJsonValue(value) {
    if (value == null) return value;
    return JSON.parse(JSON.stringify(value));
}

/**
 * Project ids that fall off the recents cap (oldest lastModified first kept).
 * @param {Array<{ id?: number, lastModified?: number }>} projects
 * @param {number} [max]
 * @returns {number[]}
 */
export function selectPruneIds(projects, max = MAX_RECENT_PROJECTS) {
    const sorted = [...(projects || [])].sort(
        (a, b) => Number(b.lastModified || 0) - Number(a.lastModified || 0)
    );
    return sorted.slice(Math.max(0, max)).map((row) => row.id).filter((id) => Number.isFinite(id));
}

/**
 * True when a Dexie project row can be reopened in the editor.
 * @param {object|null|undefined} project
 * @returns {boolean}
 */
export function isResumableProject(project) {
    if (!project) return false;
    if (Array.isArray(project.documentBlocks) && project.documentBlocks.length > 0) return true;
    if (Number(project.fileCount) > 0) return true;
    if (Number(project.activeFileId) > 0) return true;
    return false;
}

/**
 * A file opened on its own: a memory, a glossary, or a screenshot review.
 * @param {object|null|undefined} project
 * @returns {boolean}
 */
export function isDoorProject(project) {
    const format = project?.format;
    return format === 'tmx' || format === 'tbx' || format === 'screenshots';
}

/**
 * True when the editor is in Constructive review mode.
 * @returns {boolean}
 */
export function isReviewWorkspaceMode() {
    if (typeof document === 'undefined') return false;
    return document.body?.dataset?.review === 'on';
}

/**
 * Flattens parser document blocks into Dexie segment rows (no projectId yet).
 * Skips PO-style headers; assigns sequential blockId per translatable block.
 *
 * @param {Array<object>} documentBlocks
 * @param {(key: string) => string} [getString] - i18n lookup; English fallbacks when omitted
 * @returns {Array<{ blockId: number, contextLabel: string, sentenceIndex: number, source: string, target: string, state: string, importFuzzy: boolean, validated: boolean, propagatedFrom: string, propagationLocked: boolean, note: string }>}
 */
export function flattenBlocksToSegments(documentBlocks, getString) {
    if (!Array.isArray(documentBlocks)) return [];

    const rows = [];
    let blockId = 0;

    documentBlocks.forEach((block, blockIndex) => {
        if (!block || block.isHeader) return;

        const unitIndex = block.unitIndex ?? (blockId + 1);
        const contextLabel = buildContextLabel(block, unitIndex, getString);
        const lengthLimit = resolveBlockLengthLimit(block);
        const sentenceSegments = block.sentenceSegments || [];

        sentenceSegments.forEach((seg, sentenceIndex) => {
            rows.push({
                blockId,
                contextLabel,
                sentenceIndex,
                source: seg.original ?? '',
                target: seg.translation ?? '',
                joinSuffix: seg.joinSuffix ?? '',
                state: 'normal',
                importFuzzy: Boolean(block.importFuzzy),
                validated: Boolean(seg.isTranslated),
                propagatedFrom: '',
                propagationLocked: false,
                note: '',
                aiDraft: false,
                aiMeta: null,
                reviewPreviousTarget: null,
                lengthLimit: lengthLimit ? { ...lengthLimit } : null
            });
        });

        blockId += 1;
    });

    return rows;
}

/**
 * Full block source/target for TM commit (whole TU, not a single sub-segment row).
 * @param {Array<object>} documentBlocks
 * @param {number} blockId
 * @returns {{ source: string, target: string }}
 */
export function getBlockTranslationPair(documentBlocks, blockId) {
    if (!Array.isArray(documentBlocks)) {
        return { source: '', target: '' };
    }

    let currentBlockId = 0;

    for (const block of documentBlocks) {
        if (!block || block.isHeader) continue;

        if (currentBlockId === blockId) {
            const segments = block.sentenceSegments || [];
            const source = typeof block.msgid === 'string'
                ? block.msgid
                : joinSegmentOriginals(segments);
            const target = joinSegmentTranslations(segments);
            return { source, target };
        }

        currentBlockId += 1;
    }

    return { source: '', target: '' };
}

/**
 * Full block source string (whole TU) for a flattened blockId.
 * @param {Array<object>} documentBlocks
 * @param {number} blockId
 * @returns {string}
 */
export function getBlockSourceText(documentBlocks, blockId) {
    return getBlockTranslationPair(documentBlocks, blockId).source;
}

/**
 * @param {Array<object>} documentBlocks
 * @returns {boolean}
 */
export function hasTranslatableBlocks(documentBlocks) {
    return flattenBlocksToSegments(documentBlocks).length > 0;
}

/**
 * Lists all projectFiles rows for a project, sorted by `order`.
 * @param {number} projectId
 * @returns {Promise<Array<object>>}
 */
export async function fetchProjectFiles(projectId) {
    const id = Number(projectId);
    if (!Number.isFinite(id) || id <= 0) return [];
    const instance = getDb();
    if (!instance.projectFiles) return [];
    const rows = await instance.projectFiles.where('projectId').equals(id).toArray();
    rows.sort((a, b) => Number(a.order || 0) - Number(b.order || 0));
    return rows;
}

/**
 * Fetches one projectFiles row by primary key.
 * @param {number} fileId
 * @returns {Promise<object|null>}
 */
export async function fetchProjectFile(fileId) {
    const id = Number(fileId);
    if (!Number.isFinite(id) || id <= 0) return null;
    const instance = getDb();
    if (!instance.projectFiles) return null;
    return (await instance.projectFiles.get(id)) || null;
}

/**
 * Computes lightweight metadata + progress summaries for every file in a project.
 * Safe for UI state (never includes heavy `documentBlocks` or `sourcePackage` blobs).
 * @param {number} projectId
 * @returns {Promise<Array<{
 *   id: number,
 *   projectId: number,
 *   order: number,
 *   fileName: string,
 *   relativePath: string,
 *   format: string,
 *   lastModified: number,
 *   totalSegments: number,
 *   validatedSegments: number,
 *   totalWords: number,
 *   validatedWords: number,
 *   remainingWords: number,
 *   percentage: number
 * }>>}
 */
export async function computeProjectFileSummaries(projectId) {
    const id = Number(projectId);
    if (!Number.isFinite(id) || id <= 0) return [];
    const [files, allSegs] = await Promise.all([
        fetchProjectFiles(id),
        getDb().segments.where('projectId').equals(id).toArray()
    ]);

    /** @type {Map<number, Array<object>>} */
    const segsByFile = new Map();
    for (const seg of allSegs) {
        const fid = Number(seg.fileId);
        const key = Number.isFinite(fid) && fid > 0 ? fid : 0;
        let bucket = segsByFile.get(key);
        if (!bucket) {
            bucket = [];
            segsByFile.set(key, bucket);
        }
        bucket.push(seg);
    }

    return files.map((file, idx) => {
        const bucket = segsByFile.get(Number(file.id))
            || (files.length === 1 ? (segsByFile.get(0) || []) : []);
        const stats = computeSegmentStats(bucket);
        return {
            id: Number(file.id),
            projectId: Number(file.projectId),
            order: Number.isFinite(Number(file.order)) ? Number(file.order) : idx,
            fileName: file.fileName || 'untitled',
            relativePath: normalizeRelativePath(file.relativePath || file.fileName || 'untitled'),
            format: file.format || '',
            lastModified: Number(file.lastModified || 0),
            ...stats
        };
    });
}

/**
 * Refreshes `state.projectFiles` summaries for the active project.
 * @param {number} [projectId]
 * @returns {Promise<Array<object>>}
 */
export async function refreshProjectFilesState(projectId) {
    const id = Number(projectId ?? getState('currentProjectId'));
    if (!Number.isFinite(id) || id <= 0) {
        setState({ projectFiles: [] });
        return [];
    }
    const summaries = await computeProjectFileSummaries(id);
    if (Number(getState('currentProjectId')) === id) {
        setState({ projectFiles: summaries });
    }
    return summaries;
}

/**
 * Deletes one stored project and its files, segments, feedback, AI jobs, hidden terms, and TM/glossary.
 * @param {number} projectId
 */
export async function deleteStoredProject(projectId) {
    const id = Number(projectId);
    if (!Number.isFinite(id)) return;
    const instance = getDb();
    const projectFiles = instance.projectFiles
        ? await instance.projectFiles.where('projectId').equals(id).toArray()
        : [];
    const jobs = await instance.aiJobs.where('projectId').equals(id).toArray();
    const jobIds = jobs.map((job) => job.id).filter((jobId) => Number.isFinite(jobId));
    const txTables = [
        instance.projects,
        instance.segments,
        instance.feedback,
        instance.aiJobs,
        instance.aiJobItems,
        instance.tm,
        instance.glossary
    ];
    if (instance.shotPairs) txTables.push(instance.shotPairs);
    if (instance.projectFiles) txTables.push(instance.projectFiles);
    if (instance.termHidden) txTables.push(instance.termHidden);

    await instance.transaction('rw', ...txTables, async () => {
        if (instance.shotPairs) {
            await instance.shotPairs.where('projectId').equals(id).delete();
        }
        if (jobIds.length) {
            const items = await instance.aiJobItems.where('jobId').anyOf(jobIds).toArray();
            if (items.length) {
                await instance.aiJobItems.bulkDelete(items.map((item) => item.id));
            }
            await instance.aiJobs.bulkDelete(jobIds);
        }
        await instance.feedback.where('projectId').equals(id).delete();
        await instance.segments.where('projectId').equals(id).delete();
        await instance.tm.where('projectId').equals(id).delete();
        await instance.glossary.where('projectId').equals(id).delete();
        if (instance.projectFiles) {
            await instance.projectFiles.where('projectId').equals(id).delete();
        }
        if (instance.termHidden) {
            await instance.termHidden.where('projectId').equals(id).delete();
        }
        await instance.projects.delete(id);
    });
    try {
        if (typeof localStorage !== 'undefined') {
            localStorage.removeItem(`algoloc_preview_hidden_cols_${id}`);
            for (const file of projectFiles) {
                localStorage.removeItem(`algoloc_preview_hidden_cols_${id}_${file.id}`);
            }
            const dlRaw = localStorage.getItem('algoloc_downloaded_projects');
            if (dlRaw) {
                const parsed = JSON.parse(dlRaw);
                if (Array.isArray(parsed)) {
                    const filtered = parsed.filter((x) => String(x) !== String(id));
                    if (filtered.length !== parsed.length) {
                        localStorage.setItem('algoloc_downloaded_projects', JSON.stringify(filtered));
                    }
                }
            }
            const revRaw = localStorage.getItem('algoloc_view_review_projects');
            if (revRaw) {
                const parsed = JSON.parse(revRaw);
                if (parsed && typeof parsed === 'object' && String(id) in parsed) {
                    delete parsed[String(id)];
                    localStorage.setItem('algoloc_view_review_projects', JSON.stringify(parsed));
                }
            }
        }
    } catch {
        /* ignore storage errors */
    }
}

/**
 * Drops stored projects beyond {@link MAX_RECENT_PROJECTS}.
 */
export async function pruneStoredProjects() {
    const projects = await getDb().projects.toArray();
    const pruneIds = selectPruneIds(projects);
    for (const id of pruneIds) {
        await deleteStoredProject(id);
    }
}

/**
 * Clears active project tables (segments + projects + feedback + TM/glossary).
 * Prefer {@link deleteStoredProject} so recents can survive a new file load.
 */
export async function clearActiveProject() {
    const instance = getDb();
    const projects = await instance.projects.toArray();
    for (const project of projects) {
        await deleteStoredProject(project.id);
    }
}

/**
 * Creates a new Dexie project (1 or more files) with `projectFiles` rows and `fileId`-linked segments.
 * Keeps other recent projects (capped). Does not copy TM or glossary from previous projects.
 * @param {object} params
 * @param {string} [params.projectName]
 * @param {string} params.sourceLang
 * @param {string} params.targetLang
 * @param {Array<{
 *   fileName: string,
 *   relativePath?: string,
 *   format: string,
 *   documentBlocks: Array<object>,
 *   sourcePackage?: Blob|File|null,
 *   formatState?: object|null
 * }>} params.files
 * @param {{ signal?: AbortSignal, onProgress?: (info: { phase: string, current: number, total: number }) => void, chunkSize?: number }} [options]
 * @returns {Promise<{ projectId: number, activeFileId: number, fileIds: number[] }>}
 */
export async function persistNewMultiFileProject({
    projectName,
    sourceLang,
    targetLang,
    files
}, options = {}) {
    const { signal, onProgress, chunkSize = 2000 } = options || {};
    const checkAbort = () => {
        if (signal?.aborted) {
            const err = new Error('Operation cancelled');
            err.name = 'AbortError';
            throw err;
        }
    };

    checkAbort();
    const list = disambiguateFileNames(Array.isArray(files) ? files : []);
    if (list.length === 0) {
        throw new Error('No translatable files to persist.');
    }

    const defaults = getDefaultLangPair();
    const first = list[0];
    const resolvedProjectName = projectName || deriveMultiFileProjectName(list);
    let firstBlocksSnapshot = null;
    try {
        firstBlocksSnapshot = cloneJsonValue(first.documentBlocks);
    } catch {
        firstBlocksSnapshot = null;
    }

    const projectId = await createProject({
        name: resolvedProjectName,
        sourceLang: sourceLang ?? defaults.sourceLang,
        targetLang: targetLang ?? defaults.targetLang,
        format: first.format || '',
        fileName: first.fileName,
        sourcePackage: first.sourcePackage || null,
        formatState: first.formatState || null,
        documentBlocks: Array.isArray(firstBlocksSnapshot) ? firstBlocksSnapshot : null,
        activeFileId: null,
        fileCount: list.length
    });

    const { t } = await import('./i18n.js');
    const instance = getDb();
    const fileIds = [];
    const now = Date.now();

    try {
        for (let idx = 0; idx < list.length; idx += 1) {
            checkAbort();
            const item = list[idx];
            let blocksSnapshot = null;
            try {
                blocksSnapshot = cloneJsonValue(item.documentBlocks);
            } catch {
                blocksSnapshot = null;
            }

            const fileId = await instance.projectFiles.add({
                projectId,
                order: idx,
                fileName: item.fileName,
                relativePath: item.relativePath,
                format: item.format || '',
                documentBlocks: Array.isArray(blocksSnapshot) ? blocksSnapshot : null,
                formatState: item.formatState || null,
                sourcePackage: item.sourcePackage || null,
                lastModified: now
            });
            fileIds.push(fileId);

            const rows = flattenBlocksToSegments(item.documentBlocks, t).map((row) => ({
                ...row,
                projectId,
                fileId
            }));

            if (rows.length > 0) {
                for (let i = 0; i < rows.length; i += chunkSize) {
                    checkAbort();
                    const slice = rows.slice(i, i + chunkSize);
                    await instance.segments.bulkAdd(slice);
                    if (onProgress && rows.length > chunkSize) {
                        onProgress({ phase: 'save', current: Math.min(i + slice.length, rows.length), total: rows.length });
                        await new Promise((resolve) => setTimeout(resolve, 0));
                    }
                }
            }
        }

        await instance.projects.update(projectId, {
            activeFileId: fileIds[0],
            fileCount: fileIds.length,
            lastModified: Date.now()
        });
    } catch (err) {
        await deleteStoredProject(projectId).catch(() => {});
        throw err;
    }

    await pruneStoredProjects();
    return { projectId, activeFileId: fileIds[0], fileIds };
}

/**
 * Appends one or more parsed files to an existing Dexie project.
 * @param {number} projectId
 * @param {Array<{
 *   fileName: string,
 *   relativePath?: string,
 *   format: string,
 *   documentBlocks: Array<object>,
 *   sourcePackage?: Blob|File|null,
 *   formatState?: object|null
 * }>} incomingFiles
 * @param {{ signal?: AbortSignal, onProgress?: (info: { phase: string, current: number, total: number }) => void, chunkSize?: number }} [options]
 * @returns {Promise<{ addedFileIds: number[], addedFiles: Array<{ id: number, fileName: string, relativePath: string }> }>}
 */
export async function appendFilesToProject(projectId, incomingFiles, options = {}) {
    const id = Number(projectId);
    const { signal, onProgress, chunkSize = 2000 } = options || {};
    const checkAbort = () => {
        if (signal?.aborted) {
            const err = new Error('Operation cancelled');
            err.name = 'AbortError';
            throw err;
        }
    };

    const existing = await fetchProjectFiles(id);
    const existingPaths = existing.map((f) => f.relativePath || f.fileName || '');
    const normalized = disambiguateFileNames(Array.isArray(incomingFiles) ? incomingFiles : [], existingPaths);
    if (normalized.length === 0) {
        return { addedFileIds: [], addedFiles: [] };
    }

    const { t } = await import('./i18n.js');
    const instance = getDb();
    const startOrder = existing.length;
    const now = Date.now();
    const addedFileIds = [];
    const addedFiles = [];

    try {
        for (let idx = 0; idx < normalized.length; idx += 1) {
            checkAbort();
            const item = normalized[idx];
            let blocksSnapshot = null;
            try {
                blocksSnapshot = cloneJsonValue(item.documentBlocks);
            } catch {
                blocksSnapshot = null;
            }

            const fileId = await instance.projectFiles.add({
                projectId: id,
                order: startOrder + idx,
                fileName: item.fileName,
                relativePath: item.relativePath,
                format: item.format || '',
                documentBlocks: Array.isArray(blocksSnapshot) ? blocksSnapshot : null,
                formatState: item.formatState || null,
                sourcePackage: item.sourcePackage || null,
                lastModified: now
            });
            addedFileIds.push(fileId);
            addedFiles.push({ id: fileId, fileName: item.fileName, relativePath: item.relativePath });

            const rows = flattenBlocksToSegments(item.documentBlocks, t).map((row) => ({
                ...row,
                projectId: id,
                fileId
            }));
            if (rows.length > 0) {
                for (let i = 0; i < rows.length; i += chunkSize) {
                    checkAbort();
                    await instance.segments.bulkAdd(rows.slice(i, i + chunkSize));
                    if (onProgress && rows.length > chunkSize) {
                        onProgress({ phase: 'save', current: Math.min(i + chunkSize, rows.length), total: rows.length });
                        await new Promise((resolve) => setTimeout(resolve, 0));
                    }
                }
            }
        }
    } catch (err) {
        if (addedFileIds.length > 0) {
            await instance.transaction('rw', instance.projectFiles, instance.segments, async () => {
                for (const addedId of addedFileIds) {
                    await instance.segments.where('[projectId+fileId]').equals([id, addedId]).delete();
                    await instance.projectFiles.delete(addedId);
                }
            }).catch(() => {});
        }
        throw err;
    }

    const allFiles = await fetchProjectFiles(id);
    const derivedName = deriveMultiFileProjectName(allFiles);
    await instance.projects.update(id, {
        name: derivedName,
        fileCount: allFiles.length,
        lastModified: Date.now()
    });
    await refreshProjectFilesState(id);
    return { addedFileIds, addedFiles };
}

/**
 * Reorders one file up or down inside a project.
 * @param {number} projectId
 * @param {number} fileId
 * @param {'up'|'down'} direction
 * @returns {Promise<boolean>}
 */
export async function reorderProjectFile(projectId, fileId, direction) {
    const id = Number(projectId);
    const fid = Number(fileId);
    const files = await fetchProjectFiles(id);
    const idx = files.findIndex((f) => Number(f.id) === fid);
    if (idx === -1) return false;

    const targetIdx = direction === 'up' ? idx - 1 : idx + 1;
    if (targetIdx < 0 || targetIdx >= files.length) return false;

    const next = files.slice();
    const tmp = next[idx];
    next[idx] = next[targetIdx];
    next[targetIdx] = tmp;

    const instance = getDb();
    await instance.transaction('rw', instance.projectFiles, instance.projects, async () => {
        for (let i = 0; i < next.length; i += 1) {
            await instance.projectFiles.update(next[i].id, { order: i });
        }
        await instance.projects.update(id, { lastModified: Date.now() });
    });

    await refreshProjectFilesState(id);
    return true;
}

/**
 * Removes one file (and its segments, feedback, and preview column prefs) from a multi-file project.
 * Refuses to remove the last remaining file.
 * @param {number} projectId
 * @param {number} fileId
 * @returns {Promise<{ removed: boolean, nextActiveFileId: number|null, remainingCount: number }>}
 */
export async function removeProjectFile(projectId, fileId) {
    const id = Number(projectId);
    const fid = Number(fileId);
    const files = await fetchProjectFiles(id);
    if (files.length <= 1) {
        return { removed: false, nextActiveFileId: files[0]?.id ?? null, remainingCount: files.length };
    }

    const idx = files.findIndex((f) => Number(f.id) === fid);
    if (idx === -1) {
        return { removed: false, nextActiveFileId: files[0]?.id ?? null, remainingCount: files.length };
    }

    const remaining = files.filter((f) => Number(f.id) !== fid);
    const project = await getDb().projects.get(id);
    const wasActive = Number(project?.activeFileId ?? getState('currentFileId')) === fid;
    const nextActive = wasActive
        ? (remaining[Math.min(idx, remaining.length - 1)] || remaining[0])
        : (remaining.find((f) => Number(f.id) === Number(project?.activeFileId)) || remaining[0]);

    const instance = getDb();
    await instance.transaction('rw', instance.projectFiles, instance.segments, instance.feedback, instance.aiJobItems, instance.projects, async () => {
        const segs = await instance.segments.where('[projectId+fileId]').equals([id, fid]).toArray();
        const segIds = segs.map((s) => s.id).filter((sId) => Number.isFinite(sId));
        if (segIds.length) {
            const fbRows = await instance.feedback.where('projectId').equals(id).toArray();
            const segSet = new Set(segIds.map(Number));
            const fbIdsToDelete = fbRows.filter((fb) => segSet.has(Number(fb.segmentId))).map((fb) => fb.id);
            if (fbIdsToDelete.length) {
                await instance.feedback.bulkDelete(fbIdsToDelete);
            }
            const aiItemIdsToDelete = (await instance.aiJobItems.toArray())
                .filter((item) => segSet.has(Number(item.segmentId)))
                .map((item) => item.id);
            if (aiItemIdsToDelete.length) {
                await instance.aiJobItems.bulkDelete(aiItemIdsToDelete);
            }
            await instance.segments.bulkDelete(segIds);
        }
        await instance.projectFiles.delete(fid);
        for (let i = 0; i < remaining.length; i += 1) {
            await instance.projectFiles.update(remaining[i].id, { order: i });
        }
        const projectPatch = {
            name: deriveMultiFileProjectName(remaining),
            fileCount: remaining.length,
            activeFileId: nextActive.id,
            lastModified: Date.now()
        };
        if (remaining.length === 1) {
            projectPatch.fileName = nextActive.fileName;
            projectPatch.format = nextActive.format;
            projectPatch.documentBlocks = nextActive.documentBlocks || null;
            projectPatch.formatState = nextActive.formatState || null;
            projectPatch.sourcePackage = nextActive.sourcePackage || null;
        }
        await instance.projects.update(id, projectPatch);
    });

    try {
        if (typeof localStorage !== 'undefined') {
            localStorage.removeItem(`algoloc_preview_hidden_cols_${id}_${fid}`);
        }
    } catch {
        /* ignore storage errors */
    }

    await refreshProjectFilesState(id);
    return { removed: true, nextActiveFileId: Number(nextActive.id), remainingCount: remaining.length };
}

/**
 * Creates a new single-file Dexie project and bulk-inserts flattened segments.
 * Keeps other recent projects (capped). Does not copy TM or glossary from the previous file.
 * @param {object} params
 * @param {string} params.fileName
 * @param {string} params.format
 * @param {string} params.sourceLang
 * @param {string} params.targetLang
 * @param {Array<object>} params.documentBlocks
 * @param {Blob|File|null} [params.sourcePackage]
 * @param {object|null} [params.formatState]
 * @returns {Promise<number>} New project id
 */
export async function persistNewProject({
    fileName,
    format,
    sourceLang,
    targetLang,
    documentBlocks,
    sourcePackage = null,
    formatState = null
}, options = {}) {
    const { projectId, activeFileId } = await persistNewMultiFileProject({
        projectName: fileName,
        sourceLang,
        targetLang,
        files: [{
            fileName,
            relativePath: fileName,
            format,
            documentBlocks,
            sourcePackage,
            formatState
        }]
    }, options);
    if (options?.updateActiveState) {
        setState({ currentProjectId: projectId, currentFileId: activeFileId });
    }
    return projectId;
}

/**
 * After a successful parse + segmentation, persist to Dexie and update state.
 * @param {{ signal?: AbortSignal, onProgress?: (info: { phase: string, current: number, total: number }) => void }} [options]
 * @returns {Promise<number|null>} project id, or null when nothing translatable
 */
export async function commitLoadedDocument(options = {}) {
    const { documentBlocks, currentFileName, currentFileType, xliffSourceLang, xliffTargetLang } = getState();

    if (!hasTranslatableBlocks(documentBlocks)) {
        return null;
    }

    const defaults = getDefaultLangPair();
    const pending = getPendingLoadLangPair();
    const sourceLang = xliffSourceLang || pending.sourceLang || defaults.sourceLang;
    const targetLang = xliffTargetLang || pending.targetLang || defaults.targetLang;

    const { projectId, activeFileId } = await persistNewMultiFileProject({
        projectName: currentFileName,
        sourceLang,
        targetLang,
        files: [{
            fileName: currentFileName,
            relativePath: currentFileName,
            format: currentFileType || '',
            documentBlocks,
            sourcePackage: consumePendingSourceBlob(),
            formatState: collectFormatState()
        }]
    }, options);

    setState({ currentProjectId: projectId, currentFileId: activeFileId });
    await refreshProjectFilesState(projectId);
    clearPendingLoadLangPair();
    return projectId;
}

/**
 * Loads segments for a project, scoped to the active file by default.
 * Pass `{ allFiles: true }` for project-wide operations (Stats, Search, Replace, QA, Review report, export).
 * Pass `{ fileId }` to load one specific file.
 * @param {number} projectId
 * @param {{ fileId?: number|null, allFiles?: boolean }} [options]
 * @returns {Promise<Array<object>>}
 */
export async function fetchProjectSegments(projectId, options = {}) {
    const id = Number(projectId);
    if (!Number.isFinite(id) || id <= 0) return [];

    const instance = getDb();
    if (options?.allFiles) {
        const [rows, files] = await Promise.all([
            instance.segments.where('projectId').equals(id).toArray(),
            fetchProjectFiles(id)
        ]);
        const orderByFile = new Map(files.map((f, idx) => [Number(f.id), Number.isFinite(Number(f.order)) ? Number(f.order) : idx]));
        rows.sort((a, b) => {
            const orderA = orderByFile.get(Number(a.fileId)) ?? 0;
            const orderB = orderByFile.get(Number(b.fileId)) ?? 0;
            if (orderA !== orderB) return orderA - orderB;
            if (a.blockId !== b.blockId) return a.blockId - b.blockId;
            return a.sentenceIndex - b.sentenceIndex;
        });
        return rows;
    }

    const explicitFileId = Number(options?.fileId);
    const activeStateFileId = id === Number(getState('currentProjectId'))
        ? Number(getState('currentFileId'))
        : NaN;
    const targetFileId = Number.isFinite(explicitFileId) && explicitFileId > 0
        ? explicitFileId
        : (Number.isFinite(activeStateFileId) && activeStateFileId > 0 ? activeStateFileId : null);

    let rows;
    if (targetFileId) {
        try {
            rows = await instance.segments.where('[projectId+fileId]').equals([id, targetFileId]).toArray();
        } catch {
            const all = await instance.segments.where('projectId').equals(id).toArray();
            rows = all.filter((r) => Number(r.fileId) === targetFileId);
        }
        if (rows.length === 0) {
            const all = await instance.segments.where('projectId').equals(id).toArray();
            const legacyUnscoped = all.filter((r) => r.fileId === undefined || r.fileId === null);
            if (legacyUnscoped.length > 0 && all.length === legacyUnscoped.length) {
                rows = legacyUnscoped;
            }
        }
    } else {
        rows = await instance.segments.where('projectId').equals(id).toArray();
    }

    rows.sort((a, b) => {
        if (a.blockId !== b.blockId) return a.blockId - b.blockId;
        return a.sentenceIndex - b.sentenceIndex;
    });
    return rows;
}

/**
 * Writes a segment target back into the in-memory documentBlocks array.
 * @param {Array<object>} documentBlocks
 * @param {number} blockId
 * @param {number} sentenceIndex
 * @param {string} target
 * @param {{ validated?: boolean }} [options]
 */
export function writeTargetToDocumentBlocks(documentBlocks, blockId, sentenceIndex, target, options = {}) {
    if (!Array.isArray(documentBlocks)) return;

    let currentBlockId = 0;

    for (const block of documentBlocks) {
        if (!block || block.isHeader) continue;

        if (currentBlockId === blockId) {
            const segment = block.sentenceSegments?.[sentenceIndex];
            if (!segment) return;

            segment.translation = target;
            segment.wordCountTranslation = countWords(target);
            segment.isTranslated = target.trim().length > 0;

            if (typeof options.validated === 'boolean') {
                segment.validated = options.validated;
            } else if (segment.validated === undefined) {
                segment.validated = segment.isTranslated;
            }
            return;
        }

        currentBlockId += 1;
    }
}

/**
 * Maps a documentBlocks entry index to its flattened blockId (skips headers).
 * @param {Array<object>} documentBlocks
 * @param {number} entryIndex
 * @returns {number}
 */
export function getBlockIdForEntryIndex(documentBlocks, entryIndex) {
    if (!Array.isArray(documentBlocks)) return -1;

    let blockId = 0;
    for (let i = 0; i < documentBlocks.length; i++) {
        if (documentBlocks[i]?.isHeader) continue;
        if (i === entryIndex) return blockId;
        blockId += 1;
    }
    return -1;
}

/**
 * Maps a flattened blockId back to documentBlocks entry index.
 * @param {Array<object>} documentBlocks
 * @param {number} blockId
 * @returns {number}
 */
export function getEntryIndexForBlockId(documentBlocks, blockId) {
    if (!Array.isArray(documentBlocks)) return -1;

    let currentBlockId = 0;
    for (let i = 0; i < documentBlocks.length; i++) {
        if (documentBlocks[i]?.isHeader) continue;
        if (currentBlockId === blockId) return i;
        currentBlockId += 1;
    }
    return -1;
}

/**
 * Persists a segment target (and optional validated / AI draft fields) to Dexie.
 * In Review mode, captures reviewPreviousTarget once on the first edit that changes the target.
 * @param {number} segmentId
 * @param {string} target
 * @param {{ validated?: boolean, silent?: boolean, aiDraft?: boolean, aiMeta?: object|null, captureReviewPrevious?: boolean }} [options]
 */
export async function updateSegmentTarget(segmentId, target, options = {}) {
    const updates = { target };

    if (typeof options.validated === 'boolean') {
        updates.validated = options.validated;
    }
    if (typeof options.aiDraft === 'boolean') {
        updates.aiDraft = options.aiDraft;
    }
    if ('aiMeta' in options) {
        updates.aiMeta = normalizeAiMeta(options.aiMeta);
    }

    const captureReview =
        options.captureReviewPrevious === true ||
        (options.captureReviewPrevious !== false && isReviewWorkspaceMode());

    if (captureReview) {
        const existing = await getDb().segments.get(segmentId);
        if (existing) {
            const priorTarget = String(existing.target ?? '');
            const nextTarget = String(target ?? '');
            // null = not captured yet; '' means previous was empty (valid for empty→filled diff).
            if (existing.reviewPreviousTarget == null && nextTarget !== priorTarget) {
                updates.reviewPreviousTarget = priorTarget;
            }
        }
    }

    await getDb().segments.update(segmentId, updates);

    if (!options.silent) {
        const segment = await getDb().segments.get(segmentId);
        if (segment?.projectId) {
            await getDb().projects.update(segment.projectId, { lastModified: Date.now() });
        }
    }
}

/**
 * Reads AI preferences for the current (or given) project.
 * @param {number} [projectId]
 * @returns {Promise<import('./ai/aiProvenance.js').AiProjectPreferences>}
 */
export async function getProjectAiPreferences(projectId) {
    const id = projectId ?? getState('currentProjectId');
    if (!id) return {};
    const project = await getDb().projects.get(id);
    return normalizeAiProjectPreferences(project?.aiPreferences);
}

/**
 * Merges and persists AI preferences on the project (never credentials).
 * @param {import('./ai/aiProvenance.js').AiProjectPreferences} patch
 * @param {number} [projectId]
 * @returns {Promise<import('./ai/aiProvenance.js').AiProjectPreferences>}
 */
export async function patchProjectAiPreferences(patch, projectId) {
    const id = projectId ?? getState('currentProjectId');
    if (!id) return normalizeAiProjectPreferences(patch);

    const project = await getDb().projects.get(id);
    const merged = normalizeAiProjectPreferences({
        ...(project?.aiPreferences || {}),
        ...(patch || {})
    });
    await getDb().projects.update(id, {
        aiPreferences: merged,
        lastModified: Date.now()
    });
    return merged;
}

/**
 * Updates project source/target languages (AI prompts, TM, glossary).
 * @param {{ sourceLang?: string, targetLang?: string }} patch
 * @param {number} [projectId]
 * @returns {Promise<{ sourceLang: string, targetLang: string }|null>}
 */
export async function patchProjectLangs(patch, projectId) {
    const id = projectId ?? getState('currentProjectId');
    if (!id) return null;

    const project = await getDb().projects.get(id);
    if (!project) return null;

    const defaults = getDefaultLangPair();
    const sourceLang =
        patch?.sourceLang != null && String(patch.sourceLang).trim()
            ? String(patch.sourceLang).trim()
            : project.sourceLang || defaults.sourceLang;
    const targetLang =
        patch?.targetLang != null && String(patch.targetLang).trim()
            ? String(patch.targetLang).trim()
            : project.targetLang || defaults.targetLang;

    await getDb().projects.update(id, {
        sourceLang,
        targetLang,
        lastModified: Date.now()
    });
    return { sourceLang, targetLang };
}

/**
 * Writes segment source/target from in-memory documentBlocks back to Dexie (e.g. after tag repair).
 * @param {number} [projectId]
 */
export async function persistSegmentFieldsFromDocumentBlocks(projectId) {
    const id = projectId ?? getState('currentProjectId');
    if (!id) return;

    const documentBlocks = getState('documentBlocks');
    if (!Array.isArray(documentBlocks) || documentBlocks.length === 0) return;

    const segments = await fetchProjectSegments(id);
    if (!segments.length) return;

    let blockId = 0;
    /** @type {Map<string, { original: string, translation: string }>} */
    const fieldByKey = new Map();

    for (const block of documentBlocks) {
        if (!block || block.isHeader) continue;

        (block.sentenceSegments || []).forEach((seg, sentenceIndex) => {
            fieldByKey.set(`${blockId}:${sentenceIndex}`, {
                original: seg.original ?? '',
                translation: seg.translation ?? ''
            });
        });

        blockId += 1;
    }

    for (const row of segments) {
        const fields = fieldByKey.get(`${row.blockId}:${row.sentenceIndex}`);
        if (!fields) continue;

        const updates = {};
        if (row.source !== fields.original) {
            updates.source = fields.original;
        }
        if (row.target !== fields.translation) {
            updates.target = fields.translation;
        }

        if (Object.keys(updates).length > 0) {
            await getDb().segments.update(row.id, updates);
        }
    }

    await saveProjectWorkingCopy(id);
}

/**
 * Writes documentBlocks + formatState (+ optional source bytes) onto the active `projectFiles` row
 * and mirrors them on the Dexie `projects` row for single-file backwards compatibility.
 * @param {number} [projectId]
 * @param {{ sourcePackage?: Blob|File|null, fileId?: number|null }} [options]
 */
export async function saveProjectWorkingCopy(projectId, options = {}) {
    const id = projectId ?? getState('currentProjectId');
    if (!id) return;

    const activeFileId = Number(options.fileId ?? getState('currentFileId'));
    const documentBlocks = getState('documentBlocks');
    let blocksSnapshot = null;
    try {
        blocksSnapshot = cloneJsonValue(documentBlocks);
    } catch {
        blocksSnapshot = null;
    }

    const formatState = collectFormatState();
    const fileName = getState('currentFileName') || '';
    const format = getState('currentFileType') || '';
    const now = Date.now();

    /** @type {Record<string, unknown>} */
    const patch = {
        lastModified: now,
        formatState,
        fileName,
        format
    };
    if (Array.isArray(blocksSnapshot)) {
        patch.documentBlocks = blocksSnapshot;
    }
    if (options.sourcePackage) {
        patch.sourcePackage = options.sourcePackage;
    }

    const instance = getDb();
    if (instance.projectFiles && Number.isFinite(activeFileId) && activeFileId > 0) {
        /** @type {Record<string, unknown>} */
        const filePatch = {
            lastModified: now,
            formatState,
            fileName,
            format
        };
        if (Array.isArray(blocksSnapshot)) {
            filePatch.documentBlocks = blocksSnapshot;
        }
        if (options.sourcePackage) {
            filePatch.sourcePackage = options.sourcePackage;
        }
        try {
            await instance.projectFiles.update(activeFileId, filePatch);
        } catch {
            delete filePatch.sourcePackage;
            try {
                await instance.projectFiles.update(activeFileId, filePatch);
            } catch (fileErr) {
                console.error('[AlgoLoc:saveProjectWorkingCopy:file]', fileErr);
                delete filePatch.formatState;
                await instance.projectFiles.update(activeFileId, filePatch).catch(() => {});
            }
        }
        patch.activeFileId = activeFileId;
    }

    try {
        await instance.projects.update(id, patch);
    } catch (error) {
        // Source package may fail on some browsers; retry without it.
        delete patch.sourcePackage;
        try {
            await instance.projects.update(id, patch);
        } catch (formatError) {
            // Last resort: drop formatState so Home / Recents still work.
            console.error('[AlgoLoc:saveProjectWorkingCopy]', formatError || error);
            delete patch.formatState;
            await instance.projects.update(id, patch);
        }
    }

    if (Number(getState('currentProjectId')) === Number(id)) {
        await refreshProjectFilesState(id).catch(() => {});
    }
}

/**
 * Recent resumable projects, newest first (no blobs). Includes `fileCount` and `progressPercent`.
 * @param {number} [max]
 * @returns {Promise<Array<{
 *   id: number,
 *   name: string,
 *   fileName: string,
 *   format: string,
 *   sourceLang: string,
 *   targetLang: string,
 *   fileCount: number,
 *   progressPercent: number|null,
 *   isSample: boolean,
 *   lastModified: number
 * }>>}
 */
export async function listRecentProjects(max = MAX_RECENT_PROJECTS) {
    const instance = getDb();
    const rows = await instance.projects.toArray();
    const filtered = rows
        .filter((row) => isResumableProject(row) || isDoorProject(row))
        .sort((a, b) => Number(b.lastModified || 0) - Number(a.lastModified || 0))
        .slice(0, Math.max(0, max));

    const results = [];
    for (const row of filtered) {
        const door = isDoorProject(row);
        let fileCount = Number(row.fileCount || 0);
        let progressPercent = null;
        if (!door) {
            const [files, segs] = await Promise.all([
                fetchProjectFiles(row.id),
                instance.segments.where('projectId').equals(row.id).toArray()
            ]);
            fileCount = Math.max(1, files.length || fileCount || 1);
            progressPercent = segs.length > 0 ? computeSegmentStats(segs).percentage : 0;
        } else if (row.format === 'screenshots') {
            const pairCount = await instance.shotPairs.where('projectId').equals(row.id).count();
            const cleared = Array.isArray(row.formatState?.cleared) ? row.formatState.cleared : [];
            const marks = Array.isArray(row.formatState?.marks) ? row.formatState.marks : [];
            const reviewed = new Set();
            for (const idx of cleared) {
                if (Number.isInteger(idx) && idx >= 0 && idx < pairCount) reviewed.add(idx);
            }
            for (const mark of marks) {
                const idx = Number(mark?.pair);
                if (Number.isInteger(idx) && idx >= 0 && idx < pairCount) reviewed.add(idx);
            }
            progressPercent = pairCount > 0 ? Math.round((reviewed.size / pairCount) * 100) : 0;
        }
        results.push({
            id: row.id,
            name: row.name || row.fileName || 'Untitled',
            fileName: row.fileName || row.name || 'Untitled',
            format: row.format || '',
            sourceLang: row.sourceLang || '',
            targetLang: row.targetLang || '',
            fileCount,
            progressPercent,
            isSample: Boolean(row.formatState?.sample),
            lastModified: Number(row.lastModified || 0)
        });
    }
    return results;
}

/**
 * Toggles or sets the validated flag on a Dexie segment row.
 * @param {number} segmentId
 * @param {boolean} validated
 */
export async function updateSegmentValidated(segmentId, validated) {
    /** @type {Record<string, unknown>} */
    const updates = { validated };
    await getDb().segments.update(segmentId, updates);
    const segment = await getDb().segments.get(segmentId);
    if (segment?.projectId) {
        await getDb().projects.update(segment.projectId, { lastModified: Date.now() });
    }
}

/**
 * Normalizes a segment note for persistence and comparison (trimmed plain text).
 * @param {string} [note]
 * @returns {string}
 */
export function normalizeSegmentNote(note) {
    return String(note ?? '').trim();
}

/**
 * Persists a personal segment note (Human mode) to Dexie.
 * @param {number} segmentId
 * @param {string} note
 */
export async function updateSegmentNote(segmentId, note) {
    const normalized = normalizeSegmentNote(note);
    await getDb().segments.update(segmentId, { note: normalized });
    const segment = await getDb().segments.get(segmentId);
    if (segment?.projectId) {
        await getDb().projects.update(segment.projectId, { lastModified: Date.now() });
    }
}

/**
 * Updates propagation metadata on a Dexie segment row.
 * @param {number} segmentId
 * @param {{ propagatedFrom?: string, propagationLocked?: boolean, silent?: boolean }} options
 */
export async function updateSegmentPropagation(segmentId, options = {}) {
    const updates = {};

    if (options.propagatedFrom !== undefined) {
        updates.propagatedFrom = options.propagatedFrom;
    }
    if (typeof options.propagationLocked === 'boolean') {
        updates.propagationLocked = options.propagationLocked;
    }

    if (Object.keys(updates).length === 0) return;

    await getDb().segments.update(segmentId, updates);

    if (!options.silent) {
        const segment = await getDb().segments.get(segmentId);
        if (segment?.projectId) {
            await getDb().projects.update(segment.projectId, { lastModified: Date.now() });
        }
    }
}

/**
 * Writes all Dexie segment targets for one file back into a cloned documentBlocks array
 * WITHOUT mutating global editor state (safe for batch export / `.algoloc` v4).
 * @param {number} projectId
 * @param {number} fileId
 * @param {Array<object>} documentBlocks
 * @returns {Promise<Array<object>>}
 */
export async function syncFileDocumentBlocksFromDexie(projectId, fileId, documentBlocks) {
    const cloned = Array.isArray(documentBlocks) ? cloneJsonValue(documentBlocks) : [];
    const id = Number(projectId);
    const fid = Number(fileId);
    if (!Number.isFinite(id) || id <= 0 || !cloned.length) return cloned;

    const segments = await fetchProjectSegments(id, { fileId: fid });
    segments.forEach((seg) => {
        writeTargetToDocumentBlocks(cloned, seg.blockId, seg.sentenceIndex, seg.target || '', {
            validated: Boolean(seg.validated)
        });
    });
    return cloned;
}

/**
 * Writes all Dexie segment targets for the active file back into in-memory documentBlocks before export.
 * @param {number} [projectId]
 */
export async function syncDocumentBlocksFromDexie(projectId) {
    const id = projectId ?? getState('currentProjectId');
    if (!id) return;

    const activeFileId = Number(getState('currentFileId'));
    const segments = await fetchProjectSegments(id, Number.isFinite(activeFileId) && activeFileId > 0 ? { fileId: activeFileId } : {});
    const documentBlocks = getState('documentBlocks');
    if (!Array.isArray(documentBlocks) || documentBlocks.length === 0) return;

    segments.forEach((seg) => {
        writeTargetToDocumentBlocks(documentBlocks, seg.blockId, seg.sentenceIndex, seg.target || '', {
            validated: Boolean(seg.validated)
        });
    });

    setState({ documentBlocks });
}

/**
 * Restores a Dexie project + projectFiles row + segments (+ optional feedback)
 * from a single-file .algoloc project.json snapshot (schema v3).
 * @param {object} snapshot
 * @param {object} snapshot.project
 * @param {Array<object>} snapshot.segments
 * @param {Array<object>} [snapshot.feedback]
 * @returns {Promise<number>} project id
 */
export async function restoreProjectSnapshot({ project, segments, feedback }) {
    const defaults = getDefaultLangPair();
    const aiPreferences = normalizeAiProjectPreferences(project?.aiPreferences);
    let blocksSnapshot = null;
    try {
        blocksSnapshot = cloneJsonValue(getState('documentBlocks'));
    } catch {
        blocksSnapshot = null;
    }

    const sourcePackage = consumePendingSourceBlob();
    const formatState = collectFormatState();
    const fileName = project.fileName || project.name || 'Untitled';
    const now = Date.now();
    const instance = getDb();

    const projectId = await instance.projects.add({
        name: project.name || fileName,
        sourceLang: project.sourceLang || defaults.sourceLang,
        targetLang: project.targetLang || defaults.targetLang,
        format: project.format || '',
        fileName,
        createdAt: project.createdAt || now,
        lastModified: now,
        aiPreferences,
        formatState,
        documentBlocks: Array.isArray(blocksSnapshot) ? blocksSnapshot : null,
        sourcePackage,
        activeFileId: null,
        fileCount: 1
    });

    const fileId = await instance.projectFiles.add({
        projectId,
        order: 0,
        fileName,
        relativePath: fileName,
        format: project.format || '',
        documentBlocks: Array.isArray(blocksSnapshot) ? blocksSnapshot : null,
        formatState,
        sourcePackage,
        lastModified: now
    });

    await instance.projects.update(projectId, { activeFileId: fileId, fileCount: 1 });

    if (segments?.length) {
        const blockLimitById = new Map();
        if (Array.isArray(blocksSnapshot)) {
            let bId = 0;
            for (const block of blocksSnapshot) {
                if (!block || block.isHeader) continue;
                const lim = resolveBlockLengthLimit(block);
                if (lim) blockLimitById.set(bId, lim);
                bId += 1;
            }
        }
        const rows = segments.map((seg) => ({
            projectId,
            fileId,
            blockId: seg.blockId,
            contextLabel: seg.contextLabel || '',
            sentenceIndex: seg.sentenceIndex,
            source: seg.source ?? '',
            target: seg.target ?? '',
            joinSuffix: seg.joinSuffix ?? '',
            state: seg.state || 'normal',
            importFuzzy: Boolean(seg.importFuzzy),
            validated: Boolean(seg.validated),
            propagatedFrom: seg.propagatedFrom ?? '',
            propagationLocked: Boolean(seg.propagationLocked),
            note: normalizeSegmentNote(seg.note),
            aiDraft: Boolean(seg.aiDraft),
            aiMeta: normalizeAiMeta(seg.aiMeta),
            reviewPreviousTarget: normalizeReviewPreviousTarget(seg.reviewPreviousTarget),
            lengthLimit: normalizeLengthLimit(seg.lengthLimit) || blockLimitById.get(seg.blockId) || null
        }));
        await instance.segments.bulkAdd(rows);
    }

    const restoredSegments = await instance.segments.where('projectId').equals(projectId).toArray();
    await restoreFeedbackFromExport(projectId, Array.isArray(feedback) ? feedback : [], restoredSegments);

    setState({ currentProjectId: projectId, currentFileId: fileId });
    await refreshProjectFilesState(projectId);
    await pruneStoredProjects();
    return projectId;
}

/**
 * Restores a multi-file .algoloc v4 snapshot into Dexie (all files, segments, and feedback).
 * @param {{
 *   project: object,
 *   activeFileIndex?: number,
 *   files: Array<{
 *     fileName: string,
 *     relativePath?: string,
 *     format: string,
 *     documentBlocks: Array<object>,
 *     formatState?: object|null,
 *     segments?: Array<object>,
 *     feedback?: Array<object>,
 *     sourcePackage?: Blob|null
 *   }>
 * }} snapshot
 * @returns {Promise<{ projectId: number, activeFileId: number, fileIds: number[] }>}
 */
export async function restoreMultiFileProjectSnapshot({ project, activeFileIndex = 0, files }) {
    const defaults = getDefaultLangPair();
    const aiPreferences = normalizeAiProjectPreferences(project?.aiPreferences);
    const list = Array.isArray(files) ? files : [];
    if (!list.length) throw new Error('Invalid multi-file project snapshot');

    const safeActiveIdx = Math.max(0, Math.min(list.length - 1, Number(activeFileIndex) || 0));
    const activeEntry = list[safeActiveIdx];
    const now = Date.now();
    const instance = getDb();

    const projectId = await instance.projects.add({
        name: project?.name || deriveMultiFileProjectName(list),
        sourceLang: project?.sourceLang || defaults.sourceLang,
        targetLang: project?.targetLang || defaults.targetLang,
        format: activeEntry.format || '',
        fileName: activeEntry.fileName || 'project',
        createdAt: project?.createdAt || now,
        lastModified: now,
        aiPreferences,
        formatState: activeEntry.formatState || null,
        documentBlocks: Array.isArray(activeEntry.documentBlocks) ? cloneJsonValue(activeEntry.documentBlocks) : null,
        sourcePackage: activeEntry.sourcePackage || null,
        activeFileId: null,
        fileCount: list.length
    });

    const fileIds = [];
    for (let idx = 0; idx < list.length; idx += 1) {
        const entry = list[idx];
        let blocksSnapshot = null;
        try {
            blocksSnapshot = cloneJsonValue(entry.documentBlocks || []);
        } catch {
            blocksSnapshot = null;
        }
        const fileName = entry.fileName || `file-${idx + 1}`;
        const relativePath = normalizeRelativePath(entry.relativePath || fileName, fileName);

        const fileId = await instance.projectFiles.add({
            projectId,
            order: idx,
            fileName,
            relativePath,
            format: entry.format || '',
            documentBlocks: Array.isArray(blocksSnapshot) ? blocksSnapshot : null,
            formatState: entry.formatState || null,
            sourcePackage: entry.sourcePackage || null,
            lastModified: now
        });
        fileIds.push(fileId);

        const segs = Array.isArray(entry.segments) ? entry.segments : [];
        if (segs.length) {
            const blockLimitById = new Map();
            if (Array.isArray(blocksSnapshot)) {
                let bId = 0;
                for (const block of blocksSnapshot) {
                    if (!block || block.isHeader) continue;
                    const lim = resolveBlockLengthLimit(block);
                    if (lim) blockLimitById.set(bId, lim);
                    bId += 1;
                }
            }
            const rows = segs.map((seg) => ({
                projectId,
                fileId,
                blockId: seg.blockId,
                contextLabel: seg.contextLabel || '',
                sentenceIndex: seg.sentenceIndex,
                source: seg.source ?? '',
                target: seg.target ?? '',
                joinSuffix: seg.joinSuffix ?? '',
                state: seg.state || 'normal',
                importFuzzy: Boolean(seg.importFuzzy),
                validated: Boolean(seg.validated),
                propagatedFrom: seg.propagatedFrom ?? '',
                propagationLocked: Boolean(seg.propagationLocked),
                note: normalizeSegmentNote(seg.note),
                aiDraft: Boolean(seg.aiDraft),
                aiMeta: normalizeAiMeta(seg.aiMeta),
                reviewPreviousTarget: normalizeReviewPreviousTarget(seg.reviewPreviousTarget),
                lengthLimit: normalizeLengthLimit(seg.lengthLimit) || blockLimitById.get(seg.blockId) || null
            }));
            await instance.segments.bulkAdd(rows);
        }

        const fbList = Array.isArray(entry.feedback) ? entry.feedback : [];
        if (fbList.length) {
            const restoredFileSegs = await instance.segments.where('[projectId+fileId]').equals([projectId, fileId]).toArray();
            const idByKey = new Map(restoredFileSegs.map((s) => [`${s.blockId}:${s.sentenceIndex}`, Number(s.id)]));
            const fbRows = fbList
                .map((item) => {
                    const segId = idByKey.get(`${item.blockId}:${item.sentenceIndex}`);
                    if (!segId || !item.comment) return null;
                    return {
                        projectId,
                        segmentId: segId,
                        category: item.category,
                        severity: item.severity,
                        comment: item.comment,
                        createdAt: Number(item.createdAt) || now,
                        updatedAt: Number(item.updatedAt) || now
                    };
                })
                .filter(Boolean);
            if (fbRows.length) await instance.feedback.bulkAdd(fbRows);
        }
    }

    const activeFileId = fileIds[safeActiveIdx];
    await instance.projects.update(projectId, { activeFileId, fileCount: fileIds.length });
    setState({ currentProjectId: projectId, currentFileId: activeFileId });
    await refreshProjectFilesState(projectId);
    await pruneStoredProjects();
    return { projectId, activeFileId, fileIds };
}
