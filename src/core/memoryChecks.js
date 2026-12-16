// Maintenance checks for the translation memory manager.

/**
 * Ids of later exact copies (same source and target). The earliest id stays.
 * @param {Array<{ id: number, source: string, target: string }>} entries
 * @returns {number[]}
 */
export function exactCopyIdsToDrop(entries) {
    /** @type {Map<string, Array<{ id: number }>>} */
    const groups = new Map();
    entries.forEach((entry) => {
        const key = `${String(entry.source || '').trim().toLowerCase()}\n${String(entry.target || '').trim().toLowerCase()}`;
        const group = groups.get(key) || [];
        group.push(entry);
        groups.set(key, group);
    });
    const drop = [];
    groups.forEach((group) => {
        if (group.length < 2) return;
        const sorted = [...group].sort((a, b) => a.id - b.id);
        sorted.slice(1).forEach((entry) => drop.push(entry.id));
    });
    return drop;
}

/**
 * Ids whose source is repeated, even when the target differs.
 * @param {Array<{ id: number, source: string }>} entries
 * @returns {Set<number>}
 */
export function duplicateSourceIds(entries) {
    /** @type {Map<string, number[]>} */
    const groups = new Map();
    entries.forEach((entry) => {
        const key = String(entry.source || '').trim().toLowerCase();
        if (!key) return;
        const group = groups.get(key) || [];
        group.push(entry.id);
        groups.set(key, group);
    });
    const ids = new Set();
    groups.forEach((group) => {
        if (group.length > 1) group.forEach((id) => ids.add(id));
    });
    return ids;
}

/**
 * Ids that share a source but not a target. Exact copies are not included.
 * @param {Array<{ id: number, source: string, target: string }>} entries
 * @returns {Set<number>}
 */
export function differentTranslationIds(entries) {
    /** @type {Map<string, Array<{ id: number, target: string }>>} */
    const groups = new Map();
    entries.forEach((entry) => {
        const key = String(entry.source || '').trim().toLowerCase();
        if (!key) return;
        const group = groups.get(key) || [];
        group.push(entry);
        groups.set(key, group);
    });
    const ids = new Set();
    groups.forEach((group) => {
        const targets = new Set(group.map((entry) => String(entry.target || '').trim().toLowerCase()));
        if (targets.size < 2) return;
        group.forEach((entry) => ids.add(entry.id));
    });
    return ids;
}
