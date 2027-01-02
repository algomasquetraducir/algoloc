// src/ui/previewPanel.js
// Bottom Live Preview drawer + separate view-only window controller.
// 100% local, zero-script, zero-network sandboxed iframe rendering.

import { getState } from '../core/state.js';
import { t, tp } from '../core/i18n.js';
import { getBinaryZipForPreview } from '../core/fileManager.js';
import { resolveTmLangPair } from '../core/tmStore.js';
import {
    buildPreviewDocument,
    formatSegmentInnerHtml,
    getEntryPlainText,
    getSegmentDisplayData
} from '../core/preview/previewFormatters.js';
import { setInlineNotice } from './inlineNotice.js';
import { escapeHtml } from '../core/feedbackDiff.js';

const OPEN_KEY = 'algoloc_preview_open';
const MODE_KEY = 'algoloc_preview_mode';
const HEIGHT_KEY = 'algoloc_preview_height';
const VIEW_KEY = 'algoloc_view_preview';
const HIDDEN_COLS_KEY_PREFIX = 'algoloc_preview_hidden_cols_';
const DEFAULT_HEIGHT_PCT = 42;
const MIN_HEIGHT_PCT = 24;
const MAX_HEIGHT_PCT = 62;
const PATCH_DEBOUNCE_MS = 180;

let previewInitialized = false;
let isExpanded = false;
/** @type {'target' | 'source' | 'both'} */
let previewMode = 'target';
let currentSectionId = '';
/** @type {Array<{ id: string, label: string }>} */
let currentSections = [];
/** @type {Map<number, string>} */
let sectionForBlock = new Map();
/** @type {Map<string, Set<number>>} */
let hiddenColsBySheet = new Map();
/** @type {Set<string>} */
let hiddenColsTouchedSheets = new Set();
/** @type {Array<string>} */
let activeObjectUrls = [];
let activeBlockIndex = -1;
let activeSegIndex = -1;
let renderSeq = 0;

/** @type {ReturnType<typeof setTimeout> | null} */
let patchTimer = null;
/** @type {Map<string, { entryIndex: number, segIndex: number }>} */
const pendingPatches = new Map();

/** @type {Window | null} */
let detachedWindow = null;
let scrollSyncLock = false;
let suppressNextPreviewScroll = false;
let suppressScrollTimer = null;
/** @type {MutationObserver | null} */
let themeObserver = null;

function isViewPreviewEnabled() {
    return localStorage.getItem(VIEW_KEY) !== '0';
}

function getCurrentTheme() {
    return document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light';
}

function hasLoadedDocument() {
    const blocks = getState('documentBlocks');
    return Array.isArray(blocks) && blocks.length > 0 && Boolean(getState('currentProjectId'));
}

function loadSavedHeightPct() {
    const raw = parseFloat(localStorage.getItem(HEIGHT_KEY) || '');
    if (!Number.isFinite(raw)) return DEFAULT_HEIGHT_PCT;
    return Math.max(MIN_HEIGHT_PCT, Math.min(MAX_HEIGHT_PCT, raw));
}

function saveHeightPct(pct) {
    const clamped = Math.max(MIN_HEIGHT_PCT, Math.min(MAX_HEIGHT_PCT, pct));
    localStorage.setItem(HEIGHT_KEY, String(Math.round(clamped * 10) / 10));
    return clamped;
}

function revokeObjectUrls() {
    for (const url of activeObjectUrls) {
        try {
            URL.revokeObjectURL(url);
        } catch {
            /* ignore */
        }
    }
    activeObjectUrls = [];
}

function getPreviewLabels() {
    return {
        readingPass: t('preview_reading_pass_label'),
        slide: (index) => t('preview_slide_label', { index }),
        notes: t('preview_notes_label'),
        chapter: (index) => t('preview_chapter_label', { index }),
        sheet: (index) => t('preview_sheet_label', { index }),
        sheetWindow: (start, end, total) => t('preview_sheet_window_note', { start, end, total }),
        hideCol: (col) => t('preview_hide_column_aria', { col }),
        showAllCols: t('preview_show_all_columns'),
        hiddenSheet: t('sheet_hidden_tag'),
        cell: t('preview_sheet_cell_col'),
        source: t('preview_mode_source'),
        target: t('preview_mode_target'),
        missingImage: t('preview_missing_image')
    };
}

function isDetachedOpen() {
    return Boolean(detachedWindow && !detachedWindow.closed);
}

function isPreviewRenderingActive() {
    if (!hasLoadedDocument() || !isViewPreviewEnabled()) return false;
    return isExpanded || isDetachedOpen();
}

/** Applies persisted height percentage to the docked bottom drawer. */
export function applySavedPreviewHeight() {
    const drawer = document.getElementById('preview-drawer');
    if (!drawer) return;
    drawer.style.height = `${loadSavedHeightPct()}%`;
}

/** Syncs mode buttons, section selector, collapsed handle, and body classes. */
function syncPreviewChrome() {
    const loaded = hasLoadedDocument();
    const enabled = isViewPreviewEnabled();
    const detached = isDetachedOpen();

    const drawer = document.getElementById('preview-drawer');
    const resizer = document.getElementById('resizer-preview-h');
    const handle = document.getElementById('preview-collapsed-handle');
    const detachedBar = document.getElementById('preview-detached-bar');

    const showDrawer = loaded && enabled && isExpanded && !detached;
    const showHandle = loaded && enabled && !isExpanded && !detached;
    const showDetachedBar = loaded && enabled && detached;

    drawer?.classList.toggle('is-hidden', !showDrawer);
    resizer?.classList.toggle('is-hidden', !showDrawer);
    handle?.classList.toggle('is-hidden', !showHandle);
    handle?.setAttribute('aria-expanded', showDrawer ? 'true' : 'false');
    detachedBar?.classList.toggle('is-hidden', !showDetachedBar);

    document.body.classList.toggle('preview-drawer-open', showDrawer);

    if (showDrawer) {
        applySavedPreviewHeight();
    }

    syncModeButtons(document);
    syncSectionSelect(document);
    if (detached && detachedWindow?.document) {
        syncModeButtons(detachedWindow.document);
        syncSectionSelect(detachedWindow.document);
        syncDetachedWindowTheme();
    }
}

function syncModeButtons(doc) {
    doc.querySelectorAll('[data-preview-mode]').forEach((btn) => {
        const mode = btn.getAttribute('data-preview-mode');
        const active = mode === previewMode;
        btn.classList.toggle('is-active', active);
        btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
}

function syncSectionSelect(doc) {
    const wrap = doc.getElementById('preview-section-wrap');
    const select = doc.getElementById('preview-section-select');
    if (!wrap || !select) return;

    if (currentSections.length <= 1) {
        wrap.classList.add('is-hidden');
        select.innerHTML = '';
        return;
    }

    wrap.classList.remove('is-hidden');
    const existingOptions = Array.from(select.options).map((o) => `${o.value}|${o.textContent}`).join('\n');
    const desiredOptions = currentSections.map((s) => `${s.id}|${s.label}`).join('\n');
    if (existingOptions !== desiredOptions) {
        select.innerHTML = '';
        for (const sec of currentSections) {
            const opt = doc.createElement('option');
            opt.value = sec.id;
            opt.textContent = sec.label;
            select.appendChild(opt);
        }
    }
    if (currentSectionId && select.value !== currentSectionId) {
        select.value = currentSectionId;
    }
}

function getActiveViewportHost() {
    if (isDetachedOpen() && detachedWindow?.document) {
        return {
            doc: detachedWindow.document,
            viewport: detachedWindow.document.getElementById('preview-viewport')
        };
    }
    return {
        doc: document,
        viewport: document.getElementById('preview-viewport')
    };
}

/**
 * Returns active preview iframe elements inside the current host (docked or detached).
 * @returns {Array<{ iframe: HTMLIFrameElement, role: 'target' | 'source' }>}
 */
function getActiveIframes() {
    const { viewport } = getActiveViewportHost();
    if (!viewport) return [];
    return Array.from(viewport.querySelectorAll('iframe[data-preview-role]')).map((iframe) => ({
        iframe,
        role: iframe.getAttribute('data-preview-role') === 'source' ? 'source' : 'target'
    }));
}

/**
 * Attaches click-to-segment navigation and scroll sync inside a sandboxed iframe.
 * Safely wrapped in try/catch for browsers that restrict opaque `file://` frame access.
 * @param {HTMLIFrameElement} iframe
 * @param {'target' | 'source'} role
 */
function wireIframeInteractions(iframe, role) {
    let innerDoc;
    try {
        innerDoc = iframe.contentDocument;
    } catch {
        return;
    }
    if (!innerDoc) return;

    innerDoc.addEventListener('mousedown', (event) => {
        const resizer = event.target?.closest?.('[data-al-resize-col]');
        if (!resizer) return;
        const th = resizer.closest('th');
        const table = th?.closest('table');
        if (!th || !table) return;
        event.preventDefault();
        event.stopPropagation();

        const startTableWidth = Math.round(table.getBoundingClientRect().width);
        if (table.style.tableLayout !== 'fixed') {
            const headerCells = Array.from(table.querySelectorAll('thead th'));
            let totalWidth = 0;
            headerCells.forEach((cell) => {
                if (cell.classList.contains('is-col-hidden')) return;
                const w = cell.getBoundingClientRect().width;
                cell.style.width = `${w}px`;
                totalWidth += w;
            });
            table.style.width = `${totalWidth}px`;
            table.style.tableLayout = 'fixed';
        }

        const startX = event.clientX;
        const startWidth = th.getBoundingClientRect().width;
        const fixedTableWidth = parseFloat(table.style.width) || startTableWidth;
        const win = innerDoc.defaultView;
        resizer.classList.add('is-resizing');
        innerDoc.body.style.cursor = 'col-resize';
        innerDoc.body.style.userSelect = 'none';

        const onMove = (moveEvent) => {
            const nextWidth = Math.max(48, startWidth + (moveEvent.clientX - startX));
            th.style.width = `${Math.round(nextWidth)}px`;
            table.style.width = `${Math.round(fixedTableWidth + (nextWidth - startWidth))}px`;
        };
        const cleanup = () => {
            resizer.classList.remove('is-resizing');
            innerDoc.body.style.cursor = '';
            innerDoc.body.style.userSelect = '';
            innerDoc.removeEventListener('mousemove', onMove);
            innerDoc.removeEventListener('mouseup', cleanup);
            window.removeEventListener('mouseup', cleanup);
            win?.removeEventListener('blur', cleanup);
        };
        innerDoc.addEventListener('mousemove', onMove);
        innerDoc.addEventListener('mouseup', cleanup);
        window.addEventListener('mouseup', cleanup);
        win?.addEventListener('blur', cleanup);
    });

    innerDoc.addEventListener('click', (event) => {
        const target = event.target;
        if (!target || typeof target.closest !== 'function') return;
        if (target.closest('[data-al-resize-col]')) return;

        const hideBtn = target.closest('[data-al-hide-col]');
        if (hideBtn) {
            event.preventDefault();
            event.stopPropagation();
            const colIdx = Number(hideBtn.getAttribute('data-al-hide-col'));
            if (Number.isInteger(colIdx) && colIdx >= 0) {
                const key = currentSectionId || '__default__';
                let set = hiddenColsBySheet.get(key);
                if (!set) {
                    set = new Set();
                    hiddenColsBySheet.set(key, set);
                }
                set.add(colIdx);
                hiddenColsTouchedSheets.add(key);
                persistHiddenColsForActiveProject();
                applyHiddenColsInActiveIframes(set);
            }
            return;
        }

        const showAllBtn = target.closest('[data-al-show-all-cols]');
        if (showAllBtn) {
            event.preventDefault();
            event.stopPropagation();
            restoreAllPreviewColumns();
            return;
        }

        let segEl = target.closest('[data-al-block]');
        if (!segEl) {
            const tr = target.closest('.al-sheet-table tbody tr');
            segEl = tr?.querySelector('[data-al-block]') || null;
        }
        if (!segEl) return;

        event.preventDefault();
        const blockIdx = Number(segEl.getAttribute('data-al-block'));
        const segIdx = Number(segEl.getAttribute('data-al-seg') || '0');
        if (!Number.isFinite(blockIdx) || blockIdx < 0) return;

        activeBlockIndex = blockIdx;
        activeSegIndex = Number.isFinite(segIdx) && segIdx >= 0 ? segIdx : 0;
        applyActiveHighlightInIframes({ scroll: false });

        suppressNextPreviewScroll = true;
        if (suppressScrollTimer) clearTimeout(suppressScrollTimer);
        suppressScrollTimer = setTimeout(() => {
            suppressScrollTimer = null;
            suppressNextPreviewScroll = false;
        }, 80);

        import('./editor.js').then((mod) => {
            mod.navigateToTranslation(blockIdx, activeSegIndex);
            if (isDetachedOpen()) {
                window.focus();
            }
        }).catch(() => {});
    });

    const getScroller = (d) => d?.querySelector('.al-sheet-layout .al-sheet-wrap') || d?.scrollingElement || d?.documentElement;
    const scrollTarget = innerDoc.querySelector('.al-sheet-layout .al-sheet-wrap') || innerDoc;
    scrollTarget.addEventListener('scroll', () => {
        if (scrollSyncLock || previewMode !== 'both') return;
        const scroller = getScroller(innerDoc);
        if (!scroller) return;
        const maxScroll = scroller.scrollHeight - scroller.clientHeight;
        if (maxScroll <= 0) return;
        const ratio = scroller.scrollTop / maxScroll;

        const others = getActiveIframes().filter((item) => item.role !== role);
        if (!others.length) return;

        scrollSyncLock = true;
        for (const other of others) {
            try {
                const otherDoc = other.iframe.contentDocument;
                const otherScroller = getScroller(otherDoc);
                if (otherScroller) {
                    const otherMax = otherScroller.scrollHeight - otherScroller.clientHeight;
                    if (otherMax > 0) otherScroller.scrollTop = Math.round(ratio * otherMax);
                }
            } catch {
                /* ignore opaque origin */
            }
        }
        requestAnimationFrame(() => {
            scrollSyncLock = false;
        });
    }, { passive: true });

    applyActiveHighlightInIframe(iframe, { scroll: true, instant: true });
    syncShowColsToolbarFromActiveIframes();
}

function syncShowColsToolbarButton(hiddenCount) {
    const count = Math.max(0, Number(hiddenCount) || 0);
    const label = count > 0
        ? tp('preview_show_all_cols_count', count, { count })
        : t('preview_show_all_columns');

    const dockedBtn = document.getElementById('preview-show-cols-btn');
    if (dockedBtn) {
        dockedBtn.classList.toggle('is-hidden', count === 0);
        dockedBtn.setAttribute('aria-label', label);
        dockedBtn.setAttribute('data-tooltip', label);
    }

    if (isDetachedOpen() && detachedWindow?.document) {
        const detachedBtn = detachedWindow.document.getElementById('preview-show-cols-btn');
        if (detachedBtn) {
            detachedBtn.classList.toggle('is-hidden', count === 0);
            detachedBtn.setAttribute('aria-label', label);
            detachedBtn.setAttribute('title', label);
        }
    }
}

function syncShowColsToolbarFromActiveIframes() {
    let hiddenCount = 0;
    const first = getActiveIframes()[0];
    if (first?.iframe) {
        try {
            const innerDoc = first.iframe.contentDocument;
            const table = innerDoc?.querySelector('.al-sheet-table');
            if (table) {
                hiddenCount = table.querySelectorAll('thead th.al-col-head.is-col-hidden').length;
            }
        } catch {
            hiddenCount = 0;
        }
    }
    syncShowColsToolbarButton(hiddenCount);
}

function getHiddenColsStorageKey(projectId, fileId) {
    const pid = Number(projectId);
    const fid = Number(fileId ?? getState('currentFileId'));
    if (Number.isFinite(fid) && fid > 0) {
        return `${HIDDEN_COLS_KEY_PREFIX}${pid}_${fid}`;
    }
    return `${HIDDEN_COLS_KEY_PREFIX}${pid}`;
}

function loadSavedHiddenCols(projectId, fileId) {
    hiddenColsBySheet = new Map();
    hiddenColsTouchedSheets = new Set();
    if (!projectId) return;
    try {
        if (typeof localStorage === 'undefined') return;
        const perFileKey = getHiddenColsStorageKey(projectId, fileId);
        const raw = localStorage.getItem(perFileKey) ?? localStorage.getItem(`${HIDDEN_COLS_KEY_PREFIX}${projectId}`);
        if (!raw) return;
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object') return;
        for (const [key, cols] of Object.entries(parsed)) {
            if (!Array.isArray(cols)) continue;
            const valid = cols.filter((c) => Number.isInteger(c) && c >= 0);
            hiddenColsBySheet.set(key, new Set(valid));
            hiddenColsTouchedSheets.add(key);
        }
    } catch {
        /* ignore corrupt storage */
    }
}

function persistHiddenColsForActiveProject() {
    const projectId = getState('currentProjectId');
    if (!projectId) return;
    try {
        if (typeof localStorage === 'undefined') return;
        /** @type {Record<string, number[]>} */
        const payload = {};
        for (const key of hiddenColsTouchedSheets) {
            const set = hiddenColsBySheet.get(key);
            payload[key] = set ? Array.from(set).filter((c) => Number.isInteger(c) && c >= 0).sort((a, b) => a - b) : [];
        }
        localStorage.setItem(getHiddenColsStorageKey(projectId, getState('currentFileId')), JSON.stringify(payload));
    } catch {
        /* ignore storage quota/privacy errors */
    }
}

function restoreAllPreviewColumns() {
    const key = currentSectionId || '__default__';
    const set = new Set();
    hiddenColsBySheet.set(key, set);
    hiddenColsTouchedSheets.add(key);
    persistHiddenColsForActiveProject();
    applyHiddenColsInActiveIframes(set);
    syncShowColsToolbarButton(0);
}

function applyActiveHighlightInIframe(iframe, { scroll = false, instant = false } = {}) {
    let innerDoc;
    try {
        innerDoc = iframe.contentDocument;
    } catch {
        return;
    }
    if (!innerDoc) return;

    innerDoc.querySelectorAll('.is-active').forEach((el) => el.classList.remove('is-active'));
    if (activeBlockIndex < 0) return;

    const exact = innerDoc.querySelector(
        `[data-al-block="${activeBlockIndex}"][data-al-seg="${Math.max(0, activeSegIndex)}"]`
    );
    const fallback = exact || innerDoc.querySelector(`[data-al-alt-block="${activeBlockIndex}"]`);
    if (!fallback) return;

    fallback.classList.add('is-active');
    if (!scroll) return;

    const performScroll = () => {
        const wrap = innerDoc.querySelector('.al-sheet-layout .al-sheet-wrap');
        if (
            wrap
            && wrap.clientHeight > 0
            && typeof wrap.getBoundingClientRect === 'function'
            && typeof fallback.getBoundingClientRect === 'function'
        ) {
            const wrapRect = wrap.getBoundingClientRect();
            const elRect = fallback.getBoundingClientRect();
            const targetTop = wrap.scrollTop + (elRect.top - wrapRect.top) - (wrap.clientHeight - elRect.height) / 2;
            const maxTop = Math.max(0, wrap.scrollHeight - wrap.clientHeight);
            const clampedTop = Math.max(0, Math.min(maxTop, Math.round(targetTop)));

            let targetLeft = wrap.scrollLeft;
            if (elRect.left < wrapRect.left) {
                targetLeft = Math.max(0, wrap.scrollLeft + (elRect.left - wrapRect.left) - 16);
            } else if (elRect.right > wrapRect.right) {
                const maxLeft = Math.max(0, wrap.scrollWidth - wrap.clientWidth);
                targetLeft = Math.min(maxLeft, wrap.scrollLeft + (elRect.right - wrapRect.right) + 16);
            }

            if (instant || typeof wrap.scrollTo !== 'function') {
                wrap.scrollTop = clampedTop;
                wrap.scrollLeft = Math.round(targetLeft);
            } else {
                wrap.scrollTo({ top: clampedTop, left: Math.round(targetLeft), behavior: 'smooth' });
            }
            return;
        }

        if (typeof fallback.scrollIntoView === 'function') {
            try {
                fallback.scrollIntoView({ block: 'center', inline: 'nearest', behavior: instant ? 'auto' : 'smooth' });
            } catch {
                fallback.scrollIntoView();
            }
        }
    };

    if (instant && typeof requestAnimationFrame === 'function') {
        requestAnimationFrame(() => requestAnimationFrame(performScroll));
    } else {
        performScroll();
    }
}

function applyHiddenColsInActiveIframes(hiddenSet) {
    for (const { iframe } of getActiveIframes()) {
        let innerDoc;
        try {
            innerDoc = iframe.contentDocument;
        } catch {
            continue;
        }
        if (!innerDoc) continue;
        const table = innerDoc.querySelector('.al-sheet-table');
        if (!table) continue;
        const headCells = Array.from(table.querySelectorAll('thead th.al-col-head'));
        let lastVisible = null;
        let hiddenCount = 0;

        headCells.forEach((th) => {
            const col = Number(th.getAttribute('data-al-col'));
            const isProtected = th.getAttribute('data-al-protected') === 'true';
            const hide = !isProtected && hiddenSet.has(col);
            th.classList.toggle('is-col-hidden', hide);
            th.classList.remove('is-last-visible-col');
            if (hide) hiddenCount += 1;
            else lastVisible = th;
        });
        if (lastVisible) lastVisible.classList.add('is-last-visible-col');

        table.querySelectorAll('tbody td[data-al-col]').forEach((td) => {
            const col = Number(td.getAttribute('data-al-col'));
            td.classList.toggle('is-col-hidden', hiddenSet.has(col));
        });

        if (table.style.tableLayout === 'fixed') {
            const sum = headCells
                .filter((th) => !th.classList.contains('is-col-hidden'))
                .reduce((acc, th) => {
                    let w = parseFloat(th.style.width);
                    if (!Number.isFinite(w) || w < 48) {
                        w = th.classList.contains('al-col-text') ? 180 : 110;
                        th.style.width = `${w}px`;
                    }
                    return acc + w;
                }, 0);
            const rowHead = table.querySelector('thead th.al-row-head');
            const rowHeadWidth = rowHead ? (parseFloat(rowHead.style.width) || rowHead.getBoundingClientRect().width || 38) : 0;
            if (sum > 0) table.style.width = `${Math.round(sum + rowHeadWidth)}px`;
        }

        const strip = innerDoc.querySelector('[data-al-sheet-strip]');
        const windowNoteText = innerDoc.querySelector('.al-sheet-window-note')?.textContent?.trim() || '';
        strip?.classList.toggle('is-hidden', !windowNoteText);
    }
    syncShowColsToolbarFromActiveIframes();
}

function applyActiveHighlightInIframes({ scroll = false } = {}) {
    for (const { iframe } of getActiveIframes()) {
        applyActiveHighlightInIframe(iframe, { scroll });
    }
}

/**
 * Resolves project source and target language codes for RTL/lang metadata.
 */
async function resolvePreviewLangPair() {
    const projectId = getState('currentProjectId');
    try {
        if (projectId) {
            const pair = await resolveTmLangPair(projectId);
            if (pair?.sourceLang || pair?.targetLang) {
                return { sourceLang: pair.sourceLang || '', targetLang: pair.targetLang || '' };
            }
        }
    } catch {
        /* fallback to xliff state */
    }
    return {
        sourceLang: getState('xliffSourceLang') || '',
        targetLang: getState('xliffTargetLang') || ''
    };
}

/**
 * Rebuilds the sandboxed preview iframe(s) for the current mode and section.
 */
export async function renderPreview() {
    if (!isPreviewRenderingActive()) return;

    const { doc, viewport } = getActiveViewportHost();
    if (!viewport) return;

    const mySeq = ++renderSeq;
    const fileType = getState('currentFileType') || '';
    const documentBlocks = getState('documentBlocks') || [];
    const state = getState();
    const binaryZip = getBinaryZipForPreview(fileType);
    const theme = getCurrentTheme();
    const labels = getPreviewLabels();
    const { sourceLang, targetLang } = await resolvePreviewLangPair();

    if (mySeq !== renderSeq || !isPreviewRenderingActive()) return;

    const newUrls = [];
    const trackUrl = (url) => newUrls.push(url);

    const modesToRender = previewMode === 'both' ? ['source', 'target'] : [previewMode];
    const sheetKey = currentSectionId || '__default__';
    const sheetHiddenCols = hiddenColsBySheet.get(sheetKey) || null;
    const sheetHiddenTouched = hiddenColsTouchedSheets.has(sheetKey);
    const results = [];
    for (const role of modesToRender) {
        const res = await buildPreviewDocument({
            fileType,
            documentBlocks,
            state,
            binaryZip,
            mode: role,
            sectionId: currentSectionId,
            theme,
            sourceLang,
            targetLang,
            onObjectUrl: trackUrl,
            labels,
            activeBlockIndex,
            hiddenCols: sheetHiddenCols,
            hiddenColsTouched: sheetHiddenTouched
        });
        results.push({ role, res });
    }

    if (mySeq !== renderSeq || !isPreviewRenderingActive()) {
        newUrls.forEach((u) => { try { URL.revokeObjectURL(u); } catch { /* ignore */ } });
        return;
    }

    revokeObjectUrls();
    activeObjectUrls = newUrls;

    const primary = results[results.length - 1]?.res;
    if (primary) {
        currentSections = primary.sections || [];
        currentSectionId = primary.activeSectionId || '';
        sectionForBlock = primary.sectionForBlock || new Map();
        const resolvedKey = currentSectionId || '__default__';
        if (resolvedKey !== sheetKey && hiddenColsTouchedSheets.has(resolvedKey)) {
            // Re-render once with the resolved sheet's saved hidden columns so there is zero flash.
            return renderPreview();
        }
        if (!hiddenColsTouchedSheets.has(resolvedKey) && Array.isArray(primary.seededHiddenCols) && primary.seededHiddenCols.length > 0) {
            hiddenColsBySheet.set(resolvedKey, new Set(primary.seededHiddenCols));
        }
    }

    syncSectionSelect(document);
    if (isDetachedOpen() && detachedWindow?.document) {
        syncSectionSelect(detachedWindow.document);
    }

    viewport.classList.toggle('is-split', previewMode === 'both');
    viewport.innerHTML = '';

    for (const { role, res } of results) {
        const pane = doc.createElement('div');
        pane.className = 'preview-iframe-pane';

        if (previewMode === 'both') {
            const label = doc.createElement('div');
            label.className = 'preview-pane-label';
            const labelKey = role === 'source' ? 'preview_mode_source' : 'preview_mode_target';
            label.setAttribute('data-i18n', labelKey);
            label.textContent = t(labelKey);
            pane.appendChild(label);
        }

        const iframe = doc.createElement('iframe');
        iframe.className = 'preview-iframe';
        iframe.setAttribute('sandbox', 'allow-same-origin');
        iframe.setAttribute('data-preview-role', role);
        iframe.setAttribute('title', role === 'source' ? t('preview_mode_source') : t('preview_mode_target'));
        iframe.addEventListener('load', () => wireIframeInteractions(iframe, role));
        iframe.srcdoc = res.html;
        pane.appendChild(iframe);
        viewport.appendChild(pane);
    }
}

/**
 * Patches a single sentence span (and matching alt placeholder) directly in the
 * live target iframe DOM — zero flicker, zero scroll jump.
 * @param {number} entryIndex
 * @param {number} segIndex
 * @returns {boolean} True when patched in place without needing a full rebuild.
 */
function patchSegmentInDom(entryIndex, segIndex) {
    const fileType = getState('currentFileType') || '';
    const documentBlocks = getState('documentBlocks') || [];
    const entry = documentBlocks[entryIndex];
    if (!entry) return false;

    const targetFrames = getActiveIframes().filter((item) => item.role === 'target');
    if (!targetFrames.length) return true;

    const { text, untranslated } = getSegmentDisplayData(entry, segIndex, 'target');
    const html = formatSegmentInnerHtml(text, fileType);
    const plainAlt = getEntryPlainText(entry, 'target');
    let patchedAny = false;

    for (const { iframe } of targetFrames) {
        let innerDoc;
        try {
            innerDoc = iframe.contentDocument;
        } catch {
            return false;
        }
        if (!innerDoc) return false;

        const span = innerDoc.querySelector(`[data-al-block="${entryIndex}"][data-al-seg="${segIndex}"]`);
        if (span) {
            span.innerHTML = html;
            span.classList.toggle('is-untranslated', untranslated);
            patchedAny = true;
        }

        const altHolder = innerDoc.querySelector(`[data-al-alt-block="${entryIndex}"]`);
        if (altHolder) {
            const labelEl = altHolder.querySelector('.al-img-alt');
            if (labelEl) labelEl.textContent = plainAlt;
            altHolder.setAttribute('aria-label', plainAlt);
            patchedAny = true;
        }
    }

    return patchedAny || !sectionForBlock.size;
}

/**
 * Schedules a debounced live patch after a segment target edit.
 * No-op when Preview is collapsed or hidden.
 * @param {number} entryIndex
 * @param {number} segIndex
 */
export function schedulePreviewSegmentPatch(entryIndex, segIndex) {
    if (!isPreviewRenderingActive()) return;
    if (previewMode === 'source') return;
    if (!Number.isFinite(entryIndex) || entryIndex < 0) return;

    const safeSeg = Number.isFinite(segIndex) && segIndex >= 0 ? segIndex : 0;
    pendingPatches.set(`${entryIndex}:${safeSeg}`, { entryIndex, segIndex: safeSeg });

    if (patchTimer) clearTimeout(patchTimer);
    patchTimer = setTimeout(() => {
        patchTimer = null;
        if (!isPreviewRenderingActive()) {
            pendingPatches.clear();
            return;
        }
        const batch = Array.from(pendingPatches.values());
        pendingPatches.clear();

        let needsFullRebuild = false;
        for (const item of batch) {
            if (!patchSegmentInDom(item.entryIndex, item.segIndex)) {
                needsFullRebuild = true;
            }
        }
        if (needsFullRebuild) {
            void renderPreview();
        }
    }, PATCH_DEBOUNCE_MS);
}

/**
 * Refreshes all visible target segments in place after bulk edits
 * (auto-propagation, replace-in-view, undo/redo, AI/TM inserts).
 */
export function refreshPreviewBulkTargets() {
    if (!isPreviewRenderingActive() || previewMode === 'source') return;

    const targetFrames = getActiveIframes().filter((item) => item.role === 'target');
    if (!targetFrames.length) {
        void renderPreview();
        return;
    }

    const fileType = getState('currentFileType') || '';
    const documentBlocks = getState('documentBlocks') || [];

    for (const { iframe } of targetFrames) {
        let innerDoc;
        try {
            innerDoc = iframe.contentDocument;
        } catch {
            void renderPreview();
            return;
        }
        if (!innerDoc) {
            void renderPreview();
            return;
        }

        innerDoc.querySelectorAll('.al-seg[data-al-block][data-al-seg]').forEach((span) => {
            const bIdx = Number(span.getAttribute('data-al-block'));
            const sIdx = Number(span.getAttribute('data-al-seg'));
            const entry = documentBlocks[bIdx];
            if (!entry) return;
            const { text, untranslated } = getSegmentDisplayData(entry, sIdx, 'target');
            span.innerHTML = formatSegmentInnerHtml(text, fileType);
            span.classList.toggle('is-untranslated', untranslated);
        });

        innerDoc.querySelectorAll('[data-al-alt-block]').forEach((holder) => {
            const bIdx = Number(holder.getAttribute('data-al-alt-block'));
            const entry = documentBlocks[bIdx];
            if (!entry) return;
            const altText = getEntryPlainText(entry, 'target');
            const labelEl = holder.querySelector('.al-img-alt');
            if (labelEl) labelEl.textContent = altText;
            holder.setAttribute('aria-label', altText);
        });
    }
}

/**
 * Syncs the active segment highlight and switches chapter/slide/sheet automatically.
 * @param {number} entryIndex
 * @param {number} segIndex
 */
export function syncPreviewActiveSegment(entryIndex, segIndex) {
    activeBlockIndex = Number.isFinite(entryIndex) ? entryIndex : -1;
    activeSegIndex = Number.isFinite(segIndex) ? segIndex : 0;

    if (!isPreviewRenderingActive()) return;

    const targetSection = sectionForBlock.get(activeBlockIndex);
    if (targetSection && targetSection !== currentSectionId) {
        currentSectionId = targetSection;
        void renderPreview();
        return;
    }

    const fileType = getState('currentFileType') || '';
    if (activeBlockIndex >= 0 && (fileType === 'xlsx' || fileType === 'ods' || fileType === 'csv' || fileType === 'tsv')) {
        const iframes = getActiveIframes();
        const foundInFrame = iframes.some(({ iframe }) => {
            try {
                return Boolean(iframe.contentDocument?.querySelector(`[data-al-block="${activeBlockIndex}"]`));
            } catch {
                return false;
            }
        });
        if (iframes.length > 0 && !foundInFrame) {
            void renderPreview();
            return;
        }
    }

    const shouldScroll = !suppressNextPreviewScroll;
    suppressNextPreviewScroll = false;
    if (suppressScrollTimer) {
        clearTimeout(suppressScrollTimer);
        suppressScrollTimer = null;
    }
    applyActiveHighlightInIframes({ scroll: shouldScroll });
}

/**
 * Sets preview display mode (`target`, `source`, or `both`) and re-renders.
 * @param {'target' | 'source' | 'both'} mode
 */
export function setPreviewMode(mode) {
    if (mode !== 'target' && mode !== 'source' && mode !== 'both') return;
    if (previewMode === mode) return;
    previewMode = mode;
    localStorage.setItem(MODE_KEY, mode);
    syncPreviewChrome();
    if (isPreviewRenderingActive()) {
        void renderPreview();
    }
}

/**
 * Switches the active chapter/slide/sheet section and re-renders.
 * @param {string} sectionId
 */
export function setPreviewSection(sectionId) {
    if (!sectionId || sectionId === currentSectionId) return;
    currentSectionId = sectionId;
    syncSectionSelect(document);
    if (isDetachedOpen() && detachedWindow?.document) {
        syncSectionSelect(detachedWindow.document);
    }
    if (isPreviewRenderingActive()) {
        void renderPreview();
    }
}

/**
 * Expands or collapses the docked bottom Preview drawer.
 * @param {boolean} open
 */
export function setPreviewExpanded(open) {
    isExpanded = Boolean(open);
    localStorage.setItem(OPEN_KEY, isExpanded ? '1' : '0');
    syncPreviewChrome();
    if (isExpanded && !isDetachedOpen() && hasLoadedDocument() && isViewPreviewEnabled()) {
        void renderPreview();
        const revealActive = async () => {
            try {
                const [{ getActiveSegmentId }, { getSegmentRowById, ensureSegmentMountedAndVisible }] = await Promise.all([
                    import('./editorStore.js'),
                    import('./editor.js')
                ]);
                const activeId = getActiveSegmentId();
                if (activeId == null) return;
                const container = document.getElementById('editor-container');
                const row = getSegmentRowById(activeId);
                if (!container) return;
                const cRect = container.getBoundingClientRect();
                const rRect = row?.getBoundingClientRect();
                const clipped = !row || !rRect || rRect.top < cRect.top || rRect.bottom > cRect.bottom;
                if (clipped) {
                    ensureSegmentMountedAndVisible(activeId, { align: 'nearest', focus: false });
                }
            } catch {
                /* ignore if editor not ready */
            }
        };
        if (typeof requestAnimationFrame === 'function') {
            requestAnimationFrame(() => { void revealActive(); });
        }
    }
}

/**
 * Keyboard shortcut action (`Ctrl + Shift + P`): toggles Preview cleanly.
 */
export function togglePreviewDrawer() {
    if (!hasLoadedDocument()) return;
    if (!isViewPreviewEnabled()) {
        localStorage.setItem(VIEW_KEY, '1');
        import('./viewMenu.js').then((mod) => mod.applyViewChrome()).catch(() => {});
        setPreviewExpanded(true);
        return;
    }
    if (isDetachedOpen()) {
        dockPreviewWindow();
        return;
    }
    setPreviewExpanded(!isExpanded);
}

function syncDetachedWindowTheme() {
    if (!isDetachedOpen() || !detachedWindow?.document) return;
    const theme = getCurrentTheme();
    detachedWindow.document.documentElement.setAttribute('data-theme', theme);
    detachedWindow.document.title = t('preview_window_title', {
        file: getState('currentFileName') || ''
    });
}

function buildDetachedWindowStyles() {
    return `
:root {
  --bg-main: #f7f6f1; --bg-secondary: #ffffff; --bg-tertiary: #e2e0d6;
  --accent: #6e4a86; --text-primary: #161513; --text-secondary: #5c5a53;
  --line: #e2e0d6; --chip: #eceae4;
}
html[data-theme="dark"] {
  --bg-main: #1f1d1a; --bg-secondary: #161513; --bg-tertiary: #302d28;
  --accent: #977da8; --text-primary: #ffffff; --text-secondary: #b5b0a6;
  --line: #302d28; --chip: #2c2926;
}
* { box-sizing: border-box; margin: 0; padding: 0; }
html, body { height: 100%; font-family: Figtree, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; background: var(--bg-main); color: var(--text-primary); }
body { display: flex; flex-direction: column; overflow: hidden; }
.preview-bar {
  display: flex; align-items: center; justify-content: space-between; gap: 10px;
  padding: 6px 12px; border-bottom: 1px solid var(--line); background: var(--bg-main);
  flex-shrink: 0; flex-wrap: wrap;
}
.preview-bar-group { display: flex; align-items: center; gap: 8px; }
.preview-mode-group {
  display: inline-flex; border: 1px solid var(--line); border-radius: 6px;
  overflow: hidden; background: var(--bg-secondary);
}
.preview-mode-btn {
  height: 28px; padding: 0 10px; font-size: 13px; font-weight: 500; border: 0; background: transparent;
  color: var(--text-secondary); cursor: pointer; font-family: inherit; white-space: nowrap;
}
.preview-mode-btn + .preview-mode-btn { border-left: 1px solid var(--line); }
.preview-mode-btn.is-active { background: color-mix(in srgb, var(--accent) 14%, transparent); color: var(--accent); font-weight: 600; }
.preview-action-btn {
  height: 28px; padding: 0 10px; font-size: 13px; font-weight: 500; border: 1px solid var(--line);
  border-radius: 6px; background: var(--bg-secondary); color: var(--text-primary);
  cursor: pointer; font-family: inherit; white-space: nowrap;
}
.preview-action-btn:hover { background: color-mix(in srgb, var(--accent) 6%, transparent); border-color: var(--accent); }
.preview-icon-btn { width: 28px; height: 28px; padding: 0; display: inline-flex; align-items: center; justify-content: center; }
.preview-btn-icon { width: 15px; height: 15px; display: block; }
.preview-bar-actions { display: flex; align-items: center; gap: 6px; }
.preview-section-select {
  height: 28px; padding: 0 10px; font-size: 13px; border: 1px solid var(--line); border-radius: 6px;
  background: var(--bg-secondary); color: var(--text-primary); font-family: inherit;
}
.is-hidden { display: none !important; }
.preview-viewport { flex: 1; display: grid; grid-template-columns: 1fr; min-height: 0; overflow: hidden; }
.preview-viewport.is-split { grid-template-columns: 1fr 1fr; }
.preview-iframe-pane { display: flex; flex-direction: column; min-width: 0; min-height: 0; }
.preview-viewport.is-split .preview-iframe-pane + .preview-iframe-pane { border-left: 1px solid var(--line); }
.preview-pane-label {
  padding: 4px 12px; font-size: 12px; font-weight: 600; color: var(--text-secondary);
  border-bottom: 1px solid var(--line); background: var(--bg-main); flex-shrink: 0;
}
.preview-iframe { flex: 1; width: 100%; border: 0; background: transparent; min-height: 0; }
@media (max-width: 680px) {
  .preview-viewport.is-split { grid-template-columns: 1fr; grid-template-rows: 1fr 1fr; }
  .preview-viewport.is-split .preview-iframe-pane + .preview-iframe-pane { border-left: 0; border-top: 1px solid var(--line); }
}
`;
}

/**
 * Opens Live Preview in a real separate browser window (view-only, live synced).
 */
export function openPreviewInSeparateWindow() {
    if (!hasLoadedDocument() || !isViewPreviewEnabled()) return;

    if (isDetachedOpen()) {
        detachedWindow.focus();
        return;
    }

    const popup = window.open('', 'algoloc-preview', 'popup,width=1080,height=760,resizable=yes,scrollbars=yes');
    if (!popup) {
        setInlineNotice(document.getElementById('editor-header-area'), t('preview_popup_blocked'));
        return;
    }

    detachedWindow = popup;
    const pDoc = popup.document;
    const titleText = t('preview_window_title', { file: getState('currentFileName') || '' });
    const theme = getCurrentTheme();

    pDoc.open();
    pDoc.write(`<!DOCTYPE html>
<html lang="${document.documentElement.lang || 'en'}" data-theme="${theme}">
<head>
<meta charset="UTF-8">
<title></title>
<style>${buildDetachedWindowStyles()}</style>
</head>
<body>
  <div class="preview-bar">
    <div class="preview-bar-group">
      <div class="preview-mode-group" role="group" aria-label="${escapeHtml(t('preview_mode_aria'))}">
        <button type="button" class="preview-mode-btn" data-preview-mode="source"></button>
        <button type="button" class="preview-mode-btn" data-preview-mode="target"></button>
        <button type="button" class="preview-mode-btn" data-preview-mode="both"></button>
      </div>
    </div>
    <div class="preview-bar-group is-hidden" id="preview-section-wrap">
      <select class="preview-section-select" id="preview-section-select" aria-label="${escapeHtml(t('preview_section_aria'))}"></select>
    </div>
    <div class="preview-bar-group preview-bar-actions">
      <button type="button" class="preview-action-btn preview-icon-btn is-hidden" id="preview-show-cols-btn" aria-label="${escapeHtml(t('preview_show_all_columns'))}" title="${escapeHtml(t('preview_show_all_columns'))}">
        <svg class="preview-btn-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7Z"></path>
          <circle cx="12" cy="12" r="3"></circle>
        </svg>
      </button>
      <button type="button" class="preview-action-btn" id="preview-dock-btn"></button>
    </div>
  </div>
  <div class="preview-viewport" id="preview-viewport"></div>
</body>
</html>`);
    pDoc.close();
    pDoc.title = titleText;

    const btnTarget = pDoc.querySelector('[data-preview-mode="target"]');
    const btnSource = pDoc.querySelector('[data-preview-mode="source"]');
    const btnBoth = pDoc.querySelector('[data-preview-mode="both"]');
    const btnDock = pDoc.getElementById('preview-dock-btn');
    const secSelect = pDoc.getElementById('preview-section-select');

    if (btnTarget) btnTarget.textContent = t('preview_mode_target');
    if (btnSource) btnSource.textContent = t('preview_mode_source');
    if (btnBoth) btnBoth.textContent = t('preview_mode_both');
    if (btnDock) btnDock.textContent = `\u2199 ${t('preview_dock_btn')}`;

    pDoc.querySelectorAll('[data-preview-mode]').forEach((btn) => {
        btn.addEventListener('click', () => {
            const mode = btn.getAttribute('data-preview-mode');
            setPreviewMode(mode);
        });
    });
    secSelect?.addEventListener('change', (e) => setPreviewSection(e.target.value));
    pDoc.getElementById('preview-show-cols-btn')?.addEventListener('click', () => restoreAllPreviewColumns());
    btnDock?.addEventListener('click', () => dockPreviewWindow());

    popup.addEventListener('beforeunload', () => {
        if (detachedWindow === popup) {
            detachedWindow = null;
            syncPreviewChrome();
            if (isExpanded && hasLoadedDocument() && isViewPreviewEnabled()) {
                void renderPreview();
            }
        }
    });

    syncPreviewChrome();
    void renderPreview();
}

/**
 * Closes the separate window and returns Preview to the docked bottom drawer.
 */
export function dockPreviewWindow() {
    const popup = detachedWindow;
    detachedWindow = null;
    if (popup && !popup.closed) {
        try {
            popup.close();
        } catch {
            /* ignore */
        }
    }
    setPreviewExpanded(true);
}

/**
 * Called by `viewMenu.js` whenever `View → Preview` changes.
 */
export function syncPreviewChromeFromViewMenu() {
    if (!isViewPreviewEnabled() && isDetachedOpen()) {
        const popup = detachedWindow;
        detachedWindow = null;
        try {
            popup?.close();
        } catch {
            /* ignore */
        }
    }
    syncPreviewChrome();
    if (isPreviewRenderingActive()) {
        void renderPreview();
    }
}

/**
 * Resets section state and refreshes Preview when a project loads or switches.
 */
export function refreshPreviewForProject() {
    currentSectionId = '';
    currentSections = [];
    sectionForBlock = new Map();
    loadSavedHiddenCols(getState('currentProjectId'), getState('currentFileId'));
    syncShowColsToolbarButton(0);
    activeBlockIndex = -1;
    activeSegIndex = -1;
    pendingPatches.clear();
    if (patchTimer) {
        clearTimeout(patchTimer);
        patchTimer = null;
    }
    revokeObjectUrls();
    syncPreviewChrome();
    if (isPreviewRenderingActive()) {
        void renderPreview();
    }
}

/**
 * Tears down Preview state, timers, blob URLs, and separate window when leaving the editor.
 */
export function teardownPreviewForWorkspaceExit() {
    if (patchTimer) {
        clearTimeout(patchTimer);
        patchTimer = null;
    }
    pendingPatches.clear();
    const popup = detachedWindow;
    detachedWindow = null;
    if (popup && !popup.closed) {
        try {
            popup.close();
        } catch {
            /* ignore */
        }
    }
    revokeObjectUrls();
    currentSectionId = '';
    currentSections = [];
    sectionForBlock = new Map();
    hiddenColsBySheet = new Map();
    hiddenColsTouchedSheets = new Set();
    syncShowColsToolbarButton(0);
    activeBlockIndex = -1;
    activeSegIndex = -1;

    document.getElementById('preview-drawer')?.classList.add('is-hidden');
    document.getElementById('resizer-preview-h')?.classList.add('is-hidden');
    document.getElementById('preview-collapsed-handle')?.classList.add('is-hidden');
    document.getElementById('preview-detached-bar')?.classList.add('is-hidden');
    document.body.classList.remove('preview-drawer-open');
}

/**
 * Wires docked Preview controls, theme observer, and window lifecycle once at startup.
 */
export function initPreviewPanel() {
    if (previewInitialized) return;
    previewInitialized = true;

    isExpanded = localStorage.getItem(OPEN_KEY) === '1';
    const savedMode = localStorage.getItem(MODE_KEY);
    previewMode = (savedMode === 'source' || savedMode === 'both') ? savedMode : 'target';
    loadSavedHiddenCols(getState('currentProjectId'), getState('currentFileId'));

    document.getElementById('preview-collapsed-handle')?.addEventListener('click', () => {
        setPreviewExpanded(true);
    });

    document.getElementById('preview-collapse-btn')?.addEventListener('click', () => {
        setPreviewExpanded(false);
    });

    document.getElementById('preview-show-cols-btn')?.addEventListener('click', () => {
        restoreAllPreviewColumns();
    });

    document.getElementById('preview-detach-btn')?.addEventListener('click', () => {
        openPreviewInSeparateWindow();
    });

    document.getElementById('preview-focus-window-btn')?.addEventListener('click', () => {
        if (isDetachedOpen()) detachedWindow.focus();
    });

    document.getElementById('preview-redock-bar-btn')?.addEventListener('click', () => {
        dockPreviewWindow();
    });

    document.querySelectorAll('#preview-drawer [data-preview-mode]').forEach((btn) => {
        btn.addEventListener('click', () => {
            const mode = btn.getAttribute('data-preview-mode');
            setPreviewMode(mode);
        });
    });

    document.getElementById('preview-section-select')?.addEventListener('change', (e) => {
        setPreviewSection(e.target.value);
    });

    // Re-render Preview when light/dark theme toggles.
    if (typeof MutationObserver !== 'undefined') {
        themeObserver = new MutationObserver(() => {
            syncDetachedWindowTheme();
            if (isPreviewRenderingActive()) {
                void renderPreview();
            }
        });
        themeObserver.observe(document.documentElement, {
            attributes: true,
            attributeFilter: ['data-theme']
        });
    }

    document.addEventListener('algoloc-language-changed', () => {
        if (isDetachedOpen() && detachedWindow?.document) {
            const pDoc = detachedWindow.document;
            const btnTarget = pDoc.querySelector('[data-preview-mode="target"]');
            const btnSource = pDoc.querySelector('[data-preview-mode="source"]');
            const btnBoth = pDoc.querySelector('[data-preview-mode="both"]');
            const btnDock = pDoc.getElementById('preview-dock-btn');
            if (btnTarget) btnTarget.textContent = t('preview_mode_target');
            if (btnSource) btnSource.textContent = t('preview_mode_source');
            if (btnBoth) btnBoth.textContent = t('preview_mode_both');
            if (btnDock) btnDock.textContent = `\u2199 ${t('preview_dock_btn')}`;
            pDoc.documentElement.lang = document.documentElement.lang || 'en';
            pDoc.title = t('preview_window_title', {
                file: getState('currentFileName') || ''
            });
        }
        syncShowColsToolbarFromActiveIframes();
        if (isPreviewRenderingActive()) {
            void renderPreview();
        }
    });

    window.addEventListener('beforeunload', () => {
        if (isDetachedOpen()) {
            try {
                detachedWindow.close();
            } catch {
                /* ignore */
            }
        }
        revokeObjectUrls();
    });

    syncPreviewChrome();
}

export const PREVIEW_STORAGE_KEYS = Object.freeze({
    OPEN_KEY,
    MODE_KEY,
    HEIGHT_KEY,
    VIEW_KEY,
    DEFAULT_HEIGHT_PCT,
    MIN_HEIGHT_PCT,
    MAX_HEIGHT_PCT
});
