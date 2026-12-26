// src/core/tmContext.js
// Pure helpers for 101% TM context (previous + next segment source text).

/**
 * Finds the flat index of a segment in document order (blockId, then sentenceIndex).
 * @param {Array<object>} segments
 * @param {number} blockId
 * @param {number} sentenceIndex
 * @returns {number} Index or -1 when not found
 */
export function findSegmentIndex(segments, blockId, sentenceIndex) {
    if (!Array.isArray(segments)) return -1;
    return segments.findIndex(
        (seg) => seg.blockId === blockId && seg.sentenceIndex === sentenceIndex
    );
}

/**
 * Returns neighbor source text for TM context matching (empty string at document edges).
 * @param {Array<object>} segments — sorted by blockId, then sentenceIndex
 * @param {number} blockId
 * @param {number} sentenceIndex
 * @returns {{ prevSource: string, nextSource: string }}
 */
export function buildSegmentNeighbors(segments, blockId, sentenceIndex) {
    const idx = findSegmentIndex(segments, blockId, sentenceIndex);
    if (idx < 0) {
        return { prevSource: '', nextSource: '' };
    }

    const prevSource = idx > 0 ? String(segments[idx - 1].source ?? '') : '';
    const nextSource =
        idx < segments.length - 1 ? String(segments[idx + 1].source ?? '') : '';

    return { prevSource, nextSource };
}

/**
 * Returns up to `radius` preceding and following segments ordered by proximity
 * (distance 1 first, then distance 2) so contextPack drops farther lines first under budget.
 * Preceding segments include their existing translation when present for tone/pronoun continuity.
 * @param {Array<object>} segments — sorted by blockId, then sentenceIndex
 * @param {number} blockId
 * @param {number} sentenceIndex
 * @param {number} [radius=2]
 * @returns {Array<{ role: 'prev'|'next', distance: number, source: string, target?: string }>}
 */
export function buildAiNeighborContext(segments, blockId, sentenceIndex, radius = 2) {
    const idx = findSegmentIndex(segments, blockId, sentenceIndex);
    if (idx < 0 || !Array.isArray(segments)) return [];

    /** @type {Array<{ role: 'prev'|'next', distance: number, source: string, target?: string }>} */
    const neighbors = [];
    const maxDist = Math.max(0, Math.floor(Number(radius) || 0));

    for (let d = 1; d <= maxDist; d += 1) {
        const prevIdx = idx - d;
        if (prevIdx >= 0) {
            const prev = segments[prevIdx];
            const source = String(prev?.source ?? '');
            if (source.trim()) {
                const target = String(prev?.target ?? '').trim();
                neighbors.push({
                    role: 'prev',
                    distance: d,
                    source,
                    ...(target ? { target } : {})
                });
            }
        }
        const nextIdx = idx + d;
        if (nextIdx < segments.length) {
            const next = segments[nextIdx];
            const source = String(next?.source ?? '');
            if (source.trim()) {
                neighbors.push({
                    role: 'next',
                    distance: d,
                    source
                });
            }
        }
    }

    return neighbors;
}
