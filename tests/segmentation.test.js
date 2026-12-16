// tests/segmentation.test.js
import {
    segmentBlock,
    applySentenceSegmentation,
    normalizeBlockSegments,
    joinSegmentOriginals,
    joinSegmentTranslations,
    joinSegmentTranslationsForExport,
    getSubSegmentAt,
    resolveTmInsertText,
    extractJoinSuffix,
    extractDisplayJoinSuffix,
    isColonLabelSource,
} from '../src/core/segmentation.js';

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

function assertRoundTrip(text, lang, name) {
    const segments = segmentBlock(text, lang);
    const joined = joinSegmentOriginals(segments);
    assertEqual(joined, text, `${name}: round-trip join`);
}

console.log('\n── segmentation.test.js ──\n');

console.log('segmentBlock — split counts');
{
    assertEqual(segmentBlock('Hello.', 'en').length, 1, 'single sentence');
    assertEqual(segmentBlock('Hello. World!', 'en').length, 2, 'two sentences (en)');
    assertEqual(segmentBlock('Hola. ¿Cómo estás?', 'es').length, 2, 'two sentences (es)');
    assertEqual(segmentBlock('', 'en').length, 1, 'empty string yields one segment');
    assertEqual(segmentBlock('No period', 'en').length, 1, 'text without terminal punctuation');
    assertEqual(segmentBlock('  spaced  ', 'en').length, 1, 'preserves surrounding whitespace');
}

console.log('\nsegmentBlock — round-trip (lossless join)');
{
    const cases = [
        ['', 'en', 'empty'],
        ['Hello.', 'en', 'single'],
        ['Hello. World!', 'en', 'multi en'],
        ['Dr. Smith went home. He was tired.', 'en', 'abbreviation'],
        ['Hola. ¿Cómo estás? Bien.', 'es', 'multi es'],
        ['Line one.\nLine two.', 'en', 'newline between sentences'],
        ['{var} stays. Second sentence!', 'en', 'inline variable'],
    ];
    for (const [text, lang, label] of cases) {
        assertRoundTrip(text, lang, label);
    }
}

console.log('\nsegmentBlock — segment shape');
{
    const segments = segmentBlock('One. Two.', 'en');
    assert(segments.length === 2, 'shape: two segments');
    assert(typeof segments[0].original === 'string', 'shape: original string');
    assert(segments[0].translation === '', 'shape: empty default translation');
    assert(typeof segments[0].wordCountOriginal === 'number', 'shape: wordCountOriginal number');
    assert(segments[0].isTranslated === false, 'shape: isTranslated false when empty');
}

console.log('\nnormalizeBlockSegments — block-level split');
{
    const block = {
        msgid: 'First sentence. Second sentence.',
        msgstr: 'Primera oración. Segunda oración.',
        isHeader: false
    };
    normalizeBlockSegments(block, 'en-US', 'es-ES');
    assertEqual(block.sentenceSegments.length, 2, 'block: two source sentences');
    assertEqual(joinSegmentOriginals(block.sentenceSegments), block.msgid, 'block: source round-trip');
    assertEqual(
        joinSegmentTranslations(block.sentenceSegments),
        block.msgstr,
        'block: target round-trip'
    );
}

console.log('\nnormalizeBlockSegments — source-authoritative when target splits more');
{
    const block = {
        msgid: 'Start <g>bold</g> end.',
        msgstr: 'Start <g>fett</g> end. Extra QA sentence.',
        isHeader: false
    };
    normalizeBlockSegments(block, 'en-US', 'de-DE');
    assertEqual(block.sentenceSegments.length, 1, 'segment count follows source only');
    assertEqual(joinSegmentOriginals(block.sentenceSegments), block.msgid, 'source round-trip');
    assertEqual(joinSegmentTranslations(block.sentenceSegments), block.msgstr, 'target round-trip after merge');
}

console.log('\njoinSegmentTranslationsForExport — empty sub-segment uses source');
{
    const joined = joinSegmentTranslationsForExport([
        { original: '<b>Hello</b> world.', translation: '<b>Hello</b> world. QA', joinSuffix: '' },
        { original: ' Second.', translation: '', joinSuffix: '' }
    ]);
    assert(joined.includes('QA'), 'edited first sub-segment preserved');
    assert(joined.includes('Second.'), 'empty sub-segment falls back to source');
}

console.log('\nnormalizeBlockSegments — skips headers');
{
    const header = { msgid: '', msgstr: 'Content-Type: text/plain\n', isHeader: true, sentenceSegments: [{ original: '', translation: 'Content-Type: text/plain\n' }] };
    const before = JSON.stringify(header.sentenceSegments);
    normalizeBlockSegments(header, 'en-US', 'es-ES');
    assertEqual(JSON.stringify(header.sentenceSegments), before, 'header unchanged');
}

console.log('\napplySentenceSegmentation — batch');
{
    const blocks = [
        { msgid: 'Alpha. Beta.', msgstr: '', isHeader: false },
        { msgid: '', msgstr: 'header', isHeader: true, sentenceSegments: [{ original: '', translation: 'header' }] },
        { msgid: 'Only one', msgstr: 'Solo uno', isHeader: false }
    ];
    applySentenceSegmentation(blocks, { sourceLang: 'en-US', targetLang: 'es-ES' });
    assertEqual(blocks[0].sentenceSegments.length, 2, 'batch: first block split');
    assertEqual(blocks[1].sentenceSegments.length, 1, 'batch: header kept as one');
    assertEqual(blocks[2].sentenceSegments.length, 1, 'batch: single-sentence block');
}

console.log('\nsegmentBlock — colon label splits');
{
    const es = segmentBlock('Duración de la ponencia: 35 minutos + 5 minutos para preguntas.', 'es-ES');
    assertEqual(es.length, 2, 'ES colon: two segments');
    assertEqual(es[0].original, 'Duración de la ponencia:', 'ES colon: label without trailing space');
    assertEqual(es[0].joinSuffix, ' ', 'ES colon: join suffix metadata');
    assertEqual(es[1].original, '35 minutos + 5 minutos para preguntas.', 'ES colon: value');
    assertRoundTrip('Duración de la ponencia: 35 minutos + 5 minutos para preguntas.', 'es-ES', 'ES colon');

    const esBold = segmentBlock('<b>Duración de la ponencia: </b>35 minutos + 5 minutos para preguntas.', 'es-ES');
    assertEqual(esBold.length, 2, 'ES colon with bold label: two segments');
    assertEqual(esBold[0].original, '<b>Duración de la ponencia: </b>', 'ES colon with bold: label keeps inside space');
    assertEqual(esBold[0].joinSuffix, undefined, 'ES colon with bold: no outside join suffix');
    assertEqual(esBold[1].original, '35 minutos + 5 minutos para preguntas.', 'ES colon with bold: value plain');
    assertRoundTrip('<b>Duración de la ponencia: </b>35 minutos + 5 minutos para preguntas.', 'es-ES', 'ES colon bold');

    const esBoldOutside = segmentBlock('<b>Correo electrónico:</b> pablo@example.com', 'es-ES');
    assertEqual(esBoldOutside.length, 2, 'ES colon close-before-space: two segments');
    assertEqual(esBoldOutside[0].original, '<b>Correo electrónico:</b>', 'ES colon: label without trailing space');
    assertEqual(esBoldOutside[0].joinSuffix, ' ', 'ES colon: separator in metadata');
    assertEqual(esBoldOutside[1].original, 'pablo@example.com', 'ES colon: email value');

    const en = segmentBlock('Duration: 35 minutes + 5 minutes for questions.', 'en-US');
    assertEqual(en.length, 2, 'EN colon: two segments');

    const fr = segmentBlock('Durée : 35 minutes', 'fr-FR');
    assertEqual(fr.length, 2, 'FR colon: two segments');
    assertEqual(fr[0].original, 'Durée :', 'FR colon: label without trailing space');
    assertEqual(fr[0].joinSuffix, ' ', 'FR colon: join suffix metadata');

    const de = segmentBlock('Dauer: 35 Minuten', 'de-DE');
    assertEqual(de.length, 2, 'DE colon: two segments');

    assertEqual(segmentBlock('10:30', 'en').length, 1, 'time: no colon split');
    assertEqual(segmentBlock('http://example.com', 'en').length, 1, 'url: no colon split');
    assertEqual(segmentBlock('Note: First. Second.', 'en').length, 2, 'Note: period split only');
}

console.log('\nsegmentBlock — sentence join suffix detached');
{
    const segs = segmentBlock('First sentence. Second sentence.', 'en');
    assertEqual(segs[0].original, 'First sentence.', 'sentence: no trailing space in original');
    assertEqual(segs[0].joinSuffix, ' ', 'sentence: join suffix metadata');
    assertRoundTrip('First sentence. Second sentence.', 'en', 'sentence pair');
}

console.log('\nnormalizeBlockSegments — target join suffix detached (bilingual PO)');
{
    const blocks = [{
        msgid: 'Burn it all! Bring the humans to their knees!',
        msgstr: '¡Arrasadlo todo! ¡Poned a los humanos de rodillas!'
    }];
    applySentenceSegmentation(blocks, { sourceLang: 'en', targetLang: 'es' });
    assertEqual(blocks[0].sentenceSegments[0].original, 'Burn it all!', 'EN: no trailing space in source sub-seg');
    assertEqual(blocks[0].sentenceSegments[0].translation, '¡Arrasadlo todo!', 'ES: no trailing space in target sub-seg');
    assertEqual(
        joinSegmentTranslations(blocks[0].sentenceSegments),
        blocks[0].msgstr,
        'ES target round-trip after join'
    );
    const course = [{
        msgid: 'Right on time to try the new course. Show us your <color=cyan>Cloudstep</color> technique! Jump, hit, jump!',
        msgstr: 'Llegas justo a tiempo para probar el nuevo circuito. ¡Muéstranos tu técnica del <color=cyan>Paso de Nube</color>! ¡Salta, golpea y vuelve a saltar!'
    }];
    applySentenceSegmentation(course, { sourceLang: 'en', targetLang: 'es' });
    assertEqual(
        course[0].sentenceSegments[0].translation,
        'Llegas justo a tiempo para probar el nuevo circuito.',
        'ES course: first sub-seg without trailing space'
    );
    assertEqual(
        joinSegmentTranslations(course[0].sentenceSegments),
        course[0].msgstr,
        'ES course: full target round-trip'
    );
}

console.log('\ngetSubSegmentAt — TM target slice');
{
    const full = 'Duración: 35 minutos + 5 minutos para preguntas.';
    assertEqual(getSubSegmentAt(full, 0, 'es-ES'), 'Duración:', 'TM slice: label part without suffix');
    assertEqual(getSubSegmentAt(full, 1, 'es-ES'), '35 minutos + 5 minutos para preguntas.', 'TM slice: value part');
    assertEqual(getSubSegmentAt('Single sentence.', 0, 'en'), 'Single sentence.', 'TM slice: single segment');
}

console.log('\nresolveTmInsertText');
{
    const blockSource = 'Duración de la ponencia: 35 minutos + 5 minutos para preguntas.';
    const tmTarget = 'Talk duration: 35 minutes + 5 minutes for questions.';
    assertEqual(
        resolveTmInsertText({
            tmSource: '35 minutos + 5 minutos para preguntas.',
            tmTarget: '35 minutes + 5 minutes for questions.',
            activeSourcePlain: '35 minutos + 5 minutos para preguntas.'
        }),
        '35 minutes + 5 minutes for questions.',
        'sub-segment TU inserts whole target'
    );
    assertEqual(
        resolveTmInsertText({
            tmSource: blockSource,
            tmTarget,
            activeSourcePlain: '35 minutos + 5 minutos para preguntas.',
            blockSource,
            sentenceIndex: 1,
            targetLang: 'en'
        }),
        '35 minutes + 5 minutes for questions.',
        'full TU slices to active sub-part'
    );
    assertEqual(
        resolveTmInsertText({
            tmSource: 'Duración de la ponencia: ',
            tmTarget: 'Talk duration: ',
            activeSourcePlain: 'Duración de la ponencia:',
            joinSuffix: ' '
        }),
        'Talk duration:',
        'join suffix strips trailing space from TM insert'
    );
}

console.log('\nextractJoinSuffix');
{
    assertEqual(extractJoinSuffix('Hello. '), ' ', 'single trailing space');
    assertEqual(extractJoinSuffix('Hello.  '), '  ', 'double trailing space');
    assertEqual(extractJoinSuffix('Done.'), '', 'no trailing space');
}

console.log('\nextractDisplayJoinSuffix — hidden metadata');
{
    assertEqual(extractDisplayJoinSuffix('Hello. '), '', 'never shown in UI');
    assertEqual(extractJoinSuffix('<b>Teléfono:</b> '), ' ', 'export suffix unchanged');
    assert(isColonLabelSource('<b>Teléfono:</b>', ' '), 'colon label with detached suffix');
}

console.log('\njoinSegmentTranslations — appends join suffix');
{
    assertEqual(
        joinSegmentTranslations([
            { original: 'Hello.', translation: 'Hola.', joinSuffix: ' ' },
            { original: 'World!', translation: 'Mundo!' }
        ]),
        'Hola. Mundo!',
        'metadata suffix appended when target omits it'
    );
    assertEqual(
        joinSegmentTranslations([
            { original: 'Hello. ', translation: 'Hola.' },
            { original: 'World!', translation: 'Mundo!' }
        ]),
        'Hola. Mundo!',
        'legacy original suffix still works'
    );
}

console.log('\ncoalesce — game color tags after sentence split');
{
    const blocks = [{
        msgid: "<color=red>BARMA'THAZËL!</color>",
        msgstr: "¡<color=red>BARMA'THAZËL</color>!"
    }];
    applySentenceSegmentation(blocks, { sourceLang: 'en', targetLang: 'es' });
    assertEqual(blocks[0].sentenceSegments.length, 1, 'color tag TU stays one segment');
    assertEqual(
        joinSegmentOriginals(blocks[0].sentenceSegments),
        "<color=red>BARMA'THAZËL!</color>",
        'source round-trip'
    );
    assertEqual(
        joinSegmentTranslations(blocks[0].sentenceSegments),
        "¡<color=red>BARMA'THAZËL</color>!",
        'target round-trip'
    );
    assert(blocks[0].sentenceSegments[0].isTranslated, 'segment counts as translated');
}

console.log(`\n${'─'.repeat(40)}`);
console.log(`Segmentation tests: ${passed}/${total} passed${failed ? `, ${failed} FAILED` : ''}`);

if (failed > 0) {
    process.exit(1);
}
