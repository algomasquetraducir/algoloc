// Dexie CRUD for AI pre-translate jobs and staged items.

import { getDb } from '../db.js';

/** @typedef {'pending'|'in_flight'|'staged'|'failed'|'skipped'|'published'|'discarded'} AiJobItemStatus */
/** @typedef {'preparing'|'running'|'paused'|'blocked'|'completed'|'cancelled'} AiJobDbStatus */

/**
 * @typedef {object} AiJobRecord
 * @property {number} [id]
 * @property {number} projectId
 * @property {AiJobDbStatus} status
 * @property {number} createdAt
 * @property {number} updatedAt
 * @property {string} runId
 * @property {string} provider
 * @property {string} model
 * @property {'cloud'|'local'|string} providerClass
 * @property {string} sourceLang
 * @property {string} targetLang
 * @property {'empty'} scope
 * @property {number} total
 * @property {number} done
 * @property {number} failed
 * @property {number} skipped
 * @property {number} staged
 * @property {number|null} publishedAt
 * @property {string|null} blockedReasonCode
 * @property {object} settingsSnapshot
 */

/**
 * @typedef {object} AiJobItemRecord
 * @property {number} [id]
 * @property {number} jobId
 * @property {number} segmentId
 * @property {AiJobItemStatus} status
 * @property {number} blockId
 * @property {number} sentenceIndex
 * @property {string} sourceHash
 * @property {string} stagedTarget
 * @property {string} priorTarget
 * @property {number} attempts
 * @property {string|null} errorCode
 * @property {'tm'|'ai'|'copy'|'dedupe'|string} origin
 * @property {string[]} warnings
 * @property {number} updatedAt
 */

/**
 * @param {Omit<AiJobRecord, 'id'>} job
 * @returns {Promise<number>}
 */
export async function createAiJob(job) {
    return getDb().aiJobs.add(job);
}

/**
 * @param {number} jobId
 * @param {Partial<AiJobRecord>} patch
 */
export async function updateAiJob(jobId, patch) {
    await getDb().aiJobs.update(jobId, {
        ...patch,
        updatedAt: Date.now()
    });
}

/**
 * @param {number} jobId
 * @returns {Promise<AiJobRecord|undefined>}
 */
export async function getAiJob(jobId) {
    return getDb().aiJobs.get(jobId);
}

/**
 * Latest non-terminal job for a project (if any).
 * @param {number} projectId
 * @returns {Promise<AiJobRecord|undefined>}
 */
export async function findActiveAiJobForProject(projectId) {
    const rows = await getDb().aiJobs.where('projectId').equals(projectId).toArray();
    const active = rows
        .filter((j) => ['preparing', 'running', 'paused', 'blocked'].includes(j.status))
        .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
    return active[0];
}

/**
 * Latest completed AI job for a project (includes pre-translate and External AI Chat Handoff runs).
 * @param {number} projectId
 * @returns {Promise<AiJobRecord|undefined>}
 */
export async function findLatestCompletedAiJobForProject(projectId) {
    const rows = await getDb().aiJobs.where('projectId').equals(projectId).toArray();
    const completed = rows
        .filter((j) => j.status === 'completed' && j.runId)
        .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
    return completed[0];
}

/**
 * @param {Omit<AiJobItemRecord, 'id'>[]} items
 * @returns {Promise<number>}
 */
export async function bulkAddAiJobItems(items) {
    if (!items.length) return 0;
    await getDb().aiJobItems.bulkAdd(items);
    return items.length;
}

/**
 * @param {number} jobId
 * @returns {Promise<AiJobItemRecord[]>}
 */
export async function listAiJobItems(jobId) {
    return getDb().aiJobItems.where('jobId').equals(jobId).toArray();
}

/**
 * @param {number} jobId
 * @param {AiJobItemStatus} status
 * @returns {Promise<AiJobItemRecord[]>}
 */
export async function listAiJobItemsByStatus(jobId, status) {
    return getDb().aiJobItems.where('[jobId+status]').equals([jobId, status]).toArray();
}

/**
 * @param {number} itemId
 * @param {Partial<AiJobItemRecord>} patch
 */
export async function updateAiJobItem(itemId, patch) {
    await getDb().aiJobItems.update(itemId, {
        ...patch,
        updatedAt: Date.now()
    });
}

/**
 * Reset stale in-flight items to pending (reload recovery).
 * @param {number} jobId
 * @returns {Promise<number>} count reset
 */
export async function resetInFlightItemsToPending(jobId) {
    const items = await listAiJobItemsByStatus(jobId, 'in_flight');
    for (const item of items) {
        await updateAiJobItem(item.id, { status: 'pending' });
    }
    return items.length;
}

/**
 * @param {number} jobId
 */
export async function deleteAiJobAndItems(jobId) {
    const items = await listAiJobItems(jobId);
    await getDb().transaction('rw', getDb().aiJobs, getDb().aiJobItems, async () => {
        if (items.length) {
            await getDb().aiJobItems.bulkDelete(items.map((i) => i.id));
        }
        await getDb().aiJobs.delete(jobId);
    });
}
