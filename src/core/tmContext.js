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
