// Automated AI + tags preservation, batch prompt/parser, and retry guidance tests.

import { maskInlineTokens } from '../src/core/ai/placeholders.js';
import {
    validateAiCandidate,
    stripOuterCodeFence,
    buildValidationRetryHint
} from '../src/core/ai/aiValidate.js';
import {
    buildTranslationPrompt,
    buildBatchTranslationPrompt,
    AI_TRANSLATION_PROTOCOL_LITERAL_TAGS,
    shouldUseLiteralTagsByDefault
} from '../src/core/ai/promptBuilder.js';
import { exactInlineTokensMatch } from '../src/core/ai/exactInlineTokens.js';
import { normalizePlaceholderTypos } from '../src/core/ai/placeholders.js';
import { parseBatchTranslationResponse } from '../src/core/ai/segmentTranslate.js';
import {
    HTML_TAG_PROFILE,
    PO_TAG_PROFILE,
    XLIFF_TAG_PROFILE,
    OFFICE_TAG_PROFILE,
    SPREADSHEET_TAG_PROFILE,
    getTagProfileForFormat
} from '../src/core/tags/tagProfiles.js';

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

console.log('\naiTagsMatrix — format profiles & placeholders');
{
    const cases = [
        {
            name: 'XLIFF <ph>',
            profile: XLIFF_TAG_PROFILE,
            source: 'Open your workspace and click <ph id="1"/> to invite a teammate.',
            buildDraft: () => 'Abre tu espacio de trabajo y haz clic en \u27E6LVTAG0\u27E7 para invitar.',
            expected: 'Abre tu espacio de trabajo y haz clic en <ph id="1"/> para invitar.'
        },
        {
            name: 'XLIFF <g> pair + <x>',
            profile: XLIFF_TAG_PROFILE,
            source: 'Choose <g id="1">Editor</g> or check updates <x id="1"/> anytime.',
            buildDraft: () => 'Elige \u27E6LVTAG0\u27E7Editor\u27E6LVTAG1\u27E7 o revisa \u27E6LVTAG2\u27E7.',
            expected: 'Elige <g id="1">Editor</g> o revisa <x id="1"/>.'
        },
        {
            name: 'PO game vars & tags',
            profile: PO_TAG_PROFILE,
            source: 'You need <b>{coins}</b> more coins for {item} ({percent}%).',
            buildDraft: () => 'Necesitas \u27E6LVTAG0\u27E7\u27E6LVTAG1\u27E7 monedas para \u27E6LVTAG3\u27E7 (\u27E6LVTAG4\u27E7%).',
            brokenDraft: 'Necesitas \u27E6LVTAG0\u27E7\u27E6LVTAG1\u27E7 monedas para \u27E6LVTAG3\u27E7.',
            expected: null
        },
        {
            name: 'HTML tags & links',
            profile: HTML_TAG_PROFILE,
            source: 'Read <b>the guide</b> at <a href="https://example.com">AlgoLoc</a>.',
            buildDraft: () => 'Lee \u27E6LVTAG0\u27E7la guía\u27E6LVTAG1\u27E7 en \u27E6LVTAG2\u27E7AlgoLoc\u27E6LVTAG3\u27E7.',
            expected: 'Lee <b>la guía</b> en <a href="https://example.com">AlgoLoc</a>.'
        },
        {
            name: 'DOCX formatting runs',
            profile: OFFICE_TAG_PROFILE,
            source: 'Check <b>bold</b> and <i>italic</i> terms.',
            buildDraft: () => 'Revisa los términos en \u27E6LVTAG0\u27E7negrita\u27E6LVTAG1\u27E7 y \u27E6LVTAG2\u27E7cursiva\u27E6LVTAG3\u27E7.',
            expected: 'Revisa los términos en <b>negrita</b> y <i>cursiva</i>.'
        }
    ];

    assert(getTagProfileForFormat('docx') === OFFICE_TAG_PROFILE, 'docx resolves OFFICE_TAG_PROFILE');

    for (const c of cases) {
        const masked = maskInlineTokens(c.source, c.profile);
        if (c.name === 'PO game vars & tags') {
            // Confirm PO profile masks <b>, {coins}, </b>, {item}, {percent} = 5 tokens
            assert(masked.tokens.length === 5, 'PO segment captures all 5 inline tokens');
            const validPo = validateAiCandidate({
                source: c.source,
                candidate: 'Necesitas \u27E6LVTAG0\u27E7\u27E6LVTAG1\u27E7\u27E6LVTAG2\u27E7 monedas para \u27E6LVTAG3\u27E7 (\u27E6LVTAG4\u27E7%).',
                placeholderMap: masked.map,
                profile: c.profile
            });
            assert(
                validPo.ok && validPo.text === 'Necesitas <b>{coins}</b> monedas para {item} ({percent}%).',
                'PO segment restores all 5 tokens intact'
            );
            const droppedPo = validateAiCandidate({
                source: c.source,
                candidate: c.brokenDraft,
                placeholderMap: masked.map,
                profile: c.profile
            });
            assert(droppedPo.ok === false, 'PO dropped placeholder is rejected');
        } else {
            const validated = validateAiCandidate({
                source: c.source,
                candidate: c.buildDraft(),
                placeholderMap: masked.map,
                profile: c.profile
            });
            assert(validated.ok && validated.text === c.expected, `${c.name} restores cleanly`);
        }
    }
}

console.log('\naiTagsMatrix — code fence unwrap & literal-tag acceptance');
{
    assert(
        stripOuterCodeFence('```\nHola mundo\n```') === 'Hola mundo',
        'stripOuterCodeFence removes bare markdown fence'
    );
    assert(
        stripOuterCodeFence('```xml\n<ph id="1"/> listo\n```') === '<ph id="1"/> listo',
        'stripOuterCodeFence removes tagged markdown fence'
    );

    const source = 'Contact <g id="1">support</g> now.';
    const masked = maskInlineTokens(source, XLIFF_TAG_PROFILE);

    const fencedMasked = validateAiCandidate({
        source,
        candidate: '```\nContacta con \u27E6LVTAG0\u27E7soporte\u27E6LVTAG1\u27E7 ahora.\n```',
        placeholderMap: masked.map,
        profile: XLIFF_TAG_PROFILE
    });
    assert(
        fencedMasked.ok && fencedMasked.text === 'Contacta con <g id="1">soporte</g> ahora.',
        'fenced candidate with masked placeholders passes and restores'
    );

    const unmaskedLiteral = validateAiCandidate({
        source,
        candidate: 'Contacta con <g id="1">soporte</g> ahora.',
        placeholderMap: masked.map,
        profile: XLIFF_TAG_PROFILE
    });
    assert(
        unmaskedLiteral.ok && unmaskedLiteral.text === 'Contacta con <g id="1">soporte</g> ahora.',
        'valid literal tags are accepted when model already restored them'
    );

    const brokenLiteral = validateAiCandidate({
        source,
        candidate: 'Contacta con soporte ahora.',
        placeholderMap: masked.map,
        profile: XLIFF_TAG_PROFILE
    });
    assert(!brokenLiteral.ok, 'dropped literal tags still fail validation');
}

console.log('\naiTagsMatrix — retry hint & batch pre-translation');
{
    const source = 'Click <ph id="1"/> and <g id="1">save</g>.';
    const masked = maskInlineTokens(source, XLIFF_TAG_PROFILE);
    const failed = validateAiCandidate({
        source,
        candidate: 'Haz clic para \u27E6LVTAG1\u27E7guardar\u27E6LVTAG2\u27E7.',
        placeholderMap: masked.map,
        profile: XLIFF_TAG_PROFILE
    });
    assert(!failed.ok, 'missing first placeholder fails validation');

    const hint = buildValidationRetryHint(masked.map, failed.issues);
    assert(
        hint.includes('\u27E6LVTAG0\u27E7') && hint.includes('\u27E6LVTAG2\u27E7'),
        'retry hint lists exact expected placeholders'
    );

    const retryPrompt = buildTranslationPrompt({
        pack: { source, neighbors: [], tmMatches: [], glossaryHits: [], projectInstructions: '', presetInstruction: '' },
        sourceLang: 'en-US',
        targetLang: 'es-ES',
        profile: XLIFF_TAG_PROFILE,
        retryHint: hint
    });
    assert(
        retryPrompt.messages[1].content.includes(`FIX: ${hint}`),
        'retry prompt includes compact FIX guidance'
    );

    const batch = buildBatchTranslationPrompt({
        items: [
            { id: '10', source: 'Save changes' },
            { id: '11', source: 'Contact <g id="1">support</g>.' }
        ],
        sourceLang: 'en-US',
        targetLang: 'es-ES',
        profile: XLIFF_TAG_PROFILE
    });
    assert(batch.maskedItems[0]?.sourceTokens.length === 0, 'batch item 10 has empty token list');
    assert(batch.maskedItems[1]?.sourceTokens.length === 2, 'batch item 11 masks both <g> tags independently');
    assert(
        batch.messages[1].content.includes('\u27E6LVTAG0\u27E7support\u27E6LVTAG1\u27E7'),
        'batch prompt masks tags inside ITEMS JSON'
    );

    const parsedObj = parseBatchTranslationResponse(
        '```json\n{"10": "Guardar cambios", "11": "Contacta con \u27E6LVTAG0\u27E7soporte\u27E6LVTAG1\u27E7."}\n```',
        ['10', '11']
    );
    assert(
        parsedObj?.get('10') === 'Guardar cambios' &&
            parsedObj?.get('11') === 'Contacta con \u27E6LVTAG0\u27E7soporte\u27E6LVTAG1\u27E7.',
        'parseBatchTranslationResponse parses fenced JSON object'
    );

    const parsedArr = parseBatchTranslationResponse('["Guardar", "Soporte"]', ['10', '11']);
    assert(
        parsedArr?.get('10') === 'Guardar' && parsedArr?.get('11') === 'Soporte',
        'parseBatchTranslationResponse supports matching JSON array fallback'
    );

    assert(parseBatchTranslationResponse('not json at all', ['10', '11']) === null, 'malformed batch returns null');
}

console.log('\naiTagsMatrix — Office 6-tag segment & literal-tag mode');
{
    assert(getTagProfileForFormat('epub') === HTML_TAG_PROFILE, 'epub resolves HTML_TAG_PROFILE');
    assert(getTagProfileForFormat('mqxlz') === XLIFF_TAG_PROFILE, 'mqxlz resolves XLIFF_TAG_PROFILE');

    const docxSeg3 = 'Formatting carries meaning in Word files, so pay attention to <b>bold</b>, <i>italic</i>, and <u>underlined</u> words as you shape each sentence.';
    assert(shouldUseLiteralTagsByDefault(OFFICE_TAG_PROFILE, ['<b>', '</b>']), 'office profile defaults to literal tags');
    assert(shouldUseLiteralTagsByDefault(SPREADSHEET_TAG_PROFILE, ['<b>', '</b>']), 'spreadsheet profile defaults to literal tags for pure Office tags');
    assert(!shouldUseLiteralTagsByDefault(SPREADSHEET_TAG_PROFILE, ['{gold}', '{hero}']), 'spreadsheet profile masks brace placeholders');
    assert(!shouldUseLiteralTagsByDefault(SPREADSHEET_TAG_PROFILE, ['<b>', '{gold}', '</b>']), 'spreadsheet profile masks mixed Office + placeholder segments');
    assert(!shouldUseLiteralTagsByDefault(SPREADSHEET_TAG_PROFILE, ['%1$s']), 'spreadsheet profile masks printf placeholders');
    assert(!shouldUseLiteralTagsByDefault(SPREADSHEET_TAG_PROFILE, ['<color=#ff0000>', '</color>']), 'spreadsheet profile masks non-Office angle tags');
    assert(!shouldUseLiteralTagsByDefault(SPREADSHEET_TAG_PROFILE, []), 'spreadsheet profile returns false for empty tokens');
    assert(!shouldUseLiteralTagsByDefault(HTML_TAG_PROFILE, ['<b>', '</b>']), 'html profile keeps masked default on attempt 1');
    assert(!shouldUseLiteralTagsByDefault(PO_TAG_PROFILE, ['{name}']), 'po profile keeps masked default on attempt 1');
    assert(!shouldUseLiteralTagsByDefault(XLIFF_TAG_PROFILE, ['<ph id="1"/>']), 'xliff profile keeps masked default on attempt 1');

    const builtOffice = buildTranslationPrompt({
        pack: { source: docxSeg3, neighbors: [], tmMatches: [], glossaryHits: [], projectInstructions: '', presetInstruction: '' },
        sourceLang: 'en-US',
        targetLang: 'es-ES',
        profile: OFFICE_TAG_PROFILE
    });
    assert(builtOffice.tagStyle === 'literal', 'DOCX Segment 3 prompt uses literal tagStyle');
    assert(builtOffice.messages[0].content === AI_TRANSLATION_PROTOCOL_LITERAL_TAGS, 'uses literal-tag system protocol');
    assert(builtOffice.placeholderMap.size === 0, 'literal-tag prompt carries empty placeholderMap');
    assert(builtOffice.messages[1].content.includes('<b>bold</b>, <i>italic</i>, and <u>underlined</u>'), 'literal tags appear directly in SOURCE');
    assert(!builtOffice.messages[1].content.includes('\u27E6LVTAG'), 'no LVTAG placeholders in Office literal prompt');

    const goodOrder = validateAiCandidate({
        source: docxSeg3,
        candidate: 'El formato aporta significado en Word, así que presta atención a las palabras en <b>negrita</b>, <i>cursiva</i> y <u>subrayadas</u> al redactar cada frase.',
        placeholderMap: builtOffice.placeholderMap,
        profile: OFFICE_TAG_PROFILE
    });
    assert(goodOrder.ok, 'DOCX 6-tag Spanish translation passes in original order');

    const goodReordered = validateAiCandidate({
        source: docxSeg3,
        candidate: 'El formato aporta significado en Word, así que cuida las palabras <u>subrayadas</u>, en <b>negrita</b> y en <i>cursiva</i> al redactar cada frase.',
        placeholderMap: builtOffice.placeholderMap,
        profile: OFFICE_TAG_PROFILE
    });
    assert(goodReordered.ok, 'DOCX 6-tag Spanish translation passes with valid reordered pairs');

    const mdConverted = validateAiCandidate({
        source: docxSeg3,
        candidate: 'El formato aporta significado, así que cuida **negrita**, *cursiva* y <u>subrayadas</u>.',
        placeholderMap: builtOffice.placeholderMap,
        profile: OFFICE_TAG_PROFILE
    });
    assert(!mdConverted.ok, 'Markdown ** conversion fails validation');

    const missingUnderline = validateAiCandidate({
        source: docxSeg3,
        candidate: 'El formato aporta significado: <b>negrita</b>, <i>cursiva</i> y subrayadas.',
        placeholderMap: builtOffice.placeholderMap,
        profile: OFFICE_TAG_PROFILE
    });
    assert(!missingUnderline.ok, 'dropped <u> pair fails validation');

    const emptyPair = validateAiCandidate({
        source: docxSeg3,
        candidate: 'El formato aporta significado: <b>negrita</b>, <i>cursiva</i> y <u></u> subrayadas.',
        placeholderMap: builtOffice.placeholderMap,
        profile: OFFICE_TAG_PROFILE
    });
    assert(!emptyPair.ok && emptyPair.issues.some((i) => i.code === 'empty_tag_pair'), 'empty <u></u> pair fails validation');

    const crossedNesting = validateAiCandidate({
        source: docxSeg3,
        candidate: 'El formato aporta significado: <b><i>negrita</b></i> y <u>subrayadas</u>.',
        placeholderMap: builtOffice.placeholderMap,
        profile: OFFICE_TAG_PROFILE
    });
    assert(!crossedNesting.ok, 'crossed nesting <b><i>...</b></i> fails validation');

    const strayToken = validateAiCandidate({
        source: docxSeg3,
        candidate: 'El formato: <b>negrita</b>, <i>cursiva</i> y <u>subrayadas</u> \u27E6LVTAG0\u27E7.',
        placeholderMap: builtOffice.placeholderMap,
        profile: OFFICE_TAG_PROFILE
    });
    assert(!strayToken.ok, 'stray LVTAG token in literal mode fails validation');
}

console.log('\naiTagsMatrix — placeholder typo normalization & cross-format reordering');
{
    const htmlSource = 'See <b>guide</b> and <i>tips</i>.';
    const htmlMasked = maskInlineTokens(htmlSource, HTML_TAG_PROFILE);
    const normalized = normalizePlaceholderTypos('Ver [[LVTAG0]]guía[LVTAG1] y \u27E6LVTAG 2\u27E7consejos\u27E6lvtag3\u27E7.', htmlMasked.map);
    assert(
        normalized === 'Ver \u27E6LVTAG0\u27E7guía\u27E6LVTAG1\u27E7 y \u27E6LVTAG2\u27E7consejos\u27E6LVTAG3\u27E7.',
        'normalizes double/single bracket, spacing, and casing typos for valid indices'
    );

    const typoValidated = validateAiCandidate({
        source: htmlSource,
        candidate: 'Ver [[LVTAG0]]guía[LVTAG1] y \u27E6LVTAG 2\u27E7consejos\u27E6lvtag3\u27E7.',
        placeholderMap: htmlMasked.map,
        profile: HTML_TAG_PROFILE
    });
    assert(typoValidated.ok && typoValidated.text === 'Ver <b>guía</b> y <i>consejos</i>.', 'typo-normalized HTML draft validates and restores');

    const unknownIdx = validateAiCandidate({
        source: htmlSource,
        candidate: 'Ver [[LVTAG0]]guía[[LVTAG1]] y [[LVTAG2]]consejos[[LVTAG9]].',
        placeholderMap: htmlMasked.map,
        profile: HTML_TAG_PROFILE
    });
    assert(!unknownIdx.ok, 'unknown placeholder index [[LVTAG9]] is still rejected');

    const strayOnTagless = validateAiCandidate({
        source: 'Plain text.',
        candidate: 'Texto plano \u27E6LVTAG0\u27E7.',
        profile: PO_TAG_PROFILE
    });
    assert(!strayOnTagless.ok, 'stray LVTAG on tagless segment is still rejected');

    // Cross-format reordering with exact multiset matching
    assert(exactInlineTokensMatch('You have {count} {item}', '{item}: {count}', PO_TAG_PROFILE), 'PO valid var reorder passes');
    assert(!exactInlineTokensMatch('You have {count} {item}', '{item}: {counts}', PO_TAG_PROFILE), 'PO mutated var fails');
    assert(exactInlineTokensMatch('Click <ph id="1"/> then <ph id="2"/>.', 'Primero <ph id="2"/> y luego <ph id="1"/>.', XLIFF_TAG_PROFILE), 'XLIFF valid ph reorder passes');
    assert(!exactInlineTokensMatch('Click <ph id="1"/> then <ph id="2"/>.', 'Primero <ph id="3"/> y luego <ph id="1"/>.', XLIFF_TAG_PROFILE), 'XLIFF mutated id fails');
    assert(exactInlineTokensMatch('See <b>guide</b> and <i>tips</i>.', 'Ver <i>consejos</i> y <b>guía</b>.', HTML_TAG_PROFILE), 'HTML valid pair reorder passes');

    // Literal-tag retry fallback for HTML / XLIFF
    const xliffSource = 'Open <g id="1">Settings</g> and press <ph id="2"/>.';
    const retryLiteral = buildTranslationPrompt({
        pack: { source: xliffSource, neighbors: [], tmMatches: [], glossaryHits: [], projectInstructions: '', presetInstruction: '' },
        sourceLang: 'en-US',
        targetLang: 'es-ES',
        profile: XLIFF_TAG_PROFILE,
        tagStyle: 'literal'
    });
    assert(retryLiteral.tagStyle === 'literal' && retryLiteral.messages[1].content.includes('<g id="1">Settings</g>'), 'retry fallback switches XLIFF to literal tags');
    const literalHint = buildValidationRetryHint(null, [{ code: 'exact_tokens', severity: 'error' }], {
        sourceTokens: retryLiteral.sourceTokens,
        tagStyle: 'literal'
    });
    assert(literalHint.includes('<g id="1">') && literalHint.includes('<ph id="2"/>'), 'literal retry hint lists exact source tags verbatim');

    // Lone half-bracket inside PO tagged output fails validation
    const loneBracketPo = validateAiCandidate({
        source: '<color=red>Demon</color> army and <color=cyan>scroll</color>.',
        candidate: '<color=red>El\u27E7</color> ejército y <color=cyan>pergamino\u27E7</color>.',
        profile: PO_TAG_PROFILE
    });
    assert(!loneBracketPo.ok && loneBracketPo.issues.some((i) => i.code === 'placeholder'), 'lone half-bracket inside valid tags is rejected');
}

console.log('\naiTagsMatrix — target-only custom game tags from Notes for AI');
{
    const genderNotes = 'For gendered player nouns in Spanish, use <startGender>@M...@F...@N...<endGender>.';
    const validGender = validateAiCandidate({
        source: 'Welcome, warrior!',
        candidate: '¡Te damos la bienvenida, <startGender>@Mguerrero@Fguerrera@Nguerrere<endGender>!',
        profile: PO_TAG_PROFILE,
        projectInstructions: genderNotes
    });
    assert(validGender.ok, 'target-only <startGender>...<endGender> passes when explicitly requested in Notes');

    const unrequestedGender = validateAiCandidate({
        source: 'Welcome, warrior!',
        candidate: '¡Te damos la bienvenida, <startGender>@Mguerrero@Fguerrera@Nguerrere<endGender>!',
        profile: PO_TAG_PROFILE
    });
    assert(!unrequestedGender.ok, 'unrequested <startGender>...<endGender> is rejected on normal segments');

    const unclosedGender = validateAiCandidate({
        source: 'Welcome, warrior!',
        candidate: '¡Bienvenido, <startGender>@Mguerrero@Fguerrera!',
        profile: PO_TAG_PROFILE,
        projectInstructions: genderNotes
    });
    assert(!unclosedGender.ok && unclosedGender.issues.some((i) => i.code === 'tag_integrity'), 'unclosed <startGender> is rejected');

    const reversedGender = validateAiCandidate({
        source: 'Welcome, warrior!',
        candidate: '¡Bienvenido, <endGender>@Mguerrero<startGender>!',
        profile: PO_TAG_PROFILE,
        projectInstructions: genderNotes
    });
    assert(!reversedGender.ok && reversedGender.issues.some((i) => i.code === 'tag_integrity'), 'reversed <endGender>...<startGender> is rejected');

    const emptyGender = validateAiCandidate({
        source: 'Welcome, warrior!',
        candidate: '¡Bienvenido, <startGender><endGender>!',
        profile: PO_TAG_PROFILE,
        projectInstructions: genderNotes
    });
    assert(!emptyGender.ok && emptyGender.issues.some((i) => i.code === 'empty_tag_pair'), 'empty <startGender><endGender> is rejected');

    const taggedSrcWithGender = validateAiCandidate({
        source: 'Welcome, <color=gold>{name}</color>!',
        candidate: '¡Hola, <color=gold>{name}</color> <startGender>@Mamigo@Famiga@Namigue<endGender>!',
        profile: PO_TAG_PROFILE,
        projectInstructions: genderNotes
    });
    assert(taggedSrcWithGender.ok, 'custom target-only tags coexist with required source tags');

    const droppedSrcWithGender = validateAiCandidate({
        source: 'Welcome, <color=gold>{name}</color>!',
        candidate: '¡Hola, <startGender>@Mamigo@Famiga@Namigue<endGender>!',
        profile: PO_TAG_PROFILE,
        projectInstructions: genderNotes
    });
    assert(!droppedSrcWithGender.ok, 'dropping source tag still fails even when Notes allow custom tags');

    const pairedCustomNotes = 'Wrap gender-neutral labels in <gender>...</gender>.';
    const validPairedCustom = validateAiCandidate({
        source: 'Ready!',
        candidate: '¡<gender>Listo/a</gender>!',
        profile: PO_TAG_PROFILE,
        projectInstructions: pairedCustomNotes
    });
    assert(validPairedCustom.ok, 'standard paired custom tag <gender>...</gender> from Notes passes');

    const negatedNotes = 'Never use <foo> or <bar>. Use <startGender> and <endGender>.';
    const rejectedNegated = validateAiCandidate({
        source: 'Hello',
        candidate: 'Hola <foo>',
        profile: PO_TAG_PROFILE,
        projectInstructions: negatedNotes
    });
    assert(!rejectedNegated.ok, 'negated tag in Notes ("Never use <foo>") stays rejected');

    const strayWithNotes = validateAiCandidate({
        source: 'Hello',
        candidate: 'Hola <startGender>@Ma@Fa<endGender> \u27E6LVTAG0\u27E7',
        profile: PO_TAG_PROFILE,
        projectInstructions: genderNotes
    });
    assert(!strayWithNotes.ok && strayWithNotes.issues.some((i) => i.code === 'placeholder'), 'stray LVTAG remains rejected even with Notes custom tags');
}

console.log(`\n${passed}/${passed + failed} passed${failed ? `, ${failed} failed` : ''}\n`);
if (failed > 0) process.exit(1);
