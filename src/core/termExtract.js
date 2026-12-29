// Local term candidates from the open file. Nothing is written until the person accepts.

import { stripInlineTags } from './tmStore.js';
import { stopwordsFor } from '../data/stopwords.js';
import { isEnglishSourceLang, expandEnglishTermVariants } from './glossaryInflection.js';

const LEXICALIZED_ENGLISH_PLURALS = new Set([
    'arms', 'contents', 'customs', 'forces', 'glasses',
    'goods', 'grounds', 'minutes', 'scales', 'works'
]);

/**
 * True when any observed display surface looks like an acronym, brand, or CamelCase token.
 * @param {Map<string, number>} displays
 * @returns {boolean}
 */
function hasSpecialCasing(displays) {
    for (const surface of displays.keys()) {
        if (shapeBoost(surface) > 0) return true;
        if (/[A-Z].*[A-Z]/.test(surface)) return true;
    }
    return false;
}

/**
 * @param {string} text
 * @returns {string}
 */
function escapeRegExp(text) {
    return String(text).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const SEMANTIC_TERM_TAGS = new Set([
    'color', 'style', 'font', 'highlight', 'term', 'code', 'kbd'
]);

const PAIRED_INLINE_TAG_RE = /<([a-zA-Z][a-zA-Z0-9_-]*)([\s=][^>]*)?>([^<]+)<\/\1>/g;
const KEYBOARD_SHORTCUT_RE = /^(?:Ctrl|Cmd|Command|Alt|Shift|Option|Meta)(?:\s*\+\s*[A-Za-z0-9]+)+$/i;
const INLINE_SHORTCUT_RE = /\b(?:Ctrl|Cmd|Command|Alt|Shift|Option|Meta)(?:\s*\+\s*[A-Za-z0-9]+)+\b/gi;
const SINGLE_KEY_NAME_RE = /^(?:Ctrl|Cmd|Command|Alt|Shift|Option|Meta|Enter|Return|Esc|Escape|Tab|Space|Backspace|Delete|Del)$/i;

/**
 * @param {string} text
 * @returns {string}
 */
function cleanText(text) {
    const spaced = String(text || '')
        .replace(/<br\s*\/?>/gi, ' ')
        .replace(/<(?:ph|x|bx|ex|it)\b[^>]*\/?>/gi, ' ')
        .replace(/[\r\n]+/g, ' ');
    return stripInlineTags(spaced)
        .replace(/<[^>]+>/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}

/**
 * Cleans text for candidate n-gram extraction, stripping inline keyboard shortcuts
 * so `Ctrl+Enter` never splits into candidate tokens while keeping `example` intact.
 * @param {string} text
 * @returns {string}
 */
function cleanTextForTerms(text) {
    return cleanText(text)
        .replace(INLINE_SHORTCUT_RE, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}

/**
 * Extracts candidate term spans wrapped inside paired inline tags (e.g.
 * `<color=orange>Shadow Blade</color>`, `<b>Settings</b>`, `<g id="1">ad unit</g>`).
 * @param {string} rawText
 * @param {string} lang
 * @param {Set<string>} stops
 * @returns {Array<{ key: string, surface: string, semantic: boolean }>}
 */
export function extractTaggedTermSpans(rawText, lang, stops) {
    const source = String(rawText || '');
    if (!source.includes('<')) return [];
    const results = [];
    const seen = new Set();
    PAIRED_INLINE_TAG_RE.lastIndex = 0;
    let match;
    while ((match = PAIRED_INLINE_TAG_RE.exec(source)) !== null) {
        const tagName = String(match[1] || '').toLowerCase();
        const attrPart = String(match[2] || '');
        const inner = String(match[3] || '').replace(/\s+/g, ' ').trim();
        if (!inner) continue;
        if (KEYBOARD_SHORTCUT_RE.test(inner)) continue;
        if (SINGLE_KEY_NAME_RE.test(inner)) continue;
        const semantic = SEMANTIC_TERM_TAGS.has(tagName) || attrPart.includes('=');
        const words = wordSegments(inner, lang);
        if (!words.length || words.length > 4) continue;

        // Allow 2-letter ALL-CAPS abbreviations (HP, XP, MP, UI) when explicitly tagged.
        const allValid = words.every((w) => {
            if (isUsableWord(w.text, words.length)) return true;
            return words.length === 1 && /^[A-Z]{2}$/.test(w.text) && !isStop(w.text, stops);
        });
        if (!allValid) continue;
        if (isStop(words[0].text, stops) || isStop(words[words.length - 1].text, stops)) continue;
        if (words.length <= 2 && words.some((w) => isStop(w.text, stops))) continue;
        if (words.length >= 3) {
            let innerStops = 0;
            for (let i = 1; i < words.length - 1; i += 1) {
                if (isStop(words[i].text, stops)) innerStops += 1;
            }
            if (innerStops > 1) continue;
        }

        const key = words.map((w) => w.text.toLowerCase()).join(' ');
        const surface = words.map((w) => w.text).join(' ');
        if (!key || seen.has(key)) continue;
        seen.add(key);
        results.push({ key, surface, semantic });
    }
    return results;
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
 *   score: number,
 *   firstIndex: number,
 *   tagged: boolean,
 *   taggedCount: number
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
     *   taggedDisplay: string,
     *   midCap: number,
     *   shape: number,
     *   wholeShort: number,
     *   taggedHits: number,
     *   semanticTaggedHits: number
     * }>} */
    const counts = new Map();

    pairs.forEach((pair, index) => {
        const raw = String(pair?.source || '');
        const text = cleanTextForTerms(raw);
        if (!text) return;
        const words = wordSegments(text, sourceLang);
        const seen = new Set();

        for (let len = 1; len <= 4; len += 1) {
            for (let i = 0; i + len <= words.length; i += 1) {
                const key = gramKey(words, i, len, stops);
                if (!key || seen.has(key)) continue;
                seen.add(key);
                const surface = words.slice(i, i + len).map((w) => w.text).join(' ');
                const wholeShort = words.length <= 4 && words.every((w) => isUsableWord(w.text, words.length));
                const rec = counts.get(key) || {
                    count: 0,
                    indexes: [],
                    displays: new Map(),
                    taggedDisplay: '',
                    midCap: 0,
                    shape: 0,
                    wholeShort: 0,
                    taggedHits: 0,
                    semanticTaggedHits: 0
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

        const taggedSpans = extractTaggedTermSpans(raw, sourceLang, stops);
        taggedSpans.forEach(({ key, surface, semantic }) => {
            let rec = counts.get(key);
            if (!rec) {
                rec = {
                    count: 1,
                    indexes: [index],
                    displays: new Map([[surface, 1]]),
                    taggedDisplay: surface,
                    midCap: 0,
                    shape: shapeBoost(surface),
                    wholeShort: 0,
                    taggedHits: 0,
                    semanticTaggedHits: 0
                };
                counts.set(key, rec);
            } else {
                if (!rec.indexes.includes(index)) {
                    rec.count += 1;
                    rec.indexes.push(index);
                }
                if (!rec.taggedDisplay) rec.taggedDisplay = surface;
                rec.shape = Math.max(rec.shape, shapeBoost(surface));
            }
            rec.taggedHits += 1;
            if (semantic) rec.semanticTaggedHits += 1;
        });
    });

    // Guarded English-only singular/plural folding: merge a plural into its singular
    // only when both already appear in the file, keeping singular display and examples anchored.
    if (isEnglishSourceLang(sourceLang)) {
        for (const pluralKey of [...counts.keys()]) {
            if (/\s/.test(pluralKey) || hidden.has(pluralKey)) continue;
            if (LEXICALIZED_ENGLISH_PLURALS.has(pluralKey)) continue;
            const pluralRec = counts.get(pluralKey);
            if (!pluralRec || hasSpecialCasing(pluralRec.displays)) continue;

            const singularKey = expandEnglishTermVariants(pluralKey).find(
                (v) => v !== pluralKey && v.length < pluralKey.length && counts.has(v) && !hidden.has(v)
            );
            if (!singularKey) continue;
            const singularRec = counts.get(singularKey);
            if (!singularRec || hasSpecialCasing(singularRec.displays)) continue;

            if (!singularRec.ownIndexes) {
                singularRec.ownIndexes = singularRec.indexes.slice();
            }
            const merged = new Set(singularRec.indexes);
            pluralRec.indexes.forEach((idx) => merged.add(idx));
            singularRec.indexes = [...merged].sort((a, b) => a - b);
            singularRec.count = singularRec.indexes.length;
            singularRec.taggedHits += pluralRec.taggedHits;
            singularRec.semanticTaggedHits += pluralRec.semanticTaggedHits;
            singularRec.midCap += pluralRec.midCap;
            singularRec.shape = Math.max(singularRec.shape, pluralRec.shape);
            singularRec.wholeShort += pluralRec.wholeShort;
            counts.delete(pluralKey);
        }
    }

    /**
     * Eligibility check shared by containment suppression and final emission.
     * @param {string} key
     * @param {object} rec
     * @returns {boolean}
     */
    const qualifies = (key, rec) => {
        if (!rec || hidden.has(key)) return false;
        const wordCount = key.split(/\s+/).length;
        if (rec.semanticTaggedHits >= 1 && rec.count >= 1) return true;
        if (rec.count < minCount) return false;
        if (wordCount === 1 && rec.count < 3 && stops.size > 0) {
            if (rec.taggedHits >= 1) return true;
            if (rec.shape < 2 && rec.midCap < 2 && rec.wholeShort < 2) return false;
        }
        return true;
    };

    /** Nested containment: qualifying longer candidates that contain this key. */
    const keys = [...counts.keys()];
    const qualifyingKeys = keys.filter((key) => qualifies(key, counts.get(key)));
    /** @type {Map<string, number>} */
    const containedBy = new Map();
    keys.forEach((key) => {
        const wordLen = key.split(/\s+/).length;
        let n = 0;
        const re = new RegExp(`(?:^|\\s)${escapeRegExp(key)}(?:\\s|$)`);
        qualifyingKeys.forEach((other) => {
            if (other === key) return;
            if (other.split(/\s+/).length <= wordLen) return;
            if (re.test(other)) n += 1;
        });
        containedBy.set(key, n);
    });

    /**
     * A shorter term that never appears outside a longer visible qualifying candidate
     * is the same term twice.
     * @param {string} key
     * @param {{ indexes: number[] }} rec
     * @returns {boolean}
     */
    const onlyInsideLonger = (key, rec) => {
        const longer = keys.filter((other) => {
            if (other === key) return false;
            if (!qualifies(other, counts.get(other))) return false;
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
        if (!qualifies(key, rec)) return;
        if (onlyInsideLonger(key, rec)) return;
        const wordCount = key.split(/\s+/).length;

        let bestDisplay = rec.taggedDisplay || key;
        let bestDispCount = rec.taggedDisplay ? (rec.displays.get(rec.taggedDisplay) || 0) : 0;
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
        score += rec.taggedHits * 2.5;
        score += rec.semanticTaggedHits * 1.5;

        const ownIndexes = rec.ownIndexes || rec.indexes;
        const ownSuggestion = suggestTarget(pairs, ownIndexes, key, targetLang);
        const suggestion = ownSuggestion || (ownIndexes !== rec.indexes
            ? suggestTarget(pairs, rec.indexes, key, targetLang)
            : null);
        const withTarget = ownIndexes.filter((i) => String(pairs[i]?.target || '').trim()).length;
        const evidenceCount = suggestion?.coCount || 0;
        const evidenceTotal = suggestion?.withTarget || withTarget;
        const examplePair = pairs[ownIndexes[0] ?? rec.indexes[0]];
        const example = cleanText(examplePair?.source || '');

        const inGlossary = existing.has(key) || (
            isEnglishSourceLang(sourceLang) &&
            expandEnglishTermVariants(key).some((v) => existing.has(v.toLowerCase()))
        );

        candidates.push({
            term: bestDisplay,
            count: rec.count,
            suggestedTarget: suggestion?.target || '',
            alreadyInGlossary: inGlossary,
            evidence: '',
            evidenceCount,
            evidenceTotal,
            example,
            score,
            firstIndex: rec.indexes[0] ?? 0,
            tagged: rec.taggedHits > 0,
            taggedCount: rec.taggedHits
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
