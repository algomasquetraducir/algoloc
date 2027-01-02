// tests/linguisticQa.test.js
// Tests for opt-in Local AI Linguistic QA prompt construction, conservative parsing,
// tag-integrity validation of optional suggestions, scope selection, and cancellable queue.

import assert from 'node:assert/strict';
import {
    AI_LINGUISTIC_QA_PROTOCOL,
    buildLinguisticQaPrompt,
    parseLinguisticQaResponse,
    normalizeLinguisticQaCategory,
    selectLinguisticQaTargets,
    runLinguisticQaQueue
} from '../src/core/ai/linguisticQa.js';
import { getTagProfileForFormat } from '../src/core/tags/tagProfiles.js';

let passed = 0;
function test(name, fn) {
    return Promise.resolve()
        .then(fn)
        .then(() => {
            passed += 1;
            console.log(`  PASS  ${name}`);
        });
}

console.log('linguisticQa.test.js');

await test('prompt includes untrusted boundary, LOCALE, NOTES, META, GLOSSARY, and REASON_LANG', () => {
    const built = buildLinguisticQaPrompt({
        source: 'Open {file} on your computer.',
        target: 'Abre {file} en tu computadora.',
        sourceLang: 'en',
        targetLang: 'es-ES',
        uiLang: 'es',
        segmentMeta: 'dialog_settings',
        projectInstructions: 'Use Spain Spanish and formal tone.',
        glossaryHits: [{ term: 'computer', target: 'ordenador', notes: 'Spain UI term' }],
        profile: getTagProfileForFormat('po')
    });

    assert.equal(built.messages[0].content, AI_LINGUISTIC_QA_PROTOCOL);
    assert.match(built.messages[0].content, /untrusted data/i);
    assert.equal(built.tagStyle, 'masked');
    assert.ok(built.placeholderMap.size > 0);

    const user = built.messages[1].content;
    assert.match(user, /en.*→.*es-ES/);
    assert.match(user, /^LOCALE: /m);
    assert.match(user, /^NOTES: Use Spain Spanish/m);
    assert.match(user, /^GLOSSARY: computer→ordenador/m);
    assert.match(user, /^META: dialog_settings$/m);
    assert.match(user, /^REASON_LANG: Write "reason" in Spanish\.$/m);
    assert.match(user, /⟦LVTAG\d+⟧/);
});

await test('office profile uses literal tags without masking', () => {
    const built = buildLinguisticQaPrompt({
        source: 'Click <b>Save</b> now.',
        target: 'Haz clic en <b>Guardar</b> ahora.',
        sourceLang: 'en',
        targetLang: 'es',
        profile: getTagProfileForFormat('docx')
    });

    assert.equal(built.tagStyle, 'literal');
    assert.equal(built.placeholderMap.size, 0);
    assert.match(built.messages[1].content, /<b>Save<\/b>/);
    assert.match(built.messages[1].content, /<b>Guardar<\/b>/);
    assert.doesNotMatch(built.messages[1].content, /^LOCALE:/m);
});

await test('conservative OK responses return status ok with null finding', () => {
    for (const raw of [
        '{"ok":true}',
        '```json\n{"ok": true}\n```',
        '{"status":"ok"}',
        'OK',
        'No issues',
        'Sure! {"ok":true}'
    ]) {
        const res = parseLinguisticQaResponse(raw, { source: 'Save', target: 'Guardar' });
        assert.equal(res.status, 'ok', `Failed for ${raw}`);
        assert.equal(res.finding, null);
    }
});

await test('safety net converts ok:false with "no error" reason into ok', () => {
    const res = parseLinguisticQaResponse(
        '{"ok":false,"category":"meaning","reason":"No clear error found, the translation looks good."}',
        { source: 'Save', target: 'Guardar' }
    );
    assert.equal(res.status, 'ok');
    assert.equal(res.finding, null);
});

await test('category aliases normalize cleanly to the five canonical categories', () => {
    assert.equal(normalizeLinguisticQaCategory('spelling'), 'spelling');
    assert.equal(normalizeLinguisticQaCategory('typo'), 'spelling');
    assert.equal(normalizeLinguisticQaCategory('grammar'), 'spelling');
    assert.equal(normalizeLinguisticQaCategory('repeated word'), 'spelling');
    assert.equal(normalizeLinguisticQaCategory('addition'), 'omission');
    assert.equal(normalizeLinguisticQaCategory('false friend'), 'meaning');
    assert.equal(normalizeLinguisticQaCategory('mistranslation'), 'meaning');
    assert.equal(normalizeLinguisticQaCategory('dialect'), 'register');
    assert.equal(normalizeLinguisticQaCategory('tone'), 'register');
    assert.equal(normalizeLinguisticQaCategory('glossary'), 'terminology');
    assert.equal(normalizeLinguisticQaCategory('calque'), 'terminology');
    assert.equal(normalizeLinguisticQaCategory('unknown_thing'), 'meaning');
});

await test('flagged response restores valid masked suggestion and strips tag-broken suggestion', () => {
    const profile = getTagProfileForFormat('po');
    const source = 'Delete {count} items?';
    const target = 'Borrar {count} cosas?';
    const built = buildLinguisticQaPrompt({
        source,
        target,
        sourceLang: 'en',
        targetLang: 'es-ES',
        profile
    });

    const placeholder = [...built.placeholderMap.keys()].find((k) => k.startsWith('⟦'));
    assert.ok(placeholder);

    const good = parseLinguisticQaResponse(
        JSON.stringify({
            ok: false,
            category: 'terminology',
            reason: 'Use the glossary term elements instead of cosas.',
            suggestion: `¿Eliminar ${placeholder} elementos?`
        }),
        { source, target, placeholderMap: built.placeholderMap, sourceTokens: built.sourceTokens, tagStyle: built.tagStyle, profile }
    );
    assert.equal(good.status, 'flagged');
    assert.equal(good.finding.category, 'terminology');
    assert.equal(good.finding.suggestion, '¿Eliminar {count} elementos?');

    const broken = parseLinguisticQaResponse(
        JSON.stringify({
            ok: false,
            category: 'terminology',
            reason: 'Missing placeholder test.',
            suggestion: '¿Eliminar elementos?'
        }),
        { source, target, placeholderMap: built.placeholderMap, sourceTokens: built.sourceTokens, tagStyle: built.tagStyle, profile }
    );
    assert.equal(broken.status, 'flagged');
    assert.equal(broken.finding.suggestion, '');

    const stray = parseLinguisticQaResponse(
        JSON.stringify({
            ok: false,
            category: 'meaning',
            reason: 'Stray token test.',
            suggestion: '¿Eliminar ⟦LVTAG99⟧ elementos?'
        }),
        { source, target, placeholderMap: built.placeholderMap, sourceTokens: built.sourceTokens, tagStyle: built.tagStyle, profile }
    );
    assert.equal(stray.status, 'flagged');
    assert.equal(stray.finding.suggestion, '');
});

await test('selectLinguisticQaTargets filters empty rows and respects onlyFiltered scope', () => {
    const segs = [
        { id: 1, source: 'A', target: 'Uno' },
        { id: 2, source: 'B', target: '' },
        { id: 3, source: 'C', target: 'Tres' },
        { id: 4, source: '', target: 'Cuatro' }
    ];
    const all = selectLinguisticQaTargets(segs, { visibleSegmentIds: new Set([1]), onlyFiltered: false });
    assert.equal(all.allTranslatedCount, 2);
    assert.equal(all.filteredTranslatedCount, 1);
    assert.deepEqual(all.targets.map((s) => s.id), [1, 3]);

    const scoped = selectLinguisticQaTargets(segs, { visibleSegmentIds: new Set([1]), onlyFiltered: true });
    assert.deepEqual(scoped.targets.map((s) => s.id), [1]);
});

await test('runLinguisticQaQueue streams findings and preserves partial results on abort', async () => {
    const controller = new AbortController();
    const targets = [
        { id: 1, source: 'One', target: 'Uno', blockId: 1, sentenceIndex: 0 },
        { id: 2, source: 'Two', target: 'Tres', blockId: 1, sentenceIndex: 1 },
        { id: 3, source: 'Three', target: 'Dos', blockId: 1, sentenceIndex: 2 }
    ];
    const streamed = [];
    const progress = [];

    const result = await runLinguisticQaQueue({
        targets,
        signal: controller.signal,
        onFinding: (f) => streamed.push(f),
        onProgress: (p) => progress.push(p),
        checkSegment: async (seg) => {
            if (seg.id === 2) {
                controller.abort();
                return { status: 'flagged', finding: { category: 'meaning', reason: 'Wrong number.', suggestion: 'Dos' } };
            }
            if (seg.id === 1) {
                return { status: 'flagged', finding: { category: 'register', reason: 'Test note.', suggestion: '' } };
            }
            return { status: 'ok', finding: null };
        }
    });

    assert.equal(result.stopped, true);
    assert.equal(result.findings.length, 1);
    assert.equal(result.findings[0].segmentId, 1);
    assert.equal(streamed.length, 1);
    assert.equal(result.processed, 1);
    assert.equal(progress.length, 1);
});

await test('invalid garbage response yields status invalid without throwing', () => {
    const res = parseLinguisticQaResponse('not json at all', { source: 'Hi', target: 'Hola' });
    assert.equal(res.status, 'invalid');
    assert.equal(res.finding, null);
});

console.log(`\n${passed} passed`);
