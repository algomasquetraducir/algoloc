// src/ui/glossaryTooltip.js
// Traduversia-style glossary hover (body-mounted, read-only; click the mark to insert).

import { t } from '../core/i18n.js';
import { computeTooltipPosition } from './tooltipPosition.js';
import { getGlossaryEntryById } from './glossaryHighlight.js';
import { formatPartOfSpeech } from './glossaryPosLabel.js';

/** @type {HTMLElement|null} */
let tooltipEl = null;
/** @type {HTMLElement|null} */
let activeAnchor = null;
/** @type {(() => void)|null} */
let scrollListener = null;
let glossaryTooltipEventsBound = false;

function escapeHtml(text) {
    return String(text)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}

function ensureTooltipElement() {
    if (tooltipEl) return tooltipEl;

    tooltipEl = document.createElement('div');
    tooltipEl.id = 'glossary-term-tooltip';
    tooltipEl.className = 'glossary-term-tooltip hidden';
    tooltipEl.setAttribute('role', 'tooltip');
    document.body.appendChild(tooltipEl);
    return tooltipEl;
}

/**
 * @param {object} entry
 * @param {string} matchedText
 * @returns {string}
 */
function buildTooltipHtml(entry, matchedText) {
    const posHtml = entry.pos
        ? ` <span class="glossary-tooltip-pos">${escapeHtml(formatPartOfSpeech(entry.pos))}</span>`
        : '';
    const originHtml = entry.origin && entry.origin !== 'Main'
        ? ` <span class="glossary-tooltip-origin">${escapeHtml(entry.origin)}</span>`
        : '';
    const targetHtml = String(entry.target || '').trim()
        ? `<div class="glossary-tooltip-target">${escapeHtml(entry.target)}</div>`
        : `<div class="glossary-tooltip-target is-empty">${escapeHtml(t('rw_no_target'))}</div>`;
    const notesHtml = entry.notes
        ? `<div class="glossary-tooltip-notes">${escapeHtml(entry.notes)}</div>`
        : '';
    const defHtml = entry.definition
        ? `<div class="glossary-tooltip-def">${escapeHtml(entry.definition)}</div>`
        : '';

    return `
      <div class="glossary-tooltip-source">${escapeHtml(matchedText)}${posHtml}${originHtml}</div>
      ${targetHtml}
      ${notesHtml}
      ${defHtml}`;
}

function positionTooltip(anchorEl) {
    const el = ensureTooltipElement();
    el.classList.remove('hidden');
    el.style.left = '-9999px';
    el.style.top = '0';

    const rect = anchorEl.getBoundingClientRect();
    const size = { width: el.offsetWidth, height: el.offsetHeight };
    const pos = computeTooltipPosition(rect, size, 'auto');
    el.style.top = `${pos.top}px`;
    el.style.left = `${pos.left}px`;
}

function attachScrollListener() {
    if (scrollListener) return;
    scrollListener = () => hideGlossaryTooltip();
    window.addEventListener('scroll', scrollListener, true);
    window.addEventListener('resize', scrollListener);
}

function detachScrollListener() {
    if (!scrollListener) return;
    window.removeEventListener('scroll', scrollListener, true);
    window.removeEventListener('resize', scrollListener);
    scrollListener = null;
}

/**
 * Shows the glossary tooltip for a highlighted source term.
 * @param {HTMLElement} anchorEl
 */
export function showGlossaryTooltip(anchorEl) {
    if (!anchorEl) return;

    const glossaryId = anchorEl.getAttribute('data-glossary-id');
    const entry = glossaryId ? getGlossaryEntryById(glossaryId) : null;
    if (!entry) return;

    const matchedText = anchorEl.getAttribute('data-glossary-term') || anchorEl.textContent?.trim() || entry.term || '';
    if (anchorEl === activeAnchor && tooltipEl && !tooltipEl.classList.contains('hidden')) return;

    activeAnchor = anchorEl;

    const el = ensureTooltipElement();
    el.innerHTML = buildTooltipHtml(entry, matchedText);
    positionTooltip(anchorEl);
    attachScrollListener();
}

/** Hides the glossary term tooltip immediately. */
export function hideGlossaryTooltip() {
    activeAnchor = null;
    tooltipEl?.classList.add('hidden');
    tooltipEl && (tooltipEl.innerHTML = '');
    detachScrollListener();
}

function handlePointerOver(event) {
    const hit = event.target.closest?.('.glossary-term-hit');
    if (hit) showGlossaryTooltip(hit);
}

function handlePointerOut(event) {
    const fromHit = event.target.closest?.('.glossary-term-hit');
    if (!fromHit) return;

    const related = event.relatedTarget;
    if (related?.closest?.('.glossary-term-hit')) return;
    hideGlossaryTooltip();
}

function handleFocusIn(event) {
    const hit = event.target.closest?.('.glossary-term-hit');
    if (hit) showGlossaryTooltip(hit);
}

function handleFocusOut(event) {
    const hit = event.target.closest?.('.glossary-term-hit');
    if (!hit) return;

    const related = event.relatedTarget;
    if (related?.closest?.('.glossary-term-hit')) return;
    hideGlossaryTooltip();
}

function handleKeyDown(event) {
    if (event.key === 'Escape') hideGlossaryTooltip();
}

/** Wires glossary tooltip hover and focus handlers. */
export function initGlossaryTooltip() {
    ensureTooltipElement();
    hideGlossaryTooltip();

    if (glossaryTooltipEventsBound) return;
    glossaryTooltipEventsBound = true;

    document.addEventListener('mouseover', handlePointerOver);
    document.addEventListener('mouseout', handlePointerOut);
    document.addEventListener('focusin', handleFocusIn);
    document.addEventListener('focusout', handleFocusOut);
    document.addEventListener('keydown', handleKeyDown);
}
