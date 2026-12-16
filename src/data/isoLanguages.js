// src/data/isoLanguages.js

/** Frequently used locales — shown first in TM/glossary/settings selectors. */
const PINNED_LOCALES = [
    { code: 'en-US', name: 'English (United States)' },
    { code: 'en-GB', name: 'English (United Kingdom)' },
    { code: 'es-ES', name: 'Español (España)' },
    { code: 'es-419', name: 'Español (Latinoamérica)' },
    { code: 'es-MX', name: 'Español (México)' },
    { code: 'fr', name: 'Français' },
    { code: 'de', name: 'Deutsch' },
    { code: 'it', name: 'Italiano' },
    { code: 'pt-BR', name: 'Português (Brasil)' }
];

/** Remaining locales — alphabetical by display name. */
const OTHER_LOCALES = [
    { code: 'ar', name: 'العربية (Arabic)' },
    { code: 'bg', name: 'Български (Bulgarian)' },
    { code: 'ca', name: 'Català' },
    { code: 'cs', name: 'Čeština' },
    { code: 'da', name: 'Dansk' },
    { code: 'el', name: 'Ελληνικά (Greek)' },
    { code: 'en', name: 'English' },
    { code: 'es', name: 'Español' },
    { code: 'eu', name: 'Euskara' },
    { code: 'fi', name: 'Suomi' },
    { code: 'ga', name: 'Gaeilge' },
    { code: 'gl', name: 'Galego' },
    { code: 'he', name: 'עברית (Hebrew)' },
    { code: 'hr', name: 'Hrvatski' },
    { code: 'hu', name: 'Magyar' },
    { code: 'id', name: 'Bahasa Indonesia' },
    { code: 'is', name: 'Íslenska' },
    { code: 'ja', name: '日本語 (Japanese)' },
    { code: 'ko', name: '한국어 (Korean)' },
    { code: 'lt', name: 'Lietuvių' },
    { code: 'lv', name: 'Latviešu' },
    { code: 'ms', name: 'Bahasa Melayu' },
    { code: 'mt', name: 'Malti' },
    { code: 'nl', name: 'Nederlands' },
    { code: 'no', name: 'Norsk' },
    { code: 'pl', name: 'Polski' },
    { code: 'pt', name: 'Português' },
    { code: 'ro', name: 'Română' },
    { code: 'ru', name: 'Русский (Russian)' },
    { code: 'sr', name: 'Srpski' },
    { code: 'sk', name: 'Slovenčina' },
    { code: 'sl', name: 'Slovenščina' },
    { code: 'sv', name: 'Svenska' },
    { code: 'th', name: 'ไทย (Thai)' },
    { code: 'tr', name: 'Türkçe' },
    { code: 'uk', name: 'Українська (Ukrainian)' },
    { code: 'vi', name: 'Tiếng Việt (Vietnamese)' },
    { code: 'zh', name: '中文 (Chinese)' }
];

/** Common ISO 639 / BCP-47 codes for TM, glossary, and default language settings. */
export const isoLanguagesData = [...PINNED_LOCALES, ...OTHER_LOCALES];

/** Number of pinned (common) locales listed before the divider in language pickers. */
export const pinnedLocaleCount = PINNED_LOCALES.length;

/** @returns {ReadonlyArray<{ code: string, name: string }>} */
export function getPinnedLocales() {
    return PINNED_LOCALES;
}

/** @returns {ReadonlyArray<{ code: string, name: string }>} */
export function getOtherLocales() {
    return OTHER_LOCALES;
}

/**
 * Full display label for a locale (e.g. "Español (México) (es-MX)").
 * @param {{ code: string, name: string }} lang
 * @returns {string}
 */
export function formatLanguageFullLabel({ code, name }) {
    return `${name} (${code})`;
}

/**
 * Compact label for narrow panel pickers (e.g. "Български (bg)", "English (en-US)").
 * Uses the short language name plus BCP-47 code.
 * @param {{ code: string, name: string }} lang
 * @returns {string}
 */
export function formatLanguageOptionLabel({ code, name }) {
    const shortName = name.split(' (')[0];
    return `${shortName} (${code})`;
}

/**
 * Populates the ISO language datalist used by glossary and TM inputs.
 */
export function populateIsoLanguagesDatalist() {
    const datalist = document.getElementById('isoLanguages');
    if (!datalist) return;

    datalist.innerHTML = '';
    isoLanguagesData.forEach((lang) => {
        const option = document.createElement('option');
        option.value = lang.code;
        option.textContent = lang.name;
        datalist.appendChild(option);
    });
}
