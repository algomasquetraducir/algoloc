// src/core/qaIssueText.js
// Shared QA issue message formatting (panel + gutter tooltips).

import { t } from './i18n.js';

/**
 * @param {import('./qaChecks.js').QaIssue} issue
 * @returns {string}
 */
export function formatQaIssueMessage(issue) {
    const template = t(issue.messageKey);
    const vars = issue.messageVars || {};
    return Object.entries(vars).reduce(
        (text, [key, value]) => text.replace(`{${key}}`, value ?? ''),
        template
    );
}
