// src/core/localePrefs.js
// Persists the active UI language choice and any user-loaded custom language catalog.

export const UI_LANGUAGE_STORAGE_KEY = 'algoloc_ui_language';
export const CUSTOM_LOCALE_STORAGE_KEY = 'algoloc_custom_locale';
export const CUSTOM_LOCALE_ID = 'custom';

/**
 * Reads the persisted UI language id (e.g. 'en', 'es', 'custom').
 * @returns {string}
 */
export function getSavedUiLanguage() {
    try {
        return localStorage.getItem(UI_LANGUAGE_STORAGE_KEY) || '';
    } catch {
        return '';
    }
}

/**
 * Persists the active UI language id.
 * @param {string} langId
 */
export function saveUiLanguage(langId) {
    try {
        if (langId) {
            localStorage.setItem(UI_LANGUAGE_STORAGE_KEY, String(langId));
        }
    } catch {
        // Ignore storage errors in restricted contexts or tests without localStorage.
    }
}

/**
 * Reads a previously loaded custom language catalog from localStorage.
 * @returns {object|null}
 */
export function loadSavedCustomLocale() {
    try {
        const raw = localStorage.getItem(CUSTOM_LOCALE_STORAGE_KEY);
        if (!raw) return null;
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object') return null;
        if (!parsed.messages || typeof parsed.messages !== 'object') return null;
        return parsed;
    } catch {
        return null;
    }
}

/**
 * Saves a custom language catalog to localStorage.
 * @param {object} catalog
 * @returns {boolean} False if browser storage quota prevented saving.
 */
export function saveCustomLocale(catalog) {
    try {
        localStorage.setItem(CUSTOM_LOCALE_STORAGE_KEY, JSON.stringify(catalog));
        return true;
    } catch {
        return false;
    }
}

/**
 * Clears any saved custom language catalog from localStorage.
 */
export function removeSavedCustomLocale() {
    try {
        localStorage.removeItem(CUSTOM_LOCALE_STORAGE_KEY);
    } catch {
        // Ignore storage errors.
    }
}
