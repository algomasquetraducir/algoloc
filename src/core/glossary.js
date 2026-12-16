// src/core/glossary.js
// Legacy TBX in-memory helpers. UI and Dexie persistence live in glossaryStore.js + glossaryPanel.js.

import { getState, setState } from './state.js';
import { t } from './i18n.js';
import { generateTbxBasicXml } from './glossaryStore.js';

/**
 * Generates TBX-Basic XML from in-memory glossary state.
 * @returns {string}
 */
export function generateTBX() {
    const { glossary, glossarySourceLanguage, glossaryTargetLanguage } = getState();
    if (!glossary.length) return '';

    const rows = glossary.map((entry) => ({
        term: entry.srcTerm,
        target: entry.tgtTerm,
        pos: entry.pos || '',
        definition: entry.definition || '',
        langPair: `${entry.srcLang || glossarySourceLanguage}|${entry.tgtLang || glossaryTargetLanguage}`
    }));

    return generateTbxBasicXml(rows, {
        sourceLang: glossarySourceLanguage,
        targetLang: glossaryTargetLanguage
    }) || '';
}

/**
 * Parses a TBX XML string (legacy martif or termEntry) into in-memory glossary state.
 * @param {string} content - The XML string.
 */
export function processTBXContent(content) {
    try {
        const parser = new DOMParser();
        const xmlDoc = parser.parseFromString(content, 'application/xml');

        if (xmlDoc.getElementsByTagName('parsererror').length > 0) {
            throw new Error('Invalid XML/TBX format.');
        }

        const entries = xmlDoc.getElementsByTagName('termEntry');
        const newGlossary = [];
        let firstEntryLangs = { src: '', tgt: '' };

        if (entries.length > 0) {
            const firstSets = entries[0].getElementsByTagName('LangSet');
            if (firstSets.length >= 2) {
                firstEntryLangs.src = firstSets[0].getAttribute('xml:lang');
                firstEntryLangs.tgt = firstSets[1].getAttribute('xml:lang');
            }
        }

        for (const entry of entries) {
            const sets = entry.getElementsByTagName('LangSet');
            if (sets.length >= 2) {
                const lang1 = sets[0].getAttribute('xml:lang');
                const term1 = sets[0].getElementsByTagName('tig')[0]?.getElementsByTagName('term')[0]?.textContent || '';
                const lang2 = sets[1].getAttribute('xml:lang');
                const term2 = sets[1].getElementsByTagName('tig')[0]?.getElementsByTagName('term')[0]?.textContent || '';
                newGlossary.push({ srcLang: lang1, srcTerm: term1, tgtLang: lang2, tgtTerm: term2 });
            }
        }

        setState({
            glossary: newGlossary,
            glossarySourceLanguage: firstEntryLangs.src || 'en-US',
            glossaryTargetLanguage: firstEntryLangs.tgt || 'es-ES'
        });
    } catch (error) {
        console.error('Error loading TBX file:', error);
        throw error;
    }
}

/**
 * Parses TBX content with validation and updates application state.
 * @param {string} content - TBX XML string.
 */
export async function importTBXContent(content) {
    const parser = new DOMParser();
    const xmlDoc = parser.parseFromString(content, 'application/xml');

    if (xmlDoc.getElementsByTagName('parsererror').length > 0) {
        throw new Error('Invalid XML/TBX format.');
    }

    if (xmlDoc.getElementsByTagName('tu').length > 0) {
        throw new Error('Attempted to load TMX into Glossary.');
    }

    processTBXContent(content);

    const { glossary } = getState();
    if (glossary.length === 0) {
        throw new Error(t('error_loading_tbx_file'));
    }
}
