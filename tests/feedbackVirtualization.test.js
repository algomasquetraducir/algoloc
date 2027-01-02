// tests/feedbackVirtualization.test.js
// Verifies Constructive Review and QA virtualization fixes when active/edited segments
// are scrolled off-screen (not mounted in #editor-container).

import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';

const dom = new JSDOM(`<!doctype html><html><body>
  <div id="editor-app">
    <button data-editor-tab="feedback">Review</button>
    <div id="editor-container"></div>
    <div id="tab-feedback">
      <div id="feedback-panel">
        <div class="panel-header is-hidden" hidden></div>
        <div class="mode-panel-body"></div>
      </div>
    </div>
  </div>
</body></html>`, { url: 'http://localhost:5183/' });

globalThis.window = dom.window;
globalThis.document = dom.window.document;
globalThis.HTMLElement = dom.window.HTMLElement;
globalThis.HTMLFormElement = dom.window.HTMLFormElement;
globalThis.HTMLTextAreaElement = dom.window.HTMLTextAreaElement;
globalThis.Element = dom.window.Element;
globalThis.Event = dom.window.Event;
globalThis.localStorage = dom.window.localStorage;
globalThis.sessionStorage = dom.window.sessionStorage;

const {
    hydrateEditorStore,
    setActiveSegmentId,
    getActiveSegmentId,
    getActiveEditorSegment,
    getEditorSegmentById,
    clearEditorStore
} = await import('../src/ui/editorStore.js');

const {
    setQaRunResults,
    getQaSegmentDisplayIndex,
    clearQaState
} = await import('../src/core/qaState.js');

let passed = 0;
function test(name, fn) {
    return Promise.resolve()
        .then(fn)
        .then(() => {
            passed += 1;
            console.log(`  PASS  ${name}`);
        });
}

console.log('feedbackVirtualization.test.js');

await test('editorStore tracks active segment when off-screen (not mounted in DOM)', () => {
    clearEditorStore();
    hydrateEditorStore([
        { id: 101, blockId: 1, sentenceIndex: 0, contextLabel: 'intro', source: 'One', target: 'Uno' },
        { id: 102, blockId: 2, sentenceIndex: 0, contextLabel: 'body', source: 'Two', target: 'Dos' },
        { id: 103, blockId: 3, sentenceIndex: 0, contextLabel: 'outro', source: 'Three', target: 'Tres' }
    ]);

    // No rows are mounted in #editor-container at all.
    assert.equal(document.querySelector('#editor-container .segment-row.state-active'), null);

    setActiveSegmentId(103);
    assert.equal(getActiveSegmentId(), 103);
    const active = getActiveEditorSegment();
    assert.ok(active);
    assert.equal(active.id, 103);
    assert.equal(active.displayId, 3);
    assert.equal(getEditorSegmentById(103)?.contextLabel, 'outro');
});

await test('qaState stores 1-based document display indices and clears on reset', () => {
    const segs = [
        { id: 101, blockId: 1, sentenceIndex: 0, source: 'One', target: 'Uno' },
        { id: 102, blockId: 2, sentenceIndex: 0, source: 'Two', target: '' },
        { id: 103, blockId: 3, sentenceIndex: 0, source: 'Three', target: 'Tres' }
    ];
    setQaRunResults([{ checkId: 'empty_target', severity: 'warning', segmentId: 102, messageKey: 'qa_issue_empty_target' }], segs);
    assert.equal(getQaSegmentDisplayIndex(101), 1);
    assert.equal(getQaSegmentDisplayIndex(102), 2);
    assert.equal(getQaSegmentDisplayIndex(103), 3);

    clearQaState();
    assert.equal(getQaSegmentDisplayIndex(102), undefined);
});

await test('feedbackPanel source reads active segment from editorStore and flushes live edits on report export', async () => {
    const fs = await import('node:fs');
    const src = fs.readFileSync(new URL('../src/ui/feedbackPanel.js', import.meta.url), 'utf8');
    assert.match(src, /getStoreActiveSegmentId\(\)/, 'feedbackPanel must check editorStore active segment first');
    assert.match(src, /flushMountedTargetToStore\(\)/, 'handleExportReport must flush mounted target before building report');
    assert.match(src, /composeState\?\.segmentId \|\| getActiveSegmentId\(\)/, 'onPanelSubmit must preserve composeState.segmentId');

    const editorSrc = fs.readFileSync(new URL('../src/ui/editor.js', import.meta.url), 'utf8');
    assert.match(editorSrc, /const currentActiveId = getActiveSegmentId\(\);/, 'ensureFirstSegmentActive must preserve off-screen active segment');
});

const { buildFeedbackReportHtml } = await import('../src/core/feedbackReport.js');

await test('buildFeedbackReportHtml renders consistent tag-safe word-level diffs and all 4 statuses', () => {
    const html = buildFeedbackReportHtml({
        projectName: 'sample.po',
        sourceLang: 'en',
        targetLang: 'es-ES',
        segments: [
            {
                id: 1,
                blockId: 1,
                sentenceIndex: 0,
                contextLabel: 'intro',
                source: 'Click <b>Save</b> now.',
                target: 'Pulsa <b>Guardar</b> ahora.',
                reviewPreviousTarget: 'Haz <b>Guardar</b> ahora.'
            },
            {
                id: 2,
                blockId: 2,
                sentenceIndex: 0,
                contextLabel: 'body',
                source: 'Open file',
                target: 'Abrir fichero',
                reviewPreviousTarget: 'Abrir archivo'
            },
            {
                id: 3,
                blockId: 3,
                sentenceIndex: 0,
                contextLabel: 'note',
                source: 'Cancel',
                target: 'Cancelar',
                reviewPreviousTarget: null
            },
            {
                id: 4,
                blockId: 4,
                sentenceIndex: 0,
                contextLabel: 'same',
                source: 'OK',
                target: 'Aceptar',
                reviewPreviousTarget: null
            }
        ],
        feedback: [
            { id: 10, segmentId: 1, category: 'fluency', severity: 'minor', comment: 'More natural verb.' },
            { id: 11, segmentId: 3, category: 'kudos', severity: 'preferential', comment: 'Nice choice.' }
        ],
        t: (k) => k,
        lang: 'en'
    });

    // Word-level diff keeps full words intact rather than character confetti, and tags stay escaped/atomic.
    assert.match(html, /<del class="diff-del">Haz<\/del><ins class="diff-ins">Pulsa<\/ins>/);
    assert.match(html, /&lt;b&gt;Guardar&lt;\/b&gt;/);
    assert.match(html, /<del class="diff-del">archivo<\/del><ins class="diff-ins">fichero<\/ins>/);
    assert.match(html, /data-status="edited_with_feedback"/);
    assert.match(html, /data-status="edited_no_feedback"/);
    assert.match(html, /data-status="feedback_only"/);
    assert.match(html, /data-status="unchanged"/);
    assert.ok(!html.includes('fonts.googleapis.com'), 'report must stay 100% offline with no external font requests');
    assert.match(html, /@media print/);
    assert.match(html, /\.fb-comment\s*\{[^}]*font-family:\s*inherit/);
});

console.log(`\n${passed} passed`);
