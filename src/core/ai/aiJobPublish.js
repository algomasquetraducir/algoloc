// Publish staged AI job items into segment targets (transactional).

import { getDb } from '../db.js';
import { getState } from '../state.js';
import { normalizeAiMeta } from './aiProvenance.js';
import { writeTargetToDocumentBlocks } from '../projectStore.js';
import { listAiJobItemsByStatus } from './aiJobStore.js';

/**
 * Publishes all staged items for a job into Dexie + in-memory documentBlocks.
 * Does not auto-validate. Sets aiDraft + aiMeta.
 * @param {number} jobId
 * @param {{ runId?: string, provider?: string, model?: string, providerClass?: string }} [meta]
 * @returns {Promise<{ published: number }>}
 */
export async function publishStagedAiJobItems(jobId, meta = {}) {
    const staged = await listAiJobItemsByStatus(jobId, 'staged');
    if (!staged.length) {
        await getDb().aiJobs.update(jobId, { publishedAt: Date.now(), updatedAt: Date.now() });
        return { published: 0 };
    }

    const now = Date.now();
    const job = await getDb().aiJobs.get(jobId);
    const sameActiveProject =
        job &&
        Number(job.projectId) === Number(getState('currentProjectId')) &&
        (job.fileId == null || Number(job.fileId) === Number(getState('currentFileId')));
    const documentBlocks = sameActiveProject ? getState('documentBlocks') : null;

    await getDb().transaction('rw', getDb().segments, getDb().aiJobItems, getDb().aiJobs, async () => {
        for (const item of staged) {
            const target = String(item.stagedTarget ?? '');
            const aiMeta = normalizeAiMeta({
                runId: meta.runId,
                origin: item.origin || 'ai',
                provider: meta.provider,
                model: meta.model,
                providerClass: meta.providerClass,
                generatedAt: now,
                sourceHash: item.sourceHash,
                warnings: item.warnings || [],
                generatedTarget: target,
                priorTarget: String(item.priorTarget ?? ''),
                userEdited: false
            });

            await getDb().segments.update(item.segmentId, {
                target,
                validated: false,
                aiDraft: true,
                aiMeta
            });

            await getDb().aiJobItems.update(item.id, {
                status: 'published',
                updatedAt: now
            });

            if (Array.isArray(documentBlocks)) {
                writeTargetToDocumentBlocks(
                    documentBlocks,
                    item.blockId,
                    item.sentenceIndex,
                    target,
                    { validated: false }
                );
            }
        }

        await getDb().aiJobs.update(jobId, {
            publishedAt: now,
            staged: 0,
            updatedAt: now
        });
    });

    return { published: staged.length };
}

/**
 * Marks unfinished work items discarded without touching published segments.
 * @param {number} jobId
 */
export async function discardUnfinishedAiJobItems(jobId) {
    const db = getDb();
    const items = await db.aiJobItems.where('jobId').equals(jobId).toArray();
    const now = Date.now();
    for (const item of items) {
        if (['pending', 'in_flight', 'staged', 'failed'].includes(item.status)) {
            await db.aiJobItems.update(item.id, { status: 'discarded', updatedAt: now });
        }
    }
}
