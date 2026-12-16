// Local term candidates from the open file. Nothing is written until the person accepts.

import { stripInlineTags } from './tmStore.js';
import { stopwordsFor } from '../data/stopwords.js';

/**
 * @param {string} text
 * @returns {string}
 */
function escapeRegExp(text) {
    return String(text).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * @param {string} text
 * @returns {string}
 */
function cleanText(text) {
    return stripInlineTags(String(text || ''))
        .replace(/<[^>]+>/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}

/**
 * Word tokens via Intl.Segmenter when available.
 * @param {string} text
 * @param {string} lang
 * @returns {Array<{ text: string, index: number }>}
 */
function wordSegments(text, lang) {
    const source = String(text || '');
    if (!source) return [];
    if (typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function') {
        try {
            const segmenter = new Intl.Segmenter(lang || 'en', { granularity: 'word' });
            const out = [];
            for (const { segment, index, isWordLike } of segmenter.segment(source)) {
                if (!isWordLike) continue;
                out.push({ text: segment, index });
            }
            return out;
        } catch {
            /* fall through */
        }
    }
    const out = [];
    const re = /\p{L}[\p{L}'’-]*/gu;
    let match;
    while ((match = re.exec(source))) {
        out.push({ text: match[0], index: match.index });
    }
    return out;
}

/**
 * Unigrams need three letters. Inside a multi-word term, two letters are allowed.
 * @param {string} word
 * @param {number} gramLength
 * @returns {boolean}
 */
function isUsableWord(word, gramLength = 1) {
    const w = String(word || '');
    const min = gramLength >= 2 ? 2 : 3;
    if (w.length < min) return false;
    if (/\d/.test(w)) return false;
    if (!/\p{L}/u.test(w)) return false;
    return true;
}

/**
 * @param {string} word
 * @param {Set<string>} stops
 * @returns {boolean}
 */
function isStop(word, stops) {
    return stops.has(String(word || '').toLowerCase());
}

/**
 * @param {Array<{ text: string, index: number }>} words
 * @param {number} start
 * @param {number} len
 * @param {Set<string>} stops
 * @returns {string|null} lowercase key, or null if invalid
 */
function gramKey(words, start, len, stops) {
    const slice = words.slice(start, start + len);
    if (slice.length !== len) return null;
    if (!slice.every((w) => isUsableWord(w.text, len))) return null;
    if (isStop(slice[0].text, stops) || isStop(slice[len - 1].text, stops)) return null;
    if (len >= 3) {
        let innerStops = 0;
        for (let i = 1; i < len - 1; i += 1) {
            if (isStop(slice[i].text, stops)) innerStops += 1;
        }
        if (innerStops > 1) return null;
    } else {
        for (let i = 0; i < len; i += 1) {
            if (isStop(slice[i].text, stops)) return null;
        }
    }
    return slice.map((w) => w.text.toLowerCase()).join(' ');
}

/**
 * @param {string} text
 * @param {number} index
 * @returns {boolean} true when the match starts mid-sentence with a capital
 */
function isMidSentenceCapital(text, index) {
    if (index <= 0) return false;
    const before = text.slice(0, index);
    if (/[.!?…]\s*$/u.test(before)) return false;
    if (/^\s*$/u.test(before)) return false;
    return true;
}

/**
 * @param {string} surface
 * @returns {number}
 */
function shapeBoost(surface) {
    let boost = 0;
    if (/[™®]/.test(surface)) boost += 3;
    if (/^[A-Z0-9][A-Z0-9_'’-]{2,}$/.test(surface)) boost += 2.5;
    if (/^[A-Z][\p{L}'’-]*[A-Z]/u.test(surface)) boost += 2;
    return boost;
}

/**
 * @param {string} text
 * @param {string} key
 * @param {number[]} indexes in source pairs — not used here; display from source text
 * @returns {string}
 */
function displayFromText(text, key) {
    const pattern = key.split(/\s+/).map(escapeRegExp).join('\\s+');
    const re = new RegExp(`(?<![\\p{L}\\p{N}])(${pattern})(?![\\p{L}\\p{N}])`, 'iu');
    const match = re.exec(text || '');
    return match ? match[1] : key;
}

/**
 * Dice co-occurrence over target n-grams. Needs at least two co-occurrences.
 * @param {Array<{ source: string, target: string }>} pairs
 * @param {number[]} indexes
 * @param {string} sourceKey
 * @param {string} targetLang
 * @returns {{ target: string, coCount: number, withTarget: number }|null}
 */
function suggestTarget(pairs, indexes, sourceKey, targetLang) {
    const withTarget = indexes.filter((i) => String(pairs[i]?.target || '').trim());
    if (withTarget.length < 2) return null;

    const sourceLower = sourceKey.toLowerCase();
    /** Whole memory unit: source is exactly the candidate. */
    const exact = withTarget.find((i) => cleanText(pairs[i].source).toLowerCase() === sourceLower);
    if (exact != null) {
        const target = cleanText(pairs[exact].target);
        if (target) return { target, coCount: 1, withTarget: withTarget.length };
    }

    /** Brand / same-string kept. */
    let sameCount = 0;
    let sameSurface = '';
    withTarget.forEach((i) => {
        const src = cleanText(pairs[i].source);
        const tgt = cleanText(pairs[i].target);
        const re = new RegExp(`(?<![\\p{L}\\p{N}])${escapeRegExp(sourceKey)}(?![\\p{L}\\p{N}])`, 'iu');
        const match = re.exec(src);
        if (match && re.test(tgt)) {
            sameCount += 1;
            if (!sameSurface) sameSurface = match[1];
        }
    });
    if (sameCount >= 2 && sameSurface) {
        return { target: sameSurface, coCount: sameCount, withTarget: withTarget.length };
    }

    const stops = stopwordsFor(targetLang);
    /** @type {Map<string, { count: number, display: string }>} */
    const tally = new Map();
    /** @type {Map<string, number>} */
    const global = new Map();

    pairs.forEach((pair) => {
        const target = cleanText(pair?.target);
        if (!target) return;
        const words = wordSegments(target, targetLang);
        const seen = new Set();
        for (let len = 1; len <= 4; len += 1) {
            for (let i = 0; i + len <= words.length; i += 1) {
                const key = gramKey(words, i, len, stops);
                if (!key || seen.has(key)) continue;
                seen.add(key);
                global.set(key, (global.get(key) || 0) + 1);
            }
        }
    });

    withTarget.forEach((i) => {
        const target = cleanText(pairs[i].target);
        const words = wordSegments(target, targetLang);
        const seen = new Set();
        for (let len = 1; len <= 4; len += 1) {
            for (let j = 0; j + len <= words.length; j += 1) {
                const key = gramKey(words, j, len, stops);
                if (!key || seen.has(key)) continue;
                seen.add(key);
                const display = words.slice(j, j + len).map((w) => w.text).join(' ');
                const rec = tally.get(key) || { count: 0, display };
                rec.count += 1;
                if (!rec.display) rec.display = display;
                tally.set(key, rec);
            }
        }
    });

    let best = null;
    let bestScore = 0;
    tally.forEach((rec, key) => {
        if (rec.count < 2) return;
        const g = global.get(key) || rec.count;
        const dice = (2 * rec.count) / (withTarget.length + g);
        const score = dice * rec.count * (1 + 0.15 * (key.split(/\s+/).length - 1));
        if (score > bestScore) {
            bestScore = score;
            best = { target: rec.display, coCount: rec.count, withTarget: withTarget.length };
        }
    });
    return best;
}

/**
 * How many sources contain the term as a whole word.
 * @param {string} term
 * @param {string[]} sources
 * @returns {number}
 */
export function countTermInSources(term, sources) {
    return matchingSegments(term, (sources || []).map((source) => ({ source }))).length;
}

/**
 * Segments whose source contains the term as a whole word.
 * @param {string} term
 * @param {Array<{ source?: string }>} segments
 * @returns {Array<{ source?: string }>}
 */
export function matchingSegments(term, segments) {
    const needle = String(term || '').trim();
    if (!needle) return [];
    const re = new RegExp(`(?<![\\p{L}\\p{N}])${escapeRegExp(needle)}(?![\\p{L}\\p{N}])`, 'iu');
    return (segments || []).filter((segment) => re.test(segment?.source || ''));
}

/**
 * @param {Array<{ source: string, target: string }>} pairs
 * @param {{
 *   existingTerms?: string[],
 *   minCount?: number,
 *   limit?: number,
 *   sourceLang?: string,
 *   targetLang?: string,
 *   hiddenTerms?: string[]
 * }} [options]
 * @returns {Array<{
 *   term: string,
 *   count: number,
 *   suggestedTarget: string,
 *   alreadyInGlossary: boolean,
 *   evidence: string,
 *   evidenceCount: number,
 *   evidenceTotal: number,
 *   example: string,
 *   score: number
 * }>}
 */
export function extractTermCandidates(pairs, options = {}) {
    const existing = new Set((options.existingTerms || []).map((term) => String(term).trim().toLowerCase()));
    const hidden = new Set((options.hiddenTerms || []).map((term) => String(term).trim().toLowerCase()));
    const minCount = options.minCount ?? 2;
    const limit = options.limit ?? 80;
    const sourceLang = options.sourceLang || 'en';
    const targetLang = options.targetLang || '';
    const stops = stopwordsFor(sourceLang);

    /** @type {Map<string, {
     *   count: number,
     *   indexes: number[],
     *   displays: Map<string, number>,
     *   midCap: number,
     *   shape: number,
     *   wholeShort: number
     * }>} */
    const counts = new Map();

    pairs.forEach((pair, index) => {
        const raw = String(pair?.source || '');
        const text = cleanText(raw);
        if (!text) return;
        const words = wordSegments(text, sourceLang);
        if (!words.length) return;
        const wholeShort = words.length <= 4 && words.every((w) => isUsableWord(w.text, words.length));
        const seen = new Set();

        for (let len = 1; len <= 4; len += 1) {
            for (let i = 0; i + len <= words.length; i += 1) {
                const key = gramKey(words, i, len, stops);
                if (!key || seen.has(key)) continue;
                seen.add(key);
                const surface = words.slice(i, i + len).map((w) => w.text).join(' ');
                const rec = counts.get(key) || {
                    count: 0,
                    indexes: [],
                    displays: new Map(),
                    midCap: 0,
                    shape: 0,
                    wholeShort: 0
                };
                rec.count += 1;
                rec.indexes.push(index);
                rec.displays.set(surface, (rec.displays.get(surface) || 0) + 1);
                if (/^\p{Lu}/u.test(surface) && isMidSentenceCapital(text, words[i].index)) {
                    rec.midCap += 1;
                }
                rec.shape = Math.max(rec.shape, shapeBoost(surface));
                if (wholeShort && len === words.length) rec.wholeShort += 1;
                counts.set(key, rec);
            }
        }
    });

    /** Nested containment: longer candidates that contain this key. */
    const keys = [...counts.keys()];
    /** @type {Map<string, number>} */
    const containedBy = new Map();
    keys.forEach((key) => {
        let n = 0;
        const re = new RegExp(`(?:^|\\s)${escapeRegExp(key)}(?:\\s|$)`);
        keys.forEach((other) => {
            if (other === key) return;
            if (other.split(/\s+/).length <= key.split(/\s+/).length) return;
            if (re.test(other)) n += 1;
        });
        containedBy.set(key, n);
    });

    /**
     * A shorter term that never appears outside a longer candidate is the same term twice.
     * @param {string} key
     * @param {{ indexes: number[] }} rec
     * @returns {boolean}
     */
    const onlyInsideLonger = (key, rec) => {
        const longer = keys.filter((other) => {
            if (other === key) return false;
            if (other.split(/\s+/).length <= key.split(/\s+/).length) return false;
            return new RegExp(`(?:^|\\s)${escapeRegExp(key)}(?:\\s|$)`).test(other);
        });
        // One longer phrase has to cover every hit. A mix of different phrases
        // ("the portal", "close the portal") is not the same term twice.
        return longer.some((other) => {
            const otherIndexes = counts.get(other).indexes;
            return rec.indexes.every((index) => otherIndexes.includes(index));
        });
    };

    /** @type {Array<object>} */
    const candidates = [];
    counts.forEach((rec, key) => {
        if (hidden.has(key)) return;
        if (onlyInsideLonger(key, rec)) return;
        const wordCount = key.split(/\s+/).length;
        if (rec.count < minCount) return;
        // A single common word needs at least three hits.
        if (wordCount === 1 && rec.count < 3 && stops.size > 0) {
            // Still allow strong shapes (brands, ALL CAPS) at two hits.
            if (rec.shape < 2 && rec.midCap < 2 && rec.wholeShort < 2) return;
        }

        let bestDisplay = key;
        let bestDispCount = 0;
        rec.displays.forEach((n, surface) => {
            if (n > bestDispCount) {
                bestDispCount = n;
                bestDisplay = surface;
            }
        });

        const lengthFactor = wordCount;
        let score = rec.count * lengthFactor - (containedBy.get(key) || 0);
        score += rec.midCap * 0.75;
        score += rec.shape;
        score += rec.wholeShort * 1.5;

        const suggestion = suggestTarget(pairs, rec.indexes, key, targetLang);
        const withTarget = rec.indexes.filter((i) => String(pairs[i]?.target || '').trim()).length;
        const evidenceCount = suggestion?.coCount || 0;
        const evidenceTotal = suggestion?.withTarget || withTarget;
        const examplePair = pairs[rec.indexes[0]];
        const example = cleanText(examplePair?.source || '');

        candidates.push({
            term: bestDisplay,
            count: rec.count,
            suggestedTarget: suggestion?.target || '',
            alreadyInGlossary: existing.has(key),
            evidence: '',
            evidenceCount,
            evidenceTotal,
            example,
            score
        });
    });

    candidates.sort((a, b) => b.score - a.score || b.count - a.count || a.term.localeCompare(b.term));
    return candidates.slice(0, limit);
}

/**
 * @param {Array<{ id: number, term: string, status?: string }>} entries
 * @param {string[]} sources
 * @returns {{ duplicateIds: Set<number>, forbiddenInFile: number[] }}
 */
export function summarizeGlossary(entries, sources) {
    /** @type {Map<string, Array<{ id: number }>>} */
    const byTerm = new Map();
    entries.forEach((entry) => {
        const key = String(entry.term || '').trim().toLowerCase();
        if (!key) return;
        const group = byTerm.get(key) || [];
        group.push(entry);
        byTerm.set(key, group);
    });

    const duplicateIds = new Set();
    byTerm.forEach((group) => {
        if (group.length > 1) group.forEach((entry) => duplicateIds.add(entry.id));
    });

    const forbiddenInFile = entries
        .filter((entry) => entry.status === 'forbidden' && countTermInSources(entry.term, sources) > 0)
        .map((entry) => entry.id);

    return { duplicateIds, forbiddenInFile };
}
