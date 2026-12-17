// Count characters dialog. Text stays in the fields until the dialog closes.

import { tp } from '../core/i18n.js';
import {
    MAX_ALLOWANCE,
    characterFit,
    hasCharactersParam,
    parseAllowance,
    searchWithCharacters
} from '../core/charCount.js';
import { makeModalDraggable } from './interface.js';

const STORAGE_KEY = 'algoloc.charAllowance.v2';
const DEFAULT_ALLOWANCE = 0;
const ALLOWANCE_STEP = 5;

/** @type {number} */
let liveTimer = 0;
/** @type {string} */
let lastBucket = '';

/**
 * @param {string} base
 * @param {number} n
 * @param {Record<string, string|number>} vars
 * @returns {string}
 */
function plural(base, n, vars) {
    return tp(base, n, vars);
}

/**
 * @returns {number}
 */
function storedAllowance() {
    try {
        const parsed = parseAllowance(localStorage.getItem(STORAGE_KEY));
        return parsed == null ? DEFAULT_ALLOWANCE : parsed;
    } catch {
        return DEFAULT_ALLOWANCE;
    }
}

/**
 * @param {number} value
 */
function rememberAllowance(value) {
    try {
        localStorage.setItem(STORAGE_KEY, String(value));
    } catch {
        /* private mode */
    }
}

/**
 * @returns {number}
 */
function currentAllowance() {
    const input = document.getElementById('charCountAllowance');
    const parsed = parseAllowance(input instanceof HTMLInputElement ? input.value : '');
    return parsed == null ? storedAllowance() : parsed;
}

function syncAllowanceButtons() {
    const input = document.getElementById('charCountAllowance');
    const dec = document.getElementById('charCountAllowanceDec');
    const inc = document.getElementById('charCountAllowanceInc');
    if (!(input instanceof HTMLInputElement)) return;
    const parsed = parseAllowance(input.value);
    if (dec instanceof HTMLButtonElement) dec.disabled = parsed != null && parsed <= 0;
    if (inc instanceof HTMLButtonElement) inc.disabled = parsed != null && parsed >= MAX_ALLOWANCE;
}

/**
 * @param {number} value
 * @param {{ persist?: boolean }} [options]
 */
function writeAllowance(value, { persist = true } = {}) {
    const input = document.getElementById('charCountAllowance');
    if (!(input instanceof HTMLInputElement)) return;
    const next = Math.min(MAX_ALLOWANCE, Math.max(0, Math.round(value)));
    input.value = String(next);
    if (persist) rememberAllowance(next);
    syncAllowanceButtons();
}

/**
 * @param {number} delta
 */
function stepAllowance(delta) {
    writeAllowance(currentAllowance() + delta);
    renderCounts();
}

/**
 * @param {boolean} on
 */
function writeCharactersParam(on) {
    const nextSearch = searchWithCharacters(window.location.search, on);
    const next = `${window.location.pathname}${nextSearch}${window.location.hash}`;
    const current = `${window.location.pathname}${window.location.search}${window.location.hash}`;
    if (next === current) return;
    window.history.replaceState({}, '', next);
}

/**
 * @param {{ announce?: boolean }} [options]
 */
function renderCounts({ announce = true } = {}) {
    const sourceEl = document.getElementById('charCountSource');
    const targetEl = document.getElementById('charCountTarget');
    const sourceReadout = document.getElementById('charCountSourceReadout');
    const targetReadout = document.getElementById('charCountTargetReadout');
    const live = document.getElementById('charCountLive');
    if (!(sourceEl instanceof HTMLTextAreaElement) || !(targetEl instanceof HTMLTextAreaElement)) return;
    if (!(sourceReadout instanceof HTMLElement) || !(targetReadout instanceof HTMLElement)) return;

    const source = sourceEl.value;
    const target = targetEl.value;
    const allowance = currentAllowance();
    const fit = characterFit(source.length, target.length, allowance);

    sourceReadout.textContent = String(source.length);
    sourceReadout.setAttribute('aria-label', plural('count_characters_length', source.length, { count: source.length }));

    let visible = String(fit.count);
    let bucket = 'plain';
    let spoken = plural('count_characters_length', fit.count, { count: fit.count });

    if ((fit.kind === 'empty' || fit.kind === 'fit') && fit.budget != null && fit.left != null) {
        visible = plural('count_characters_fit', fit.left, {
            count: fit.count,
            limit: fit.budget,
            left: fit.left
        });
        bucket = 'fit';
        spoken = plural('count_characters_live_fit', fit.left, {
            count: fit.count,
            limit: fit.budget,
            left: fit.left
        });
    } else if (fit.kind === 'over' && fit.budget != null && fit.over != null) {
        visible = plural('count_characters_over', fit.over, {
            count: fit.count,
            limit: fit.budget,
            over: fit.over
        });
        bucket = 'over';
        spoken = plural('count_characters_live_over', fit.over, {
            count: fit.count,
            limit: fit.budget,
            over: fit.over
        });
    }

    targetReadout.textContent = visible;
    targetReadout.classList.toggle('is-over', bucket === 'over');
    targetReadout.setAttribute('aria-label', spoken);

    if (!announce || !(live instanceof HTMLElement)) return;
    const crossed = bucket !== lastBucket;
    lastBucket = bucket;
    window.clearTimeout(liveTimer);
    const write = () => {
        live.textContent = spoken;
    };
    if (crossed) write();
    else liveTimer = window.setTimeout(write, 400);
}

function clearFields() {
    const sourceEl = document.getElementById('charCountSource');
    const targetEl = document.getElementById('charCountTarget');
    if (sourceEl instanceof HTMLTextAreaElement) sourceEl.value = '';
    if (targetEl instanceof HTMLTextAreaElement) targetEl.value = '';
    const live = document.getElementById('charCountLive');
    if (live) live.textContent = '';
    lastBucket = '';
    window.clearTimeout(liveTimer);
}

/**
 * @param {{ fromHistory?: boolean }} [options]
 */
export function openCharCountDialog({ fromHistory = false } = {}) {
    const modal = document.getElementById('charCountModal');
    if (!modal) return;
    const allowance = document.getElementById('charCountAllowance');
    if (allowance instanceof HTMLInputElement && allowance.value === '') {
        writeAllowance(storedAllowance(), { persist: false });
    }
    if (modal.classList.contains('hidden')) clearFields();
    renderCounts();
    modal.classList.remove('hidden');
    if (!fromHistory) writeCharactersParam(true);
    const sourceEl = document.getElementById('charCountSource');
    if (sourceEl instanceof HTMLTextAreaElement) {
        requestAnimationFrame(() => {
            const end = sourceEl.value.length;
            sourceEl.setSelectionRange(end, end);
        });
    }
}

/**
 * @param {{ fromHistory?: boolean }} [options]
 */
export function closeCharCountDialog({ fromHistory = false } = {}) {
    const modal = document.getElementById('charCountModal');
    if (!modal || modal.classList.contains('hidden')) return;
    modal.classList.add('hidden');
    clearFields();
    renderCounts({ announce: false });
    if (!fromHistory) writeCharactersParam(false);
}

/** Repaints the counts after a language change. */
export function refreshCharCountCopy() {
    const modal = document.getElementById('charCountModal');
    if (!modal || modal.classList.contains('hidden')) return;
    lastBucket = '';
    renderCounts();
}

function syncFromLocation() {
    const modal = document.getElementById('charCountModal');
    if (!modal) return;
    const wanted = hasCharactersParam(window.location.search);
    const open = !modal.classList.contains('hidden');
    if (wanted && !open) openCharCountDialog({ fromHistory: true });
    else if (!wanted && open) closeCharCountDialog({ fromHistory: true });
}

/** Wires the start-screen link, the dialog, and the ?characters bookmark. */
export function initCharCountDialog() {
    const modal = document.getElementById('charCountModal');
    const allowance = document.getElementById('charCountAllowance');
    if (allowance instanceof HTMLInputElement) {
        writeAllowance(storedAllowance(), { persist: false });
        allowance.addEventListener('input', () => {
            const digits = allowance.value.replace(/\D/g, '');
            if (digits !== allowance.value) allowance.value = digits;
            const parsed = parseAllowance(allowance.value);
            if (parsed != null && Number(allowance.value) > MAX_ALLOWANCE) allowance.value = String(parsed);
            if (parsed != null) rememberAllowance(parsed);
            syncAllowanceButtons();
            renderCounts();
        });
        allowance.addEventListener('blur', () => {
            const parsed = parseAllowance(allowance.value);
            writeAllowance(parsed ?? storedAllowance(), { persist: parsed != null });
            renderCounts();
        });
    }
    document.getElementById('charCountAllowanceDec')?.addEventListener('click', () => {
        stepAllowance(-ALLOWANCE_STEP);
    });
    document.getElementById('charCountAllowanceInc')?.addEventListener('click', () => {
        stepAllowance(ALLOWANCE_STEP);
    });

    document.getElementById('charCountSource')?.addEventListener('input', renderCounts);
    document.getElementById('charCountTarget')?.addEventListener('input', renderCounts);

    document.getElementById('editor-count-characters-btn')?.addEventListener('click', (event) => {
        event.preventDefault();
        openCharCountDialog();
    });
    document.getElementById('charCountCloseBtn')?.addEventListener('click', () => {
        closeCharCountDialog();
    });

    modal?.addEventListener('keydown', (event) => {
        if (event.key !== 'Escape') return;
        event.preventDefault();
        event.stopPropagation();
        closeCharCountDialog();
    });

    window.addEventListener('popstate', syncFromLocation);
    makeModalDraggable(modal);
    if (hasCharactersParam(window.location.search)) openCharCountDialog({ fromHistory: true });
}
