// src/ui/statsModal.js
// Project Statistics and TM/repetition leverage modal.

import { getState } from '../core/state.js';
import { t, tp } from '../core/i18n.js';
import { getEditorTagProfile } from '../core/inlineTokens.js';
import { getTagProfileForFormat } from '../core/tags/tagProfiles.js';
import { fetchProjectSegments, fetchProjectFiles } from '../core/projectStore.js';
import { fetchAllTmEntries, resolveTmLangPair } from '../core/tmStore.js';
import { switchProjectFile } from '../core/fileManager.js';
import { splitFilePath } from '../core/projectFileUtils.js';
import {
    analyzeProjectStats,
    analyzeMultiFileProjectStats,
    formatStatsCsv,
    formatStatsSummaryTsv
} from '../core/projectStats.js';
import { makeModalDraggable } from './interface.js';
import { showToast } from './toast.js';

let modalBound = false;
/** @type {import('../core/projectStats.js').ProjectStatsAnalysis | null} */
let lastAnalysis = null;
/** @type {{ combined: import('../core/projectStats.js').ProjectStatsAnalysis, perFile: Array<{ id: number, fileName: string, relativePath: string, format: string, analysis: import('../core/projectStats.js').ProjectStatsAnalysis }> } | null} */
let lastMultiAnalysis = null;
/** @type {number|null} */
let selectedFileId = null;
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

function renderPerFileBreakdown() {
    const wrap = document.getElementById('projectStatsFilesWrap');
    const body = document.getElementById('projectStatsFilesBody');
    const filterBar = document.getElementById('projectStatsFilterBar');
    const resetBtn = document.getElementById('projectStatsResetAllBtn');
    const isMulti = Boolean(lastMultiAnalysis && lastMultiAnalysis.perFile.length >= 2);

    if (wrap) {
        wrap.classList.toggle('is-hidden', !isMulti);
        wrap.hidden = !isMulti;
    }
    if (filterBar) {
        const showFilter = isMulti && selectedFileId != null;
        filterBar.classList.toggle('is-hidden', !showFilter);
        filterBar.hidden = !showFilter;
    }
    if (resetBtn && isMulti) {
        resetBtn.textContent = t('stats_back_all_files', { count: lastMultiAnalysis.perFile.length });
    }
    if (!body || !isMulti) return;

    body.replaceChildren(...lastMultiAnalysis.perFile.map((item) => {
        const isSel = selectedFileId === item.id;
        const tr = document.createElement('tr');
        tr.className = isSel ? 'stats-file-row is-active' : 'stats-file-row';
        tr.dataset.statsFileId = String(item.id);
        tr.tabIndex = 0;

        const { dir, base } = splitFilePath(item.relativePath || item.fileName);
        const th = document.createElement('th');
        th.scope = 'row';
        if (dir) {
            const dirSpan = document.createElement('span');
            dirSpan.className = 'stats-file-dir';
            dirSpan.textContent = dir;
            th.append(dirSpan, base);
        } else {
            th.textContent = base;
        }

        const tdSegs = document.createElement('td');
        tdSegs.className = 'is-num';
        tdSegs.textContent = formatNumber(item.analysis.progress.totalSegments);

        const tdWords = document.createElement('td');
        tdWords.className = 'is-num';
        tdWords.textContent = formatNumber(item.analysis.progress.totalWords);

        const tdPct = document.createElement('td');
        tdPct.className = 'is-num';
        tdPct.textContent = formatPercentValue(item.analysis.progress.percentage);

        tr.append(th, tdSegs, tdWords, tdPct);
        return tr;
    }));
}

function renderActiveStatsView() {
    if (!lastMultiAnalysis || lastMultiAnalysis.perFile.length < 2) {
        if (lastAnalysis) {
            renderSummary(lastAnalysis, lastMeta.fileName, lastMeta.langPairLabel);
        }
        renderPerFileBreakdown();
        return;
    }

    const picked = selectedFileId != null
        ? lastMultiAnalysis.perFile.find((f) => f.id === selectedFileId) || null
        : null;
    if (selectedFileId != null && !picked) selectedFileId = null;

    if (picked) {
        lastAnalysis = picked.analysis;
        renderSummary(picked.analysis, picked.relativePath || picked.fileName, lastMeta.langPairLabel);
    } else {
        lastAnalysis = lastMultiAnalysis.combined;
        const cleanName = String(lastMeta.fileName || '').replace(/\s*\(\+\d+\)$/, '');
        const label = t('stats_project_files_label', {
            name: cleanName,
            count: lastMultiAnalysis.perFile.length
        });
        renderSummary(lastMultiAnalysis.combined, label, lastMeta.langPairLabel);
    }
    renderPerFileBreakdown();
}

/**
 * Computes fresh project statistics and opens the modal.
 */
export async function openProjectStatsModal() {
    const modal = document.getElementById('projectStatsModal');
    const { currentProjectId, currentFileName, documentBlocks } = getState();
    if (!modal || !currentProjectId) return;

    selectedFileId = null;
    const [project, files, tmEntries, langPair] = await Promise.all([
        (await import('../core/db.js')).getDb().projects.get(currentProjectId),
        fetchProjectFiles(currentProjectId),
        fetchAllTmEntries(currentProjectId),
        resolveTmLangPair(currentProjectId)
    ]);

    const langPairLabel = langPair?.sourceLang && langPair?.targetLang
        ? `${langPair.sourceLang} → ${langPair.targetLang}`
        : '';

    if (files.length >= 2) {
        const enriched = [];
        for (const file of files) {
            const segments = await fetchProjectSegments(currentProjectId, { fileId: file.id });
            enriched.push({
                id: file.id,
                fileName: file.fileName,
                relativePath: file.relativePath || file.fileName,
                format: file.format,
                segments,
                documentBlocks: file.documentBlocks || null,
                tagProfile: getTagProfileForFormat(file.format)
            });
        }
        lastMultiAnalysis = analyzeMultiFileProjectStats({ files: enriched, tmEntries, langPair });
        lastAnalysis = lastMultiAnalysis.combined;
        lastMeta = { fileName: project?.name || currentFileName || '', langPairLabel };
        renderActiveStatsView();
    } else {
        const segments = await fetchProjectSegments(currentProjectId);
        const analysis = analyzeProjectStats({
            segments,
            documentBlocks,
            tmEntries,
            langPair,
            tagProfile: getEditorTagProfile()
        });
        lastMultiAnalysis = null;
        lastAnalysis = analysis;
        lastMeta = { fileName: currentFileName || '', langPairLabel };
        renderActiveStatsView();
    }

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

    document.getElementById('projectStatsFilesBody')?.addEventListener('click', (event) => {
        const row = event.target.closest?.('[data-stats-file-id]');
        if (!row) return;
        const fid = Number(row.getAttribute('data-stats-file-id'));
        if (!Number.isFinite(fid) || fid <= 0) return;
        selectedFileId = selectedFileId === fid ? null : fid;
        renderActiveStatsView();
    });

    document.getElementById('projectStatsFilesBody')?.addEventListener('keydown', (event) => {
        if (event.key !== 'Enter' && event.key !== ' ') return;
        const row = event.target.closest?.('[data-stats-file-id]');
        if (!row) return;
        event.preventDefault();
        const fid = Number(row.getAttribute('data-stats-file-id'));
        if (!Number.isFinite(fid) || fid <= 0) return;
        selectedFileId = selectedFileId === fid ? null : fid;
        renderActiveStatsView();
    });

    document.getElementById('projectStatsResetAllBtn')?.addEventListener('click', () => {
        selectedFileId = null;
        renderActiveStatsView();
    });

    document.getElementById('projectStatsOpenFileBtn')?.addEventListener('click', () => {
        if (selectedFileId == null) return;
        const fid = selectedFileId;
        closeProjectStatsModal();
        void switchProjectFile(fid);
    });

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
