// src/core/ai/aiJobState.js
// Pure job-lock reducer — UI wiring lands in Phase D.

/** @typedef {'idle'|'preparing'|'running'|'paused'|'blocked'|'completed'|'cancelled'} AiJobStatus */

/** Statuses that lock the editor (browse OK; no edits / export / per-segment AI). */
export const AI_JOB_LOCK_STATUSES = Object.freeze(['preparing', 'running', 'paused', 'blocked']);

/** Terminal statuses that release the lock. */
export const AI_JOB_TERMINAL_STATUSES = Object.freeze(['completed', 'cancelled', 'idle']);

/**
 * @typedef {object} AiJobLockState
 * @property {AiJobStatus} status
 * @property {number|null} jobId
 * @property {number|null} projectId
 * @property {string} phase
 * @property {number} done
 * @property {number} total
 * @property {string|null} blockedReasonCode
 * @property {number|null} waitUntil
 * @property {number} updatedAt
 */

/**
 * @returns {AiJobLockState}
 */
export function createIdleAiJobLockState() {
    return {
        status: 'idle',
        jobId: null,
        projectId: null,
        phase: '',
        done: 0,
        total: 0,
        blockedReasonCode: null,
        waitUntil: null,
        updatedAt: 0
    };
}

/**
 * @param {AiJobLockState|null|undefined} state
 * @returns {boolean}
 */
export function isAiJobLocked(state) {
    if (!state || !state.status) return false;
    return AI_JOB_LOCK_STATUSES.includes(state.status);
}

/**
 * Applies a job-lock transition. Unknown actions return the previous state.
 * @param {AiJobLockState} state
 * @param {{ type: string, [key: string]: * }} action
 * @returns {AiJobLockState}
 */
export function reduceAiJobLock(state, action) {
    const prev = state || createIdleAiJobLockState();
    const now = typeof action.at === 'number' ? action.at : Date.now();

    switch (action.type) {
        case 'AI_JOB_PREPARE':
            return {
                ...createIdleAiJobLockState(),
                status: 'preparing',
                jobId: action.jobId ?? null,
                projectId: action.projectId ?? null,
                phase: action.phase || 'preparing',
                total: Number(action.total) || 0,
                done: 0,
                updatedAt: now
            };
        case 'AI_JOB_START':
        case 'AI_JOB_RESUME':
            return {
                ...prev,
                status: 'running',
                jobId: action.jobId ?? prev.jobId,
                projectId: action.projectId ?? prev.projectId,
                phase: action.phase || 'running',
                blockedReasonCode: null,
                waitUntil: null,
                total: action.total !== undefined ? Number(action.total) || 0 : prev.total,
                done: action.done !== undefined ? Number(action.done) || 0 : prev.done,
                updatedAt: now
            };
        case 'AI_JOB_PROGRESS':
            if (!isAiJobLocked(prev) && prev.status !== 'running') return prev;
            return {
                ...prev,
                done: action.done !== undefined ? Number(action.done) || 0 : prev.done,
                total: action.total !== undefined ? Number(action.total) || 0 : prev.total,
                phase: action.phase || prev.phase,
                waitUntil:
                    action.waitUntil !== undefined
                        ? action.waitUntil
                        : action.phase && action.phase !== 'waiting'
                          ? null
                          : prev.waitUntil,
                updatedAt: now
            };
        case 'AI_JOB_PAUSE':
            if (prev.status !== 'running' && prev.status !== 'preparing') return prev;
            return {
                ...prev,
                status: 'paused',
                phase: action.phase || 'paused',
                waitUntil: null,
                updatedAt: now
            };
        case 'AI_JOB_BLOCK':
            if (!isAiJobLocked(prev) && prev.status !== 'running') return prev;
            return {
                ...prev,
                status: 'blocked',
                phase: action.phase || 'blocked',
                blockedReasonCode: action.reasonCode || 'unknown',
                waitUntil: null,
                updatedAt: now
            };
        case 'AI_JOB_COMPLETE':
            return {
                ...createIdleAiJobLockState(),
                status: 'completed',
                jobId: prev.jobId,
                projectId: prev.projectId,
                phase: 'completed',
                done: action.done !== undefined ? Number(action.done) || prev.done : prev.done,
                total: action.total !== undefined ? Number(action.total) || prev.total : prev.total,
                updatedAt: now
            };
        case 'AI_JOB_CANCEL':
            return {
                ...createIdleAiJobLockState(),
                status: 'cancelled',
                jobId: prev.jobId,
                projectId: prev.projectId,
                phase: 'cancelled',
                done: prev.done,
                total: prev.total,
                updatedAt: now
            };
        case 'AI_JOB_RESET':
            return createIdleAiJobLockState();
        default:
            return prev;
    }
}
