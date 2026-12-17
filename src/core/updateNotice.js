// Detects when a returning user opens AlgoLoc after an app version update.

export const LAST_SEEN_VERSION_KEY = 'algoloc_last_seen_version';

/** @type {string} */
export const APP_VERSION =
    typeof __ALGOLOC_APP_VERSION__ !== 'undefined' ? String(__ALGOLOC_APP_VERSION__).trim() : '';

/**
 * Checks whether the browser already has prior AlgoLoc/Locversia settings in storage.
 * @param {Storage | { length?: number, key?: (index: number) => string | null } | null | undefined} storage
 * @returns {boolean}
 */
export function hasPriorAppState(storage) {
    if (!storage) return false;
    try {
        if (typeof storage.length === 'number' && typeof storage.key === 'function') {
            for (let i = 0; i < storage.length; i++) {
                const key = storage.key(i);
                if (!key || key === LAST_SEEN_VERSION_KEY) continue;
                if (key.startsWith('algoloc_') || key.startsWith('locversia_')) return true;
            }
            return false;
        }
        return Object.keys(storage).some(
            (key) => key !== LAST_SEEN_VERSION_KEY && (key.startsWith('algoloc_') || key.startsWith('locversia_'))
        );
    } catch {
        return false;
    }
}

/**
 * Determines whether to display the quiet update dot for the current version.
 * First-time visitors get the current version saved silently with no indicator.
 *
 * @param {string} [currentVersion]
 * @param {Storage | null | undefined} [storage]
 * @returns {{ hasUpdate: boolean, currentVersion: string, previousVersion: string }}
 */
export function resolveUpdateNoticeState(
    currentVersion = APP_VERSION,
    storage = typeof localStorage !== 'undefined' ? localStorage : null
) {
    const cleanCurrent = String(currentVersion || '').trim();
    if (!cleanCurrent || !storage || typeof storage.getItem !== 'function') {
        return { hasUpdate: false, currentVersion: cleanCurrent, previousVersion: '' };
    }

    let stored = '';
    try {
        stored = String(storage.getItem(LAST_SEEN_VERSION_KEY) || '').trim();
    } catch {
        return { hasUpdate: false, currentVersion: cleanCurrent, previousVersion: '' };
    }

    if (stored) {
        return {
            hasUpdate: stored !== cleanCurrent,
            currentVersion: cleanCurrent,
            previousVersion: stored
        };
    }

    if (hasPriorAppState(storage)) {
        return { hasUpdate: true, currentVersion: cleanCurrent, previousVersion: '' };
    }

    try {
        storage.setItem?.(LAST_SEEN_VERSION_KEY, cleanCurrent);
    } catch {
        /* ignore storage quota/security errors */
    }
    return { hasUpdate: false, currentVersion: cleanCurrent, previousVersion: '' };
}

/**
 * Records that the user has seen the changelog for the current version.
 * @param {string} [currentVersion]
 * @param {Storage | null | undefined} [storage]
 */
export function markVersionSeen(
    currentVersion = APP_VERSION,
    storage = typeof localStorage !== 'undefined' ? localStorage : null
) {
    const cleanCurrent = String(currentVersion || '').trim();
    if (!cleanCurrent || !storage || typeof storage.setItem !== 'function') return;
    try {
        storage.setItem(LAST_SEEN_VERSION_KEY, cleanCurrent);
    } catch {
        /* ignore storage quota/security errors */
    }
}
