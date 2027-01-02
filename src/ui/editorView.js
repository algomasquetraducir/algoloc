// src/ui/editorView.js
// Editor workspace visibility (drop zone vs loaded project chrome).

import { t } from '../core/i18n.js';
import { runSafe, ErrorContext } from '../core/errorBoundary.js';
import { setInlineNotice } from './inlineNotice.js';
import { clearDropZoneLandingTips, mountDropZoneLandingTips } from './brandCharacters.js';

const UNSUPPORTED_DROP_MS = 4500;
const LEGACY_DROP_MS = 7000;
const ACCEPT_DROP_MS = 300;

const LEGACY_FORMAT_HINT_KEYS = {
    '.xls': 'editor_drop_legacy_xls',
    '.doc': 'editor_drop_legacy_doc',
    '.sdltm': 'editor_drop_legacy_sdltm',
    '.ttx': 'editor_drop_legacy_ttx',
    '.ppt': 'editor_drop_legacy_ppt',
    '.rtf': 'editor_drop_legacy_rtf'
};

/** @type {ReturnType<typeof setTimeout> | null} */
let unsupportedDropTimer = null;
/** @type {ReturnType<typeof setTimeout> | null} */
let unsupportedShakeTimer = null;

/**
 * @param {string} [filename]
 * @returns {string} Extension with a leading dot, or empty.
 */
function sourceFileExtension(filename) {
    const base = String(filename || '').split(/[/\\]/).pop() || '';
    const dot = base.lastIndexOf('.');
    if (dot <= 0 || dot === base.length - 1) return '';
    return base.slice(dot).toLowerCase();
}

/**
 * @param {string} [filename]
 * @returns {{ pablo: string, rafa: string, combined: string, isLegacy: boolean }}
 */
function unsupportedDropCopy(filename) {
    const ext = sourceFileExtension(filename);
    const legacyKey = LEGACY_FORMAT_HINT_KEYS[ext];
    const pablo = t('editor_drop_unsupported_lead');
    const rafa = legacyKey
        ? t(legacyKey)
        : (ext ? t('editor_drop_unsupported_ext', { ext }) : t('editor_drop_unsupported_generic'));
    return { pablo, rafa, combined: `${pablo} ${rafa}`, isLegacy: Boolean(legacyKey) };
}

/**
 * True when the idle drop zone is on screen (no open project chrome).
 * @returns {boolean}
 */
function isDropZoneVisible() {
    const container = document.getElementById('drop-zone-container');
    return Boolean(container && !container.classList.contains('is-hidden'));
}

/**
 * Restores Pablo / Rafa / fallback copy after an unsupported-file flash.
 */
function restoreDropZoneUnsupportedCopy() {
    const pabloBody = document.getElementById('drop-pablo-bubble-body');
    if (pabloBody) {
        pabloBody.setAttribute('data-i18n', 'editor_drop_bubble_action');
        pabloBody.textContent = t('editor_drop_bubble_action');
    }
    const rafaBody = document.getElementById('drop-rafa-bubble-body');
    if (rafaBody) {
        rafaBody.setAttribute('data-i18n', 'editor_drop_bubble_privacy');
        rafaBody.textContent = t('editor_drop_bubble_privacy');
    }
    const fallbackTitle = document.querySelector('#main-drop-zone .drop-title');
    if (fallbackTitle) {
        fallbackTitle.setAttribute('data-i18n', 'editor_drop_title');
        fallbackTitle.textContent = t('editor_drop_title');
    }
    const fallbackDesc = document.querySelector('#main-drop-zone .drop-desc');
    if (fallbackDesc) {
        fallbackDesc.setAttribute('data-i18n', 'editor_drop_desc');
        fallbackDesc.textContent = t('editor_drop_desc');
    }
    const live = document.getElementById('drop-zone-live');
    if (live) live.textContent = '';
    document.getElementById('main-drop-zone')?.classList.remove('is-drop-reject', 'is-drop-accept');
}

/**
 * Clears an in-progress unsupported-file flash (timers + copy).
 */
function clearDropZoneUnsupported() {
    if (unsupportedDropTimer) {
        clearTimeout(unsupportedDropTimer);
        unsupportedDropTimer = null;
    }
    if (unsupportedShakeTimer) {
        clearTimeout(unsupportedShakeTimer);
        unsupportedShakeTimer = null;
    }
    restoreDropZoneUnsupportedCopy();
}

/**
 * Unknown source extension: Pablo + Rafa react in place; toast if the editor is open.
 * @param {string} [filename]
 */
export function notifyUnsupportedSourceFile(filename) {
    const copy = unsupportedDropCopy(filename);
    if (!isDropZoneVisible()) {
        setInlineNotice(document.getElementById('editor-header-area'), copy.combined);
        return;
    }

    if (unsupportedDropTimer) {
        clearTimeout(unsupportedDropTimer);
        unsupportedDropTimer = null;
    }
    if (unsupportedShakeTimer) {
        clearTimeout(unsupportedShakeTimer);
        unsupportedShakeTimer = null;
    }

    const pabloBody = document.getElementById('drop-pablo-bubble-body');
    if (pabloBody) {
        pabloBody.setAttribute('data-i18n', 'editor_drop_unsupported_lead');
        pabloBody.textContent = copy.pablo;
    }
    const rafaBody = document.getElementById('drop-rafa-bubble-body');
    if (rafaBody) {
        rafaBody.removeAttribute('data-i18n');
        rafaBody.textContent = copy.rafa;
    }
    const fallbackTitle = document.querySelector('#main-drop-zone .drop-title');
    if (fallbackTitle) {
        fallbackTitle.setAttribute('data-i18n', 'editor_drop_unsupported_lead');
        fallbackTitle.textContent = copy.pablo;
    }
    const fallbackDesc = document.querySelector('#main-drop-zone .drop-desc');
    if (fallbackDesc) {
        fallbackDesc.removeAttribute('data-i18n');
        fallbackDesc.textContent = copy.rafa;
    }
    const live = document.getElementById('drop-zone-live');
    if (live) live.textContent = copy.combined;

    const dropZone = document.getElementById('main-drop-zone');
    if (dropZone) {
        dropZone.classList.remove('is-drop-reject');
        void dropZone.offsetWidth;
        dropZone.classList.add('is-drop-reject');
        unsupportedShakeTimer = setTimeout(() => {
            unsupportedShakeTimer = null;
            dropZone.classList.remove('is-drop-reject');
        }, 500);
    }

    unsupportedDropTimer = setTimeout(() => {
        unsupportedDropTimer = null;
        restoreDropZoneUnsupportedCopy();
    }, copy.isLegacy ? LEGACY_DROP_MS : UNSUPPORTED_DROP_MS);
}

/**
 * Brief lime pulse when a supported file lands on the idle drop zone.
 * Skips when the editor is already open or the user prefers reduced motion.
 * @returns {Promise<void>}
 */
export function flashDropZoneAccept() {
    if (!isDropZoneVisible()) return Promise.resolve();
    const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;
    if (reduceMotion) return Promise.resolve();

    const dropZone = document.getElementById('main-drop-zone');
    if (!dropZone) return Promise.resolve();

    dropZone.classList.remove('is-drop-reject', 'is-drop-accept', 'drag-over');
    void dropZone.offsetWidth;
    dropZone.classList.add('is-drop-accept');

    return new Promise((resolve) => {
        setTimeout(() => {
            dropZone.classList.remove('is-drop-accept');
            resolve();
        }, ACCEPT_DROP_MS);
    });
}

/**
 * Mounts Pablo (langs) + Rafa (drop) tips while idle; clears when working.
 * Fallback title/desc stay in the DOM for a11y + short viewports.
 * @param {boolean} idle
 */
function syncDropZoneCharacters(idle) {
    if (!idle) {
        clearDropZoneUnsupported();
        clearDropZoneLandingTips();
        return;
    }
    mountDropZoneLandingTips();
}

/**
 * Shows or hides the right pane and its vertical resizer (idle drop is full-width).
 * Instant: no animation. Format-agnostic; called from reveal/hide workspace.
 * @param {boolean} visible
 */
function setRightPaneVisible(visible) {
    document.getElementById('pane-right')?.classList.toggle('is-hidden', !visible);
    document.getElementById('resizer-v')?.classList.toggle('is-hidden', !visible);
}

/**
 * Hides the drop zone and reveals the editor toolbar, stats, segment list, and right pane.
 */
export function revealEditor() {
    const wasIdle = isDropZoneVisible();
    syncDropZoneCharacters(false);
    document.getElementById('drop-zone-container')?.classList.add('is-hidden');
    document.getElementById('editor-header-area')?.classList.remove('is-hidden');
    document.getElementById('editor-container')?.classList.remove('is-hidden');
    document.getElementById('top-stats-area')?.classList.remove('is-hidden');
    setRightPaneVisible(true);
    if (
        wasIdle &&
        typeof window !== 'undefined' &&
        typeof window.history?.pushState === 'function' &&
        window.history.state?.algolocView !== 'editor'
    ) {
        window.history.pushState(
            { algolocView: 'editor' },
            '',
            window.location.pathname + window.location.search + window.location.hash
        );
    }
}

/**
 * Shows the drop zone and hides loaded-project chrome (right pane included).
 */
export function hideEditorWorkspace() {
    document.getElementById('drop-zone-container')?.classList.remove('is-hidden');
    document.getElementById('editor-header-area')?.classList.add('is-hidden');
    document.getElementById('editor-container')?.classList.add('is-hidden');
    document.getElementById('top-stats-area')?.classList.add('is-hidden');
    setRightPaneVisible(false);
    import('./resourceSearch.js').then((mod) => mod.closeResourceSearch()).catch(() => {});
    import('./resourceWindow.js').then((mod) => mod.closeResourceWindow()).catch(() => {});
    import('./previewPanel.js').then((mod) => mod.teardownPreviewForWorkspaceExit()).catch(() => {});
    import('./tooltip.js').then((mod) => mod.hideTooltip?.()).catch(() => {});
    const brandLink = document.getElementById('brand-return-link');
    if (brandLink instanceof HTMLElement && document.activeElement === brandLink) {
        brandLink.blur();
    }
    import('./fileSwitcher.js').then((mod) => {
        mod.closeFileSwitcher?.({ restoreFocus: false });
        mod.renderEndOfFileBar?.();
    }).catch(() => {});
    syncDropZoneCharacters(true);
    import('./projectRecents.js').then((mod) => mod.renderProjectRecents()).catch(() => {});
}

/**
 * Runs after a file is loaded: reveal chrome, render segments, refresh stats.
 */
export async function onEditorProjectReady() {
    revealEditor();
    await runSafe(async () => {
        const { ensureEmptyTmGlossary } = await import('../core/resourceSession.js');
        await ensureEmptyTmGlossary();
        const { renderSegments } = await import('./editor.js');
        await renderSegments();
        const { updateStatsDisplay } = await import('./stats.js');
        updateStatsDisplay();
        const { refreshFileSwitcher, renderEndOfFileBar } = await import('./fileSwitcher.js');
        refreshFileSwitcher();
        renderEndOfFileBar();
        const { updateExportMenuState } = await import('./export.js');
        updateExportMenuState();
        const { refreshStatLangPairChip } = await import('./projectLangPairUi.js');
        const { renderTmPanel } = await import('./tmPanel.js');
        const { renderGlossaryPanel } = await import('./glossaryPanel.js');
        await Promise.all([
            refreshStatLangPairChip(),
            renderTmPanel(),
            renderGlossaryPanel()
        ]);
        const { refreshAiPanel } = await import('./aiPanel.js');
        refreshAiPanel();
        const { refreshFeedbackPanel } = await import('./feedbackPanel.js');
        await refreshFeedbackPanel();
        const { applyViewChrome } = await import('./viewMenu.js');
        applyViewChrome();
        const { refreshPreviewForProject } = await import('./previewPanel.js');
        refreshPreviewForProject();
        const { syncDocumentTitle } = await import('./pageTitle.js');
        syncDocumentTitle();
        setTimeout(() => {
            void import('./qaPanel.js')
                .then(({ syncQaPanelForFileSwitch }) => syncQaPanelForFileSwitch?.())
                .catch(() => {});
        }, 0);
    }, ErrorContext.RENDER);
}

/** Call once when the editor shell boots with no project. */
export function initDropZoneCharacters() {
    const container = document.getElementById('drop-zone-container');
    if (container && !container.classList.contains('is-hidden')) {
        syncDropZoneCharacters(true);
    }
}
