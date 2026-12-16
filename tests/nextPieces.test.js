import { pairScreenshotFiles } from '../src/core/screenshotPairs.js';
import { buildScreenshotReportHtml, reportFilename } from '../src/core/screenshotReport.js';
import { buildTermSuggestMessages, parseTermSuggestion, suggestGlossaryTerm } from '../src/core/termSuggest.js';

let failed = 0;

function assert(condition, message) {
    if (condition) console.log(`  ✓ ${message}`);
    else {
        failed += 1;
        console.log(`  ✗ ${message}`);
    }
}

console.log('\nscreenshot pairs');
const paired = pairScreenshotFiles([
    { name: 'notes.docx' },
    { name: 'Target_02.png' },
    { name: 'Source_01.svg' },
    { name: 'target-01.JPG' },
    { name: 'Source 02.webp' }
]);
assert(paired.pairs.length === 2, 'two complete pairs');
assert(paired.pairs[0].source.name === 'Source_01.svg', 'pair 01 comes first');
assert(paired.pairs[0].target.name === 'target-01.JPG', 'pair 01 target matches despite case and hyphen');
assert(paired.pairs[1].source.name === 'Source 02.webp', 'a space in the name still pairs');
assert(paired.incomplete === 0, 'both numbers had two sides');

const suffixPaired = pairScreenshotFiles([
    { name: '01_target.png' },
    { name: '01_source.png' },
    { name: 'login_src.png' },
    { name: 'login_tgt.png' }
]);
assert(suffixPaired.pairs.length === 2, 'suffix source/target & src/tgt patterns pair');
assert(suffixPaired.pairs[0].source.name === '01_source.png' && suffixPaired.pairs[0].target.name === '01_target.png', '01_source pairs with 01_target');
assert(suffixPaired.pairs[1].source.name === 'login_src.png' && suffixPaired.pairs[1].target.name === 'login_tgt.png', 'login_src pairs with login_tgt');

const langPaired = pairScreenshotFiles([
    { name: 'settings_es.png' },
    { name: 'settings_en.png' },
    { name: 'export_en.png' },
    { name: 'export_es.png' }
]);
assert(langPaired.pairs.length === 2, 'language suffix pairs match across two files per screen');
assert(langPaired.pairs.some((p) => p.source.name === 'settings_en.png' && p.target.name === 'settings_es.png'), 'en defaults as source against es');

const flippedLangPaired = pairScreenshotFiles(
    [{ name: 'panel_es.png' }, { name: 'panel_en.png' }],
    { sourceLang: 'es-ES', targetLang: 'en-US' }
);
assert(flippedLangPaired.pairs[0]?.source.name === 'panel_es.png' && flippedLangPaired.pairs[0]?.target.name === 'panel_en.png', 'explicit sourceLang/targetLang overrides default en-first ordering');

const half = pairScreenshotFiles([{ name: 'Source_03.png' }, { name: 'readme.txt' }]);
assert(half.pairs.length === 0 && half.incomplete === 1 && half.namedCount === 1, 'a source without a target is not a room');

const doc = pairScreenshotFiles([{ name: 'example.html' }]);
assert(doc.namedCount === 0 && doc.pairs.length === 0, 'a document is not a screenshot pair');

console.log('\nscreenshot report');
assert(reportFilename('Capturas de muestra') === 'capturas-de-muestra-lqa-report.html', 'reportFilename builds slugged html name');
const html = buildScreenshotReportHtml({
    title: 'Capturas de muestra',
    lang: 'es',
    pairs: [{ source: 'src.svg', target: 'tgt.svg', sourceName: 'source-02.svg', targetName: 'target-02.svg' }],
    marks: [
        { id: 1, pair: 0, kind: 'pin', x: 0.25, y: 0.5, category: 'truncation', severity: 'major', text: 'El botón se corta', shouldRead: 'Exportar' },
        { id: 2, pair: 0, kind: 'area', x: 0.1, y: 0.2, w: 0.3, h: 0.15, category: 'other', severity: 'minor', text: 'Solapa el borde', shouldRead: '' }
    ],
    cleared: new Set(),
    pictures: new Map([
        ['src.svg', '<svg viewBox="0 0 100 50"></svg>'],
        ['tgt.svg', '<svg viewBox="0 0 100 50"></svg>']
    ]),
    t: (k) => k,
    tp: (_k, n) => `${n} issues`
});
assert(html.includes('<html lang="es">'), 'report honors document language');
assert(html.includes('class="r-pin"') && html.includes('left:25.00%;top:50.00%'), 'report overlays numbered pin at percentage coords');
assert(html.includes('class="r-area"') && html.includes('width:30.00%;height:15.00%'), 'report overlays area box over target');
assert(html.includes('Exportar'), 'report renders Should read suggestion');
assert(html.includes('https://algomasquetraducir.substack.com'), 'report includes subtle Algo más que traducir attribution link');
assert(!html.includes('—'), 'report contains zero em dashes');

console.log('\nterm suggest');
const messages = buildTermSuggestMessages({ term: 'page', target: 'página', sourceLang: 'en', targetLang: 'es' });
assert(messages[1].content.includes('Term: page'), 'the request names the term');
assert(messages[1].content.includes('Translation: página'), 'the request names its translation');
assert(!messages[1].content.includes('short page so you can'), 'the request does not include a document');

const parsed = parseTermSuggestion('Sure.\n{"pos":"noun","definition":"A leaf in a book."}');
assert(parsed?.pos === 'noun' && parsed.definition === 'A leaf in a book.', 'JSON in a longer reply is read');
assert(parseTermSuggestion('{"pos":"particle","definition":"Hi"}')?.pos === '', 'an unknown category is left blank');
assert(parseTermSuggestion('no json') === null, 'prose without JSON is not a suggestion');

const suggested = await suggestGlossaryTerm({
    term: '  page ',
    target: 'página',
    sourceLang: 'en',
    targetLang: 'es',
    send: async (sent) => {
        assert(sent[1].content.includes('Term: page'), 'the sender receives the trimmed term');
        assert(!sent[1].content.includes('paragraph'), 'the sender does not receive the file');
        return { text: '{"pos":"noun","definition":"Hoja."}' };
    }
});
assert(suggested?.definition === 'Hoja.' && suggested.pos === 'noun', 'a suggestion comes back from the sender');
assert(await suggestGlossaryTerm({ term: '   ', send: async () => ({ text: '{}' }) }) === null, 'an empty term is not sent');

console.log(`\nnext pieces: ${failed === 0 ? 'ok' : `${failed} failed`}`);
if (failed) process.exit(1);
