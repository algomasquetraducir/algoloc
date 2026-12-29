// src/core/autoPropagation.js
// Plans identical-source propagation after segment validation (pure logic).

import { normalizeTmContextKey } from './tmContext.js';

/**
 * @param {number|string} blockId
 * @param {number|string} sentenceIndex
 * @returns {string}
 */
export function buildSegmentKey(blockId, sentenceIndex) {
    return `${blockId}-${sentenceIndex}`;
}

/**
 * Counts how many segments share each source string (for repeat indicators).
 *
 * @param {Array<{ sourcePlain?: string, source?: string }>} segments
 * @returns {Map<string, number>}
 */
export function buildSourceRepeatCounts(segments) {
    const counts = new Map();

    for (const segment of segments) {
        const sourcePlain = segment.sourcePlain ?? segment.source ?? '';
        if (!sourcePlain) continue;
        counts.set(sourcePlain, (counts.get(sourcePlain) || 0) + 1);
    }

    return counts;
}

/**
 * True when a repeat group has at least two rows and every target is the same
 * non-empty text (trimmed), i.e. a manual propagate would change nothing.
 *
 * @param {string[]} targets
 * @returns {boolean}
 */
export function isRepeatGroupInSync(targets) {
    if (!Array.isArray(targets) || targets.length < 2) return false;
    const first = String(targets[0] ?? '').trim();
    if (!first) return false;
    return targets.every((target) => String(target ?? '').trim() === first);
}

/**
 * Source strings whose repeat group is fully in sync (see isRepeatGroupInSync).
 *
 * @param {Array<{ sourcePlain?: string, source?: string, targetPlain?: string, target?: string }>} segments
 * @returns {Set<string>}
 */
export function buildSyncedRepeatSources(segments) {
    /** @type {Map<string, string[]>} */
    const groups = new Map();
    for (const segment of segments) {
        const sourcePlain = segment.sourcePlain ?? segment.source ?? '';
        if (!sourcePlain) continue;
        const targets = groups.get(sourcePlain) || [];
        targets.push(segment.targetPlain ?? segment.target ?? '');
        groups.set(sourcePlain, targets);
    }

    const synced = new Set();
    for (const [sourcePlain, targets] of groups) {
        if (isRepeatGroupInSync(targets)) synced.add(sourcePlain);
    }
    return synced;
}

/**
 * Keys of segments that currently have at least one linked child
 * (`propagatedFrom` pointing at them). Used so the source row can show
 * the same lime propagate icon as its children.
 *
 * @param {Array<{ key?: string, blockId?: number|string, sentenceIndex?: number|string, propagatedFrom?: string }>} segments
 * @returns {Set<string>}
 */
export function buildLinkedFamilySourceKeys(segments) {
    const keys = new Set();
    for (const segment of segments) {
        const from = String(segment.propagatedFrom || '').trim();
        if (from) keys.add(from);
    }
    return keys;
}

/**
 * Plans propagation to identical-source siblings.
 * Connected siblings (propagatedFrom === sourceKey) stay linked until propagationLocked.
 *
 * @param {Array<{ key: string, sourcePlain: string, targetPlain: string, validated?: boolean, propagationLocked?: boolean, propagatedFrom?: string, contextKey?: string }>} segments
 * @param {string} sourcePlain
 * @param {string} sourceKey - source segment key (excluded)
 * @param {string} translationText - target to propagate
 * @param {{ includeLocked?: boolean, includeValidated?: boolean, familyKey?: string, guardContextKey?: boolean, sourceContextKey?: string }} [options]
 * @returns {{ emptyKeys: string[], connectedKeys: string[], populated: Array<{ key: string, targetPlain: string }>, lockedPopulated: Array<{ key: string, targetPlain: string }> }}
 */
export function planAutoPropagation(segments, sourcePlain, sourceKey, translationText, options = {}) {
    const emptyKeys = [];
    const connectedKeys = [];
    const populated = [];
    const lockedPopulated = [];
    const includeLocked = Boolean(options.includeLocked);
    const includeValidated = Boolean(options.includeValidated);
    const familyKey = String(options.familyKey ?? '');
    const guardContextKey = Boolean(options.guardContextKey);
    const sourceContextKey = normalizeTmContextKey(options.sourceContextKey);
    const normalizedTranslation = String(translationText ?? '').trim();

    if (!String(sourcePlain ?? '').trim() || !normalizedTranslation) {
        return { emptyKeys, connectedKeys, populated, lockedPopulated };
    }

    for (const segment of segments) {
        if (segment.key === sourceKey) continue;
        if (segment.sourcePlain !== sourcePlain) continue;

        const isValidated = Boolean(segment.validated);
        const isLocked = Boolean(segment.propagationLocked);
        // familyKey is the chain head when a linked child is validated.
        // That head has no propagatedFrom of its own, but it is still in the chain.
        const isConnected = segment.propagatedFrom === sourceKey
            || (familyKey !== '' && (segment.propagatedFrom === familyKey || segment.key === familyKey));

        // Option A: do not auto-propagate across different non-empty context keys
        // (e.g. menu.open vs status.open). Generic labels normalize to '' and stay unaffected.
        if (guardContextKey && sourceContextKey && !isConnected) {
            const siblingContextKey = normalizeTmContextKey(segment.contextKey);
            if (siblingContextKey && siblingContextKey !== sourceContextKey) {
                continue;
            }
        }

        if (isLocked) {
            if (includeLocked) {
                const existingTarget = String(segment.targetPlain ?? '').trim();
                if (!existingTarget) {
                    emptyKeys.push(segment.key);
                } else if (existingTarget !== normalizedTranslation) {
                    lockedPopulated.push({ key: segment.key, targetPlain: segment.targetPlain });
                }
            }
            continue;
        }

        if (isValidated && !includeValidated && !isConnected) continue;

        const existingTarget = String(segment.targetPlain ?? '').trim();
        if (existingTarget === normalizedTranslation) continue;

        if (!existingTarget) {
            emptyKeys.push(segment.key);
            continue;
        }

        if (isConnected) {
            connectedKeys.push(segment.key);
            continue;
        }

        populated.push({ key: segment.key, targetPlain: segment.targetPlain });
    }

    return { emptyKeys, connectedKeys, populated, lockedPopulated };
}
