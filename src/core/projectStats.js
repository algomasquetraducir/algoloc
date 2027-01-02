// src/core/projectStats.js
// Pure Project Statistics and TM/repetition leverage analysis (Node-testable, no DOM).

import { countWords } from './utils/text.js';
import { matchesLangPair, scoreTmMatch } from './tmStore.js';
import { buildSegmentNeighbors } from './tmContext.js';
import { DEFAULT_TAG_PROFILE } from './tags/tagProfiles.js';
import { stripMarkupForLimitCount } from './lengthLimits.js';

export const LEVERAGE_BAND_KEYS = [
    'context_101',
    'exact_100',
    'fuzzy_95_99',
    'fuzzy_85_94',
    'fuzzy_75_84',
    'repetitions',
    'new'
];

const FUZZY_MIN_LENGTH_RATIO = 0.7;

/**
 * @typedef {'context_101' | 'exact_100' | 'fuzzy_95_99' | 'fuzzy_85_94' | 'fuzzy_75_84' | 'repetitions' | 'new'} LeverageBandKey
 */

/**
 * @typedef {object} LeverageRow
 * @property {LeverageBandKey} key
 * @property {number} segments
 * @property {number} words
 * @property {number} chars
 * @property {number} percent
 */

/**
 * @typedef {object} ProjectProgressSummary
 * @property {number} totalSegments
 * @property {number} validatedSegments
 * @property {number} draftSegments
 * @property {number} emptySegments
 * @property {number} totalWords
 * @property {number} validatedWords
 * @property {number} remainingWords
 * @property {number} totalChars
 * @property {number} validatedChars
 * @property {number} percentage
 */

/**
 * @typedef {object} ProjectStatsAnalysis
 * @property {ProjectProgressSummary} progress
 * @property {boolean} hasTm
 * @property {number} tmEntryCount
 * @property {LeverageRow[]} rows
 * @property {{ segments: number, words: number, chars: number, percent: number }} total
 */

/**
 * Rounds a share percentage to 1 decimal place.
 * @param {number} part
 * @param {number} whole
 * @returns {number}
 */
function sharePercent(part, whole) {
    if (!whole || whole <= 0) return 0;
    return Math.round((part / whole) * 1000) / 10;
}

/**
 * Analyzes project progress and TM/repetition leverage across all segments.
 * Precedence: 101 % -> 100 % -> Repetitions -> 95-99 % -> 85-94 % -> 75-84 % -> New.
 * Matches below 75 % fold into New.
 *
 * @param {{
 *   segments?: Array<object>,
 *   documentBlocks?: Array<object>|null,
 *   tmEntries?: Array<object>,
 *   langPair?: { sourceLang: string, targetLang: string } | null,
 *   tagProfile?: import('./tags/tagProfiles.js').TagProfile
 * }} params
 * @returns {ProjectStatsAnalysis}
 */
export function analyzeProjectStats({
    segments = [],
    documentBlocks = null,
    tmEntries = [],
    langPair = null,
    tagProfile = DEFAULT_TAG_PROFILE
} = {}) {
    const segList = Array.isArray(segments) ? segments : [];
    const matchingTm = (Array.isArray(tmEntries) ? tmEntries : []).filter((entry) => {
        if (!entry || !String(entry.source ?? '').trim()) return false;
        if (!langPair?.sourceLang || !langPair?.targetLang) return true;
        return matchesLangPair(entry, langPair.sourceLang, langPair.targetLang);
    });

    const hasTm = matchingTm.length > 0;
    /** @type {Map<string, Array<object>>} */
    const exactMap = new Map();
    for (const entry of matchingTm) {
        const key = String(entry.source ?? '');
        let bucket = exactMap.get(key);
        if (!bucket) {
            bucket = [];
            exactMap.set(key, bucket);
        }
        bucket.push(entry);
    }

    /** @type {Map<string, number>} */
    const fuzzyCache = new Map();
    const bestFuzzyScore = (source) => {
        if (!hasTm) return 0;
        const cached = fuzzyCache.get(source);
        if (cached !== undefined) return cached;

        const srcLen = source.length;
        let best = 0;
        for (const entry of matchingTm) {
            const entrySrc = String(entry.source ?? '');
            const entryLen = entrySrc.length;
            if (!srcLen || !entryLen) continue;
            const ratio = Math.min(srcLen, entryLen) / Math.max(srcLen, entryLen);
            if (ratio < FUZZY_MIN_LENGTH_RATIO) continue;

            const score = Math.round(scoreTmMatch(entry, source, { tagProfile }));
            if (score > best) {
                best = score;
                if (best >= 99) break;
            }
        }
        fuzzyCache.set(source, best);
        return best;
    };

    /** @type {Record<LeverageBandKey, { segments: number, words: number, chars: number }>} */
    const buckets = {
        context_101: { segments: 0, words: 0, chars: 0 },
        exact_100: { segments: 0, words: 0, chars: 0 },
        fuzzy_95_99: { segments: 0, words: 0, chars: 0 },
        fuzzy_85_94: { segments: 0, words: 0, chars: 0 },
        fuzzy_75_84: { segments: 0, words: 0, chars: 0 },
        repetitions: { segments: 0, words: 0, chars: 0 },
        new: { segments: 0, words: 0, chars: 0 }
    };

    let validatedSegments = 0;
    let draftSegments = 0;
    let emptySegments = 0;
    let totalWords = 0;
    let validatedWords = 0;
    let totalChars = 0;
    let validatedChars = 0;

    /** @type {Set<string>} */
    const seenSources = new Set();

    for (let i = 0; i < segList.length; i += 1) {
        const seg = segList[i];
        const source = String(seg?.source ?? '');
        const trimmed = source.trim();
        const target = String(seg?.target ?? '');
        const words = countWords(source);
        const chars = stripMarkupForLimitCount(source, tagProfile).length;
        const isValidated = Boolean(seg?.validated);

        totalWords += words;
        totalChars += chars;
        if (isValidated) {
            validatedSegments += 1;
            validatedWords += words;
            validatedChars += chars;
        } else if (target.trim()) {
            draftSegments += 1;
        } else {
            emptySegments += 1;
        }

        /** @type {LeverageBandKey} */
        let band = 'new';
        let exactBest = 0;

        if (hasTm && trimmed) {
            const exactCandidates = exactMap.get(source);
            if (exactCandidates?.length) {
                const context = buildSegmentNeighbors(segList, seg.blockId, seg.sentenceIndex, documentBlocks);
                for (const entry of exactCandidates) {
                    const score = Math.round(scoreTmMatch(entry, source, { tagProfile, context }));
                    if (score > exactBest) exactBest = score;
                    if (exactBest >= 101) break;
                }
            }
        }

        if (exactBest >= 101) {
            band = 'context_101';
            if (trimmed) seenSources.add(source);
        } else if (exactBest >= 100) {
            band = 'exact_100';
            if (trimmed) seenSources.add(source);
        } else if (trimmed && seenSources.has(source)) {
            band = 'repetitions';
        } else {
            if (trimmed) seenSources.add(source);
            const fuzzy = Math.max(exactBest, trimmed ? bestFuzzyScore(source) : 0);
            if (fuzzy >= 95) band = 'fuzzy_95_99';
            else if (fuzzy >= 85) band = 'fuzzy_85_94';
            else if (fuzzy >= 75) band = 'fuzzy_75_84';
            else band = 'new';
        }

        buckets[band].segments += 1;
        buckets[band].words += words;
        buckets[band].chars += chars;
    }

    const totalSegments = segList.length;
    const shareBase = totalWords > 0 ? totalWords : totalSegments;
    const rows = LEVERAGE_BAND_KEYS.map((key) => {
        const b = buckets[key];
        const part = totalWords > 0 ? b.words : b.segments;
        return {
            key,
            segments: b.segments,
            words: b.words,
            chars: b.chars,
            percent: sharePercent(part, shareBase)
        };
    });

    const percentage = totalSegments > 0 ? Math.round((validatedSegments / totalSegments) * 100) : 0;

    return {
        progress: {
            totalSegments,
            validatedSegments,
            draftSegments,
            emptySegments,
            totalWords,
            validatedWords,
            remainingWords: totalWords - validatedWords,
            totalChars,
            validatedChars,
            percentage
        },
        hasTm,
        tmEntryCount: matchingTm.length,
        rows,
        total: {
            segments: totalSegments,
            words: totalWords,
            chars: totalChars,
            percent: totalSegments > 0 ? 100 : 0
        }
    };
}

const DEFAULT_BAND_LABELS = {
    context_101: '101%',
    exact_100: '100%',
    fuzzy_95_99: '95–99%',
    fuzzy_85_94: '85–94%',
    fuzzy_75_84: '75–84%',
    repetitions: 'Repetitions',
    new: 'New'
};

/**
 * Formats an analysis result as a tab-separated plain-text summary (ready to paste).
 * @param {ProjectStatsAnalysis} analysis
 * @param {{
 *   fileName?: string,
 *   langPairLabel?: string,
 *   bandLabels?: Partial<Record<LeverageBandKey, string>>,
 *   totalLabel?: string,
 *   headers?: { category?: string, segments?: string, words?: string, chars?: string, percent?: string },
 *   progressLabel?: string
 * }} [options]
 * @returns {string}
 */
export function formatStatsSummaryTsv(analysis, options = {}) {
    const labels = { ...DEFAULT_BAND_LABELS, ...(options.bandLabels || {}) };
    const headers = {
        category: options.headers?.category || 'Category',
        segments: options.headers?.segments || 'Segments',
        words: options.headers?.words || 'Words',
        chars: options.headers?.chars || 'Characters',
        percent: options.headers?.percent || '%'
    };
    const totalLabel = options.totalLabel || 'Total';
    const lines = [];

    if (options.fileName) lines.push(options.fileName);
    if (options.langPairLabel) lines.push(options.langPairLabel);
    if (options.progressLabel) lines.push(options.progressLabel);
    if (lines.length > 0) lines.push('');

    lines.push([headers.category, headers.segments, headers.words, headers.chars, headers.percent].join('\t'));
    for (const row of analysis.rows) {
        lines.push([labels[row.key] || row.key, row.segments, row.words, row.chars, row.percent].join('\t'));
    }
    lines.push([totalLabel, analysis.total.segments, analysis.total.words, analysis.total.chars, analysis.total.percent].join('\t'));
    return lines.join('\n');
}

function escapeCsvCell(value) {
    const str = String(value ?? '');
    if (str.includes(',') || str.includes('"') || str.includes('\n') || str.includes('\r')) {
        return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
}

/**
 * Formats an analysis result as an RFC 4180 CSV string.
 * @param {ProjectStatsAnalysis} analysis
 * @param {{
 *   bandLabels?: Partial<Record<LeverageBandKey, string>>,
 *   totalLabel?: string,
 *   headers?: { category?: string, segments?: string, words?: string, chars?: string, percent?: string }
 * }} [options]
 * @returns {string}
 */
export function formatStatsCsv(analysis, options = {}) {
    const labels = { ...DEFAULT_BAND_LABELS, ...(options.bandLabels || {}) };
    const headers = {
        category: options.headers?.category || 'Category',
        segments: options.headers?.segments || 'Segments',
        words: options.headers?.words || 'Words',
        chars: options.headers?.chars || 'Characters',
        percent: options.headers?.percent || '%'
    };
    const totalLabel = options.totalLabel || 'Total';
    const rows = [
        [headers.category, headers.segments, headers.words, headers.chars, headers.percent]
    ];
    for (const row of analysis.rows) {
        rows.push([labels[row.key] || row.key, row.segments, row.words, row.chars, row.percent]);
    }
    rows.push([totalLabel, analysis.total.segments, analysis.total.words, analysis.total.chars, analysis.total.percent]);
    return rows.map((r) => r.map(escapeCsvCell).join(',')).join('\n') + '\n';
}

/**
 * Analyzes multi-file project statistics: combined progress + cross-file repetition leverage
 * (walking files in project order so duplicates across files count accurately as repetitions),
 * plus individual per-file `ProjectStatsAnalysis` breakdowns.
 *
 * @param {{
 *   files?: Array<{
 *     id: number,
 *     fileName: string,
 *     relativePath?: string,
 *     format?: string,
 *     segments?: Array<object>,
 *     documentBlocks?: Array<object>|null,
 *     tagProfile?: import('./tags/tagProfiles.js').TagProfile
 *   }>,
 *   tmEntries?: Array<object>,
 *   langPair?: { sourceLang: string, targetLang: string } | null
 * }} params
 * @returns {{
 *   combined: ProjectStatsAnalysis,
 *   perFile: Array<{ id: number, fileName: string, relativePath: string, format: string, analysis: ProjectStatsAnalysis }>
 * }}
 */
export function analyzeMultiFileProjectStats({
    files = [],
    tmEntries = [],
    langPair = null
} = {}) {
    const fileList = Array.isArray(files) ? files : [];
    if (fileList.length === 0) {
        const empty = analyzeProjectStats({ segments: [], tmEntries, langPair });
        return { combined: empty, perFile: [] };
    }

    const matchingTm = (Array.isArray(tmEntries) ? tmEntries : []).filter((entry) => {
        if (!entry || !String(entry.source ?? '').trim()) return false;
        if (!langPair?.sourceLang || !langPair?.targetLang) return true;
        return matchesLangPair(entry, langPair.sourceLang, langPair.targetLang);
    });
    const hasTm = matchingTm.length > 0;
    /** @type {Map<string, Array<object>>} */
    const exactMap = new Map();
    for (const entry of matchingTm) {
        const key = String(entry.source ?? '');
        let bucket = exactMap.get(key);
        if (!bucket) {
            bucket = [];
            exactMap.set(key, bucket);
        }
        bucket.push(entry);
    }

    const makeBuckets = () => ({
        context_101: { segments: 0, words: 0, chars: 0 },
        exact_100: { segments: 0, words: 0, chars: 0 },
        fuzzy_95_99: { segments: 0, words: 0, chars: 0 },
        fuzzy_85_94: { segments: 0, words: 0, chars: 0 },
        fuzzy_75_84: { segments: 0, words: 0, chars: 0 },
        repetitions: { segments: 0, words: 0, chars: 0 },
        new: { segments: 0, words: 0, chars: 0 }
    });

    const combinedBuckets = makeBuckets();
    const seenAcrossFiles = new Set();
    let combTotalSegs = 0;
    let combValidatedSegs = 0;
    let combDraftSegs = 0;
    let combEmptySegs = 0;
    let combTotalWords = 0;
    let combValidatedWords = 0;
    let combTotalChars = 0;
    let combValidatedChars = 0;

    /** @type {Map<string, number>} */
    const fuzzyCache = new Map();
    const bestFuzzy = (source, tagProfile) => {
        if (!hasTm) return 0;
        const cacheKey = `${tagProfile?.id || 'default'}:${source}`;
        const cached = fuzzyCache.get(cacheKey);
        if (cached !== undefined) return cached;
        const srcLen = source.length;
        let best = 0;
        for (const entry of matchingTm) {
            const entrySrc = String(entry.source ?? '');
            const entryLen = entrySrc.length;
            if (!srcLen || !entryLen) continue;
            if (Math.min(srcLen, entryLen) / Math.max(srcLen, entryLen) < FUZZY_MIN_LENGTH_RATIO) continue;
            const score = Math.round(scoreTmMatch(entry, source, { tagProfile }));
            if (score > best) {
                best = score;
                if (best >= 99) break;
            }
        }
        fuzzyCache.set(cacheKey, best);
        return best;
    };

    const perFile = [];
    for (const file of fileList) {
        const tagProfile = file.tagProfile || DEFAULT_TAG_PROFILE;
        const segList = Array.isArray(file.segments) ? file.segments : [];
        const fileAnalysis = analyzeProjectStats({
            segments: segList,
            documentBlocks: file.documentBlocks || null,
            tmEntries,
            langPair,
            tagProfile
        });

        perFile.push({
            id: Number(file.id),
            fileName: file.fileName || 'untitled',
            relativePath: file.relativePath || file.fileName || 'untitled',
            format: file.format || '',
            analysis: fileAnalysis
        });

        for (const seg of segList) {
            const source = String(seg?.source ?? '');
            const trimmed = source.trim();
            const target = String(seg?.target ?? '');
            const words = countWords(source);
            const chars = stripMarkupForLimitCount(source, tagProfile).length;
            const isValidated = Boolean(seg?.validated);

            combTotalSegs += 1;
            combTotalWords += words;
            combTotalChars += chars;
            if (isValidated) {
                combValidatedSegs += 1;
                combValidatedWords += words;
                combValidatedChars += chars;
            } else if (target.trim()) {
                combDraftSegs += 1;
            } else {
                combEmptySegs += 1;
            }

            /** @type {LeverageBandKey} */
            let band = 'new';
            let exactBest = 0;
            if (hasTm && trimmed) {
                const exactCandidates = exactMap.get(source);
                if (exactCandidates?.length) {
                    const context = buildSegmentNeighbors(segList, seg.blockId, seg.sentenceIndex, file.documentBlocks || null);
                    for (const entry of exactCandidates) {
                        const score = Math.round(scoreTmMatch(entry, source, { tagProfile, context }));
                        if (score > exactBest) exactBest = score;
                        if (exactBest >= 101) break;
                    }
                }
            }

            if (exactBest >= 101) {
                band = 'context_101';
                if (trimmed) seenAcrossFiles.add(source);
            } else if (exactBest >= 100) {
                band = 'exact_100';
                if (trimmed) seenAcrossFiles.add(source);
            } else if (trimmed && seenAcrossFiles.has(source)) {
                band = 'repetitions';
            } else {
                if (trimmed) seenAcrossFiles.add(source);
                const fuzzy = Math.max(exactBest, trimmed ? bestFuzzy(source, tagProfile) : 0);
                if (fuzzy >= 95) band = 'fuzzy_95_99';
                else if (fuzzy >= 85) band = 'fuzzy_85_94';
                else if (fuzzy >= 75) band = 'fuzzy_75_84';
                else band = 'new';
            }

            combinedBuckets[band].segments += 1;
            combinedBuckets[band].words += words;
            combinedBuckets[band].chars += chars;
        }
    }

    const shareBase = combTotalWords > 0 ? combTotalWords : combTotalSegs;
    const rows = LEVERAGE_BAND_KEYS.map((key) => {
        const b = combinedBuckets[key];
        const part = combTotalWords > 0 ? b.words : b.segments;
        return {
            key,
            segments: b.segments,
            words: b.words,
            chars: b.chars,
            percent: sharePercent(part, shareBase)
        };
    });

    const combined = {
        progress: {
            totalSegments: combTotalSegs,
            validatedSegments: combValidatedSegs,
            draftSegments: combDraftSegs,
            emptySegments: combEmptySegs,
            totalWords: combTotalWords,
            validatedWords: combValidatedWords,
            remainingWords: combTotalWords - combValidatedWords,
            totalChars: combTotalChars,
            validatedChars: combValidatedChars,
            percentage: combTotalSegs > 0 ? Math.round((combValidatedSegs / combTotalSegs) * 100) : 0
        },
        hasTm,
        tmEntryCount: matchingTm.length,
        rows,
        total: {
            segments: combTotalSegs,
            words: combTotalWords,
            chars: combTotalChars,
            percent: combTotalSegs > 0 ? 100 : 0
        }
    };

    return { combined, perFile };
}
