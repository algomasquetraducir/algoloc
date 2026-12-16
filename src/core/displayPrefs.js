// src/core/displayPrefs.js
// User display preferences (text size) persisted in localStorage.

export const TEXT_SIZE_STORAGE_KEY = 'algoloc_text_size';

/** @typedef {'normal' | 'large'} TextSize */

/** @type {TextSize} */
export const DEFAULT_TEXT_SIZE = 'normal';

/**
 * @returns {TextSize}
 */
export function getTextSize() {
    const stored = localStorage.getItem(TEXT_SIZE_STORAGE_KEY);
    return stored === 'large' ? 'large' : 'normal';
}

/**
 * @param {TextSize} size
 */
export function setTextSize(size) {
    localStorage.setItem(TEXT_SIZE_STORAGE_KEY, size === 'large' ? 'large' : 'normal');
    applyTextSize(size);
    import('../ui/stats.js').then((module) => module.refreshStatFilenameTooltip());
}

/**
 * Applies the text-size tier to the document root.
 * @param {TextSize} [size]
 */
export function applyTextSize(size = getTextSize()) {
    document.documentElement.dataset.textSize = size === 'large' ? 'large' : 'normal';
}
