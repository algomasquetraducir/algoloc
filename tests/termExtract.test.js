import { countTermInSources, extractTermCandidates, summarizeGlossary } from '../src/core/termExtract.js';

let failed = 0;

function assert(condition, message) {
    if (condition) console.log(`  ✓ ${message}`);
    else {
        failed += 1;
        console.log(`  ✗ ${message}`);
    }
}

const pairs = [
    { source: 'Save the training file.', target: 'Guarda la formación.' },
    { source: 'The training file is open.', target: 'La formación está abierta.' },
    { source: 'Export the training file now.', target: 'Exporta la formación ahora.' },
    { source: 'Close the window.', target: 'Cierra la ventana.' },
    { source: 'Open the portal.', target: 'Abre el portal.' },
    { source: 'The portal is ready.', target: 'El portal está listo.' },
    { source: 'Close the portal.', target: 'Cierra el portal.' },
    { source: 'Open PictureInPicture™ mode.', target: 'Abre el modo PictureInPicture™.' },
    { source: 'Use PictureInPicture™ again.', target: 'Usa PictureInPicture™ otra vez.' },
    { source: 'Confirm with NEXT now.', target: 'Confirma con NEXT ahora.' },
    { source: 'Press <b>NEXT</b> once more.', target: 'Pulsa NEXT otra vez.' }
];

console.log('\ntermExtract');

const candidates = extractTermCandidates(pairs, {
    existingTerms: ['portal'],
    sourceLang: 'en',
    targetLang: 'es'
});
const portal = candidates.find((item) => item.term.toLowerCase() === 'portal');
assert(Boolean(portal), 'a word that stands on its own is a candidate');
assert(portal?.count === 3, 'portal is counted once per segment');
assert(portal?.suggestedTarget.toLowerCase() === 'portal', 'a repeated target word is suggested');
assert(portal?.alreadyInGlossary === true, 'a term already in the glossary is marked');

const trainingFile = candidates.find((item) => item.term.toLowerCase() === 'training file');
assert(Boolean(trainingFile), 'multi-word candidate is kept');
assert(
    !candidates.some((item) => item.term.toLowerCase() === 'training'),
    'a word that only sits inside a longer term is left out'
);
assert(
    !candidates.some((item) => item.term.toLowerCase() === 'file'),
    'file is left out when it only appears inside training file'
);
assert(
    !candidates.some((item) => item.term.toLowerCase() === 'the'),
    'stopwords are not candidates'
);
assert(
    !candidates.some((item) => item.term.toLowerCase() === 'close'),
    'a word seen once is not a candidate'
);

const brand = candidates.find((item) => /pictureinpicture/i.test(item.term));
assert(Boolean(brand), 'CamelCase / mark terms are candidates');
assert(/pictureinpicture/i.test(brand?.suggestedTarget || ''), 'brand name kept in the target');

const next = candidates.find((item) => item.term === 'NEXT');
assert(Boolean(next), 'tags are stripped so NEXT still counts');
assert(next?.suggestedTarget === 'NEXT', 'ALL-CAPS brand kept in the target');
assert(next?.count === 2, 'NEXT is counted once per segment');

const single = extractTermCandidates(
    [{ source: 'Unique gadget only here.', target: 'Artilugio único.' }],
    { sourceLang: 'en', targetLang: 'es', minCount: 1 }
);
const uniqueGadget = single.find((item) => item.term.toLowerCase() === 'unique gadget');
assert(Boolean(uniqueGadget), 'a rare multi-word term can surface with minCount 1');
assert(uniqueGadget?.suggestedTarget === '', 'a single occurrence leaves the target empty');

assert(countTermInSources('training', pairs.map((pair) => pair.source)) === 3, 'whole-word count');
assert(countTermInSources('train', ['training day']) === 0, 'a shorter word is not a hit inside a longer one');
assert(countTermInSources('formación', ['La formación']) === 1, 'accented words count');

const summary = summarizeGlossary([
    { id: 1, term: 'Training', status: '' },
    { id: 2, term: 'training', status: 'forbidden' },
    { id: 3, term: 'Scroll', status: 'forbidden' }
], ['Save the training file.']);
assert(summary.duplicateIds.has(1) && summary.duplicateIds.has(2), 'same term is a duplicate');
assert(!summary.duplicateIds.has(3), 'a unique term is not a duplicate');
assert(summary.forbiddenInFile.length === 1 && summary.forbiddenInFile[0] === 2, 'forbidden term in the file is listed');

const tagged = extractTermCandidates(
    [
        { source: 'Enable <g id="1">ad unit</g> now.', target: 'Activa la unidad de anuncios ahora.' },
        { source: 'Create an ad unit today.', target: 'Crea una unidad de anuncios hoy.' },
        { source: 'Delete the ad unit later.', target: 'Borra la unidad de anuncios después.' }
    ],
    { sourceLang: 'en', targetLang: 'es' }
);
const adUnit = tagged.find((item) => item.term.toLowerCase() === 'ad unit');
assert(Boolean(adUnit), 'inline tags are stripped before n-grams');
assert(/unidad/i.test(adUnit?.suggestedTarget || ''), 'co-occurrence picks a multi-word target');

const longSource = 'My minions will make short work of you in the Autumn Hills.';
const longExample = extractTermCandidates(
    [
        { source: longSource, target: 'Mis esbirros te harán pedazos en las Colinas del Otoño.' },
        { source: longSource, target: 'Mis esbirros te harán pedazos en las Colinas del Otoño.' }
    ],
    { sourceLang: 'en', targetLang: 'es' }
);
const autumnHills = longExample.find((item) => item.term.toLowerCase() === 'autumn hills');
assert(Boolean(autumnHills), 'Autumn Hills is a candidate');
assert(autumnHills?.example === longSource, 'the example is the whole segment');
assert(!/\.\.\.\s*ke\b/i.test(autumnHills?.example || ''), 'the example is not cut mid-word');

console.log(`\n── v2.4.0 inline-tagged term boost & edge cases ──`);
const gamePairs = [
    { source: 'Equip the <color=orange>Shadow Blade</color> before battle.', target: 'Equipa la Hoja Sombría antes de la batalla.' },
    { source: 'Restore 50 <color=cyan>HP</color> right away.', target: 'Recupera 50 PS ahora.' },
    { source: 'Open <b>Settings</b> menu.', target: 'Abre el menú Ajustes.' },
    { source: 'Check <b>Settings</b> again.', target: 'Revisa Ajustes otra vez.' },
    { source: 'Press<br/>Continue to play.', target: 'Pulsa Continuar para jugar.' },
    { source: 'Press<br/>Continue now.', target: 'Pulsa Continuar ahora.' }
];
const gameCandidates = extractTermCandidates(gamePairs, { sourceLang: 'en', targetLang: 'es' });
const shadowBlade = gameCandidates.find((c) => c.term === 'Shadow Blade');
assert(Boolean(shadowBlade) && shadowBlade.tagged === true, 'single-occurrence semantic <color=...> term surfaces and is marked tagged');
const hp = gameCandidates.find((c) => c.term === 'HP');
assert(Boolean(hp) && hp.tagged === true, '2-letter ALL-CAPS tagged game term (HP) surfaces');
const settings = gameCandidates.find((c) => c.term === 'Settings');
assert(Boolean(settings) && settings.tagged === true && settings.count === 2, 'single-word <b>Settings</b> qualifies at 2 hits when tagged');
assert(!gameCandidates.some((c) => /presscontinue/i.test(c.term)), '<br/> separates words instead of fusing into PressContinue');
assert(
    gameCandidates.findIndex((c) => c.term === 'Shadow Blade') >= 0 &&
        gameCandidates.findIndex((c) => c.term === 'Shadow Blade') < 3,
    'inline-tagged semantic term is boosted near the top'
);

const hiddenSupersetPairs = [
    { source: 'Open the magic portal.', target: 'Abre el portal mágico.' },
    { source: 'Close the magic portal.', target: 'Cierra el portal mágico.' },
    { source: 'Enter the portal.', target: 'Entra en el portal.' }
];
const withoutHidden = extractTermCandidates(hiddenSupersetPairs, {
    sourceLang: 'en',
    targetLang: 'es',
    hiddenTerms: ['magic portal']
});
assert(
    withoutHidden.some((c) => c.term.toLowerCase() === 'portal'),
    'hiding a longer phrase does not suppress its unhidden sub-term'
);

console.log(`\ntermExtract: ${failed === 0 ? 'ok' : `${failed} failed`}`);
if (failed) process.exit(1);
