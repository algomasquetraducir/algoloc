// src/ui/shortcutTooltips.js
// Builds tooltip labels and refreshes shortcut hints across the editor UI.

import { t } from '../core/i18n.js';
import { isAiReady } from '../core/aiSettings.js';
import {
    defaultShortcutConfig,
    formatFixedShortcut,
    formatShortcut,
    getShortcutLabelKey
} from '../core/shortcutRegistry.js';
import { getFormattedShortcut, getShortcutConfig } from './shortcuts.js';

/** Maps editor buttons to shortcut action ids. */
const EDITOR_SHORTCUT_ACTIONS = {
    'toggle-note': 'toggleSegmentComment',
    'copy-source': 'copyOriginal',
    'propagate-repeats': 'propagateRepeats',
    'open-ai-suggestion': 'aiTranslateSegment',
    'toggle-voice-input': 'toggleVoiceInput'
};

/**
 * @param {string} i18nKey
 * @param {string} [actionId]
 * @returns {string}
 */
export function tooltipLabel(i18nKey, actionId) {
    const base = t(i18nKey);
    if (!actionId) return base;

    const shortcut = getFormattedShortcut(actionId);
    if (!shortcut) return base;

    return t('tooltip_with_shortcut', { action: base, shortcut });
}

/**
 * @param {string} baseText
 * @param {string} actionId
 * @returns {string}
 */
export function appendShortcutToText(baseText, actionId) {
    const shortcut = getFormattedShortcut(actionId);
    if (!shortcut) return baseText;
    return t('tooltip_with_shortcut', { action: baseText, shortcut });
}

/**
 * @param {HTMLElement} button
 * @param {string} i18nKey
 * @param {string} [actionId]
 */
function applyTooltipToButton(button, i18nKey, actionId) {
    const text = tooltipLabel(i18nKey, actionId);
    button.setAttribute('data-tooltip', text);
    if (button.tagName === 'BUTTON') {
        button.setAttribute('aria-label', text);
    }
}

/** Refreshes shortcut hints on segment action buttons in the editor. */
export function refreshEditorShortcutTooltips() {
    document.querySelectorAll('#editor-container [data-action]').forEach((button) => {
        const action = button.getAttribute('data-action');
        if (action === 'toggle-validate') {
            const text = appendShortcutToText(t('editor_tooltip_validate'), 'validateAndNext');
            button.setAttribute('data-tooltip', text);
            button.setAttribute('aria-label', text);
            const validateShortcut = getFormattedShortcut('validateAndNext');
            if (validateShortcut) {
                button.setAttribute('aria-keyshortcuts', validateShortcut);
            } else {
                button.removeAttribute('aria-keyshortcuts');
            }
            return;
        }

        if (action === 'propagate-repeats') {
            const base = button.getAttribute('data-tooltip-base') || button.getAttribute('data-tooltip') || '';
            // In-sync icon is informational only: no shortcut hint for an action that does nothing.
            const text = button.classList.contains('is-synced')
                ? base
                : appendShortcutToText(base, 'propagateRepeats');
            button.setAttribute('data-tooltip', text);
            button.setAttribute('aria-label', text);
            return;
        }

        if (action === 'toggle-voice-input') {
            const base = t(isAiReady() ? 'editor_tooltip_voice_ai' : 'editor_tooltip_voice');
            const text = t('tooltip_with_shortcut', {
                action: base,
                shortcut: t('voice_tooltip_shortcut')
            });
            button.setAttribute('data-tooltip', text);
            button.setAttribute('aria-label', text);
            return;
        }

        const shortcutAction = EDITOR_SHORTCUT_ACTIONS[action];
        const i18nKey = button.getAttribute('data-i18n-tooltip');
        if (shortcutAction && i18nKey) {
            applyTooltipToButton(button, i18nKey, shortcutAction);
        }
    });

    document.querySelectorAll('[data-format-tag]').forEach((button) => {
        const tag = button.getAttribute('data-format-tag');
        const i18nKey = button.getAttribute('data-i18n-tooltip');
        if (!i18nKey) return;

        let fixedKey = '';
        if (tag === 'b') fixedKey = 'formatBold';
        else if (tag === 'i') fixedKey = 'formatItalic';
        else if (tag === 'u') fixedKey = 'formatUnderline';

        const base = t(i18nKey);
        const text = fixedKey
            ? t('tooltip_with_shortcut', { action: base, shortcut: formatFixedShortcut(fixedKey) })
            : base;
        button.setAttribute('data-tooltip', text);
        button.setAttribute('aria-label', text);
    });

    const filterShortcut = getFormattedShortcut('focusEditorFilter');
    const searchInput = document.getElementById('editor-search-input');
    if (searchInput && filterShortcut) {
        searchInput.setAttribute('aria-keyshortcuts', filterShortcut);
    }

    const tmSearchShortcut = getFormattedShortcut('focusTmGlossarySearch');
    const tmSearchInput = document.getElementById('tm-glos-search-input');
    if (tmSearchInput && tmSearchShortcut) {
        tmSearchInput.setAttribute('aria-keyshortcuts', tmSearchShortcut);
    }
}

/**
 * Returns formatted shortcut for TM/glossary insert by index.
 * @param {'tm'|'glossary'} kind
 * @param {number} index 1-based
 * @returns {string}
 */
export function getInsertShortcutLabel(kind, index) {
    const action = kind === 'tm' ? `insertTMMatch${index}` : `insertGlossaryTerm${index}`;
    return getFormattedShortcut(action);
}

/** Puts the insert shortcut in the tooltip. The button itself stays “Insert”. */
function refreshInsertShortcutTooltips() {
    document.querySelectorAll('.btn-apply[data-insert-kind]').forEach((button) => {
        const kind = button.getAttribute('data-insert-kind') === 'glossary' ? 'glossary' : 'tm';
        const index = Number(button.getAttribute('data-insert-index'));
        const key = kind === 'glossary' ? 'glossary_insert_term' : 'tm_insert_match';
        const shortcut = getInsertShortcutLabel(kind, index);
        const base = t(key);
        const text = shortcut ? t('tooltip_with_shortcut', { action: base, shortcut }) : base;
        button.setAttribute('data-tooltip', text);
        button.setAttribute('aria-label', text);
    });
}

/** Updates the shortcut helper copy inside the Add term modal. */
export function refreshAddTermShortcutHint() {
    const hint = document.getElementById('addTermShortcutHint');
    if (!hint) return;
    const shortcut = getFormattedShortcut('addGlossaryTerm')
        || formatShortcut(defaultShortcutConfig.addGlossaryTerm);
    hint.textContent = t('add_term_shortcut_hint', { shortcut });
}

/** Updates shortcut tooltip and ARIA shortcut metadata on the Glossary + Term button. */
function refreshGlossaryShortcutTooltips() {
    const addTermBtn = document.getElementById('btn-glos-add-term');
    if (addTermBtn) {
        addTermBtn.setAttribute('data-tooltip', tooltipLabel('glossary_add_term_tooltip', 'addGlossaryTerm'));
        const addTermShortcut = getFormattedShortcut('addGlossaryTerm');
        if (addTermShortcut) {
            addTermBtn.setAttribute('aria-keyshortcuts', addTermShortcut);
        } else {
            addTermBtn.removeAttribute('aria-keyshortcuts');
        }
    }
    refreshAddTermShortcutHint();
}

/** Called after shortcuts are saved, language changes, or panels re-render. */
export function refreshShortcutDisplays() {
    refreshEditorShortcutTooltips();
    refreshInsertShortcutTooltips();
    refreshGlossaryShortcutTooltips();
}

/**
 * Resolves a human label for a shortcut action (panel / errors).
 * @param {string} action
 * @returns {string}
 */
export function getShortcutActionLabel(action) {
    return t(getShortcutLabelKey(action));
}

/** @returns {Record<string, import('../core/shortcutRegistry.js').ShortcutBinding>} */
export function getLiveShortcutConfig() {
    return getShortcutConfig();
}
