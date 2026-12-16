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
