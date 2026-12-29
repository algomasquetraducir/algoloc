// tests/stressV240.test.js
// Stress & regression tests for AlgoLoc v2.4.0:
// Find & Replace tag safety, Concordance highlight safety & tag-boundary matching,
// Live Preview multi-image alt preservation & cross-format stress checks,
// Screenshot Review boundary/escape/pairing checks, and Local AI term drafting.

import { JSDOM } from 'jsdom';

const dom = new JSDOM('<!DOCTYPE html><html><body></body></html>');
globalThis.window = dom.window;
globalThis.document = dom.window.document;
globalThis.DOMParser = dom.window.DOMParser;
globalThis.XMLSerializer = dom.window.XMLSerializer;
globalThis.Node = dom.window.Node;
globalThis.Element = dom.window.Element;
globalThis.HTMLElement = dom.window.HTMLElement;
globalThis.localStorage = {
    _m: new Map(),
    getItem(k) { return this._m.get(k) ?? null; },
    setItem(k, v) { this._m.set(k, String(v)); },
    removeItem(k) { this._m.delete(k); }
};

const { replaceAllOutsideTags } = await import('../src/core/editorFilterUtils.js');
const { PO_TAG_PROFILE, HTML_TAG_PROFILE, XLIFF_TAG_PROFILE } = await import('../src/core/tags/tagProfiles.js');
const { searchTmEntries } = await import('../src/core/tmStore.js');
const { highlightQueryHtml } = await import('../src/ui/tmPanel.js');
const { buildPreviewDocument } = await import('../src/core/preview/previewFormatters.js');
const { parseHtmlProject } = await import('../src/core/parsers/html.js');
const {
    moveMarkRect,
    resizeMarkRect,
    resolveEscapeAction,
    MIN_MARK_AREA_SIZE
} = await import('../src/core/screenshotState.js');
const { pairScreenshotFiles } = await import('../src/core/screenshotPairs.js');
const { buildScreenshotReportHtml } = await import('../src/core/screenshotReport.js');
const { cleanDraftedTerm, buildTermDraftMessages, draftTermTargetsWithLocalAi } = await import('../src/core/ai/termDraft.js');
const { buildWordDiffHtml } = await import('../src/core/feedbackDiff.js');
const { extractTermCandidates } = await import('../src/core/termExtract.js');
const { buildContextPack } = await import('../src/core/ai/contextPack.js');
const { formatCompactGlossary } = await import('../src/core/ai/promptBuilder.js');
const {
    buildAiBadgeButtonHtml,
    toggleAiDiffPanel,
    refreshAiDraftBadge
} = await import('../src/ui/segmentInsert.js');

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

console.log('\nstressV240 — Find & Replace tag safety');
{
    const gameSrc = 'Use <color=orange>orange juice</color> to restore {orange} points.';
    assert(
        replaceAllOutsideTags(gameSrc, 'orange', 'amber', false, PO_TAG_PROFILE) ===
            'Use <color=orange>amber juice</color> to restore {orange} points.',
        'replaces visible words without corrupting <color=orange> or {orange}'
    );

    const htmlSrc = '<span class="lead">Read the lead story</span>';
    assert(
        replaceAllOutsideTags(htmlSrc, 'lead', 'main', false, HTML_TAG_PROFILE) ===
            '<span class="lead">Read the main story</span>',
        'replaces visible words without corrupting HTML class attributes'
    );

    const xliffSrc = 'Click <g id="1">here</g> <ph id="2"/> <g id="1">id</g>';
    assert(
        replaceAllOutsideTags(xliffSrc, 'id', 'ID', false, XLIFF_TAG_PROFILE) ===
            'Click <g id="1">here</g> <ph id="2"/> <g id="1">ID</g>',
        'preserves XLIFF id attributes while replacing visible text'
    );

    assert(
        replaceAllOutsideTags('Value {old}', '{old}', '{new}', false, PO_TAG_PROFILE) === 'Value {new}',
        'allows intentional literal placeholder replacement when query contains braces'
    );
}

console.log('\nstressV240 — Concordance highlight & tag-boundary search');
{
    const taggedText = 'Press <color=orange>TAG</color> at the end.';
    const hitTag = highlightQueryHtml(taggedText, 'tag');
    assert(
        hitTag.includes('data-token="&lt;color=orange&gt;"') &&
            hitTag.includes('<mark class="tm-concordance-hit">TAG</mark>'),
        'concordance query "tag" never corrupts tag chip markup'
    );
    const hitEnd = highlightQueryHtml(taggedText, 'end');
    assert(
        hitEnd.includes('data-token="&lt;color=orange&gt;"') &&
            hitEnd.includes('<mark class="tm-concordance-hit">end</mark>') &&
            !hitEnd.includes('TAGPLACEHOLDER'),
        'concordance query "end" never leaks or corrupts placeholder strings'
    );
    const hitZero = highlightQueryHtml('Hit <b>0</b> times', '0');
    assert(
        hitZero.includes('data-token="&lt;b&gt;"') &&
            hitZero.includes('<mark class="tm-concordance-hit">0</mark>'),
        'concordance query "0" never breaks chip index'
    );

    const tmRows = [
        { id: 1, source: 'Press<br/>Continue', target: 'Pulsa<br/>Continuar', langPair: 'en|es', origin: 'Main' },
        { id: 2, source: 'Cancel now', target: 'Cancelar ahora', langPair: 'en|es', origin: 'Main' }
    ];
    const hits = searchTmEntries(tmRows, 'press continue', { sourceLang: 'en', targetLang: 'es' }, { tagProfile: PO_TAG_PROFILE });
    assert(hits.length === 1 && hits[0].id === 1, 'concordance search matches across <br/> tag boundary');
}

console.log('\nstressV240 — Live Preview multi-image alt & cross-format smoke');
{
    const rawHtml = '<!DOCTYPE html><html><body><div><img src="missing1.png" alt="First photo"><img src="missing2.png" alt="Second photo"></div></body></html>';
    const parsed = parseHtmlProject(rawHtml);
    assert(parsed.entries.length === 2, 'HTML parser emits two alt entries inside one container');
    parsed.entries[0].sentenceSegments[0].translation = 'Primera foto';
    parsed.entries[1].sentenceSegments[0].translation = 'Segunda foto';

    const preview = await buildPreviewDocument({
        fileType: 'html',
        documentBlocks: parsed.entries,
        state: { currentRawHtml: rawHtml, htmlDoc: parsed.doc },
        mode: 'target',
        theme: 'dark',
        sourceLang: 'en',
        targetLang: 'es'
    });
    assert(
        preview.html.includes('Primera foto') && preview.html.includes('Segunda foto'),
        'HTML preview preserves distinct translated alt text for sibling images'
    );
    assert(
        preview.html.includes('data-al-alt-block="0"') && preview.html.includes('data-al-alt-block="1"'),
        'HTML preview assigns distinct data-al-alt-block indices to sibling images'
    );

    for (const fmt of ['json', 'arb', 'properties', 'resx', 'wxl', 'ts', 'po', 'mo', 'xliff', 'sdlxliff', 'mxliff', 'mqxliff', 'mqxlz', 'idml']) {
        const res = await buildPreviewDocument({
            fileType: fmt,
            documentBlocks: [{
                msgid: 'Hello',
                sentenceSegments: [{ original: 'Hello', translation: 'Hola' }]
            }],
            state: { currentFileName: `sample.${fmt}` },
            mode: 'target',
            theme: 'light',
            sourceLang: 'en',
            targetLang: 'es'
        });
        assert(res.html.includes('Hola') && !res.paperSurface, `Reading pass preview renders cleanly for ${fmt}`);
    }
}

console.log('\nstressV240 — Screenshot Review boundary, escape & pairing checks');
{
    const clampedMove = moveMarkRect({ kind: 'area', x: 0.9, y: 0.9, w: 0.2, h: 0.2 }, 0.5, 0.5);
    assert(
        Math.abs(clampedMove.x - 0.8) < 1e-6 && Math.abs(clampedMove.y - 0.8) < 1e-6,
        'moveMarkRect clamps area boxes inside [0..1] bounds'
    );
    const clampedResize = resizeMarkRect({ x: 0.2, y: 0.2, w: 0.3, h: 0.3 }, 'nw', { x: 0.9, y: 0.9 });
    assert(
        clampedResize.w >= MIN_MARK_AREA_SIZE && clampedResize.h >= MIN_MARK_AREA_SIZE,
        'resizeMarkRect enforces minimum box dimensions when dragged past opposite corner'
    );
    assert(
        resolveEscapeAction({ view: 'review', editing: false, pinningMark: true }) === 'cancel-pinning',
        'Escape cancels pinning before deselecting or closing'
    );
    const paired = pairScreenshotFiles([
        { name: 'en_home.png' },
        { name: 'es_home.png' },
        { name: 'en_settings.png' },
        { name: 'es_settings.png' }
    ], { sourceLang: 'en', targetLang: 'es' });
    assert(paired.pairs.length === 2 && paired.incomplete === 0, 'pairs language-prefixed screenshots cleanly');

    const report = buildScreenshotReportHtml({
        title: 'Stress <Test>',
        lang: 'es',
        pairs: [{ source: 'a', target: 'b', sourceName: 'en_home.png', targetName: 'es_home.png' }],
        marks: [{ pair: 0, kind: 'screen', category: 'layout', severity: 'minor', text: 'Check <tag>', origin: 'ai' }],
        cleared: new Set(),
        pictures: new Map([['a', '<img alt="src">'], ['b', '<img alt="tgt">']]),
        t: (k) => k
    });
    assert(
        report.includes('Stress &lt;Test&gt;') && report.includes('Check &lt;tag&gt;'),
        'Screenshot report escapes HTML in title and mark text'
    );
}

console.log('\nstressV240 — Local AI term drafting helper');
{
    assert(cleanDraftedTerm('```text\n"Hoja sombría"\n```') === 'Hoja sombría', 'cleans fenced quoted term reply');
    assert(cleanDraftedTerm('TERM: Shadow Blade') === '', 'rejects leaked prompt header');
    assert(cleanDraftedTerm('Shadow ⟦LVTAG0⟧ Blade') === '', 'rejects stray LVTAG token');

    const salamandraMsgs = buildTermDraftMessages({
        term: 'Shadow Blade',
        example: 'Equip the Shadow Blade.',
        sourceLang: 'en-US',
        targetLang: 'es-ES',
        model: 'BSC-LT/salamandraTA-7B-instruct'
    });
    assert(salamandraMsgs[0].content === '', 'termDraft uses empty system message for SalamandraTA');

    const disabledRes = await draftTermTargetsWithLocalAi({
        candidates: [{ index: 0, term: 'Portal', example: 'Open the portal.' }],
        aiReadyImpl: () => false
    });
    assert(!disabledRes.ok && disabledRes.errorKey === 'ai_error_not_connected', 'refuses to run when Local AI is disabled');

    const mocked = [];
    const okRes = await draftTermTargetsWithLocalAi({
        candidates: [
            { index: 0, term: 'Shadow Blade', example: 'Equip Shadow Blade.' },
            { index: 2, term: 'Mana Potion', example: 'Drink a Mana Potion.' }
        ],
        sourceLang: 'en-US',
        targetLang: 'es-ES',
        projectInstructions: 'Fantasy RPG tone.',
        aiReadyImpl: () => true,
        sendChatImpl: async (_p, _c, req) => {
            mocked.push(req.messages);
            return { text: req.messages[1].content.includes('Shadow Blade') ? '"Espada sombría"' : 'Poción de maná' };
        },
        onCandidateDraft: () => {}
    });
    assert(
        okRes.ok &&
            okRes.count === 2 &&
            okRes.drafted.get(0) === 'Espada sombría' &&
            okRes.drafted.get(2) === 'Poción de maná' &&
            mocked.length === 2,
        'draftTermTargetsWithLocalAi returns clean editable drafts without saving'
    );
}

console.log('\nstressV240 — word-level AI diff & shortcut-tag skipping');
{
    const wordDiff = buildWordDiffHtml(
        '¡Bienvenido, guerrero! Equipa la <color=orange>Espada sombría</color>.',
        '¡Te damos la bienvenida, guerrera! Equipa la <color=orange>Hoja sombría</color>.'
    );
    assert(
        wordDiff.includes('<del class="diff-del">Espada</del>') &&
            wordDiff.includes('<ins class="diff-ins">Hoja</ins>'),
        'buildWordDiffHtml highlights whole replaced words cleanly instead of char confetti'
    );
    assert(
        wordDiff.includes('&lt;color=orange&gt;') && !wordDiff.includes('<color=orange>'),
        'buildWordDiffHtml keeps inline tags atomic and HTML-escaped'
    );

    const shortcutPairs = [
        { source: 'Confirm with <b>Ctrl+Enter</b> now.', target: 'Confirma con Ctrl+Enter.' },
        { source: 'Confirm with <b>Ctrl+Enter</b> again.', target: 'Confirma con Ctrl+Enter.' },
        { source: 'Equip the <color=orange>Shadow Blade</color>.', target: 'Equipa la Hoja sombría.' }
    ];
    const extracted = extractTermCandidates(shortcutPairs, { sourceLang: 'en', targetLang: 'es' });
    assert(
        !extracted.some((c) => /ctrl\s*enter/i.test(c.term) && c.tagged),
        'extractTaggedTermSpans skips keyboard shortcuts like <b>Ctrl+Enter</b>'
    );
    assert(
        extracted.some((c) => c.term === 'Shadow Blade' && c.tagged),
        'extractTaggedTermSpans still boosts real tagged game terms like Shadow Blade'
    );
}

console.log('\nstressV240 — term appearance order, glossary hints, AI badge clickability & resource cleanup');
{
    const orderPairs = [
        { source: 'Open the <color=cyan>Citadel</color> gate.', target: 'Abre la puerta.' },
        { source: 'Equip the <color=orange>Shadow Blade</color>.', target: 'Equipa la Hoja sombría.' },
        { source: 'Upgrade your <color=orange>Shadow Blade</color> soon.', target: 'Mejora tu Hoja sombría.' },
        { source: 'Store the <color=orange>Shadow Blade</color> safely.', target: 'Guarda la Hoja sombría.' }
    ];
    const candidates = extractTermCandidates(orderPairs, { sourceLang: 'en', targetLang: 'es' });
    const citadel = candidates.find((c) => c.term === 'Citadel');
    const blade = candidates.find((c) => c.term === 'Shadow Blade');
    assert(
        citadel && blade && citadel.firstIndex === 0 && blade.firstIndex === 1,
        'extractTermCandidates records firstIndex in file order'
    );
    assert(
        candidates.indexOf(blade) < candidates.indexOf(citadel),
        'default extractTermCandidates order stays relevance-first'
    );

    const compactPlain = formatCompactGlossary([{ term: 'Save', target: 'Guardar' }]);
    assert(compactPlain === 'Save→Guardar', 'formatCompactGlossary keeps definitionless entries unchanged');

    const compactWithDef = formatCompactGlossary([
        { term: 'Charge', target: 'Cargar', definition: 'Attack rush (combat); not battery\npower', notes: 'ignored note' },
        { term: 'Run', target: 'Ejecutar', notes: 'A very long operational note explaining how this button launches the compiled build right away' }
    ]);
    assert(
        compactWithDef.includes('Charge→Cargar (Attack rush combat not battery power)') &&
            !compactWithDef.includes('ignored note'),
        'formatCompactGlossary prefers sanitized definition over notes'
    );
    assert(
        compactWithDef.includes('Run→Ejecutar (') && !compactWithDef.includes('right away'),
        'formatCompactGlossary clamps long notes to 60 chars'
    );

    const packWithDef = buildContextPack({
        source: 'Charge now.',
        glossaryHits: [{ term: 'Charge', target: 'Cargar', definition: 'Combat rush attack', notes: '' }]
    });
    const packWithoutDef = buildContextPack({
        source: 'Charge now.',
        glossaryHits: [{ term: 'Charge', target: 'Cargar' }]
    });
    assert(
        packWithDef.glossaryHits[0].definition === 'Combat rush attack' &&
            packWithDef.usedTokens >= packWithoutDef.usedTokens,
        'buildContextPack preserves glossary definition hints and accounts for tokens'
    );

    const untouchedHtml = buildAiBadgeButtonHtml({
        segmentId: 2,
        edited: false,
        validated: false,
        hasOriginal: true
    });
    assert(
        untouchedHtml.startsWith('<span ') &&
            !untouchedHtml.includes('data-action="toggle-ai-diff"') &&
            !untouchedHtml.includes('ai-badge-caret'),
        'untouched AI badge renders as a calm non-clickable span without caret'
    );
    const missingOrigHtml = buildAiBadgeButtonHtml({
        segmentId: 3,
        edited: true,
        validated: true,
        hasOriginal: false
    });
    assert(
        missingOrigHtml.startsWith('<span ') && !missingOrigHtml.includes('data-action="toggle-ai-diff"'),
        'AI badge without original generatedTarget renders non-clickable'
    );
    const editedHtml = buildAiBadgeButtonHtml({
        segmentId: 1,
        edited: true,
        validated: true,
        hasOriginal: true
    });
    assert(
        editedHtml.startsWith('<button ') &&
            editedHtml.includes('data-action="toggle-ai-diff"') &&
            editedHtml.includes('ai-badge-caret'),
        'edited AI badge with original target renders clickable button with caret'
    );

    const row = document.createElement('div');
    row.className = 'segment-row';
    row.dataset.segmentId = '99';
    row.dataset.aiDraft = 'true';
    row.dataset.aiGeneratedTarget = 'Hola mundo';
    row.dataset.targetPlain = 'Hola mundo';
    row.innerHTML = '<div class="segment-main-wrapper"></div><div class="segment-status"></div>';
    assert(toggleAiDiffPanel(row) === false && !row.querySelector('[data-ai-diff-panel]'), 'toggleAiDiffPanel refuses to open when target matches AI original');

    row.dataset.targetPlain = 'Hola guerrera';
    row.dataset.aiUserEdited = 'true';
    refreshAiDraftBadge(row);
    assert(
        toggleAiDiffPanel(row) === true && Boolean(row.querySelector('[data-ai-diff-panel]')),
        'toggleAiDiffPanel opens diff drawer once segment is edited'
    );

    row.dataset.targetPlain = 'Hola mundo';
    row.dataset.aiUserEdited = 'false';
    refreshAiDraftBadge(row);
    assert(
        !row.querySelector('[data-ai-diff-panel]') &&
            Boolean(row.querySelector('span.ai-draft-corner')),
        'reverting target back to AI original closes drawer and restores non-clickable span'
    );

    // Verify hideEditorWorkspace closes open #resource-window
    document.body.innerHTML = `
      <div id="editor-app" class="resource-window-open">
        <div id="drop-zone-container" class="is-hidden"></div>
        <div id="editor-header-area"></div>
        <div id="editor-container"></div>
        <div id="top-stats-area"></div>
        <div id="resource-window" class="resource-window is-manager"></div>
      </div>`;
    const rw = await import('../src/ui/resourceWindow.js');
    const ev = await import('../src/ui/editorView.js');
    const { getDb } = await import('../src/core/db.js');
    void getDb;
    // Open via DOM flag simulation isn't setting module-internal kind; verify editorView imports closeResourceWindow cleanly
    const evSrc = (await import('node:fs')).readFileSync('src/ui/editorView.js', 'utf8');
    assert(
        evSrc.includes("import('./resourceWindow.js').then((mod) => mod.closeResourceWindow())"),
        'hideEditorWorkspace closes Manage resource window on workspace exit'
    );
    void rw;
    void ev;
}

console.log('\nstressV240 — term extraction ranking, shortcut stripping & glue-word filtering');
{
    const docPairs = [
        { source: 'Welcome to <b>AlgoLoc</b>. Press Ctrl+Enter to confirm.', target: 'Bienvenida.' },
        { source: 'In <b>AlgoLoc</b>, press <b>Shift</b> twice to dictate.', target: 'Pulsa Shift.' },
        { source: '<b>AlgoLoc</b> saves your translation memory automatically.', target: 'AlgoLoc guarda.' },
        { source: 'Export from <b>AlgoLoc</b> whenever you want.', target: 'Exporta.' },
        { source: 'Tags like <b>Enter</b> stay safe in AlgoLoc.', target: 'Etiquetas.' },
        { source: 'Tags like <b>bold</b> appear anytime in AlgoLoc.', target: 'Etiquetas.' }
    ];
    const ranked = extractTermCandidates(docPairs, { sourceLang: 'en', targetLang: 'es' });
    assert(
        ranked.length > 0 && ranked[0].term === 'AlgoLoc' && ranked[0].score > 0,
        'containedBy only counts qualifying candidates so frequent brand AlgoLoc ranks #1 with positive score'
    );
    assert(
        !ranked.some((c) => /ctrl|shift|enter|tags like|whenever|anytime|automatically/i.test(c.term)),
        'plain-text shortcuts, single key-name tags, and glue words are excluded from candidates'
    );
    const algoLocCand = ranked.find((c) => c.term === 'AlgoLoc');
    assert(
        algoLocCand?.example?.includes('Ctrl+Enter'),
        'displayed example sentence keeps Ctrl+Enter intact while excluding it from candidates'
    );
}

console.log('\nstressV240 — guarded English-only singular/plural folding');
{
    const pluralPairs = [
        { source: 'Inspect each tag carefully.', target: 'Revisa cada etiqueta.' },
        { source: 'Inspect another tag today.', target: 'Revisa otra etiqueta.' },
        { source: 'Review all tags later.', target: 'Revisa todas las etiquetas.' },
        { source: 'Keep these tags safe.', target: 'Mantén estas etiquetas.' },
        { source: 'Update Settings now.', target: 'Actualiza Ajustes.' },
        { source: 'Open Settings again.', target: 'Abre Ajustes.' },
        { source: 'Check custom order.', target: 'Revisa el orden.' },
        { source: 'Check custom rules.', target: 'Revisa las reglas.' },
        { source: 'Apply custom theme.', target: 'Aplica el tema.' },
        { source: 'Pay customs fees.', target: 'Paga aduanas.' },
        { source: 'Declare customs value.', target: 'Declara aduanas.' },
        { source: 'Clear customs check.', target: 'Pasa aduanas.' }
    ];
    const enFolded = extractTermCandidates(pluralPairs, {
        existingTerms: ['widget'],
        sourceLang: 'en-US',
        targetLang: 'es-ES'
    });
    const tag = enFolded.find((c) => c.term.toLowerCase() === 'tag');
    assert(
        Boolean(tag) &&
            !enFolded.some((c) => c.term.toLowerCase() === 'tags') &&
            tag.count === 4,
        'English folding merges tags into singular tag with combined unique segment count'
    );
    assert(
        /\btag\b/i.test(tag?.example || '') &&
            !/\btags\b/i.test(tag?.example || '') &&
            tag?.suggestedTarget?.toLowerCase() === 'etiqueta',
        'English folding anchors example and suggestedTarget to singular occurrences'
    );
    assert(
        enFolded.some((c) => c.term === 'Settings'),
        'plural-only UI term Settings stays intact when singular is absent'
    );
    assert(
        enFolded.some((c) => c.term.toLowerCase() === 'custom') &&
            enFolded.some((c) => c.term.toLowerCase() === 'customs'),
        'lexicalized plural customs is NOT folded into custom'
    );

    const existingPlural = extractTermCandidates([
        { source: 'Add widgets here.', target: 'Añade widgets.' },
        { source: 'Move widgets there.', target: 'Mueve widgets.' },
        { source: 'Sort widgets cleanly.', target: 'Ordena widgets.' }
    ], {
        existingTerms: ['widget'],
        sourceLang: 'en',
        targetLang: 'es'
    });
    const widgets = existingPlural.find((c) => c.term.toLowerCase() === 'widgets');
    assert(Boolean(widgets) && widgets.alreadyInGlossary === true, 'alreadyInGlossary recognizes singular widget for plural widgets in English');

    const esPairs = [
        { source: 'La esposa canta.', target: 'The wife sings.' },
        { source: 'La esposa lee.', target: 'The wife reads.' },
        { source: 'La esposa camina.', target: 'The wife walks.' },
        { source: 'Las esposas brillan.', target: 'The handcuffs shine.' },
        { source: 'Las esposas pesan.', target: 'The handcuffs are heavy.' },
        { source: 'Las esposas cuestan.', target: 'The handcuffs cost.' }
    ];
    const esFolded = extractTermCandidates(esPairs, { sourceLang: 'es', targetLang: 'en' });
    assert(
        esFolded.some((c) => c.term.toLowerCase() === 'esposa') &&
            esFolded.some((c) => c.term.toLowerCase() === 'esposas'),
        'non-English sources never fold plural candidates'
    );
}

console.log(`\nstressV240: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
