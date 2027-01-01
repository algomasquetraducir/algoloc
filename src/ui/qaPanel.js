// src/ui/qaPanel.js
// QA Checks right-pane panel: run structural checks, list issues, navigate to segments.

import { getState } from '../core/state.js';
import { t, tp } from '../core/i18n.js';
import { runQaOnSegments } from '../core/qaChecks.js';
import {
    setQaRunResults,
    getLastQaIssues,
    getSegmentIdsWithQaIssues,
    getQaSegmentById,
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
import { fetchProjectSegments } from '../core/projectStore.js';
import { fetchAllGlossaryEntries, filterGlossaryEntriesByLangPair } from '../core/glossaryStore.js';
import { resolveGlossaryLangPair } from './glossaryHighlight.js';
import { getEditorTagProfile } from '../core/inlineTokens.js';
import { formatQaIssueMessage } from '../core/qaIssueText.js';
import { navigateToSegmentById } from './editor.js';
import { getAllEditorSegments } from './editorStore.js';
import { applyEditorFilters, syncQaIssuesViewFilterOption } from './editorFilter.js';

let panelEventsBound = false;
let qaRunning = false;
let qaStale = false;

function escapeHtml(text) {
    return String(text ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}

/**
 * @param {string} template
 * @param {Record<string, string>} vars
 * @returns {string}
 */
function formatMessage(template, vars) {
    return Object.entries(vars).reduce(
        (text, [key, value]) => text.replace(`{${key}}`, value ?? ''),
        template
    );
}

export { getLastQaIssues, getSegmentIdsWithQaIssues };

/**
 * @param {import('../core/qaPrefs.js').QaCheckId} checkId
 * @returns {string}
 */
function checkLabel(checkId) {
    return t(`qa_check_${checkId}`);
}

function segmentLabel(segmentId) {
    const seg = getQaSegmentById(segmentId);
    const row = document.querySelector(
        `#editor-container .segment-row[data-segment-id="${segmentId}"] .segment-id-num`
    );
    const display = row?.textContent?.trim();
    const num = display || (seg ? String(Number(seg.sentenceIndex ?? 0) + 1) : String(segmentId));
    const named = formatMessage(t('qa_issue_segment'), { id: num });
    const context = seg?.contextLabel || '';
    return context ? `${named} · ${context}` : named;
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

/** Renders the issue list from cached results. */
function renderQaResults() {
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

    summaryEl.innerHTML = `
      <p class="qa-summary-total">${escapeHtml(tp('editor_qa_issue_total', total))}</p>
      ${staleNote}
    `;

    const grouped = new Map();
    visibleIssues.forEach((issue) => {
        if (!grouped.has(issue.checkId)) grouped.set(issue.checkId, []);
        grouped.get(issue.checkId).push(issue);
    });

    listEl.innerHTML = [...grouped.entries()].map(([checkId, issues]) => `
      <section class="qa-issue-group" data-qa-check-id="${checkId}" aria-label="${escapeHtml(checkLabel(checkId))}">
        <h3 class="qa-issue-group-title">${escapeHtml(checkLabel(checkId))}: <span class="qa-issue-group-count">${issues.length}</span></h3>
        <ul class="qa-issue-group-list">
          ${issues.map((issue) => `
            <li>
              <button type="button" class="qa-issue-row" data-segment-id="${issue.segmentId}">
                <span class="qa-issue-segment">${escapeHtml(segmentLabel(issue.segmentId))}</span>
                <span class="qa-issue-detail">${escapeHtml(formatQaIssueMessage(issue))}</span>
              </button>
            </li>
          `).join('')}
        </ul>
      </section>
    `).join('');

    syncQaRowIndicators();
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

/** Enables Run QA checks when a project is loaded. */
export function syncQaRunButtonState() {
    const runBtn = document.getElementById('qa-run-btn');
    if (!runBtn) return;
    const hasProject = Boolean(getState('currentProjectId'));
    runBtn.disabled = !hasProject;
    runBtn.textContent = t(hasProject && hasQaRun() ? 'editor_qa_run_again_btn' : 'editor_qa_run_btn');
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
        const { currentProjectId } = getState();
        if (!currentProjectId) {
            clearQaState();
            renderQaResults();
            return [];
        }

        const segments = await fetchProjectSegments(currentProjectId);
        const langPair = await resolveGlossaryLangPair();
        const glossaryEntries = filterGlossaryEntriesByLangPair(
            await fetchAllGlossaryEntries(),
            langPair
        );

        const issues = runQaOnSegments(segments, {
            tagProfile: getEditorTagProfile(),
            glossaryEntries,
            sourceLang: langPair.sourceLang,
            enabledChecks: loadQaPrefs()
        });

        setQaRunResults(issues, segments);
        qaStale = false;
        renderQaResults();
        collapseQaChecksAfterRun();

        if (document.getElementById('editor-view-filter')?.value === 'qa_issues') {
            applyEditorFilters();
        }
        return issues;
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

/** Clears cached QA results (e.g. on new file load). */
export function resetQaCache() {
    clearQaState();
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

/** Wires QA panel controls and issue navigation. */
export function initQaPanel() {
    if (panelEventsBound) return;
    panelEventsBound = true;

    renderCheckToggles();
    renderQaResults();
    syncQaRunButtonState();

    document.getElementById('qa-run-btn')?.addEventListener('click', () => {
        void runQaChecksFull();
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

    document.getElementById('qa-issue-list')?.addEventListener('click', (event) => {
        const btn = event.target.closest?.('[data-segment-id]');
        if (!btn) return;
        const segmentId = Number(btn.getAttribute('data-segment-id'));
        if (!segmentId) return;
        navigateToSegmentById(segmentId, { flash: true });
    });

    document.getElementById('editor-container')?.addEventListener('click', (event) => {
        const gutter = event.target.closest?.('.segment-qa-gutter');
        if (!gutter) return;
        const row = gutter.closest('.segment-row-wrap')?.querySelector('.segment-row');
        const segmentId = Number(row?.dataset.segmentId);
        if (segmentId) navigateToSegmentById(segmentId, { flash: true });
    });
}
