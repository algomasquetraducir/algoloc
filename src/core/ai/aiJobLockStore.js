// Syncs AI job lock into app state so export / UI share one source of truth.

import { setState } from '../state.js';
import {
    createIdleAiJobLockState,
    isAiJobLocked,
    reduceAiJobLock
} from './aiJobState.js';

/** @type {import('./aiJobState.js').AiJobLockState} */
let lockState = createIdleAiJobLockState();

/** @type {Set<() => void>} */
const listeners = new Set();

/** @returns {import('./aiJobState.js').AiJobLockState} */
export function getAiJobLockState() {
    return lockState;
}

/** @returns {boolean} */
export function isCurrentAiJobLocked() {
    return isAiJobLocked(lockState);
}

/**
 * @param {{ type: string, [key: string]: * }} action
 * @returns {import('./aiJobState.js').AiJobLockState}
 */
export function dispatchAiJobLock(action) {
    lockState = reduceAiJobLock(lockState, action);
    try {
        setState({ aiJobLock: { ...lockState } });
    } catch {
        /* state may be unavailable in pure tests */
    }
    for (const listener of listeners) {
        try {
            listener();
        } catch {
            /* ignore listener errors */
        }
    }
    return lockState;
}

/** @param {() => void} listener */
export function subscribeAiJobLock(listener) {
    listeners.add(listener);
    return () => listeners.delete(listener);
}

/** Test / recovery helper. */
export function resetAiJobLockStore() {
    lockState = createIdleAiJobLockState();
    try {
        setState({ aiJobLock: null });
    } catch {
        /* ignore */
    }
}

/**
 * Hydrate lock from a Dexie job row (reload recovery).
 * @param {import('./aiJobStore.js').AiJobRecord|null|undefined} job
 */
export function hydrateAiJobLockFromJob(job) {
    if (!job || !['preparing', 'running', 'paused', 'blocked'].includes(job.status)) {
        resetAiJobLockStore();
        return getAiJobLockState();
    }
    lockState = {
        status: job.status,
        jobId: job.id ?? null,
        projectId: job.projectId ?? null,
        phase: job.status,
        done: Number(job.done) || 0,
        total: Number(job.total) || 0,
        blockedReasonCode: job.blockedReasonCode || null,
        waitUntil: null,
        updatedAt: job.updatedAt || Date.now()
    };
    try {
        setState({ aiJobLock: { ...lockState } });
    } catch {
        /* ignore */
    }
    return lockState;
}
