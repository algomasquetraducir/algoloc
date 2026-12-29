// src/ui/stats.js
import { getState } from '../core/state.js';
import { t } from '../core/i18n.js';
import { countWords } from '../core/utils/text.js';

/**
 * Computes translation progress from document blocks.
 * Validated source words / total source words (via countWords).
 *
 * @param {Array<object>} documentBlocks
 * @returns {{ totalSegments: number, translatedSegments: number, totalWordsOriginal: number, totalWordsTranslated: number, remainingWords: number, percentage: number }}
 */
export function calculateTranslationStats(documentBlocks) {
    let totalSegments = 0;
    let validatedSegments = 0;
    let totalSourceWords = 0;
    let validatedSourceWords = 0;

    (documentBlocks || []).forEach((entry) => {
        if (entry.isHeader) return;

        entry.sentenceSegments?.forEach((segment) => {
            totalSegments += 1;
            const sourceWords = countWords(segment.original || '');
            totalSourceWords += sourceWords;

            const isValidated = Boolean(segment.validated ?? segment.isTranslated);

            if (isValidated) {
                validatedSegments += 1;
                validatedSourceWords += sourceWords;
            }
        });
    });

    const percentage = totalSegments > 0 ? Math.round((validatedSegments / totalSegments) * 100) : 0;

    return {
        totalSegments,
        translatedSegments: validatedSegments,
        totalWordsOriginal: totalSourceWords,
        totalWordsTranslated: validatedSourceWords,
        remainingWords: totalSourceWords - validatedSourceWords,
        percentage
    };
}

/** @type {string} Cache key for reserved stat column widths (totals per loaded file). */
let statWidthCacheKey = '';

/** Formats a done/total pair with spaced slashes for legibility (e.g. "56 / 59"). */
function formatStatPair(done, total) {
    return `${done} / ${total}`;
}

/**
 * Reserves fixed column widths from file totals so digit changes do not reflow the header.
 * @param {{ totalSegments: number, totalWordsOriginal: number }} stats
 */
function syncStatValueWidths(stats) {
    const key = `${stats.totalSegments}:${stats.totalWordsOriginal}`;
    if (key === statWidthCacheKey || stats.totalSegments === 0) return;
    statWidthCacheKey = key;

    const segEl = document.getElementById('stat-segments');
    const wordsEl = document.getElementById('stat-words');
    const remEl = document.getElementById('stat-remaining');
    const pctEl = document.getElementById('stat-percentage');

    const segCh = formatStatPair(stats.totalSegments, stats.totalSegments).length;
    const wordsCh = formatStatPair(stats.totalWordsOriginal, stats.totalWordsOriginal).length;
    const remCh = String(stats.totalWordsOriginal).length;

    if (segEl) segEl.style.minWidth = `${segCh}ch`;
    if (wordsEl) wordsEl.style.minWidth = `${wordsCh}ch`;
    if (remEl) remEl.style.minWidth = `${Math.max(remCh, 1)}ch`;
    if (pctEl) pctEl.style.minWidth = '5ch';
}

/** @param {HTMLElement|null|undefined} el @param {string} value */
function setTextIfChanged(el, value) {
    if (el && el.textContent !== value) el.textContent = value;
}

let filenameResizeBound = false;

/**
 * Shows a tooltip with the full filename only when the label is truncated.
 * Tooltip lives on the wrapper so ellipsis overflow on the inner span does not clip it.
 * @param {HTMLElement|null|undefined} labelEl inner #stat-filename
 * @param {string} filename
 */
function syncFilenameTooltip(labelEl, filename) {
    const wrapEl = document.getElementById('stat-filename-wrap');
    if (!labelEl || !wrapEl) return;

    requestAnimationFrame(() => {
        const truncated = labelEl.scrollWidth > labelEl.clientWidth;
        if (truncated && filename) {
            wrapEl.setAttribute('data-tooltip', filename);
        } else {
            wrapEl.removeAttribute('data-tooltip');
        }
    });
}

/** Re-measures filename truncation (e.g. after text-size or window resize). */
export function refreshStatFilenameTooltip() {
    const labelEl = document.getElementById('stat-filename');
    if (!labelEl) return;
    syncFilenameTooltip(labelEl, getState().currentFileName || '');
}

function bindFilenameResizeListener() {
    if (filenameResizeBound) return;
    filenameResizeBound = true;
    window.addEventListener('resize', refreshStatFilenameTooltip);
}

/**
 * @param {HTMLElement|null|undefined} el
 * @param {string|null|undefined} filename
 */
function updateFilenameDisplay(el, filename) {
    if (!el) return;
    const displayName = filename || '—';
    setTextIfChanged(el, displayName);
    bindFilenameResizeListener();
    syncFilenameTooltip(el, filename || '');
}

/**
 * Calculates and updates the display of translation progress, word counts, and remaining words.
 * Reads directly from the Single Source of Truth (state.js).
 */
export function updateStatsDisplay() {
    const { documentBlocks, currentFileName } = getState();
    const stats = calculateTranslationStats(documentBlocks);

    syncStatValueWidths(stats);

    const statFilename = document.getElementById('stat-filename');
    const statSegments = document.getElementById('stat-segments');
    const statWords = document.getElementById('stat-words');
    const statRemaining = document.getElementById('stat-remaining');
    const statProgressBar = document.getElementById('stat-progress-bar');
    const statPercentage = document.getElementById('stat-percentage');
    const statProgressWrapper = document.getElementById('stat-progress-wrapper');

    const segmentsText = formatStatPair(stats.translatedSegments, stats.totalSegments);
    const wordsText = formatStatPair(stats.totalWordsTranslated, stats.totalWordsOriginal);
    const remainingText = `${stats.remainingWords}`;
    const percentageText = t('format_percent', { value: stats.percentage });
    const widthText = `${stats.percentage}%`;

    updateFilenameDisplay(statFilename, currentFileName);
    setTextIfChanged(statSegments, segmentsText);
    setTextIfChanged(statWords, wordsText);
    setTextIfChanged(statRemaining, remainingText);
    setTextIfChanged(statPercentage, percentageText);
    if (statProgressBar && statProgressBar.style.width !== widthText) {
        statProgressBar.style.width = widthText;
    }
    if (statProgressWrapper) statProgressWrapper.setAttribute('aria-valuenow', String(stats.percentage));

    void import('./projectLangPairUi.js').then((mod) => mod.refreshStatLangPairChip());
    import('./interface.js').then((module) => module.updateSaveButtonsState());
    import('./aiPanel.js').then((module) => module.syncAiBatchRewriteTrigger?.()).catch(() => {});
}
