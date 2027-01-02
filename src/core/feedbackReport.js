// src/core/feedbackReport.js
// Full-file HTML constructive review report (downloadable artifact).

import {
    FEEDBACK_CATEGORIES,
    FEEDBACK_SEVERITIES,
    compareFeedbackSeverityDesc,
    feedbackCategoryLabelKey,
    feedbackSeverityLabelKey
} from './feedbackTaxonomy.js';
import { buildReviewDiffHtml, escapeHtml } from './feedbackDiff.js';
import {
    hasCapturedReviewPrevious,
    segmentTargetChangedInReview
} from './feedbackStore.js';
/** Standalone mark for a downloaded report. */
export const REPORT_FAVICON =
    'data:image/svg+xml,' +
    encodeURIComponent(
        '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32"><rect width="32" height="32" rx="6" fill="#f7f6f1"/><path fill="#6e4a86" d="M5.64 17.19H11.91L11.96 18.3H5.56ZM6.88 22.75Q6.88 22.97 6.72 23.1Q6.57 23.23 6.23 23.23H2.9Q2.57 23.23 2.41 23.1Q2.25 22.97 2.25 22.75Q2.25 22.59 2.34 22.48Q2.43 22.36 2.66 22.25L3.01 22.11Q3.33 21.95 3.51 21.7Q3.68 21.44 3.88 20.79L7.28 10.41Q7.42 9.94 7.36 9.74Q7.29 9.53 6.92 9.4Q6.62 9.31 6.51 9.17Q6.39 9.04 6.39 8.85Q6.39 8.63 6.55 8.5Q6.71 8.37 7.05 8.37H12.23Q12.57 8.37 12.73 8.5Q12.89 8.63 12.89 8.85Q12.89 9.05 12.76 9.18Q12.64 9.31 12.38 9.39Q12.09 9.48 12.04 9.64Q11.98 9.8 12.1 10.16L15.71 21.04Q15.88 21.57 16.07 21.82Q16.26 22.07 16.61 22.17Q16.92 22.29 17.03 22.42Q17.13 22.54 17.13 22.75Q17.13 22.97 16.97 23.1Q16.81 23.23 16.47 23.23H11.79Q11.46 23.23 11.31 23.1Q11.15 22.97 11.15 22.75Q11.15 22.56 11.26 22.44Q11.37 22.32 11.6 22.25L12.21 22.12Q12.48 22.03 12.47 21.84Q12.46 21.65 12.33 21.24L8.58 9.65L8.93 9.43L5.29 20.62Q5.15 21.06 5.15 21.34Q5.15 21.62 5.32 21.8Q5.5 21.97 5.86 22.12L6.43 22.26Q6.64 22.34 6.76 22.45Q6.88 22.56 6.88 22.75ZM23.89 9.4 23.29 9.54Q23.04 9.61 22.9 9.76Q22.76 9.91 22.76 10.15V21.42Q22.76 21.82 22.99 22Q23.23 22.17 23.7 22.17H25.47Q26.07 22.17 26.5 22.01Q26.92 21.84 27.26 21.43Q27.6 21.02 27.95 20.25L28.59 18.79Q28.71 18.52 28.9 18.43Q29.09 18.34 29.33 18.4Q29.58 18.47 29.69 18.64Q29.8 18.82 29.71 19.12L28.76 22.85Q28.64 23.25 28.46 23.44Q28.29 23.63 27.95 23.63Q27.73 23.63 27.51 23.53Q27.29 23.44 27.03 23.34Q26.77 23.23 26.38 23.23H18.53Q18.21 23.23 18.05 23.1Q17.9 22.97 17.9 22.75Q17.9 22.34 18.34 22.2L18.95 22.07Q19.2 21.99 19.34 21.84Q19.48 21.7 19.48 21.46V10.15Q19.48 9.91 19.34 9.76Q19.2 9.61 18.95 9.54L18.34 9.4Q17.9 9.26 17.9 8.86Q17.9 8.63 18.05 8.5Q18.21 8.37 18.53 8.37H23.7Q24.03 8.37 24.19 8.5Q24.34 8.63 24.34 8.86Q24.34 9.26 23.89 9.4Z"/></svg>'
    );

/**
 * @typedef {object} ReportSegment
 * @property {number} id
 * @property {number} blockId
 * @property {number} sentenceIndex
 * @property {string} [contextLabel]
 * @property {string} source
 * @property {string} target
 * @property {string|null} [reviewPreviousTarget]
 */

/**
 * @typedef {'edited_with_feedback'|'feedback_only'|'edited_no_feedback'|'unchanged'} ReportSegmentStatus
 */

const REPORT_STATUSES = Object.freeze([
    'edited_with_feedback',
    'feedback_only',
    'edited_no_feedback',
    'unchanged'
]);

/**
 * @param {(key: string) => string} t
 * @param {string} key
 * @param {string} fallback
 */
function label(t, key, fallback) {
    if (typeof t !== 'function') return fallback;
    const value = t(key);
    return value && value !== key ? value : fallback;
}

/**
 * @param {ReportSegment} seg
 * @param {Set<number>} feedbackSegmentIds
 * @returns {ReportSegmentStatus}
 */
export function classifyReportSegment(seg, feedbackSegmentIds) {
    const id = Number(seg.id);
    const hasFeedback = feedbackSegmentIds.has(id);
    const changed = segmentTargetChangedInReview(seg);
    if (hasFeedback && changed) return 'edited_with_feedback';
    if (hasFeedback) return 'feedback_only';
    if (changed) return 'edited_no_feedback';
    return 'unchanged';
}

/**
 * Full status label (segment cards).
 * @param {ReportSegmentStatus} status
 * @param {(key: string) => string} t
 * @returns {string}
 */
function statusLabelFor(status, t) {
    if (status === 'edited_with_feedback') {
        return label(t, 'feedback_report_status_edited_with_feedback', 'Changed with note');
    }
    if (status === 'feedback_only') {
        return label(t, 'feedback_report_status_feedback_only', 'Note only (target unchanged)');
    }
    if (status === 'edited_no_feedback') {
        return label(t, 'feedback_report_status_edited_no_feedback', 'Changed without a note');
    }
    return label(t, 'feedback_report_status_unchanged', 'Untouched');
}

/**
 * Short filter-chip label for segment state.
 * @param {ReportSegmentStatus} status
 * @param {(key: string) => string} t
 * @returns {string}
 */
function filterLabelFor(status, t) {
    if (status === 'edited_with_feedback') {
        return label(t, 'feedback_report_filter_edited_with_feedback', 'Changed with note');
    }
    if (status === 'feedback_only') {
        return label(t, 'feedback_report_filter_feedback_only', 'Note only');
    }
    if (status === 'edited_no_feedback') {
        return label(t, 'feedback_report_filter_edited_no_feedback', 'Changed, no note');
    }
    return label(t, 'feedback_report_filter_unchanged', 'Untouched');
}

/**
 * Formats a human-readable context line for the report header.
 * Bare numeric / short ids become "Unit {id}"; empty falls back to "Segment {n}".
 * @param {ReportSegment} seg
 * @param {number} displayId
 * @param {(key: string) => string} t
 * @returns {string}
 */
export function formatReportContextLabel(seg, displayId, t) {
    const raw = String(seg?.contextLabel ?? '').trim();
    if (!raw) {
        return label(t, 'feedback_report_context_segment', 'Segment {n}').replace(
            '{n}',
            String(displayId)
        );
    }
    if (/[A-Za-z]/.test(raw) || /[·/()]/.test(raw) || /\s/.test(raw)) {
        return raw;
    }
    return label(t, 'feedback_report_context_unit', 'Unit {id}').replace('{id}', raw);
}

/**
 * Builds a standalone HTML review report string (full file + client-side filters).
 * @param {object} params
 * @param {string} params.projectName
 * @param {string} params.sourceLang
 * @param {string} params.targetLang
 * @param {ReportSegment[]} params.segments
 * @param {Array<object>} params.feedback
 * @param {(key: string) => string} params.t
 * @returns {string}
 */
export function buildFeedbackReportHtml({
    projectName,
    sourceLang,
    targetLang,
    segments,
    feedback,
    t,
    lang
}) {
    const docLang = typeof document !== 'undefined' ? document.documentElement?.lang : '';
    const reportLang = String(lang || docLang || 'en').trim() || 'en';
    const feedbackBySegment = new Map();
    (feedback || []).forEach((item) => {
        const id = Number(item.segmentId);
        if (!feedbackBySegment.has(id)) feedbackBySegment.set(id, []);
        feedbackBySegment.get(id).push(item);
    });

    const feedbackSegmentIds = new Set(feedbackBySegment.keys());
    const rows = (() => {
        const hasMultipleFiles = new Set(
            (segments || []).map((s) => String(s?.filePath || '')).filter(Boolean)
        ).size > 1;
        if (!hasMultipleFiles) {
            return (segments || []).map((seg, index) => ({
                seg,
                displayId: index + 1,
                filePath: String(seg?.filePath || ''),
                status: classifyReportSegment(seg, feedbackSegmentIds),
                items: feedbackBySegment.get(Number(seg.id)) || []
            }));
        }
        const localCounter = new Map();
        return (segments || []).map((seg) => {
            const fp = String(seg?.filePath || '');
            const next = (localCounter.get(fp) || 0) + 1;
            localCounter.set(fp, next);
            return {
                seg,
                displayId: next,
                filePath: fp,
                status: classifyReportSegment(seg, feedbackSegmentIds),
                items: feedbackBySegment.get(Number(seg.id)) || []
            };
        });
    })();

    const distinctFilePaths = [...new Set(rows.map((r) => r.filePath).filter(Boolean))];
    const isGroupedByFile = distinctFilePaths.length > 1;

    const statusRank = {
        edited_no_feedback: 0,
        feedback_only: 1,
        edited_with_feedback: 2,
        unchanged: 3
    };
    const fileOrderMap = new Map(distinctFilePaths.map((p, i) => [p, i]));
    const ordered = rows.slice().sort((a, b) => {
        if (isGroupedByFile) {
            const fa = fileOrderMap.get(a.filePath) ?? 0;
            const fb = fileOrderMap.get(b.filePath) ?? 0;
            if (fa !== fb) return fa - fb;
        }
        const ra = statusRank[a.status] ?? 9;
        const rb = statusRank[b.status] ?? 9;
        if (ra !== rb) return ra - rb;
        return a.displayId - b.displayId;
    });

    const countStatus = (status) => rows.filter((r) => r.status === status).length;
    const counts = {
        edited_with_feedback: countStatus('edited_with_feedback'),
        feedback_only: countStatus('feedback_only'),
        edited_no_feedback: countStatus('edited_no_feedback'),
        unchanged: countStatus('unchanged')
    };

    const feedbackRows = feedback || [];
    const kudosCount = feedbackRows.filter((f) => f.category === 'kudos').length;
    const scoredFeedback = feedbackRows.filter((f) => f.category !== 'kudos');
    const bySeverity = {};
    FEEDBACK_SEVERITIES.forEach((s) => {
        bySeverity[s] = scoredFeedback.filter((f) => f.severity === s).length;
    });

    const metricCells = [
        {
            value: rows.length,
            label: label(t, 'feedback_report_count_segments', 'Segments')
        },
        {
            value: feedbackRows.length,
            label: label(t, 'feedback_report_count_feedback', 'Feedback items')
        }
    ];
    if (kudosCount) {
        metricCells.push({
            value: kudosCount,
            label: label(t, 'feedback_category_kudos', 'Kudos')
        });
    }
    const metricsHtml = metricCells
        .map(
            (cell) => `<div class="metric">
      <strong>${cell.value}</strong>
      <span>${escapeHtml(cell.label)}</span>
    </div>`
        )
        .join('');
    const severityBits = FEEDBACK_SEVERITIES.map((s) => {
        const count = bySeverity[s] || 0;
        if (!count) return '';
        return `<span class="sev sev-${escapeHtml(s)}">${escapeHtml(
            label(t, feedbackSeverityLabelKey(s), s)
        )} ${count}</span>`;
    }).filter(Boolean);
    const severityRow = severityBits.length
        ? `<div class="sev-row" aria-label="${escapeHtml(
              label(t, 'feedback_report_severity_legend', 'By severity')
          )}">${severityBits.join('')}</div>`
        : '';

    const filterButtons = REPORT_STATUSES.map((status) => {
        const activeByDefault = status !== 'unchanged';
        const pressed = activeByDefault ? 'true' : 'false';
        const activeClass = activeByDefault ? ' is-on' : '';
        return `<button type="button" class="chip chip--${escapeHtml(
            status
        )}${activeClass}" data-filter-status="${escapeHtml(status)}" aria-pressed="${pressed}">
      ${escapeHtml(filterLabelFor(status, t))}
      <strong>${counts[status]}</strong>
    </button>`;
    }).join('');

    const byCategory = {};
    FEEDBACK_CATEGORIES.forEach((c) => {
        byCategory[c] = feedbackRows.filter((f) => f.category === c).length;
    });
    const categoryButtons = FEEDBACK_CATEGORIES.filter((c) => byCategory[c] > 0)
        .map((c) => {
            const chipClass = c === 'kudos' ? 'chip--cat-kudos' : 'chip--cat';
            return `<button type="button" class="chip ${chipClass} is-on" data-filter-category="${escapeHtml(
                c
            )}" aria-pressed="true">
      ${escapeHtml(label(t, feedbackCategoryLabelKey(c), c))}
      <strong>${byCategory[c]}</strong>
    </button>`;
        })
        .join('');

    const severityButtons = FEEDBACK_SEVERITIES.filter((s) => (bySeverity[s] || 0) > 0)
        .map((s) => {
            return `<button type="button" class="chip chip--sev-${escapeHtml(
                s
            )} is-on" data-filter-severity="${escapeHtml(s)}" aria-pressed="true">
      ${escapeHtml(label(t, feedbackSeverityLabelKey(s), s))}
      <strong>${bySeverity[s]}</strong>
    </button>`;
        })
        .join('');

    let lastRenderedFilePath = null;
    const segmentSections = ordered
        .map(({ seg, displayId, filePath, status, items }) => {
            const fileHeadingHtml = isGroupedByFile && filePath && filePath !== lastRenderedFilePath
                ? `<h2 class="file-group-heading" data-file-group="${escapeHtml(filePath)}">${escapeHtml(filePath)}</h2>`
                : '';
            if (isGroupedByFile && filePath) lastRenderedFilePath = filePath;
            const prev = hasCapturedReviewPrevious(seg.reviewPreviousTarget)
                ? String(seg.reviewPreviousTarget)
                : null;
            const current = String(seg.target ?? '');
            const showDiff = prev !== null && prev !== current;
            const statusLabel = statusLabelFor(status, t);
            const ctx = formatReportContextLabel(seg, displayId, t);
            const hiddenByDefault = status === 'unchanged' ? ' hidden' : '';
            const cats = [...new Set(items.map((i) => i.category).filter(Boolean))];
            const sevs = [
                ...new Set(
                    items
                        .filter((i) => i.category !== 'kudos')
                        .map((i) => i.severity)
                        .filter(Boolean)
                )
            ];

            const itemsHtml = items
                .slice()
                .sort((a, b) => {
                    if (a.category === 'kudos' && b.category !== 'kudos') return 1;
                    if (b.category === 'kudos' && a.category !== 'kudos') return -1;
                    return compareFeedbackSeverityDesc(a.severity, b.severity);
                })
                .map((item) => {
                    const isKudos = item.category === 'kudos';
                    const sevClass = isKudos ? 'kudos' : escapeHtml(item.severity);
                    const meta = isKudos
                        ? `<strong>${escapeHtml(label(t, feedbackCategoryLabelKey(item.category), item.category))}</strong>`
                        : `<strong>${escapeHtml(label(t, feedbackCategoryLabelKey(item.category), item.category))}</strong>
            · ${escapeHtml(label(t, feedbackSeverityLabelKey(item.severity), item.severity))}`;
                    return `<li class="fb-item severity-${sevClass}" data-category="${escapeHtml(
                        item.category
                    )}" data-severity="${isKudos ? '' : escapeHtml(item.severity)}">
          <div class="fb-meta">${meta}</div>
          <pre class="fb-comment">${escapeHtml(item.comment)}</pre>
        </li>`;
                })
                .join('');

            const aiEdited =
                Boolean(seg.aiDraft) &&
                (Boolean(seg.aiMeta?.userEdited) ||
                    (seg.aiMeta?.generatedTarget !== undefined &&
                        current !== String(seg.aiMeta.generatedTarget)));
            const aiBadgeTitle = seg.validated
                ? (aiEdited
                    ? label(t, 'editor_ai_draft_badge_validated_edited_aria', 'Validated. Originated from an AI suggestion (edited by you)')
                    : label(t, 'editor_ai_draft_badge_validated_aria', 'Validated. Originated from an AI suggestion'))
                : (aiEdited
                    ? label(t, 'editor_ai_draft_badge_edited_aria', 'AI draft edited by you. Not yet validated')
                    : label(t, 'editor_ai_draft_badge_aria', 'AI draft. Not yet validated'));
            const aiBadgeHtml = seg.aiDraft
                ? `<span class="seg-ai-badge" title="${escapeHtml(aiBadgeTitle)}">${escapeHtml(label(t, 'editor_ai_draft_badge', 'AI'))}</span>`
                : '';
            return `${fileHeadingHtml}<section class="seg status-${escapeHtml(status)}" data-status="${escapeHtml(
                status
            )}" data-categories="${escapeHtml(cats.join(','))}" data-severities="${escapeHtml(
                sevs.join(',')
            )}"${hiddenByDefault}>
      <header>
        <span class="seg-id">#${displayId}</span>
        <span class="seg-status">${escapeHtml(statusLabel)}</span>
        ${aiBadgeHtml}
        <span class="seg-ctx">${escapeHtml(ctx)}</span>
      </header>
      <div class="seg-grid">
        <div>
          <h3>${escapeHtml(label(t, 'feedback_report_source', 'Source'))}</h3>
          <pre>${escapeHtml(seg.source || '')}</pre>
        </div>
        <div>
          <h3>${escapeHtml(label(t, 'feedback_report_target', 'Target'))}</h3>
          ${
              showDiff
                  ? `<div class="diff">${buildReviewDiffHtml(prev, current)}</div>`
                  : `<pre>${escapeHtml(current)}</pre>`
          }
        </div>
      </div>
      ${
          itemsHtml
              ? `<ul class="fb-list">${itemsHtml}</ul>`
              : status === 'edited_no_feedback'
                ? `<p class="seg-note">${escapeHtml(
                      label(
                          t,
                          'feedback_report_edited_no_feedback_note',
                          'Target changed in review, but no feedback was added.'
                      )
                  )}</p>`
                : ''
      }
    </section>`;
        })
        .join('\n');

    const title = label(t, 'feedback_report_title', 'Constructive review report');
    const brandName = label(t, 'feedback_report_brand', 'AlgoLoc');
    const brandPartner = label(t, 'feedback_report_brand_partner', 'Algo más que traducir');
    const brandTaglineTemplate = label(
        t,
        'feedback_report_brand_tagline',
        'Constructive review · by {brand}'
    );
    const brandTaglineHtml = escapeHtml(brandTaglineTemplate).replace(
        '{brand}',
        `<a class="brand-partner brand-partner-link" href="https://algomasquetraducir.substack.com" target="_blank" rel="noopener noreferrer">${escapeHtml(brandPartner)}</a>`
    );
    const resetFilters = label(t, 'feedback_report_filter_reset', 'Reset filters');
    const emptyFilters = label(
        t,
        'feedback_report_empty_filters',
        'No segments match the current filters.'
    );
    const emptyProject = label(t, 'feedback_report_empty', 'No segments in this project.');
    const filterLegend = label(t, 'feedback_report_filters_title', 'Filters');
    const stateLegend = label(t, 'feedback_report_filter_state_legend', 'Segment state');
    const stateHint = label(
        t,
        'feedback_report_filter_state_hint',
        'Whether the target was edited and whether a note was left.'
    );
    const categoryLegend = label(t, 'feedback_report_filter_category_legend', 'Category');
    const severityLegend = label(t, 'feedback_report_filter_severity_legend', 'Severity');
    const moreFilters = label(t, 'feedback_report_filter_more', 'More filters');
    const faviconSrc = REPORT_FAVICON;

    const emptyBody =
        rows.length === 0
            ? `<p class="empty-msg" data-empty-project>${escapeHtml(emptyProject)}</p>`
            : '';

    return `<!DOCTYPE html>
<html lang="${escapeHtml(reportLang)}">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${escapeHtml(title)} · ${escapeHtml(projectName || 'project')}</title>
  <link rel="icon" type="image/svg+xml" href="${faviconSrc}">
  <link rel="apple-touch-icon" href="${faviconSrc}">
  <style>
    :root {
      --bg: #f7f6f1;
      --panel: #ffffff;
      --panel-elevated: #ffffff;
      --text: #161513;
      --muted: #5c5a53;
      --accent: #6e4a86;
      --accent-soft: rgba(110, 74, 134, 0.14);
      --border: #e2e0d6;
      --notes: #5c5a53;
      --needs: #6e4a86;
      --ok: #4a607a;
      --major: #9b2c2c;
      --minor: #161513;
      --preferential: #5c5a53;
      --kudos: #6e4a86;
      --shell: 1360px;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      background: var(--bg);
      color: var(--text);
      font-family: Figtree, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      line-height: 1.6;
    }
    a { color: var(--accent); }
    a:hover, a:focus-visible {
      color: #5a3d6e;
      outline: none;
    }
    .topbar {
      width: 100%;
      background: var(--panel);
      border-bottom: 1px solid var(--border);
    }
    .topbar-inner {
      display: flex;
      align-items: center;
      justify-content: flex-start;
      flex-wrap: wrap;
      gap: 0.75rem 0.9rem;
      width: min(92vw, var(--shell));
      margin: 0 auto;
      padding: 0.7rem 0;
    }
    .brand-link {
      display: inline-flex;
      align-items: center;
      text-decoration: none;
      line-height: 0;
    }
    .brand-link:hover, .brand-link:focus-visible {
      opacity: 0.92;
      outline: none;
    }
    .brand-wordmark {
      margin: 0;
      font-family: Fraunces, Georgia, serif;
      font-size: 1.35rem;
      font-weight: 560;
      letter-spacing: -0.02em;
      color: var(--text);
    }
    .brand-partner { color: var(--muted); }
    .brand-divider {
      width: 1px;
      height: 1.15rem;
      background: var(--border);
      flex-shrink: 0;
    }
    .brand-tagline {
      margin: 0;
      color: var(--muted);
      font-size: 0.88rem;
      text-align: left;
    }
    .brand-partner-link {
      color: var(--muted);
      text-decoration: underline;
      text-underline-offset: 0.15em;
    }
    .brand-partner-link:hover,
    .brand-partner-link:focus-visible {
      color: var(--accent);
      outline: none;
    }
    .shell {
      width: min(92vw, var(--shell));
      margin: 0 auto;
      padding: 1.75rem 0 3rem;
    }
    .hero {
      margin-bottom: 1.5rem;
    }
    .cast {
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 0.5rem;
      max-width: 158px;
    }
    .cast img {
      width: auto;
      height: 124px;
      object-fit: contain;
      display: block;
    }
    .bubble {
      position: relative;
      background: var(--panel-elevated);
      border: 1px solid var(--border);
      border-radius: 12px;
      padding: 0.55rem 0.75rem;
      color: var(--text);
      font-size: 0.88rem;
      line-height: 1.45;
      text-align: center;
    }
    .hero-main {
      text-align: center;
      padding: 0.2rem 0.5rem 0.55rem;
      align-self: center;
    }
    h1 {
      margin: 0 0 0.4rem;
      font-size: clamp(1.3rem, 2.1vw, 1.65rem);
      font-weight: 650;
      color: var(--text);
      letter-spacing: -0.02em;
    }
    .meta { margin: 0; color: var(--muted); font-size: 0.95rem; }
    .report-board {
      background: var(--panel);
      border: 1px solid var(--border);
      border-radius: 12px;
      padding: 1rem 1.1rem 1.05rem;
      margin-bottom: 1.35rem;
      box-shadow: 0 4px 6px rgba(22, 21, 19, 0.05);
    }
    .metrics {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(8.5rem, 1fr));
      gap: 0.65rem;
      margin: 0 0 0.9rem;
    }
    .metric {
      background: var(--bg);
      border: 1px solid var(--border);
      border-radius: 8px;
      padding: 0.65rem 0.8rem;
    }
    .metric strong {
      display: block;
      font-size: 1.3rem;
      font-weight: 700;
      color: var(--text);
      line-height: 1.2;
    }
    .metric span {
      display: block;
      margin-top: 0.12rem;
      color: var(--muted);
      font-size: 0.86rem;
    }
    .sev-row {
      display: flex;
      flex-wrap: wrap;
      gap: 0.45rem 0.85rem;
      margin: 0 0 1rem;
      padding-bottom: 0.95rem;
      border-bottom: 1px solid var(--border);
      color: var(--muted);
      font-size: 0.9rem;
    }
    .sev { white-space: nowrap; font-weight: 600; }
    .sev-major { color: var(--major); }
    .sev-minor { color: var(--minor); }
    .sev-preferential { color: var(--preferential); }
    .filter-panel { display: grid; gap: 0.85rem; }
    .filter-group { display: grid; gap: 0.4rem; }
    .filter-advanced {
      border: 1px solid var(--border);
      border-radius: 8px;
      background: var(--bg);
      padding: 0.55rem 0.75rem 0.7rem;
    }
    .filter-advanced > summary {
      cursor: pointer;
      list-style: none;
      font-size: 0.88rem;
      font-weight: 600;
      color: var(--muted);
      padding: 0.2rem 0;
      user-select: none;
    }
    .filter-advanced > summary::-webkit-details-marker { display: none; }
    .filter-advanced > summary::before {
      content: '▸';
      display: inline-block;
      margin-right: 0.4rem;
      color: var(--accent);
      transition: transform 0.12s ease;
    }
    .filter-advanced[open] > summary {
      color: var(--text);
      margin-bottom: 0.65rem;
    }
    .filter-advanced[open] > summary::before { transform: rotate(90deg); }
    .filter-advanced-body {
      display: grid;
      gap: 0.85rem;
    }
    .filter-label-row {
      display: flex;
      align-items: center;
      gap: 0.35rem;
    }
    .filter-label {
      margin: 0;
      font-size: 0.72rem;
      font-weight: 600;
      letter-spacing: 0.06em;
      text-transform: uppercase;
      color: var(--muted);
    }
    .filter-hint-btn {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 1.15rem;
      height: 1.15rem;
      padding: 0;
      border: 1px solid var(--border);
      border-radius: 999px;
      background: transparent;
      color: var(--muted);
      font: inherit;
      font-size: 0.68rem;
      font-weight: 700;
      font-style: italic;
      line-height: 1;
      cursor: help;
    }
    .filter-hint-btn:hover,
    .filter-hint-btn:focus-visible {
      color: var(--accent);
      border-color: rgba(151, 125, 168, 0.55);
      outline: none;
    }
    .chips {
      display: flex;
      flex-wrap: wrap;
      gap: 0.45rem;
    }
    .chip {
      display: inline-flex;
      align-items: center;
      gap: 0.4rem;
      padding: 0.38rem 0.7rem;
      border-radius: 999px;
      border: 1px solid transparent;
      background: transparent;
      color: var(--muted);
      font: inherit;
      font-size: 0.86rem;
      cursor: pointer;
      transition: background 0.12s ease, border-color 0.12s ease, color 0.12s ease, box-shadow 0.12s ease;
    }
    .chip strong {
      font-weight: 700;
      color: var(--text);
      min-width: 0.9rem;
      text-align: center;
    }
    .chip:hover {
      color: var(--text);
      border-color: var(--border);
      background: var(--bg);
    }
    .chip:hover strong { color: var(--text); }
    .chip:focus-visible {
      outline: 2px solid var(--accent);
      outline-offset: 2px;
    }
    .chip.is-on {
      color: var(--text);
      border-color: var(--border);
    }
    .chip.is-on strong { color: var(--text); }
    .chip--edited_with_feedback:hover,
    .chip--edited_with_feedback.is-on {
      border-color: rgba(151, 125, 168, 0.55);
      background: var(--accent-soft);
      color: var(--text);
    }
    .chip--edited_with_feedback.is-on {
      box-shadow: inset 0 0 0 1px rgba(151, 125, 168, 0.2);
    }
    .chip--feedback_only:hover,
    .chip--feedback_only.is-on,
    .chip--edited_no_feedback:hover,
    .chip--edited_no_feedback.is-on,
    .chip--unchanged:hover,
    .chip--unchanged.is-on {
      border-color: var(--border);
      background: var(--bg);
      color: var(--text);
    }
    .chip--cat:hover,
    .chip--cat.is-on {
      border-color: rgba(151, 125, 168, 0.45);
      background: var(--accent-soft);
      color: var(--text);
    }
    .chip--cat-kudos,
    .chip--cat-kudos:hover,
    .chip--cat-kudos.is-on {
      border-color: rgba(110, 74, 134, 0.45);
      background: var(--accent-soft);
      color: var(--text);
    }
    .chip--sev-preferential:hover,
    .chip--sev-preferential.is-on,
    .chip--sev-minor:hover,
    .chip--sev-minor.is-on {
      border-color: var(--border);
      background: var(--bg);
      color: var(--text);
    }
    .chip--sev-major:hover,
    .chip--sev-major.is-on {
      border-color: rgba(155, 44, 44, 0.45);
      background: rgba(155, 44, 44, 0.08);
      color: var(--text);
    }
    .fb-item[hidden] { display: none !important; }
    .presets {
      display: flex;
      flex-wrap: wrap;
      gap: 0.5rem;
      margin-top: 0.1rem;
    }
    .preset {
      padding: 0.38rem 0.75rem;
      border: 1px solid var(--border);
      border-radius: 6px;
      background: transparent;
      color: var(--text);
      font: inherit;
      font-size: 0.88rem;
      cursor: pointer;
      text-decoration: none;
    }
    .preset:hover, .preset:focus-visible {
      border-color: var(--accent);
      color: var(--accent);
      outline: none;
    }
    .seg {
      background: var(--panel);
      border: 1px solid var(--border);
      border-left: 3px solid var(--border);
      border-radius: 10px;
      padding: 1rem 1.1rem;
      margin-bottom: 0.85rem;
      box-shadow: 0 4px 6px rgba(22, 21, 19, 0.05);
    }
    .seg[hidden] { display: none !important; }
    .seg.status-unchanged { opacity: 0.55; }
    .seg.status-edited_with_feedback { border-left-color: var(--ok); }
    .seg.status-feedback_only {
      border-color: rgba(147, 197, 253, 0.35);
      border-left-color: var(--notes);
    }
    .seg.status-edited_no_feedback {
      border-color: rgba(251, 146, 60, 0.45);
      border-left-color: var(--needs);
    }
    .seg header {
      display: flex;
      flex-wrap: wrap;
      gap: 0.4rem 0.75rem;
      margin-bottom: 0.7rem;
      align-items: baseline;
    }
    .seg-id { font-weight: 700; color: var(--accent); }
    .seg-status { font-size: 0.85rem; color: var(--muted); }
    .seg.status-edited_with_feedback .seg-status { color: var(--ok); }
    .seg.status-feedback_only .seg-status { color: var(--notes); }
    .seg.status-edited_no_feedback .seg-status { color: var(--needs); }
    .seg-ctx { font-size: 0.85rem; color: var(--muted); }
    .file-group-heading { margin: 22px 0 8px; padding: 6px 0 4px; border-bottom: 1px solid var(--line); font-size: 16px; font-weight: 600; color: var(--text); }
    .seg-ai-badge {
      display: inline-block;
      padding: 0.08rem 0.42rem;
      border-radius: 999px;
      border: 1px solid rgba(74, 96, 122, 0.35);
      background: rgba(74, 96, 122, 0.1);
      color: var(--ok);
      font-size: 0.72rem;
      font-weight: 700;
      letter-spacing: 0.03em;
      line-height: 1.3;
    }
    .seg-note { margin: 0.7rem 0 0; color: var(--needs); font-size: 0.9rem; }
    .seg-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 1rem; }
    @media (max-width: 1024px) {
      .hero { text-align: center; }
      .topbar-inner { flex-wrap: wrap; }
      .brand-divider { display: none; }
      .cast { flex-direction: row; max-width: none; align-items: center; }
      .cast img { height: 96px; }
      .seg-grid { grid-template-columns: 1fr; }
    }
    h3 {
      margin: 0 0 0.5rem;
      font-size: 0.72rem;
      text-transform: uppercase;
      letter-spacing: 0.05em;
      color: var(--muted);
      font-weight: 600;
    }
    pre {
      margin: 0;
      white-space: pre-wrap;
      word-break: break-word;
      font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
      font-size: 0.95rem;
      line-height: 1.55;
    }
    .diff {
      font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
      font-size: 0.95rem;
      line-height: 1.55;
      white-space: pre-wrap;
      word-break: break-word;
    }
    ins.diff-ins {
      background: none;
      text-decoration: underline;
      text-decoration-color: #0369a1;
      padding: 0.1em 0.15em;
      border-radius: 3px;
    }
    del.diff-del {
      background: rgba(155, 44, 44, 0.12);
      color: #9b2c2c;
      text-decoration: line-through;
      padding: 0.1em 0.2em;
      border-radius: 3px;
    }
    .fb-list { list-style: none; margin: 0.85rem 0 0; padding: 0; display: grid; gap: 0.5rem; }
    .fb-item {
      border-left: 3px solid var(--border);
      padding: 0.45rem 0.7rem;
      background: var(--bg);
      border-radius: 0 6px 6px 0;
    }
    .fb-item.severity-major { border-left-color: var(--major); }
    .fb-item.severity-minor { border-left-color: var(--minor); }
    .fb-item.severity-preferential { border-left-color: var(--preferential); }
    .fb-item.severity-kudos { border-left-color: var(--kudos); }
    .fb-meta { font-size: 0.88rem; margin-bottom: 0.25rem; color: var(--muted); }
    .fb-meta strong { color: var(--text); font-weight: 600; }
    .fb-comment {
      font-family: inherit;
      line-height: 1.55;
      color: var(--text);
    }
    .empty-msg { color: var(--muted); }
    .empty-msg[hidden] { display: none !important; }
    @media print {
      body { background: #ffffff; }
      .filter-panel { display: none !important; }
      .report-board, .seg {
        box-shadow: none;
        background: #ffffff;
      }
      .seg {
        break-inside: avoid;
        page-break-inside: avoid;
      }
    }
  </style>
</head>
<body>
  <header class="topbar">
    <div class="topbar-inner">
      <p class="brand-wordmark">${escapeHtml(brandName)}</p>
      <span class="brand-divider" aria-hidden="true"></span>
      <p class="brand-tagline">${brandTaglineHtml}</p>
    </div>
  </header>
  <main class="shell">
    <section class="hero" aria-label="${escapeHtml(brandName)}">
      <div class="hero-main">
        <h1>${escapeHtml(title)}</h1>
        <p class="meta">${escapeHtml(projectName || '')} · ${escapeHtml(sourceLang || '')} → ${escapeHtml(targetLang || '')}</p>
      </div>
    </section>
  ${
      rows.length
          ? `<section class="report-board" aria-label="${escapeHtml(filterLegend)}">
    <div class="metrics">${metricsHtml}</div>
    ${severityRow}
    <div class="filter-panel">
      <div class="filter-group">
        <div class="filter-label-row">
          <p class="filter-label">${escapeHtml(stateLegend)}</p>
          <button type="button" class="filter-hint-btn" title="${escapeHtml(stateHint)}" aria-label="${escapeHtml(stateHint)}">i</button>
        </div>
        <div class="chips" role="group" aria-label="${escapeHtml(stateLegend)}">
          ${filterButtons}
        </div>
      </div>
      ${
          categoryButtons || severityButtons
              ? `<details class="filter-advanced">
        <summary>${escapeHtml(moreFilters)}</summary>
        <div class="filter-advanced-body">
          ${
              categoryButtons
                  ? `<div class="filter-group">
            <p class="filter-label">${escapeHtml(categoryLegend)}</p>
            <div class="chips" role="group" aria-label="${escapeHtml(categoryLegend)}">
              ${categoryButtons}
            </div>
          </div>`
                  : ''
          }
          ${
              severityButtons
                  ? `<div class="filter-group">
            <p class="filter-label">${escapeHtml(severityLegend)}</p>
            <div class="chips" role="group" aria-label="${escapeHtml(severityLegend)}">
              ${severityButtons}
            </div>
          </div>`
                  : ''
          }
        </div>
      </details>`
              : ''
      }
      <div class="presets">
        <button type="button" class="preset" data-filter-reset>${escapeHtml(resetFilters)}</button>
      </div>
    </div>
  </section>
  <div id="report-segments">
    ${segmentSections}
    <p class="empty-msg" data-empty-filters hidden>${escapeHtml(emptyFilters)}</p>
  </div>`
          : emptyBody
  }
  </main>
  <script>
(function () {
  var statusButtons = Array.prototype.slice.call(document.querySelectorAll('[data-filter-status]'));
  var categoryButtons = Array.prototype.slice.call(document.querySelectorAll('[data-filter-category]'));
  var severityButtons = Array.prototype.slice.call(document.querySelectorAll('[data-filter-severity]'));
  var segments = Array.prototype.slice.call(document.querySelectorAll('#report-segments .seg'));
  var emptyEl = document.querySelector('[data-empty-filters]');
  if (!statusButtons.length) return;

  function activeValues(buttons, attr) {
    return buttons.filter(function (btn) {
      return btn.classList.contains('is-on');
    }).map(function (btn) {
      return btn.getAttribute(attr);
    });
  }

  function itemMatches(item, cats, sevs) {
    var cat = item.getAttribute('data-category') || '';
    var sev = item.getAttribute('data-severity') || '';
    if (categoryButtons.length && cats.indexOf(cat) === -1) return false;
    if (cat === 'kudos') return true;
    if (!severityButtons.length) return true;
    return sevs.indexOf(sev) !== -1;
  }

  function applyFilters() {
    var statuses = activeValues(statusButtons, 'data-filter-status');
    var cats = activeValues(categoryButtons, 'data-filter-category');
    var sevs = activeValues(severityButtons, 'data-filter-severity');
    var visible = 0;

    segments.forEach(function (seg) {
      var status = seg.getAttribute('data-status');
      var statusOk = statuses.indexOf(status) !== -1;
      var items = Array.prototype.slice.call(seg.querySelectorAll('.fb-item'));
      var anyItem = false;

      items.forEach(function (item) {
        var ok = statusOk && itemMatches(item, cats, sevs);
        if (ok) {
          item.removeAttribute('hidden');
          anyItem = true;
        } else {
          item.setAttribute('hidden', '');
        }
      });

      var show;
      if (!statusOk) {
        show = false;
      } else if (!items.length) {
        // No notes on this segment: only segment-state filter applies.
        show = true;
      } else {
        show = anyItem;
      }

      if (show) {
        seg.removeAttribute('hidden');
        visible += 1;
      } else {
        seg.setAttribute('hidden', '');
      }
    });

    if (emptyEl) {
      if (visible === 0) emptyEl.removeAttribute('hidden');
      else emptyEl.setAttribute('hidden', '');
    }
  }

  function setPressed(btn, on) {
    btn.classList.toggle('is-on', on);
    btn.setAttribute('aria-pressed', on ? 'true' : 'false');
  }

  function resetFilters() {
    statusButtons.forEach(function (btn) {
      setPressed(btn, btn.getAttribute('data-filter-status') !== 'unchanged');
    });
    categoryButtons.forEach(function (btn) { setPressed(btn, true); });
    severityButtons.forEach(function (btn) { setPressed(btn, true); });
    applyFilters();
  }

  function bindToggle(buttons) {
    buttons.forEach(function (btn) {
      btn.addEventListener('click', function () {
        setPressed(btn, !btn.classList.contains('is-on'));
        applyFilters();
      });
    });
  }

  bindToggle(statusButtons);
  bindToggle(categoryButtons);
  bindToggle(severityButtons);

  var resetBtn = document.querySelector('[data-filter-reset]');
  if (resetBtn) {
    resetBtn.addEventListener('click', resetFilters);
  }
})();
  </script>
</body>
</html>`;
}
