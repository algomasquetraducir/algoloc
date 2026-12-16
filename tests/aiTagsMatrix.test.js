// Automated AI + tags preservation, batch prompt/parser, and retry guidance tests.

import { maskInlineTokens } from '../src/core/ai/placeholders.js';
import {
    validateAiCandidate,
    stripOuterCodeFence,
    buildValidationRetryHint
} from '../src/core/ai/aiValidate.js';
import {
    buildTranslationPrompt,
    buildBatchTranslationPrompt
} from '../src/core/ai/promptBuilder.js';
import { parseBatchTranslationResponse } from '../src/core/ai/segmentTranslate.js';
import {
    HTML_TAG_PROFILE,
    PO_TAG_PROFILE,
    XLIFF_TAG_PROFILE,
    OFFICE_TAG_PROFILE,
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
        retryPrompt.messages[1].content.includes(`CORRECTION_REQUIRED: ${hint}`),
        'retry prompt includes CORRECTION_REQUIRED guidance'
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

console.log(`\n${passed}/${passed + failed} passed${failed ? `, ${failed} failed` : ''}\n`);
if (failed > 0) process.exit(1);
