// Editor display preferences: visible whitespace in segment fields.

export const SHOW_SPACES_STORAGE_KEY = 'algoloc_show_spaces';

/**
 * @returns {boolean}
 */
export function getShowSpaces() {
    if (typeof localStorage === 'undefined') return true;
    const stored = localStorage.getItem(SHOW_SPACES_STORAGE_KEY);
    if (stored === null) return true;
    return stored === 'true';
}

/**
 * @param {boolean} show
 */
export function setShowSpaces(show) {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(SHOW_SPACES_STORAGE_KEY, show ? 'true' : 'false');
}

/**
 * Shared render options for segment source/target boxes.
 * @returns {{ showSpaces: boolean }}
 */
export function getEditorRenderOptions() {
    return {
        showSpaces: getShowSpaces()
    };
}
