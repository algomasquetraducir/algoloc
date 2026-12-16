// tests/poCatalog.test.js
// Unit tests for .po / .json catalog parsing, CSP-safe Plural-Forms evaluation, and .po template export.

import {
    unescapePoString,
    escapePoString,
    parsePluralFormsHeader,
    evaluatePluralForm,
    parsePoCatalog,
    parseJsonCatalog,
    serializePoTemplate
} from '../src/core/poCatalog.js';
import { BUILTIN_LOCALE_MAP } from '../src/core/builtinLocales.js';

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
    assert(ok, `${message} (expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)})`);
}

console.log('\npoCatalog — string escaping');
{
    assertEqual(unescapePoString('"hello\\nworld"'), 'hello\nworld', 'unescapes \\n');
    assertEqual(unescapePoString('"literal \\\\n slash"'), 'literal \\n slash', 'does not turn \\\\n into newline');
    assertEqual(unescapePoString('"say \\"hi\\"\\tnow"'), 'say "hi"\tnow', 'unescapes quotes and tabs');
    assertEqual(escapePoString('a\\b\n"c"\td'), '"a\\\\b\\n\\"c\\"\\td"', 'escapes backslash, newline, quote, tab');
}

console.log('\npoCatalog — Plural-Forms header + CSP-safe evaluator');
{
    const en = parsePluralFormsHeader('nplurals=2; plural=(n != 1);');
    assertEqual(en.nplurals, 2, 'EN nplurals');
    assertEqual(en.pluralExpr, '(n != 1)', 'EN plural expr');
    assertEqual(evaluatePluralForm(en.pluralExpr, 0), 1, 'EN n=0 -> 1');
    assertEqual(evaluatePluralForm(en.pluralExpr, 1), 0, 'EN n=1 -> 0');
    assertEqual(evaluatePluralForm(en.pluralExpr, 2), 1, 'EN n=2 -> 1');

    const fr = 'n > 1';
    assertEqual(evaluatePluralForm(fr, 0), 0, 'FR n=0 -> 0');
    assertEqual(evaluatePluralForm(fr, 1), 0, 'FR n=1 -> 0');
    assertEqual(evaluatePluralForm(fr, 2), 1, 'FR n=2 -> 1');

    const ja = '0';
    assertEqual(evaluatePluralForm(ja, 0), 0, 'JA n=0 -> 0');
    assertEqual(evaluatePluralForm(ja, 1), 0, 'JA n=1 -> 0');
    assertEqual(evaluatePluralForm(ja, 42), 0, 'JA n=42 -> 0');

    const pl = 'n==1 ? 0 : n%10>=2 && n%10<=4 && (n%100<10 || n%100>=20) ? 1 : 2';
    assertEqual(evaluatePluralForm(pl, 1), 0, 'PL n=1 -> 0');
    assertEqual(evaluatePluralForm(pl, 2), 1, 'PL n=2 -> 1');
    assertEqual(evaluatePluralForm(pl, 12), 2, 'PL n=12 -> 2');
    assertEqual(evaluatePluralForm(pl, 22), 1, 'PL n=22 -> 1');
    assertEqual(evaluatePluralForm(pl, 5), 2, 'PL n=5 -> 2');

    const ru = 'n%10==1 && n%100!=11 ? 0 : n%10>=2 && n%10<=4 && (n%100<12 || n%100>14) ? 1 : 2';
    assertEqual(evaluatePluralForm(ru, 1), 0, 'RU n=1 -> 0');
    assertEqual(evaluatePluralForm(ru, 11), 2, 'RU n=11 -> 2');
    assertEqual(evaluatePluralForm(ru, 21), 0, 'RU n=21 -> 0');
    assertEqual(evaluatePluralForm(ru, 24), 1, 'RU n=24 -> 1');

    const ar = 'n==0 ? 0 : n==1 ? 1 : n==2 ? 2 : n%100>=3 && n%100<=10 ? 3 : n%100>=11 && n%100<=99 ? 4 : 5';
    assertEqual(evaluatePluralForm(ar, 0), 0, 'AR n=0 -> 0');
    assertEqual(evaluatePluralForm(ar, 1), 1, 'AR n=1 -> 1');
    assertEqual(evaluatePluralForm(ar, 2), 2, 'AR n=2 -> 2');
    assertEqual(evaluatePluralForm(ar, 5), 3, 'AR n=5 -> 3');
    assertEqual(evaluatePluralForm(ar, 25), 4, 'AR n=25 -> 4');
    assertEqual(evaluatePluralForm(ar, 101), 5, 'AR n=101 -> 5');

    assertEqual(evaluatePluralForm('alert(1)', 2), 1, 'rejects unsafe expression safely');
    assertEqual(evaluatePluralForm('n % 0', 3), 0, 'guards modulo by zero');
}

console.log('\npoCatalog — .po parsing (BOM, CRLF, multiline, fuzzy, plurals, comments)');
{
    const samplePo = '\uFEFF' + [
        'msgid ""',
        'msgstr ""',
        '"Language: fr\\n"',
        '"X-AlgoLoc-Language-Name: Français\\n"',
        '"Plural-Forms: nplurals=2; plural=(n > 1);\\n"',
        '',
        '#. Main save button',
        'msgctxt "save_button"',
        'msgid "Save"',
        'msgstr "Enregistrer"',
        '',
        '#. Multiline help text',
        'msgctxt "help_note"',
        'msgid ""',
        '"Line 1\\n"',
        '"Line 2"',
        'msgstr ""',
        '"Ligne 1\\n"',
        '"Ligne 2"',
        '',
        '#, fuzzy',
        'msgctxt "fuzzy_key"',
        'msgid "Old"',
        'msgstr "Vieux"',
        '',
        '#. Plural units',
        'msgctxt "rw_units"',
        'msgid "1 segment"',
        'msgid_plural "{count} segments"',
        'msgstr[0] "1 segment"',
        'msgstr[1] "{count} segments"'
    ].join('\r\n');

    const withMeta = parsePoCatalog(samplePo, { stripComments: false });
    assertEqual(withMeta.code, 'fr', 'reads Language header');
    assertEqual(withMeta.name, 'Français', 'reads X-AlgoLoc-Language-Name header');
    assertEqual(withMeta.pluralExpr, '(n > 1)', 'reads Plural-Forms header');
    assertEqual(withMeta.messages.save_button, 'Enregistrer', 'reads singular msgctxt/msgstr');
    assertEqual(withMeta.messages.help_note, 'Line 1\nLine 2'.replace(/Line/g, 'Ligne'), 'joins multiline msgstr');
    assert(!('fuzzy_key' in withMeta.messages), 'ignores fuzzy entries at runtime');
    assertEqual(withMeta.meta.fuzzyKeys.length, 1, 'records fuzzy keys when stripComments=false');
    assertEqual(withMeta.plurals.rw_units[0], '1 segment', 'reads msgstr[0]');
    assertEqual(withMeta.plurals.rw_units[1], '{count} segments', 'reads msgstr[1]');
    assertEqual(withMeta.meta.comments.save_button[0], 'Main save button', 'keeps #. comments when requested');

    const stripped = parsePoCatalog(samplePo, { stripComments: true });
    assertEqual(stripped.meta, undefined, 'strips #. comments metadata in production mode');
}

console.log('\npoCatalog — .json parsing and template round-trip');
{
    const jsonCat = parseJsonCatalog(JSON.stringify({
        _meta: { code: 'pt_BR', name: 'Português (Brasil)', pluralExpr: 'n > 1', nplurals: 2 },
        save_button: 'Salvar',
        rw_units: ['1 segmento', '{count} segmentos'],
        rw_terms_one: '1 termo',
        rw_terms_many: '{count} termos'
    }));
    assertEqual(jsonCat.code, 'pt-BR', 'normalizes pt_BR code');
    assertEqual(jsonCat.name, 'Português (Brasil)', 'uses _meta.name');
    assertEqual(jsonCat.messages.save_button, 'Salvar', 'reads flat JSON key');
    assertEqual(jsonCat.plurals.rw_units[1], '{count} segmentos', 'reads plural array');
    assertEqual(jsonCat.plurals.rw_terms[1], '{count} termos', 'maps legacy _one/_many pair');

    let threw = false;
    try {
        parseJsonCatalog('[1, 2, 3]');
    } catch {
        threw = true;
    }
    assert(threw, 'rejects non-object JSON');

    const tpl = serializePoTemplate(BUILTIN_LOCALE_MAP.en);
    assert(tpl.includes('msgctxt "save_button"'), 'template contains singular msgctxt');
    assert(tpl.includes('msgid_plural "{count} segments"'), 'template contains msgid_plural');
    const parsedTpl = parsePoCatalog(tpl, { stripComments: false });
    assertEqual(Object.keys(parsedTpl.messages).length, 0, 'empty template msgstr does not populate translated messages');
    assertEqual(parsedTpl.meta.rawEntryCount, Object.keys(BUILTIN_LOCALE_MAP.en.messages).length + Object.keys(BUILTIN_LOCALE_MAP.en.plurals).length, 'template preserves every built-in entry');
}

console.log(`\npoCatalog: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
