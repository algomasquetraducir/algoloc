// src/ui/stats.js
import { getState, setState } from '../core/state.js';
import { t, tp } from '../core/i18n.js';
import { countWords } from '../core/utils/text.js';
import { combineFileSummaries } from '../core/projectFileUtils.js';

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

/** Formats a done/total pair with locale-aware numbers and spaced slashes. */
function formatStatPair(done, total, formatter) {
    return `${formatter.format(done)} / ${formatter.format(total)}`;
}

/** Returns a safe Intl.NumberFormat for the current UI language. */
function getUiNumberFormatter() {
    const lang = getState('currentLanguage') || 'en';
    const tag = lang === 'es' ? 'es' : lang === 'custom' ? undefined : lang;
    try {
        return new Intl.NumberFormat(tag);
    } catch {
        return new Intl.NumberFormat('en');
    }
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
    const { documentBlocks, currentFileName, currentFileId, projectFiles } = getState();
    const activeStats = calculateTranslationStats(documentBlocks);
    let stats = activeStats;

    if (Array.isArray(projectFiles) && projectFiles.length >= 2) {
        const activeIdNum = Number(currentFileId);
        let changed = false;
        const updatedFiles = projectFiles.map((file) => {
            if (Number(file.id) !== activeIdNum) return file;
            if (
                file.totalSegments !== activeStats.totalSegments ||
                file.validatedSegments !== activeStats.translatedSegments ||
                file.totalWords !== activeStats.totalWordsOriginal ||
                file.validatedWords !== activeStats.totalWordsTranslated ||
                file.percentage !== activeStats.percentage
            ) {
                changed = true;
            }
            return {
                ...file,
                totalSegments: activeStats.totalSegments,
                validatedSegments: activeStats.translatedSegments,
                totalWords: activeStats.totalWordsOriginal,
                validatedWords: activeStats.totalWordsTranslated,
                remainingWords: activeStats.remainingWords,
                percentage: activeStats.percentage
            };
        });
        if (changed) {
            setState({ projectFiles: updatedFiles });
        }
        const combined = combineFileSummaries(updatedFiles);
        stats = {
            totalSegments: combined.totalSegments,
            translatedSegments: combined.validatedSegments,
            totalWordsOriginal: combined.totalWords,
            totalWordsTranslated: combined.validatedWords,
            remainingWords: combined.remainingWords,
            percentage: combined.percentage
        };
    }

    const nf = getUiNumberFormatter();

    const statFilename = document.getElementById('stat-filename');
    const statWords = document.getElementById('stat-words');
    const statProgressBar = document.getElementById('stat-progress-bar');
    const statPercentage = document.getElementById('stat-percentage');
    const statProgressWrapper = document.getElementById('stat-progress-wrapper');
    const statTrigger = document.getElementById('stat-summary-trigger');

    const wordsText = formatStatPair(stats.totalWordsTranslated, stats.totalWordsOriginal, nf);
    const percentageText = t('format_percent', { value: stats.percentage });
    const widthText = `${stats.percentage}%`;

    updateFilenameDisplay(statFilename, currentFileName);
    setTextIfChanged(statWords, wordsText);
    setTextIfChanged(statPercentage, percentageText);
    if (statTrigger) {
        const isMulti = Array.isArray(projectFiles) && projectFiles.length >= 2;
        if (isMulti && stats.totalSegments > 0) {
            const fileSegs = tp('stats_tooltip_segments', activeStats.totalSegments, {
                done: nf.format(activeStats.translatedSegments),
                total: nf.format(activeStats.totalSegments)
            });
            const projectSegs = tp('stats_tooltip_segments', stats.totalSegments, {
                done: nf.format(stats.translatedSegments),
                total: nf.format(stats.totalSegments)
            });
            statTrigger.setAttribute('data-tooltip', t('stats_open_tooltip_multifile', {
                fileWords: formatStatPair(activeStats.totalWordsTranslated, activeStats.totalWordsOriginal, nf),
                fileSegments: fileSegs,
                filePct: t('format_percent', { value: activeStats.percentage }),
                projectWords: wordsText,
                projectSegments: projectSegs,
                projectPct: percentageText
            }));
        } else if (stats.totalSegments > 0) {
            const wordsLeft = tp('stats_tooltip_words_left', stats.remainingWords, {
                count: nf.format(stats.remainingWords)
            });
            const segs = tp('stats_tooltip_segments', stats.totalSegments, {
                done: nf.format(stats.translatedSegments),
                total: nf.format(stats.totalSegments)
            });
            statTrigger.setAttribute('data-tooltip', t('stats_open_tooltip_live', {
                wordsLeft,
                segments: segs
            }));
        } else {
            statTrigger.setAttribute('data-tooltip', t('stats_open_tooltip'));
        }
    }
    if (statProgressBar && statProgressBar.style.width !== widthText) {
        statProgressBar.style.width = widthText;
    }
    if (statProgressWrapper) statProgressWrapper.setAttribute('aria-valuenow', String(stats.percentage));

    void import('./projectLangPairUi.js').then((mod) => mod.refreshStatLangPairChip());
    import('./interface.js').then((module) => module.updateSaveButtonsState());
    import('./fileSwitcher.js').then((module) => module.refreshFileSwitcher?.()).catch(() => {});
    import('./aiPanel.js').then((module) => module.syncAiBatchRewriteTrigger?.()).catch(() => {});
}
