// src/core/tmContext.js
// Pure helpers for 101% TM context (previous + next segment source text + non-generic key).

import { isGenericContextLabel } from './contextLabel.js';

/**
 * Normalizes a segment context label for TM context matching.
 * Returns '' for empty or generic index-only labels (e.g. `Paragraph 12`, `String 3`).
 * @param {unknown} contextLabel
 * @returns {string}
 */
export function normalizeTmContextKey(contextLabel) {
    const clean = String(contextLabel ?? '').replace(/[\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim();
    if (!clean || isGenericContextLabel(clean)) return '';
    return clean;
}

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

const HTML_SYNTH_MSGCTXT_RE = /^(?:[a-z0-9]+(?:_attr_[a-z-]+)?_\d+|title_tag)$/i;

/**
 * Finds the non-header documentBlock corresponding to a flattened blockId.
 * @param {Array<object>|null|undefined} documentBlocks
 * @param {number} blockId
 * @returns {object|null}
 */
function findBlockForId(documentBlocks, blockId) {
    if (!Array.isArray(documentBlocks) || !Number.isFinite(Number(blockId))) return null;
    const target = Number(blockId);
    let currentBlockId = 0;
    for (const block of documentBlocks) {
        if (!block || block.isHeader) continue;
        if (currentBlockId === target) return block;
        currentBlockId += 1;
    }
    return null;
}

/**
 * Resolves the canonical TM context key for a segment.
 * Prefers `block.msgctxt` over PO `#: sourceRef` when `documentBlocks` is available
 * (while skipping HTML synthetic keys like `button_4`), falling back to `segment.contextLabel`.
 * @param {object|null|undefined} segment
 * @param {Array<object>|null|undefined} [documentBlocks=null]
 * @returns {string}
 */
export function resolveTmContextKey(segment, documentBlocks = null) {
    const block = findBlockForId(documentBlocks, segment?.blockId);
    if (block?.msgctxt != null && String(block.msgctxt).trim()) {
        const rawKey = String(block.msgctxt).replace(/[\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim();
        const isHtmlSynth = Boolean(block.tagPath) && HTML_SYNTH_MSGCTXT_RE.test(rawKey);
        if (!isHtmlSynth) {
            const stripped = rawKey.replace(/::\d+$/, '').trim();
            const normalized = normalizeTmContextKey(stripped);
            if (normalized) return normalized;
        }
    }
    return normalizeTmContextKey(segment?.contextLabel || '');
}

/**
 * Returns neighbor source text and normalized context key for TM context matching.
 * @param {Array<object>} segments — sorted by blockId, then sentenceIndex
 * @param {number} blockId
 * @param {number} sentenceIndex
 * @param {Array<object>|null|undefined} [documentBlocks=null]
 * @returns {{ prevSource: string, nextSource: string, contextKey: string }}
 */
export function buildSegmentNeighbors(segments, blockId, sentenceIndex, documentBlocks = null) {
    const idx = findSegmentIndex(segments, blockId, sentenceIndex);
    if (idx < 0) {
        return { prevSource: '', nextSource: '', contextKey: '' };
    }

    const prevSource = idx > 0 ? String(segments[idx - 1].source ?? '') : '';
    const nextSource =
        idx < segments.length - 1 ? String(segments[idx + 1].source ?? '') : '';
    const contextKey = resolveTmContextKey(segments[idx], documentBlocks);

    return { prevSource, nextSource, contextKey };
}

/**
 * Classifies a TM match against the active segment context for calm UI caution cues.
 * 101% in-context matches stay calm; 100% matches saved under a different key or
 * surrounding neighbors are flagged with `caution: true`.
 * @param {{ prevSource?: string, nextSource?: string, contextKey?: string } | null | undefined} entry
 * @param {{ prevSource?: string, nextSource?: string, contextKey?: string } | null | undefined} activeContext
 * @param {number} score
 * @returns {{
 *   status: 'in_context'|'different_context'|'no_context'|'not_exact',
 *   caution: boolean,
 *   reasons: Array<'key'|'prev'|'next'>,
 *   tmKey: string,
 *   tmPrev: string,
 *   tmNext: string,
 *   activeKey: string,
 *   activePrev: string,
 *   activeNext: string
 * }}
 */
export function evaluateTmContextMatch(entry, activeContext, score) {
    const s = Number(score);
    const tmKey = normalizeTmContextKey(entry?.contextKey);
    const tmPrev = String(entry?.prevSource ?? '');
    const tmNext = String(entry?.nextSource ?? '');
    const activeKey = normalizeTmContextKey(activeContext?.contextKey);
    const activePrev = String(activeContext?.prevSource ?? '');
    const activeNext = String(activeContext?.nextSource ?? '');

    if (s >= 101) {
        return { status: 'in_context', caution: false, reasons: [], tmKey, tmPrev, tmNext, activeKey, activePrev, activeNext };
    }
    if (s < 100 || !activeContext) {
        return { status: 'not_exact', caution: false, reasons: [], tmKey, tmPrev, tmNext, activeKey, activePrev, activeNext };
    }

    /** @type {Array<'key'|'prev'|'next'>} */
    const reasons = [];
    if (tmKey && activeKey && tmKey !== activeKey) {
        reasons.push('key');
    }
    if (tmPrev !== '' || tmNext !== '') {
        if (tmPrev !== activePrev) reasons.push('prev');
        if (tmNext !== activeNext) reasons.push('next');
    }

    if (reasons.length > 0) {
        return { status: 'different_context', caution: true, reasons, tmKey, tmPrev, tmNext, activeKey, activePrev, activeNext };
    }
    return { status: 'no_context', caution: false, reasons: [], tmKey, tmPrev, tmNext, activeKey, activePrev, activeNext };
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
