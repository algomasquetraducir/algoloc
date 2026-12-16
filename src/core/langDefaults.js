// src/core/langDefaults.js
// App fallback and user-default source/target language pairs.

import { isoLanguagesData } from '../data/isoLanguages.js';

export const DEFAULT_LANG_PAIR_STORAGE_KEY = 'algoloc_default_lang_pair';

/** Hard-coded fallbacks when no user default is stored. */
export const DEFAULT_SOURCE_LANG = 'en-US';
export const DEFAULT_TARGET_LANG = 'es-ES';

/**
 * Default source/target for new projects and empty TM/glossary setup.
 * File metadata overrides these when loading a translation.
 * @returns {{ sourceLang: string, targetLang: string }}
 */
export function getDefaultLangPair() {
    try {
        const raw = localStorage.getItem(DEFAULT_LANG_PAIR_STORAGE_KEY);
        if (raw) {
            const parsed = JSON.parse(raw);
            if (parsed?.sourceLang && parsed?.targetLang) {
                return {
                    sourceLang: String(parsed.sourceLang),
                    targetLang: String(parsed.targetLang)
                };
            }
        }
    } catch {
        /* ignore corrupt storage */
    }
    return { sourceLang: DEFAULT_SOURCE_LANG, targetLang: DEFAULT_TARGET_LANG };
}

/**
 * @param {{ sourceLang: string, targetLang: string }} pair
 */
export function setDefaultLangPair({ sourceLang, targetLang }) {
    localStorage.setItem(
        DEFAULT_LANG_PAIR_STORAGE_KEY,
        JSON.stringify({ sourceLang, targetLang })
    );
}

/**
 * Coerces a select value to a known locale code.
 * @param {string|undefined} code
 * @param {string} fallback
 * @returns {string}
 */
export function normalizeLangCode(code, fallback) {
    const value = String(code || fallback);
    return isoLanguagesData.some((lang) => lang.code === value) ? value : fallback;
}
