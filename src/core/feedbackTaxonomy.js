// src/core/feedbackTaxonomy.js
// Constructive review taxonomy: stable English enums + comment starter template.

/** @typedef {'linguistic'|'terminology'|'meaning'|'fluency'|'consistency'|'internationalization'|'cultural_adaptation'|'kudos'} FeedbackCategory */

/** @typedef {'preferential'|'minor'|'major'} FeedbackSeverity */

/** Stable category ids stored in Dexie / .algoloc for document feedback. */
export const FEEDBACK_CATEGORIES = Object.freeze([
    'linguistic',
    'terminology',
    'meaning',
    'fluency',
    'consistency',
    'internationalization',
    'cultural_adaptation',
    'kudos'
]);

/** Extended category list for Screenshot Review (adds visual layout defects). */
export const SCREENSHOT_FEEDBACK_CATEGORIES = Object.freeze([
    'layout',
    ...FEEDBACK_CATEGORIES
]);

/** Stable severity ids (preferential softest → major strongest). */
export const FEEDBACK_SEVERITIES = Object.freeze([
    'preferential',
    'minor',
    'major'
]);

/** Sort weight for reports (higher = more severe). Kudos handled separately. */
export const FEEDBACK_SEVERITY_RANK = Object.freeze({
    preferential: 1,
    minor: 2,
    major: 3
});

/** Default category / severity for the add form. */
export const FEEDBACK_DEFAULT_CATEGORY = 'fluency';
export const FEEDBACK_DEFAULT_SEVERITY = 'minor';

/**
 * Starter comment template (plain text; labels localized at insert time via i18n).
 * Stored comments are free text; this is only a UI convenience.
 */
export const FEEDBACK_COMMENT_TEMPLATE_LINES = Object.freeze([
    'Source:',
    '',
    'Current target:',
    '',
    'Expected target:',
    '',
    'Reason for change:',
    ''
]);

/**
 * @param {string} [category]
 * @returns {FeedbackCategory|''}
 */
export function normalizeFeedbackCategory(category) {
    const key = String(category ?? '')
        .trim()
        .toLowerCase()
        .replace(/[\s-]+/g, '_');
    return FEEDBACK_CATEGORIES.includes(key) ? /** @type {FeedbackCategory} */ (key) : '';
}

/**
 * Normalizes a Screenshot Review category id (includes 'layout').
 * @param {string} [category]
 * @returns {FeedbackCategory|'layout'|''}
 */
export function normalizeScreenshotCategory(category) {
    const key = String(category ?? '')
        .trim()
        .toLowerCase()
        .replace(/[\s-]+/g, '_');
    return SCREENSHOT_FEEDBACK_CATEGORIES.includes(key)
        ? /** @type {FeedbackCategory|'layout'} */ (key)
        : '';
}

/**
 * @param {string} [severity]
 * @returns {FeedbackSeverity|''}
 */
export function normalizeFeedbackSeverity(severity) {
    const key = String(severity ?? '')
        .trim()
        .toLowerCase();
    return FEEDBACK_SEVERITIES.includes(key) ? /** @type {FeedbackSeverity} */ (key) : '';
}

/**
 * @param {string} [comment]
 * @returns {string}
 */
export function normalizeFeedbackComment(comment) {
    return String(comment ?? '').trim();
}

/**
 * Builds the default comment textarea value with localized section labels when `t` is provided.
 * @param {(key: string) => string} [getString]
 * @returns {string}
 */
export function buildFeedbackCommentTemplate(getString) {
    const label = (key, fallback) => {
        if (typeof getString !== 'function') return fallback;
        const value = getString(key);
        return value && value !== key ? value : fallback;
    };

    return [
        `${label('feedback_comment_label_source', 'Source:')}`,
        '',
        `${label('feedback_comment_label_current', 'Current target:')}`,
        '',
        `${label('feedback_comment_label_expected', 'Expected target:')}`,
        '',
        `${label('feedback_comment_label_reason', 'Reason for change:')}`,
        ''
    ].join('\n');
}

/**
 * i18n key for a category label.
 * @param {string} category
 * @returns {string}
 */
export function feedbackCategoryLabelKey(category) {
    const id = normalizeScreenshotCategory(category);
    return id ? `feedback_category_${id}` : '';
}

/**
 * i18n key for a category definition hint.
 * @param {string} category
 * @returns {string}
 */
export function feedbackCategoryHintKey(category) {
    const id = normalizeScreenshotCategory(category);
    return id ? `feedback_category_${id}_hint` : '';
}

/**
 * i18n key for a severity label.
 * @param {string} severity
 * @returns {string}
 */
export function feedbackSeverityLabelKey(severity) {
    const id = normalizeFeedbackSeverity(severity);
    return id ? `feedback_severity_${id}` : '';
}

/**
 * i18n key for a severity definition hint.
 * @param {string} severity
 * @returns {string}
 */
export function feedbackSeverityHintKey(severity) {
    const id = normalizeFeedbackSeverity(severity);
    return id ? `feedback_severity_${id}_hint` : '';
}

/**
 * @param {string} a
 * @param {string} b
 * @returns {number}
 */
export function compareFeedbackSeverityDesc(a, b) {
    const rankA = FEEDBACK_SEVERITY_RANK[normalizeFeedbackSeverity(a)] || 0;
    const rankB = FEEDBACK_SEVERITY_RANK[normalizeFeedbackSeverity(b)] || 0;
    return rankB - rankA;
}
