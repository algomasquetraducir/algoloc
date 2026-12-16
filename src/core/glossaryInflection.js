// src/core/glossaryInflection.js
// Conservative English plural/singular surface forms for glossary matching (option A).

/** Nouns that must not be inflected automatically. */
const UNCOUNTABLE_ENGLISH = new Set([
    'news',
    'series',
    'species',
    'means',
    'physics',
    'mathematics',
    'economics',
    'politics',
    'ethics',
    'lens'
]);

/** Surface suffixes that are not inflected (gerunds, adjectives, etc.). */
const NON_NOUN_SUFFIX = /(?:ing|able|ible|ed|ness|ment)$/;

/**
 * @param {string} [langCode]
 * @returns {boolean}
 */
export function isEnglishSourceLang(langCode) {
    if (!langCode) return false;
    const primary = String(langCode).trim().toLowerCase().split(/[-_]/)[0];
    return primary === 'en';
}

/**
 * @param {string} term
 * @returns {boolean}
 */
function isInflectableSingleToken(term) {
    if (!term || term.length < 3) return false;
    if (/\s/.test(term)) return false;
    return /^[A-Za-z]+(?:-[A-Za-z]+)*$/.test(term);
}

/**
 * @param {string} lower
 * @returns {string|null}
 */
function pluralizeEnglish(lower) {
    if (!/^[a-z]+(?:-[a-z]+)*$/.test(lower)) return null;
    if (UNCOUNTABLE_ENGLISH.has(lower)) return null;
    if (NON_NOUN_SUFFIX.test(lower)) return null;
    if (singularizeEnglish(lower)) return null;

    if (/(?:x|z|ch|sh)$/.test(lower)) {
        return `${lower}es`;
    }

    if (/[^aeiou]y$/.test(lower)) {
        return `${lower.slice(0, -1)}ies`;
    }

    if (/[^aeiou]s$/.test(lower) || lower.endsWith('us')) {
        return `${lower}es`;
    }

    if (lower.endsWith('s')) {
        return null;
    }

    return `${lower}s`;
}

/**
 * @param {string} lower
 * @returns {string|null}
 */
function singularizeEnglish(lower) {
    if (!/^[a-z]+(?:-[a-z]+)*$/.test(lower)) return null;
    if (UNCOUNTABLE_ENGLISH.has(lower)) return null;
    if (NON_NOUN_SUFFIX.test(lower)) return null;

    if (/[^aeiou]ies$/.test(lower) && lower.length > 4) {
        const candidate = `${lower.slice(0, -3)}y`;
        if (pluralizeEnglish(candidate) === lower) {
            return candidate;
        }
    }

    if (/(?:x|z|ch|sh)es$/.test(lower)) {
        const candidate = lower.slice(0, -2);
        if (pluralizeEnglish(candidate) === lower) {
            return candidate;
        }
    }

    if (/[^aeiou]es$/.test(lower) || lower.endsWith('uses')) {
        const candidate = lower.slice(0, -2);
        if (candidate.length >= 3 && pluralizeEnglish(candidate) === lower) {
            return candidate;
        }
    }

    if (lower.endsWith('s') && !lower.endsWith('ss') && lower.length > 3) {
        const candidate = lower.slice(0, -1);
        if (candidate.length < 3) return null;
        if (pluralizeEnglish(candidate) === lower) {
            return candidate;
        }
    }

    return null;
}

/**
 * Builds conservative English match variants (canonical term + verified plural/singular).
 * @param {string} term
 * @returns {string[]}
 */
export function expandEnglishTermVariants(term) {
    if (!isInflectableSingleToken(term)) {
        return [term];
    }

    const variants = new Set([term]);
    const lower = term.toLowerCase();

    const plural = pluralizeEnglish(lower);
    if (plural && plural !== lower) {
        variants.add(plural);
    }

    const singular = singularizeEnglish(lower);
    if (singular && singular !== lower) {
        variants.add(singular);
    }

    return [...variants];
}

/**
 * Match variants for a glossary term, language-aware.
 * @param {string} term
 * @param {string} [sourceLang]
 * @returns {string[]}
 */
export function expandTermVariantsForMatching(term, sourceLang) {
    if (!term) return [];
    if (!isEnglishSourceLang(sourceLang)) {
        return [term];
    }
    return expandEnglishTermVariants(term);
}
