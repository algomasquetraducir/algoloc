// tests/v260BulkAndContext.test.js
// Unit tests for AlgoLoc v2.6.0:
// - Tag-safe Regex compile, ReDoS guard, zero-length loop guard, literal `$100`, capture groups
// - `segmentMatchesFilters` regex mode
// - `buildSplitWordDiffHtml` tag-atomic diff
// - AI Regex Draft prompt (including SalamandraTA) and JSON parser
// - Batch AI Rewrite selection, all-validated fallback, unchanged omission, Stop & review
// - Auto-propagation context-key guard (Option A)

import {
    isRegexPatternSafe,
    compileSafeRegex,
    textMatchesQuery,
    replaceInPlainRun,
    replaceTextOutsideTags,
    planReplacePreview,
    MAX_REGEX_LENGTH
} from '../src/core/regexReplace.js';
import { segmentMatchesFilters } from '../src/core/editorFilterUtils.js';
import { buildSplitWordDiffHtml } from '../src/core/feedbackDiff.js';
import { buildRegexDraftPrompt, parseRegexDraftResponse } from '../src/core/ai/regexDraft.js';
import {
    selectBatchRewriteTargets,
    buildBatchRewriteUserInstruction,
    runBatchRewriteQueue
} from '../src/core/ai/batchRewrite.js';
import { planAutoPropagation } from '../src/core/autoPropagation.js';
import { normalizeTmContextKey } from '../src/core/tmContext.js';
import { JSDOM } from 'jsdom';
import { generateTmxXml, parseTmxToRows } from '../src/core/tmStore.js';

let passed = 0;
let failed = 0;
let total = 0;

function assert(condition, name) {
    total += 1;
    if (condition) passed += 1;
    else failed += 1;
    console.log(`  ${condition ? '✓' : '✗'} ${name}`);
}

function assertEqual(actual, expected, name) {
    assert(
        actual === expected,
        `${name} (expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)})`
    );
}

console.log('\n── v260BulkAndContext.test.js ──\n');

console.log('1. Regex safety & compilation');
assertEqual(isRegexPatternSafe('(\\w+)+'), false, 'rejects nested quantifier (\\w+)+');
assertEqual(isRegexPatternSafe('(a+)*'), false, 'rejects nested quantifier (a+)*');
assertEqual(isRegexPatternSafe('(.*)+'), false, 'rejects nested quantifier (.*)+');
assertEqual(isRegexPatternSafe('([a-z]+){2,}'), false, 'rejects nested bounded quantifier ([a-z]+){2,}');
assertEqual(isRegexPatternSafe('(a|aa)+'), false, 'rejects overlapping alternation (a|aa)+');
assertEqual(isRegexPatternSafe('(a|)+'), false, 'rejects empty alternation branch (a|)+');
assertEqual(isRegexPatternSafe('a'.repeat(MAX_REGEX_LENGTH + 1)), false, 'rejects overlong pattern');
assertEqual(isRegexPatternSafe('(\\d{2})/(\\d{2})/(\\d{4})'), true, 'allows date capture group regex');
assertEqual(isRegexPatternSafe('\\bcolor\\b'), true, 'allows word-boundary regex');
assertEqual(isRegexPatternSafe('(\\d+)%'), true, 'allows percentage regex');
assertEqual(isRegexPatternSafe('"([^"]+)"'), true, 'allows quote matching regex');
assertEqual(isRegexPatternSafe('\\(a+\\)'), true, 'allows escaped literal parens with quantifier');
assertEqual(isRegexPatternSafe('[a+]+'), true, 'allows quantifier char inside char class');

const badSyntax = compileSafeRegex('[unclosed');
assertEqual(badSyntax.ok, false, 'invalid syntax returns ok=false');
assertEqual(badSyntax.errorCode, 'syntax', 'invalid syntax reports syntax errorCode');

const unsafeCompile = compileSafeRegex('(a+)+');
assertEqual(unsafeCompile.ok, false, 'unsafe regex returns ok=false');
assertEqual(unsafeCompile.errorCode, 'unsafe', 'unsafe regex reports unsafe errorCode');

const hyphenEscape = compileSafeRegex('co\\-op', { global: true });
assertEqual(hyphenEscape.ok, true, 'falls back gracefully for valid non-u escape \\-');

const unicodeLetter = compileSafeRegex('\\p{L}+', { global: true });
assertEqual(unicodeLetter.ok, true, 'supports Unicode property escape \\p{L}+');

console.log('\n2. Literal $100, capture groups, zero-length guard, tags & Unicode');
const litDollar = replaceTextOutsideTags('Price: OLD', 'OLD', '$100', { useRegex: false });
assertEqual(litDollar.ok, true, 'literal replace ok');
assertEqual(litDollar.text, 'Price: $100', 'literal replace preserves $100 verbatim');

const dateSwap = replaceTextOutsideTags('Due on 12/31/2026.', '(\\d{2})/(\\d{2})/(\\d{4})', '$2/$1/$3', { useRegex: true });
assertEqual(dateSwap.text, 'Due on 31/12/2026.', 'regex capture groups swap MM/DD/YYYY -> DD/MM/YYYY');

const esPct = replaceTextOutsideTags('Descuento: 15% y 5%.', '(\\d+)%', '$1 %', { useRegex: true });
assertEqual(esPct.text, 'Descuento: 15 % y 5 %.', 'regex adds space before %');

const quotes = replaceTextOutsideTags('Pulsa "Guardar" o "Cancelar".', '"([^"]+)"', '«$1»', { useRegex: true });
assertEqual(quotes.text, 'Pulsa «Guardar» o «Cancelar».', 'regex converts straight quotes to Spanish guillemets');

const dollarEscape = replaceTextOutsideTags('Total: 50', '(\\d+)', '$$$1', { useRegex: true });
assertEqual(dollarEscape.text, 'Total: $50', 'regex $$ emits literal $ before capture group');

assertEqual(replaceTextOutsideTags('cat dog', 'cat', '[$&]', { useRegex: true }).text, '[cat] dog', 'regex $& inserts full match');

const tagSafe = replaceTextOutsideTags(
    'Pulsa <b id="b1">Guardar</b> {user} 10%',
    '\\b(\\w+)\\b',
    '$1',
    { useRegex: true }
);
assertEqual(tagSafe.text, 'Pulsa <b id="b1">Guardar</b> {user} 10%', 'tag-safe regex leaves HTML & {user} tags untouched');

const tagAttrSafe = replaceTextOutsideTags(
    'Drink <color=red>red potion</color> and {red}',
    '\\bred\\b',
    'blue',
    { useRegex: true }
);
assertEqual(tagAttrSafe.text, 'Drink <color=red>blue potion</color> and {red}', 'regex replaces only outside inline tags and placeholders');

const htmlAttrQuotesSafe = replaceTextOutsideTags(
    'Abre <b id="1">"Ajustes"</b> y <a href="https://x.com">"Ayuda"</a>.',
    '"([^"]*)"',
    '«$1»',
    { useRegex: true }
);
assertEqual(
    htmlAttrQuotesSafe.text,
    'Abre <b id="1">«Ajustes»</b> y <a href="https://x.com">«Ayuda»</a>.',
    'regex quotes never mutate HTML tag attributes'
);

const printfSafe = replaceTextOutsideTags(
    'Found %s items (%(count)d total) 20%',
    '(\\d+)%',
    '$1 %',
    { useRegex: true }
);
assertEqual(printfSafe.text, 'Found %s items (%(count)d total) 20 %', 'regex leaves printf placeholders intact');

// Zero-length patterns must terminate without infinite loops.
const zeroStart = replaceInPlainRun('abc', /^/g, '>');
assertEqual(zeroStart, '>abc', 'zero-length ^ anchor terminates cleanly');
const zeroEnd = replaceInPlainRun('abc', /$/g, '!');
assertEqual(zeroEnd, 'abc!', 'zero-length $ anchor terminates cleanly');
const zeroLook = replaceInPlainRun('ab', /(?=b)/g, '-');
assertEqual(zeroLook, 'a-b', 'zero-length lookahead terminates cleanly');
const zeroStar = replaceInPlainRun('a', /b*/g, 'x');
assertEqual(zeroStar.length > 0 && zeroStar.length < 10, true, 'zero-length b* terminates cleanly');

const accMatch = textMatchesQuery('Acción rápida', 'acci[oó]n', { caseSensitive: false, useRegex: true });
assertEqual(accMatch.matched, true, 'regex matches accented Unicode text');

const preview = planReplacePreview(
    [
        { segmentId: 1, displayId: '1', blockId: 0, sentenceIndex: 0, target: 'Save 10%', validated: true },
        { segmentId: 2, displayId: '2', blockId: 1, sentenceIndex: 0, target: 'No percent here', validated: false },
        { segmentId: 3, displayId: '3', blockId: 2, sentenceIndex: 0, target: '', validated: false }
    ],
    { query: '(\\d+)%', replacement: '$1 %', useRegex: true }
);
assertEqual(preview.ok, true, 'planReplacePreview ok');
assertEqual(preview.items.length, 1, 'planReplacePreview keeps only changed rows');
assertEqual(preview.items[0].before, 'Save 10%', 'preview before value');
assertEqual(preview.items[0].after, 'Save 10 %', 'preview after value');
assertEqual(preview.items[0].validated, true, 'preview preserves validated flag');

console.log('\n3. segmentMatchesFilters regex mode');
const seg = { source: 'Order #42', target: 'Pedido n.º 42', validated: false, hasNote: false, repeatCount: 1 };
assertEqual(
    segmentMatchesFilters(seg, { query: '#\\d+', searchSource: true, searchTarget: true, viewFilter: 'all', caseSensitive: false, useRegex: true }),
    true,
    'regex filter matches source'
);
assertEqual(
    segmentMatchesFilters(seg, { query: 'n\\.º \\d+', searchSource: false, searchTarget: true, viewFilter: 'all', caseSensitive: false, useRegex: true }),
    true,
    'regex filter matches target'
);
assertEqual(
    segmentMatchesFilters(seg, { query: '[unclosed', searchSource: true, searchTarget: true, viewFilter: 'all', caseSensitive: false, useRegex: true }),
    true,
    'invalid regex keeps rows visible instead of blanking editor'
);

console.log('\n4. buildSplitWordDiffHtml');
const split = buildSplitWordDiffHtml('Guarda <b>tus</b> cambios', 'Guarde <b>sus</b> cambios');
assert(split.beforeHtml.includes('<del class="diff-del">Guarda</del>'), 'beforeHtml highlights removed word');
assert(!split.beforeHtml.includes('<ins'), 'beforeHtml omits added words');
assert(split.afterHtml.includes('<ins class="diff-ins">Guarde</ins>'), 'afterHtml highlights added word');
assert(!split.afterHtml.includes('<del'), 'afterHtml omits removed words');
assert(split.beforeHtml.includes('&lt;b&gt;'), 'beforeHtml keeps escaped inline tags atomic');
assert(split.afterHtml.includes('&lt;b&gt;'), 'afterHtml keeps escaped inline tags atomic');

console.log('\n5. AI Regex Draft prompt & parser');
const gPrompt = buildRegexDraftPrompt({
    description: 'Add space before %',
    sampleTargets: ['Save 10%', 'Up to 25%'],
    targetLang: 'es-ES',
    model: 'gemma-4-e4b'
});
assert(gPrompt.messages[0].content.length > 0, 'standard model receives system prompt');
assert(gPrompt.messages[1].content.includes('Save 10%'), 'prompt includes sample target');

const salPrompt = buildRegexDraftPrompt({
    description: 'Add space before %',
    sampleTargets: ['Save 10%'],
    targetLang: 'es-ES',
    model: 'salamandrata-7b-instruct'
});
assertEqual(salPrompt.messages[0].content, '', 'SalamandraTA uses empty system message');

const pLines = parseRegexDraftResponse('FIND: (\\d+)%\nREPLACE: $1 %\nCASE: insensitive');
assertEqual(pLines.ok, true, 'parses 3-line FIND/REPLACE/CASE format');
assertEqual(pLines.find, '(\\d+)%', '3-line find pattern');
assertEqual(pLines.replace, '$1 %', '3-line replace pattern');
assertEqual(pLines.caseSensitive, false, '3-line caseSensitive=false');

const pLinesTrailing = parseRegexDraftResponse('FIND: (\\d)%\nREPLACE: $1 \nCASE: sensitive');
assertEqual(pLinesTrailing.ok, true, 'parses 3-line format with trailing space in REPLACE');
assertEqual(pLinesTrailing.replace, '$1 ', 'preserves meaningful trailing space in REPLACE');
assertEqual(pLinesTrailing.caseSensitive, true, '3-line caseSensitive=true');

const pUnescapedJson = parseRegexDraftResponse('{"find":"(\\d+)%","replace":"$1 %"}');
assertEqual(pUnescapedJson.ok, true, 'repairs single backslash inside fallback JSON string');
assertEqual(pUnescapedJson.find, '(\\d+)%', 'repaired JSON find pattern');

const pClean = parseRegexDraftResponse('{"find":"(\\\\d+)%","replace":"$1 %","caseSensitive":false}');
assertEqual(pClean.ok, true, 'parses clean JSON response');
assertEqual(pClean.find, '(\\d+)%', 'clean find pattern');
assertEqual(pClean.replace, '$1 %', 'clean replace pattern');

const pFenced = parseRegexDraftResponse('Here you go:\n```json\n{"find":"/\\\\bcolor\\\\b/gi","replace":"colour","caseSensitive":false}\n```');
assertEqual(pFenced.ok, true, 'parses fenced JSON and strips /.../ delimiters');
assertEqual(pFenced.find, '\\bcolor\\b', 'strips regex slash delimiters');

const pUnsafe = parseRegexDraftResponse('{"find":"(a+)+","replace":"x"}');
assertEqual(pUnsafe.ok, false, 'rejects unsafe AI-drafted regex');
assertEqual(pUnsafe.errorCode, 'unsafe', 'unsafe AI-drafted regex reports unsafe');

const pGarbage = parseRegexDraftResponse('Sorry, I cannot do that.');
assertEqual(pGarbage.ok, false, 'rejects non-JSON AI reply');
assertEqual(pGarbage.errorCode, 'parse', 'non-JSON reply reports parse error');

console.log('\n6. Batch AI Rewrite selection & queue');
const rewritePool = [
    { id: 1, blockId: 0, sentenceIndex: 0, source: 'Open', target: '', validated: false },
    { id: 2, blockId: 1, sentenceIndex: 0, source: 'Save', target: 'Guarda', validated: false },
    { id: 3, blockId: 2, sentenceIndex: 0, source: 'Close', target: 'Cierra', validated: true },
    { id: 4, blockId: 3, sentenceIndex: 0, source: 'Delete', target: 'Borra', validated: true }
];

const selDefault = selectBatchRewriteTargets(rewritePool);
assertEqual(selDefault.allTranslatedCount, 3, 'counts all translated segments (excludes empty)');
assertEqual(selDefault.draftCount, 1, 'counts draft segments');
assertEqual(selDefault.validatedCount, 2, 'counts validated segments');
assertEqual(selDefault.allValidated, false, 'mixed file is not allValidated');
assertEqual(selDefault.targets.length, 1, 'default excludes validated segments');

const selIncl = selectBatchRewriteTargets(rewritePool, { includeValidated: true });
assertEqual(selIncl.targets.length, 3, 'includeValidated adds validated segments');

const selVisible = selectBatchRewriteTargets(rewritePool, {
    visibleSegmentIds: new Set([3, 4]),
    scopeMode: 'visible'
});
assertEqual(selVisible.allValidated, true, 'all-validated scope sets allValidated=true');
assertEqual(selVisible.targets.length, 2, 'all-validated scope selects validated automatically (no 0 dead-end)');

assert(
    buildBatchRewriteUserInstruction('Use usted').includes('return CURRENT_TARGET verbatim unchanged'),
    'wraps instruction with unchanged-preservation rule'
);

const queueItems = [
    { id: 10, blockId: 0, sentenceIndex: 0, source: 'Save your work', target: 'Guarda tu trabajo', validated: false },
    { id: 11, blockId: 1, sentenceIndex: 0, source: 'OK', target: 'Aceptar', validated: false },
    { id: 12, blockId: 2, sentenceIndex: 0, source: 'Help <b>now</b>', target: 'Ayuda <b>ahora</b>', validated: false },
    { id: 13, blockId: 3, sentenceIndex: 0, source: 'Later', target: 'Luego', validated: false }
];
const controller = new AbortController();
let seen = 0;
const queueRes = await runBatchRewriteQueue({
    targets: queueItems,
    instruction: 'Switch to formal usted',
    signal: controller.signal,
    rewriteSegment: async (seg) => {
        seen += 1;
        if (seg.id === 10) return { ok: true, text: 'Guarde su trabajo', aiMeta: { origin: 'rewrite' } };
        if (seg.id === 11) return { ok: true, text: 'Aceptar', aiMeta: { origin: 'rewrite' } };
        if (seg.id === 12) {
            controller.abort();
            return { ok: false, errorKey: 'ai_error_validation_failed' };
        }
        return { ok: true, text: 'Después' };
    }
});
assertEqual(queueRes.stopped, true, 'queue stops cleanly when aborted');
assertEqual(queueRes.changed, 1, 'queue preserves completed proposals on Stop & review');
assertEqual(queueRes.unchanged, 1, 'queue counts unchanged response separately');
assertEqual(queueRes.proposals[0].after, 'Guarde su trabajo', 'preserved proposal text intact');
assertEqual(seen, 3, 'did not process item after abort');

console.log('\n7. Auto-propagation context-key guard (Option A)');
const propRows = [
    { key: '0-0', sourcePlain: 'Open', targetPlain: 'Abrir', validated: true, contextKey: 'menu.open' },
    { key: '1-0', sourcePlain: 'Open', targetPlain: '', validated: false, contextKey: 'status.open' },
    { key: '2-0', sourcePlain: 'Open', targetPlain: '', validated: false, contextKey: 'menu.open' },
    { key: '3-0', sourcePlain: 'Open', targetPlain: '', validated: false, contextKey: 'Paragraph 4' }
];
const guarded = planAutoPropagation(propRows, 'Open', '0-0', 'Abrir', {
    guardContextKey: true,
    sourceContextKey: 'menu.open'
});
assert(!guarded.emptyKeys.includes('1-0'), 'guarded auto-propagation skips different non-empty context key');
assert(guarded.emptyKeys.includes('2-0'), 'guarded auto-propagation fills matching context key');
assert(guarded.emptyKeys.includes('3-0'), 'guarded auto-propagation fills generic Paragraph N label');

const manual = planAutoPropagation(propRows, 'Open', '0-0', 'Abrir', {
    guardContextKey: false,
    sourceContextKey: 'menu.open'
});
assert(manual.emptyKeys.includes('1-0'), 'manual propagation still fills across different keys');

const genericSource = planAutoPropagation(
    [
        { key: '0-0', sourcePlain: 'Yes', targetPlain: 'Sí', contextKey: 'Paragraph 1' },
        { key: '1-0', sourcePlain: 'Yes', targetPlain: '', contextKey: 'Paragraph 2' }
    ],
    'Yes',
    '0-0',
    'Sí',
    { guardContextKey: true, sourceContextKey: 'Paragraph 1' }
);
assert(genericSource.emptyKeys.includes('1-0'), 'generic source label still auto-propagates normally');

console.log('\n8. TM contextKey normalization & TMX round-trip');
assertEqual(normalizeTmContextKey('  menu.open\n '), 'menu.open', 'normalizes whitespace in contextKey');
assertEqual(normalizeTmContextKey('Paragraph 12'), '', 'clears generic Paragraph 12 contextKey');
if (typeof globalThis.DOMParser === 'undefined') {
    globalThis.DOMParser = new JSDOM('').window.DOMParser;
}
const tmxOut = generateTmxXml([
    { source: 'Open', target: 'Abrir', langPair: 'en->es', contextKey: 'menu.open' }
]);
const { rows: reparsedRows } = parseTmxToRows(tmxOut);
assertEqual(reparsedRows[0].contextKey, 'menu.open', 'TMX round-trips edited contextKey');

console.log(`\n────────────────────────────────────────\nBulk & context v2.6.0 tests: ${passed}/${total} passed`);
if (failed > 0) process.exit(1);
