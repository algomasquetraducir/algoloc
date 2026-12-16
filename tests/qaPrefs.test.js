// tests/qaPrefs.test.js
// QA prefs persistence + issue message / locale key checks (light maturity slice).

import { JSDOM } from 'jsdom';

const dom = new JSDOM('<!DOCTYPE html><html><body></body></html>', { url: 'https://algoloc.test/' });
global.window = dom.window;
global.document = dom.window.document;
global.localStorage = dom.window.localStorage;

import {
    QA_CHECK_IDS,
    DEFAULT_QA_ENABLED,
    loadQaPrefs,
    saveQaPrefs,
    isCheckEnabled
} from '../src/core/qaPrefs.js';
import { BUILTIN_LOCALE_MAP } from '../src/core/builtinLocales.js';

const en = BUILTIN_LOCALE_MAP.en.messages;
const es = BUILTIN_LOCALE_MAP.es.messages;

let passed = 0;
let failed = 0;

function assert(condition, message) {
    if (condition) {
        passed += 1;
        console.log(`  ✓ ${message}`);
    } else {
        failed += 1;
        console.log(`  ✗ ${message}`);
    }
}

function assertEqual(actual, expected, message) {
    assert(actual === expected, `${message} (expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)})`);
}

/** Mirrors formatQaIssueMessage without importing i18n (Node JSON import attribute friction). */
function formatWithDict(dict, issue) {
    const template = dict[issue.messageKey] || issue.messageKey;
    const vars = issue.messageVars || {};
    return Object.entries(vars).reduce(
        (text, [key, value]) => text.replace(`{${key}}`, value ?? ''),
        template
    );
}

console.log('\nqaPrefs — defaults');
{
    localStorage.clear();
    const prefs = loadQaPrefs();
    for (const id of QA_CHECK_IDS) {
        const expected = id !== 'empty_target';
        assertEqual(prefs[id], expected, `default enabled: ${id}`);
        assertEqual(DEFAULT_QA_ENABLED[id], expected, `DEFAULT_QA_ENABLED: ${id}`);
        assertEqual(isCheckEnabled(id, prefs), expected, `isCheckEnabled default ${id}`);
    }
}

console.log('\nqaPrefs — save/load round-trip');
{
    localStorage.clear();
    saveQaPrefs({ empty_target: false, double_space: false });
    const prefs = loadQaPrefs();
    assertEqual(prefs.empty_target, false, 'empty_target disabled');
    assertEqual(prefs.double_space, false, 'double_space disabled');
    assertEqual(prefs.tag_mismatch, true, 'untouched check stays enabled');
    assert(!isCheckEnabled('empty_target', prefs), 'isCheckEnabled respects false');
    assert(isCheckEnabled('tag_mismatch', prefs), 'isCheckEnabled respects true');
}

console.log('\nqaPrefs — unknown keys and corrupt storage');
{
    localStorage.clear();
    saveQaPrefs({ not_a_real_check: false, empty_target: false });
    const prefs = loadQaPrefs();
    assertEqual(prefs.empty_target, false, 'known key preserved');
    assertEqual(prefs.tag_mismatch, true, 'defaults still fill missing known keys');

    localStorage.setItem('algoloc_qa_prefs', JSON.stringify({
        empty_target: true,
        tag_mismatch: true,
        glossary_target: true,
        number_mismatch: true,
        whitespace_edge: true,
        double_space: true
    }));
    const migrated = loadQaPrefs();
    assertEqual(migrated.empty_target, false, 'an old all-on save stops flagging empty targets');
    assertEqual(migrated.tag_mismatch, true, 'the other checks stay on');
    saveQaPrefs({ empty_target: true });
    assertEqual(loadQaPrefs().empty_target, true, 'turning the empty-target check back on stays on');

    localStorage.setItem('algoloc_qa_prefs', '{not-json');
    const recovered = loadQaPrefs();
    assertEqual(recovered.empty_target, false, 'corrupt JSON falls back to defaults');

    localStorage.setItem('algoloc_qa_prefs', 'null');
    const recoveredNull = loadQaPrefs();
    assertEqual(recoveredNull.tag_mismatch, true, 'null JSON falls back to defaults');
}

console.log('\nqaIssueText — EN/ES keys + var substitution');
{
    for (const id of QA_CHECK_IDS) {
        assert(Boolean(en[`qa_check_${id}`]), `EN qa_check_${id} present`);
        assert(Boolean(es[`qa_check_${id}`]), `ES qa_check_${id} present`);
    }

    assertEqual(
        formatWithDict(en, {
            messageKey: 'qa_issue_tag_mismatch',
            messageVars: { detail: '<ph id="1"/>' }
        }),
        'Tag mismatch: <ph id="1"/>',
        'EN tag mismatch keeps literal detail'
    );
    assertEqual(
        formatWithDict(en, {
            messageKey: 'qa_issue_glossary_target',
            messageVars: { term: 'Save' }
        }),
        'Glossary term missing: Save',
        'EN glossary missing interpolates term'
    );
    assert(Boolean(es.qa_issue_double_space), 'ES double_space message present');
    assert(Boolean(en.qa_issue_empty_target), 'EN empty_target message present');
    assert(Boolean(es.qa_issue_empty_target), 'ES empty_target message present');
}

console.log(`\nqaPrefs: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
