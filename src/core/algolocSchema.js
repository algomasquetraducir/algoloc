// src/core/algolocSchema.js
// .algoloc project.json schema version — shared by export + tests.

import JSZip from 'jszip';

/**
 * Current project schema. Older bundles (v1 / v2 / missing version) are not supported —
 * no migration path is required for this product stage.
 */
export const ALGOLOC_VERSION = 3;

/**
 * Verifies whether arbitrary ZIP bytes contain a genuine AlgoLoc project bundle
 * (root `project.json` matching `ALGOLOC_VERSION`, `project.format`, `segments[]`, and `documentBlocks[]`).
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
        if (!data || typeof data !== 'object') return false;
        if (Number(data.version) !== ALGOLOC_VERSION) return false;
        if (!data.project || typeof data.project !== 'object') return false;
        if (typeof data.project.format !== 'string') return false;
        if (!Array.isArray(data.segments) || !Array.isArray(data.documentBlocks)) return false;
        return true;
    } catch {
        return false;
    }
}
