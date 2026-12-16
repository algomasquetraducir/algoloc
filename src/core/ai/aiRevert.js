// src/core/ai/aiRevert.js
// Conditional revert of AI drafts — never overwrites later human edits.

import { getDb } from '../db.js';
import { getState } from '../state.js';
import {
    fetchProjectSegments,
    writeTargetToDocumentBlocks
} from '../projectStore.js';
import {
    buildConditionalRevertUpdates,
    canRevertAiDraft,
    normalizeAiMeta
} from './aiProvenance.js';

/**
 * Reverts one segment when its target still equals that run's generated value.
 * @param {number} segmentId
 * @returns {Promise<{ ok: boolean, skipped?: boolean, reason?: string }>}
 */
export async function revertAiDraftSegment(segmentId) {
    const id = Number(segmentId);
    if (!Number.isFinite(id)) return { ok: false, reason: 'invalid' };

    const segment = await getDb().segments.get(id);
    if (!segment) return { ok: false, reason: 'missing' };

    const updates = buildConditionalRevertUpdates(segment);
    if (!updates) {
        return { ok: false, skipped: true, reason: 'edited_or_ineligible' };
    }

    await getDb().segments.update(id, updates);
    await touchProject(segment.projectId);

    const documentBlocks = getState('documentBlocks');
    if (Array.isArray(documentBlocks)) {
        writeTargetToDocumentBlocks(
            documentBlocks,
            segment.blockId,
            segment.sentenceIndex,
            updates.target,
            { validated: false }
        );
    }

    return { ok: true };
}

/**
 * Reverts all AI drafts for a runId whose targets still equal generatedTarget.
 * Segments edited after AI are skipped (never overwritten).
 * @param {number} projectId
 * @param {string} runId
 * @returns {Promise<{ reverted: number, skipped: number }>}
 */
export async function revertAiDraftsForRun(projectId, runId) {
    const pid = Number(projectId);
    const rid = String(runId || '');
    if (!Number.isFinite(pid) || !rid) return { reverted: 0, skipped: 0 };

    const segments = await fetchProjectSegments(pid);
    let reverted = 0;
    let skipped = 0;
    const documentBlocks = getState('documentBlocks');

    await getDb().transaction('rw', getDb().segments, getDb().projects, async () => {
        for (const seg of segments) {
            const meta = normalizeAiMeta(seg.aiMeta);
            if (!meta || meta.runId !== rid) continue;

            if (!canRevertAiDraft(seg)) {
                skipped += 1;
                continue;
            }

            const updates = buildConditionalRevertUpdates(seg);
            if (!updates) {
                skipped += 1;
                continue;
            }

            await getDb().segments.update(seg.id, updates);
            if (Array.isArray(documentBlocks)) {
                writeTargetToDocumentBlocks(
                    documentBlocks,
                    seg.blockId,
                    seg.sentenceIndex,
                    updates.target,
                    { validated: false }
                );
            }
            reverted += 1;
        }

        if (reverted > 0) {
            await getDb().projects.update(pid, { lastModified: Date.now() });
        }
    });

    return { reverted, skipped };
}

/**
 * @param {number|undefined} projectId
 */
async function touchProject(projectId) {
    if (!projectId) return;
    await getDb().projects.update(projectId, { lastModified: Date.now() });
}
