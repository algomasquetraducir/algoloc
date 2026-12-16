// Pending source/target pair chosen on the drop-zone before a file is loaded.
// Used when the file has no language metadata (most formats except XLIFF family).

import { getDefaultLangPair } from './langDefaults.js';

/** @type {{ sourceLang: string, targetLang: string } | null} */
let pendingLoadLangPair = null;

/**
 * @returns {{ sourceLang: string, targetLang: string }}
 */
export function getPendingLoadLangPair() {
    if (pendingLoadLangPair?.sourceLang && pendingLoadLangPair?.targetLang) {
        return { ...pendingLoadLangPair };
    }
    return getDefaultLangPair();
}

/**
 * @param {{ sourceLang: string, targetLang: string }} pair
 */
export function setPendingLoadLangPair(pair) {
    const sourceLang = String(pair?.sourceLang || '').trim();
    const targetLang = String(pair?.targetLang || '').trim();
    if (!sourceLang || !targetLang) return;
    pendingLoadLangPair = { sourceLang, targetLang };
}

/** Clears the drop-zone preflight pair after a successful project commit. */
export function clearPendingLoadLangPair() {
    pendingLoadLangPair = null;
}
