// Remembers which projects have been saved as an .algoloc file, or opened from one.

const STORAGE_KEY = 'algoloc_downloaded_projects';

/** @returns {Set<string>} */
function readIds() {
    try {
        const parsed = JSON.parse(localStorage.getItem(STORAGE_KEY) || '[]');
        return new Set(Array.isArray(parsed) ? parsed.map(String) : []);
    } catch {
        return new Set();
    }
}

/**
 * @param {number|string|null|undefined} projectId
 */
export function markProjectDownloaded(projectId) {
    if (projectId == null || projectId === '') return;
    const ids = readIds();
    ids.add(String(projectId));
    localStorage.setItem(STORAGE_KEY, JSON.stringify([...ids]));
}

/**
 * @param {number|string|null|undefined} projectId
 * @returns {boolean}
 */
export function isProjectDownloaded(projectId) {
    if (projectId == null || projectId === '') return false;
    return readIds().has(String(projectId));
}

/**
 * Removes a deleted project ID from localStorage download tracking.
 * @param {number|string|null|undefined} projectId
 */
export function removeProjectDownloaded(projectId) {
    if (projectId == null || projectId === '') return;
    try {
        const ids = readIds();
        if (!ids.delete(String(projectId))) return;
        localStorage.setItem(STORAGE_KEY, JSON.stringify([...ids]));
    } catch {
        /* ignore storage errors */
    }
}
