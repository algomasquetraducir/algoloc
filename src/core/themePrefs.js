// src/core/themePrefs.js
// Light is the default. Dark is a saved choice.

import { t } from './i18n.js';

export const THEME_STORAGE_KEY = 'algoloc_theme';

/** @typedef {'light' | 'dark'} Theme */

/** @returns {Theme} */
export function getTheme() {
    return localStorage.getItem(THEME_STORAGE_KEY) === 'dark' ? 'dark' : 'light';
}

/**
 * Applies the theme and labels every toggle with the mode it will switch to.
 * @param {Theme} [theme]
 */
export function applyTheme(theme = getTheme()) {
    const next = theme === 'dark' ? 'dark' : 'light';
    const root = document.documentElement;
    root.classList.add('theme-switching');
    root.dataset.theme = next;
    requestAnimationFrame(() => {
        requestAnimationFrame(() => root.classList.remove('theme-switching'));
    });
    const key = next === 'dark' ? 'theme_to_light' : 'theme_to_dark';
    document.querySelectorAll('[data-theme-toggle]').forEach((el) => {
        el.setAttribute('data-i18n', key);
        el.textContent = t(key);
    });
}

export function toggleTheme() {
    const next = getTheme() === 'dark' ? 'light' : 'dark';
    localStorage.setItem(THEME_STORAGE_KEY, next);
    applyTheme(next);
}

export function bindThemeToggle() {
    document.querySelectorAll('[data-theme-toggle]').forEach((el) => {
        el.addEventListener('click', (event) => {
            event.preventDefault();
            toggleTheme();
        });
    });
}
