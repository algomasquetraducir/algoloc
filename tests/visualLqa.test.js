// tests/visualLqa.test.js
// Tests Visual LQA image scaling, prompt/parser/memory hints, WebGPU & LM Studio multimodal
// paths, OOM retry fallback, Screenshot Room batch/single UI, pinning, AI mark replacement, and HTML report.

import { JSDOM } from 'jsdom';

const dom = new JSDOM(`<!DOCTYPE html>
<html lang="en">
<body>
  <div id="editor-app">
    <section id="screenshot-room" class="screenshot-room" hidden aria-labelledby="screenshot-room-title">
      <div class="screenshot-room-bar">
        <button type="button" class="btn-secondary btn-panel-action" id="screenshot-room-back">Back to start</button>
        <div class="screenshot-room-heading">
          <h2 id="screenshot-room-title" class="screenshot-room-title">Screenshots</h2>
          <span id="screenshot-room-subtitle" class="screenshot-room-subtitle" hidden></span>
        </div>
        <div class="screenshot-room-bar-actions">
          <div id="screenshot-lang-pair" class="shot-lang-pair" hidden></div>
          <button type="button" class="btn-secondary btn-panel-action" id="screenshot-room-report">Download report</button>
        </div>
      </div>
      <div id="screenshot-ai-banner" class="screenshot-ai-banner" role="status" aria-live="polite" hidden></div>
      <div class="screenshot-room-body">
        <div class="screenshot-stage" id="screenshot-stage"></div>
        <div class="resizer-v screenshot-resizer-v" id="screenshot-resizer-v" role="separator" aria-orientation="vertical" aria-label="Resize side panel" hidden></div>
        <aside class="screenshot-side">
          <form class="screenshot-form" id="screenshot-form"></form>
        </aside>
      </div>
    </section>
    <input type="file" id="screenshotFolderInput" webkitdirectory directory multiple>
    <input type="file" id="screenshotFilesInput" multiple>
    <input type="file" id="screenshotSetupAddInput" multiple>
    <div id="toast-container" class="hidden"><div id="app-toast"><span id="app-toast-text"></span></div></div>
  </div>
</body>
</html>`, { url: 'https://algoloc.test/' });

global.window = dom.window;
global.document = dom.window.document;
global.HTMLElement = dom.window.HTMLElement;
global.Element = dom.window.Element;
global.HTMLButtonElement = dom.window.HTMLButtonElement;
global.HTMLTextAreaElement = dom.window.HTMLTextAreaElement;
global.HTMLInputElement = dom.window.HTMLInputElement;
global.Event = dom.window.Event;
global.KeyboardEvent = dom.window.KeyboardEvent;
global.MouseEvent = dom.window.MouseEvent;
global.WheelEvent = dom.window.WheelEvent;
global.CustomEvent = dom.window.CustomEvent;
global.File = dom.window.File;
global.Blob = dom.window.Blob;

const memLocal = new Map();
const memSession = new Map();
globalThis.localStorage = {
    getItem: (k) => (memLocal.has(k) ? memLocal.get(k) : null),
    setItem: (k, v) => memLocal.set(k, String(v)),
    removeItem: (k) => memLocal.delete(k)
};
globalThis.sessionStorage = {
    getItem: (k) => (memSession.has(k) ? memSession.get(k) : null),
    setItem: (k, v) => memSession.set(k, String(v)),
    removeItem: (k) => memSession.delete(k)
};

let blobSeq = 1;
const origCreateUrl = global.URL.createObjectURL;
const origRevokeUrl = global.URL.revokeObjectURL;
global.URL.createObjectURL = () => `blob:vlqa-${blobSeq++}`;
global.URL.revokeObjectURL = () => {};

const {
    computeScaledDimensions,
    uint8ToBase64,
    parseSvgDimensions,
    prepareVisualLqaImage
} = await import('../src/core/ai/visualImage.js');
const {
    buildVisualLqaMessages,
    parseVisualLqaResponse,
    mergeVisualLqaIssues,
    getVisualLqaMemoryHint,
    runVisualLqaOnPair
} = await import('../src/core/ai/visualLqa.js');
const {
    sendWebGpuChat,
    isWebGpuVisionLoaded,
    releaseWebGpuVisionEngine,
    getWebGpuEngineState,
    _configureWebGpuForTesting,
    _resetWebGpuStateForTesting
} = await import('../src/core/ai/providers/webgpu.js');
const {
    sendLmStudioChat,
    formatLmStudioMessageContent
} = await import('../src/core/ai/providers/lmstudio.js');
const { createAiError } = await import('../src/core/ai/providers/errors.js');
const {
    FEEDBACK_CATEGORIES,
    SCREENSHOT_FEEDBACK_CATEGORIES,
    normalizeScreenshotCategory,
    feedbackCategoryLabelKey,
    feedbackCategoryHintKey
} = await import('../src/core/feedbackTaxonomy.js');
const { resolveEscapeAction } = await import('../src/core/screenshotState.js');
const { buildScreenshotReportHtml } = await import('../src/core/screenshotReport.js');
const { t } = await import('../src/core/i18n.js');
const { getState, setState } = await import('../src/core/state.js');
const { getAiProvider, setAiProvider, setAiModel, setAiConnected, getAiModel, isAiReady } = await import('../src/core/aiSettings.js');
const {
    initScreenshotRoom,
    openScreenshotFiles,
    closeScreenshotRoom,
    refreshScreenshotLanguage,
    _setVisualLqaRunnerForTesting,
    _getScreenshotLangPairForTesting
} = await import('../src/ui/screenshotRoom.js');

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
    assert(actual === expected, `${message} (expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)})`);
}

function makeImgFile(name) {
    return new File(['<svg viewBox="0 0 640 400"></svg>'], name, { type: 'image/svg+xml' });
}

function stubTargetFrameRects() {
    const stage = document.getElementById('screenshot-stage');
    stage.querySelectorAll('.shot-frame, .shot-zoom').forEach((el) => {
        el.getBoundingClientRect = () => ({ left: 0, top: 0, width: 400, height: 300, right: 400, bottom: 300 });
    });
}

function dispatchPointer(el, type, { clientX = 100, clientY = 100, button = 0, pointerId = 1 } = {}) {
    const ev = new dom.window.MouseEvent(type, { bubbles: true, cancelable: true, clientX, clientY, button });
    Object.defineProperty(ev, 'pointerId', { value: pointerId });
    el.dispatchEvent(ev);
}

console.log('\n── visualLqa.test.js ──\n');

console.log('1. visualImage.js scaling & base64');
{
    const land = computeScaledDimensions(2048, 1024, 1024);
    assertEqual(land.width, 1024, 'scales landscape width to 1024');
    assertEqual(land.height, 512, 'scales landscape height proportionally');

    const port = computeScaledDimensions(600, 1800, 1024);
    assertEqual(port.height, 1024, 'scales portrait height to 1024');
    assertEqual(port.width, 341, 'scales portrait width proportionally');

    const small = computeScaledDimensions(640, 400, 1024);
    assertEqual(small.width, 640, 'does not upscale small width');
    assertEqual(small.height, 400, 'does not upscale small height');

    const fallback = computeScaledDimensions(0, 0, 1024);
    assertEqual(fallback.width, 640, 'falls back cleanly on zero width');
    assertEqual(fallback.height, 400, 'falls back cleanly on zero height');

    assertEqual(uint8ToBase64(new Uint8Array([72, 105])), 'SGk=', 'encodes Uint8Array to base64');
    const svgDims = parseSvgDimensions('<svg viewBox="0 0 800 500"></svg>');
    assertEqual(svgDims?.width, 800, 'parses SVG viewBox width');
    assertEqual(svgDims?.height, 500, 'parses SVG viewBox height');

    const prepared = await prepareVisualLqaImage(new Blob(['abc'], { type: 'image/png' }), {
        maxLongEdge: 768,
        rasterizer: async (_blob, edge) => ({
            bytes: new Uint8Array([1, 2, 3]),
            mimeType: 'image/png',
            width: edge,
            height: 480
        })
    });
    assertEqual(prepared.mimeType, 'image/png', 'prepareVisualLqaImage preserves mimeType');
    assert(prepared.dataUrl.startsWith('data:image/png;base64,'), 'prepareVisualLqaImage builds dataUrl');
    assertEqual(prepared.width, 768, 'prepareVisualLqaImage forwards maxLongEdge');
}

console.log('\n2. taxonomy, prompt builder, parser & memory hint');
{
    assert(!FEEDBACK_CATEGORIES.includes('layout'), 'document FEEDBACK_CATEGORIES remains unchanged');
    assert(SCREENSHOT_FEEDBACK_CATEGORIES.includes('layout'), 'SCREENSHOT_FEEDBACK_CATEGORIES includes layout');
    assertEqual(normalizeScreenshotCategory('Layout'), 'layout', 'normalizeScreenshotCategory accepts layout');
    assertEqual(feedbackCategoryLabelKey('layout'), 'feedback_category_layout', 'resolves layout label key');
    assertEqual(feedbackCategoryHintKey('layout'), 'feedback_category_layout_hint', 'resolves layout hint key');

    const fakeImg = { bytes: new Uint8Array([1]), mimeType: 'image/png', dataUrl: 'data:image/png;base64,AQ==' };
    const msgs = buildVisualLqaMessages({
        sourceImage: fakeImg,
        targetImage: fakeImg,
        sourceLang: 'en-US',
        targetLang: 'es-ES',
        glossaryHits: [{ term: 'Save', target: 'Guardar' }],
        uiLang: 'es'
    });
    assertEqual(msgs[0].role, 'system', 'system message comes first');
    assert(msgs[0].content.includes('untrusted data'), 'system message includes untrusted data boundary');
    const tailText = msgs[1].content.at(-1).text;
    assert(tailText.includes('LOCALE:'), 'emits LOCALE rule for es-ES');
    assert(tailText.includes('Save→Guardar'), 'injects compact glossary');
    assert(tailText.includes('Spanish'), 'requests Spanish comments when uiLang is es');

    const parsedClean = parseVisualLqaResponse(JSON.stringify({
        issues: [
            { category: 'truncation', severity: 'high', quoted: 'Exportar archivo traducido', comment: 'Text overflows button.', shouldRead: 'Exportar' },
            { category: 'untranslated', severity: 'major', quoted: 'Save changes', comment: 'Button not translated.', shouldRead: 'Guardar cambios' },
            { category: 'truncation', severity: 'high', quoted: 'Exportar archivo traducido', comment: 'Duplicate.', shouldRead: 'Exportar' },
            { category: 'kudos', severity: 'low', quoted: 'Ajustes', comment: 'Nice!' }
        ]
    }));
    assertEqual(parsedClean.length, 2, 'deduplicates issues and drops kudos');
    assertEqual(parsedClean[0].category, 'layout', 'maps truncation alias to layout');
    assertEqual(parsedClean[0].severity, 'major', 'maps high severity to major');
    assertEqual(parsedClean[1].category, 'meaning', 'maps untranslated alias to meaning');

    const parsedFenced = parseVisualLqaResponse(
        'Here is the result:\n```json\n{"issues":[{"category":"spelling","severity":"minor","source":"Notifications","quoted":"Notificasiones","comment":"Typo.","shouldRead":"Notificaciones"},{"category":"linguistic","severity":"minor","source":"Notifications","quoted":"Notificaciones","comment":"No-op hallucination.","shouldRead":"Notificaciones"},{"category":"linguistic","severity":"minor","source":"Close","quoted":"Cerrar","comment":"Suggests source word.","shouldRead":"Close"}]}\n```',
        { sourceLang: 'en-US', targetLang: 'es-ES' }
    );
    assertEqual(parsedFenced.length, 1, 'parses fenced JSON response and drops no-op and source-revert hallucinations');
    assertEqual(parsedFenced[0].category, 'linguistic', 'maps spelling alias to linguistic');

    assertEqual(parseVisualLqaResponse('{"issues":[]}').length, 0, 'handles empty issues array');
    assertEqual(parseVisualLqaResponse('not valid json at all').length, 0, 'fails safely on malformed output');

    assertEqual(getVisualLqaMemoryHint({ providerId: 'webgpu', model: 'gemma-4-12b', deviceMemory: 16 }), '12b_tight_ram', 'warns for 12B on 16 GB');
    assertEqual(getVisualLqaMemoryHint({ providerId: 'webgpu', model: 'gemma-4-12b', deviceMemory: 32 }), '', 'no warning for 12B on 32 GB');
    assertEqual(getVisualLqaMemoryHint({ providerId: 'webgpu', model: 'gemma-4-e4b', deviceMemory: 8 }), '', 'no warning for E4B');
    assertEqual(getVisualLqaMemoryHint({ providerId: 'lmstudio', model: 'gemma-4-12b', deviceMemory: 8 }), '', 'no warning for LM Studio');

    const layoutMsgs = buildVisualLqaMessages({ sourceImage: fakeImg, targetImage: fakeImg, sourceLang: 'en-US', targetLang: 'es-ES', uiLang: 'en', pass: 'layout' });
    assert(layoutMsgs[0].content.includes('overflowing'), 'layout pass focuses on visual overflow defects');
    assert(!layoutMsgs[1].content.at(-1).text.includes('GLOSSARY:'), 'layout pass omits glossary bloat');

    const lingMsgs = buildVisualLqaMessages({ sourceImage: fakeImg, targetImage: fakeImg, sourceLang: 'en-US', targetLang: 'es-ES', glossaryHits: [{ term: 'Save', target: 'Guardar' }], uiLang: 'en', pass: 'linguistic' });
    assert(lingMsgs[1].content.at(-1).text.includes('LOCALE:'), 'linguistic pass keeps LOCALE rule');
    assert(lingMsgs[1].content.at(-1).text.includes('Save→Guardar'), 'linguistic pass keeps glossary');

    const merged = mergeVisualLqaIssues(
        [{ category: 'layout', severity: 'major', quoted: 'Guardar', comment: 'Overflow', shouldRead: '' }],
        [
            { category: 'layout', severity: 'major', quoted: 'Guardar', comment: 'Duplicate overflow', shouldRead: '' },
            { category: 'meaning', severity: 'major', quoted: 'Delete', comment: 'Untranslated', shouldRead: 'Eliminar' }
        ]
    );
    assertEqual(merged.length, 2, 'mergeVisualLqaIssues deduplicates across passes');
}

console.log('\n3. WebGPU multimodal engine swap & OOM retry');
{
    await _resetWebGpuStateForTesting();
    const createConfigs = [];
    const sentPayloads = [];
    let closedConvs = 0;
    let engineCloses = 0;

    _configureWebGpuForTesting({
        idleMs: 10000,
        loader: async () => ({
            Backend: { GPU: 'GPU_ENUM' },
            loadLiteRtLm: async () => {},
            setupDefaultWebGpuDevice: async () => {},
            getDefaultModelCache: () => ({ list: async () => [] }),
            Engine: {
                create: async (cfg) => {
                    createConfigs.push(cfg);
                    return {
                        close: async () => { engineCloses += 1; },
                        createConversation: async (convCfg) => {
                            assert(convCfg.samplerConfig.k === 40 && convCfg.samplerConfig.p === 0.95, 'keeps mandatory samplerConfig');
                            return {
                                close: async () => { closedConvs += 1; },
                                sendMessageStream: (payload, opts) => {
                                    sentPayloads.push({ payload, opts });
                                    return new ReadableStream({
                                        start(controller) {
                                            controller.enqueue({ content: '{"issues":[]}' });
                                            controller.close();
                                        }
                                    });
                                }
                            };
                        }
                    };
                }
            }
        })
    });

    // First create text-only engine
    await sendWebGpuChat({ model: 'gemma-4-e2b' }, { messages: [{ role: 'user', content: 'Hi' }] });
    assertEqual(createConfigs.length, 1, 'creates text-only engine first');
    assert(createConfigs[0].visionBackend === undefined, 'text-only engine omits visionBackend');
    assert(!isWebGpuVisionLoaded(), 'vision not loaded initially');

    // Now send multimodal request -> unloads text-only and recreates with visionBackend
    const imgBytes = new Uint8Array([9, 8, 7]);
    await sendWebGpuChat(
        { model: 'gemma-4-e2b' },
        {
            messages: [
                { role: 'system', content: 'SYS' },
                {
                    role: 'user',
                    content: [
                        { type: 'text', text: 'SOURCE' },
                        { type: 'image', data: imgBytes, mimeType: 'image/png', dataUrl: 'data:image/png;base64,CQgH' }
                    ]
                }
            ],
            maxNumImages: 2,
            maxVisionTokensPerImage: 280
        }
    );
    assertEqual(engineCloses, 1, 'unloads text-only engine before creating vision engine');
    assertEqual(createConfigs[1].visionBackend, 'GPU_ENUM', 'passes visionBackend: Backend.GPU');
    assertEqual(createConfigs[1].maxNumImages, 2, 'passes maxNumImages: 2');
    assertEqual(createConfigs[1].maxVisionTokensPerImage, 280, 'passes maxVisionTokensPerImage: 280');
    assert(createConfigs[1].maxNumTokens === undefined, 'does not override maxNumTokens');
    assert(isWebGpuVisionLoaded(), 'marks engine as vision-loaded');
    assert(Array.isArray(sentPayloads[1].payload.content), 'sends multimodal content array');
    assert(sentPayloads[1].payload.content[1].data instanceof Uint8Array, 'passes Uint8Array image bytes to LiteRT-LM');
    assertEqual(sentPayloads[1].opts.thinkingConfig.enableThinking, false, 'keeps thinkingConfig disabled');
    assertEqual(closedConvs, 2, 'closes fresh Conversation in finally');

    await releaseWebGpuVisionEngine();
    assertEqual(getWebGpuEngineState().state, 'unloaded', 'releaseWebGpuVisionEngine unloads vision engine');
    assert(!isWebGpuVisionLoaded(), 'vision flag reset after release');

    // OOM device_lost retry in runVisualLqaOnPair
    const calls = [];
    const retried = await runVisualLqaOnPair({
        source: 's',
        target: 't',
        providerId: 'webgpu',
        credentials: { model: 'gemma-4-e4b' },
        passes: 'single',
        prepareImageImpl: async (_src, opts) => {
            calls.push({ edge: opts.maxLongEdge });
            return { bytes: new Uint8Array([1]), mimeType: 'image/png', dataUrl: 'data:image/png;base64,AQ==' };
        },
        sendChatImpl: async (_pid, _creds, req) => {
            calls.push({ visionTokens: req.maxVisionTokensPerImage });
            if (calls.filter((c) => c.visionTokens).length === 1) {
                throw createAiError({ code: 'device_lost', message: 'lost', retryable: true, provider: 'webgpu' });
            }
            return { text: '{"issues":[{"category":"overlap","severity":"major","quoted":"Sincronizado","comment":"Overlaps heading.","shouldRead":""}]}', model: 'gemma-4-e4b' };
        }
    });
    assertEqual(retried.downgradedRetry, true, 'retries automatically on WebGPU device_lost');
    assert(calls.some((c) => c.edge === 768), 'retry downscales image to 768px');
    assert(calls.some((c) => c.visionTokens === 280), 'retry lowers vision tokens to 280');
    assertEqual(retried.issues[0].category, 'layout', 'retry parses returned layout issue');

    // Automatic two-pass prepares images once, calls onPass, and runs layout + linguistic sequentially
    let prepCount = 0;
    let chatCount = 0;
    const seenPasses = [];
    const autoRes = await runVisualLqaOnPair({
        source: 's',
        target: 't',
        sourceLang: 'en-US',
        targetLang: 'es-ES',
        providerId: 'webgpu',
        credentials: { model: 'gemma-4-e4b' },
        onPass: (pass) => seenPasses.push(pass),
        prepareImageImpl: async () => {
            prepCount += 1;
            return { bytes: new Uint8Array([1]), mimeType: 'image/png', dataUrl: 'data:image/png;base64,AQ==' };
        },
        sendChatImpl: async (_pid, _creds, req) => {
            chatCount += 1;
            if (req.messages[0].content.includes('visual or untranslated')) {
                return { text: '{"issues":[{"category":"layout","severity":"major","quoted":"Guardar config","comment":"Overflow","shouldRead":""}]}', model: 'gemma-4-e4b' };
            }
            return { text: '{"issues":[{"category":"linguistic","severity":"minor","source":"Privacy","quoted":"Privacida","comment":"Typo","shouldRead":"Privacidad"}]}', model: 'gemma-4-e4b' };
        }
    });
    assertEqual(prepCount, 2, 'two-pass prepares source+target once (not twice)');
    assertEqual(chatCount, 2, 'two-pass runs layout and linguistic passes');
    assertEqual(seenPasses.join(','), 'layout,linguistic', 'onPass fires layout then linguistic');
    assertEqual(autoRes.passesRun, 2, 'reports passesRun: 2');
    assertEqual(autoRes.issues.length, 2, 'merges issues from both passes');
}

console.log('\n4. LM Studio multimodal serialization & vision_unsupported error');
{
    const formatted = formatLmStudioMessageContent([
        { type: 'text', text: 'Look' },
        { type: 'image', dataUrl: 'data:image/png;base64,AQ==', mimeType: 'image/png' }
    ]);
    assertEqual(formatted[1].type, 'image_url', 'maps image part to image_url');
    assertEqual(formatted[1].image_url.url, 'data:image/png;base64,AQ==', 'forwards dataUrl to LM Studio');

    let postedBody = null;
    await sendLmStudioChat(
        { baseUrl: 'http://127.0.0.1:1234', model: 'llava' },
        {
            messages: [
                {
                    role: 'user',
                    content: [
                        { type: 'text', text: 'Check' },
                        { type: 'image', dataUrl: 'data:image/png;base64,AQ==' }
                    ]
                }
            ],
            fetchImpl: async (_url, init) => {
                postedBody = JSON.parse(init.body);
                return new Response(JSON.stringify({ choices: [{ message: { content: '{"issues":[]}' } }] }), {
                    status: 200,
                    headers: { 'Content-Type': 'application/json' }
                });
            }
        }
    );
    assertEqual(postedBody.top_p, 0.95, 'sends top_p: 0.95 to LM Studio');
    assertEqual(postedBody.reasoning_effort, 'none', 'sends reasoning_effort: none to LM Studio');
    assertEqual(postedBody.messages[0].content[1].type, 'image_url', 'posts image_url payload');

    let caughtVisionErr = null;
    try {
        await sendLmStudioChat(
            { baseUrl: 'http://127.0.0.1:1234', model: 'text-only' },
            {
                messages: [
                    {
                        role: 'user',
                        content: [
                            { type: 'text', text: 'Check' },
                            { type: 'image', dataUrl: 'data:image/png;base64,AQ==' }
                        ]
                    }
                ],
                fetchImpl: async () => new Response(JSON.stringify({ error: { message: 'Model does not support image input (missing mmproj)' } }), {
                    status: 400,
                    headers: { 'Content-Type': 'application/json' }
                })
            }
        );
    } catch (err) {
        caughtVisionErr = err;
    }
    assertEqual(caughtVisionErr?.code, 'vision_unsupported', 'surfaces vision_unsupported error for non-vision LM Studio model');
}

console.log('\n5. Screenshot Room UI: batch, single, Cancel, pinning, AI replacement & report');
{
    assertEqual(
        resolveEscapeAction({ view: 'review', activeId: 1, editing: false, isBlank: false, typing: false, deleteArmed: false, pinningMark: true }),
        'cancel-pinning',
        'Escape cancels pin placement before deselecting'
    );

    initScreenshotRoom();
    let runCount = 0;
    _setVisualLqaRunnerForTesting(async ({ target }) => {
        runCount += 1;
        if (String(target).endsWith('test-2')) {
            return {
                issues: [
                    { category: 'layout', severity: 'major', quoted: 'Exportar archivo traducido', comment: 'Overflows button', shouldRead: 'Exportar' }
                ]
            };
        }
        return {
            issues: [
                { category: 'meaning', severity: 'major', quoted: 'Save changes', comment: 'Untranslated button', shouldRead: 'Guardar cambios' }
            ]
        };
    });

    const prevAiProvider = getAiProvider();
    setAiProvider('webgpu');
    await openScreenshotFiles(
        [
            { source: makeImgFile('en_01.svg'), target: makeImgFile('es_01.svg') },
            { source: makeImgFile('en_02.svg'), target: makeImgFile('es_02.svg') }
        ],
        { persist: false, sourceLang: 'en', targetLang: 'es' }
    );
    assertEqual(_getScreenshotLangPairForTesting().sourceLang, 'en', 'stores sourceLang');
    assertEqual(_getScreenshotLangPairForTesting().targetLang, 'es', 'stores targetLang');

    const stage = document.getElementById('screenshot-stage');
    const form = document.getElementById('screenshot-form');
    const banner = document.getElementById('screenshot-ai-banner');
    assert(banner.hidden, 'top AI banner stays hidden now that dedicated Local AI card owns status');
    const overviewAiCard = form.querySelector('.shot-ai-card.is-overview');
    const reportBtn = document.getElementById('screenshot-room-report');
    assertEqual(reportBtn?.getAttribute('aria-disabled'), 'true', 'Download report is aria-disabled when 0 screens are reviewed');
    assert(Boolean(reportBtn?.getAttribute('data-tooltip')), 'disabled Download report shows tooltip');
    assert(Boolean(overviewAiCard), 'Overview renders dedicated Local AI card inside right sidebar rail');
    assert(Boolean(overviewAiCard.querySelector('.ai-model-info-btn')), 'Overview ready Local AI card renders (i) tier info hint for WebGPU');
    const checkAllBtn = overviewAiCard.querySelector('[data-shot="ai-check-all"]');
    assertEqual(checkAllBtn?.textContent.trim(), 'Check all screenshots with AI', 'Overview Local AI card shows Check all screenshots with AI button');

    // Dragging the vertical resizer updates --shot-side-width and persists it
    const roomBody = document.querySelector('.screenshot-room-body');
    const resizer = document.getElementById('screenshot-resizer-v');
    assert(resizer && !resizer.hidden, 'Overview shows vertical side panel resizer');
    const origGetRect = roomBody.getBoundingClientRect;
    roomBody.getBoundingClientRect = () => ({ left: 0, right: 1200, top: 0, bottom: 800, width: 1200, height: 800 });
    try {
        dispatchPointer(resizer, 'pointerdown', { clientX: 840, clientY: 200 });
        dispatchPointer(document, 'pointermove', { clientX: 780, clientY: 200 });
        dispatchPointer(document, 'pointerup', { clientX: 780, clientY: 200 });
    } finally {
        roomBody.getBoundingClientRect = origGetRect;
    }
    const resizedWidth = roomBody.style.getPropertyValue('--shot-side-width');
    assertEqual(resizedWidth, '404px', 'dragging resizer updates --shot-side-width');
    assertEqual(localStorage.getItem('algoloc_shot_side_width'), '404', 'resizer persists side width in localStorage');

    // Run batch check across both screens
    checkAllBtn.click();
    await new Promise((r) => setTimeout(r, 30));
    assertEqual(runCount, 2, 'batch ran on both pairs');
    assertEqual(reportBtn?.getAttribute('aria-disabled'), 'false', 'Download report enables once at least one screen has issues');
    assert(!reportBtn?.getAttribute('data-tooltip'), 'enabled Download report clears disabled tooltip');
    assert(form.querySelector('.shot-ai-card-notice.is-info')?.textContent.includes('2'), 'Local AI card summarizes completed batch');
    assertEqual(form.querySelector('.shot-ai-banner-close')?.getAttribute('aria-label'), 'Close', 'notice dismiss button uses Close aria-label');
    const prevLang = getState('currentLanguage');
    setState({ currentLanguage: 'es' });
    refreshScreenshotLanguage();
    const esNotice = form.querySelector('.shot-ai-card-notice.is-info')?.textContent || '';
    assert(esNotice.includes('revisado') && esNotice.includes('IA'), 'active batch notice re-translates live when switching language to Spanish');
    setState({ currentLanguage: prevLang || 'en' });
    refreshScreenshotLanguage();

    // Open screen 1 -> see clean viewing toolbar (no AI controls), Hide marks disabled for unpinned AI issues, and Local AI card in sidebar
    stage.querySelector('[data-shot="open"][data-pair="0"]').click();
    assert(!stage.querySelector('.shot-nav-tools [data-shot^="ai-"]'), 'Review image toolbar contains zero AI controls');
    assert(stage.querySelector('[data-shot="hide-marks"]')?.disabled === true, 'Hide marks stays disabled when only screen-level AI marks exist');
    assertEqual(form.querySelector('.shot-ai-card.is-review [data-shot="ai-check-screen"]')?.textContent.trim(), 'Check screenshot with AI', 'Review sidebar Local AI card shows Check screenshot with AI');
    assertEqual(form.querySelectorAll('.shot-issue-card').length, 1, 'screen 1 shows AI issue card');
    assert(Boolean(form.querySelector('.shot-ai-badge')), 'AI card displays AI badge');
    assert(form.querySelector('.shot-card-quoted')?.textContent.includes('Save changes'), 'AI card displays quoted text');
    assertEqual(stage.querySelectorAll('.shot-pin, .shot-area').length, 0, 'screen-level AI issue draws no phantom pin');

    // Anchor the AI issue using Place pin (quiet underlined link in .shot-card-footer, absent from .shot-card-actions)
    assert(!form.querySelector('.shot-card-actions [data-shot="place-pin"]'), 'Place pin is absent from top-right card actions');
    const footerPinLink = form.querySelector('.shot-card-footer [data-shot="place-pin"]');
    assert(Boolean(footerPinLink), 'Place pin renders inside .shot-card-footer');
    assertEqual(footerPinLink?.textContent.trim(), 'Place marker', 'Place marker renders visible "Place marker" label');
    assert(Boolean(form.querySelector('.shot-ai-card.is-review .ai-model-info-btn')), 'Review ready Local AI card renders (i) tier info hint for WebGPU');
    footerPinLink.click();
    assert(stage.classList.contains('is-pinning-mark'), 'Place pin enters pinning mode');
    stubTargetFrameRects();
    const targetZoom = stage.querySelector('.shot-frame[data-side="target"] .shot-zoom');
    dispatchPointer(targetZoom, 'pointerdown', { clientX: 120, clientY: 90 });
    dispatchPointer(targetZoom, 'pointerup', { clientX: 120, clientY: 90 });
    assert(!stage.classList.contains('is-pinning-mark'), 'dropping pin exits pinning mode');
    assertEqual(stage.querySelectorAll('.shot-pin').length, 1, 'screen-level issue becomes anchored pin');
    assert(!form.querySelector('[data-shot="place-pin"]'), 'Place pin disappears once issue is anchored');

    // Test single-click highlights card without opening edit; double-click opens edit mode
    const aiCard = form.querySelector('.shot-issue-card');
    aiCard.click();
    assert(!document.getElementById('shot-comment'), 'single-click on issue card highlights without opening edit');
    form.querySelector('.shot-issue-card').dispatchEvent(new dom.window.MouseEvent('dblclick', { bubbles: true }));
    assert(Boolean(document.getElementById('shot-comment')), 'double-click on issue card opens edit mode');
    document.getElementById('shot-comment').value = 'Human-edited note';
    document.getElementById('shot-save-btn').click();
    assert(!form.querySelector('.shot-ai-badge'), 'saving edited AI issue converts it to user mark');

    // Re-run Check screen -> keeps human-edited mark, adds new AI mark
    _setVisualLqaRunnerForTesting(async () => ({
        issues: [
            { category: 'layout', severity: 'minor', quoted: 'Idioma: Inglés', comment: 'Too tight', shouldRead: '' }
        ]
    }));
    form.querySelector('[data-shot="ai-check-screen"]').click();
    await new Promise((r) => setTimeout(r, 30));
    assertEqual(form.querySelectorAll('.shot-issue-card').length, 2, 're-run preserves user-edited mark and adds fresh AI mark');
    assert(form.textContent.includes('Human-edited note'), 'human-edited mark survives AI re-run');
    assert(!form.querySelector('.shot-ai-card-notice.is-info'), 'single-screen check with issues omits redundant completion notice');
    assert(stage.querySelector('[data-shot="hide-marks"]')?.disabled === false, 'Hide marks enables once an anchored pin exists');

    // HTML report keeps accurate numbering (pin #1 anchored, issue #2 screen-level omitted from overlay, AI badge rendered)
    const reportHtml = buildScreenshotReportHtml({
        title: 'Visual QA',
        lang: 'en',
        pairs: [{ source: 's', target: 't', sourceName: 'en_01.svg', targetName: 'es_01.svg' }],
        marks: [
            { id: 1, pair: 0, kind: 'screen', origin: 'ai', x: 0, y: 0, w: 0, h: 0, category: 'layout', severity: 'major', quoted: 'Overflow', text: 'Clipped', shouldRead: '' },
            { id: 2, pair: 0, kind: 'pin', origin: 'user', x: 0.4, y: 0.5, w: 0, h: 0, category: 'meaning', severity: 'minor', text: 'Pinned note', shouldRead: '' }
        ],
        cleared: new Set(),
        pictures: new Map([['s', '<svg></svg>'], ['t', '<svg></svg>']]),
        t
    });
    assert(reportHtml.includes('class="issue-ai-badge"'), 'HTML report renders AI badge');
    assert(reportHtml.includes('class="issue-quoted"'), 'HTML report renders quoted snippet');
    assertEqual((reportHtml.match(/class="r-pin"/g) || []).length, 1, 'HTML report omits phantom pins for screen-level issues');
    assert(reportHtml.includes('>2</span>'), 'HTML report keeps pin number #2 matching list index');

    // Clear AI issues removes only AI marks
    form.querySelector('[data-shot="clear-ai-marks"]').click();
    assertEqual(form.querySelectorAll('.shot-issue-card').length, 1, 'Clear AI issues removes AI mark and keeps user mark');

    // Cancel active batch
    let resolveSlow;
    _setVisualLqaRunnerForTesting(async ({ signal }) => new Promise((resolve, reject) => {
        resolveSlow = resolve;
        signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true });
    }));
    form.querySelector('[data-shot="ai-check-screen"]').click();
    await new Promise((r) => setTimeout(r, 10));
    const reviewAiCard = form.querySelector('.shot-ai-card.is-review');
    assert(Boolean(reviewAiCard?.querySelector('[data-shot="ai-cancel"]')), 'active run displays Cancel button inside Local AI card');
    assert(Boolean(reviewAiCard?.querySelector('.shot-ai-spinner')), 'active run displays spinner inside Local AI card');
    reviewAiCard.querySelector('[data-shot="ai-cancel"]').click();
    await new Promise((r) => setTimeout(r, 20));
    assert(form.querySelector('.shot-ai-card-notice.is-info')?.textContent.includes('cancelled'), 'Cancel stops run and updates Local AI card notice');
    void resolveSlow;

    // Test Switch model / Setup card expands with 3 radio tiers on WebGPU-capable browser and cancels cleanly
    const prevNavDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
    const prevWasmSuspending = globalThis.WebAssembly?.Suspending;
    Object.defineProperty(globalThis, 'navigator', {
        configurable: true,
        value: {
            gpu: { requestAdapter: async () => ({ isFallbackAdapter: false, info: { vendor: 'apple', architecture: 'metal-3' } }) },
            storageBuckets: {}
        }
    });
    if (globalThis.WebAssembly) {
        globalThis.WebAssembly.Suspending = function () {};
    }
    const prevAiModel = getAiModel('webgpu');
    const prevAiConnected = isAiReady();
    setAiProvider('webgpu');
    setAiModel('gemma-4-e4b', 'webgpu');
    setAiConnected(true);
    try {
        form.querySelector('[data-shot="ai-open-setup"]').click();
        await new Promise((r) => setTimeout(r, 20));
        assertEqual(form.querySelectorAll('.shot-ai-card .ai-model-card').length, 3, 'Switch model expands 3-tier radio setup matching editor');
        assert(Boolean(form.querySelector('.shot-ai-card [data-shot="ai-open-lmstudio"]')), 'setup card includes Use LM Studio link');
        const enableBtn = form.querySelector('.shot-ai-card [data-shot="ai-enable-webgpu"]');
        assert(enableBtn?.hidden === true, 'Enable button is hidden when the active WebGPU model is selected');
        const e2bRadio = form.querySelector('.shot-ai-card input[type="radio"][value="gemma-4-e2b"]');
        e2bRadio.checked = true;
        e2bRadio.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
        assert(enableBtn?.hidden === false, 'Enable button appears when selecting a different tier');
        const e4bRadio = form.querySelector('.shot-ai-card input[type="radio"][value="gemma-4-e4b"]');
        e4bRadio.checked = true;
        e4bRadio.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
        assert(enableBtn?.hidden === true, 'Enable button hides again when returning to active tier');
        form.querySelector('.shot-ai-card [data-shot="ai-setup-cancel"]').click();
        assert(!form.querySelector('.shot-ai-card .ai-model-card'), 'Cancel collapses setup card back to ready state');
    } finally {
        setAiModel(prevAiModel, 'webgpu');
        setAiConnected(prevAiConnected);
        if (prevNavDescriptor) Object.defineProperty(globalThis, 'navigator', prevNavDescriptor);
        else delete globalThis.navigator;
        if (globalThis.WebAssembly && prevWasmSuspending === undefined) {
            delete globalThis.WebAssembly.Suspending;
        }
    }

    _setVisualLqaRunnerForTesting(null);
    setAiProvider(prevAiProvider);
    closeScreenshotRoom({ fromHistory: true });
}

global.URL.createObjectURL = origCreateUrl;
global.URL.revokeObjectURL = origRevokeUrl;

console.log(`\nvisualLqa: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
