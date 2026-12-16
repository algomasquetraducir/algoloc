// src/core/resourceImport.js
// Shared TM / glossary import origin rules (pure; no Dexie).

/**
 * Main file import fills an empty Main resource. A non-empty Main is never wiped:
 * the file becomes a Reference instead. Explicit Reference stays Reference.
 *
 * @param {'Main' | 'Reference'} requestedOrigin
 * @param {number} mainCount
 * @returns {{ origin: 'Main' | 'Reference', divertedToReference: boolean }}
 */
export function resolveResourceImportOrigin(requestedOrigin, mainCount) {
    if (requestedOrigin === 'Reference') {
        return { origin: 'Reference', divertedToReference: false };
    }
    if (Number(mainCount) > 0) {
        return { origin: 'Reference', divertedToReference: true };
    }
    return { origin: 'Main', divertedToReference: false };
}

/**
 * Toast only when the import is (or became) Reference. Filling empty Main is silent:
 * the panel list is the cue.
 * @param {{ origin?: string, divertedToReference?: boolean }} options
 * @returns {boolean}
 */
export function shouldAnnounceResourceImport({ origin = 'Main', divertedToReference = false } = {}) {
    return divertedToReference === true || origin === 'Reference';
}

/**
 * @param {File | { name?: string } | null | undefined} file
 * @returns {boolean}
 */
export function isTmImportFile(file) {
    return String(file?.name || '').toLowerCase().endsWith('.tmx');
}

/**
 * @param {File | { name?: string } | null | undefined} file
 * @returns {boolean}
 */
export function isGlossaryImportFile(file) {
    const name = String(file?.name || '').toLowerCase();
    return name.endsWith('.tbx') || name.endsWith('.csv');
}
