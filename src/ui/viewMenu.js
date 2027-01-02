// View menu: which panels are on. Pane, QA, and AI are browser preferences
// (default on; localStorage '0' hides). Review is remembered per project.

import { getState } from '../core/state.js';
import { activateEditorTab } from './editorShell.js';

const PANE_KEY = 'algoloc_view_pane';
const AI_KEY = 'algoloc_view_ai';
const QA_KEY = 'algoloc_view_qa';
const PREVIEW_KEY = 'algoloc_view_preview';
const REVIEW_KEY = 'algoloc_view_review_projects';

function reviewMap() {
    try {
        const parsed = JSON.parse(localStorage.getItem(REVIEW_KEY) || '{}');
        return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
        return {};
    }
}

function reviewOnForCurrentProject() {
    const projectId = getState('currentProjectId');
    if (!projectId) return false;
    return Boolean(reviewMap()[projectId]);
}

function setReviewForCurrentProject(on) {
    const projectId = getState('currentProjectId');
    if (!projectId) return;
    const map = reviewMap();
    if (on) map[projectId] = 1;
    else delete map[projectId];
    localStorage.setItem(REVIEW_KEY, JSON.stringify(map));
}

/**
 * Removes a deleted project ID from localStorage Review-mode tracking.
 * @param {number|string|null|undefined} projectId
 */
export function removeReviewForProject(projectId) {
    if (projectId == null || projectId === '') return;
    try {
        const map = reviewMap();
        if (!(projectId in map)) return;
        delete map[projectId];
        localStorage.setItem(REVIEW_KEY, JSON.stringify(map));
    } catch {
        /* ignore storage errors */
    }
}

function setCheck(id, on) {
    const el = document.getElementById(id);
    if (!el) return;
    el.classList.toggle('is-checked', on);
    el.setAttribute('aria-checked', on ? 'true' : 'false');
}

/** Resolves whether View > Local AI is enabled (default ON; localStorage '0' hides). */
export function isViewAiEnabled() {
    return localStorage.getItem(AI_KEY) !== '0';
}

/** Toggles the shared View > Local AI preference and refreshes all AI-gated UI chrome. */
export function toggleViewAi() {
    const next = isViewAiEnabled() ? '0' : '1';
    localStorage.setItem(AI_KEY, next);
    applyViewChrome();
}

/** Applies saved View choices to the tabs and the side pane. */
export function applyViewChrome() {
    const paneOn = localStorage.getItem(PANE_KEY) !== '0';
    const aiOn = isViewAiEnabled();
    const qaOn = localStorage.getItem(QA_KEY) !== '0';
    const previewOn = localStorage.getItem(PREVIEW_KEY) !== '0';
    const reviewOn = reviewOnForCurrentProject();

    document.body.classList.toggle('view-pane-off', !paneOn);
    document.body.classList.toggle('view-ai-on', aiOn);
    document.body.classList.toggle('view-qa-on', qaOn);
    document.body.classList.toggle('view-preview-off', !previewOn);
    if (reviewOn) document.body.dataset.review = 'on';
    else delete document.body.dataset.review;

    const aiBtn = document.querySelector('#editor-app [data-editor-tab="ai"]');
    const qaBtn = document.querySelector('#editor-app [data-editor-tab="qa"]');
    const reviewBtn = document.querySelector('#editor-app [data-editor-tab="feedback"]');
    if (aiBtn) {
        aiBtn.hidden = !aiOn;
        aiBtn.classList.toggle('is-mode-hidden', !aiOn);
    }
    if (qaBtn) {
        qaBtn.hidden = !qaOn;
        qaBtn.classList.toggle('is-mode-hidden', !qaOn);
    }
    if (reviewBtn) {
        reviewBtn.hidden = !reviewOn;
        reviewBtn.classList.toggle('is-mode-hidden', !reviewOn);
    }

    setCheck('view-toggle-pane', paneOn);
    setCheck('view-toggle-ai', aiOn);
    setCheck('view-toggle-qa', qaOn);
    setCheck('view-toggle-preview', previewOn);
    setCheck('view-toggle-review', reviewOn);

    const active = document.querySelector('#editor-app [data-editor-tab].active');
    if (active?.hidden) activateEditorTab('tm-glossary');

    const reviewItem = document.getElementById('view-toggle-review');
    if (reviewItem) reviewItem.setAttribute('aria-disabled', getState('currentProjectId') ? 'false' : 'true');

    import('./editorFilter.js').then((mod) => mod.refreshViewFilterOptions()).catch(() => {});
    import('./feedbackPanel.js').then((mod) => mod.syncFeedbackRowIndicators()).catch(() => {});
    import('./aiSuggestionBox.js').then((mod) => mod.syncAiSuggestionTriggers()).catch(() => {});
    import('./qaPanel.js').then((mod) => mod.syncQaAiVisibility?.()).catch(() => {});
    import('./previewPanel.js').then((mod) => mod.syncPreviewChromeFromViewMenu()).catch(() => {});
    document.dispatchEvent(new CustomEvent('algoloc:view-ai-change', { detail: { enabled: aiOn } }));
}

function bindToggle(id, apply) {
    document.getElementById(id)?.addEventListener('click', (event) => {
        event.preventDefault();
        apply();
        applyViewChrome();
    });
}

/** Wires the View menu. */
export function initViewMenu() {
    bindToggle('view-toggle-pane', () => {
        const next = localStorage.getItem(PANE_KEY) === '0' ? '1' : '0';
        localStorage.setItem(PANE_KEY, next);
    });
    bindToggle('view-toggle-ai', () => {
        const next = isViewAiEnabled() ? '0' : '1';
        localStorage.setItem(AI_KEY, next);
    });
    bindToggle('view-toggle-qa', () => {
        const next = localStorage.getItem(QA_KEY) === '0' ? '1' : '0';
        localStorage.setItem(QA_KEY, next);
    });
    bindToggle('view-toggle-preview', () => {
        const next = localStorage.getItem(PREVIEW_KEY) === '0' ? '1' : '0';
        localStorage.setItem(PREVIEW_KEY, next);
    });
    bindToggle('view-toggle-review', () => {
        if (!getState('currentProjectId')) return;
        setReviewForCurrentProject(!reviewOnForCurrentProject());
    });
    document.addEventListener('algoloc:toggle-view-ai', () => {
        toggleViewAi();
    });
    applyViewChrome();
}
