// src/core/qaPrefs.js
// Per-check enablement for QA (persisted in localStorage).

const QA_PREFS_KEY = 'algoloc_qa_prefs';
const QA_PREFS_VERSION = 2;

/** @typedef {'empty_target'|'tag_mismatch'|'glossary_target'|'number_mismatch'|'whitespace_edge'|'double_space'|'length_limit'|'inconsistency'} QaCheckId */

/** @type {readonly QaCheckId[]} */
export const QA_CHECK_IDS = [
    'empty_target',
    'tag_mismatch',
    'glossary_target',
    'number_mismatch',
    'whitespace_edge',
    'double_space',
    'length_limit',
    'inconsistency'
];

/** @type {Record<QaCheckId, boolean>} */
export const DEFAULT_QA_ENABLED = {
    empty_target: false,
    tag_mismatch: true,
    glossary_target: true,
    number_mismatch: true,
    whitespace_edge: true,
    double_space: true,
    length_limit: true,
    inconsistency: true
};

/**
 * @returns {Record<QaCheckId, boolean>}
 */
/**
 * Stored prefs from before empty targets were a normal unfinished row.
 * A later save sets v, so turning the check back on stays on.
 * @param {object} parsed
 * @returns {boolean}
 */
function isLegacyAllOn(parsed) {
    if (parsed.v === QA_PREFS_VERSION) return false;
    return QA_CHECK_IDS.every((id) => parsed[id] !== false);
}

export function loadQaPrefs() {
    try {
        const raw = localStorage.getItem(QA_PREFS_KEY);
        if (!raw) return { ...DEFAULT_QA_ENABLED };
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object') return { ...DEFAULT_QA_ENABLED };
        if (isLegacyAllOn(parsed)) {
            const next = { ...DEFAULT_QA_ENABLED, ...parsed, empty_target: false, v: QA_PREFS_VERSION };
            localStorage.setItem(QA_PREFS_KEY, JSON.stringify(next));
            return next;
        }
        return { ...DEFAULT_QA_ENABLED, ...parsed };
    } catch {
        return { ...DEFAULT_QA_ENABLED };
    }
}

/**
 * @param {Partial<Record<QaCheckId, boolean>>} prefs
 */
export function saveQaPrefs(prefs) {
    const merged = { ...loadQaPrefs(), ...prefs };
    localStorage.setItem(QA_PREFS_KEY, JSON.stringify(merged));
}

/**
 * @param {QaCheckId} checkId
 * @param {Record<QaCheckId, boolean>} [prefs]
 * @returns {boolean}
 */
export function isCheckEnabled(checkId, prefs = loadQaPrefs()) {
    return prefs[checkId] !== false;
}
