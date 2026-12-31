// Colon segmentation with inline format tags + label spacing helpers.
import { segmentBlock, joinSegmentOriginals } from '../src/core/segmentation.js';
import {
    getUniformOuterFormat,
    ensureLabelColonSpacing,
    isColonLabelSegment
} from '../src/core/inlineTokens.js';
import { OFFICE_TAG_PROFILE } from '../src/core/tags/tagProfiles.js';

let passed = 0;
let failed = 0;
let total = 0;

function assert(condition, name) {
    total++;
    if (condition) passed++; else failed++;
    console.log(`  ${condition ? '✓' : '✗'} ${name}`);
}

function assertEqual(actual, expected, name) {
    assert(actual === expected, `${name} (expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)})`);
}

function assertRoundTrip(text, lang, name) {
    const joined = joinSegmentOriginals(segmentBlock(text, lang));
    assertEqual(joined, text, `${name}: lossless join`);
}

console.log('\n── segmentationFormat.test.js ──\n');

console.log('colon + format — space inside bold before close');
{
    const input = '<b>Duración de la ponencia: </b>35 minutos + 5 minutos para preguntas.';
    const segs = segmentBlock(input, 'es-ES');
    assertEqual(segs.length, 2, 'two segments');
    assertEqual(segs[0].original, '<b>Duración de la ponencia: </b>', 'label keeps tags');
    assertEqual(segs[1].original, '35 minutos + 5 minutos para preguntas.', 'value plain');
    assertRoundTrip(input, 'es-ES', 'inside-bold space');
}

console.log('\ncolon + format — close tag before value space');
{
    const input = '<b>Correo electrónico:</b> pablo@example.com';
    const segs = segmentBlock(input, 'es-ES');
    assertEqual(segs.length, 2, 'two segments');
    assertEqual(segs[0].original, '<b>Correo electrónico:</b>', 'label without trailing separator');
    assertEqual(segs[0].joinSuffix, ' ', 'separator stored as metadata');
    assertEqual(segs[1].original, 'pablo@example.com', 'value');
    assertRoundTrip(input, 'es-ES', 'close-then-space');
}

console.log('\ncolon + format — space inside bold, value abuts close');
{
    const input = '<b>Correo electrónico: </b>pablo@example.com';
    const segs = segmentBlock(input, 'es-ES');
    assertEqual(segs.length, 2, 'two segments');
    assertEqual(segs[0].original, '<b>Correo electrónico: </b>', 'label');
    assertEqual(segs[1].original, 'pablo@example.com', 'value');
    assertRoundTrip(input, 'es-ES', 'space inside bold');
}

console.log('\nuniform format detection');
{
    assertEqual(getUniformOuterFormat('<b>ORADOR INVITADO</b>', OFFICE_TAG_PROFILE), 'b', 'full bold wrap');
    assertEqual(getUniformOuterFormat('<b>Duración de la ponencia: </b>', OFFICE_TAG_PROFILE), 'b', 'label inside space');
    assertEqual(
        getUniformOuterFormat('<b>Duración de la p</b><b>onencia:</b><b> </b>', OFFICE_TAG_PROFILE),
        'b',
        'fragmented office bold coalesced'
    );
    assertEqual(getUniformOuterFormat('<b>Correo electrónico:</b> ', OFFICE_TAG_PROFILE), 'b', 'label outside space');
    assert(isColonLabelSegment('<b>Duración de la ponencia: </b>'), 'colon label inside space');
    assert(isColonLabelSegment('<b>Correo electrónico:</b>', ' '), 'colon label outside space detached');
    assertEqual(
        getUniformOuterFormat('<b>Correo electrónico:</b> pablo@x.com', OFFICE_TAG_PROFILE),
        null,
        'mixed label+value not uniform'
    );
}

console.log('\nensureLabelColonSpacing');
{
    const sourceInside = '<b>Duración de la ponencia: </b>';
    assertEqual(
        ensureLabelColonSpacing(sourceInside, '<b>Duration of the talk:</b>', OFFICE_TAG_PROFILE),
        '<b>Duration of the talk: </b>',
        'adds space inside bold label'
    );

    const sourceOutside = '<b>Correo electrónico:</b>';
    assertEqual(
        ensureLabelColonSpacing(sourceOutside, '<b>Email:</b>', OFFICE_TAG_PROFILE, ' '),
        '<b>Email:</b>',
        'does not copy joinSuffix space into target'
    );

    const sourceOutsideInPlain = '<b>Correo electrónico:</b> ';
    assertEqual(
        ensureLabelColonSpacing(sourceOutsideInPlain, '<b>Email:</b>', OFFICE_TAG_PROFILE),
        '<b>Email:</b> ',
        'mirrors outside space that lives in sourcePlain'
    );

    // Workshop bug: <b>Teléfono:</b> + join space must not gain a trailing · after validate.
    assertEqual(
        ensureLabelColonSpacing('<b>Teléfono:</b>', '<b>sdscxcx dssds</b>', OFFICE_TAG_PROFILE, ' '),
        '<b>sdscxcx dssds</b>',
        'bold label with joinSuffix does not append trailing space'
    );

    const labelTarget = ensureLabelColonSpacing(sourceInside, '<b>Duration of the talk:</b>', OFFICE_TAG_PROFILE);
    assertEqual(labelTarget, '<b>Duration of the talk: </b>', 'label target spacing');
    assert(`${labelTarget}35 minutes.`.includes('talk: </b>35'), 'label+value join preserves boundary');
}

console.log('\npaired inline tags across sentence boundaries');
{
    const spanned = '<b>First sentence. Second sentence.</b>';
    const spannedSegs = segmentBlock(spanned, 'en');
    assertEqual(spannedSegs.length, 1, 'keeps balanced tag spanning two sentences together');
    assertRoundTrip(spanned, 'en', 'spanned bold');

    const separate = '<b>First sentence.</b> Second sentence. Third sentence.';
    const separateSegs = segmentBlock(separate, 'en');
    assertEqual(separateSegs.length, 2, 'still splits later sentence after closed tag');
    assert(!separateSegs.some((s) => (s.original.match(/<b>/g) || []).length !== (s.original.match(/<\/b>/g) || []).length), 'every split segment has balanced bold tags');
    assertRoundTrip(separate, 'en', 'separate bold');

    const unclosed = '<b>First sentence. Second sentence.';
    const unclosedSegs = segmentBlock(unclosed, 'en');
    assertEqual(unclosedSegs.length, 2, 'does not swallow unrelated sentences when closer is missing');
    assertRoundTrip(unclosed, 'en', 'unclosed bold');
}

console.log(`\n${'─'.repeat(40)}`);
console.log(`Segmentation format tests: ${passed}/${total} passed${failed ? `, ${failed} FAILED` : ''}`);

if (failed > 0) process.exit(1);
