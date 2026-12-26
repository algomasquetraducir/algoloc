// src/ui/resizers.js
// Vertical (pane-left / pane-right) and horizontal (TM / Glossary, Preview) split resizers.

const RIGHT_PANE_PCT_KEY = 'algoloc_right_pane_pct';
const DEFAULT_RIGHT_PANE_PCT = 30;
const MIN_RIGHT_PANE_PCT = 22;
const MAX_RIGHT_PANE_PCT = 50;
const MIN_RIGHT_PANE_PX = 260;
const MIN_LEFT_PANE_PX = 420;

const PREVIEW_HEIGHT_KEY = 'algoloc_preview_height';
const DEFAULT_PREVIEW_HEIGHT_PCT = 42;
const MIN_PREVIEW_HEIGHT_PCT = 24;
const MAX_PREVIEW_HEIGHT_PCT = 62;

/**
 * Applies a percentage width to `#pane-right`, clamped cleanly to viewport minimums.
 * @param {HTMLElement} paneRight
 * @param {number} desiredPct
 * @returns {number | null}
 */
function applyRightPanePct(paneRight, desiredPct) {
    const workspace = paneRight.closest('.workspace');
    const wsWidth = workspace?.getBoundingClientRect().width || window.innerWidth;
    if (!wsWidth || window.innerWidth <= 780) return null;

    const minPctFromPx = (MIN_RIGHT_PANE_PX / wsWidth) * 100;
    const maxPctFromLeft = ((wsWidth - MIN_LEFT_PANE_PX) / wsWidth) * 100;
    const low = Math.max(MIN_RIGHT_PANE_PCT, minPctFromPx);
    const high = Math.max(low, Math.min(MAX_RIGHT_PANE_PCT, maxPctFromLeft));
    const clamped = Math.max(low, Math.min(high, desiredPct));
    paneRight.style.width = `${clamped}%`;
    return clamped;
}

/**
 * Wires drag-to-resize handles for the Human-mode editor layout.
 */
export function initEditorResizers() {
    const resizerV = document.getElementById('resizer-v');
    const resizerH = document.getElementById('resizer-h');
    const paneRight = document.getElementById('pane-right');
    const panelTM = document.getElementById('panel-tm');

    if (!resizerV || !resizerH || !paneRight || !panelTM) return;

    const savedRightPct = parseFloat(localStorage.getItem(RIGHT_PANE_PCT_KEY) || '');
    if (Number.isFinite(savedRightPct)) {
        applyRightPanePct(paneRight, savedRightPct);
    }

    let isResizingV = false;
    let isResizingH = false;
    let splitMoved = false;
    let lastRightPct = Number.isFinite(savedRightPct) ? savedRightPct : DEFAULT_RIGHT_PANE_PCT;

    resizerV.addEventListener('pointerdown', () => {
        isResizingV = true;
        resizerV.classList.add('resizing');
        document.body.classList.add('is-col-resizing');
    });

    resizerV.addEventListener('dblclick', () => {
        const applied = applyRightPanePct(paneRight, DEFAULT_RIGHT_PANE_PCT);
        if (applied != null) {
            lastRightPct = applied;
            localStorage.setItem(RIGHT_PANE_PCT_KEY, String(Math.round(applied * 10) / 10));
        }
    });

    resizerH.addEventListener('pointerdown', () => {
        isResizingH = true;
        splitMoved = false;
        resizerH.classList.add('resizing');
        document.body.classList.add('is-row-resizing');
    });

    document.addEventListener('pointermove', (event) => {
        if (isResizingV) {
            const workspace = paneRight.closest('.workspace');
            const rect = workspace?.getBoundingClientRect();
            const wsWidth = rect?.width || window.innerWidth;
            const wsRight = rect?.right || window.innerWidth;
            if (wsWidth > 0) {
                const rawPct = ((wsRight - event.clientX) / wsWidth) * 100;
                const applied = applyRightPanePct(paneRight, rawPct);
                if (applied != null) lastRightPct = applied;
            }
        }

        if (isResizingH) {
            const containerRect = paneRight.getBoundingClientRect();
            const topOffset = event.clientY - containerRect.top;
            const percentage = (topOffset / containerRect.height) * 100;
            if (percentage >= 20 && percentage <= 80) {
                panelTM.style.flex = `0 0 ${percentage}%`;
                splitMoved = true;
            }
        }
    });

    const stopResizing = () => {
        if (!isResizingV && !isResizingH) return;

        if (isResizingV) {
            localStorage.setItem(RIGHT_PANE_PCT_KEY, String(Math.round(lastRightPct * 10) / 10));
        }

        if (isResizingH && splitMoved) {
            document.getElementById('tm-glos-body')?.setAttribute('data-user-split', '1');
        }

        isResizingV = false;
        isResizingH = false;
        splitMoved = false;
        resizerV.classList.remove('resizing');
        resizerH.classList.remove('resizing');
        document.body.classList.remove('is-col-resizing', 'is-row-resizing');
    };

    document.addEventListener('pointerup', stopResizing);
    document.addEventListener('pointercancel', stopResizing);

    initPreviewResizer();
}

/**
 * Wires vertical percentage drag-resizing and double-click reset for `#preview-drawer`.
 */
export function initPreviewResizer() {
    const resizer = document.getElementById('resizer-preview-h');
    const drawer = document.getElementById('preview-drawer');
    const paneLeft = document.getElementById('pane-left');
    if (!resizer || !drawer || !paneLeft) return;

    let isResizing = false;
    let lastPct = parseFloat(localStorage.getItem(PREVIEW_HEIGHT_KEY) || '');
    if (!Number.isFinite(lastPct)) lastPct = DEFAULT_PREVIEW_HEIGHT_PCT;

    const applyPct = (pct) => {
        const clamped = Math.max(MIN_PREVIEW_HEIGHT_PCT, Math.min(MAX_PREVIEW_HEIGHT_PCT, pct));
        drawer.style.height = `${clamped}%`;
        lastPct = clamped;
        return clamped;
    };

    resizer.addEventListener('pointerdown', (event) => {
        event.preventDefault();
        isResizing = true;
        resizer.classList.add('resizing');
        document.body.classList.add('is-row-resizing');
    });

    resizer.addEventListener('dblclick', () => {
        const clamped = applyPct(DEFAULT_PREVIEW_HEIGHT_PCT);
        localStorage.setItem(PREVIEW_HEIGHT_KEY, String(Math.round(clamped * 10) / 10));
    });

    document.addEventListener('pointermove', (event) => {
        if (!isResizing) return;
        const rect = paneLeft.getBoundingClientRect();
        if (rect.height <= 0) return;
        const rawPct = ((rect.bottom - event.clientY) / rect.height) * 100;
        applyPct(rawPct);
    });

    const stop = () => {
        if (!isResizing) return;
        isResizing = false;
        resizer.classList.remove('resizing');
        document.body.classList.remove('is-row-resizing');
        localStorage.setItem(PREVIEW_HEIGHT_KEY, String(Math.round(lastPct * 10) / 10));
    };

    document.addEventListener('pointerup', stop);
    document.addEventListener('pointercancel', stop);
}

/**
 * A side that only has a “no match” line shrinks only when the other side has
 * real match cards (not an empty drop target). A drag on the divider sticks
 * until that changes.
 */
export function syncTmGlossarySplit() {
    const body = document.getElementById('tm-glos-body');
    const tm = document.getElementById('panel-tm');
    const glossary = document.getElementById('panel-glossary');
    if (!body || !tm || !glossary) return;

    const tmHasHits = panelHasResultCards(tm, '#tm-results', '.tm-result');
    const glossaryHasHits = panelHasResultCards(glossary, '#glossary-results', '.term-result');
    const tmCompact = panelShowsHintOnly(tm, '#tm-results', '.tm-result') && glossaryHasHits;
    const glossaryCompact = panelShowsHintOnly(glossary, '#glossary-results', '.term-result') && tmHasHits;
    tm.classList.toggle('is-compact', tmCompact);
    glossary.classList.toggle('is-compact', glossaryCompact);

    const signature = `${tmCompact ? '1' : '0'}${glossaryCompact ? '1' : '0'}`;
    if (body.dataset.splitIdle === signature) return;

    delete body.dataset.userSplit;
    tm.style.flex = '';
    glossary.style.flex = '';
    body.dataset.splitIdle = signature;
}

/**
 * @param {HTMLElement} panel
 * @param {string} resultsSelector
 * @param {string} cardSelector
 * @returns {boolean}
 */
function panelHasResultCards(panel, resultsSelector, cardSelector) {
    const results = panel.querySelector(resultsSelector);
    if (!results || results.classList.contains('is-hidden')) return false;
    return Boolean(results.querySelector(cardSelector));
}

/**
 * @param {HTMLElement} panel
 * @param {string} resultsSelector
 * @param {string} cardSelector
 * @returns {boolean}
 */
function panelShowsHintOnly(panel, resultsSelector, cardSelector) {
    const results = panel.querySelector(resultsSelector);
    if (!results || results.classList.contains('is-hidden')) return false;
    if (results.querySelector(cardSelector) || results.querySelector('.resource-empty')) return false;
    return Boolean(results.querySelector('.panel-hint'));
}
