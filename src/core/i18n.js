// src/core/i18n.js
// Runtime i18n lookup (singular + gettext plural forms), English fallback,
// auto-discovered built-in .po locales, and live custom .po/.json registration.

import { getState } from './state.js';
import { BUILTIN_LOCALES, BUILTIN_LOCALE_MAP } from './builtinLocales.js';
import { evaluatePluralForm } from './poCatalog.js';
import { CUSTOM_LOCALE_ID } from './localePrefs.js';

/** @type {{ id: string, code: string, name: string, fileName: string, pluralExpr: string, nplurals: number, messages: Record<string, string>, plurals: Record<string, string[]>, translatedCount: number, totalCount: number } | null} */
let customLocale = null;

/**
 * Returns the English fallback catalog.
 */
export function getEnglishCatalog() {
    return BUILTIN_LOCALE_MAP.en || BUILTIN_LOCALES[0];
}

/**
 * Resolves the active catalog object for a given language id.
 * @param {string} [lang]
 */
function getActiveCatalog(lang) {
    const id = lang || getState('currentLanguage') || 'en';
    if (id === CUSTOM_LOCALE_ID && customLocale) {
        return customLocale;
    }
    return BUILTIN_LOCALE_MAP[id] || getEnglishCatalog();
}

/**
 * Replaces `{placeholder}` tokens in a translated string.
 * @param {string} template
 * @param {Record<string, string|number>} [vars]
 * @returns {string}
 */
function interpolate(template, vars) {
    let text = String(template);
    if (!vars) return text;
    for (const [name, value] of Object.entries(vars)) {
        text = text.replaceAll(`{${name}}`, String(value ?? ''));
    }
    return text;
}

/**
 * Gets the translation for a specific key based on the current global language.
 * Falls back to English when a key is missing in the active/custom catalog.
 * @param {string} key - The message key (e.g., 'save_button').
 * @param {Record<string, string|number>} [vars] - Placeholder values, e.g. { count: 3 }.
 * @returns {string} The translated string or the original key if not found anywhere.
 */
export function t(key, vars) {
    const active = getActiveCatalog();
    const en = getEnglishCatalog();
    const raw = (active?.messages && active.messages[key])
        || (en?.messages && en.messages[key])
        || key;
    return interpolate(raw, vars);
}

/**
 * Gets a plural-aware translation using the active locale's gettext Plural-Forms rule.
 * Falls back to English plural forms when missing in the active/custom catalog.
 * @param {string} key - The plural message key.
 * @param {number} count - Numeric count used for plural form selection.
 * @param {Record<string, string|number>} [vars] - Extra placeholder values (may override formatted `count`).
 * @returns {string}
 */
export function tp(key, count, vars) {
    const n = Number.isFinite(Number(count)) ? Math.abs(Math.trunc(Number(count))) : 0;
    const active = getActiveCatalog();
    const en = getEnglishCatalog();

    let template = '';
    const activeForms = active?.plurals?.[key];
    if (Array.isArray(activeForms) && activeForms.length > 0) {
        const idx = Math.min(evaluatePluralForm(active.pluralExpr, n), activeForms.length - 1);
        template = activeForms[idx] || '';
    }

    if (!template) {
        const enForms = en?.plurals?.[key];
        if (Array.isArray(enForms) && enForms.length > 0) {
            const idx = Math.min(evaluatePluralForm(en.pluralExpr, n), enForms.length - 1);
            template = enForms[idx] || enForms[0] || '';
        }
    }

    if (!template) {
        template = active?.messages?.[key] || en?.messages?.[key] || key;
    }

    return interpolate(template, { count: n, ...(vars || {}) });
}

/**
 * Lists all built-in locales plus the active custom locale (if loaded).
 * @returns {Array<{ id: string, code: string, name: string, isCustom: boolean, fileName?: string }>}
 */
export function getAvailableLocales() {
    const list = BUILTIN_LOCALES.map((loc) => ({
        id: loc.code,
        code: loc.code,
        name: loc.name,
        isCustom: false
    }));
    if (customLocale) {
        list.push({
            id: CUSTOM_LOCALE_ID,
            code: customLocale.code,
            name: customLocale.name,
            fileName: customLocale.fileName,
            isCustom: true
        });
    }
    return list;
}

/**
 * Resolves the real BCP-47 language code for `<html lang="...">` and `Intl` formatting.
 * @param {string} [lang]
 * @returns {string}
 */
export function getResolvedLangCode(lang) {
    const id = lang || getState('currentLanguage') || 'en';
    if (id === CUSTOM_LOCALE_ID && customLocale) {
        return customLocale.code || 'en';
    }
    return BUILTIN_LOCALE_MAP[id]?.code || 'en';
}

/**
 * Counts recognized keys against the built-in English catalog and validates a custom catalog.
 * @param {{ code?: string, name?: string, pluralExpr?: string, nplurals?: number, messages?: Record<string, string>, plurals?: Record<string, string[]> }} catalog
 * @param {string} [fileName]
 * @returns {{ ok: true, meta: { id: string, code: string, name: string, fileName: string, pluralExpr: string, nplurals: number, messages: Record<string, string>, plurals: Record<string, string[]>, translatedCount: number, totalCount: number } } | { ok: false, reason: string }}
 */
export function registerCustomLocale(catalog, fileName = '') {
    if (!catalog || typeof catalog !== 'object') {
        return { ok: false, reason: 'invalid_catalog' };
    }
    const en = getEnglishCatalog();
    const enMsgKeys = Object.keys(en?.messages || {});
    const enPluralKeys = Object.keys(en?.plurals || {});
    const totalCount = enMsgKeys.length + enPluralKeys.length;

    /** @type {Record<string, string>} */
    const messages = {};
    /** @type {Record<string, string[]>} */
    const plurals = {};
    let translatedCount = 0;

    for (const key of enMsgKeys) {
        const val = catalog.messages?.[key];
        if (typeof val === 'string' && val.trim() !== '') {
            messages[key] = val;
            translatedCount += 1;
        }
    }

    for (const key of enPluralKeys) {
        const forms = catalog.plurals?.[key];
        if (Array.isArray(forms) && forms.some((f) => typeof f === 'string' && f.trim() !== '')) {
            plurals[key] = forms.map((f) => (typeof f === 'string' ? f : ''));
            translatedCount += 1;
        }
    }

    if (translatedCount === 0) {
        return { ok: false, reason: 'no_recognized_keys' };
    }

    const normalized = {
        id: CUSTOM_LOCALE_ID,
        code: String(catalog.code || 'custom').trim() || 'custom',
        name: String(catalog.name || catalog.code || 'Custom').trim() || 'Custom',
        fileName: String(fileName || catalog.fileName || '').trim(),
        pluralExpr: typeof catalog.pluralExpr === 'string' && catalog.pluralExpr.trim() ? catalog.pluralExpr.trim() : 'n != 1',
        nplurals: Number.isInteger(catalog.nplurals) && catalog.nplurals > 0 ? catalog.nplurals : 2,
        messages,
        plurals,
        translatedCount,
        totalCount
    };

    customLocale = normalized;
    return { ok: true, meta: normalized };
}

/**
 * Unregisters the active custom locale (if any).
 */
export function clearCustomLocale() {
    customLocale = null;
}

/**
 * Returns metadata for the loaded custom locale, or null when none is loaded.
 */
export function getCustomLocaleMeta() {
    if (!customLocale) return null;
    const { id, code, name, fileName, translatedCount, totalCount } = customLocale;
    return { id, code, name, fileName, translatedCount, totalCount };
}

/**
 * Scans the DOM and updates all HTML elements that have data-i18n attributes.
 * This is called whenever the language changes.
 */
export function updateUIStrings() {
    document.querySelectorAll('[data-i18n], [data-i18n-placeholder], [data-i18n-title], [data-i18n-alt], [data-i18n-aria-label], [data-i18n-tooltip]').forEach(element => {
        if (element.hasAttribute('data-i18n')) {
            const key = element.getAttribute('data-i18n');
            const translation = t(key);
            if (translation !== key) {
                element.textContent = translation;
            }
        }

        if (element.hasAttribute('data-i18n-placeholder')) {
            const key = element.getAttribute('data-i18n-placeholder');
            const translation = t(key);
            if (translation !== key) {
                element.placeholder = translation;
            }
        }

        if (element.hasAttribute('data-i18n-title')) {
            const key = element.getAttribute('data-i18n-title');
            const translation = t(key);
            if (translation !== key) {
                element.title = translation;
                if (element.tagName === 'SELECT') {
                    element.setAttribute('aria-label', translation);
                }
            }
        }

        if (element.hasAttribute('data-i18n-alt')) {
            const key = element.getAttribute('data-i18n-alt');
            const translation = t(key);
            if (translation !== key) {
                element.alt = translation;
            }
        }

        if (element.hasAttribute('data-i18n-aria-label')) {
            const key = element.getAttribute('data-i18n-aria-label');
            const translation = t(key);
            if (translation !== key) {
                element.setAttribute('aria-label', translation);
            }
        }

        if (element.hasAttribute('data-i18n-tooltip')) {
            const key = element.getAttribute('data-i18n-tooltip');
            const translation = t(key);
            if (translation !== key) {
                element.setAttribute('data-tooltip', translation);
                element.removeAttribute('title');
                if (!element.hasAttribute('data-i18n-aria-label')
                    && (element.tagName === 'BUTTON' || element.tagName === 'SELECT')) {
                    element.setAttribute('aria-label', translation);
                }
            }
        }
    });

    document.querySelectorAll(
        '.list-picker-option[data-i18n], #editor-view-filter option[data-i18n], #settingsTextSize option[data-i18n], #addTermPos option[data-i18n]'
    ).forEach((option) => {
        const key = option.getAttribute('data-i18n');
        const translation = t(key);
        if (translation !== key) {
            option.textContent = translation;
        }
    });

    document.querySelectorAll('.list-picker').forEach((root) => {
        const selected = root.querySelector('.list-picker-option.is-selected');
        const labelEl = root.querySelector('.list-picker-label');
        if (selected && labelEl) labelEl.textContent = selected.textContent;
    });

    document.dispatchEvent(new CustomEvent('algoloc-shortcuts-changed'));
}
