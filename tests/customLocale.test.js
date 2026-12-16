// tests/customLocale.test.js
// Tests custom .po / .json UI language registration, tp() plurals, EN fallback, and localStorage persistence.

import { JSDOM } from 'jsdom';

const dom = new JSDOM('<!DOCTYPE html><html lang="en"><body></body></html>', {
    url: 'https://algoloc.test/'
});
global.window = dom.window;
global.document = dom.window.document;
global.localStorage = dom.window.localStorage;
global.CustomEvent = dom.window.CustomEvent;

const { setState } = await import('../src/core/state.js');
const { parsePoCatalog, parseJsonCatalog } = await import('../src/core/poCatalog.js');
const {
    t,
    tp,
    registerCustomLocale,
    clearCustomLocale,
    getCustomLocaleMeta,
    getAvailableLocales,
    getResolvedLangCode
} = await import('../src/core/i18n.js');
const {
    CUSTOM_LOCALE_ID,
    saveUiLanguage,
    getSavedUiLanguage,
    saveCustomLocale,
    loadSavedCustomLocale,
    removeSavedCustomLocale
} = await import('../src/core/localePrefs.js');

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
    assert(actual === expected, `${message} (expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)})`);
}

console.log('\ncustomLocale — built-in EN/ES + tp() plurals');
{
    setState({ currentLanguage: 'en' });
    assertEqual(t('save_button'), 'Save', 'EN singular lookup');
    assertEqual(tp('rw_units', 1), '1 segment', 'EN plural n=1');
    assertEqual(tp('rw_units', 5), '5 segments', 'EN plural n=5');
    assertEqual(tp('rw_units', 1200, { count: '1,200' }), '1,200 segments', 'EN plural keeps formatted count');

    setState({ currentLanguage: 'es' });
    assertEqual(t('save_button'), 'Guardar', 'ES singular lookup');
    assertEqual(tp('rw_units', 1), '1 segmento', 'ES plural n=1');
    assertEqual(tp('rw_units', 0), '0 segmentos', 'ES plural n=0');
    assertEqual(tp('shot_status_issues', 3, { n: 3 }), '3 problemas', 'ES plural with {n} placeholder');
}

console.log('\ncustomLocale — partial French .po + English fallback + zero-count French plural rule');
let savedMeta = null;
{
    const frPo = [
        'msgid ""',
        'msgstr ""',
        '"Language: fr\\n"',
        '"X-AlgoLoc-Language-Name: Français\\n"',
        '"Plural-Forms: nplurals=2; plural=(n > 1);\\n"',
        '',
        'msgctxt "save_button"',
        'msgid "Save"',
        'msgstr "Enregistrer"',
        '',
        'msgctxt "rw_units"',
        'msgid "1 segment"',
        'msgid_plural "{count} segments"',
        'msgstr[0] "{count} segment"',
        'msgstr[1] "{count} segments"',
        '',
        'msgctxt "nonexistent_extra_key"',
        'msgid "Ignored"',
        'msgstr "Ignoré"'
    ].join('\n');

    const parsed = parsePoCatalog(frPo, { fallbackCode: 'fr', stripComments: true });
    const reg = registerCustomLocale(parsed, 'fr.po');
    savedMeta = reg.ok ? reg.meta : null;
    assert(reg.ok, 'registers valid partial .po');
    assertEqual(reg.meta.translatedCount, 2, 'counts only recognized AlgoLoc keys');
    assertEqual(getCustomLocaleMeta().name, 'Français', 'exposes custom locale meta');
    assert(getAvailableLocales().some((l) => l.id === CUSTOM_LOCALE_ID), 'lists custom locale in available locales');

    setState({ currentLanguage: CUSTOM_LOCALE_ID });
    assertEqual(getResolvedLangCode(), 'fr', 'resolves BCP-47 lang code to fr');
    assertEqual(t('save_button'), 'Enregistrer', 'returns translated string');
    assertEqual(t('cancel_button'), 'Cancel', 'falls back to English when missing in custom catalog');
    assertEqual(tp('rw_units', 0), '0 segment', 'French n=0 uses singular form (n > 1)');
    assertEqual(tp('rw_units', 1), '1 segment', 'French n=1 uses singular form');
    assertEqual(tp('rw_units', 2), '2 segments', 'French n=2 uses plural form');
    assertEqual(tp('rw_terms', 3), '3 terms', 'falls back to English plural when missing in custom catalog');
}

console.log('\ncustomLocale — invalid catalog rejection does not clobber active custom locale');
{
    const bad = parseJsonCatalog(JSON.stringify({ unknown_key_only: 'Test' }));
    const res = registerCustomLocale(bad, 'bad.json');
    assert(!res.ok, 'rejects catalog with 0 recognized keys');
    assertEqual(getCustomLocaleMeta()?.name, 'Français', 'keeps prior valid custom locale intact');
}

console.log('\ncustomLocale — localStorage persistence + clear');
{
    const persisted = saveCustomLocale(savedMeta);
    saveUiLanguage(CUSTOM_LOCALE_ID);
    assert(persisted, 'saves custom locale to localStorage');
    assertEqual(getSavedUiLanguage(), CUSTOM_LOCALE_ID, 'persists active language id');

    clearCustomLocale();
    assertEqual(getCustomLocaleMeta(), null, 'clearCustomLocale removes runtime catalog');

    const restored = loadSavedCustomLocale();
    const reReg = registerCustomLocale(restored, restored?.fileName || '');
    assert(reReg.ok && reReg.meta.code === 'fr', 'restores persisted custom locale cleanly');

    clearCustomLocale();
    removeSavedCustomLocale();
    assertEqual(loadSavedCustomLocale(), null, 'removes persisted custom locale');
}

console.log(`\ncustomLocale: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
