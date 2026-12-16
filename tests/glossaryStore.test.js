// tests/glossaryStore.test.js
// TBX export/import round-trip (ISO 30042 + legacy).

import { JSDOM } from 'jsdom';
import { generateTbxBasicXml, parseTbxToRows, filterGlossaryEntriesByLangPair, rankGlossaryResults, searchGlossaryEntries } from '../src/core/glossaryStore.js';
import { buildLangPair } from '../src/core/tmStore.js';

const dom = new JSDOM();
global.DOMParser = dom.window.DOMParser;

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

const EN_ES_PAIR = buildLangPair('en-US', 'es-ES');

console.log('\nTBX-Basic export → import round-trip');
{
    const entries = [
        {
            term: 'Press',
            target: 'Press de banca',
            pos: 'noun',
            definition: 'Weight training exercise',
            notes: 'Use in fitness context only.',
            langPair: EN_ES_PAIR,
            origin: 'Main'
        }
    ];

    const xml = generateTbxBasicXml(entries, { sourceLang: 'en-US', targetLang: 'es-ES' });
    assert(xml?.includes('type="TBX-Basic"'), 'TBX-Basic dialect');
    assert(xml?.includes('conceptEntry'), 'ISO 30042 conceptEntry');
    assert(xml?.includes('descrip type="note"'), 'notes exported as descrip note');

    const { rows, sourceLang, targetLang } = parseTbxToRows(xml);
    assertEqual(rows.length, 1, 'one term imported');
    assertEqual(rows[0].term, 'Press', 'term round-trip');
    assertEqual(rows[0].target, 'Press de banca', 'target round-trip');
    assertEqual(rows[0].pos, 'noun', 'POS round-trip');
    assertEqual(rows[0].definition, 'Weight training exercise', 'definition round-trip');
    assertEqual(rows[0].notes, 'Use in fitness context only.', 'notes round-trip');
    assertEqual(sourceLang, 'en-US', 'source lang detected');
    assertEqual(targetLang, 'es-ES', 'target lang detected');
}

console.log('\nlegacy termEntry import');
{
    const legacy = `<?xml version="1.0" encoding="UTF-8"?>
<martif type="TBX">
  <body>
    <termEntry>
      <LangSet xml:lang="en-US"><tig><term>Save</term></tig></LangSet>
      <LangSet xml:lang="es-ES"><tig><term>Guardar</term></tig></LangSet>
    </termEntry>
  </body>
</martif>`;

    const { rows } = parseTbxToRows(legacy);
    assertEqual(rows.length, 1, 'legacy termEntry parsed');
    assertEqual(rows[0].term, 'Save', 'legacy term');
    assertEqual(rows[0].target, 'Guardar', 'legacy target');
}

console.log('\ntermNote comment import (MultiTerm / Trados)');
{
    const tbx = `<?xml version="1.0" encoding="UTF-8"?>
<tbx xmlns="urn:iso:std:iso:30042:ed-1" type="TBX-Basic" style="dca">
  <text><body>
    <conceptEntry>
      <langSec xml:lang="en-US"><termSec>
        <term>Bench</term>
        <termNote type="comment">Gym equipment</termNote>
      </termSec></langSec>
      <langSec xml:lang="es-ES"><termSec><term>Banco</term></termSec></langSec>
    </conceptEntry>
  </body></text>
</tbx>`;

    const { rows } = parseTbxToRows(tbx);
    assertEqual(rows[0].notes, 'Gym equipment', 'termNote comment imported as notes');
}

console.log('\nfilterGlossaryEntriesByLangPair');
{
    const entries = [
        { term: 'Hello', target: 'Hola', langPair: EN_ES_PAIR },
        { term: 'Hello', target: 'Bonjour', langPair: 'en-US|fr-FR' }
    ];
    const filtered = filterGlossaryEntriesByLangPair(entries, { sourceLang: 'en-US', targetLang: 'es-ES' });
    assertEqual(filtered.length, 1, 'wrong lang excluded');
    assertEqual(filtered[0].target, 'Hola', 'matching row kept');
}

console.log('\nrankGlossaryResults');
{
    const entries = [
        { term: 'scroll', target: 'pergamino', langPair: EN_ES_PAIR },
        { term: 'zebra', target: 'cebra', langPair: EN_ES_PAIR }
    ];
    const ranked = rankGlossaryResults(entries, 'Take this scroll across the island.');
    assertEqual(ranked[0].term, 'scroll', 'segment-aware term first');
    assertEqual(ranked.length, 1, 'only matching terms returned');

    const noHit = rankGlossaryResults(entries, 'No glossary words here.');
    assertEqual(noHit.length, 0, 'no alphabetical fallback when segment has no hits');
}

console.log('\nsearchGlossaryEntries');
{
    const entries = [
        { term: 'application', target: 'aplicación', definition: 'Software program', langPair: EN_ES_PAIR },
        { term: 'scroll', target: 'pergamino', langPair: EN_ES_PAIR },
        { term: 'app', target: 'app', langPair: 'en-US|fr-FR' }
    ];
    const langPair = { sourceLang: 'en-US', targetLang: 'es-ES' };
    const results = searchGlossaryEntries(entries, 'appli', langPair);
    assertEqual(results.length, 1, 'substring match on term');
    assertEqual(results[0].term, 'application', 'matching term found');

    const defHit = searchGlossaryEntries(entries, 'software', langPair);
    assertEqual(defHit.length, 1, 'substring match on definition');
    assertEqual(defHit[0].term, 'application', 'definition match returns entry');
}

console.log('\nTBX multi-term variants per conceptEntry');
{
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<tbx xmlns="urn:iso:std:iso:30042:ed-1" type="TBX-Basic" style="dca">
  <tbxHeader><fileDesc><sourceDesc><p>test</p></sourceDesc></fileDesc></tbxHeader>
  <text><body>
    <conceptEntry>
      <langSec xml:lang="en-US">
        <termSec>
          <term>scroll</term>
          <term>scrolls</term>
          <termNote type="partOfSpeech">noun</termNote>
        </termSec>
      </langSec>
      <langSec xml:lang="es-ES">
        <termSec><term>pergamino</term></termSec>
      </langSec>
    </conceptEntry>
  </body></text>
</tbx>`;
    const { rows } = parseTbxToRows(xml);
    assertEqual(rows.length, 2, 'two source variants imported');
    assertEqual(rows[0].term, 'scroll', 'first variant');
    assertEqual(rows[1].term, 'scrolls', 'second variant');
    assertEqual(rows[0].target, 'pergamino', 'shared target');
    assertEqual(rows[1].target, 'pergamino', 'shared target on variant');
}

console.log(`\n${'─'.repeat(40)}`);
console.log(`Glossary store tests: ${passed}/${passed + failed} passed${failed ? `, ${failed} FAILED` : ''}`);

if (failed > 0) {
    process.exit(1);
}
