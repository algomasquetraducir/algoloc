// Local heuristics for calm free-key / long pre-translate education.
// No claim that we can detect a free vs paid API key.

const SLOW_SEEN_KEY = 'algoloc_ai_cloud_slow_seen';
/** Empty-segment count above this on cloud is treated as high-risk for preflight. */
export const AI_CLOUD_HIGH_RISK_EMPTY = 5;

/**
 * @returns {boolean}
 */
export function hasAiCloudSlowSeen() {
    try {
        return globalThis.localStorage?.getItem(SLOW_SEEN_KEY) === '1';
    } catch {
        return false;
    }
}

/** Remember that this device hit a slow / wait pattern on cloud AI. */
export function markAiCloudSlowSeen() {
    try {
        globalThis.localStorage?.setItem(SLOW_SEEN_KEY, '1');
    } catch {
        /* private mode / blocked storage */
    }
}

/**
 * @param {{ providerClass?: string, emptyCount?: number }} input
 * @returns {boolean}
 */
export function isHighRiskCloudPretranslate(input) {
    if (input.providerClass !== 'cloud') return false;
    const count = Number(input.emptyCount) || 0;
    if (count > AI_CLOUD_HIGH_RISK_EMPTY) return true;
    return hasAiCloudSlowSeen() && count > 1;
}
