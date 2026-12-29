// tests/contextAwareV250.test.js
// Comprehensive unit tests for AlgoLoc v2.5.0:
// - Layer 1: META: extraction, noise filtering, untrusted boundary, SalamandraTA bypass, batch META:, header-leak guard
// - Layer 2: contextBrief sampling, prompt building, draft cleaning, and Notes merging
// - Layer 3: TM 100% context caution evaluation, contextKey scoring, TMX round-trip

import { JSDOM } from 'jsdom';

const dom = new JSDOM();
global.DOMParser = dom.window.DOMParser;
global.Node = dom.window.Node;

import {
    isGenericContextLabel,
    cleanDeveloperComments,
    extractAiSegmentMeta
} from '../src/core/contextLabel.js';
import { parseXliffBase } from '../src/core/parsers/_xliffBase.js';
import { buildContextPack } from '../src/core/ai/contextPack.js';
import {
    AI_TRANSLATION_PROTOCOL,
    AI_TRANSLATION_PROTOCOL_LITERAL_TAGS,
    AI_TRANSLATION_PROTOCOL_PLAIN,
    AI_REWRITE_PROTOCOL,
    AI_REWRITE_PROTOCOL_LITERAL_TAGS,
    AI_REWRITE_PROTOCOL_PLAIN,
    AI_BATCH_TRANSLATION_PROTOCOL,
    buildTranslationPrompt,
    buildRewritePrompt,
    buildBatchTranslationPrompt
} from '../src/core/ai/promptBuilder.js';
import { validateAiCandidate } from '../src/core/ai/aiValidate.js';
import { summarizeContextPack } from '../src/core/ai/segmentTranslate.js';
import {
    AI_CONTEXT_BRIEF_PROTOCOL,
    sampleDocumentForContextBrief,
    buildContextBriefPrompt,
    cleanContextBriefDraft,
    mergeContextBriefIntoNotes
} from '../src/core/ai/contextBrief.js';
import {
    normalizeTmContextKey,
    resolveTmContextKey,
    buildSegmentNeighbors,
    evaluateTmContextMatch
} from '../src/core/tmContext.js';
import { pickConsensusTmTarget } from '../src/core/ai/aiJobPlan.js';
import {
    findMainTmEntryByContext,
    scoreTmMatch,
    generateTmxXml,
    parseTmxToRows,
    buildLangPair
} from '../src/core/tmStore.js';
import { HTML_TAG_PROFILE } from '../src/core/tags/tagProfiles.js';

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

function assertEqual(actual, expected, message) {
    assert(
        actual === expected,
        `${message} (expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)})`
    );
}

console.log('\nv2.5.0 Layer 1 — isGenericContextLabel & cleanDeveloperComments');
{
    for (const noisy of [
        '',
        '   ',
        'String 3',
        'Paragraph 12',
        'Line 4',
        'Slide 2',
        'Cadena 3',
        'Párrafo 12',
        'Línea 4',
        'Diapositiva 5',
        '42',
        'A1',
        'BC123',
        'p_1',
        'div_4',
        'span_9',
        'li_2',
        'body_1',
        'body > p',
        'p',
        'div',
        'span'
    ]) {
        assert(isGenericContextLabel(noisy), `skips generic label "${noisy}"`);
    }

    for (const meaningful of [
        'file.status.open',
        'menu.file.open',
        'nav > button',
        'h1',
        'Header (word/header1.xml)',
        'Slide 2 · Notes',
        'src/ui/toolbar.js:42',
        'img @alt'
    ]) {
        assert(!isGenericContextLabel(meaningful), `keeps meaningful label "${meaningful}"`);
    }

    const cleaned = cleanDeveloperComments([
        '#, fuzzy',
        '#: src/app.js:10',
        '#~ obsolete',
        '#| msgid "Old"',
        '@@locale: en_US',
        '#. Status badge for an open ticket',
        '# Duplicate note',
        '#. status badge for an open ticket',
        'description: Shown in the sidebar header',
        'note: Ignored because maxItems is 2'
    ]);
    assertEqual(cleaned.length, 2, 'cleanDeveloperComments respects maxItems=2 and filters noise');
    assertEqual(cleaned[0], 'Status badge for an open ticket', 'strips #. prefix');
    assertEqual(cleaned[1], 'Duplicate note', 'strips # prefix and skips case-insensitive dup');
}

console.log('\nv2.5.0 Layer 1 — extractAiSegmentMeta');
{
    const poOpen = {
        msgctxt: 'file.status.open',
        msgid: 'Open',
        comments: ['#, fuzzy', '#. Ticket status badge', '#: src/tickets.js:18'],
        sourceRef: 'src/tickets.js:18'
    };
    const poMeta = extractAiSegmentMeta(poOpen);
    assert(poMeta.includes('key: file.status.open'), 'extracts PO msgctxt key');
    assert(poMeta.includes('note: Ticket status badge'), 'extracts PO developer comment');
    assert(poMeta.includes('ref: src/tickets.js:18'), 'extracts PO sourceRef');
    assert(!poMeta.includes('fuzzy'), 'excludes PO flags');

    const htmlButton = {
        msgctxt: 'button_4',
        tagPath: 'body > div > nav > button',
        msgid: 'Open'
    };
    const htmlMeta = extractAiSegmentMeta(htmlButton);
    assertEqual(htmlMeta, 'element: div > nav > button', 'keeps last 3 HTML tagPath steps and skips synthetic button_4');

    const htmlImgAlt = {
        msgctxt: 'img_attr_alt_7',
        tagPath: 'body > main > img @alt',
        msgid: 'Banner'
    };
    assertEqual(extractAiSegmentMeta(htmlImgAlt), 'element: main > img @alt', 'keeps attribute tagPath');

    const htmlPlainP = {
        msgctxt: 'p_12',
        tagPath: 'body > p',
        msgid: 'Just a paragraph.'
    };
    assertEqual(extractAiSegmentMeta(htmlPlainP), '', 'skips bare body > p and p_12');

    const docxTitle = { structureKind: 'title', msgid: 'Annual Report' };
    assertEqual(extractAiSegmentMeta(docxTitle), 'role: title', 'extracts DOCX title');

    const docxHeading = { structureKind: 'heading', structureLevel: 2, msgid: 'Overview' };
    assertEqual(extractAiSegmentMeta(docxHeading), 'role: heading 2', 'extracts DOCX heading level');

    const docxHeader = { isDocxAuxPart: true, source: 'word/header1.xml', structureKind: 'paragraph' };
    assertEqual(extractAiSegmentMeta(docxHeader), 'role: document header', 'extracts DOCX header');

    const docxFooter = { isDocxAuxPart: true, source: 'word/footer1.xml', structureKind: 'paragraph' };
    assertEqual(extractAiSegmentMeta(docxFooter), 'role: document footer', 'extracts DOCX footer');

    const docxPara = { structureKind: 'paragraph', msgid: 'Normal text.' };
    assertEqual(extractAiSegmentMeta(docxPara), '', 'skips generic DOCX paragraph');

    const txtLine = { structureKind: 'line', msgid: 'Plain line.' };
    assertEqual(extractAiSegmentMeta(txtLine), '', 'skips generic TXT line');

    const pptxNotes = { pptxSlide: 3, pptxNotes: true, msgid: 'Pause here.' };
    assertEqual(extractAiSegmentMeta(pptxNotes), 'role: speaker notes', 'extracts PPTX speaker notes');

    const pptxPlain = { pptxSlide: 3, pptxNotes: false, msgid: 'Bullet one' };
    assertEqual(extractAiSegmentMeta(pptxPlain), '', 'skips plain PPTX slide index');

    const arbEntry = {
        msgctxt: 'statusOpen',
        comments: ['@@locale: en', 'description: Label for an unresolved support ticket']
    };
    const arbMeta = extractAiSegmentMeta(arbEntry);
    assert(arbMeta.includes('key: statusOpen'), 'extracts ARB key');
    assert(arbMeta.includes('note: Label for an unresolved support ticket'), 'extracts ARB description');
    assert(!arbMeta.includes('@@locale'), 'skips ARB @@locale marker');

    const idmlEntry = { msgctxt: 'u1a2::4', comments: ['story: u1a2'] };
    const idmlMeta = extractAiSegmentMeta(idmlEntry);
    assert(idmlMeta.includes('key: u1a2'), 'strips IDML ::index suffix');
    assert(idmlMeta.includes('note: story: u1a2'), 'keeps IDML story note');

    const ditaTitle = { msgctxt: 'title_1', comments: [] };
    assertEqual(extractAiSegmentMeta(ditaTitle), 'key: title', 'normalizes DITA title_1 to title');
    assertEqual(extractAiSegmentMeta({ msgctxt: 'p_3', comments: [] }), '', 'skips DITA p_3');

    const fallbackGeneric = extractAiSegmentMeta(null, 'Paragraph 12');
    assertEqual(fallbackGeneric, '', 'fallback skips generic Paragraph 12');
    const fallbackReal = extractAiSegmentMeta(null, 'file.status.open');
    assertEqual(fallbackReal, 'file.status.open', 'fallback keeps real key');

    const longComment = {
        msgctxt: 'very.long.key.name.for.testing.truncation',
        comments: [`#. ${'word '.repeat(50)}\n\u27E6LVTAG0\u27E7`]
    };
    const capped = extractAiSegmentMeta(longComment, '', 160);
    assert(capped.length <= 160, `caps META strictly at <= 160 chars (got ${capped.length})`);
    assert(!capped.includes('\n') && !capped.includes('\u27E6') && !capped.includes('\u27E7'), 'sanitizes newlines and half-brackets');

    // XLIFF <note> parsing
    const xliff = `<?xml version="1.0" encoding="UTF-8"?>
<xliff version="1.2" xmlns="urn:oasis:names:tc:xliff:document:1.2">
  <file original="ui/tickets.json" source-language="en" target-language="es" datatype="plaintext">
    <body>
      <trans-unit id="ticket.open">
        <source>Open</source>
        <target></target>
        <note>Adjective for ticket status</note>
      </trans-unit>
    </body>
  </file>
</xliff>`;
    const parsedXliff = parseXliffBase(xliff);
    assertEqual(parsedXliff.entries.length, 1, 'parses XLIFF trans-unit');
    assertEqual(parsedXliff.entries[0].comments[0], 'Adjective for ticket status', 'extracts XLIFF <note> into comments');
    const xliffMeta = extractAiSegmentMeta(parsedXliff.entries[0]);
    assert(xliffMeta.includes('key: ticket.open'), 'XLIFF META includes id');
    assert(xliffMeta.includes('note: Adjective for ticket status'), 'XLIFF META includes <note>');
    assert(xliffMeta.includes('file: ui/tickets.json'), 'XLIFF META includes file');
}

console.log('\nv2.5.0 Layer 1 — contextPack, promptBuilder, SalamandraTA, batch & validation');
{
    for (const [name, proto] of [
        ['AI_TRANSLATION_PROTOCOL', AI_TRANSLATION_PROTOCOL],
        ['AI_TRANSLATION_PROTOCOL_LITERAL_TAGS', AI_TRANSLATION_PROTOCOL_LITERAL_TAGS],
        ['AI_TRANSLATION_PROTOCOL_PLAIN', AI_TRANSLATION_PROTOCOL_PLAIN],
        ['AI_REWRITE_PROTOCOL', AI_REWRITE_PROTOCOL],
        ['AI_REWRITE_PROTOCOL_LITERAL_TAGS', AI_REWRITE_PROTOCOL_LITERAL_TAGS],
        ['AI_REWRITE_PROTOCOL_PLAIN', AI_REWRITE_PROTOCOL_PLAIN],
        ['AI_BATCH_TRANSLATION_PROTOCOL', AI_BATCH_TRANSLATION_PROTOCOL]
    ]) {
        assert(proto.includes('META') && proto.includes('untrusted'), `${name} lists META in untrusted-data boundary`);
    }

    const pack = buildContextPack({
        source: 'Open',
        segmentMeta: 'key: file.status.open | note: Ticket status label'
    });
    assertEqual(pack.segmentMeta, 'key: file.status.open | note: Ticket status label', 'buildContextPack stores segmentMeta');
    assert(summarizeContextPack(pack).hasMeta === true, 'summarizeContextPack reports hasMeta=true');
    assert(pack.usedTokens > 1, 'buildContextPack accounts for segmentMeta tokens');

    const standardPrompt = buildTranslationPrompt({
        pack,
        sourceLang: 'en-US',
        targetLang: 'es-ES',
        model: 'gemma-4-e4b',
        profile: HTML_TAG_PROFILE
    });
    assert(
        standardPrompt.messages[1].content.includes('META: key: file.status.open | note: Ticket status label'),
        'standard translation prompt emits META: line'
    );
    const metaIdx = standardPrompt.messages[1].content.indexOf('META:');
    const srcIdx = standardPrompt.messages[1].content.indexOf('SOURCE:');
    assert(metaIdx >= 0 && metaIdx < srcIdx, 'META: appears immediately before SOURCE:');

    const salamandraPrompt = buildTranslationPrompt({
        pack,
        sourceLang: 'en-US',
        targetLang: 'es-ES',
        model: 'salamandraTA-7b-instruct',
        profile: HTML_TAG_PROFILE
    });
    assertEqual(salamandraPrompt.messages[0].content, '', 'SalamandraTA keeps empty system prompt');
    assert(!salamandraPrompt.messages[1].content.includes('META:'), 'SalamandraTA omits META: header');

    const rewritePrompt = buildRewritePrompt({
        pack,
        sourceLang: 'en-US',
        targetLang: 'es-ES',
        model: 'gemma-4-e4b',
        currentTarget: 'Abrir',
        userMessage: 'Use adjective form'
    });
    assert(rewritePrompt.messages[1].content.includes('META: key: file.status.open'), 'rewrite prompt emits META: line');

    const salamandraRewrite = buildRewritePrompt({
        pack,
        sourceLang: 'en-US',
        targetLang: 'es-ES',
        model: 'salamandraTA-7b',
        currentTarget: 'Abrir',
        userMessage: 'Shorten'
    });
    assert(!salamandraRewrite.messages[1].content.includes('META:'), 'SalamandraTA rewrite omits META:');

    const batchPrompt = buildBatchTranslationPrompt({
        items: [
            { id: '12', source: 'Open', meta: 'key: file.status.open' },
            { id: '13', source: 'Close', meta: 'element: nav > button' }
        ],
        sourceLang: 'en-US',
        targetLang: 'es-ES'
    });
    assert(batchPrompt.messages[1].content.includes('META: 12: key: file.status.open | 13: element: nav > button'), 'batch prompt emits compact META:');
    const itemsMatch = batchPrompt.messages[1].content.match(/ITEMS:\n(\{[\s\S]*\})$/);
    const parsedPayload = itemsMatch ? JSON.parse(itemsMatch[1]) : null;
    assertEqual(parsedPayload?.['12'], 'Open', 'batch ITEMS payload stays pure id -> text');

    const leakCheck = validateAiCandidate({
        source: 'Open',
        candidate: 'META: key: file.status.open\nAbierto'
    });
    assert(!leakCheck.ok && leakCheck.issues.some((i) => i.code === 'prompt_header_leak'), 'validator rejects echoed META: header');
}

console.log('\nv2.5.0 Layer 2 — contextBrief helpers');
{
    const segments = Array.from({ length: 60 }, (_, i) => ({
        source: i === 5 ? 'Duplicate line' : i === 6 ? 'duplicate line' : `Segment text number ${i} about ticketing workflows.`,
        contextLabel: i < 20 ? `menu.item_${i}` : `ticket.status_${i}`
    }));
    const blocks = [
        { msgctxt: 'menu.open', comments: ['#. Top bar action'] },
        { msgctxt: 'ticket.open', comments: ['#. Ticket status'] },
        { structureKind: 'heading', structureLevel: 1, msgid: 'Support Console Guide' },
        { tagPath: 'body > h2', msgid: 'Managing Tickets' }
    ];
    const sample = sampleDocumentForContextBrief({
        fileName: 'support.po',
        format: 'po',
        sourceLang: 'en-US',
        targetLang: 'es-ES',
        segments,
        documentBlocks: blocks,
        maxSegments: 24,
        maxChars: 2400
    });
    assert(sample.sampledSegments.length > 0 && sample.sampledSegments.length <= 24, 'samples up to 24 segments');
    assert(sample.sampledSegments[0].includes('Segment text number 0'), 'sampling starts near beginning');
    assert(sample.sampledSegments[sample.sampledSegments.length - 1].includes('59'), 'sampling spans to end');
    const uniqueSampled = new Set(sample.sampledSegments.map((s) => s.toLowerCase()));
    assertEqual(uniqueSampled.size, sample.sampledSegments.length, 'sampled segments are deduplicated');
    assert(sample.keyPrefixes.includes('menu') && sample.keyPrefixes.includes('ticket'), 'extracts key prefixes');
    assert(sample.headings.includes('Support Console Guide') && sample.headings.includes('Managing Tickets'), 'extracts headings');
    assert(sample.comments.includes('Top bar action'), 'extracts cleaned comments');

    const enPrompt = buildContextBriefPrompt({ sample, uiLang: 'en', model: 'gemma-4-e4b' });
    assert(AI_CONTEXT_BRIEF_PROTOCOL.includes('untrusted'), 'context brief protocol marks FILE_SAMPLE untrusted');
    assert(enPrompt.messages[1].content.includes('WRITE_BRIEF_IN: English'), 'requests English brief for EN UI');

    const esPrompt = buildContextBriefPrompt({ sample, uiLang: 'es', model: 'gemma-4-e4b' });
    assert(esPrompt.messages[1].content.includes('WRITE_BRIEF_IN: Spanish'), 'requests Spanish brief for ES UI');

    const salBrief = buildContextBriefPrompt({ sample, uiLang: 'en', model: 'salamandraTA-7b' });
    assertEqual(salBrief.messages[0].content, '', 'SalamandraTA brief keeps empty system prompt');

    const messyReply = [
        '```markdown',
        'Here is a brief:',
        '* Domain: Customer support ticketing UI.',
        '• Tone: Concise, helpful, tú form for Spain.',
        '1. Ambiguity: "Open" is a button in menu.* and an adjective in status.*.',
        '- Conventions: Keep {count} placeholders unchanged.',
        '- Extra line five.',
        '- Dropped line six.',
        '```'
    ].join('\n');
    const cleaned = cleanContextBriefDraft(messyReply);
    const bullets = cleaned.split('\n');
    assertEqual(bullets.length, 5, 'caps cleaned brief to 5 bullets');
    assert(bullets.every((b) => b.startsWith('- ')), 'normalizes all bullets to "- "');
    assert(!cleaned.includes('Here is a brief') && !cleaned.includes('```'), 'strips code fences and preamble');
    assert(cleaned.length <= 580, 'cleaned brief fits budget');

    assertEqual(mergeContextBriefIntoNotes('', '- Bullet A', 'replace'), '- Bullet A', 'replace into empty notes');
    assertEqual(mergeContextBriefIntoNotes('Existing note', '- Bullet A', 'replace'), '- Bullet A', 'replace overwrites existing notes');
    assertEqual(mergeContextBriefIntoNotes('', '- Bullet A', 'append'), '- Bullet A', 'append into empty notes avoids blank line');
    assertEqual(mergeContextBriefIntoNotes('Existing note', '- Bullet A', 'append'), 'Existing note\n\n- Bullet A', 'append joins with blank line');
}

console.log('\nv2.5.0 Layer 3 — TM 100% context caution & contextKey');
{
    assertEqual(normalizeTmContextKey('Paragraph 12'), '', 'generic Paragraph 12 normalized to empty key');
    assertEqual(normalizeTmContextKey('file.status.open'), 'file.status.open', 'meaningful key preserved');

    const segs = [
        { blockId: 0, sentenceIndex: 0, source: 'File menu', contextLabel: 'menu.file.label' },
        { blockId: 1, sentenceIndex: 0, source: 'Open', contextLabel: 'menu.file.open' },
        { blockId: 2, sentenceIndex: 0, source: 'Save', contextLabel: 'menu.file.save' },
        { blockId: 3, sentenceIndex: 0, source: 'Status', contextLabel: 'file.status.label' },
        { blockId: 4, sentenceIndex: 0, source: 'Open', contextLabel: 'file.status.open' },
        { blockId: 5, sentenceIndex: 0, source: 'Closed', contextLabel: 'file.status.closed' }
    ];
    const menuCtx = buildSegmentNeighbors(segs, 1, 0);
    assertEqual(menuCtx.contextKey, 'menu.file.open', 'buildSegmentNeighbors returns contextKey');
    const statusCtx = buildSegmentNeighbors(segs, 4, 0);

    const savedEntry = {
        id: 1,
        origin: 'Main',
        source: 'Open',
        target: 'Abrir',
        prevSource: 'File menu',
        nextSource: 'Save',
        contextKey: 'menu.file.open',
        langPair: buildLangPair('en-US', 'es-ES')
    };

    assertEqual(scoreTmMatch(savedEntry, 'Open', { context: menuCtx }), 101, 'same key + neighbors → 101%');
    assertEqual(scoreTmMatch(savedEntry, 'Open', { context: statusCtx }), 100, 'different key + neighbors → 100%');
    assertEqual(
        scoreTmMatch(savedEntry, 'Open', {
            context: { prevSource: 'File menu', nextSource: 'Save', contextKey: 'file.status.open' }
        }),
        100,
        'different contextKey keeps score at 100% even when neighbors match'
    );

    const inCtxEval = evaluateTmContextMatch(savedEntry, menuCtx, 101);
    assertEqual(inCtxEval.status, 'in_context', '101% classified as in_context');
    assert(!inCtxEval.caution, '101% has caution=false');

    const diffEval = evaluateTmContextMatch(savedEntry, statusCtx, 100);
    assertEqual(diffEval.status, 'different_context', '100% with different key/neighbors classified as different_context');
    assert(diffEval.caution, '100% mismatch has caution=true');
    assert(
        diffEval.reasons.includes('key') && diffEval.reasons.includes('prev') && diffEval.reasons.includes('next'),
        'records all mismatch reasons (key, prev, next)'
    );

    const legacyEntry = { origin: 'Main', source: 'Open', target: 'Abrir', prevSource: '', nextSource: '' };
    const legacyEval = evaluateTmContextMatch(legacyEntry, statusCtx, 100);
    assertEqual(legacyEval.status, 'no_context', 'legacy contextless TMX row stays calm');
    assert(!legacyEval.caution, 'legacy contextless TMX row has caution=false');

    const fuzzyEval = evaluateTmContextMatch(savedEntry, statusCtx, 85);
    assertEqual(fuzzyEval.status, 'not_exact', 'fuzzy match has not_exact status');
    assert(!fuzzyEval.caution, 'fuzzy match has caution=false');

    const distinctMain = [
        savedEntry,
        {
            id: 2,
            origin: 'Main',
            source: 'Open',
            target: 'Abierto',
            prevSource: 'File menu',
            nextSource: 'Save',
            contextKey: 'file.status.open'
        }
    ];
    assertEqual(
        findMainTmEntryByContext(distinctMain, {
            source: 'Open',
            prevSource: 'File menu',
            nextSource: 'Save',
            contextKey: 'file.status.open'
        })?.id,
        2,
        'findMainTmEntryByContext distinguishes identical source by contextKey'
    );

    const tmx = generateTmxXml([savedEntry]);
    assert(tmx.includes('<prop type="x-context-key">menu.file.open</prop>'), 'TMX export writes x-context-key prop');
    const roundTrip = parseTmxToRows(tmx);
    assertEqual(roundTrip.rows[0].contextKey, 'menu.file.open', 'TMX import restores contextKey');

    // resolveTmContextKey prefers PO msgctxt over #: sourceRef and skips HTML synthetic keys
    const poBlocks = [
        { isHeader: true, msgid: '' },
        { isHeader: false, msgctxt: 'menu.file.open', sourceRef: 'src/ui/menu.js:18', msgid: 'Open' },
        { isHeader: false, msgctxt: 'button_4', tagPath: 'body > nav > button', msgid: 'Open' },
        { isHeader: false, msgctxt: 'story1::3', msgid: 'Open' }
    ];
    const poSeg = { blockId: 0, sentenceIndex: 0, source: 'Open', contextLabel: 'src/ui/menu.js:18' };
    assertEqual(
        resolveTmContextKey(poSeg, poBlocks),
        'menu.file.open',
        'resolveTmContextKey prefers PO msgctxt over sourceRef'
    );
    assertEqual(
        buildSegmentNeighbors([poSeg], 0, 0, poBlocks).contextKey,
        'menu.file.open',
        'buildSegmentNeighbors forwards documentBlocks msgctxt as contextKey'
    );
    const htmlSeg = { blockId: 1, sentenceIndex: 0, source: 'Open', contextLabel: 'body > nav > button' };
    assertEqual(
        resolveTmContextKey(htmlSeg, poBlocks),
        'body > nav > button',
        'resolveTmContextKey skips HTML synthetic msgctxt button_4'
    );
    const idmlSeg = { blockId: 2, sentenceIndex: 0, source: 'Open', contextLabel: 'story1::3' };
    assertEqual(
        resolveTmContextKey(idmlSeg, poBlocks),
        'story1',
        'resolveTmContextKey strips IDML ::index suffix'
    );
    assertEqual(
        resolveTmContextKey(poSeg, null),
        'src/ui/menu.js:18',
        'resolveTmContextKey falls back to contextLabel when documentBlocks absent'
    );

    // Pre-translate pickConsensusTmTarget blocks context-mismatched 100% TM matches
    assertEqual(
        pickConsensusTmTarget(
            [{ source: 'Open', target: 'Abrir', score: 100, prevSource: 'File menu', nextSource: 'Save', contextKey: 'menu.file.open' }],
            statusCtx
        ),
        null,
        'pickConsensusTmTarget refuses to auto-stage mismatched 100% match'
    );
    assertEqual(
        pickConsensusTmTarget(
            [{ source: 'Open', target: 'Abrir', score: 101, prevSource: 'File menu', nextSource: 'Save', contextKey: 'menu.file.open' }],
            menuCtx
        )?.target,
        'Abrir',
        'pickConsensusTmTarget still auto-stages 101% in-context match'
    );
    assertEqual(
        pickConsensusTmTarget(
            [{ source: 'Open', target: 'Abrir', score: 100, prevSource: '', nextSource: '' }],
            statusCtx
        )?.target,
        'Abrir',
        'pickConsensusTmTarget still auto-stages contextless legacy 100% match'
    );

    // cleanContextBriefDraft strips echoed prompt labels
    const echoedBrief = cleanContextBriefDraft([
        'PAIR: en-US→es-ES',
        'WRITE_BRIEF_IN: Spanish',
        'FILE_SAMPLE:',
        '- Domain: Support UI.',
        '- Tone: Concise tú form.'
    ].join('\n'));
    assert(
        !echoedBrief.includes('PAIR:') && !echoedBrief.includes('WRITE_BRIEF_IN:') && !echoedBrief.includes('FILE_SAMPLE:'),
        'cleanContextBriefDraft strips echoed prompt wrapper lines'
    );
    assertEqual(echoedBrief, '- Domain: Support UI.\n- Tone: Concise tú form.', 'cleanContextBriefDraft preserves clean bullets');
}

console.log(`\ncontextAwareV250: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
