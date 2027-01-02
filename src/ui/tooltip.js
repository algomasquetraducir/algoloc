// src/ui/tooltip.js
// Floating tooltip (styled per DESIGN.md); viewport-aware, escapes overflow:hidden parents.

import { computeTooltipPosition } from './tooltipPosition.js';

/** @type {HTMLElement|null} */
let tooltipEl = null;
/** @type {(() => void)|null} */
let scrollListener = null;
/** @type {HTMLElement|null} */
let activeAnchor = null;
let floaterEventsBound = false;

function ensureTooltipElement() {
    if (tooltipEl) return tooltipEl;
    tooltipEl = document.getElementById('app-tooltip');
    if (!tooltipEl) {
        tooltipEl = document.createElement('div');
        tooltipEl.id = 'app-tooltip';
        tooltipEl.className = 'app-tooltip hidden';
        tooltipEl.setAttribute('role', 'tooltip');
        document.body.appendChild(tooltipEl);
    }
    return tooltipEl;
}

/**
 * @deprecated Use computeTooltipPosition from tooltipPosition.js
 */
function computePosition(rect, size, placement) {
    return computeTooltipPosition(rect, size, placement);
}

/**
 * Shows a floating tooltip anchored to an element.
 * @param {string} text
 * @param {HTMLElement} anchorEl
 * @param {{ placement?: 'left' | 'above' | 'below' | 'right' | 'auto' }} [options]
 */
export function showTooltip(text, anchorEl, { placement = 'auto' } = {}) {
    const el = ensureTooltipElement();
    if (!text || !anchorEl) return;

    activeAnchor = anchorEl;
    el.textContent = text;
    el.classList.toggle('is-multiline', text.includes('\n'));
    el.classList.toggle('is-wide', anchorEl.hasAttribute('data-tooltip-wide'));
    el.classList.remove('hidden');
    el.style.left = '-9999px';
    el.style.top = '0';

    const rect = anchorEl.getBoundingClientRect();
    const size = { width: el.offsetWidth, height: el.offsetHeight };
    const pos = computePosition(rect, size, placement);
    el.style.top = `${pos.top}px`;
    el.style.left = `${pos.left}px`;

    if (!scrollListener) {
        scrollListener = () => hideTooltip();
        window.addEventListener('scroll', scrollListener, true);
        window.addEventListener('resize', scrollListener);
    }
}

/** Hides the floating tooltip. */
export function hideTooltip() {
    activeAnchor = null;
    tooltipEl?.classList.add('hidden');
    tooltipEl?.classList.remove('is-multiline');
    tooltipEl?.classList.remove('is-wide');
    if (scrollListener) {
        window.removeEventListener('scroll', scrollListener, true);
        window.removeEventListener('resize', scrollListener);
        scrollListener = null;
    }
}

/**
 * @param {Event} event
 */
function handleTooltipOver(event) {
    const anchor = event.target.closest?.('[data-tooltip]');
    if (!anchor) return;

    const text = anchor.getAttribute('data-tooltip');
    if (!text) return;

    const rawPlacement = anchor.getAttribute('data-tooltip-placement');
    const placement = rawPlacement === 'below' || rawPlacement === 'above' || rawPlacement === 'left' || rawPlacement === 'right'
        ? rawPlacement
        : 'auto';

    if (anchor === activeAnchor) {
        if (tooltipEl?.textContent !== text) {
            showTooltip(text, anchor, { placement });
        }
        return;
    }

    showTooltip(text, anchor, { placement });
}

/**
 * @param {Event} event
 */
function handleTooltipOut(event) {
    const anchor = event.target.closest?.('[data-tooltip]');
    if (!anchor || anchor !== activeAnchor) return;

    const related = event.relatedTarget;
    if (related && anchor.contains(related)) return;

    hideTooltip();
}

/** Wires document-level hover/focus handlers for all [data-tooltip] elements. */
function initFloatingTooltips() {
    if (floaterEventsBound) return;
    floaterEventsBound = true;

    document.addEventListener('mouseover', handleTooltipOver);
    document.addEventListener('mouseout', handleTooltipOut);
    document.addEventListener('focusin', (event) => {
        const anchor = event.target.closest?.('[data-tooltip]');
        if (!anchor) return;
        const text = anchor.getAttribute('data-tooltip');
        if (text) showTooltip(text, anchor);
    });
    document.addEventListener('focusout', (event) => {
        const anchor = event.target.closest?.('[data-tooltip]');
        if (anchor && anchor === activeAnchor) hideTooltip();
    });
}

/** Ensures tooltip markup exists and floating handlers are active. */
export function initTooltip() {
    ensureTooltipElement();
    hideTooltip();
    initFloatingTooltips();
}
