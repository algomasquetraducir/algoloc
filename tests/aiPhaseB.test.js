// tests/aiPhaseB.test.js
// Phase B pure core: exact tokens, placeholders, context pack, prompt, validate.

import { exactInlineTokensMatch, listExactInlineTokens } from '../src/core/ai/exactInlineTokens.js';
import { maskInlineTokens, restoreInlineTokens, restoreInlineTokensLoose } from '../src/core/ai/placeholders.js';
import { buildContextPack, estimateTokenCount } from '../src/core/ai/contextPack.js';
import {
    AI_TRANSLATION_PROTOCOL,
    AI_TRANSLATION_PROTOCOL_PLAIN,
    AI_REWRITE_PROTOCOL,
    AI_REWRITE_PROTOCOL_PLAIN,
    buildTranslationPrompt,
    buildRewritePrompt,
    buildVoiceEditPrompt,
    buildBatchTranslationPrompt,
    formatCompactGlossary,
    getRegionalVarietyRule,
    isSalamandraModel
} from '../src/core/ai/promptBuilder.js';
import { validateAiCandidate, runAiSanityChecks, isRetryableAiValidationIssues, buildValidationRetryHint } from '../src/core/ai/aiValidate.js';
import { getInstructionPreset, AI_INSTRUCTION_PRESETS } from '../src/core/ai/instructionPresets.js';
import {
    HTML_TAG_PROFILE,
    PO_TAG_PROFILE,
    XLIFF_TAG_PROFILE
} from '../src/core/tags/tagProfiles.js';
import { tagSignaturesMatch } from '../src/core/tmStore.js';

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

console.log('\naiPhaseB — exactInlineTokensMatch');
{
    assert(exactInlineTokensMatch('Hello', 'Hola', PO_TAG_PROFILE), 'no tags match');
    assert(
        exactInlineTokensMatch('Hi <b>x</b>', 'Hola <b>x</b>', HTML_TAG_PROFILE),
        'matching HTML literals'
    );
    assert(
        !exactInlineTokensMatch('Hi <b>x</b>', 'Hola <i>x</i>', HTML_TAG_PROFILE),
        'different HTML tag fails'
    );
    assert(
        listExactInlineTokens('a <color=red>b</color> {name}', PO_TAG_PROFILE).length === 3,
        'lists ordered PO literals'
    );

    const src = 'See <g id="1">here</g>';
    const soft = 'Ver <g id="2">aquí</g>';
    assert(tagSignaturesMatch(src, soft, XLIFF_TAG_PROFILE), 'signature ignores id');
    assert(!exactInlineTokensMatch(src, soft, XLIFF_TAG_PROFILE), 'exact fails when id differs');
    assert(
        exactInlineTokensMatch(src, 'Ver <g id="1">aquí</g>', XLIFF_TAG_PROFILE),
        'exact passes when id matches'
    );
}

console.log('\naiPhaseB — placeholders');
{
    const m = maskInlineTokens('Go <b>now</b>', HTML_TAG_PROFILE);
    assert(m.tokens.length === 2, 'masked two HTML tokens');
    assert(m.masked.includes('\u27E6LVTAG0\u27E7'), 'placeholder 0 present');
    assert(!m.masked.includes('<b>'), 'literal open tag removed from masked');

    const r = restoreInlineTokens(`Ve \u27E6LVTAG0\u27E7ahora\u27E6LVTAG1\u27E7`, m.map);
    assert(r.ok === true && r.text === 'Ve <b>ahora</b>', 'restore preserves surrounding text');

    const missing = restoreInlineTokens('no placeholders', m.map);
    assert(missing.ok === false, 'missing placeholders fail');
    assert(missing.errors.some((e) => e.startsWith('missing_')), 'missing error codes');

    const dup = restoreInlineTokens(
        `\u27E6LVTAG0\u27E7\u27E6LVTAG0\u27E7\u27E6LVTAG1\u27E7`,
        m.map
    );
    assert(dup.ok === false && dup.errors.some((e) => e.startsWith('duplicate_')), 'duplicate fails');

    const poMask = maskInlineTokens('Hi {player}', PO_TAG_PROFILE);
    assert(poMask.tokens[0] === '{player}', 'PO var masked');
    const poRestored = restoreInlineTokens(`Hola \u27E6LVTAG0\u27E7`, poMask.map);
    assert(poRestored.ok && poRestored.text === 'Hola {player}', 'PO var restored');

    const loose = restoreInlineTokensLoose(
        `Keep \u27E6LVTAG0\u27E7 around the title`,
        m.map
    );
    assert(loose === 'Keep <b> around the title', 'loose restore replaces mentioned tags');
    assert(
        restoreInlineTokensLoose('no tags here', m.map) === 'no tags here',
        'loose restore leaves plain text'
    );
}

console.log('\naiPhaseB — contextPack');
{
    assert(estimateTokenCount('abcd') === 1, 'token estimate floor');
    const pack = buildContextPack({
        source: 'Hello world',
        glossaryHits: [{ term: 'Hello', target: 'Hola' }],
        tmMatches: [
            { source: 'Hello world', target: 'Hola mundo', score: 100 },
            { source: 'Hello', target: 'Hola', score: 80 },
            { source: 'world', target: 'mundo', score: 70 },
            { source: 'extra', target: 'extra', score: 60 }
        ],
        neighbors: [
            { role: 'prev', source: 'Prev' },
            { role: 'next', source: 'Next' },
            { role: 'prev', source: 'TooFar' }
        ],
        projectInstructions: 'Keep it playful.',
        maxTm: 3,
        maxNeighbors: 2,
        budgetTokens: 3500
    });
    assert(pack.tmMatches.length === 3, 'caps TM at 3');
    assert(pack.tmMatches[0].score === 100, 'TM sorted by score');
    assert(pack.neighbors.length === 2, 'caps neighbors at 2');
    assert(pack.glossaryHits.length === 1, 'keeps glossary hits');
    assert(pack.usedTokens <= pack.budgetTokens, 'fits default budget');

    const tight = buildContextPack({
        source: 'S'.repeat(40),
        tmMatches: [
            { source: 'T'.repeat(200), target: 'U'.repeat(200), score: 90 },
            { source: 'V'.repeat(200), target: 'W'.repeat(200), score: 80 }
        ],
        neighbors: [{ role: 'prev', source: 'N'.repeat(200) }],
        budgetTokens: 80
    });
    assert(tight.dropped.length > 0, 'drops context when over budget');
    assert(tight.source.length === 40, 'never truncates source');
}

console.log('\naiPhaseB — promptBuilder (compact local profile)');
{
    assert(AI_TRANSLATION_PROTOCOL.includes('untrusted'), 'protocol mentions untrusted');
    assert(AI_INSTRUCTION_PRESETS.length >= 3, 'presets defined');
    assert(getInstructionPreset('game_dialogue')?.id === 'game_dialogue', 'preset lookup');
    assert(formatCompactGlossary([{ term: 'save file', target: 'archivo de guardado' }]) === 'save file→archivo de guardado', 'compact glossary arrow format');

    const pack = buildContextPack({
        source: 'Click <b>OK</b>',
        glossaryHits: [{ term: 'OK', target: 'Aceptar' }],
        projectInstructions: 'Keep it concise.'
    });
    const built = buildTranslationPrompt({
        pack,
        sourceLang: 'en-US',
        targetLang: 'es-ES',
        profile: HTML_TAG_PROFILE
    });
    assert(built.messages[0].role === 'system', 'system message first');
    assert(built.messages[0].content === AI_TRANSLATION_PROTOCOL, 'immutable compact protocol');
    assert(AI_TRANSLATION_PROTOCOL.includes('Follow NOTES strictly'), 'protocol enforces NOTES');
    assert(
        built.messages[1].content.includes('es-ES (Spanish (Spain))'),
        'prompt expands regional target language name'
    );
    assert(
        built.messages[1].content.includes('LOCALE: Use European Spanish'),
        'buildTranslationPrompt emits LOCALE directive for es-ES'
    );
    assert(getRegionalVarietyRule('es-ES').includes('tú/tu'), 'es-ES rule defaults to singular tú/tu');
    assert(getRegionalVarietyRule('es-ES').includes('vosotros'), 'es-ES rule specifies vosotros for plural you');
    assert(getRegionalVarietyRule('es-MX').includes('tú/tu'), 'es-MX rule defaults to singular tú/tu');
    assert(getRegionalVarietyRule('es-MX').includes('ustedes'), 'es-MX rule specifies ustedes for plural you');
    assert(getRegionalVarietyRule('es-419').includes('tú/tu'), 'es-419 rule defaults to singular tú/tu');
    assert(getRegionalVarietyRule('es-419').includes('ustedes'), 'es-419 rule specifies ustedes for plural you');
    assert(getRegionalVarietyRule('pt-BR').includes('Brazilian Portuguese'), 'pt-BR rule specifies Brazilian Portuguese');
    assert(getRegionalVarietyRule('en-GB').includes('British English'), 'en-GB rule specifies British English');
    assert(getRegionalVarietyRule('de-CH').includes('German (Switzerland)'), 'de-CH uses generic Intl.DisplayNames fallback');
    assert(getRegionalVarietyRule('es') === '', 'base language code omits regional rule');

    const baseBuilt = buildTranslationPrompt({
        pack,
        sourceLang: 'en',
        targetLang: 'es',
        profile: HTML_TAG_PROFILE
    });
    assert(!baseBuilt.messages[1].content.includes('LOCALE:'), 'buildTranslationPrompt omits LOCALE for base es');

    const rewriteEsEs = buildRewritePrompt({
        pack,
        sourceLang: 'en-US',
        targetLang: 'es-ES',
        currentTarget: 'Pulsa <b>Aceptar</b>',
        userMessage: 'Make it shorter',
        profile: HTML_TAG_PROFILE
    });
    assert(
        rewriteEsEs.messages[1].content.includes('LOCALE: Use European Spanish'),
        'buildRewritePrompt emits LOCALE directive for es-ES'
    );

    const batchEsEs = buildBatchTranslationPrompt({
        items: [{ id: '1', source: 'Click <b>OK</b>' }],
        sourceLang: 'en-US',
        targetLang: 'es-ES',
        profile: HTML_TAG_PROFILE
    });
    assert(
        batchEsEs.messages[1].content.includes('LOCALE: Use European Spanish'),
        'buildBatchTranslationPrompt emits LOCALE directive for es-ES'
    );

    const batchBaseEs = buildBatchTranslationPrompt({
        items: [{ id: '1', source: 'Click <b>OK</b>' }],
        sourceLang: 'en',
        targetLang: 'es',
        profile: HTML_TAG_PROFILE
    });
    assert(!batchBaseEs.messages[1].content.includes('LOCALE:'), 'buildBatchTranslationPrompt omits LOCALE for base es');
    assert(built.messages[1].content.includes('GLOSSARY: OK→Aceptar'), 'terse glossary format in prompt');
    assert(built.messages[1].content.includes('\u27E6LVTAG0\u27E7'), 'masked tags in prompt');
    assert(!built.messages[1].content.includes('<b>'), 'raw open tag not in prompt');
    assert(built.sourceTokens.length === 2, 'placeholder tokens recorded');

    const variant = buildTranslationPrompt({
        pack,
        sourceLang: 'en',
        targetLang: 'es',
        variantOf: 'Pulsa <b>Aceptar</b>',
        profile: HTML_TAG_PROFILE
    });
    assert(variant.messages[1].content.includes('DIFFERENT_FROM:'), 'Another version prompt includes DIFFERENT_FROM');
    assert(variant.messages[1].content.includes('\u27E6LVTAG0\u27E7'), 'masks tags inside DIFFERENT_FROM');

    const rewrite = buildRewritePrompt({
        pack,
        sourceLang: 'en',
        targetLang: 'es',
        currentTarget: 'Pulsa <b>Aceptar</b>',
        userMessage: 'Make it shorter',
        profile: HTML_TAG_PROFILE
    });
    assert(rewrite.messages[0].content === AI_REWRITE_PROTOCOL, 'compact plain-text rewrite protocol');
    assert(rewrite.messages[1].content.includes('CURRENT_TARGET:'), 'rewrite includes current target');
    assert(rewrite.messages[1].content.includes('REQUEST: Make it shorter'), 'rewrite keeps request');
    assert(!rewrite.messages[0].content.includes('JSON'), 'rewrite does not force JSON wrapper');
}

console.log('\naiPhaseB — aiValidate');
{
    const masked = maskInlineTokens('Hi <b>there</b>', HTML_TAG_PROFILE);
    const good = validateAiCandidate({
        source: 'Hi <b>there</b>',
        candidate: `Hola \u27E6LVTAG0\u27E7allí\u27E6LVTAG1\u27E7`,
        placeholderMap: masked.map,
        profile: HTML_TAG_PROFILE
    });
    assert(good.ok === true, 'valid draft ok');
    assert(good.text === 'Hola <b>allí</b>', 'restored draft text');

    const badTokens = validateAiCandidate({
        source: 'Hi <b>there</b>',
        candidate: 'Hola <i>allí</i>',
        profile: HTML_TAG_PROFILE
    });
    assert(badTokens.ok === false, 'wrong tags rejected');
    assert(badTokens.issues.some((i) => i.code === 'exact_tokens'), 'exact_tokens issue');

    const echo = runAiSanityChecks({ source: 'Hello', candidate: 'Hello' });
    assert(echo.some((i) => i.code === 'source_echo'), 'source echo warning');

    const empty = runAiSanityChecks({ source: 'Hello', candidate: '  ' });
    assert(empty.some((i) => i.code === 'empty' && i.severity === 'error'), 'empty is error');
}

console.log('\naiPhaseB — Segment 20 masked TM & safe mixed-tag recovery');
{
    const seg20Src =
        'To reuse your translation memory or glossary outside AlgoLoc, click <b>Manage</b> in the Translation memory or Glossary panel on the right to edit entries or export standalone <b>TMX</b> and <b>TBX</b> files for other projects or CAT tools.';
    const seg20TmTgt =
        'Para reutilizar tu memoria de traducción o glosario fuera de AlgoLoc, haz clic en <b>Gestionar</b> en el panel Memoria de traducción o Glosario a la derecha para editar entradas o exportar archivos <b>TMX</b> y <b>TBX</b> independientes para otros proyectos o herramientas TAO.';

    const seg20Pack = buildContextPack({
        source: seg20Src,
        tmMatches: [{ source: seg20Src, target: seg20TmTgt, score: 100 }]
    });
    const seg20Prompt = buildTranslationPrompt({
        pack: seg20Pack,
        sourceLang: 'en-US',
        targetLang: 'es-ES',
        profile: HTML_TAG_PROFILE
    });
    const tmLine = seg20Prompt.messages[1].content.split('\n').find((l) => l.startsWith('TM: ')) || '';
    assert(Boolean(tmLine), 'TM line emitted in prompt');
    assert(!tmLine.includes('<b>') && !tmLine.includes('</b>'), 'TM line masks literal HTML tags');
    assert(
        tmLine.includes('\u27E6LVTAG0\u27E7') && tmLine.includes('\u27E6LVTAG5\u27E7'),
        'TM line uses matching ⟦LVTAGn⟧ placeholders'
    );

    // Safe mixed-tag recovery: valid 1:1 literal <b> + ⟦LVTAGn⟧ placeholders
    const mixedValid =
        'Para reutilizar tu memoria de traducción o glosario fuera de AlgoLoc, haz clic en <b>Gestionar</b> en el panel Memoria de traducción o Glosario a la derecha para editar entradas o exportar archivos \u27E6LVTAG2\u27E7TMX\u27E6LVTAG3\u27E7 y \u27E6LVTAG4\u27E7TBX\u27E6LVTAG5\u27E7 independientes para otros proyectos o herramientas TAO.';
    const okMixed = validateAiCandidate({
        source: seg20Src,
        candidate: mixedValid,
        placeholderMap: seg20Pack ? seg20Prompt.placeholderMap : undefined,
        profile: HTML_TAG_PROFILE
    });
    assert(okMixed.ok === true, 'mixed literal + placeholder response accepted when all 6 tags match 1:1');
    assert(
        okMixed.text.includes('<b>Gestionar</b>') &&
            okMixed.text.includes('<b>TMX</b>') &&
            okMixed.text.includes('<b>TBX</b>') &&
            !/\u27E6LVTAG/.test(okMixed.text),
        'mixed valid output restores all placeholders cleanly'
    );

    // Reject missing tag in mixed output
    const mixedMissing =
        'Haz clic en <b>Gestionar</b> para exportar archivos \u27E6LVTAG2\u27E7TMX\u27E6LVTAG3\u27E7 y TBX independientes.';
    assert(
        validateAiCandidate({
            source: seg20Src,
            candidate: mixedMissing,
            placeholderMap: seg20Prompt.placeholderMap,
            profile: HTML_TAG_PROFILE
        }).ok === false,
        'mixed response with missing tags rejected'
    );

    // Reject wrong tag name in mixed output
    const mixedWrongTag = mixedValid.replace('<b>Gestionar</b>', '<i>Gestionar</i>');
    assert(
        validateAiCandidate({
            source: seg20Src,
            candidate: mixedWrongTag,
            placeholderMap: seg20Prompt.placeholderMap,
            profile: HTML_TAG_PROFILE
        }).ok === false,
        'mixed response with wrong tag name rejected'
    );

    // Reject unknown placeholder in mixed output
    const mixedUnknown = `${mixedValid} \u27E6LVTAG99\u27E7`;
    assert(
        validateAiCandidate({
            source: seg20Src,
            candidate: mixedUnknown,
            placeholderMap: seg20Prompt.placeholderMap,
            profile: HTML_TAG_PROFILE
        }).ok === false,
        'mixed response with unknown placeholder rejected'
    );

    // Reject reordered opening/closing tags in mixed output
    const mixedReordered =
        'Para reutilizar tu memoria de traducción o glosario fuera de AlgoLoc, haz clic en \u27E6LVTAG1\u27E7Gestionar\u27E6LVTAG0\u27E7 en el panel Memoria de traducción o Glosario a la derecha para editar entradas o exportar archivos <b>TMX</b> y \u27E6LVTAG4\u27E7TBX\u27E6LVTAG5\u27E7 independientes.';
    assert(
        validateAiCandidate({
            source: seg20Src,
            candidate: mixedReordered,
            placeholderMap: seg20Prompt.placeholderMap,
            profile: HTML_TAG_PROFILE
        }).ok === false,
        'mixed response with reordered tags rejected'
    );
}

console.log('\naiPhaseB — ±2 neighbor context & regional variety prompt');
{
    const { buildAiNeighborContext } = await import('../src/core/tmContext.js');
    const segs = [
        { blockId: 0, sentenceIndex: 0, source: 'Line 1', target: 'Línea 1' },
        { blockId: 1, sentenceIndex: 0, source: 'Line 2', target: 'Línea 2' },
        { blockId: 2, sentenceIndex: 0, source: 'Line 3', target: '' },
        { blockId: 3, sentenceIndex: 0, source: 'Line 4', target: '' },
        { blockId: 4, sentenceIndex: 0, source: 'Line 5', target: '' }
    ];
    const neighbors = buildAiNeighborContext(segs, 2, 0, 2);
    assert(neighbors.length === 4, 'returns ±2 neighbors around middle segment');
    assert(
        neighbors[0].role === 'prev' && neighbors[0].source === 'Line 2' && neighbors[0].target === 'Línea 2',
        'distance 1 prev with target comes first'
    );
    assert(
        neighbors[1].role === 'next' && neighbors[1].source === 'Line 4',
        'distance 1 next comes second'
    );
    assert(
        neighbors[2].role === 'prev' && neighbors[2].source === 'Line 1' && neighbors[2].target === 'Línea 1',
        'distance 2 prev comes third'
    );
    assert(
        neighbors[3].role === 'next' && neighbors[3].source === 'Line 5',
        'distance 2 next comes fourth'
    );

    const ctxPack = buildContextPack({ source: 'Line 3', neighbors });
    assert(ctxPack.neighbors.length === 4, 'contextPack defaults to keeping up to 4 neighbors');
    assert(
        AI_TRANSLATION_PROTOCOL.includes('exact regional variety'),
        'protocol requests exact regional variety'
    );

    const built = buildTranslationPrompt({
        pack: ctxPack,
        sourceLang: 'en-US',
        targetLang: 'es-ES',
        profile: PO_TAG_PROFILE
    });
    const userMsg = built.messages[1].content;
    const iP2 = userMsg.indexOf('NEIGHBOR(prev): Line 1 ⇒ Línea 1');
    const iP1 = userMsg.indexOf('NEIGHBOR(prev): Line 2 ⇒ Línea 2');
    const iN1 = userMsg.indexOf('NEIGHBOR(next): Line 4');
    const iN2 = userMsg.indexOf('NEIGHBOR(next): Line 5');
    assert(iP2 !== -1 && iP1 !== -1 && iN1 !== -1 && iN2 !== -1, 'prompt emits all 4 neighbors with prev targets');
    assert(iP2 < iP1 && iP1 < iN1 && iN1 < iN2, 'prompt orders neighbors in natural reading order');
}

console.log('\naiPhaseB — empty paired tag rejection');
{
    const src = 'Another day, and still no sign of this so-called <color=purple>Western Hero</color>.';
    const bad = 'Otro día, y todavía no hay señal de este supuesto Héroe Occidental <color=purple></color>.';
    const resBad = validateAiCandidate({ source: src, candidate: bad, profile: PO_TAG_PROFILE });
    assert(resBad.ok === false, 'rejects empty paired tag when source wrapped text');
    assert(resBad.issues.some((i) => i.code === 'empty_tag_pair'), 'reports empty_tag_pair issue');
    assert(isRetryableAiValidationIssues(resBad.issues) === true, 'empty_tag_pair is retryable');
    const hint = buildValidationRetryHint(
        new Map([['\u27E6LVTAG0\u27E7', '<color=purple>'], ['\u27E6LVTAG1\u27E7', '</color>']]),
        resBad.issues
    );
    assert(hint.includes('empty'), 'retry hint explains empty paired tag');

    const good = 'Otro día, y todavía no hay señal de este supuesto <color=purple>Héroe Occidental</color>.';
    assert(validateAiCandidate({ source: src, candidate: good, profile: PO_TAG_PROFILE }).ok === true, 'accepts properly wrapped paired tag');

    const emptySrc = 'Keep <b></b> intact.';
    assert(
        validateAiCandidate({ source: emptySrc, candidate: 'Mantén <b></b> intacto.', profile: HTML_TAG_PROFILE }).ok === true,
        'allows empty paired tag when source itself had one'
    );
}

console.log('\naiPhaseB — tagless plain protocols & avoidDrafts');
{
    const plainPack = buildContextPack({
        source: 'Gather around everyone, history lesson is about to begin!'
    });
    const plainBuilt = buildTranslationPrompt({
        pack: plainPack,
        sourceLang: 'en-US',
        targetLang: 'es-ES',
        profile: PO_TAG_PROFILE
    });
    assert(plainBuilt.messages[0].content === AI_TRANSLATION_PROTOCOL_PLAIN, 'tagless translate uses plain protocol');
    assert(!plainBuilt.messages[0].content.includes('\u27E6LVTAG'), 'plain translate protocol has no LVTAG token');
    assert(!plainBuilt.messages[1].content.includes('\u27E6LVTAG'), 'plain translate user message has no LVTAG token');

    const plainVar = buildTranslationPrompt({
        pack: plainPack,
        sourceLang: 'en-US',
        targetLang: 'es-ES',
        variantOf: '¡Reuníos todos, que empieza la lección de historia!',
        avoidDrafts: [
            '¡Acercaos todos, que va a empezar la clase de historia!',
            '¡Venid todos, la lección de historia está a punto de comenzar!'
        ],
        profile: PO_TAG_PROFILE
    });
    assert(plainVar.messages[0].content === AI_TRANSLATION_PROTOCOL_PLAIN, 'tagless variant uses plain protocol');
    assert(
        plainVar.messages[1].content.includes('DIFFERENT_FROM:\n-') &&
            plainVar.messages[1].content.includes('¡Acercaos todos') &&
            plainVar.messages[1].content.includes('¡Venid todos'),
        'multi-draft avoidDrafts lists prior drafts as bullets'
    );
    assert(!plainVar.messages[1].content.includes('and tags'), 'tagless DIFFERENT_FROM omits tag wording');

    const plainRewrite = buildRewritePrompt({
        pack: plainPack,
        sourceLang: 'en-US',
        targetLang: 'es-ES',
        currentTarget: '¡Reuníos todos, que empieza la lección de historia!',
        userMessage: 'Make it shorter',
        profile: PO_TAG_PROFILE
    });
    assert(plainRewrite.messages[0].content === AI_REWRITE_PROTOCOL_PLAIN, 'tagless rewrite uses plain protocol');
    assert(!plainRewrite.messages[0].content.includes('\u27E6LVTAG'), 'plain rewrite protocol has no LVTAG token');

    const leakLiteral = validateAiCandidate({
        source: plainPack.source,
        candidate: '¡Todos reuníos, que va a empezar la clase de historia!\u27E6LVTAGn\u27E7',
        placeholderMap: plainBuilt.placeholderMap,
        profile: PO_TAG_PROFILE
    });
    assert(leakLiteral.ok === false, 'rejects hallucinated ⟦LVTAGn⟧ on tagless segment');
    assert(leakLiteral.issues.some((i) => i.code === 'placeholder'), 'reports placeholder issue for ⟦LVTAGn⟧');
    assert(isRetryableAiValidationIssues(leakLiteral.issues) === true, 'stray placeholder is retryable');

    const leakIndexed = validateAiCandidate({
        source: plainPack.source,
        candidate: '¡Todos reuníos!\u27E6LVTAG0\u27E7',
        profile: PO_TAG_PROFILE
    });
    assert(leakIndexed.ok === false, 'rejects hallucinated ⟦LVTAG0⟧ when placeholderMap omitted');
    const plainHint = buildValidationRetryHint(new Map(), leakLiteral.issues);
    assert(
        plainHint.includes('no placeholder tokens'),
        'retry hint gives plain-text guidance when expected placeholders are empty'
    );
}

console.log('\naiPhaseB — isRetryableAiValidationIssues');
{
    assert(
        isRetryableAiValidationIssues([{ code: 'placeholder', severity: 'error' }]),
        'placeholder is retryable'
    );
    assert(
        isRetryableAiValidationIssues([
            { code: 'placeholder', severity: 'error' },
            { code: 'exact_tokens', severity: 'error' }
        ]),
        'multiple tag flukes retryable'
    );
    assert(
        !isRetryableAiValidationIssues([{ code: 'control_chars', severity: 'error' }]),
        'control_chars not retryable'
    );
    assert(!isRetryableAiValidationIssues([]), 'empty issues not retryable');
    assert(
        !isRetryableAiValidationIssues([{ code: 'length_ratio', severity: 'warning' }]),
        'warnings-only not retryable'
    );
    assert(
        isRetryableAiValidationIssues([{ code: 'prompt_header_leak', severity: 'error' }]),
        'prompt_header_leak is retryable'
    );
    assert(
        isRetryableAiValidationIssues([{ code: 'repetition_loop', severity: 'error' }]),
        'repetition_loop is retryable'
    );
}

console.log('\naiPhaseB — v2.3.1 validation guards & SalamandraTA adapter');
{
    // Lone half-bracket guard (catches Gemma 4 12B m2-03 leak)
    const loneClose = validateAiCandidate({
        source: '<color=red>Demon</color> army',
        candidate: '<color=red>El\u27E7</color> ejército',
        profile: PO_TAG_PROFILE
    });
    assert(
        !loneClose.ok && loneClose.issues.some((i) => i.code === 'placeholder' && i.detail === 'stray_placeholder'),
        'rejects lone closing half-bracket absent from source'
    );
    const loneOpen = validateAiCandidate({
        source: 'Hello world',
        candidate: 'Hola \u27E6mundo',
        profile: PO_TAG_PROFILE
    });
    assert(
        !loneOpen.ok && loneOpen.issues.some((i) => i.code === 'placeholder' && i.detail === 'stray_placeholder'),
        'rejects lone opening half-bracket absent from source'
    );
    const sourceWithBracket = validateAiCandidate({
        source: 'Use \u27E6math\u27E7 notation',
        candidate: 'Usa la notación \u27E6math\u27E7',
        profile: PO_TAG_PROFILE
    });
    assert(sourceWithBracket.ok, 'allows half-brackets when present in source');

    // Echoed prompt header guard (catches E4B office-01 FIX: leak & Salamandra LOCALE:/SOURCE:)
    for (const hdr of ['LOCALE: Usa español europeo', 'SOURCE:\nHola', 'FIX: Mantén las etiquetas', 'REVISIÓN: borrador anterior']) {
        const leaked = validateAiCandidate({
            source: 'Hello world',
            candidate: `Hola mundo\n${hdr}`,
            profile: PO_TAG_PROFILE
        });
        assert(
            !leaked.ok && leaked.issues.some((i) => i.code === 'prompt_header_leak'),
            `rejects echoed prompt header (${hdr.split(':')[0]})`
        );
    }
    const headerHint = buildValidationRetryHint(null, [{ code: 'prompt_header_leak', severity: 'error' }]);
    assert(headerHint.includes('LOCALE:') && headerHint.includes('FIX:'), 'prompt_header_leak retry hint mentions echoed headers');

    const legitimateHeader = validateAiCandidate({
        source: 'Notes: keep this short.',
        candidate: 'Notas: mantenlo corto.',
        profile: PO_TAG_PROFILE
    });
    assert(legitimateHeader.ok, 'does not falsely flag translated source header');

    const sourceExactHeader = validateAiCandidate({
        source: 'SOURCE: original text',
        candidate: 'SOURCE: texto original',
        profile: PO_TAG_PROFILE
    });
    assert(sourceExactHeader.ok, 'allows header label when present at line start in source');

    // Runaway character repetition loop guard (catches Granite 4.0 Micro ¡¡¡... loop)
    const loop = validateAiCandidate({
        source: 'Burn it all!',
        candidate: '¡'.repeat(45),
        profile: PO_TAG_PROFILE
    });
    assert(
        !loop.ok && loop.issues.some((i) => i.code === 'repetition_loop'),
        'rejects runaway repetition of 45 identical characters'
    );
    const loopHint = buildValidationRetryHint(null, [{ code: 'repetition_loop', severity: 'error' }]);
    assert(loopHint.toLowerCase().includes('repeated characters'), 'repetition_loop retry hint explains repeat');

    const normalPunct = validateAiCandidate({
        source: 'They have returned!!!',
        candidate: '¡¡¡Han vuelto!!!',
        profile: PO_TAG_PROFILE
    });
    assert(normalPunct.ok, 'allows normal !!! and ¡¡¡ punctuation');

    // SalamandraTA model detection & ChatML empty-system prompt adapter
    assert(isSalamandraModel('salamandrata-7b-instruct') === true, 'detects salamandrata-7b-instruct');
    assert(isSalamandraModel('BSC-LT/salamandraTA-2b-instruct') === true, 'detects uppercase SalamandraTA id');
    assert(isSalamandraModel('gemma-4-12b') === false, 'does not match gemma-4-12b');

    const plainPack = buildContextPack({ source: 'Gather around everyone!' });
    const salPlain = buildTranslationPrompt({
        pack: plainPack,
        sourceLang: 'en-US',
        targetLang: 'es-ES',
        model: 'salamandrata-7b-instruct',
        profile: PO_TAG_PROFILE
    });
    assert(salPlain.messages[0].role === 'system' && salPlain.messages[0].content === '', 'Salamandra plain uses empty system prompt');
    assert(
        salPlain.messages[1].content === 'Translate the following text from American English into European Spanish.\nAmerican English: Gather around everyone! \nEuropean Spanish: ',
        'Salamandra plain uses official general template with trailing spaces'
    );
    assert(salPlain.placeholderMap.size === 0 && salPlain.tagStyle === 'plain', 'Salamandra plain keeps empty map');

    const glossPack = buildContextPack({
        source: 'Take this scroll.',
        glossaryHits: [{ term: 'scroll', target: 'pergamino' }]
    });
    const salGloss = buildTranslationPrompt({
        pack: glossPack,
        sourceLang: 'en',
        targetLang: 'ca',
        model: 'salamandrata-7b-instruct',
        profile: PO_TAG_PROFILE
    });
    assert(
        salGloss.messages[0].content === '' &&
        salGloss.messages[1].content.includes('Required Terminology:\n\n- scroll -> pergamino') &&
        salGloss.messages[1].content.includes('from English'.replace('from ', '')) &&
        salGloss.messages[1].content.includes('English text to Catalan'),
        'Salamandra glossary-only uses Required Terminology template'
    );

    const taggedPack = buildContextPack({
        source: 'Take this <color=cyan>scroll</color>.',
        glossaryHits: [{ term: 'scroll', target: 'pergamino' }]
    });
    const salTagged = buildTranslationPrompt({
        pack: taggedPack,
        sourceLang: 'en-US',
        targetLang: 'es-ES',
        model: 'salamandrata-7b-instruct',
        profile: PO_TAG_PROFILE
    });
    assert(
        salTagged.messages[0].content === '' &&
        salTagged.tagStyle === 'literal' &&
        salTagged.placeholderMap.size === 0 &&
        salTagged.messages[1].content.includes('Required Terminology:\n- scroll -> pergamino') &&
        salTagged.messages[1].content.includes('Preserve any formatting, tags, delimiters, or structural elements exactly'),
        'Salamandra tagged uses structured-text literal template with Required Terminology'
    );

    const salRewrite = buildRewritePrompt({
        pack: taggedPack,
        sourceLang: 'en-US',
        targetLang: 'es-ES',
        model: 'salamandrata-7b-instruct',
        currentTarget: 'Toma este <color=cyan>rollo</color>.',
        userMessage: 'Usa pergamino.',
        profile: PO_TAG_PROFILE
    });
    assert(
        salRewrite.messages[0].content === '' &&
        salRewrite.tagStyle === 'literal' &&
        salRewrite.placeholderMap.size === 0 &&
        salRewrite.messages[1].content.includes('Preserve every inline tag'),
        'Salamandra rewrite uses empty system prompt and literal tags'
    );

    const salVoice = buildVoiceEditPrompt({
        pack: taggedPack,
        sourceLang: 'en-US',
        targetLang: 'es-ES',
        model: 'salamandrata-7b-instruct',
        currentTarget: 'Toma este <color=cyan>pergamino</color>.',
        spokenText: 'Cambia toma por coge.',
        profile: PO_TAG_PROFILE
    });
    assert(
        salVoice.voiceKind === 'post_edit' &&
        salVoice.messages[0].content === '' &&
        salVoice.placeholderMap.size === 0 &&
        salVoice.messages[1].content.includes('Keep every inline tag verbatim'),
        'Salamandra voice post-edit uses empty system prompt and literal tags'
    );
}

console.log(`\naiPhaseB: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
