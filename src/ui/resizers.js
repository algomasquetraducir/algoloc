// src/ui/resizers.js
// Vertical (pane-left / pane-right) and horizontal (TM / Glossary) split resizers.

/**
 * Wires drag-to-resize handles for the Human-mode editor layout.
 */
export function initEditorResizers() {
    const resizerV = document.getElementById('resizer-v');
    const resizerH = document.getElementById('resizer-h');
    const paneRight = document.getElementById('pane-right');
    const panelTM = document.getElementById('panel-tm');

    if (!resizerV || !resizerH || !paneRight || !panelTM) return;

    let isResizingV = false;
    let isResizingH = false;
    let splitMoved = false;

    resizerV.addEventListener('pointerdown', () => {
        isResizingV = true;
        resizerV.classList.add('resizing');
        document.body.classList.add('is-col-resizing');
    });

    resizerH.addEventListener('pointerdown', () => {
        isResizingH = true;
        splitMoved = false;
        resizerH.classList.add('resizing');
        document.body.classList.add('is-row-resizing');
    });

    document.addEventListener('pointermove', (event) => {
        if (isResizingV) {
            const newWidth = window.innerWidth - event.clientX;
            if (newWidth >= 250 && newWidth <= 600) {
                paneRight.style.width = `${newWidth}px`;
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
