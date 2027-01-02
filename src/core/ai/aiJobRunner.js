// Pre-translate job runner: plan → stage TM/copy → AI loop → publish.

import { getState } from '../state.js';
import { getDb } from '../db.js';
import { getDefaultLangPair } from '../langDefaults.js';
import {
    getAiCredentials,
    getAiModel,
    getAiProvider,
    getAiBaseUrl,
    getAiBatchDeepReasoning,
    isAiReady
} from '../aiSettings.js';
import { getProvider, resolveProviderClass, sendChat } from './providers/registry.js';
import { buildContextPack } from './contextPack.js';
import { buildTranslationPrompt, buildBatchTranslationPrompt, isSalamandraModel } from './promptBuilder.js';
import { validateAiCandidate, buildValidationRetryHint } from './aiValidate.js';
import { getInstructionPreset } from './instructionPresets.js';
import {
    createAiRunId,
    hashForAiMeta,
    parseBatchTranslationResponse
} from './segmentTranslate.js';
import { listExactInlineTokens } from './exactInlineTokens.js';
import { getEditorTagProfile } from '../inlineTokens.js';
import { extractAiSegmentMeta } from '../contextLabel.js';
import { fetchAllTmEntries, rankTmMatches } from '../tmStore.js';
import { buildSegmentNeighbors, buildAiNeighborContext, evaluateTmContextMatch } from '../tmContext.js';
import {
    fetchAllGlossaryEntries,
    findTermsInSource,
    filterGlossaryEntriesByLangPair
} from '../glossaryStore.js';
import {
    fetchProjectSegments,
    getEntryIndexForBlockId,
    getProjectAiPreferences
} from '../projectStore.js';
import { t } from '../i18n.js';
import {
    createAiJob,
    updateAiJob,
    getAiJob,
    bulkAddAiJobItems,
    listAiJobItems,
    listAiJobItemsByStatus,
    updateAiJobItem,
    resetInFlightItemsToPending,
    findActiveAiJobForProject
} from './aiJobStore.js';
import {
    dispatchAiJobLock,
    hydrateAiJobLockFromJob,
    getAiJobLockState,
    isCurrentAiJobLocked
} from './aiJobLockStore.js';
import {
    segmentInPretranslateScope,
    tryAutoCopySource,
    pickConsensusTmTarget,
    buildDedupeKey,
    estimateEta,
    hashSegmentSource
} from './aiJobPlan.js';
import { publishStagedAiJobItems, discardUnfinishedAiJobItems } from './aiJobPublish.js';

/** Max consecutive attempts per item (includes rate-limit waits + soft retries). */
const MAX_ITEM_ATTEMPTS = 8;
/** Cap validation retries so tag/empty flukes fail cleanly after helpful hints. */
const MAX_VALIDATION_ATTEMPTS = 3;
/** Max segments & combined source characters per batch pre-translation call. */
const BATCH_MAX_ITEMS = 6;
const BATCH_DEEP_REASONING_MAX_ITEMS = 3;
const BATCH_MAX_CHARS = 2400;
/** Default wait when provider rate-limits without Retry-After. */
const DEFAULT_RATE_LIMIT_WAIT_MS = 20000;
/** Cap auto-wait so the UI does not freeze for minutes. */
const MAX_RATE_LIMIT_WAIT_MS = 90000;
/** Short backoff between soft retries (network blip / empty draft / validation). */
const SOFT_RETRY_BASE_MS = 1200;
const SOFT_RETRY_MAX_MS = 6000;

/** @type {AbortController|null} */
let runAbort = null;
/** @type {boolean} */
let pauseRequested = false;
/** True while Stop is tearing the job down, so the loop must not publish a pause. */
let stopRequested = false;
/** @type {number[]} */
let recentDurationsMs = [];
/** @type {WakeLockSentinel|null} */
let wakeLock = null;
/** @type {boolean} */
let wakeLockVisibilityWired = false;

/**
 * @param {number} ms
 * @param {AbortSignal} signal
 * @returns {Promise<void>}
 */
function sleepMs(ms, signal) {
    return new Promise((resolve, reject) => {
        if (signal.aborted) {
            reject(new DOMException('Aborted', 'AbortError'));
            return;
        }
        const timer = setTimeout(() => {
            signal.removeEventListener('abort', onAbort);
            resolve();
        }, ms);
        const onAbort = () => {
            clearTimeout(timer);
            reject(new DOMException('Aborted', 'AbortError'));
        };
        signal.addEventListener('abort', onAbort, { once: true });
    });
}

/**
 * Writes any staged items into the editor and refreshes the segment list.
 * @param {number} jobId
 */
async function flushStagedToEditor(jobId) {
    const job = await getAiJob(jobId);
    if (!job) return { published: 0 };
    const result = await publishStagedAiJobItems(jobId, {
        runId: job.runId,
        provider: job.provider,
        model: job.model,
        providerClass: job.providerClass
    });
    if (result.published > 0) {
        await refreshEditorSoft();
    }
    return result;
}

/**
 * @returns {Promise<{ ok: boolean, jobId?: number, errorKey?: string, emptyCount?: number }>}
 */
export async function startPretranslateJob() {
    if (!isAiReady()) return { ok: false, errorKey: 'ai_error_not_connected' };
    if (isCurrentAiJobLocked()) return { ok: false, errorKey: 'ai_error_job_locked' };

    const projectId = getState('currentProjectId');
    if (!projectId) return { ok: false, errorKey: 'ai_error_no_project' };

    const existing = await findActiveAiJobForProject(projectId);
    if (existing) {
        hydrateAiJobLockFromJob(existing);
        return { ok: false, errorKey: 'ai_error_job_locked', jobId: existing.id };
    }

    const project = await getDb().projects.get(projectId);
    const defaults = getDefaultLangPair();
    if (
        !project?.sourceLang ||
        !project?.targetLang ||
        project.sourceLang === project.targetLang
    ) {
        return { ok: false, errorKey: 'ai_pretranslate_lang_block' };
    }

    const segments = await fetchProjectSegments(projectId);
    const scoped = segments.filter((s) => segmentInPretranslateScope(s, { scope: 'empty' }));
    if (!scoped.length) return { ok: false, errorKey: 'ai_pretranslate_none_empty' };

    const activeFileId = getState('currentFileId');
    const providerId = getAiProvider();
    const provider = getProvider(providerId);
    const prefs = await getProjectAiPreferences(projectId);
    const runId = createAiRunId();
    const now = Date.now();

    const jobId = await createAiJob({
        projectId,
        fileId: activeFileId != null ? Number(activeFileId) : null,
        status: 'preparing',
        createdAt: now,
        updatedAt: now,
        runId,
        provider: providerId,
        model: getAiModel() || provider?.defaultModel || '',
        providerClass: resolveProviderClass(providerId, getAiBaseUrl()),
        sourceLang: project?.sourceLang || defaults.sourceLang,
        targetLang: project?.targetLang || defaults.targetLang,
        scope: 'empty',
        total: scoped.length,
        done: 0,
        failed: 0,
        skipped: 0,
        staged: 0,
        publishedAt: null,
        blockedReasonCode: null,
        settingsSnapshot: {
            stylePreset: prefs.stylePreset || 'general',
            projectInstructions: prefs.projectInstructions || '',
            requireGlossaryTerms: Boolean(prefs.requireGlossaryTerms),
            deepReasoning: providerId === 'lmstudio' && getAiBatchDeepReasoning()
        }
    });

    const items = scoped.map((seg) => ({
        jobId,
        segmentId: seg.id,
        status: /** @type {const} */ ('pending'),
        blockId: seg.blockId,
        sentenceIndex: seg.sentenceIndex,
        sourceHash: hashSegmentSource(seg.source || ''),
        stagedTarget: '',
        priorTarget: String(seg.target ?? ''),
        attempts: 0,
        errorCode: null,
        origin: 'ai',
        warnings: [],
        updatedAt: now
    }));
    await bulkAddAiJobItems(items);

    dispatchAiJobLock({
        type: 'AI_JOB_PREPARE',
        jobId,
        projectId,
        total: scoped.length,
        phase: 'preparing'
    });

    pauseRequested = false;
    stopRequested = false;
    recentDurationsMs = [];
    activeLoopPromise = runJobLoop(jobId);

    return { ok: true, jobId, emptyCount: scoped.length };
}

/**
 * Resume a paused/blocked job after reconnect.
 * @param {number} [jobId]
 */
export async function resumePretranslateJob(jobId) {
    const id = jobId || getAiJobLockState().jobId;
    if (!id) return { ok: false, errorKey: 'ai_error_no_job' };
    if (!isAiReady()) return { ok: false, errorKey: 'ai_error_not_connected' };

    await resetInFlightItemsToPending(id);
    pauseRequested = false;
    stopRequested = false;
    await updateAiJob(id, { status: 'running', blockedReasonCode: null });
    dispatchAiJobLock({ type: 'AI_JOB_RESUME', jobId: id, phase: 'running' });
    activeLoopPromise = runJobLoop(id);
    return { ok: true, jobId: id };
}

export function pausePretranslateJob() {
    pauseRequested = true;
    runAbort?.abort();
    const lock = getAiJobLockState();
    if (lock.jobId) {
        dispatchAiJobLock({ type: 'AI_JOB_PAUSE', phase: 'paused' });
        void updateAiJob(lock.jobId, { status: 'paused' });
    }
}

/**
 * Stops the job. Already-written targets stay; leftover staged items are published;
 * unfinished pending work is discarded. The confirm lives in the banner, not here.
 * If the cancel cannot be saved, the job is paused so the bar can come back.
 * @param {'publish'|'discard'} [_mode] Ignored; kept for call-site compatibility.
 */
export async function stopPretranslateJob(_mode = 'publish') {
    stopRequested = true;
    pauseRequested = true;
    runAbort?.abort();
    const lock = getAiJobLockState();
    const jobId = lock.jobId;
    if (jobId) cancelledJobIds.add(jobId);
    try {
        if (activeLoopPromise) {
            await Promise.race([
                activeLoopPromise.catch(() => {}),
                new Promise((resolve) => setTimeout(resolve, 1500))
            ]);
        }
        if (!jobId) {
            dispatchAiJobLock({ type: 'AI_JOB_RESET' });
            return { ok: true, published: 0 };
        }

        const publishedResult = await flushStagedToEditor(jobId);
        await discardUnfinishedAiJobItems(jobId);

        await updateAiJob(jobId, { status: 'cancelled' });
        dispatchAiJobLock({ type: 'AI_JOB_CANCEL' });
        await releaseWakeLock();
        await refreshEditorSoft();
        return { ok: true, published: publishedResult.published || 0 };
    } catch (error) {
        if (jobId) cancelledJobIds.delete(jobId);
        console.error('[AlgoLoc:stopPretranslateJob]', error);
        if (jobId) {
            try {
                await updateAiJob(jobId, { status: 'paused' });
            } catch (pauseError) {
                console.error('[AlgoLoc:stopPretranslateJob:pause]', pauseError);
            }
            dispatchAiJobLock({ type: 'AI_JOB_PAUSE', phase: 'paused' });
        }
        return { ok: false, errorKey: 'ai_job_stop_failed' };
    } finally {
        stopRequested = false;
        pauseRequested = false;
    }
}

/**
 * Retry only failed items on the current/last job.
 * @param {number} [jobId]
 */
export async function retryFailedPretranslateItems(jobId) {
    const id = jobId || getAiJobLockState().jobId;
    if (!id) return { ok: false, errorKey: 'ai_error_no_job' };
    if (!isAiReady()) return { ok: false, errorKey: 'ai_error_not_connected' };

    const failed = await listAiJobItemsByStatus(id, 'failed');
    if (!failed.length) return { ok: false, errorKey: 'ai_pretranslate_no_failed' };

    for (const item of failed) {
        await updateAiJobItem(item.id, { status: 'pending', errorCode: null, attempts: 0 });
    }

    // Re-count from item statuses so `done` drops when failed items return to pending
    // (otherwise retry bumps `done` again and the banner can show 8/7).
    const counts = await syncJobCountsFromItems(id);
    const job = await getAiJob(id);
    await updateAiJob(id, {
        status: 'running',
        blockedReasonCode: null
    });

    pauseRequested = false;
    dispatchAiJobLock({
        type: 'AI_JOB_RESUME',
        jobId: id,
        projectId: job?.projectId,
        total: job?.total,
        done: counts?.done ?? 0,
        phase: 'running'
    });
    void runJobLoop(id);
    return { ok: true, jobId: id, retried: failed.length };
}

/**
 * On app load: recover active job lock; reset in-flight → pending.
 */
export async function recoverAiJobOnLoad() {
    const projectId = getState('currentProjectId');
    if (!projectId) return null;
    const job = await findActiveAiJobForProject(projectId);
    if (!job) {
        hydrateAiJobLockFromJob(null);
        return null;
    }
    await resetInFlightItemsToPending(job.id);
    if (job.status === 'running' || job.status === 'preparing') {
        await updateAiJob(job.id, { status: 'paused' });
        job.status = 'paused';
    }
    hydrateAiJobLockFromJob(job);
    return job;
}

/**
 * @param {number} jobId
 */
async function runJobLoop(jobId) {
    runAbort?.abort();
    runAbort = new AbortController();
    const signal = runAbort.signal;
    batchAttemptedIds = new Set();
    retryHintsByItemId = new Map();
    validationFailuresByItemId = new Map();

    await requestWakeLock();
    dispatchAiJobLock({ type: 'AI_JOB_START', jobId, phase: 'running' });
    await updateAiJob(jobId, { status: 'running' });

    try {
        await stageNonAiItems(jobId);
        if (pauseRequested || signal.aborted) {
            await handlePauseExit(jobId);
            return;
        }

        while (!pauseRequested && !signal.aborted) {
            const pending = await listAiJobItemsByStatus(jobId, 'pending');
            if (!pending.length) break;

            pending.sort((a, b) => a.blockId - b.blockId || a.sentenceIndex - b.sentenceIndex);

            const jobForMode = await getAiJob(jobId);
            const allowBatch = jobForMode?.provider !== 'webgpu' && !isSalamandraModel(jobForMode?.model);
            const batchEligible = allowBatch
                ? pending.filter((i) => !batchAttemptedIds.has(i.id) && (i.attempts || 0) === 0)
                : [];
            if (batchEligible.length >= 2) {
                const jobSnap = jobForMode?.settingsSnapshot || {};
                const maxBatch = jobSnap.deepReasoning ? BATCH_DEEP_REASONING_MAX_ITEMS : BATCH_MAX_ITEMS;
                const batchItems = await selectBatchItems(batchEligible, maxBatch);
                if (batchItems.length >= 2) {
                    const batchResult = await processAiBatch(jobId, batchItems, signal);
                    if (batchResult.aborted || pauseRequested || signal.aborted) {
                        await handlePauseExit(jobId);
                        return;
                    }
                    if (batchResult.rateLimited) {
                        const waitMs = Math.min(
                            Math.max(Number(batchResult.retryAfterMs) || DEFAULT_RATE_LIMIT_WAIT_MS, 3000),
                            MAX_RATE_LIMIT_WAIT_MS
                        );
                        const jobDuringWait = await getAiJob(jobId);
                        dispatchAiJobLock({
                            type: 'AI_JOB_PROGRESS',
                            done: jobDuringWait?.done || 0,
                            total: jobDuringWait?.total || 0,
                            phase: 'waiting',
                            waitUntil: Date.now() + waitMs
                        });
                        try {
                            await sleepMs(waitMs, signal);
                        } catch {
                            await handlePauseExit(jobId);
                            return;
                        }
                        if (pauseRequested || signal.aborted) {
                            await handlePauseExit(jobId);
                            return;
                        }
                        dispatchAiJobLock({
                            type: 'AI_JOB_PROGRESS',
                            phase: 'running',
                            waitUntil: null
                        });
                        continue;
                    }
                    if (batchResult.blocked) {
                        await updateAiJob(jobId, {
                            status: 'blocked',
                            blockedReasonCode: batchResult.errorCode || 'auth'
                        });
                        dispatchAiJobLock({
                            type: 'AI_JOB_BLOCK',
                            reasonCode: batchResult.errorCode || 'auth',
                            phase: 'blocked'
                        });
                        await releaseWakeLock();
                        return;
                    }
                    if (batchResult.stagedCount > 0) {
                        await flushStagedToEditor(jobId);
                        try {
                            const { setAiLocalModelUnloaded, getAiLocalModelUnloaded } = await import(
                                '../aiSettings.js'
                            );
                            if (getAiLocalModelUnloaded()) setAiLocalModelUnloaded(false);
                        } catch {
                            /* settings optional in tests */
                        }
                        const job = await getAiJob(jobId);
                        dispatchAiJobLock({
                            type: 'AI_JOB_PROGRESS',
                            done: job?.done || 0,
                            total: job?.total || 0,
                            phase: 'running'
                        });
                    }
                    continue;
                }
            }

            const item = pending[0];

            const nextAttempts = (item.attempts || 0) + 1;
            if (nextAttempts > MAX_ITEM_ATTEMPTS) {
                await updateAiJobItem(item.id, {
                    status: 'failed',
                    errorCode: item.errorCode || 'rate_limit',
                    attempts: nextAttempts
                });
                await bumpJobCounts(jobId, { failed: 1, done: 1 });
                continue;
            }

            const started = Date.now();
            await updateAiJobItem(item.id, { status: 'in_flight', attempts: nextAttempts });

            const result = await processAiItem(jobId, item, signal);
            const duration = Date.now() - started;
            if (duration > 0 && result.ok) {
                recentDurationsMs.push(duration);
                if (recentDurationsMs.length > 20) recentDurationsMs.shift();
            }

            if (result.aborted || pauseRequested || signal.aborted) {
                await handlePauseExit(jobId);
                return;
            }

            if (result.rateLimited) {
                const waitMs = Math.min(
                    Math.max(Number(result.retryAfterMs) || DEFAULT_RATE_LIMIT_WAIT_MS, 3000),
                    MAX_RATE_LIMIT_WAIT_MS
                );
                await updateAiJobItem(item.id, {
                    status: 'pending',
                    errorCode: 'rate_limit'
                });
                const jobDuringWait = await getAiJob(jobId);
                dispatchAiJobLock({
                    type: 'AI_JOB_PROGRESS',
                    done: jobDuringWait?.done || 0,
                    total: jobDuringWait?.total || 0,
                    phase: 'waiting',
                    waitUntil: Date.now() + waitMs
                });
                try {
                    await sleepMs(waitMs, signal);
                } catch {
                    await handlePauseExit(jobId);
                    return;
                }
                if (pauseRequested || signal.aborted) {
                    await handlePauseExit(jobId);
                    return;
                }
                dispatchAiJobLock({
                    type: 'AI_JOB_PROGRESS',
                    phase: 'running',
                    waitUntil: null
                });
                continue;
            }

            if (result.blocked) {
                await updateAiJob(jobId, {
                    status: 'blocked',
                    blockedReasonCode: result.errorCode || 'auth'
                });
                dispatchAiJobLock({
                    type: 'AI_JOB_BLOCK',
                    reasonCode: result.errorCode || 'auth',
                    phase: 'blocked'
                });
                await releaseWakeLock();
                return;
            }

            // Transient provider / validation failures: keep pending and retry with backoff
            // until MAX_ITEM_ATTEMPTS (same budget as rate-limit waits).
            if (!result.ok && result.retryable) {
                await updateAiJobItem(item.id, {
                    status: 'pending',
                    errorCode: result.errorCode || item.errorCode || 'retry'
                });
                const waitMs = Math.min(SOFT_RETRY_BASE_MS * nextAttempts, SOFT_RETRY_MAX_MS);
                try {
                    await sleepMs(waitMs, signal);
                } catch {
                    await handlePauseExit(jobId);
                    return;
                }
                if (pauseRequested || signal.aborted) {
                    await handlePauseExit(jobId);
                    return;
                }
                continue;
            }

            if (result.ok) {
                await flushStagedToEditor(jobId);
                try {
                    const { setAiLocalModelUnloaded, getAiLocalModelUnloaded } = await import(
                        '../aiSettings.js'
                    );
                    if (getAiLocalModelUnloaded()) setAiLocalModelUnloaded(false);
                } catch {
                    /* settings optional in tests */
                }
            }

            const job = await getAiJob(jobId);
            const remaining = (await listAiJobItemsByStatus(jobId, 'pending')).length;
            const { etaMs } = estimateEta(recentDurationsMs, remaining);

            dispatchAiJobLock({
                type: 'AI_JOB_PROGRESS',
                done: job?.done || 0,
                total: job?.total || 0,
                phase: 'running'
            });
            void etaMs;
        }

        if (pauseRequested || signal.aborted) {
            await handlePauseExit(jobId);
            return;
        }

        await finishAndPublish(jobId);
    } catch (err) {
        if (err?.name === 'AbortError' || pauseRequested) {
            await handlePauseExit(jobId);
            return;
        }
        await updateAiJob(jobId, { status: 'blocked', blockedReasonCode: 'unknown' });
        dispatchAiJobLock({ type: 'AI_JOB_BLOCK', reasonCode: 'unknown', phase: 'blocked' });
        await releaseWakeLock();
    }
}

async function handlePauseExit(jobId) {
    if (stopRequested || cancelledJobIds.has(jobId)) return;
    const existing = await getAiJob(jobId);
    if (!existing || existing.status === 'cancelled' || existing.status === 'completed') return;
    await flushStagedToEditor(jobId);
    await resetInFlightItemsToPending(jobId);
    await updateAiJob(jobId, { status: 'paused' });
    dispatchAiJobLock({ type: 'AI_JOB_PAUSE', phase: 'paused' });
    await releaseWakeLock();
}

async function finishAndPublish(jobId) {
    await flushStagedToEditor(jobId);

    const job = await getAiJob(jobId);
    const counts = await syncJobCountsFromItems(jobId);

    await updateAiJob(jobId, {
        status: 'completed',
        done: counts?.done ?? 0,
        failed: counts?.failed ?? 0,
        staged: 0
    });
    dispatchAiJobLock({
        type: 'AI_JOB_COMPLETE',
        done: counts?.done ?? 0,
        total: job?.total || counts?.done || 0
    });
    await releaseWakeLock();
    await refreshEditorSoft();
}

/**
 * Stage TM consensus + auto-copy before billable AI calls.
 * @param {number} jobId
 */
async function stageNonAiItems(jobId) {
    const job = await getAiJob(jobId);
    if (!job) return;

    const projectId = job.projectId;
    const segOpts = job.fileId != null ? { fileId: job.fileId } : {};
    const [segments, project] = await Promise.all([
        fetchProjectSegments(projectId, segOpts),
        getDb().projects.get(projectId)
    ]);
    const sameActive =
        Number(projectId) === Number(getState('currentProjectId')) &&
        (job.fileId == null || Number(job.fileId) === Number(getState('currentFileId')));
    const liveBlocks = sameActive ? getState('documentBlocks') : null;
    const blocks = Array.isArray(liveBlocks) && liveBlocks.length
        ? liveBlocks
        : project?.documentBlocks;
    const byId = new Map(segments.map((s) => [s.id, s]));
    const pending = await listAiJobItemsByStatus(jobId, 'pending');
    const profile = getEditorTagProfile();
    const tmEntries = await fetchAllTmEntries();
    runnerTmCache = { jobId, entries: tmEntries };
    runnerGlossaryCache = { jobId, entries: await fetchAllGlossaryEntries() };
    const dedupeMap = new Map();

    let staged = job.staged || 0;
    let skipped = job.skipped || 0;
    let done = job.done || 0;

    for (const item of pending.sort((a, b) => a.blockId - b.blockId || a.sentenceIndex - b.sentenceIndex)) {
        const seg = byId.get(item.segmentId);
        if (!seg) {
            await updateAiJobItem(item.id, { status: 'skipped', errorCode: 'missing_segment' });
            skipped += 1;
            done += 1;
            continue;
        }

        const source = String(seg.source ?? '');
        const neighbors = buildSegmentNeighbors(segments, seg.blockId, seg.sentenceIndex, blocks);
        const tokenSignature = listExactInlineTokens(source, profile).join('\0');
        const dedupeKey = buildDedupeKey({
            source,
            tokenSignature,
            contextLabel: seg.contextLabel || '',
            prevSource: neighbors.prevSource,
            nextSource: neighbors.nextSource
        });

        if (dedupeMap.has(dedupeKey)) {
            const prior = dedupeMap.get(dedupeKey);
            await updateAiJobItem(item.id, {
                status: 'staged',
                stagedTarget: prior,
                origin: 'dedupe'
            });
            staged += 1;
            done += 1;
            continue;
        }

        const auto = tryAutoCopySource(source);
        if (auto) {
            await updateAiJobItem(item.id, {
                status: 'staged',
                stagedTarget: auto.target,
                origin: 'copy'
            });
            dedupeMap.set(dedupeKey, auto.target);
            staged += 1;
            done += 1;
            continue;
        }

        const matches = rankTmMatches(
            tmEntries,
            source,
            { sourceLang: job.sourceLang, targetLang: job.targetLang },
            { tagProfile: profile, context: neighbors }
        );
        const consensus = pickConsensusTmTarget(matches, neighbors);
        if (consensus) {
            await updateAiJobItem(item.id, {
                status: 'staged',
                stagedTarget: consensus.target,
                origin: 'tm'
            });
            dedupeMap.set(dedupeKey, consensus.target);
            staged += 1;
            done += 1;
        }
    }

    await updateAiJob(jobId, { staged, skipped, done });
    dispatchAiJobLock({
        type: 'AI_JOB_PROGRESS',
        done,
        total: job.total,
        phase: 'running'
    });

    // Stash dedupe map on runner via closure for AI path — rebuild cheaply when needed
    runnerDedupeMap = dedupeMap;

    await flushStagedToEditor(jobId);
}

/** @type {Promise<void>|null} */
let activeLoopPromise = null;
/** @type {Set<number>} */
const cancelledJobIds = new Set();
/** @type {{ jobId: number, entries: Array<object> }|null} */
let runnerTmCache = null;
/** @type {{ jobId: number, entries: Array<object> }|null} */
let runnerGlossaryCache = null;
/** @type {Map<string, string>} */
let runnerDedupeMap = new Map();
/** @type {Set<number>} */
let batchAttemptedIds = new Set();
/** @type {Map<number, string>} */
let retryHintsByItemId = new Map();
/** @type {Map<number, number>} */
let validationFailuresByItemId = new Map();

/**
 * Selects up to BATCH_MAX_ITEMS adjacent pending items within BATCH_MAX_CHARS.
 * @param {import('./aiJobStore.js').AiJobItemRecord[]} candidates
 */
async function selectBatchItems(candidates, maxItems = BATCH_MAX_ITEMS) {
    const selected = [];
    let chars = 0;
    for (const item of candidates) {
        if (selected.length >= maxItems) break;
        const seg = await getDb().segments.get(item.segmentId);
        const len = String(seg?.source || '').length;
        if (selected.length > 0 && chars + len > BATCH_MAX_CHARS) break;
        selected.push(item);
        chars += len;
    }
    return selected;
}

/**
 * Translates a small batch of segments in one AI call, validating each result independently.
 * Any missing or invalid items fall back to single-segment mode on the next loop pass.
 * @param {number} jobId
 * @param {import('./aiJobStore.js').AiJobItemRecord[]} batchItems
 * @param {AbortSignal} signal
 */
async function processAiBatch(jobId, batchItems, signal) {
    const job = await getAiJob(jobId);
    if (!job || batchItems.length < 2) return { stagedCount: 0 };

    const profile = getEditorTagProfile();
    const segOpts = job.fileId != null ? { fileId: job.fileId } : {};
    const [segments, tmEntries, glossaryEntries, project] = await Promise.all([
        fetchProjectSegments(job.projectId, segOpts),
        runnerTmCache?.jobId === jobId ? runnerTmCache.entries : fetchAllTmEntries(),
        runnerGlossaryCache?.jobId === jobId ? runnerGlossaryCache.entries : fetchAllGlossaryEntries(),
        getDb().projects.get(job.projectId)
    ]);
    runnerTmCache = { jobId, entries: tmEntries };
    runnerGlossaryCache = { jobId, entries: glossaryEntries };
    const sameActive =
        Number(job.projectId) === Number(getState('currentProjectId')) &&
        (job.fileId == null || Number(job.fileId) === Number(getState('currentFileId')));
    const liveBlocks = sameActive ? getState('documentBlocks') : null;
    const blocks = Array.isArray(liveBlocks) && liveBlocks.length
        ? liveBlocks
        : project?.documentBlocks;
    const glossaryFiltered = filterGlossaryEntriesByLangPair(glossaryEntries, {
        sourceLang: job.sourceLang,
        targetLang: job.targetLang
    });

    const entries = [];
    const glossaryMap = new Map();
    const tmMap = new Map();
    for (const item of batchItems) {
        batchAttemptedIds.add(item.id);
        const seg = await getDb().segments.get(item.segmentId);
        if (!seg) continue;
        const source = String(seg.source ?? '');
        const neighborsCtx = buildSegmentNeighbors(segments, seg.blockId, seg.sentenceIndex, blocks);
        const entryIndex = Array.isArray(blocks) ? getEntryIndexForBlockId(blocks, seg.blockId) : -1;
        const block = entryIndex >= 0 ? blocks[entryIndex] : null;
        const meta = extractAiSegmentMeta(block, seg.contextLabel || '');
        entries.push({ item, seg, source, neighborsCtx, meta });

        const { found } = findTermsInSource(glossaryFiltered, source, {
            sourceLang: job.sourceLang
        });
        for (const g of found) {
            if (!glossaryMap.has(g.term)) {
                glossaryMap.set(g.term, {
                    term: g.term,
                    target: g.target || '',
                    definition: g.definition || '',
                    notes: g.notes || ''
                });
            }
        }
        const ranked = rankTmMatches(
            tmEntries,
            source,
            { sourceLang: job.sourceLang, targetLang: job.targetLang },
            { tagProfile: profile, context: neighborsCtx }
        )
            .filter((m) => !evaluateTmContextMatch(m, neighborsCtx, m.score).caution)
            .slice(0, 2);
        for (const m of ranked) {
            if (!tmMap.has(m.source)) {
                tmMap.set(m.source, { source: m.source, target: m.target, score: m.score });
            }
        }
    }

    if (entries.length < 2) return { stagedCount: 0 };

    for (const entry of entries) {
        await updateAiJobItem(entry.item.id, { status: 'in_flight', attempts: 1 });
    }

    const snap = job.settingsSnapshot || {};
    const preset = getInstructionPreset(snap.stylePreset);
    const built = buildBatchTranslationPrompt({
        items: entries.map((e) => ({ id: String(e.item.id), source: e.source, meta: e.meta })),
        sourceLang: job.sourceLang,
        targetLang: job.targetLang,
        profile,
        presetInstruction: preset ? t(preset.instructionKey) : '',
        projectInstructions: snap.projectInstructions || '',
        glossaryHits: [...glossaryMap.values()].slice(0, 12),
        tmMatches: [...tmMap.values()].slice(0, 4)
    });

    const started = Date.now();
    let responseText = '';
    try {
        const response = await sendChat(job.provider, getAiCredentials(job.provider), {
            messages: built.messages,
            model: job.model,
            temperature: 0.2,
            allowReasoning: Boolean(snap.deepReasoning),
            signal
        });
        responseText = String(response?.text ?? '');
    } catch (err) {
        const aborted = err?.name === 'AbortError' || signal.aborted;
        const code = err?.code || 'unknown';
        const resetStatus = {
            status: 'pending',
            attempts: 0,
            errorCode: aborted ? null : code
        };
        for (const entry of entries) {
            await updateAiJobItem(entry.item.id, resetStatus);
            if (aborted || code === 'rate_limit') {
                batchAttemptedIds.delete(entry.item.id);
            }
        }
        if (aborted) return { aborted: true, stagedCount: 0 };
        if (code === 'rate_limit') {
            return {
                rateLimited: true,
                retryAfterMs: err?.retryAfterMs || DEFAULT_RATE_LIMIT_WAIT_MS,
                stagedCount: 0
            };
        }
        if (code === 'auth' || code === 'billing' || code === 'network' || code === 'cors') {
            return { blocked: true, errorCode: code, stagedCount: 0 };
        }
        return { stagedCount: 0 };
    }

    const parsed = parseBatchTranslationResponse(
        responseText,
        entries.map((e) => String(e.item.id))
    );

    let stagedCount = 0;
    for (const entry of entries) {
        const { item, seg, source, neighborsCtx } = entry;
        const rawCandidate = parsed?.get(String(item.id));
        if (typeof rawCandidate !== 'string') {
            await updateAiJobItem(item.id, {
                status: 'pending',
                attempts: 0,
                errorCode: 'batch_miss'
            });
            continue;
        }

        const itemMap = built.itemMaps.get(String(item.id));
        const validated = validateAiCandidate({
            source,
            candidate: rawCandidate,
            placeholderMap: itemMap,
            profile,
            projectInstructions: snap.projectInstructions || ''
        });
        if (!validated.ok) {
            const hint = buildValidationRetryHint(itemMap, validated.issues);
            if (hint) retryHintsByItemId.set(item.id, hint);
            await updateAiJobItem(item.id, {
                status: 'pending',
                attempts: 0,
                errorCode: validated.issues[0]?.code || 'validation'
            });
            continue;
        }

        const warnings = validated.issues.filter((i) => i.severity === 'warning').map((i) => i.code);
        await updateAiJobItem(item.id, {
            status: 'staged',
            stagedTarget: validated.text,
            origin: 'ai',
            warnings
        });
        const tokenSignature = listExactInlineTokens(source, profile).join('\0');
        const dedupeKey = buildDedupeKey({
            source,
            tokenSignature,
            contextLabel: seg.contextLabel || '',
            prevSource: neighborsCtx.prevSource,
            nextSource: neighborsCtx.nextSource
        });
        runnerDedupeMap.set(dedupeKey, validated.text);
        stagedCount += 1;
    }

    const duration = Date.now() - started;
    if (duration > 0 && stagedCount > 0) {
        const perItem = Math.max(1, Math.round(duration / stagedCount));
        for (let i = 0; i < stagedCount; i++) {
            recentDurationsMs.push(perItem);
            if (recentDurationsMs.length > 20) recentDurationsMs.shift();
        }
    }

    await syncJobCountsFromItems(jobId);
    return { stagedCount };
}

/**
 * @param {number} jobId
 * @param {import('./aiJobStore.js').AiJobItemRecord} item
 * @param {AbortSignal} signal
 */
async function processAiItem(jobId, item, signal) {
    const job = await getAiJob(jobId);
    if (!job) return { ok: false };

    const seg = await getDb().segments.get(item.segmentId);
    if (!seg) {
        await updateAiJobItem(item.id, { status: 'failed', errorCode: 'missing_segment' });
        await bumpJobCounts(jobId, { failed: 1, done: 1 });
        return { ok: false };
    }

    const source = String(seg.source ?? '');
    const profile = getEditorTagProfile();
    const segOpts = job.fileId != null ? { fileId: job.fileId } : {};
    const segments = await fetchProjectSegments(job.projectId, segOpts);
    const sameActive =
        Number(job.projectId) === Number(getState('currentProjectId')) &&
        (job.fileId == null || Number(job.fileId) === Number(getState('currentFileId')));
    const liveBlocks = sameActive ? getState('documentBlocks') : null;
    const blocks = Array.isArray(liveBlocks) && liveBlocks.length
        ? liveBlocks
        : (await getDb().projects.get(job.projectId))?.documentBlocks;
    const neighborsCtx = buildSegmentNeighbors(segments, seg.blockId, seg.sentenceIndex, blocks);
    const neighbors = buildAiNeighborContext(segments, seg.blockId, seg.sentenceIndex, 2);

    const [tmEntries, glossaryEntries] = await Promise.all([
        runnerTmCache?.jobId === jobId ? runnerTmCache.entries : fetchAllTmEntries(),
        runnerGlossaryCache?.jobId === jobId ? runnerGlossaryCache.entries : fetchAllGlossaryEntries()
    ]);
    runnerTmCache = { jobId, entries: tmEntries };
    runnerGlossaryCache = { jobId, entries: glossaryEntries };
    const tmMatches = rankTmMatches(
        tmEntries,
        source,
        { sourceLang: job.sourceLang, targetLang: job.targetLang },
        { tagProfile: profile, context: neighborsCtx }
    )
        .filter((m) => !evaluateTmContextMatch(m, neighborsCtx, m.score).caution)
        .slice(0, 3)
        .map((m) => ({ source: m.source, target: m.target, score: m.score }));

    const glossaryFiltered = filterGlossaryEntriesByLangPair(glossaryEntries, {
        sourceLang: job.sourceLang,
        targetLang: job.targetLang
    });
    const { found } = findTermsInSource(glossaryFiltered, source, {
        sourceLang: job.sourceLang
    });
    const glossaryHits = found.map((e) => ({
        term: e.term,
        target: e.target || '',
        definition: e.definition || '',
        notes: e.notes || ''
    }));

    const snap = job.settingsSnapshot || {};
    const preset = getInstructionPreset(snap.stylePreset);
    const entryIndex = Array.isArray(blocks) ? getEntryIndexForBlockId(blocks, seg.blockId) : -1;
    const block = entryIndex >= 0 ? blocks[entryIndex] : null;
    const segmentMeta = extractAiSegmentMeta(block, seg.contextLabel || '');

    const pack = buildContextPack({
        source,
        segmentId: String(item.segmentId),
        segmentMeta,
        neighbors,
        tmMatches,
        glossaryHits,
        projectInstructions: snap.projectInstructions || '',
        presetInstruction: preset ? t(preset.instructionKey) : ''
    });

    const valFailsBefore = validationFailuresByItemId.get(item.id) || 0;
    const built = buildTranslationPrompt({
        pack,
        sourceLang: job.sourceLang,
        targetLang: job.targetLang,
        model: job.model,
        mode: 'translate',
        profile,
        requireGlossaryTerms: Boolean(snap.requireGlossaryTerms),
        retryHint: retryHintsByItemId.get(item.id) || '',
        tagStyle: valFailsBefore >= 1 ? 'literal' : 'auto'
    });

    let responseText = '';
    const retryTemp = [0.2, 0.45, 0.65][Math.min(valFailsBefore, 2)];
    try {
        const allowReasoning = job.provider === 'lmstudio' && Boolean(snap.deepReasoning);
        const response = await sendChat(job.provider, getAiCredentials(job.provider), {
            messages: built.messages,
            model: job.model,
            temperature: retryTemp,
            allowReasoning,
            signal
        });
        responseText = String(response?.text ?? '');
    } catch (err) {
        if (err?.name === 'AbortError' || signal.aborted) {
            await updateAiJobItem(item.id, { status: 'pending' });
            return { ok: false, aborted: true };
        }
        const code = err?.code || 'unknown';
        if (code === 'rate_limit') {
            await updateAiJobItem(item.id, { status: 'pending', errorCode: 'rate_limit' });
            return {
                ok: false,
                rateLimited: true,
                retryAfterMs: err?.retryAfterMs || DEFAULT_RATE_LIMIT_WAIT_MS
            };
        }
        if (code === 'auth' || code === 'billing' || code === 'quota' || code === 'device_lost' || code === 'network' || code === 'cors') {
            await updateAiJobItem(item.id, { status: 'pending', errorCode: code });
            return { ok: false, blocked: true, errorCode: code };
        }
        // Permanent client/provider errors (e.g. bad request) fail immediately;
        // everything else soft-retries in the job loop.
        if (err?.retryable === false) {
            await updateAiJobItem(item.id, { status: 'failed', errorCode: code });
            await bumpJobCounts(jobId, { failed: 1, done: 1 });
            return { ok: false, errorCode: code };
        }
        await updateAiJobItem(item.id, { status: 'pending', errorCode: code });
        return { ok: false, retryable: true, errorCode: code };
    }

    const validated = validateAiCandidate({
        source,
        candidate: responseText,
        placeholderMap: built.placeholderMap,
        profile,
        projectInstructions: snap.projectInstructions || ''
    });

    if (!validated.ok) {
        const code = validated.issues[0]?.code || 'validation';
        const valFails = (validationFailuresByItemId.get(item.id) || 0) + 1;
        validationFailuresByItemId.set(item.id, valFails);
        if (valFails >= MAX_VALIDATION_ATTEMPTS) {
            retryHintsByItemId.delete(item.id);
            validationFailuresByItemId.delete(item.id);
            await updateAiJobItem(item.id, {
                status: 'failed',
                errorCode: code,
                warnings: validated.issues.map((i) => i.code)
            });
            await bumpJobCounts(jobId, { failed: 1, done: 1 });
            return { ok: false, errorCode: code };
        }
        const errorCodes = validated.issues.filter((i) => i.severity === 'error').map((i) => i.code);
        console.debug('[AlgoLoc AI] job item rejected', {
            itemId: item.id,
            valFails,
            tagStyle: built.tagStyle,
            codes: errorCodes
        });
        const useLiteralHint = built.sourceTokens.length > 0;
        const hint = buildValidationRetryHint(
            useLiteralHint ? null : built.placeholderMap,
            validated.issues,
            {
                sourceTokens: built.sourceTokens,
                tagStyle: useLiteralHint ? 'literal' : built.tagStyle
            }
        );
        if (hint) retryHintsByItemId.set(item.id, hint);
        // Empty / echo / tag glitches get bounded soft-retries with explicit guidance.
        await updateAiJobItem(item.id, {
            status: 'pending',
            errorCode: code,
            warnings: validated.issues.map((i) => i.code)
        });
        return { ok: false, retryable: true, errorCode: code };
    }

    retryHintsByItemId.delete(item.id);
    validationFailuresByItemId.delete(item.id);

    const warnings = validated.issues.filter((i) => i.severity === 'warning').map((i) => i.code);
    await updateAiJobItem(item.id, {
        status: 'staged',
        stagedTarget: validated.text,
        origin: 'ai',
        warnings
    });

    const tokenSignature = listExactInlineTokens(source, profile).join('\0');
    const dedupeKey = buildDedupeKey({
        source,
        tokenSignature,
        contextLabel: seg.contextLabel || '',
        prevSource: neighborsCtx.prevSource,
        nextSource: neighborsCtx.nextSource
    });
    runnerDedupeMap.set(dedupeKey, validated.text);

    await bumpJobCounts(jobId, { staged: 1, done: 1 });
    return { ok: true };
}

/**
 * Derive job counters from item statuses so increments never drift
 * (especially across retry-failed, which re-queues previously "done" failures).
 * @param {number} jobId
 * @returns {Promise<{ done: number, total: number, failed: number, staged: number, skipped: number }|null>}
 */
async function syncJobCountsFromItems(jobId) {
    const job = await getAiJob(jobId);
    if (!job) return null;
    const items = await listAiJobItems(jobId);
    const failed = items.filter((i) => i.status === 'failed').length;
    const staged = items.filter((i) => i.status === 'staged').length;
    const skipped = items.filter((i) => i.status === 'skipped').length;
    // Processed = anything no longer waiting to run (includes failures).
    const done = items.filter((i) => !['pending', 'in_flight'].includes(i.status)).length;
    const total = Number(job.total) || items.length;
    const cappedDone = Math.min(total, done);
    await updateAiJob(jobId, {
        failed,
        staged,
        skipped,
        done: cappedDone
    });
    return { done: cappedDone, total, failed, staged, skipped };
}

/** @param {number} jobId @param {object} [_delta] Ignored; counts are recounted from items. */
async function bumpJobCounts(jobId, _delta) {
    await syncJobCountsFromItems(jobId);
}

async function refreshEditorSoft() {
    try {
        const { renderSegments } = await import('../../ui/editor.js');
        await renderSegments();
        const { updateStatsDisplay } = await import('../../ui/stats.js');
        updateStatsDisplay();
        const { applyEditorFilters } = await import('../../ui/editorFilter.js');
        applyEditorFilters();
        const { refreshAiJobLockUi } = await import('../../ui/aiJobLockUi.js');
        void refreshAiJobLockUi();
    } catch {
        /* UI may not be mounted in tests */
    }
}

async function requestWakeLock() {
    wireWakeLockVisibility();
    try {
        if (typeof navigator !== 'undefined' && navigator.wakeLock?.request) {
            wakeLock = await navigator.wakeLock.request('screen');
        }
    } catch {
        wakeLock = null;
    }
}

/** Re-acquire screen wake lock when the tab becomes visible again (browsers release it on hide). */
function wireWakeLockVisibility() {
    if (wakeLockVisibilityWired || typeof document === 'undefined') return;
    wakeLockVisibilityWired = true;
    document.addEventListener('visibilitychange', () => {
        if (document.visibilityState !== 'visible') return;
        const lock = getAiJobLockState();
        if (lock.status === 'running' || lock.status === 'preparing') {
            void requestWakeLock();
        }
    });
}

async function releaseWakeLock() {
    try {
        await wakeLock?.release();
    } catch {
        /* ignore */
    }
    wakeLock = null;
}

/**
 * Progress snapshot for AI panel / banner.
 * @returns {Promise<object|null>}
 */
export async function getPretranslateProgressSnapshot() {
    const lock = getAiJobLockState();
    if (!lock.jobId) {
        if (lock.status === 'completed' || lock.status === 'cancelled') {
            return { ...lock, etaMs: null, failed: 0, staged: 0, drafted: 0 };
        }
        return null;
    }
    const job = await getAiJob(lock.jobId);
    if (!job) return { ...lock };
    const pending = (await listAiJobItemsByStatus(job.id, 'pending')).length;
    const { etaMs, avgMs } = estimateEta(recentDurationsMs, pending);
    // Drafted = successful targets (still staged or already published to the editor).
    // Do not use job.staged alone: live flush sets staged→published and zeros job.staged.
    const items = await listAiJobItems(job.id);
    const drafted = items.filter(
        (i) => i.status === 'staged' || i.status === 'published'
    ).length;
    const failed = items.filter((i) => i.status === 'failed').length;
    return {
        ...lock,
        status: job.status,
        done: job.done,
        total: job.total,
        failed,
        staged: job.staged,
        drafted,
        skipped: job.skipped,
        provider: job.provider,
        model: job.model,
        providerClass: job.providerClass,
        sourceLang: job.sourceLang,
        targetLang: job.targetLang,
        runId: job.runId || null,
        etaMs,
        avgMs,
        blockedReasonCode: job.blockedReasonCode,
        phase: lock.phase || job.status
    };
}

export { estimateEta, hashForAiMeta };
