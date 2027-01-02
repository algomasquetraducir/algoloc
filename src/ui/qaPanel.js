// src/ui/qaPanel.js
// QA Checks right-pane panel: deterministic structural checks, strictly opt-in Local AI
// linguistic QA, and a quiet pseudo-translation test export dialog.

import { getState } from '../core/state.js';
import { getDb } from '../core/db.js';
import { t, tp } from '../core/i18n.js';
import { runQaOnSegments } from '../core/qaChecks.js';
import {
    setQaRunResults,
    getLastQaIssues,
    getSegmentIdsWithQaIssues,
    getQaSegmentById,
    getQaSegmentDisplayIndex,
    getQaIssuesForSegment,
    clearQaState,
    hasQaRun
} from '../core/qaState.js';
import {
    QA_CHECK_IDS,
    loadQaPrefs,
    saveQaPrefs,
    isCheckEnabled
} from '../core/qaPrefs.js';
import {
    fetchProjectSegments,
    fetchProjectFiles,
    getEntryIndexForBlockId,
    getProjectAiPreferences
} from '../core/projectStore.js';
import { getTagProfileForFormat } from '../core/tags/tagProfiles.js';
import { switchProjectFile } from '../core/fileManager.js';
import {
    fetchAllGlossaryEntries,
    filterGlossaryEntriesByLangPair,
    findTermsInSource
} from '../core/glossaryStore.js';
import { resolveGlossaryLangPair } from './glossaryHighlight.js';
import { getEditorTagProfile } from '../core/inlineTokens.js';
import { formatQaIssueMessage } from '../core/qaIssueText.js';
import { buildWordDiffHtml } from '../core/feedbackDiff.js';
import { extractAiSegmentMeta } from '../core/contextLabel.js';
import { getDefaultLangPair } from '../core/langDefaults.js';
import {
    getAiCredentials,
    getAiModel,
    getAiProvider,
    isAiReady
} from '../core/aiSettings.js';
import { sendChat, getProvider, resolveProviderClass } from '../core/ai/providers/registry.js';
import { isCurrentAiJobLocked } from '../core/ai/aiJobLockStore.js';
import { createAiRunId, hashForAiMeta } from '../core/ai/segmentTranslate.js';
import {
    buildLinguisticQaPrompt,
    parseLinguisticQaResponse,
    selectLinguisticQaTargets,
    runLinguisticQaQueue
} from '../core/ai/linguisticQa.js';
import { pseudoTranslateText, buildPseudoExportFilename } from '../core/pseudoTranslate.js';
import { exportPseudoTranslatedFile } from '../core/fileManager.js';
import { navigateToSegmentById } from './editor.js';
import {
    getAllEditorSegments,
    getEditorSegmentById,
    getVisibleSegmentIds,
    flushMountedTargetToStore
} from './editorStore.js';
import {
    applyEditorFilters,
    isEditorViewScoped,
    syncQaIssuesViewFilterOption
} from './editorFilter.js';
import { applyBatchSegmentChanges } from './batchPreviewModal.js';

let panelEventsBound = false;
let qaRunning = false;
let qaStale = false;
/** @type {'file'|'all'} */
let qaScope = 'file';

// Opt-in Local AI Linguistic QA state
let aiQaRunning = false;
let aiQaHasRun = false;
let aiQaStopped = false;
let aiQaErrorKey = '';
let aiQaProcessed = 0;
let aiQaTotal = 0;
let aiQaSkipped = 0;
/** @type {AbortController|null} */
let aiQaAbort = null;
/** @type {Array<{ segmentId: number, displayId: string, blockId: number, sentenceIndex: number, contextLabel: string, source: string, target: string, category: string, reason: string, suggestion: string }>} */
let aiQaFindings = [];

function escapeHtml(text) {
    return String(text ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}

/**
 * @param {string} template
 * @param {Record<string, string|number>} vars
 * @returns {string}
 */
function formatMessage(template, vars) {
    return Object.entries(vars).reduce(
        (text, [key, value]) => text.replace(`{${key}}`, String(value ?? '')),
        template
    );
}

function isViewAiOn() {
    try {
        if (typeof localStorage !== 'undefined' && localStorage.getItem('algoloc_view_ai') === '0') {
            return false;
        }
    } catch {
        /* ignore restricted storage */
    }
    return true;
}

function canShowAiQa() {
    return Boolean(isViewAiOn() && isAiReady());
}

export { getLastQaIssues, getSegmentIdsWithQaIssues };

/**
 * @param {import('../core/qaPrefs.js').QaCheckId} checkId
 * @returns {string}
 */
function checkLabel(checkId) {
    return t(`qa_check_${checkId}`);
}

function segmentDisplayNum(segmentId) {
    const storeRec = getEditorSegmentById(segmentId);
    const row = document.querySelector(
        `#editor-container .segment-row[data-segment-id="${segmentId}"] .segment-id-num`
    );
    const domNum = row?.textContent?.trim();
    const cachedIndex = getQaSegmentDisplayIndex(segmentId);
    return (
        (storeRec?.displayId ? String(storeRec.displayId) : '') ||
        domNum ||
        (cachedIndex != null ? String(cachedIndex) : '') ||
        String(segmentId)
    );
}

function segmentLabel(segmentId) {
    const storeRec = getEditorSegmentById(segmentId);
    const seg = getQaSegmentById(segmentId);
    const named = formatMessage(t('qa_issue_segment'), { id: segmentDisplayNum(segmentId) });
    const context = storeRec?.contextLabel || seg?.contextLabel || '';
    return context ? `${named} · ${context}` : named;
}

function shortSegmentLabel(segmentId) {
    return formatMessage(t('qa_issue_segment'), { id: segmentDisplayNum(segmentId) });
}

/** Builds or refreshes check toggle checkboxes. */
function renderCheckToggles() {
    const list = document.getElementById('qa-checks-list');
    if (!list) return;

    const prefs = loadQaPrefs();
    const enabled = QA_CHECK_IDS.filter((checkId) => isCheckEnabled(checkId, prefs)).length;
    const label = document.getElementById('qa-checks-toggle-label');
    if (label) {
        label.textContent = formatMessage(t('editor_qa_checks_toggle_count'), {
            enabled: String(enabled),
            total: String(QA_CHECK_IDS.length)
        });
    }

    list.innerHTML = QA_CHECK_IDS.map((checkId) => {
        const checked = isCheckEnabled(checkId, prefs) ? 'checked' : '';
        const id = `qa-check-${checkId}`;
        return `
          <label class="qa-check-item" for="${id}">
            <input type="checkbox" id="${id}" data-qa-check="${checkId}" ${checked}>
            <span>${escapeHtml(checkLabel(checkId))}</span>
          </label>
        `;
    }).join('');
}

/** Idle state before the first manual QA run. */
function renderQaIdleState() {
    const summaryEl = document.getElementById('qa-summary');
    const listEl = document.getElementById('qa-issue-list');
    if (!summaryEl || !listEl) return;

    summaryEl.innerHTML = `<p class="qa-summary-clean">${escapeHtml(t('editor_qa_idle_bubble'))}</p>`;
    listEl.replaceChildren();
    syncQaRowIndicators();
    syncQaIssuesViewFilterOption(false);
}

function syncQaScopeBar() {
    const bar = document.getElementById('qa-scope-bar');
    if (!bar) return;
    const files = getState('projectFiles') || [];
    const isMulti = files.length >= 2;
    bar.classList.toggle('is-hidden', !isMulti);
    bar.hidden = !isMulti;
    if (!isMulti && qaScope !== 'file') {
        qaScope = 'file';
    }
    const curBtn = document.getElementById('qa-scope-current-btn');
    const allBtn = document.getElementById('qa-scope-all-btn');
    if (curBtn) {
        const active = qaScope === 'file';
        curBtn.classList.toggle('is-active', active);
        curBtn.setAttribute('aria-pressed', active ? 'true' : 'false');
    }
    if (allBtn) {
        const active = qaScope === 'all';
        allBtn.classList.toggle('is-active', active);
        allBtn.setAttribute('aria-pressed', active ? 'true' : 'false');
        allBtn.textContent = t('editor_qa_scope_all', { count: files.length });
    }
}

/** Renders the issue list from cached results. */
function renderQaResults() {
    syncQaScopeBar();
    const summaryEl = document.getElementById('qa-summary');
    const listEl = document.getElementById('qa-issue-list');
    if (!summaryEl || !listEl) {
        syncQaRowIndicators();
        return;
    }

    if (!hasQaRun()) {
        renderQaIdleState();
        return;
    }

    const prefs = loadQaPrefs();
    const visibleIssues = getLastQaIssues().filter((issue) => isCheckEnabled(issue.checkId, prefs));
    const total = visibleIssues.length;

    const staleNote = qaStale
        ? `<p class="qa-summary-stale">${escapeHtml(t('editor_qa_stale_hint'))}</p>`
        : '';

    if (total === 0) {
        summaryEl.innerHTML = `<p class="qa-summary-clean">${t('editor_qa_no_issues')}</p>${staleNote}`;
        listEl.innerHTML = '';
        syncQaRowIndicators();
        syncQaIssuesViewFilterOption(false);
        return;
    }

    const fileCountInIssues = new Set(visibleIssues.map((i) => i.fileId).filter(Boolean)).size;
    const summaryHtml = qaScope === 'all' && fileCountInIssues > 1
        ? tp('editor_qa_issue_total_files', total, { count: total, files: fileCountInIssues })
        : tp('editor_qa_issue_total', total);

    summaryEl.innerHTML = `
      <p class="qa-summary-total">${escapeHtml(summaryHtml)}</p>
      ${staleNote}
    `;

    const grouped = new Map();
    visibleIssues.forEach((issue) => {
        if (!grouped.has(issue.checkId)) grouped.set(issue.checkId, []);
        grouped.get(issue.checkId).push(issue);
    });

    const showFileTag = qaScope === 'all' && (getState('projectFiles') || []).length >= 2;
    listEl.innerHTML = [...grouped.entries()].map(([checkId, issues]) => `
      <section class="qa-issue-group" data-qa-check-id="${checkId}" aria-label="${escapeHtml(checkLabel(checkId))}">
        <h3 class="qa-issue-group-title">${escapeHtml(checkLabel(checkId))}: <span class="qa-issue-group-count">${issues.length}</span></h3>
        <ul class="qa-issue-group-list">
          ${issues.map((issue) => {
            const filePrefix = showFileTag && issue.filePath ? `${issue.filePath} · ` : '';
            const fileAttr = issue.fileId ? ` data-file-id="${issue.fileId}"` : '';
            return `
            <li>
              <button type="button" class="qa-issue-row" data-segment-id="${issue.segmentId}"${fileAttr}>
                <span class="qa-issue-segment">${escapeHtml(filePrefix + segmentLabel(issue.segmentId))}</span>
                <span class="qa-issue-detail">${escapeHtml(formatQaIssueMessage(issue))}</span>
              </button>
            </li>
          `;
          }).join('')}
        </ul>
      </section>
    `).join('');

    syncQaRowIndicators();
}

function aiCategoryLabel(category) {
    const key = `qa_ai_cat_${category}`;
    const label = t(key);
    return label && label !== key ? label : category;
}

function countFilteredTranslatedForScope() {
    const storeSegments = getAllEditorSegments();
    if (!storeSegments.length) {
        return { allTranslatedCount: 0, filteredTranslatedCount: 0 };
    }
    flushMountedTargetToStore();
    const sel = selectLinguisticQaTargets(storeSegments, {
        visibleSegmentIds: getVisibleSegmentIds(),
        onlyFiltered: true
    });
    return {
        allTranslatedCount: sel.allTranslatedCount,
        filteredTranslatedCount: sel.filteredTranslatedCount
    };
}

function renderAiQaResults() {
    const container = document.getElementById('qa-ai-results');
    if (!container) return;

    if (!canShowAiQa() || (!aiQaHasRun && !aiQaRunning && !aiQaFindings.length && !aiQaErrorKey)) {
        container.hidden = true;
        container.classList.add('is-hidden');
        container.replaceChildren();
        return;
    }

    container.hidden = false;
    container.classList.remove('is-hidden');

    const count = aiQaFindings.length;
    const clearBtnHtml =
        !aiQaRunning && (aiQaHasRun || count > 0 || aiQaErrorKey)
            ? `<button type="button" class="ai-quiet-link qa-ai-clear-btn" id="qa-ai-clear-btn">${escapeHtml(t('editor_qa_ai_clear_btn'))}</button>`
            : '';

    // Notice-only state (e.g. 0 translated segments in scope): never show "Nothing flagged" above it.
    if (aiQaErrorKey && count === 0) {
        container.innerHTML = `
          <div class="qa-ai-header">
            <p class="qa-summary-clean">${escapeHtml(t(aiQaErrorKey))}</p>
            ${clearBtnHtml}
          </div>
        `;
        return;
    }

    const statusParts = [];
    if (aiQaStopped && aiQaTotal > 0) {
        statusParts.push(
            formatMessage(t('editor_qa_ai_stopped_note'), {
                processed: aiQaProcessed,
                total: aiQaTotal
            })
        );
    }
    if (aiQaSkipped > 0 && !aiQaRunning) {
        statusParts.push(tp('editor_qa_ai_skipped_note', aiQaSkipped));
    }

    const metaHtml = statusParts.length
        ? `<p class="qa-ai-meta">${escapeHtml(statusParts.join(' · '))}</p>`
        : '';

    const errorHtml = aiQaErrorKey
        ? `<p class="qa-ai-meta">${escapeHtml(t(aiQaErrorKey))}</p>`
        : '';

    if (count === 0) {
        const headingText = aiQaHasRun && !aiQaRunning
            ? t('editor_qa_ai_nothing_flagged')
            : t('editor_qa_ai_heading');
        container.innerHTML = `
          <div class="qa-ai-header">
            <p class="qa-summary-clean">${escapeHtml(headingText)}</p>
            ${clearBtnHtml}
          </div>
          ${errorHtml}
          ${metaHtml}
        `;
        return;
    }

    const listHtml = `
      <ul class="qa-ai-list">
        ${aiQaFindings.map((finding) => {
            const segLabel = shortSegmentLabel(finding.segmentId);
            const catLabel = aiCategoryLabel(finding.category);
            const suggestionHtml = finding.suggestion
                ? `<div class="qa-ai-suggestion-row">
                     <span class="qa-ai-suggestion-text qa-ai-suggestion-diff">${buildWordDiffHtml(finding.target, finding.suggestion)}</span>
                     <button type="button" class="qa-ai-apply-btn" data-ai-qa-apply="${finding.segmentId}">${escapeHtml(t('editor_qa_ai_apply_btn'))}</button>
                   </div>`
                : '';
            return `
              <li class="qa-ai-card" data-ai-qa-card="${finding.segmentId}">
                <div class="qa-ai-card-head">
                  <button type="button" class="qa-ai-jump-btn" data-ai-qa-jump="${finding.segmentId}">
                    <span class="qa-issue-segment">${escapeHtml(segLabel)}</span>
                    <span class="qa-ai-cat">${escapeHtml(catLabel)}</span>
                  </button>
                  <button type="button" class="qa-ai-dismiss-btn" data-ai-qa-dismiss="${finding.segmentId}" aria-label="${escapeHtml(t('editor_qa_ai_dismiss_aria'))}">✕</button>
                </div>
                <button type="button" class="qa-ai-reason-btn" data-ai-qa-jump="${finding.segmentId}">${escapeHtml(finding.reason)}</button>
                ${suggestionHtml}
              </li>
            `;
        }).join('')}
      </ul>
    `;

    container.innerHTML = `
      <div class="qa-ai-header">
        <h3 class="qa-issue-group-title qa-ai-heading">${escapeHtml(tp('editor_qa_ai_findings_count', count))}</h3>
        ${clearBtnHtml}
      </div>
      ${errorHtml}
      ${metaHtml}
      ${listHtml}
    `;
}

/**
 * Shows or hides the strictly opt-in Local AI Linguistic QA controls based on
 * `View > Local AI` and active local model connection state.
 */
export function syncQaAiVisibility() {
    const section = document.getElementById('qa-ai-section');
    const runBtn = document.getElementById('qa-ai-run-btn');
    const scopeWrap = document.getElementById('qa-ai-scope-wrap');
    const scopeLabel = document.getElementById('qa-ai-scope-label');
    const progressEl = document.getElementById('qa-ai-progress');

    const showAi = canShowAiQa();
    if (!showAi && aiQaRunning) {
        aiQaAbort?.abort();
    }

    if (section) {
        section.hidden = !showAi;
        section.classList.toggle('is-hidden', !showAi);
    }

    const hasProject = Boolean(getState('currentProjectId'));
    if (runBtn instanceof HTMLButtonElement) {
        runBtn.disabled = !showAi || !hasProject || aiQaRunning || isCurrentAiJobLocked();
        runBtn.textContent = t('editor_qa_ai_run_btn');
    }

    const scoped = showAi && hasProject && isEditorViewScoped();
    if (scopeWrap && scopeLabel) {
        scopeWrap.hidden = !scoped;
        scopeWrap.classList.toggle('is-hidden', !scoped);
        if (scoped) {
            const { filteredTranslatedCount } = countFilteredTranslatedForScope();
            scopeLabel.textContent = tp('editor_qa_ai_only_filtered', filteredTranslatedCount);
        }
    }

    if (progressEl) {
        progressEl.hidden = !aiQaRunning;
        progressEl.classList.toggle('is-hidden', !aiQaRunning);
    }

    renderAiQaResults();
}

function updateAiQaProgress(stats) {
    aiQaProcessed = stats.processed;
    aiQaTotal = stats.total;
    aiQaSkipped = stats.skipped;
    const textEl = document.getElementById('qa-ai-progress-text');
    if (textEl) {
        const current = stats.total > 0 ? Math.min(stats.processed + 1, stats.total) : 0;
        textEl.textContent = formatMessage(t('editor_qa_ai_progress'), {
            processed: current,
            total: stats.total
        });
    }
}

function readLiveProjectNotes() {
    if (typeof document === 'undefined') return null;
    const field = document.getElementById('ai-project-instructions');
    return field instanceof HTMLTextAreaElement ? field.value : null;
}

/**
 * Runs conservative Local AI Linguistic QA across translated segments.
 */
export async function runAiLinguisticQa() {
    if (aiQaRunning || !canShowAiQa() || isCurrentAiJobLocked()) return [];
    const { currentProjectId } = getState();
    if (!currentProjectId) return [];

    flushMountedTargetToStore();
    const storeSegments = getAllEditorSegments();
    const allSegments = storeSegments.length
        ? storeSegments
        : await fetchProjectSegments(currentProjectId);

    const onlyFilteredInput = document.getElementById('qa-ai-only-filtered');
    const onlyFiltered = Boolean(
        isEditorViewScoped() &&
        onlyFilteredInput instanceof HTMLInputElement &&
        onlyFilteredInput.checked
    );

    const { targets } = selectLinguisticQaTargets(allSegments, {
        visibleSegmentIds: onlyFiltered ? getVisibleSegmentIds() : null,
        onlyFiltered
    });

    aiQaFindings = [];
    aiQaErrorKey = '';
    aiQaHasRun = false;
    aiQaStopped = false;
    aiQaProcessed = 0;
    aiQaTotal = targets.length;
    aiQaSkipped = 0;

    if (!targets.length) {
        aiQaHasRun = true;
        aiQaErrorKey = 'editor_qa_ai_no_translated';
        renderAiQaResults();
        return [];
    }

    const project = await getDb().projects.get(currentProjectId);
    const defaults = getDefaultLangPair();
    const sourceLang = project?.sourceLang || defaults.sourceLang;
    const targetLang = project?.targetLang || defaults.targetLang;
    const prefs = await getProjectAiPreferences(currentProjectId);
    const liveNotes = readLiveProjectNotes();
    const projectInstructions = liveNotes != null ? liveNotes : (prefs.projectInstructions || '');
    const profile = getEditorTagProfile();
    const blocks = getState('documentBlocks') || project?.documentBlocks || [];
    const uiLang = (typeof document !== 'undefined' && document.documentElement?.lang) || 'en';

    const glossaryAll = await fetchAllGlossaryEntries();
    const glossaryFiltered = filterGlossaryEntriesByLangPair(glossaryAll, {
        sourceLang,
        targetLang
    });

    const providerId = getAiProvider();
    const provider = getProvider(providerId);
    const creds = getAiCredentials(providerId);
    const model = getAiModel(providerId) || provider?.defaultModel || '';

    aiQaRunning = true;
    aiQaAbort = new AbortController();
    syncQaAiVisibility();
    updateAiQaProgress({ processed: 0, total: targets.length, flagged: 0, skipped: 0 });

    try {
        const result = await runLinguisticQaQueue({
            targets,
            signal: aiQaAbort.signal,
            onProgress: (stats) => updateAiQaProgress(stats),
            onFinding: (finding) => {
                aiQaFindings = [...aiQaFindings, finding];
                renderAiQaResults();
            },
            checkSegment: async (seg, signal) => {
                const { found } = findTermsInSource(glossaryFiltered, seg.source || '', { sourceLang });
                const glossaryHits = found.map((entry) => ({
                    term: entry.term,
                    target: entry.target || '',
                    definition: entry.definition || '',
                    notes: entry.notes || ''
                }));
                const entryIndex = Array.isArray(blocks)
                    ? getEntryIndexForBlockId(blocks, seg.blockId)
                    : -1;
                const block = entryIndex >= 0 ? blocks[entryIndex] : null;
                const segmentMeta = extractAiSegmentMeta(block, seg.contextLabel || '');

                const built = buildLinguisticQaPrompt({
                    source: seg.source,
                    target: seg.target,
                    sourceLang,
                    targetLang,
                    uiLang,
                    segmentMeta,
                    projectInstructions,
                    glossaryHits,
                    profile,
                    model
                });

                try {
                    const response = await sendChat(providerId, creds, {
                        messages: built.messages,
                        temperature: 0.1,
                        maxTokens: 220,
                        model,
                        signal
                    });
                    if (signal?.aborted) return { status: 'aborted', finding: null };
                    return parseLinguisticQaResponse(response?.text || '', {
                        source: seg.source,
                        target: seg.target,
                        placeholderMap: built.placeholderMap,
                        sourceTokens: built.sourceTokens,
                        tagStyle: built.tagStyle,
                        profile,
                        projectInstructions
                    });
                } catch {
                    if (signal?.aborted) return { status: 'aborted', finding: null };
                    return { status: 'error', finding: null };
                }
            }
        });

        aiQaHasRun = true;
        aiQaStopped = result.stopped;
        aiQaProcessed = result.processed;
        aiQaTotal = result.total;
        aiQaSkipped = result.skipped;
        return result.findings;
    } finally {
        aiQaRunning = false;
        aiQaAbort = null;
        syncQaAiVisibility();
    }
}

function clearAiQaResults() {
    if (aiQaRunning) aiQaAbort?.abort();
    aiQaHasRun = false;
    aiQaStopped = false;
    aiQaErrorKey = '';
    aiQaProcessed = 0;
    aiQaTotal = 0;
    aiQaSkipped = 0;
    aiQaFindings = [];
    renderAiQaResults();
}

/**
 * Counts issues for the With issues filter. The segment row stays quiet.
 */
export function syncQaRowIndicators() {
    const prefs = loadQaPrefs();
    let total = 0;

    document.querySelectorAll('#editor-container .segment-qa-mark, #editor-container .segment-qa-line, #editor-container .segment-qa-gutter').forEach((el) => {
        el.remove();
    });

    if (!hasQaRun()) {
        syncQaIssuesViewFilterOption(false, 0);
        return;
    }

    const storeSegments = getAllEditorSegments();
    if (storeSegments.length > 0) {
        for (const seg of storeSegments) {
            total += getQaIssuesForSegment(seg.id, { enabledChecks: prefs }).length;
        }
    } else {
        document.querySelectorAll('#editor-container .segment-row').forEach((row) => {
            const segmentId = Number(row.dataset.segmentId);
            const issues = getQaIssuesForSegment(segmentId, { enabledChecks: prefs });
            total += issues.length;
        });
    }

    syncQaIssuesViewFilterOption(total > 0, total);
}

/** Enables Run QA checks and the quiet Pseudo-translate link when a project is loaded. */
export function syncQaRunButtonState() {
    const hasProject = Boolean(getState('currentProjectId'));
    const runBtn = document.getElementById('qa-run-btn');
    if (runBtn) {
        runBtn.disabled = !hasProject;
        runBtn.textContent = t(hasProject && hasQaRun() ? 'editor_qa_run_again_btn' : 'editor_qa_run_btn');
    }
    const pseudoBtn = document.getElementById('qa-pseudo-export-btn');
    if (pseudoBtn instanceof HTMLButtonElement) {
        pseudoBtn.disabled = !hasProject;
    }
    syncQaAiVisibility();
}

/**
 * Runs QA on all project segments and refreshes the panel.
 * @returns {Promise<import('../core/qaChecks.js').QaIssue[]>}
 */
export async function runQaChecksFull() {
    if (qaRunning) return getLastQaIssues();
    qaRunning = true;

    const runBtn = document.getElementById('qa-run-btn');
    runBtn?.setAttribute('disabled', 'true');

    try {
        const { currentProjectId, currentFileId } = getState();
        if (!currentProjectId) {
            clearQaState();
            renderQaResults();
            return [];
        }

        const langPair = await resolveGlossaryLangPair();
        const glossaryEntries = filterGlossaryEntriesByLangPair(
            await fetchAllGlossaryEntries(),
            langPair
        );
        const enabledChecks = loadQaPrefs();

        const files = await fetchProjectFiles(currentProjectId);
        const runAll = qaScope === 'all' && files.length >= 2;

        if (!runAll) {
            const segments = await fetchProjectSegments(currentProjectId, currentFileId ? { fileId: currentFileId } : {});
            const issues = runQaOnSegments(segments, {
                tagProfile: getEditorTagProfile(),
                glossaryEntries,
                sourceLang: langPair.sourceLang,
                enabledChecks
            }).map((issue) => ({
                ...issue,
                ...(currentFileId ? { fileId: Number(currentFileId) } : {})
            }));
            setQaRunResults(issues, segments, { scope: 'file' });
            qaStale = false;
            renderQaResults();
            collapseQaChecksAfterRun();
            if (document.getElementById('editor-view-filter')?.value === 'qa_issues') {
                applyEditorFilters();
            }
            return issues;
        }

        const allIssues = [];
        const allSegments = [];
        const displayIndexById = new Map();

        for (const file of files) {
            const fileSegs = await fetchProjectSegments(currentProjectId, { fileId: file.id });
            fileSegs.forEach((seg, idx) => {
                allSegments.push(seg);
                displayIndexById.set(Number(seg.id), idx + 1);
            });
            const filePath = file.relativePath || file.fileName || '';
            const profile = getTagProfileForFormat(file.format);
            const fileIssues = runQaOnSegments(fileSegs, {
                tagProfile: profile,
                glossaryEntries,
                sourceLang: langPair.sourceLang,
                enabledChecks
            });
            for (const issue of fileIssues) {
                allIssues.push({
                    ...issue,
                    fileId: Number(file.id),
                    filePath
                });
            }
        }

        setQaRunResults(allIssues, allSegments, { scope: 'all', displayIndexById });
        qaStale = false;
        renderQaResults();
        collapseQaChecksAfterRun();

        if (document.getElementById('editor-view-filter')?.value === 'qa_issues') {
            applyEditorFilters();
        }
        return allIssues;
    } finally {
        qaRunning = false;
        runBtn?.removeAttribute('disabled');
        syncQaRunButtonState();
    }
}

/** Marks previous QA results stale after edits instead of auto-running on every keystroke. */
export function scheduleQaRefreshIfActive() {
    if (!getState('currentProjectId')) return;
    if (!hasQaRun()) return;
    if (!qaStale) {
        qaStale = true;
        renderQaResults();
    }
}

/** Rebuilds the QA panel copy after a language change. */
export function refreshQaPanelLanguage() {
    renderCheckToggles();
    renderQaResults();
    syncQaRunButtonState();
    updatePseudoModalCopy();
    updatePseudoPreview();
}

/** Collapses the checks card after the first run so the issues stay in view. */
function collapseQaChecksAfterRun() {
    const card = document.getElementById('qa-checks-collapse');
    const toggle = document.getElementById('qa-checks-toggle');
    if (!card || !toggle || card.dataset.userToggled === '1') return;
    card.classList.remove('is-expanded');
    toggle.setAttribute('aria-expanded', 'false');
}

/** Saves the QA panel checkboxes and filters cached results or marks stale until re-run. */
function saveQaChecksFromPanel() {
    const inputs = document.querySelectorAll('#qa-checks-list [data-qa-check]');
    /** @type {Partial<Record<import('../core/qaPrefs.js').QaCheckId, boolean>>} */
    const prefs = {};
    inputs.forEach((input) => {
        if (!(input instanceof HTMLInputElement) || !input.dataset.qaCheck) return;
        prefs[input.dataset.qaCheck] = input.checked;
    });
    if (Object.keys(prefs).length) saveQaPrefs(prefs);
    renderCheckToggles();
    if (hasQaRun()) qaStale = true;
    renderQaResults();
}

/** Keeps cached `All files` QA results intact when switching files inside a project. */
export function syncQaPanelForFileSwitch() {
    syncQaScopeBar();
    renderQaResults();
    syncQaRowIndicators();
    syncQaRunButtonState();
}

/** Clears cached QA and AI QA results (e.g. on new file load). */
export function resetQaCache() {
    clearQaState();
    clearAiQaResults();
    qaStale = false;
    const card = document.getElementById('qa-checks-collapse');
    const toggle = document.getElementById('qa-checks-toggle');
    if (card && toggle) {
        delete card.dataset.userToggled;
        card.classList.add('is-expanded');
        toggle.setAttribute('aria-expanded', 'true');
    }
    renderQaResults();
    syncQaRowIndicators();
    syncQaRunButtonState();
}

/**
 * Called when user selects the qa_issues view filter — forces a full run.
 * @returns {Promise<void>}
 */
export async function ensureQaForViewFilter() {
    await runQaChecksFull();
}

function updatePseudoPreview() {
    const preview = document.getElementById('pseudoExportPreview');
    if (!preview) return;
    const expand = document.getElementById('pseudoOptExpand') instanceof HTMLInputElement
        ? document.getElementById('pseudoOptExpand').checked
        : true;
    const brackets = document.getElementById('pseudoOptBrackets') instanceof HTMLInputElement
        ? document.getElementById('pseudoOptBrackets').checked
        : true;
    const sample = t('pseudo_modal_sample_source');
    const base = sample && sample !== 'pseudo_modal_sample_source'
        ? sample
        : 'Save changes for {name}';
    preview.textContent = pseudoTranslateText(base, {
        profile: getEditorTagProfile(),
        expand,
        brackets
    });
}

function updatePseudoModalCopy() {
    const desc = document.getElementById('pseudoExportDesc');
    if (desc) {
        const fileName = buildPseudoExportFilename(getState('currentFileName') || 'export');
        desc.textContent = formatMessage(t('pseudo_modal_desc'), { filename: fileName });
    }
}

function openPseudoExportModal() {
    if (!getState('currentProjectId')) return;
    const modal = document.getElementById('pseudoExportModal');
    if (!modal) return;
    updatePseudoModalCopy();
    updatePseudoPreview();
    modal.classList.remove('hidden');
    document.getElementById('pseudoExportConfirmBtn')?.focus();
}

function closePseudoExportModal() {
    const modal = document.getElementById('pseudoExportModal');
    if (!modal) return;
    modal.classList.add('hidden');
}

async function applyAiQaSuggestion(segmentId) {
    const finding = aiQaFindings.find((f) => f.segmentId === segmentId);
    if (!finding || !finding.suggestion) return;
    const providerId = getAiProvider();
    const provider = getProvider(providerId);
    const aiMeta = {
        runId: createAiRunId(),
        origin: 'rewrite',
        provider: providerId,
        model: getAiModel(providerId) || provider?.defaultModel || '',
        providerClass: resolveProviderClass(providerId),
        generatedAt: Date.now(),
        sourceHash: hashForAiMeta(finding.source)
    };
    await applyBatchSegmentChanges(
        [
            {
                segmentId: finding.segmentId,
                blockId: finding.blockId,
                sentenceIndex: finding.sentenceIndex,
                before: finding.target,
                after: finding.suggestion,
                aiMeta
            }
        ],
        { markAsAiDraft: true }
    );
    aiQaFindings = aiQaFindings.filter((f) => f.segmentId !== segmentId);
    renderAiQaResults();
    navigateToSegmentById(segmentId, { flash: true });
}

/** Wires QA panel controls, opt-in AI QA, and the Pseudo-translate modal. */
export function initQaPanel() {
    if (panelEventsBound) return;
    panelEventsBound = true;

    renderCheckToggles();
    renderQaResults();
    syncQaRunButtonState();

    document.getElementById('qa-run-btn')?.addEventListener('click', () => {
        void runQaChecksFull();
    });

    document.getElementById('qa-ai-run-btn')?.addEventListener('click', () => {
        void runAiLinguisticQa();
    });

    document.getElementById('qa-ai-stop-btn')?.addEventListener('click', () => {
        aiQaAbort?.abort();
    });

    document.getElementById('qa-checks-toggle')?.addEventListener('click', () => {
        const card = document.getElementById('qa-checks-collapse');
        const toggle = document.getElementById('qa-checks-toggle');
        if (!card || !toggle) return;
        const open = !card.classList.contains('is-expanded');
        card.classList.toggle('is-expanded', open);
        toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
        card.dataset.userToggled = '1';
    });

    document.getElementById('qa-checks-list')?.addEventListener('change', (event) => {
        const input = event.target;
        if (!(input instanceof HTMLInputElement) || !input.dataset.qaCheck) return;
        saveQaChecksFromPanel();
    });

    document.getElementById('qa-scope-current-btn')?.addEventListener('click', () => {
        if (qaScope === 'file') return;
        qaScope = 'file';
        syncQaScopeBar();
        if (hasQaRun()) void runQaChecksFull();
    });

    document.getElementById('qa-scope-all-btn')?.addEventListener('click', () => {
        if (qaScope === 'all') return;
        qaScope = 'all';
        syncQaScopeBar();
        if (hasQaRun()) void runQaChecksFull();
    });

    document.getElementById('qa-issue-list')?.addEventListener('click', (event) => {
        const btn = event.target.closest?.('[data-segment-id]');
        if (!btn) return;
        const segmentId = Number(btn.getAttribute('data-segment-id'));
        if (!segmentId) return;
        const fileId = Number(btn.getAttribute('data-file-id'));
        const activeFileId = Number(getState('currentFileId'));
        if (Number.isFinite(fileId) && fileId > 0 && fileId !== activeFileId) {
            void switchProjectFile(fileId, { focusSegmentId: segmentId });
            return;
        }
        navigateToSegmentById(segmentId, { flash: true });
    });

    document.getElementById('qa-ai-results')?.addEventListener('click', (event) => {
        const target = event.target;
        if (!(target instanceof Element)) return;

        if (target.closest('#qa-ai-clear-btn')) {
            clearAiQaResults();
            return;
        }
        const dismissBtn = target.closest('[data-ai-qa-dismiss]');
        if (dismissBtn) {
            const segId = Number(dismissBtn.getAttribute('data-ai-qa-dismiss'));
            aiQaFindings = aiQaFindings.filter((f) => f.segmentId !== segId);
            renderAiQaResults();
            return;
        }
        const applyBtn = target.closest('[data-ai-qa-apply]');
        if (applyBtn) {
            const segId = Number(applyBtn.getAttribute('data-ai-qa-apply'));
            if (segId) void applyAiQaSuggestion(segId);
            return;
        }
        const jumpBtn = target.closest('[data-ai-qa-jump]');
        if (jumpBtn) {
            const segId = Number(jumpBtn.getAttribute('data-ai-qa-jump'));
            if (segId) navigateToSegmentById(segId, { flash: true });
        }
    });

    document.getElementById('qa-pseudo-export-btn')?.addEventListener('click', openPseudoExportModal);
    document.getElementById('pseudoExportCloseBtn')?.addEventListener('click', closePseudoExportModal);
    document.getElementById('pseudoExportCancelBtn')?.addEventListener('click', closePseudoExportModal);
    document.getElementById('pseudoOptExpand')?.addEventListener('change', updatePseudoPreview);
    document.getElementById('pseudoOptBrackets')?.addEventListener('change', updatePseudoPreview);
    document.getElementById('pseudoExportConfirmBtn')?.addEventListener('click', async () => {
        const expand = document.getElementById('pseudoOptExpand') instanceof HTMLInputElement
            ? document.getElementById('pseudoOptExpand').checked
            : true;
        const brackets = document.getElementById('pseudoOptBrackets') instanceof HTMLInputElement
            ? document.getElementById('pseudoOptBrackets').checked
            : true;
        closePseudoExportModal();
        await exportPseudoTranslatedFile({ expand, brackets });
    });
    document.getElementById('pseudoExportModal')?.addEventListener('click', (event) => {
        if (event.target === event.currentTarget) closePseudoExportModal();
    });
    document.addEventListener('keydown', (event) => {
        if (event.key !== 'Escape') return;
        const modal = document.getElementById('pseudoExportModal');
        if (modal && !modal.classList.contains('hidden')) {
            closePseudoExportModal();
        }
    });

    document.getElementById('editor-container')?.addEventListener('click', (event) => {
        const gutter = event.target.closest?.('.segment-qa-gutter');
        if (!gutter) return;
        const row = gutter.closest('.segment-row-wrap')?.querySelector('.segment-row');
        const segmentId = Number(row?.dataset.segmentId);
        if (segmentId) navigateToSegmentById(segmentId, { flash: true });
    });

    document.addEventListener('algoloc:view-ai-change', syncQaAiVisibility);
    document.addEventListener('algoloc:ai-connected-change', syncQaAiVisibility);
}
