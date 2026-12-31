// src/ui/statsModal.js
// Project Statistics and TM/repetition leverage modal.

import { getState } from '../core/state.js';
import { t, tp } from '../core/i18n.js';
import { getEditorTagProfile } from '../core/inlineTokens.js';
import { fetchProjectSegments } from '../core/projectStore.js';
import { fetchAllTmEntries, resolveTmLangPair } from '../core/tmStore.js';
import {
    analyzeProjectStats,
    formatStatsCsv,
    formatStatsSummaryTsv
} from '../core/projectStats.js';
import { makeModalDraggable } from './interface.js';
import { showToast } from './toast.js';

let modalBound = false;
/** @type {import('../core/projectStats.js').ProjectStatsAnalysis | null} */
let lastAnalysis = null;
let lastMeta = { fileName: '', langPairLabel: '' };

function bandLabel(key) {
    return t(`stats_band_${key}`);
}

function buildExportLabels() {
    /** @type {Record<string, string>} */
    const bandLabels = {};
    for (const key of ['context_101', 'exact_100', 'fuzzy_95_99', 'fuzzy_85_94', 'fuzzy_75_84', 'repetitions', 'new']) {
        bandLabels[key] = bandLabel(key);
    }
    return {
        bandLabels,
        totalLabel: t('stats_band_total'),
        headers: {
            category: t('stats_col_category'),
            segments: t('stats_col_segments'),
            words: t('stats_col_words'),
            chars: t('stats_col_chars'),
            percent: t('stats_col_percent')
        }
    };
}

function getUiLocale() {
    const lang = getState('currentLanguage') || 'en';
    if (lang === 'es') return 'es';
    if (lang === 'custom') return undefined;
    return lang;
}

function formatNumber(n) {
    const value = Math.round(Number(n) || 0);
    try {
        return new Intl.NumberFormat(getUiLocale()).format(value);
    } catch {
        return new Intl.NumberFormat('en').format(value);
    }
}

function formatPercentValue(value) {
    const rounded = Math.round((Number(value) || 0) * 10) / 10;
    let text;
    try {
        text = new Intl.NumberFormat(getUiLocale(), { maximumFractionDigits: 1 }).format(rounded);
    } catch {
        text = Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
    }
    return t('format_percent', { value: text });
}

function filenameStem(name) {
    const clean = String(name || 'project').trim();
    const dot = clean.lastIndexOf('.');
    const stem = dot > 0 ? clean.slice(0, dot) : clean;
    return stem.replace(/[^\w.-]+/g, '-').replace(/^-+|-+$/g, '') || 'project';
}

function renderSummary(analysis, fileName, langPairLabel) {
    const metaEl = document.getElementById('projectStatsMeta');
    const summaryEl = document.getElementById('projectStatsSummary');
    const noTmEl = document.getElementById('projectStatsNoTmNote');
    const tmCountEl = document.getElementById('projectStatsTmCount');
    const bodyEl = document.getElementById('projectStatsTableBody');
    const footEl = document.getElementById('projectStatsTableFoot');

    if (metaEl) {
        const doneText = t('stats_meta_done', {
            percent: formatPercentValue(analysis.progress.percentage)
        });
        const parts = [fileName, langPairLabel, doneText].filter(Boolean);
        metaEl.textContent = parts.join(' · ');
        metaEl.classList.toggle('is-hidden', parts.length === 0);
    }

    if (summaryEl) {
        const { progress } = analysis;
        const cards = [
            {
                label: t('stats_summary_segments'),
                value: `${formatNumber(progress.validatedSegments)} / ${formatNumber(progress.totalSegments)}`
            },
            {
                label: t('stats_summary_words'),
                value: `${formatNumber(progress.validatedWords)} / ${formatNumber(progress.totalWords)}`
            },
            {
                label: t('stats_summary_remaining'),
                value: formatNumber(progress.remainingWords)
            },
            {
                label: t('stats_summary_chars'),
                value: formatNumber(progress.totalChars)
            }
        ];
        summaryEl.replaceChildren(...cards.map((card) => {
            const box = document.createElement('div');
            box.className = 'stats-summary-card';
            const lbl = document.createElement('span');
            lbl.className = 'stats-summary-label';
            lbl.textContent = card.label;
            const val = document.createElement('strong');
            val.className = 'stats-summary-value';
            val.textContent = card.value;
            box.append(lbl, val);
            return box;
        }));
    }

    if (noTmEl) {
        noTmEl.classList.toggle('is-hidden', analysis.hasTm);
    }

    if (tmCountEl) {
        if (analysis.hasTm) {
            tmCountEl.textContent = tp('stats_tm_units_count', analysis.tmEntryCount);
            tmCountEl.classList.remove('is-hidden');
        } else {
            tmCountEl.textContent = '';
            tmCountEl.classList.add('is-hidden');
        }
    }

    if (bodyEl) {
        bodyEl.replaceChildren(...analysis.rows.map((row) => {
            const tr = document.createElement('tr');
            if (row.segments === 0) tr.className = 'is-zero';

            const th = document.createElement('th');
            th.scope = 'row';
            th.textContent = bandLabel(row.key);

            const tdSegs = document.createElement('td');
            tdSegs.className = 'is-num';
            tdSegs.textContent = formatNumber(row.segments);

            const tdWords = document.createElement('td');
            tdWords.className = 'is-num';
            tdWords.textContent = formatNumber(row.words);

            const tdChars = document.createElement('td');
            tdChars.className = 'is-num';
            tdChars.textContent = formatNumber(row.chars);

            const tdPct = document.createElement('td');
            tdPct.className = 'is-num';
            tdPct.textContent = formatPercentValue(row.percent);

            tr.append(th, tdSegs, tdWords, tdChars, tdPct);
            return tr;
        }));
    }

    if (footEl) {
        const tr = document.createElement('tr');
        const th = document.createElement('th');
        th.scope = 'row';
        th.textContent = t('stats_band_total');

        const tdSegs = document.createElement('td');
        tdSegs.className = 'is-num';
        tdSegs.textContent = formatNumber(analysis.total.segments);

        const tdWords = document.createElement('td');
        tdWords.className = 'is-num';
        tdWords.textContent = formatNumber(analysis.total.words);

        const tdChars = document.createElement('td');
        tdChars.className = 'is-num';
        tdChars.textContent = formatNumber(analysis.total.chars);

        const tdPct = document.createElement('td');
        tdPct.className = 'is-num';
        tdPct.textContent = formatPercentValue(analysis.total.percent);

        tr.append(th, tdSegs, tdWords, tdChars, tdPct);
        footEl.replaceChildren(tr);
    }
}

async function copyText(text) {
    if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        return;
    }
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.className = 'visually-hidden';
    document.body.appendChild(ta);
    ta.select();
    try {
        document.execCommand('copy');
    } finally {
        ta.remove();
    }
}

function downloadCsv(filename, content) {
    const blob = new Blob([content], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * Closes the Project Statistics modal.
 */
export function closeProjectStatsModal() {
    const modal = document.getElementById('projectStatsModal');
    if (modal) modal.classList.add('hidden');
}

/**
 * Computes fresh project statistics and opens the modal.
 */
export async function openProjectStatsModal() {
    const modal = document.getElementById('projectStatsModal');
    const { currentProjectId, currentFileName, documentBlocks } = getState();
    if (!modal || !currentProjectId) return;

    const [segments, tmEntries, langPair] = await Promise.all([
        fetchProjectSegments(currentProjectId),
        fetchAllTmEntries(currentProjectId),
        resolveTmLangPair(currentProjectId)
    ]);

    const analysis = analyzeProjectStats({
        segments,
        documentBlocks,
        tmEntries,
        langPair,
        tagProfile: getEditorTagProfile()
    });

    const langPairLabel = langPair?.sourceLang && langPair?.targetLang
        ? `${langPair.sourceLang} → ${langPair.targetLang}`
        : '';

    lastAnalysis = analysis;
    lastMeta = { fileName: currentFileName || '', langPairLabel };

    renderSummary(analysis, lastMeta.fileName, lastMeta.langPairLabel);
    modal.classList.remove('hidden');
    document.getElementById('projectStatsCloseBtn')?.focus();
}

/**
 * Wires the top-bar stats trigger and Project Statistics modal controls.
 */
export function initProjectStatsModal() {
    if (modalBound) return;
    modalBound = true;

    const trigger = document.getElementById('stat-summary-trigger');
    const modal = document.getElementById('projectStatsModal');
    const closeBtn = document.getElementById('projectStatsCloseBtn');
    const copyBtn = document.getElementById('projectStatsCopyBtn');
    const exportBtn = document.getElementById('projectStatsExportCsvBtn');

    trigger?.addEventListener('click', () => {
        void openProjectStatsModal();
    });

    closeBtn?.addEventListener('click', closeProjectStatsModal);

    copyBtn?.addEventListener('click', async () => {
        if (!lastAnalysis) return;
        const labels = buildExportLabels();
        const progressLabel = `${t('stats_summary_words')}: ${lastAnalysis.progress.validatedWords} / ${lastAnalysis.progress.totalWords} (${formatPercentValue(lastAnalysis.progress.percentage)})`;
        const tsv = formatStatsSummaryTsv(lastAnalysis, {
            ...labels,
            fileName: lastMeta.fileName,
            langPairLabel: lastMeta.langPairLabel,
            progressLabel
        });
        try {
            await copyText(tsv);
            showToast(t('stats_copied_toast'));
        } catch {
            showToast(t('stats_copy_failed_toast'));
        }
    });

    exportBtn?.addEventListener('click', () => {
        if (!lastAnalysis) return;
        const csv = formatStatsCsv(lastAnalysis, buildExportLabels());
        const fileName = `${filenameStem(lastMeta.fileName)}-stats.csv`;
        downloadCsv(fileName, csv);
    });

    document.addEventListener('keydown', (event) => {
        if (event.key !== 'Escape') return;
        if (!modal || modal.classList.contains('hidden')) return;
        event.preventDefault();
        closeProjectStatsModal();
    });

    makeModalDraggable(modal);
}
