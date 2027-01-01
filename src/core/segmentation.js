// src/core/segmentation.js
// Sentence-level sub-segmentation via Intl.Segmenter (post-parse layer; parsers stay untouched).

import { countWords } from './utils/text.js';
import { getDefaultLangPair } from './langDefaults.js';

/**
 * Splits text into sentence segments using Intl.Segmenter.
 * Lossless: joining each segment's `original` reproduces the input exactly.
 *
 * @param {string} text - Source text to segment.
 * @param {string} [lang='en'] - BCP 47 language tag for the segmenter locale.
 * @returns {Array<{ original: string, translation: string, wordCountOriginal: number, wordCountTranslation: number, isTranslated: boolean }>}
 */
export function segmentBlock(text, lang = 'en') {
    const input = text ?? '';
    const locale = lang || 'en';
    const sentences = splitSentences(input, locale);
    const segments = sentences.map((sentence) => buildSegmentEntry(sentence, ''));
    detachJoinSuffixes(segments);

    if (segments.length === 0) {
        segments.push(buildSegmentEntry('', ''));
    }

    return segments;
}

/**
 * Returns the sub-segment string at `index` after colon + sentence rules (TM insert helper).
 * @param {string} text
 * @param {number} index
 * @param {string} [lang='en']
 * @returns {string}
 */
export function getSubSegmentAt(text, index, lang = 'en') {
    const segments = segmentBlock(text ?? '', lang || 'en');
    return segments[index]?.original ?? '';
}

/**
 * Picks the target text to insert for the active editor row from a TM hit.
 * Sub-segment TUs insert as-is; full-block TUs slice to the active sub-part.
 *
 * @param {object} params
 * @param {string} params.tmSource
 * @param {string} params.tmTarget
 * @param {string} params.activeSourcePlain
 * @param {string} [params.blockSource]
 * @param {number} [params.sentenceIndex]
 * @param {string} [params.targetLang]
 * @returns {string}
 */
export function resolveTmInsertText({
    tmSource,
    tmTarget,
    activeSourcePlain,
    blockSource = '',
    sentenceIndex = 0,
    targetLang = 'en',
    joinSuffix = ''
}) {
    let target = String(tmTarget ?? '');
    if (!target) return '';

    const tmSrc = String(tmSource ?? '');
    const active = String(activeSourcePlain ?? '');
    const block = String(blockSource ?? '');

    if (tmSrc === active) {
        if (joinSuffix) {
            target = stripTrailingWhitespaceForJoinInsert(target);
        }
        return target;
    }

    if (block && tmSrc === block && block !== active) {
        const sliced = getSubSegmentAt(target, sentenceIndex, targetLang) || target;
        return joinSuffix ? stripTrailingWhitespaceForJoinInsert(sliced) : sliced;
    }

    return joinSuffix ? stripTrailingWhitespaceForJoinInsert(target) : target;
}

const FORMAT_OPEN_RE = /<(b|i|u|sup)>/g;
const FORMAT_CLOSE_RE = /<\/(b|i|u|sup)>/g;

/**
 * Net count of unclosed Office/HTML format open tags in `text`.
 * @param {string} text
 * @returns {number}
 */
function countNetOpenFormatTags(text) {
    const opens = (text.match(FORMAT_OPEN_RE) || []).length;
    const closes = (text.match(FORMAT_CLOSE_RE) || []).length;
    return opens - closes;
}

/**
 * @param {string} text
 * @returns {boolean}
 */
function hasUnclosedFormatTags(text) {
    return countNetOpenFormatTags(text) > 0;
}

/**
 * When a colon split lands inside an open format tag, extend through balancing close tags.
 * @param {string} input
 * @param {number} pos
 * @returns {number}
 */
function advancePastBalancingCloseTags(input, pos) {
    let depth = countNetOpenFormatTags(input.slice(0, pos));
    let index = pos;

    while (index < input.length && depth > 0) {
        const rest = input.slice(index);
        const closeMatch = rest.match(/^<\/(b|i|u|sup)>/);
        if (closeMatch) {
            index += closeMatch[0].length;
            depth -= 1;
            continue;
        }
        break;
    }

    return index;
}

/**
 * Matches whitespace after a colon, allowing optional format close tags first.
 * @param {string} afterColon
 * @returns {{ length: number }|null}
 */
function matchColonValueSeparator(afterColon) {
    const match = afterColon.match(/^(?:(?:<\/(b|i|u|sup)>)*)(\s+)/);
    if (!match) return null;
    return { length: match[0].length };
}

/**
 * Returns true when a colon at `colonIndex` should not trigger a label:value split.
 * @param {string} text
 * @param {number} colonIndex
 * @returns {boolean}
 */
function isColonSplitExcluded(text, colonIndex) {
    const before = text.slice(0, colonIndex);
    const after = text.slice(colonIndex + 1);

    if (/\d$/.test(before) && /^\d/.test(after)) {
        return true;
    }

    if (text.slice(Math.max(0, colonIndex - 5), colonIndex + 3).includes('://')) {
        return true;
    }

    const lowerBefore = before.toLowerCase();
    if (lowerBefore.endsWith('http') || lowerBefore.endsWith('https')) {
        return true;
    }

    const trimmedAfter = after.trimStart();
    if (/\.\s+\S/.test(trimmedAfter)) {
        return true;
    }

    return false;
}

/**
 * Splits a single sentence on label:value colons (`\s*:\s+`).
 * @param {string} text
 * @returns {string[]}
 */
function splitColonLabelsInSentence(text) {
    const input = text ?? '';
    if (!input.includes(':')) {
        return [input];
    }

    const parts = [];
    let start = 0;
    let searchFrom = 0;

    while (searchFrom < input.length) {
        const colonIndex = input.indexOf(':', searchFrom);
        if (colonIndex === -1) {
            break;
        }

        const afterColon = input.slice(colonIndex + 1);
        const separator = matchColonValueSeparator(afterColon);
        if (!separator) {
            searchFrom = colonIndex + 1;
            continue;
        }

        const labelText = input.slice(start, colonIndex).trim();
        const valueStart = colonIndex + 1 + separator.length;
        const valueText = input.slice(valueStart).trim();

        if (!labelText || !valueText || isColonSplitExcluded(input, colonIndex)) {
            searchFrom = colonIndex + 1;
            continue;
        }

        let splitEnd = valueStart;
        if (hasUnclosedFormatTags(input.slice(start, valueStart))) {
            splitEnd = advancePastBalancingCloseTags(input, valueStart);
            if (splitEnd === valueStart) {
                searchFrom = colonIndex + 1;
                continue;
            }
        }

        parts.push(input.slice(start, splitEnd));
        start = splitEnd;
        searchFrom = splitEnd;
    }

    if (start < input.length) {
        parts.push(input.slice(start));
    }

    return parts.length > 0 ? parts : [input];
}

/** @type {Map<string, Intl.Segmenter>} */
const sentenceSegmenterCache = new Map();

/**
 * Returns a cached Intl.Segmenter instance for `locale`.
 * @param {string} locale
 * @returns {Intl.Segmenter}
 */
function getSentenceSegmenter(locale) {
    const key = locale || 'en';
    let seg = sentenceSegmenterCache.get(key);
    if (!seg) {
        seg = new Intl.Segmenter(key, { granularity: 'sentence' });
        sentenceSegmenterCache.set(key, seg);
    }
    return seg;
}

const PAIRED_INLINE_TAG_NAMES = new Set([
    'b', 'i', 'u', 'sup', 'sub', 's', 'em', 'strong', 'a', 'span',
    'g', 'pc', 'mrk', 'color', 'size', 'font'
]);
const INLINE_TAG_SCAN_RE = /<(\/?)([a-zA-Z][a-zA-Z0-9_-]*)(?:\s+[^>]*)?(\/?)>/g;

/**
 * Updates an open paired-tag stack using tags found inside `chunk`.
 * @param {string[]} stack
 * @param {string} chunk
 */
function updateOpenTagStack(stack, chunk) {
    if (!chunk || !chunk.includes('<')) return;
    INLINE_TAG_SCAN_RE.lastIndex = 0;
    let m;
    while ((m = INLINE_TAG_SCAN_RE.exec(chunk)) !== null) {
        const isClose = m[1] === '/';
        const name = m[2].toLowerCase();
        const isSelfClose = m[3] === '/';
        if (!PAIRED_INLINE_TAG_NAMES.has(name) || isSelfClose) continue;
        if (!isClose) {
            stack.push(name);
        } else {
            const idx = stack.lastIndexOf(name);
            if (idx !== -1) stack.splice(idx, 1);
        }
    }
}

/**
 * Returns true if any chunk in `sentences[startIdx..]` contains a closing tag for `tagName`.
 * @param {string[]} sentences
 * @param {number} startIdx
 * @param {string} tagName
 * @returns {boolean}
 */
function hasClosingTagAhead(sentences, startIdx, tagName) {
    const re = new RegExp(`<\\/${tagName}\\s*>`, 'i');
    for (let j = startIdx; j < sentences.length; j++) {
        if (re.test(sentences[j])) return true;
    }
    return false;
}

/**
 * Re-joins sentence chunks when Intl.Segmenter breaks inside a balanced paired inline tag
 * (e.g. `<b>One. Two.</b>`), without merging past genuinely unclosed tags.
 * @param {string[]} sentences
 * @returns {string[]}
 */
function coalesceUnbalancedTagSegments(sentences) {
    if (sentences.length <= 1) return sentences;
    const out = [];
    let i = 0;
    while (i < sentences.length) {
        let current = sentences[i];
        /** @type {string[]} */
        const stack = [];
        updateOpenTagStack(stack, current);

        while (stack.length > 0 && i + 1 < sentences.length) {
            const top = stack[stack.length - 1];
            const next = sentences[i + 1];

            // If the next chunk opens directly with the closing tag(s) that balance our
            // current chunk (e.g. `<b>One.</b> Two.` segmented as `<b>One.` + `</b> Two.`),
            // pull the closing tag(s) + trailing space onto `current` so both chunks stay balanced.
            const leadCloseRe = /^(\s*(?:<\/[a-zA-Z][a-zA-Z0-9_-]*>\s*)+)/;
            const leadMatch = next.match(leadCloseRe);
            if (leadMatch) {
                const peeled = leadMatch[1];
                const testStack = stack.slice();
                updateOpenTagStack(testStack, peeled);
                if (testStack.length < stack.length) {
                    const remainder = next.slice(peeled.length);
                    current += peeled;
                    stack.length = 0;
                    stack.push(...testStack);
                    if (remainder) {
                        sentences[i + 1] = remainder;
                        if (stack.length === 0) break;
                        continue;
                    }
                    i += 1;
                    continue;
                }
            }

            if (!hasClosingTagAhead(sentences, i + 1, top)) break;
            i += 1;
            current += next;
            updateOpenTagStack(stack, next);
        }

        out.push(current);
        i += 1;
    }
    return out;
}

/**
 * Splits raw text into sentence strings (lossless join with '').
 * @param {string} text
 * @param {string} [lang='en']
 * @returns {string[]}
 */
function splitSentences(text, lang = 'en') {
    const input = text ?? '';
    const colonChunks = splitColonLabelsInSentence(input);
    const segmenter = getSentenceSegmenter(lang || 'en');
    const sentences = [];

    for (const chunk of colonChunks) {
        for (const { segment } of segmenter.segment(chunk)) {
            sentences.push(segment);
        }
    }

    if (sentences.length === 0) {
        sentences.push('');
    }

    return coalesceSourceMarkupFragments(coalesceUnbalancedTagSegments(sentences));
}

/**
 * True when the chunk is non-empty but only angle-bracket markup (e.g. a trailing </color>).
 * @param {string} text
 * @returns {boolean}
 */
function isMarkupOnlyFragment(text) {
    const s = String(text ?? '');
    if (!s.trim()) return false;
    return s.replace(/<[^>]+>/g, '').trim() === '';
}

/**
 * Merges trailing markup-only sentence chunks into the previous chunk (keeps source/target aligned).
 * @param {string[]} sourceSentences
 * @param {string[]} targetSentences
 * @returns {{ sourceSentences: string[], targetSentences: string[] }}
 */
function coalesceMarkupTailSegments(sourceSentences, targetSentences) {
    const src = [...sourceSentences];
    const tgt = [...targetSentences];
    let i = 1;

    while (i < src.length) {
        if (isMarkupOnlyFragment(src[i])) {
            src[i - 1] += src[i];
            if (i < tgt.length) {
                tgt[i - 1] = (tgt[i - 1] ?? '') + (tgt[i] ?? '');
                tgt.splice(i, 1);
            }
            src.splice(i, 1);
            continue;
        }
        i++;
    }

    return { sourceSentences: src, targetSentences: tgt };
}

/**
 * Strips orphan markup-only tail fragments produced when a sentence end falls inside a tag.
 * @param {string[]} sentences
 * @returns {string[]}
 */
function coalesceSourceMarkupFragments(sentences) {
    return coalesceMarkupTailSegments(sentences, []).sourceSentences;
}

/**
 * Pads or merges sentence parts so length matches source segment count (lossless join).
 * Source boundaries are authoritative for editor rows and progress stats.
 * @param {string[]} parts
 * @param {number} targetCount
 * @returns {string[]}
 */
function alignSentencePartsToCount(parts, targetCount) {
    const count = Math.max(0, targetCount);
    if (count === 0) {
        return [];
    }

    const aligned = [...(parts || [])];
    while (aligned.length > count && aligned.length > 1) {
        const tail = aligned.pop() ?? '';
        aligned[aligned.length - 1] = (aligned[aligned.length - 1] ?? '') + tail;
    }
    while (aligned.length < count) {
        aligned.push('');
    }
    return aligned;
}

/**
 * @param {string} original
 * @param {string} translation
 * @returns {{ original: string, translation: string, joinSuffix?: string, wordCountOriginal: number, wordCountTranslation: number, isTranslated: boolean }}
 */
function buildSegmentEntry(original, translation) {
    const target = translation ?? '';
    return {
        original,
        translation: target,
        wordCountOriginal: countWords(original),
        wordCountTranslation: countWords(target),
        isTranslated: target.trim() !== ''
    };
}

/**
 * Moves trailing whitespace off non-final segment originals into joinSuffix metadata.
 * Mirrors the same strip on translations so target rows match source display rules.
 * Keeps inside-tag spaces (e.g. `<b>Label: </b>`) in original; strips outside/sentence joins.
 * @param {Array<{ original: string, translation?: string, joinSuffix?: string }>} segments
 */
function detachJoinSuffixes(segments) {
    if (!segments?.length) return;

    for (let i = 0; i < segments.length - 1; i++) {
        const suffix = extractJoinSuffix(segments[i].original);
        if (suffix) {
            segments[i].original = segments[i].original.slice(0, -suffix.length);
            segments[i].joinSuffix = suffix;
        }

        const transSuffix = extractJoinSuffix(segments[i].translation ?? '');
        if (transSuffix) {
            segments[i].translation = segments[i].translation.slice(0, -transSuffix.length);
        }
    }
}

/**
 * Re-segments a single document block's sentenceSegments from its full source/target text.
 * Skips PO-style headers (`isHeader`).
 *
 * @param {object} block - Parser entry with optional msgid/msgstr and sentenceSegments.
 * @param {string} sourceLang
 * @param {string} targetLang
 * @returns {object} The same block (mutated).
 */
export function normalizeBlockSegments(block, sourceLang, targetLang) {
    if (!block || block.isHeader) {
        return block;
    }

    const sourceText = block.msgid
        ?? (block.sentenceSegments || []).map((s) => s.original).join('')
        ?? '';
    const translationText = block.msgstr
        ?? (block.sentenceSegments || []).map((s) => s.translation).join('')
        ?? '';

    const sourceSentences = splitSentences(sourceText, sourceLang);
    const targetSentences = splitSentences(translationText, targetLang);
    const { sourceSentences: coalescedSource, targetSentences: coalescedTarget } = coalesceMarkupTailSegments(
        sourceSentences,
        targetSentences
    );
    const alignedTarget = alignSentencePartsToCount(coalescedTarget, coalescedSource.length);

    block.sentenceSegments = [];
    for (let i = 0; i < coalescedSource.length; i++) {
        const original = coalescedSource[i] ?? '';
        const translation = alignedTarget[i] ?? '';
        block.sentenceSegments.push(buildSegmentEntry(original, translation));
    }
    detachJoinSuffixes(block.sentenceSegments);

    return block;
}

/**
 * Post-parse normalization: fills each block's sentenceSegments (one entry per sentence).
 *
 * @param {Array<object>} blocks - Parser output entries.
 * @param {{ sourceLang?: string, targetLang?: string }} [options]
 * @returns {Array<object>} The same array (mutated).
 */
export function applySentenceSegmentation(blocks, options = {}) {
    if (!Array.isArray(blocks)) {
        return blocks;
    }

    const defaults = getDefaultLangPair();
    const sourceLang = options.sourceLang || defaults.sourceLang;
    const targetLang = options.targetLang || defaults.targetLang;

    blocks.forEach((block) => normalizeBlockSegments(block, sourceLang, targetLang));
    return blocks;
}

/**
 * Chunked async sentence segmentation for large files with progress + cancellation.
 * @param {Array<object>} blocks
 * @param {{ sourceLang?: string, targetLang?: string }} [options]
 * @param {{ signal?: AbortSignal, onProgress?: (info: { phase: string, current: number, total: number }) => void, chunkSize?: number }} [control]
 * @returns {Promise<Array<object>>}
 */
export async function applySentenceSegmentationAsync(blocks, options = {}, control = {}) {
    if (!Array.isArray(blocks)) return blocks;
    const { signal, onProgress, chunkSize = 1000 } = control || {};
    const defaults = getDefaultLangPair();
    const sourceLang = options.sourceLang || defaults.sourceLang;
    const targetLang = options.targetLang || defaults.targetLang;
    const total = blocks.length;

    for (let i = 0; i < total; i++) {
        if (i > 0 && i % chunkSize === 0) {
            if (onProgress) onProgress({ phase: 'segment', current: i, total });
            await new Promise((resolve) => setTimeout(resolve, 0));
            if (signal?.aborted) {
                const err = new Error('Operation cancelled');
                err.name = 'AbortError';
                throw err;
            }
        }
        normalizeBlockSegments(blocks[i], sourceLang, targetLang);
    }
    return blocks;
}

/**
 * Joins segment originals back into the block source string (round-trip check helper).
 * @param {Array<{ original: string }>} segments
 * @returns {string}
 */
export function joinSegmentOriginals(segments) {
    return (segments || []).map((s, i) => {
        const isLast = i === segments.length - 1;
        if (isLast) return s.original;
        if (s.joinSuffix) return s.original + s.joinSuffix;
        return s.original;
    }).join('');
}

/**
 * Joins segment translations back into the block target string (TM commit / reconstruct helper).
 * @param {Array<{ translation?: string }>} segments
 * @returns {string}
 */
/**
 * Trailing whitespace on a segment source that joins to the next sub-segment.
 * @param {string} sourcePlain
 * @returns {string}
 */
export function extractJoinSuffix(sourcePlain) {
    const match = String(sourcePlain ?? '').match(/(\s+)$/);
    return match ? match[1] : '';
}

/**
 * True when trailing whitespace is only the colon label:value separator (not a sentence join).
 * @param {string} sourcePlain
 * @param {string} [joinSuffix='']
 * @returns {boolean}
 */
export function isColonLabelSource(sourcePlain, joinSuffix = '') {
    const combined = String(sourcePlain ?? '') + String(joinSuffix ?? '');
    if (!extractJoinSuffix(combined)) return false;
    if (/<(b|i|u|sup)>[\s\S]*?:\s+<\/\1>\s*$/.test(combined)) return true;
    if (/<(b|i|u|sup)>[\s\S]*?:<\/\1>\s+$/.test(combined)) return true;
    if (/^[^<>\n]+:\s*$/.test(combined)) return true;
    return false;
}

/**
 * Join suffix shown in the target ghost rail (always hidden — metadata only).
 * @param {string} _sourcePlain
 * @returns {string}
 */
export function extractDisplayJoinSuffix(_sourcePlain) {
    return '';
}

/**
 * Resolves join suffix for a segment (stored metadata, or legacy trailing ws in source).
 * @param {string} sourcePlain
 * @param {string} [storedJoinSuffix]
 * @returns {string}
 */
export function resolveJoinSuffix(sourcePlain, storedJoinSuffix = '') {
    if (storedJoinSuffix) return storedJoinSuffix;
    return extractJoinSuffix(sourcePlain);
}

/**
 * Strips trailing whitespace from TM insert text when join suffix is shown separately.
 * @param {string} text
 * @returns {string}
 */
export function stripTrailingWhitespaceForJoinInsert(text) {
    return String(text ?? '').replace(/\s+$/, '');
}

export function joinSegmentTranslations(segments) {
    return (segments || []).map((s, i) => {
        const trans = s.translation ?? '';
        const isLast = i === segments.length - 1;
        if (isLast) return trans;
        if (s.joinSuffix) return trans + s.joinSuffix;
        return trans + extractJoinSuffix(s.original);
    }).join('');
}

/**
 * Joins target text for export; empty sub-segments fall back to source (preserve structure).
 * @param {Array<{ original?: string, translation?: string, joinSuffix?: string }>} segments
 * @returns {string}
 */
export function joinSegmentTranslationsForExport(segments) {
    const hybrid = (segments || []).map((seg) => ({
        ...seg,
        translation: (seg.translation ?? '').trim() !== '' ? seg.translation : (seg.original ?? '')
    }));
    return joinSegmentTranslations(hybrid);
}
