// src/ui/importToast.js
// Toast copy for main vs reference TM/glossary imports.

import { t, tp } from '../core/i18n.js';
import { truncateFileName } from '../core/utils/text.js';
import { shouldAnnounceResourceImport } from '../core/resourceImport.js';
import { buildLangPair, parseLangPair } from '../core/tmStore.js';
import { showToast } from './toast.js';
import { setInlineNotice } from './inlineNotice.js';

/**
 * @param {string} template
 * @param {{ count: number, name?: string }} params
 * @returns {string}
 */
function formatImportMessage(template, { count, name = '' }) {
    return template.replace('{count}', String(count)).replace('{name}', name);
}

/**
 * @param {{ sourceLang: string, targetLang: string }} pair
 * @returns {string}
 */
function formatPairArrow(pair) {
    return `${pair.sourceLang} → ${pair.targetLang}`;
}

/**
 * Shows the appropriate toast after a TM or glossary file import.
 * @param {'tm' | 'glossary'} resource
 * @param {{ origin?: string, count: number, fileName?: string, divertedToReference?: boolean }} options
 */
export function showResourceImportToast(resource, { origin = 'Main', count, fileName = '', divertedToReference = false } = {}) {
    if (!shouldAnnounceResourceImport({ origin, divertedToReference })) return;

    const isReference = origin === 'Reference';
    let key;

    if (divertedToReference) {
        key = resource === 'tm'
            ? 'tm_import_as_reference_because_main'
            : 'glossary_import_as_reference_because_main';
    } else if (resource === 'tm') {
        key = isReference ? 'tm_reference_import_success' : 'tm_main_import_success';
    } else {
        key = isReference ? 'glossary_reference_import_success' : 'glossary_main_import_success';
    }

    const name = truncateFileName(fileName);
    showToast(tp(key, count, { name }));
}

/**
 * Warns when an imported TMX/TBX language pair differs from the open project.
 * Units keep the file pair (not silently retagged).
 * @param {'tm' | 'glossary'} resource
 * @param {{ filePair: { sourceLang: string, targetLang: string }, projectPair: { sourceLang: string, targetLang: string } }} options
 */
export function showResourceLangMismatchToast(resource, { filePair, projectPair }) {
    const key = resource === 'tm' ? 'tm_import_lang_mismatch' : 'glossary_import_lang_mismatch';
    const message = t(key)
        .replace('{file}', formatPairArrow(filePair))
        .replace('{project}', formatPairArrow(projectPair));
    const hostId = resource === 'tm' ? 'tm-content' : 'glossary-content';
    setInlineNotice(document.getElementById(hostId), message);
}

/**
 * Persistent note when every stored unit belongs to some other language pair.
 * Empty when the project pair has units, or when nothing is stored.
 * @param {'tm' | 'glossary'} resource
 * @param {Array<{ langPair?: string }>} entries
 * @param {{ sourceLang?: string, targetLang?: string }} projectPair
 * @returns {string}
 */
export function hiddenForeignLangNote(resource, entries, projectPair) {
    if (!projectPair?.sourceLang || !projectPair?.targetLang || !entries?.length) return '';
    const projectKey = buildLangPair(projectPair.sourceLang, projectPair.targetLang);
    if (entries.some((entry) => entry?.langPair === projectKey)) return '';

    const labels = [];
    const seen = new Set();
    for (const entry of entries) {
        if (!entry?.langPair || entry.langPair === projectKey || seen.has(entry.langPair)) continue;
        seen.add(entry.langPair);
        labels.push(formatPairArrow(parseLangPair(entry.langPair)));
    }
    if (!labels.length) return '';

    const key = resource === 'tm' ? 'tm_lang_hidden' : 'glossary_lang_hidden';
    return t(key)
        .replace('{file}', labels.join(', '))
        .replace('{project}', formatPairArrow(projectPair));
}
