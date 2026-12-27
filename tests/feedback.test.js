// tests/feedback.test.js
// Constructive review Feedback: taxonomy, diff, report, export helpers.

import {
    FEEDBACK_CATEGORIES,
    FEEDBACK_SEVERITIES,
    normalizeFeedbackCategory,
    normalizeFeedbackSeverity,
    normalizeFeedbackComment,
    buildFeedbackCommentTemplate,
    compareFeedbackSeverityDesc,
    feedbackCategoryLabelKey,
    feedbackSeverityHintKey
} from '../src/core/feedbackTaxonomy.js';
import {
    textHasInlineMarkup,
    tokenizeForReviewDiff,
    buildReviewDiffHtml,
    escapeHtml
} from '../src/core/feedbackDiff.js';
import {
    normalizeFeedbackFields,
    feedbackItemsForAlgolocExport,
    normalizeReviewPreviousTarget,
    hasCapturedReviewPrevious,
    segmentTargetChangedInReview
} from '../src/core/feedbackStore.js';
import {
    classifyReportSegment,
    buildFeedbackReportHtml,
    formatReportContextLabel
} from '../src/core/feedbackReport.js';
import { ALGOLOC_VERSION } from '../src/core/algolocSchema.js';
import { flattenBlocksToSegments } from '../src/core/projectStore.js';
import { BUILTIN_LOCALE_MAP } from '../src/core/builtinLocales.js';

const enLocale = BUILTIN_LOCALE_MAP.en.messages;

let passed = 0;
let failed = 0;

function assert(condition, message) {
    if (condition) {
        passed += 1;
        console.log(`  ✓ ${message}`);
    } else {
        failed += 1;
        console.error(`  ✗ ${message}`);
    }
}

function assertEqual(actual, expected, message) {
    const ok = actual === expected;
    assert(ok, `${message} (got ${JSON.stringify(actual)}, expected ${JSON.stringify(expected)})`);
}

console.log('\nfeedback — taxonomy');
assert(FEEDBACK_CATEGORIES.includes('kudos'), 'includes kudos');
assert(FEEDBACK_SEVERITIES.includes('major'), 'includes major');
assert(!FEEDBACK_SEVERITIES.includes('critical'), 'critical not in v1 severities');
assertEqual(normalizeFeedbackCategory('Cultural adaptation'), 'cultural_adaptation', 'normalize category spaces');
assertEqual(normalizeFeedbackCategory('bogus'), '', 'reject unknown category');
assertEqual(normalizeFeedbackSeverity('Minor'), 'minor', 'normalize severity');
assertEqual(normalizeFeedbackSeverity('critical'), '', 'reject critical severity');
assertEqual(normalizeFeedbackComment('  hi  '), 'hi', 'trim comment');
assertEqual(normalizeFeedbackComment(''), '', 'empty comment');
assert(buildFeedbackCommentTemplate().includes('Source:'), 'default comment template');
assertEqual(feedbackCategoryLabelKey('fluency'), 'feedback_category_fluency', 'category label key');
assertEqual(feedbackSeverityHintKey('major'), 'feedback_severity_major_hint', 'severity hint key');
assert(compareFeedbackSeverityDesc('major', 'minor') < 0, 'major sorts before minor when desc');
assertEqual(ALGOLOC_VERSION, 3, 'algoloc schema is v3');

console.log('\nfeedback — store helpers');
assertEqual(normalizeFeedbackFields({ comment: '' }), null, 'reject empty comment');
assertEqual(
    normalizeFeedbackFields({ category: 'Meaning', severity: 'Major', comment: 'x' })?.category,
    'meaning',
    'normalize fields category'
);
assertEqual(normalizeReviewPreviousTarget(undefined), null, 'unset previous target is null');
assertEqual(normalizeReviewPreviousTarget(null), null, 'null previous stays null');
assertEqual(normalizeReviewPreviousTarget(''), '', 'captured empty previous stays empty string');
assert(!hasCapturedReviewPrevious(null), 'null is not captured');
assert(hasCapturedReviewPrevious(''), 'empty string is captured');
assert(segmentTargetChangedInReview({ target: 'Hi', reviewPreviousTarget: '' }), 'empty→filled counts as changed');
assert(!segmentTargetChangedInReview({ target: 'Hi', reviewPreviousTarget: null }), 'unset previous is not changed');
assert(!segmentTargetChangedInReview({ target: 'Hi', reviewPreviousTarget: 'Hi' }), 'same text is not changed');

const portable = feedbackItemsForAlgolocExport(
    [{ id: 9, segmentId: 2, category: 'fluency', severity: 'minor', comment: 'tone', createdAt: 1, updatedAt: 1 }],
    [
        { id: 1, blockId: 0, sentenceIndex: 0 },
        { id: 2, blockId: 3, sentenceIndex: 1 }
    ]
);
assertEqual(portable.length, 1, 'export one feedback row');
assertEqual(portable[0].blockId, 3, 'export blockId');
assertEqual(portable[0].sentenceIndex, 1, 'export sentenceIndex');
assertEqual(portable[0].segmentId, undefined, 'no dexie segmentId in export');

console.log('\nfeedback — flatten includes reviewPreviousTarget');
const flat = flattenBlocksToSegments([
    {
        unitIndex: 1,
        sentenceSegments: [{ original: 'Hi', translation: 'Hola', isTranslated: true }]
    }
]);
assertEqual(flat[0].reviewPreviousTarget, null, 'new segments start with unset previous');

console.log('\nfeedback — tag-safe diff');
assert(textHasInlineMarkup('Hello <b>x</b>'), 'detects tags');
assert(!textHasInlineMarkup('Hello world'), 'plain text has no markup');
const tokens = tokenizeForReviewDiff('A <color=red>B</color> C');
assert(tokens.includes('<color=red>'), 'keeps opening tag atomic');
assert(tokens.includes('</color>'), 'keeps closing tag atomic');
const taggedDiff = buildReviewDiffHtml('Say <b>hi</b>', 'Say <b>hola</b>');
assert(taggedDiff.includes('&lt;b&gt;'), 'escapes tags in diff html');
assert(!taggedDiff.includes('<b>'), 'does not emit raw tag elements from markup');
assert(buildReviewDiffHtml('cat', 'cats').includes('diff-ins'), 'char diff for plain text');
assertEqual(escapeHtml('<x>'), '&lt;x&gt;', 'escapeHtml');

const oneLetterTagged = buildReviewDiffHtml(
    'Otro dia y ni rastro de ese supuesto <color=purple>Heroe</color>.',
    'Otro dia y ni rastro de ese supuesto <color=purple>Heroes</color>.'
);
assert(oneLetterTagged.includes('&lt;color=purple&gt;'), 'keeps tag intact in refined diff');
assert(
    !oneLetterTagged.includes('<del class="diff-del">Otro dia y ni rastro de ese supuesto '),
    'does not delete the whole phrase before the tag'
);
assert(oneLetterTagged.includes('diff-ins'), 'marks the small insertion');

const oneLetterBeforeTag = buildReviewDiffHtml(
    'supuesto <color=purple>X</color>',
    'supuesta <color=purple>X</color>'
);
assert(oneLetterBeforeTag.includes('<del class="diff-del">o</del>'), 'char-level delete before tag');
assert(oneLetterBeforeTag.includes('<ins class="diff-ins">a</ins>'), 'char-level insert before tag');
assert(
    !oneLetterBeforeTag.includes('<del class="diff-del">supuesto </del>'),
    'does not replace the whole pre-tag run'
);

console.log('\nfeedback — report statuses');
assertEqual(
    classifyReportSegment({ id: 1, target: 'a', reviewPreviousTarget: null }, new Set([1])),
    'feedback_only',
    'feedback without change'
);
assertEqual(
    classifyReportSegment({ id: 2, target: 'b', reviewPreviousTarget: 'a' }, new Set([2])),
    'edited_with_feedback',
    'feedback with change'
);
assertEqual(
    classifyReportSegment({ id: 3, target: 'b', reviewPreviousTarget: 'a' }, new Set()),
    'edited_no_feedback',
    'change without feedback'
);
assertEqual(
    classifyReportSegment({ id: 4, target: 'c', reviewPreviousTarget: null }, new Set()),
    'unchanged',
    'unchanged status'
);
assertEqual(
    classifyReportSegment({ id: 5, target: 'Hi', reviewPreviousTarget: '' }, new Set()),
    'edited_no_feedback',
    'empty→filled without feedback'
);

const html = buildFeedbackReportHtml({
    projectName: 'Demo',
    sourceLang: 'en',
    targetLang: 'es',
    segments: [
        { id: 1, blockId: 0, sentenceIndex: 0, contextLabel: '1', source: 'Hello', target: 'Hola', reviewPreviousTarget: 'Hi' },
        { id: 2, blockId: 0, sentenceIndex: 1, source: 'Bye', target: 'Adiós', reviewPreviousTarget: null },
        { id: 3, blockId: 1, sentenceIndex: 0, source: 'X', target: 'Y', reviewPreviousTarget: 'X' }
    ],
    feedback: [
        {
            segmentId: 1,
            category: 'fluency',
            severity: 'minor',
            comment: 'Tone'
        },
        {
            segmentId: 1,
            category: 'terminology',
            severity: 'major',
            comment: 'Term'
        }
    ],
    t: (key) => key
});
assert(html.includes('Constructive review report') || html.includes('feedback_report_title'), 'report title');
assert(html.includes('Hello'), 'includes edited-with-feedback source');
assert(html.includes('<pre>Bye</pre>'), 'exports unchanged segments in full file');
assert(html.includes('class="seg status-unchanged"'), 'unchanged section present in DOM');
assert(html.includes('hidden') && html.includes('data-status="unchanged"'), 'unchanged starts filtered out via hidden');
assert(html.includes('data-filter-status'), 'has interactive status filters');
assert(html.includes('data-filter-category'), 'has category filters');
assert(html.includes('data-filter-severity'), 'has severity filters');
assert(html.includes('data-filter-reset'), 'has reset filters control');
assert(html.includes('filter-hint-btn'), 'segment state hint is a compact (i) tooltip');
assert(html.includes('title=') && html.includes('filter-hint-btn'), 'hint button carries the state explanation');
assert(!html.includes('class="filter-hint"'), 'verbose filter hint paragraph removed');
assert(!html.includes('data-filter-preset'), 'old reviewed/show-all presets removed');
assert(!html.includes('https://traduversia.com'), 'report does not link the old site');
assert(html.includes('class="brand-wordmark"'), 'AlgoLoc wordmark in the top bar');
assert(html.includes('Algo más que traducir') || html.includes('brand-partner'), 'partner name in the tagline');
assert(html.includes('rel="icon"'), 'standalone report includes a favicon');
assert(html.includes('rel="apple-touch-icon"'), 'standalone report includes an apple touch icon');
assert(html.includes('class="topbar"'), 'full-width top bar');
assert(!html.includes('cast--pablo') && !html.includes('cast--rafa'), 'no character art in the report');
assert(!html.includes('#8bfd3d'), 'report accent is not lime');
assert(html.includes('class="metrics"'), 'metrics strip');
assert(html.includes('class="metric"'), 'metric cells');
assert(html.includes('class="report-board"'), 'metrics + filters live in one board');
assert(html.includes('chip--edited_with_feedback'), 'status-colored filter chips');
assert(!html.includes('<footer>'), 'no footer brand dump');
assert(!html.includes('class="summary"'), 'no duplicate summary chip box');
assert(!html.includes('class="brand-mark"'), 'no LV text mark substitute');
assert(html.includes('Tone'), 'includes feedback comment');
assert(html.includes('status-edited_with_feedback'), 'edited with feedback class');
assert(html.includes('status-edited_no_feedback'), 'edited without feedback class');
assert(html.includes('--muted: #5c5a53'), 'report muted text is readable on paper');
assert(html.includes('max-width: 1024px'), 'source/target grid stacks below 1024px');
assert(html.includes('--shell: 1360px') || html.includes('var(--shell)'), 'wide report shell for modern screens');
assert(html.includes('box-shadow: 0 4px 6px'), 'segment cards have subtle elevation');
assert(html.includes('padding: 0.1em 0.2em'), 'diff chips have github-style padding');
assert(html.includes('border-radius: 3px'), 'diff chips have rounded corners');
assert(html.includes('font-size: 0.95rem'), 'mono previews use readable 0.95rem');
assert(html.includes('--needs: #6e4a86'), 'changed-without-comment uses the accent');
assert(html.includes('--minor: #161513'), 'minor uses ink');
assert(html.includes('chip--cat-kudos'), 'kudos filter chip has its own class');
assert(html.includes('--kudos: #6e4a86'), 'kudos use the accent');
assert(html.includes('brand-divider'), 'topbar brand cluster uses a divider');
assert(html.includes('justify-content: flex-start'), 'topbar aligns brand left as one unit');
assert(html.includes('filter-advanced'), 'category/severity live under collapsible more filters');
assert(!html.includes('<details class="filter-advanced" open'), 'more filters stay collapsed by default');
assert(html.includes('More filters') || html.includes('feedback_report_filter_more'), 'more filters summary label');
assert(html.includes('border: 1px solid transparent'), 'inactive chips stay visually quiet');
assert(html.includes('Unit 1') || html.includes('feedback_report_context_unit'), 'bare id becomes Unit label');
const majorItem = html.indexOf('fb-item severity-major');
const minorItem = html.indexOf('fb-item severity-minor');
assert(majorItem > 0 && minorItem > majorItem, 'major feedback listed before minor in same segment');

const kudosHtml = buildFeedbackReportHtml({
    projectName: 'Kudos',
    sourceLang: 'en',
    targetLang: 'es',
    segments: [
        { id: 1, blockId: 0, sentenceIndex: 0, source: 'Hi', target: 'Hola', reviewPreviousTarget: null }
    ],
    feedback: [{ segmentId: 1, category: 'kudos', severity: 'preferential', comment: 'Nice work' }],
    t: (key) => enLocale[key] ?? key
});
const kudosMeta =
    kudosHtml.match(
        /class="fb-item severity-kudos"[^>]*>[\s\S]*?<div class="fb-meta">([\s\S]*?)<\/div>/
    )?.[1] || '';
assert(kudosMeta.includes('Kudos'), 'kudos category in report');
assert(!kudosMeta.includes('·'), 'kudos omits severity in report meta');
assert(kudosHtml.includes('severity-kudos'), 'kudos severity class');
assert(kudosHtml.includes('data-filter-category="kudos"'), 'kudos appears in category filters');
assert(!kudosHtml.includes('data-filter-severity='), 'kudos-only report has no severity filters');

assertEqual(
    normalizeFeedbackFields({ category: 'kudos', severity: 'major', comment: 'Great' })?.severity,
    'preferential',
    'kudos forces preferential severity placeholder'
);

const emptyHtml = buildFeedbackReportHtml({
    projectName: 'Empty',
    sourceLang: 'en',
    targetLang: 'es',
    segments: [],
    feedback: [],
    t: (key) => key
});
assert(emptyHtml.includes('feedback_report_empty') || emptyHtml.includes('No segments'), 'empty project message');

assertEqual(
    formatReportContextLabel({ contextLabel: '' }, 3, (key) => key),
    'Segment 3',
    'empty context formats Segment n via fallback'
);
assertEqual(
    formatReportContextLabel({ contextLabel: '12' }, 1, (key) => key),
    'Unit 12',
    'bare numeric id becomes Unit via fallback'
);
assertEqual(
    formatReportContextLabel({ contextLabel: 'File (a) · 3' }, 1, (key) => key),
    'File (a) · 3',
    'descriptive context kept as-is'
);

const labeled = buildFeedbackReportHtml({
    projectName: 'Labels',
    sourceLang: 'en',
    targetLang: 'es',
    segments: [
        { id: 1, blockId: 0, sentenceIndex: 0, contextLabel: '7', source: 'Hi', target: 'Hola', reviewPreviousTarget: null }
    ],
    feedback: [{ segmentId: 1, category: 'fluency', severity: 'minor', comment: 'x' }],
    t: (key) => enLocale[key] ?? key
});
assert(labeled.includes('<strong>Fluency</strong>'), 'EN category label in report');
assert(labeled.includes('· Minor'), 'EN severity label in report');
assert(labeled.includes('sev-minor') && labeled.includes('Minor 1'), 'EN severity in overview');
assert(labeled.includes('Constructive review report'), 'EN report title via locale');
assert(labeled.includes('Unit 7'), 'EN Unit label for bare context id');
assert(labeled.includes('AlgoLoc'), 'EN brand wordmark');
assert(labeled.includes('by '), 'EN brand tagline prefix');
assert(labeled.includes('Algo más que traducir'), 'EN tagline names the brand');

const aiProvHtml = buildFeedbackReportHtml({
    projectName: 'AI Provenance',
    sourceLang: 'en',
    targetLang: 'es',
    segments: [
        { id: 1, blockId: 0, sentenceIndex: 0, source: 'Hello', target: 'Hola', validated: true, aiDraft: true, aiMeta: { generatedTarget: 'Hola', userEdited: false }, reviewPreviousTarget: 'Hola' },
        { id: 2, blockId: 0, sentenceIndex: 1, source: 'World', target: 'Mundo', validated: true, aiDraft: false, reviewPreviousTarget: 'Mundo' }
    ],
    feedback: [{ segmentId: 1, category: 'fluency', severity: 'minor', comment: 'Check tone' }],
    t: (key) => enLocale[key] ?? key
});
assert(aiProvHtml.includes('class="seg-ai-badge"'), 'report renders AI badge for AI-origin segment');
assertEqual((aiProvHtml.match(/class="seg-ai-badge"/g) || []).length, 1, 'report omits AI badge on human-only segment');

console.log(`\nfeedback: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
