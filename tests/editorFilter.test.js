// tests/editorFilter.test.js
import {
    textContains,
    replaceAllInText,
    replaceAllOutsideTags,
    segmentMatchesFilters,
    QA_ISSUES_VIEW_FILTER,
    AI_DRAFTS_VIEW_FILTER,
    AI_UNTOUCHED_VIEW_FILTER,
    AI_EDITED_VIEW_FILTER
} from '../src/core/editorFilterUtils.js';

let passed = 0;
let failed = 0;
let total = 0;

function assert(condition, name) {
    total++;
    if (condition) {
        passed++;
    } else {
        failed++;
    }
    console.log(`  ${condition ? '✓' : '✗'} ${name}`);
}

function assertEqual(actual, expected, name) {
    assert(actual === expected, `${name} (expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)})`);
}

console.log('\n── editorFilter.test.js ──\n');

console.log('textContains');
assertEqual(textContains('Hello Apple', 'apple', false), true, 'case-insensitive match');
assertEqual(textContains('Hello Apple', 'apple', true), false, 'case-sensitive no match');
assertEqual(textContains('Hello Apple', 'Apple', true), true, 'case-sensitive match');
assertEqual(textContains('anything', '', false), true, 'empty needle matches');

console.log('\nreplaceAllInText');
assertEqual(replaceAllInText('colour colour', 'colour', 'color', false), 'color color', 'replace all case-insensitive');
assertEqual(replaceAllInText('Apple apple', 'apple', 'pear', true), 'Apple pear', 'replace case-sensitive once');
assertEqual(replaceAllInText('a.a', '.', '-', false), 'a-a', 'escapes regex metacharacters');

console.log('\nsegmentMatchesFilters — view filter');
const base = { source: 'Submit', target: 'Enviar', validated: true, hasNote: false, repeatCount: 1 };
assertEqual(
    segmentMatchesFilters(base, { query: '', searchSource: true, searchTarget: true, viewFilter: 'all', caseSensitive: false }),
    true,
    'all segments with empty query'
);
assertEqual(
    segmentMatchesFilters({ ...base, validated: false, target: '' }, { query: '', searchSource: true, searchTarget: true, viewFilter: 'empty', caseSensitive: false }),
    true,
    'empty view keeps untranslated row'
);
assertEqual(
    segmentMatchesFilters(base, { query: '', searchSource: true, searchTarget: true, viewFilter: 'empty', caseSensitive: false }),
    false,
    'empty view hides translated row'
);
assertEqual(
    segmentMatchesFilters({ ...base, hasNote: true }, { query: '', searchSource: true, searchTarget: true, viewFilter: 'comments', caseSensitive: false }),
    true,
    'comments view keeps row with note'
);
assertEqual(
    segmentMatchesFilters(base, { query: '', searchSource: true, searchTarget: true, viewFilter: 'comments', caseSensitive: false }),
    false,
    'comments view hides row without note'
);
assertEqual(
    segmentMatchesFilters(
        { ...base, hasNote: true, hasReviewComment: false },
        { query: '', searchSource: true, searchTarget: true, viewFilter: 'comments', caseSensitive: false, matchReviewComments: true }
    ),
    false,
    'review comments view ignores a private note'
);
assertEqual(
    segmentMatchesFilters(
        { ...base, hasReviewComment: true },
        { query: '', searchSource: true, searchTarget: true, viewFilter: 'comments', caseSensitive: false, matchReviewComments: true }
    ),
    true,
    'review comments view keeps a review comment'
);
assertEqual(
    segmentMatchesFilters({ ...base, validated: false, target: 'Enviar' }, { query: '', searchSource: true, searchTarget: true, viewFilter: 'draft', caseSensitive: false }),
    true,
    'draft view keeps unvalidated filled row'
);
assertEqual(
    segmentMatchesFilters(base, { query: '', searchSource: true, searchTarget: true, viewFilter: 'draft', caseSensitive: false }),
    false,
    'draft view hides validated row'
);
assertEqual(
    segmentMatchesFilters(base, { query: '', searchSource: true, searchTarget: true, viewFilter: 'validated', caseSensitive: false }),
    true,
    'validated view keeps validated row'
);
assertEqual(
    segmentMatchesFilters({ ...base, validated: false }, { query: '', searchSource: true, searchTarget: true, viewFilter: 'validated', caseSensitive: false }),
    false,
    'validated view hides draft row'
);
assertEqual(
    segmentMatchesFilters({ ...base, repeatCount: 3 }, { query: '', searchSource: true, searchTarget: true, viewFilter: 'repetitions', caseSensitive: false }),
    true,
    'repetitions view keeps repeated source'
);
assertEqual(
    segmentMatchesFilters(base, { query: '', searchSource: true, searchTarget: true, viewFilter: 'repetitions', caseSensitive: false }),
    false,
    'repetitions view hides unique source'
);

console.log('\nsegmentMatchesFilters — keyword');
assertEqual(
    segmentMatchesFilters(base, { query: 'submit', searchSource: true, searchTarget: false, viewFilter: 'all', caseSensitive: false }),
    true,
    'keyword in source'
);
assertEqual(
    segmentMatchesFilters(base, { query: 'enviar', searchSource: false, searchTarget: true, viewFilter: 'all', caseSensitive: false }),
    true,
    'keyword in target'
);
assertEqual(
    segmentMatchesFilters(base, { query: 'submit', searchSource: false, searchTarget: true, viewFilter: 'all', caseSensitive: false }),
    false,
    'source-only filter excludes target-only match'
);
assertEqual(
    segmentMatchesFilters({ ...base, note: 'Check the glossary' }, { query: 'glossary', searchSource: true, searchTarget: true, viewFilter: 'all', caseSensitive: false }),
    true,
    'keyword in comment matches'
);
assertEqual(
    segmentMatchesFilters({ ...base, note: 'Check the glossary' }, { query: 'glossary', searchSource: false, searchTarget: false, viewFilter: 'all', caseSensitive: false }),
    true,
    'comment still matches when source and target are off'
);
assertEqual(
    segmentMatchesFilters(base, { query: 'submit', searchSource: false, searchTarget: false, viewFilter: 'all', caseSensitive: false }),
    false,
    'source hit ignored when source and target are off'
);

console.log('\nsegmentMatchesFilters — qa issues');
const qaIds = new Set([42]);
assertEqual(
    segmentMatchesFilters(
        { ...base, segmentId: 42 },
        { query: '', searchSource: true, searchTarget: true, viewFilter: QA_ISSUES_VIEW_FILTER, caseSensitive: false, qaIssueSegmentIds: qaIds }
    ),
    true,
    'qa_issues keeps segment with issue'
);
assertEqual(
    segmentMatchesFilters(
        { ...base, segmentId: 7 },
        { query: '', searchSource: true, searchTarget: true, viewFilter: QA_ISSUES_VIEW_FILTER, caseSensitive: false, qaIssueSegmentIds: qaIds }
    ),
    false,
    'qa_issues hides segment without issue'
);

console.log('\nsegmentMatchesFilters — AI triage filters');
const aiUntouched = { ...base, validated: false, aiDraft: true, aiUserEdited: false };
const aiEdited = { ...base, validated: true, aiDraft: true, aiUserEdited: true };
assertEqual(
    segmentMatchesFilters(aiUntouched, { query: '', searchSource: true, searchTarget: true, viewFilter: AI_DRAFTS_VIEW_FILTER, caseSensitive: false }),
    true,
    'ai_drafts keeps untouched AI segment'
);
assertEqual(
    segmentMatchesFilters(aiEdited, { query: '', searchSource: true, searchTarget: true, viewFilter: AI_DRAFTS_VIEW_FILTER, caseSensitive: false }),
    true,
    'ai_drafts keeps edited confirmed AI segment'
);
assertEqual(
    segmentMatchesFilters(aiUntouched, { query: '', searchSource: true, searchTarget: true, viewFilter: AI_UNTOUCHED_VIEW_FILTER, caseSensitive: false }),
    true,
    'ai_untouched keeps untouched AI segment'
);
assertEqual(
    segmentMatchesFilters(aiEdited, { query: '', searchSource: true, searchTarget: true, viewFilter: AI_UNTOUCHED_VIEW_FILTER, caseSensitive: false }),
    false,
    'ai_untouched hides edited AI segment'
);
assertEqual(
    segmentMatchesFilters(aiEdited, { query: '', searchSource: true, searchTarget: true, viewFilter: AI_EDITED_VIEW_FILTER, caseSensitive: false }),
    true,
    'ai_edited keeps edited confirmed AI segment'
);
assertEqual(
    segmentMatchesFilters(aiUntouched, { query: '', searchSource: true, searchTarget: true, viewFilter: AI_EDITED_VIEW_FILTER, caseSensitive: false }),
    false,
    'ai_edited hides untouched AI segment'
);
assertEqual(
    segmentMatchesFilters(base, { query: '', searchSource: true, searchTarget: true, viewFilter: AI_EDITED_VIEW_FILTER, caseSensitive: false }),
    false,
    'ai_edited hides human-only segment'
);

console.log('\nreplaceAllOutsideTags');
assertEqual(
    replaceAllOutsideTags('Drink <color=red>red potion</color>', 'red', 'blue', false),
    'Drink <color=red>blue potion</color>',
    'replaceAllOutsideTags skips inline tag token text'
);

console.log(`\n────────────────────────────────────────\nEditor filter tests: ${passed}/${total} passed`);
if (failed > 0) process.exit(1);
