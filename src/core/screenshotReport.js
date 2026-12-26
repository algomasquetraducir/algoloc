// Standalone annotated HTML report for Screenshot Review (LQA).

import { REPORT_FAVICON } from './feedbackReport.js';
import { escapeHtml } from './feedbackDiff.js';
import {
    FEEDBACK_SEVERITIES,
    feedbackCategoryLabelKey,
    feedbackSeverityLabelKey
} from './feedbackTaxonomy.js';

/**
 * Resolves a translation key with a fallback string.
 * @param {(key: string, vars?: Record<string, string|number>) => string} t
 * @param {string} key
 * @param {string} fallback
 * @param {Record<string, string|number>} [vars]
 * @returns {string}
 */
function label(t, key, fallback, vars) {
    if (typeof t !== 'function') return fallback;
    const value = t(key, vars);
    return value && value !== key ? value : fallback;
}

/**
 * Resolves a pluralized translation key with a fallback.
 * @param {((key: string, n: number, vars?: Record<string, string|number>) => string)|undefined} tp
 * @param {string} key
 * @param {number} count
 * @param {string} singular
 * @param {string} plural
 * @param {Record<string, string|number>} [vars]
 * @returns {string}
 */
function pluralLabel(tp, key, count, singular, plural, vars) {
    if (typeof tp === 'function') {
        const value = tp(key, count, vars);
        if (value && value !== key) return value;
    }
    return count === 1 ? singular : plural;
}

/**
 * Builds a clean filename like `sample-screenshots-lqa-report.html`.
 * @param {string} title
 * @returns {string}
 */
export function reportFilename(title) {
    const slug = String(title || '')
        .normalize('NFKD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '') || 'algoloc';
    return `${slug}-lqa-report.html`;
}

/**
 * Renders numbered pins and area boxes anchored over the target screenshot.
 * @param {Array<object>} items
 * @param {(key: string, vars?: Record<string, string|number>) => string} t
 * @returns {string}
 */
function overlayMarksHtml(items, t) {
    return items.map((mark, index) => {
        if (mark.kind === 'screen') return '';
        const num = index + 1;
        const markLabel = escapeHtml(label(t, 'shot_mark', `Issue ${num}`, { n: num }));
        const left = `${(Number(mark.x || 0) * 100).toFixed(2)}%`;
        const top = `${(Number(mark.y || 0) * 100).toFixed(2)}%`;
        if (mark.kind === 'area') {
            const width = `${(Number(mark.w || 0) * 100).toFixed(2)}%`;
            const height = `${(Number(mark.h || 0) * 100).toFixed(2)}%`;
            return `<span class="r-area" style="left:${left};top:${top};width:${width};height:${height}" aria-label="${markLabel}"><span class="r-area-num">${num}</span></span>`;
        }
        return `<span class="r-pin" style="left:${left};top:${top}" aria-label="${markLabel}">${num}</span>`;
    }).join('');
}

/**
 * Builds the standalone HTML LQA report for Screenshot Review.
 * @param {object} params
 * @param {string} [params.title]
 * @param {string} [params.lang]
 * @param {Array<{ source: string, target: string, sourceName?: string, targetName?: string }>} params.pairs
 * @param {Array<object>} params.marks
 * @param {Set<number>|number[]} params.cleared
 * @param {Map<string, string>} params.pictures
 * @param {(key: string, vars?: Record<string, string|number>) => string} params.t
 * @param {(key: string, n: number, vars?: Record<string, string|number>) => string} [params.tp]
 * @returns {string}
 */
export function buildScreenshotReportHtml({
    title = '',
    lang = 'en',
    pairs = [],
    marks = [],
    cleared = new Set(),
    pictures = new Map(),
    t,
    tp
}) {
    const clearedSet = cleared instanceof Set ? cleared : new Set(cleared || []);
    const reportLang = lang === 'es' ? 'es' : 'en';
    const roomTitle = label(t, 'shot_title', 'Screenshots');
    const brandName = label(t, 'feedback_report_brand', 'AlgoLoc');
    const brandPartner = label(t, 'feedback_report_brand_partner', 'Algo más que traducir');
    const brandTaglineTemplate = label(
        t,
        'shot_report_brand_tagline',
        'Screenshot review (LQA) · by {brand}'
    );
    const brandTaglineHtml = escapeHtml(brandTaglineTemplate).replace(
        '{brand}',
        `<a class="brand-partner-link" href="https://algomasquetraducir.substack.com" target="_blank" rel="noopener noreferrer">${escapeHtml(brandPartner)}</a>`
    );

    const marksByPair = new Map();
    pairs.forEach((_, idx) => marksByPair.set(idx, []));
    marks.forEach((mark) => {
        const list = marksByPair.get(mark.pair);
        if (list) list.push(mark);
    });

    const reviewedTotal = pairs.reduce((sum, _, idx) => {
        const hasIssues = (marksByPair.get(idx) || []).length > 0;
        return sum + (hasIssues || clearedSet.has(idx) ? 1 : 0);
    }, 0);

    const severityCounts = {};
    FEEDBACK_SEVERITIES.forEach((sev) => {
        severityCounts[sev] = 0;
    });
    marks.forEach((mark) => {
        if (mark.category === 'kudos') return;
        const sev = mark.severity && mark.severity in severityCounts ? mark.severity : 'minor';
        severityCounts[sev] += 1;
    });

    const severityBits = FEEDBACK_SEVERITIES
        .filter((sev) => severityCounts[sev] > 0)
        .map((sev) => {
            const sevLabel = label(t, feedbackSeverityLabelKey(sev), sev);
            return `<span class="sev sev-${escapeHtml(sev)}">${severityCounts[sev]} ${escapeHtml(sevLabel)}</span>`;
        });
    const kudosCount = marks.filter((mark) => mark.category === 'kudos').length;
    if (kudosCount > 0) {
        severityBits.push(`<span class="sev sev-kudos">${kudosCount} ${escapeHtml(label(t, 'feedback_category_kudos', 'Kudos'))}</span>`);
    }

    const sourceHeading = label(t, 'shot_source', 'Source');
    const targetHeading = label(t, 'shot_target', 'Target');
    const shouldHeading = label(t, 'shot_should', 'Should read');
    const noCommentLabel = label(t, 'shot_no_comment', 'No comment yet');

    const sectionsHtml = pairs.map((pair, index) => {
        const items = marksByPair.get(index) || [];
        const pairTitle = pair.targetName || pair.sourceName || label(t, 'shot_pair', `${index + 1} of ${pairs.length}`, {
            current: index + 1,
            total: pairs.length
        });
        const statusClass = items.length > 0
            ? 'is-issues'
            : clearedSet.has(index)
                ? 'is-clear'
                : 'is-new';
        const statusText = items.length > 0
            ? pluralLabel(tp, 'shot_status_issues', items.length, '1 issue', `${items.length} issues`, { n: items.length })
            : clearedSet.has(index)
                ? label(t, 'shot_status_clear', 'No issues')
                : label(t, 'shot_status_new', 'Not reviewed');

        const listHtml = items.length > 0
            ? `<ul class="issue-list">${items.map((mark, markIndex) => {
                const catLabel = label(t, feedbackCategoryLabelKey(mark.category), mark.category || 'other');
                const sevClass = mark.category === 'kudos' ? 'kudos' : (mark.severity || 'minor');
                const sevLabel = mark.category === 'kudos'
                    ? ''
                    : ` · ${label(t, feedbackSeverityLabelKey(mark.severity), mark.severity || 'minor')}`;
                const commentText = String(mark.text || '').trim();
                const shouldText = String(mark.shouldRead || '').trim();
                const quotedText = String(mark.quoted || '').trim();
                const aiBadgeHtml = mark.origin === 'ai'
                    ? `<span class="issue-ai-badge">${escapeHtml(label(t, 'shot_ai_badge', 'AI'))}</span>`
                    : '';
                return `<li class="issue-item severity-${escapeHtml(sevClass)}">
                  <div class="issue-head">
                    <span class="issue-num">${markIndex + 1}</span>
                    <span class="issue-cat">${escapeHtml(catLabel)}${escapeHtml(sevLabel)}</span>
                    ${aiBadgeHtml}
                  </div>
                  ${quotedText ? `<p class="issue-quoted">"${escapeHtml(quotedText)}"</p>` : ''}
                  ${commentText ? `<p class="issue-comment">${escapeHtml(commentText)}</p>` : (!shouldText ? `<p class="issue-comment is-muted">${escapeHtml(noCommentLabel)}</p>` : '')}
                  ${shouldText ? `<p class="issue-should"><strong>${escapeHtml(shouldHeading)}:</strong> ${escapeHtml(shouldText)}</p>` : ''}
                </li>`;
            }).join('')}</ul>`
            : `<p class="empty-pair">${escapeHtml(clearedSet.has(index) ? label(t, 'shot_status_clear', 'No issues') : label(t, 'shot_report_empty', 'No issues on this pair.'))}</p>`;

        const sourceMarkup = pictures.get(pair.source) || '';
        const targetMarkup = pictures.get(pair.target) || '';

        return `<section class="screen-card">
          <header class="screen-head">
            <h2>${escapeHtml(pairTitle)}</h2>
            <span class="status-pill ${statusClass}">${escapeHtml(statusText)}</span>
          </header>
          <div class="pair-grid">
            <figure class="shot-figure">
              <figcaption>${escapeHtml(sourceHeading)}</figcaption>
              <div class="shot-canvas">${sourceMarkup}</div>
            </figure>
            <figure class="shot-figure">
              <figcaption>${escapeHtml(targetHeading)}</figcaption>
              <div class="shot-canvas">${targetMarkup}${overlayMarksHtml(items, t)}</div>
            </figure>
          </div>
          ${listHtml}
        </section>`;
    }).join('');

    const docHeading = title ? `${roomTitle} · ${title}` : roomTitle;
    return `<!DOCTYPE html>
<html lang="${escapeHtml(reportLang)}">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${escapeHtml(docHeading)} · ${escapeHtml(brandName)}</title>
  <link rel="icon" type="image/svg+xml" href="${REPORT_FAVICON}">
  <link rel="apple-touch-icon" href="${REPORT_FAVICON}">
  <style>
    :root {
      --bg: #f7f6f1;
      --panel: #ffffff;
      --text: #161513;
      --muted: #5c5a53;
      --accent: #6e4a86;
      --border: #e2e0d6;
      --major: #9b2c2c;
      --minor: #161513;
      --preferential: #5c5a53;
      --kudos: #6e4a86;
      --ai: #4a607a;
      --shell: 1280px;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      background: var(--bg);
      color: var(--text);
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      line-height: 1.55;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    .topbar {
      width: 100%;
      background: var(--panel);
      border-bottom: 1px solid var(--border);
    }
    .topbar-inner {
      display: flex;
      align-items: center;
      flex-wrap: wrap;
      gap: 0.65rem 0.9rem;
      width: min(92vw, var(--shell));
      margin: 0 auto;
      padding: 0.7rem 0;
    }
    .brand-wordmark {
      margin: 0;
      font-family: Georgia, "Times New Roman", serif;
      font-size: 1.3rem;
      font-weight: 600;
      letter-spacing: -0.02em;
      color: var(--text);
    }
    .brand-divider {
      width: 1px;
      height: 1.1rem;
      background: var(--border);
      flex-shrink: 0;
    }
    .brand-tagline {
      margin: 0;
      color: var(--muted);
      font-size: 0.88rem;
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
      padding: 1.5rem 0 3rem;
    }
    .hero {
      margin-bottom: 1.25rem;
    }
    .hero h1 {
      margin: 0 0 0.25rem;
      font-size: clamp(1.3rem, 2.2vw, 1.65rem);
      font-weight: 700;
      letter-spacing: -0.02em;
    }
    .hero-meta {
      margin: 0;
      color: var(--muted);
      font-size: 0.95rem;
    }
    .summary-board {
      background: var(--panel);
      border: 1px solid var(--border);
      border-radius: 12px;
      padding: 1rem 1.1rem;
      margin-bottom: 1.5rem;
    }
    .metrics {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(9rem, 1fr));
      gap: 0.65rem;
    }
    .metric {
      background: var(--bg);
      border: 1px solid var(--border);
      border-radius: 8px;
      padding: 0.6rem 0.8rem;
    }
    .metric strong {
      display: block;
      font-size: 1.3rem;
      line-height: 1.2;
    }
    .metric span {
      display: block;
      margin-top: 0.12rem;
      color: var(--muted);
      font-size: 0.85rem;
    }
    .sev-row {
      display: flex;
      flex-wrap: wrap;
      gap: 0.45rem 0.85rem;
      margin: 0.85rem 0 0;
      padding-top: 0.75rem;
      border-top: 1px solid var(--border);
      font-size: 0.88rem;
      font-weight: 600;
    }
    .sev-major { color: var(--major); }
    .sev-minor { color: var(--minor); }
    .sev-preferential { color: var(--preferential); }
    .sev-kudos { color: var(--kudos); }
    .screen-card {
      background: var(--panel);
      border: 1px solid var(--border);
      border-radius: 12px;
      padding: 1.1rem 1.2rem;
      margin-bottom: 1.25rem;
      break-inside: avoid;
    }
    .screen-head {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 0.5rem 1rem;
      margin-bottom: 0.9rem;
      padding-bottom: 0.7rem;
      border-bottom: 1px solid var(--border);
    }
    .screen-head h2 {
      margin: 0;
      font-size: 1.05rem;
      font-weight: 600;
    }
    .status-pill {
      display: inline-block;
      padding: 0.18rem 0.6rem;
      border-radius: 999px;
      border: 1px solid var(--border);
      font-size: 0.82rem;
      font-weight: 600;
      color: var(--muted);
      background: var(--bg);
    }
    .status-pill.is-issues {
      color: var(--major);
      border-color: rgba(155, 44, 44, 0.35);
      background: rgba(155, 44, 44, 0.06);
    }
    .pair-grid {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 1rem;
      margin-bottom: 1rem;
    }
    @media (max-width: 820px) {
      .pair-grid { grid-template-columns: 1fr; }
    }
    .shot-figure {
      margin: 0;
    }
    .shot-figure figcaption {
      margin: 0 0 0.4rem;
      font-size: 0.78rem;
      font-weight: 600;
      letter-spacing: 0.04em;
      text-transform: uppercase;
      color: var(--muted);
    }
    .shot-canvas {
      position: relative;
      display: block;
      width: 100%;
      line-height: 0;
      border: 1px solid var(--border);
      border-radius: 8px;
      overflow: hidden;
      background: var(--bg);
    }
    .shot-canvas img,
    .shot-canvas svg {
      display: block;
      width: 100%;
      height: auto;
    }
    .r-pin,
    .r-area-num {
      display: grid;
      place-items: center;
      width: 24px;
      height: 24px;
      border-radius: 50%;
      border: 2px solid #ffffff;
      background: var(--accent);
      color: #ffffff;
      font-size: 12px;
      font-weight: 700;
      line-height: 1;
      box-shadow: 0 1px 4px rgba(0, 0, 0, 0.3);
    }
    .r-pin {
      position: absolute;
      transform: translate(-50%, -50%);
    }
    .r-area {
      position: absolute;
      border: 2px solid var(--accent);
      background: rgba(110, 74, 134, 0.18);
      border-radius: 2px;
    }
    .r-area-num {
      position: absolute;
      top: 0;
      left: 0;
      transform: translate(-50%, -50%);
    }
    .issue-list {
      list-style: none;
      margin: 0;
      padding: 0;
      display: grid;
      gap: 0.55rem;
    }
    .issue-item {
      border-left: 3px solid var(--border);
      background: var(--bg);
      border-radius: 0 8px 8px 0;
      padding: 0.6rem 0.8rem;
    }
    .issue-item.severity-major { border-left-color: var(--major); }
    .issue-item.severity-minor { border-left-color: var(--minor); }
    .issue-item.severity-preferential { border-left-color: var(--preferential); }
    .issue-item.severity-kudos { border-left-color: var(--kudos); }
    .issue-head {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      margin-bottom: 0.25rem;
    }
    .issue-num {
      display: inline-grid;
      place-items: center;
      width: 20px;
      height: 20px;
      border-radius: 50%;
      background: var(--accent);
      color: #ffffff;
      font-size: 11px;
      font-weight: 700;
      flex-shrink: 0;
    }
    .issue-cat {
      font-size: 0.88rem;
      font-weight: 600;
      color: var(--muted);
    }
    .issue-ai-badge {
      display: inline-block;
      padding: 0.08rem 0.42rem;
      border-radius: 999px;
      border: 1px solid rgba(74, 96, 122, 0.35);
      background: rgba(74, 96, 122, 0.1);
      color: var(--ai);
      font-size: 0.72rem;
      font-weight: 700;
      letter-spacing: 0.03em;
      line-height: 1.3;
    }
    .issue-quoted {
      margin: 0.25rem 0 0;
      padding-left: 0.55rem;
      border-left: 2px solid var(--border);
      font-size: 0.88rem;
      color: var(--muted);
      font-style: italic;
      white-space: pre-wrap;
    }
    .issue-comment,
    .issue-should {
      margin: 0.25rem 0 0;
      font-size: 0.94rem;
      white-space: pre-wrap;
    }
    .issue-comment.is-muted {
      color: var(--muted);
      font-style: italic;
    }
    .issue-should {
      color: var(--text);
    }
    .empty-pair {
      margin: 0;
      color: var(--muted);
      font-size: 0.92rem;
    }
    @media print {
      body { background: #ffffff; }
      .topbar { border-bottom-color: #cccccc; }
      .screen-card { break-inside: avoid; page-break-inside: avoid; }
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
    <section class="hero">
      <h1>${escapeHtml(roomTitle)}</h1>
      ${title ? `<p class="hero-meta">${escapeHtml(title)}</p>` : ''}
    </section>
    <section class="summary-board">
      <div class="metrics">
        <div class="metric"><strong>${pairs.length}</strong><span>${escapeHtml(label(t, 'shot_report_screens', 'Screens'))}</span></div>
        <div class="metric"><strong>${reviewedTotal} / ${pairs.length}</strong><span>${escapeHtml(label(t, 'shot_report_reviewed', 'Reviewed'))}</span></div>
        <div class="metric"><strong>${marks.length}</strong><span>${escapeHtml(label(t, 'shot_report_issues', 'Issues'))}</span></div>
      </div>
      ${severityBits.length ? `<div class="sev-row">${severityBits.join('')}</div>` : ''}
    </section>
    ${sectionsHtml}
  </main>
</body>
</html>`;
}
