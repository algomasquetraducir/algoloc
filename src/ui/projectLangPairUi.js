// Project language pair — single source of truth UI (status chip + drop-zone preflight).

import { t } from '../core/i18n.js';
import { getState } from '../core/state.js';
import { getDb } from '../core/db.js';
import { getDefaultLangPair } from '../core/langDefaults.js';
import { patchProjectLangs } from '../core/projectStore.js';
import {
    getPendingLoadLangPair,
    setPendingLoadLangPair
} from '../core/pendingLoadLangs.js';
import { isoLanguagesData, formatLanguageFullLabel } from '../data/isoLanguages.js';
import { mountLanguagePicker } from './langPicker.js';
import { saveTmConfig, loadTmConfig, rebindTmLangPair } from '../core/tmStore.js';
import { saveGlossaryConfig, loadGlossaryConfig, rebindGlossaryLangPair } from '../core/glossaryStore.js';

/** @type {Set<() => void | Promise<void>>} */
const listeners = new Set();

/**
 * @param {() => void | Promise<void>} listener
 * @returns {() => void}
 */
export function subscribeProjectLangPair(listener) {
    listeners.add(listener);
    return () => listeners.delete(listener);
}

async function notifyProjectLangPairChanged() {
    for (const listener of [...listeners]) {
        try {
            await listener();
        } catch {
            /* panel refresh optional */
        }
    }
}

/**
 * @param {string} code
 * @returns {string}
 */
function languageFullLabel(code) {
    const entry = isoLanguagesData.find((lang) => lang.code === code);
    return entry ? formatLanguageFullLabel(entry) : code;
}

/**
 * @param {number} [projectId]
 * @returns {Promise<{ sourceLang: string, targetLang: string }>}
 */
export async function resolveProjectLangPair(projectId) {
    const id = projectId ?? getState('currentProjectId');
    const defaults = getDefaultLangPair();
    if (!id) return defaults;
    const project = await getDb().projects.get(id);
    return {
        sourceLang: project?.sourceLang || defaults.sourceLang,
        targetLang: project?.targetLang || defaults.targetLang
    };
}

/**
 * @param {{ sourceLang: string, targetLang: string }} pair
 * @returns {string}
 */
export function formatLangPairChip(pair) {
    return `${pair.sourceLang} → ${pair.targetLang}`;
}

/**
 * Refreshes the status-bar chip from the current project (or hides when none).
 */
export async function refreshStatLangPairChip() {
    const chip = document.getElementById('stat-lang-pair');
    if (!chip) return;

    const projectId = getState('currentProjectId');
    if (!projectId) {
        chip.textContent = '';
        chip.classList.add('is-hidden');
        chip.setAttribute('hidden', '');
        chip.removeAttribute('title');
        return;
    }

    const pair = await resolveProjectLangPair(projectId);
    chip.textContent = formatLangPairChip(pair);
    chip.title = `${languageFullLabel(pair.sourceLang)} → ${languageFullLabel(pair.targetLang)}`;
    chip.classList.remove('is-hidden');
    chip.removeAttribute('hidden');
}

/**
 * Applies a new project language pair and refreshes dependent panels.
 * Rebinds TM/glossary rows that matched the previous project pair only;
 * imports tagged under other pairs are left alone.
 * @param {{ sourceLang: string, targetLang: string }} pair
 */
export async function applyProjectLangPair(pair) {
    const sourceLang = String(pair?.sourceLang || '').trim();
    const targetLang = String(pair?.targetLang || '').trim();
    if (!sourceLang || !targetLang) return;

    const projectId = getState('currentProjectId');
    if (projectId) {
        const previous = await resolveProjectLangPair(projectId);
        await patchProjectLangs({ sourceLang, targetLang }, projectId);
        await Promise.all([
            rebindTmLangPair(previous, { sourceLang, targetLang }),
            rebindGlossaryLangPair(previous, { sourceLang, targetLang })
        ]);
        const tm = loadTmConfig();
        saveTmConfig({
            sourceLang,
            targetLang,
            emptyActive: Boolean(tm?.configured)
        });
        const glossary = loadGlossaryConfig();
        saveGlossaryConfig({
            sourceLang,
            targetLang,
            emptyActive: Boolean(glossary?.configured)
        });
    } else {
        setPendingLoadLangPair({ sourceLang, targetLang });
    }

    await refreshStatLangPairChip();
    await notifyProjectLangPairChanged();
}

let langPopoverReturnFocus = null;

function closeLangPairPopover({ restoreFocus = true } = {}) {
    const popover = document.getElementById('project-lang-pair-popover');
    if (!popover) return;
    popover.classList.add('is-hidden');
    popover.setAttribute('hidden', '');
    const anchor = document.getElementById('stat-lang-pair');
    anchor?.setAttribute('aria-expanded', 'false');
    if (restoreFocus && langPopoverReturnFocus instanceof HTMLElement && document.contains(langPopoverReturnFocus)) {
        langPopoverReturnFocus.focus();
    }
    langPopoverReturnFocus = null;
}

async function openLangPairPopover(anchor) {
    const popover = document.getElementById('project-lang-pair-popover');
    const srcHost = document.getElementById('project-lang-popover-src');
    const tgtHost = document.getElementById('project-lang-popover-tgt');
    if (!popover || !srcHost || !tgtHost) return;

    langPopoverReturnFocus = anchor instanceof HTMLElement ? anchor : document.activeElement;

    const pair = getState('currentProjectId')
        ? await resolveProjectLangPair()
        : getPendingLoadLangPair();

    srcHost.replaceChildren();
    tgtHost.replaceChildren();
    const srcMount = document.createElement('div');
    srcMount.id = 'project-lang-popover-src-inner';
    srcHost.appendChild(srcMount);
    mountLanguagePicker(srcMount, {
        value: pair.sourceLang,
        ariaLabel: t('project_lang_source_aria')
    });

    const tgtMount = document.createElement('div');
    tgtMount.id = 'project-lang-popover-tgt-inner';
    tgtHost.appendChild(tgtMount);
    mountLanguagePicker(tgtMount, {
        value: pair.targetLang,
        ariaLabel: t('project_lang_target_aria')
    });

    popover.classList.remove('is-hidden');
    popover.removeAttribute('hidden');
    document.getElementById('stat-lang-pair')?.setAttribute('aria-expanded', 'true');

    if (anchor instanceof HTMLElement) {
        const rect = anchor.getBoundingClientRect();
        const popRect = popover.getBoundingClientRect();
        let left = rect.left;
        let top = rect.bottom + 8;
        if (left + popRect.width > window.innerWidth - 12) {
            left = Math.max(12, window.innerWidth - popRect.width - 12);
        }
        if (top + popRect.height > window.innerHeight - 12) {
            top = Math.max(12, rect.top - popRect.height - 8);
        }
        popover.style.left = `${left}px`;
        popover.style.top = `${top}px`;
    }

    const firstFocus = popover.querySelector('button, input, [tabindex]:not([tabindex="-1"])');
    if (firstFocus instanceof HTMLElement) firstFocus.focus();
}

async function applyLangPairPopover() {
    const src = document.getElementById('project-lang-popover-src-inner');
    const tgt = document.getElementById('project-lang-popover-tgt-inner');
    const sourceLang = src?.value || src?.dataset?.value || '';
    const targetLang = tgt?.value || tgt?.dataset?.value || '';
    if (!sourceLang || !targetLang) return;
    await applyProjectLangPair({ sourceLang, targetLang });
    closeLangPairPopover();
}

/** @type {boolean} */
let dropLangPreflightBound = false;

/**
 * Mounts drop-zone preflight pickers (Settings defaults / pending pair).
 */
export function initDropZoneLangPreflight() {
    const srcHost = document.getElementById('drop-src-lang');
    const tgtHost = document.getElementById('drop-tgt-lang');
    if (!srcHost || !tgtHost) return;

    const pair = getPendingLoadLangPair();
    if (!srcHost.classList.contains('lang-picker')) {
        mountLanguagePicker(srcHost, {
            value: pair.sourceLang,
            ariaLabel: t('project_lang_source_aria')
        });
    } else {
        srcHost.value = pair.sourceLang;
    }
    if (!tgtHost.classList.contains('lang-picker')) {
        mountLanguagePicker(tgtHost, {
            value: pair.targetLang,
            ariaLabel: t('project_lang_target_aria')
        });
    } else {
        tgtHost.value = pair.targetLang;
    }

    const syncPending = () => {
        const sourceEl = document.getElementById('drop-src-lang');
        const targetEl = document.getElementById('drop-tgt-lang');
        const sourceLang = sourceEl?.value || sourceEl?.dataset?.value || '';
        const targetLang = targetEl?.value || targetEl?.dataset?.value || '';
        if (sourceLang && targetLang) {
            setPendingLoadLangPair({ sourceLang, targetLang });
        }
    };

    if (!dropLangPreflightBound) {
        dropLangPreflightBound = true;
        document.getElementById('drop-lang-row')?.addEventListener('change', syncPending);
    }
    refreshDropLangAria();
    syncPending();
}

/** Keeps the drop-zone language buttons in the current interface language. */
export function refreshDropLangAria() {
    const pairs = [
        ['drop-src-lang', 'project_lang_source_aria'],
        ['drop-tgt-lang', 'project_lang_target_aria']
    ];
    pairs.forEach(([id, key]) => {
        const label = t(key);
        const root = document.getElementById(id);
        root?.querySelector('.lang-picker-trigger')?.setAttribute('aria-label', label);
        root?.querySelector('.lang-picker-list')?.setAttribute('aria-label', label);
    });
}

/** Wires status chip + popover once. */
export function initProjectLangPairUi() {
    initDropZoneLangPreflight();

    document.getElementById('stat-lang-pair')?.addEventListener('click', (event) => {
        event.preventDefault();
        event.stopPropagation();
        void openLangPairPopover(event.currentTarget);
    });

    document.getElementById('project-lang-popover-apply')?.addEventListener('click', () => {
        void applyLangPairPopover();
    });

    document.getElementById('project-lang-pair-popover')?.addEventListener('keydown', (event) => {
        const popover = event.currentTarget;
        if (!(popover instanceof HTMLElement) || popover.hidden) return;
        if (event.key === 'Tab') {
            const focusables = [...popover.querySelectorAll('button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])')]
                .filter((el) => el instanceof HTMLElement && el.offsetParent !== null);
            if (!focusables.length) return;
            const first = focusables[0];
            const last = focusables[focusables.length - 1];
            if (event.shiftKey && document.activeElement === first) {
                event.preventDefault();
                last.focus();
            } else if (!event.shiftKey && document.activeElement === last) {
                event.preventDefault();
                first.focus();
            }
        }
    });
    document.getElementById('project-lang-popover-cancel')?.addEventListener('click', () => {
        closeLangPairPopover();
    });

    document.addEventListener('click', (event) => {
        const popover = document.getElementById('project-lang-pair-popover');
        if (!popover || popover.hasAttribute('hidden')) return;
        const target = event.target;
        if (!(target instanceof Node)) return;
        if (popover.contains(target)) return;
        if (target instanceof Element && target.closest('#stat-lang-pair')) return;
        closeLangPairPopover();
    });

    document.addEventListener('keydown', (event) => {
        if (event.key === 'Escape') closeLangPairPopover();
    });

    subscribeProjectLangPair(async () => {
        try {
            const { renderTmPanel } = await import('./tmPanel.js');
            const { renderGlossaryPanel } = await import('./glossaryPanel.js');
            const { refreshActiveSegmentGlossaryHighlights } = await import('./glossaryHighlight.js');
            await renderTmPanel();
            await renderGlossaryPanel();
            await refreshActiveSegmentGlossaryHighlights();
            const { refreshAiPanel } = await import('./aiPanel.js');
            refreshAiPanel();
        } catch {
            /* optional */
        }
    });

    void refreshStatLangPairChip();
}
