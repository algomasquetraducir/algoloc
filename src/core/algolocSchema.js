// src/core/algolocSchema.js
// .algoloc project.json schema versions — shared by export + tests.
// Reads both v3 (single-file legacy) and v4 (multi-file). Writes v3 for 1 file, v4 for 2+ files.

import JSZip from 'jszip';

export const ALGOLOC_VERSION = 3;
export const ALGOLOC_VERSION_MULTI = 4;
export const SUPPORTED_ALGOLOC_VERSIONS = [ALGOLOC_VERSION, ALGOLOC_VERSION_MULTI];

/**
 * Pure validation helper for parsed `project.json` objects (v3 single-file or v4 multi-file).
 * @param {unknown} data
 * @returns {boolean}
 */
export function isValidAlgolocSnapshot(data) {
    if (!data || typeof data !== 'object') return false;
    const version = Number(data.version);
    if (!data.project || typeof data.project !== 'object') return false;

    if (version === ALGOLOC_VERSION) {
        if (typeof data.project.format !== 'string') return false;
        if (!Array.isArray(data.segments) || !Array.isArray(data.documentBlocks)) return false;
        return true;
    }

    if (version === ALGOLOC_VERSION_MULTI) {
        if (!Array.isArray(data.files) || data.files.length === 0) return false;
        return data.files.every((file) => (
            file
            && typeof file === 'object'
            && typeof file.format === 'string'
            && typeof file.fileName === 'string'
            && Array.isArray(file.segments)
            && Array.isArray(file.documentBlocks)
        ));
    }

    return false;
}

/**
 * Verifies whether arbitrary ZIP bytes contain a genuine AlgoLoc project bundle (v3 or v4).
 * Used so `.zip` bundles re-exported by external tools (which strip `.algoloc`) open safely
 * while unrelated `.zip` archives are cleanly rejected.
 * @param {ArrayBuffer|Uint8Array} bytes
 * @returns {Promise<boolean>}
 */
export async function isValidAlgolocZipBytes(bytes) {
    if (!bytes) return false;
    try {
        const zip = await JSZip.loadAsync(bytes);
        const entry = zip.file('project.json');
        if (!entry) return false;
        const raw = await entry.async('string');
        const data = JSON.parse(raw);
        return isValidAlgolocSnapshot(data);
    } catch {
        return false;
    }
}
