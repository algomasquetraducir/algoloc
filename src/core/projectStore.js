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
    return Boolean(project && Array.isArray(project.documentBlocks) && project.documentBlocks.length > 0);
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
 * Deletes one stored project and its segments, feedback, AI jobs, and TM/glossary.
 * @param {number} projectId
 */
export async function deleteStoredProject(projectId) {
    const id = Number(projectId);
    if (!Number.isFinite(id)) return;
    const instance = getDb();
    if (instance.shotPairs) {
        await instance.shotPairs.where('projectId').equals(id).delete();
    }
    const jobs = await instance.aiJobs.where('projectId').equals(id).toArray();
    const jobIds = jobs.map((job) => job.id).filter((jobId) => Number.isFinite(jobId));
    await instance.transaction(
        'rw',
        instance.projects,
        instance.segments,
        instance.feedback,
        instance.aiJobs,
        instance.aiJobItems,
        instance.tm,
        instance.glossary,
        async () => {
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
            await instance.projects.delete(id);
        }
    );
    try {
        if (typeof localStorage !== 'undefined') {
            localStorage.removeItem(`algoloc_preview_hidden_cols_${id}`);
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
 * Creates a new Dexie project and bulk-inserts flattened segments.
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
    const { signal, onProgress, chunkSize = 2000 } = options || {};
    const checkAbort = () => {
        if (signal?.aborted) {
            const err = new Error('Operation cancelled');
            err.name = 'AbortError';
            throw err;
        }
    };

    checkAbort();
    const defaults = getDefaultLangPair();
    let blocksSnapshot = null;
    try {
        blocksSnapshot = cloneJsonValue(documentBlocks);
    } catch {
        blocksSnapshot = null;
    }

    const projectId = await createProject({
        name: fileName,
        sourceLang: sourceLang ?? defaults.sourceLang,
        targetLang: targetLang ?? defaults.targetLang,
        format,
        fileName,
        sourcePackage: sourcePackage || null,
        formatState: formatState || null,
        documentBlocks: Array.isArray(blocksSnapshot) ? blocksSnapshot : null
    });

    const { t } = await import('./i18n.js');
    const rows = flattenBlocksToSegments(documentBlocks, t).map((row) => ({
        ...row,
        projectId
    }));

    try {
        if (rows.length > 0) {
            const dbSegments = getDb().segments;
            for (let i = 0; i < rows.length; i += chunkSize) {
                checkAbort();
                const slice = rows.slice(i, i + chunkSize);
                await dbSegments.bulkAdd(slice);
                if (onProgress && rows.length > chunkSize) {
                    onProgress({ phase: 'save', current: Math.min(i + slice.length, rows.length), total: rows.length });
                    await new Promise((resolve) => setTimeout(resolve, 0));
                }
            }
        }
    } catch (err) {
        if (err?.name === 'AbortError' || signal?.aborted) {
            await deleteStoredProject(projectId).catch(() => {});
        }
        throw err;
    }

    await pruneStoredProjects();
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

    const projectId = await persistNewProject({
        fileName: currentFileName,
        format: currentFileType || '',
        sourceLang,
        targetLang,
        documentBlocks,
        sourcePackage: consumePendingSourceBlob(),
        formatState: collectFormatState()
    }, options);

    setState({ currentProjectId: projectId });
    clearPendingLoadLangPair();
    return projectId;
}

/**
 * Loads all segments for a project, ordered by block and sentence index.
 * @param {number} projectId
 * @returns {Promise<Array<object>>}
 */
export async function fetchProjectSegments(projectId) {
    if (!projectId) return [];

    const rows = await getDb().segments.where('projectId').equals(projectId).toArray();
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
 * Writes documentBlocks + formatState (+ optional source bytes) onto the Dexie project.
 * @param {number} [projectId]
 * @param {{ sourcePackage?: Blob|File|null }} [options]
 */
export async function saveProjectWorkingCopy(projectId, options = {}) {
    const id = projectId ?? getState('currentProjectId');
    if (!id) return;

    const documentBlocks = getState('documentBlocks');
    let blocksSnapshot = null;
    try {
        blocksSnapshot = cloneJsonValue(documentBlocks);
    } catch {
        blocksSnapshot = null;
    }

    /** @type {Record<string, unknown>} */
    const patch = {
        lastModified: Date.now(),
        formatState: collectFormatState(),
        fileName: getState('currentFileName') || '',
        format: getState('currentFileType') || ''
    };
    if (Array.isArray(blocksSnapshot)) {
        patch.documentBlocks = blocksSnapshot;
    }
    if (options.sourcePackage) {
        patch.sourcePackage = options.sourcePackage;
    }

    try {
        await getDb().projects.update(id, patch);
    } catch (error) {
        // Source package may fail on some browsers; retry without it.
        delete patch.sourcePackage;
        try {
            await getDb().projects.update(id, patch);
        } catch (formatError) {
            // Last resort: drop formatState so Home / Recents still work.
            console.error('[AlgoLoc:saveProjectWorkingCopy]', formatError || error);
            delete patch.formatState;
            await getDb().projects.update(id, patch);
        }
    }
}

/**
 * Recent resumable projects, newest first (no blobs).
 * @param {number} [max]
 * @returns {Promise<Array<{
 *   id: number,
 *   name: string,
 *   fileName: string,
 *   format: string,
 *   sourceLang: string,
 *   targetLang: string,
 *   lastModified: number
 * }>>}
 */
export async function listRecentProjects(max = MAX_RECENT_PROJECTS) {
    const rows = await getDb().projects.toArray();
    return rows
        .filter((row) => isResumableProject(row) || isDoorProject(row))
        .sort((a, b) => Number(b.lastModified || 0) - Number(a.lastModified || 0))
        .slice(0, Math.max(0, max))
        .map((row) => ({
            id: row.id,
            name: row.name || row.fileName || 'Untitled',
            fileName: row.fileName || row.name || 'Untitled',
            format: row.format || '',
            sourceLang: row.sourceLang || '',
            targetLang: row.targetLang || '',
            isSample: Boolean(row.formatState?.sample),
            lastModified: Number(row.lastModified || 0)
        }));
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
 * Writes all Dexie segment targets back into in-memory documentBlocks before export.
 * @param {number} [projectId]
 */
export async function syncDocumentBlocksFromDexie(projectId) {
    const id = projectId ?? getState('currentProjectId');
    if (!id) return;

    const segments = await fetchProjectSegments(id);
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
 * Restores a Dexie project + segments (+ optional feedback) from a .algoloc project.json snapshot (schema v3).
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

    const projectId = await getDb().projects.add({
        name: project.name || project.fileName || 'Untitled',
        sourceLang: project.sourceLang || defaults.sourceLang,
        targetLang: project.targetLang || defaults.targetLang,
        format: project.format || '',
        fileName: project.fileName || '',
        createdAt: project.createdAt || Date.now(),
        lastModified: Date.now(),
        aiPreferences,
        formatState: collectFormatState(),
        documentBlocks: Array.isArray(blocksSnapshot) ? blocksSnapshot : null,
        sourcePackage: consumePendingSourceBlob()
    });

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
        await getDb().segments.bulkAdd(rows);
    }

    const restoredSegments = await getDb().segments.where('projectId').equals(projectId).toArray();
    await restoreFeedbackFromExport(projectId, Array.isArray(feedback) ? feedback : [], restoredSegments);

    setState({ currentProjectId: projectId });
    await pruneStoredProjects();
    return projectId;
}
