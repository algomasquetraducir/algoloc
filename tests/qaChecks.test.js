// tests/qaChecks.test.js
// QA structural checks (pure functions).

import {
    extractDigitBlocks,
    runQaOnSegment,
    runQaOnSegments,
    countIssuesByCheck,
    segmentIdsWithIssues,
    stripInlineTokens,
    getTagMismatchDetail
} from '../src/core/qaChecks.js';
import { QA_CHECK_IDS } from '../src/core/qaPrefs.js';
import { PO_TAG_PROFILE } from '../src/core/tags/tagProfiles.js';
import { buildLangPair } from '../src/core/tmStore.js';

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

function assertDeepEqual(actual, expected, message) {
    assert(JSON.stringify(actual) === JSON.stringify(expected), `${message} (expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)})`);
}

function assertEqual(actual, expected, message) {
    assert(actual === expected, `${message} (expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)})`);
}

const EN_ES_PAIR = buildLangPair('en-US', 'es-ES');

function checksOnly(...ids) {
    const allowed = new Set(ids);
    return Object.fromEntries(QA_CHECK_IDS.map((id) => [id, allowed.has(id)]));
}

function segment(id, source, target, extra = {}) {
    return { id, blockId: 0, sentenceIndex: 0, source, target, contextLabel: 'Test', ...extra };
}

function glossaryEntry(term, target) {
    return { id: 1, term, target, langPair: EN_ES_PAIR, origin: 'Main' };
}

console.log('\nextractDigitBlocks');
{
    assertDeepEqual(extractDigitBlocks('1,000.50'), ['1', '000', '50'], 'locale separators split runs');
    assertDeepEqual(extractDigitBlocks('Price: million'), [], 'words without digits');
    assertDeepEqual(extractDigitBlocks('v2.0'), ['2', '0'], 'version numbers');
}

console.log('\nnumber_mismatch — locale tolerant');
{
    const issues = runQaOnSegment(
        segment(1, 'Total: 1,000.50', 'Total: 1.000,50'),
        { enabledChecks: checksOnly('number_mismatch') }
    );
    assertEqual(issues.length, 0, '1,000.50 vs 1.000,50 passes');

    const missing = runQaOnSegment(
        segment(2, 'Total: 1,000.50', 'Total: 1,000'),
        { enabledChecks: checksOnly('number_mismatch') }
    );
    assert(missing.some((i) => i.checkId === 'number_mismatch' && i.messageVars.detail === '50'), 'dropped 50 fails');
}

console.log('\nempty_target');
{
    const issues = runQaOnSegment(segment(3, 'Hello', ''), { enabledChecks: checksOnly('empty_target') });
    assert(issues.some((i) => i.checkId === 'empty_target'), 'empty target flagged');
    const ok = runQaOnSegment(segment(4, 'Hello', 'Hola'), { enabledChecks: checksOnly('empty_target') });
    assertEqual(ok.length, 0, 'translated segment clean');
}

console.log('\ntag_mismatch');
{
    const src = 'Click {name} to continue';
    const bad = 'Click to continue';
    const issues = runQaOnSegment(
        segment(5, src, bad),
        { tagProfile: PO_TAG_PROFILE, enabledChecks: checksOnly('tag_mismatch') }
    );
    assert(issues.some((i) => i.checkId === 'tag_mismatch'), 'missing var flagged');
    const detail = getTagMismatchDetail(src, bad, PO_TAG_PROFILE);
    assert(detail.includes('{name}'), 'detail names missing token');

    const ok = runQaOnSegment(
        segment(6, src, 'Click {name} para continuar'),
        { tagProfile: PO_TAG_PROFILE, enabledChecks: checksOnly('tag_mismatch') }
    );
    assertEqual(ok.length, 0, 'matching tags pass');
}

console.log('\nglossary_target');
{
    const entries = [glossaryEntry('bench press', 'press de banca')];
    const issues = runQaOnSegment(
        segment(7, 'Do a bench press', 'Haz una sentadilla'),
        { glossaryEntries: entries, sourceLang: 'en-US', enabledChecks: checksOnly('glossary_target') }
    );
    assert(issues.some((i) => i.checkId === 'glossary_target' && i.messageKey === 'qa_issue_glossary_target'), 'glossary omission');
    assert(issues[0]?.messageVars?.term === 'bench press', 'message includes source term');

    const ok = runQaOnSegment(
        segment(8, 'Do a bench press', 'Haz un press de banca'),
        { glossaryEntries: entries, sourceLang: 'en-US', enabledChecks: checksOnly('glossary_target') }
    );
    assertEqual(ok.filter((i) => i.checkId === 'glossary_target').length, 0, 'target contains glossary term');

    const empty = runQaOnSegment(
        segment(81, 'Do a bench press', ''),
        { glossaryEntries: entries, sourceLang: 'en-US', enabledChecks: checksOnly('glossary_target', 'empty_target', 'tag_mismatch', 'number_mismatch') }
    );
    assertEqual(empty.filter((i) => i.checkId !== 'empty_target').length, 0, 'empty target is not also a glossary or tag miss');
}

console.log('\nwhitespace_edge');
{
    const lead = runQaOnSegment(
        segment(9, ' Hello', 'Hello'),
        { enabledChecks: checksOnly('whitespace_edge') }
    );
    assert(lead.some((i) => i.messageKey === 'qa_issue_whitespace_leading'), 'leading space mismatch');

    const trail = runQaOnSegment(
        segment(10, 'Hello ', 'Hello'),
        { enabledChecks: checksOnly('whitespace_edge') }
    );
    assert(trail.some((i) => i.messageKey === 'qa_issue_whitespace_trailing'), 'trailing space mismatch');
}

console.log('\ndouble_space');
{
    const issues = runQaOnSegment(
        segment(11, 'Hello', 'Hola  mundo'),
        { enabledChecks: checksOnly('double_space') }
    );
    assert(issues.some((i) => i.checkId === 'double_space'), 'double space in target');

    const withTag = runQaOnSegment(
        segment(12, 'Hi {name}', 'Hola  {name}'),
        { tagProfile: PO_TAG_PROFILE, enabledChecks: checksOnly('double_space') }
    );
    assert(withTag.some((i) => i.checkId === 'double_space'), 'double space outside tag');
    assert(!stripInlineTokens('Hola  {name}', PO_TAG_PROFILE).includes('{name}'), 'strip tags helper');
}

console.log('\nrunQaOnSegments aggregation');
{
    const issues = runQaOnSegments([
        segment(20, 'A', ''),
        segment(21, 'B', 'B')
    ], { enabledChecks: checksOnly('empty_target') });
    assertEqual(issues.length, 1, 'one empty across project');
    const counts = countIssuesByCheck(issues);
    assertEqual(counts.empty_target, 1, 'count by check');
    const ids = segmentIdsWithIssues(issues);
    assert(ids.has(20) && !ids.has(21), 'segment id set');
}

console.log('\ninconsistency');
{
    const consistent = runQaOnSegments([
        segment(30, 'Save', 'Guardar'),
        segment(31, 'Save', 'Guardar')
    ], { enabledChecks: checksOnly('inconsistency') });
    assertEqual(consistent.length, 0, 'identical source with identical targets passes');

    const inconsistent = runQaOnSegments([
        segment(32, 'Save', 'Guardar'),
        segment(33, 'Save', 'Almacenar'),
        segment(34, 'Save', '')
    ], { enabledChecks: checksOnly('inconsistency') });
    assertEqual(inconsistent.length, 2, 'empty target ignored; both non-empty conflicting rows flagged');
    assertEqual(inconsistent[0].messageVars?.count, '2', 'reports distinct target count');

    const disabled = runQaOnSegments([
        segment(35, 'Save', 'Guardar'),
        segment(36, 'Save', 'Almacenar')
    ], { enabledChecks: checksOnly('double_space') });
    assertEqual(disabled.length, 0, 'disabling inconsistency suppresses warnings');
}

console.log(`\nqaChecks: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
