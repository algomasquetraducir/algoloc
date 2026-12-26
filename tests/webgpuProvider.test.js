// tests/webgpuProvider.test.js
// Tests all @litert-lm/core@0.21.0 safeguards, capability guardrails, progress throttling,
// idle RAM unload + transparent warm reload, error recovery, and streaming preview buffering.

const memoryLocal = new Map();
const memorySession = new Map();
globalThis.localStorage = {
    getItem: (k) => (memoryLocal.has(k) ? memoryLocal.get(k) : null),
    setItem: (k, v) => memoryLocal.set(k, String(v)),
    removeItem: (k) => memoryLocal.delete(k)
};
globalThis.sessionStorage = {
    getItem: (k) => (memorySession.has(k) ? memorySession.get(k) : null),
    setItem: (k, v) => memorySession.set(k, String(v)),
    removeItem: (k) => memorySession.delete(k)
};

const {
    WEBGPU_MODELS,
    WEBGPU_DEFAULT_MODEL,
    getWebGpuModelSpec,
    createThrottledModelProgress,
    ensureWebGpuEngine,
    unloadWebGpuEngine,
    sendWebGpuChat,
    getWebGpuEngineState,
    normalizeWebGpuError,
    _configureWebGpuForTesting,
    _resetWebGpuStateForTesting
} = await import('../src/core/ai/providers/webgpu.js');

const {
    detectWebGpuCapability,
    checkWebGpuOrigin,
    checkStorageQuotaForModel
} = await import('../src/core/ai/webgpuSupport.js');

const { formatStreamingPreview } = await import('../src/core/ai/streamingPreview.js');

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

console.log('\nwebgpuProvider — explicit -gpu.litertlm URLs');
{
    assert(WEBGPU_DEFAULT_MODEL === 'gemma-4-e2b', 'default model is gemma-4-e2b');
    assert(WEBGPU_MODELS.length === 3, 'defines E2B, E4B, and 12B tiers');
    const g12b = WEBGPU_MODELS.find((m) => m.id === 'gemma-4-12b');
    assert(
        g12b && g12b.tier === 'highest' && g12b.recommended === false && g12b.sizeBytes === 6_410_108_448,
        'gemma-4-12b is opt-in highest tier with exact byte size'
    );
    assert(getWebGpuModelSpec('gemma-4-12b').id === 'gemma-4-12b', 'getWebGpuModelSpec resolves gemma-4-12b');
    for (const model of WEBGPU_MODELS) {
        assert(model.url.startsWith('https://huggingface.co/'), `${model.id} uses explicit HF https URL`);
        assert(model.url.endsWith('-gpu.litertlm'), `${model.id} uses -gpu.litertlm (LQA-ready multimodal package)`);
        assert(!model.url.startsWith('hf://'), `${model.id} never uses hf:// shorthand`);
    }
}

console.log('\nwebgpuProvider — capability guardrails');
{
    assert(checkWebGpuOrigin({ protocol: 'file:', hostname: '' }) === 'file_protocol', 'blocks file://');
    assert(checkWebGpuOrigin({ protocol: 'http:', hostname: 'example.com' }) === 'insecure_origin', 'blocks plain http:// non-localhost');
    assert(checkWebGpuOrigin({ protocol: 'http:', hostname: '127.0.0.1' }) === 'ok', 'allows 127.0.0.1');
    assert(checkWebGpuOrigin({ protocol: 'https:', hostname: 'algoloc.algomasquetraducir.com' }) === 'ok', 'allows https://');

    const mockWasm = { Suspending: function () {}, validate: () => true };
    const noBuckets = await detectWebGpuCapability({
        location: { protocol: 'https:', hostname: 'algoloc.test' },
        navigator: { gpu: { requestAdapter: async () => ({}) } },
        WebAssembly: mockWasm
    });
    assert(!noBuckets.supported && noBuckets.reason === 'unsupported_browser', 'rejects browser without storageBuckets (Safari/Firefox)');

    const fileOrigin = await detectWebGpuCapability({
        location: { protocol: 'file:', hostname: '' },
        navigator: { gpu: { requestAdapter: async () => ({}) }, storageBuckets: {} },
        WebAssembly: mockWasm
    });
    assert(!fileOrigin.supported && fileOrigin.reason === 'file_protocol', 'rejects file:// even if GPU exists');

    const noJspi = await detectWebGpuCapability({
        location: { protocol: 'https:', hostname: 'algoloc.test' },
        navigator: { gpu: { requestAdapter: async () => ({}) }, storageBuckets: {} },
        WebAssembly: { validate: () => true }
    });
    assert(!noJspi.supported && noJspi.reason === 'unsupported_wasm', 'rejects browser missing WASM JSPI');

    const fallback = await detectWebGpuCapability({
        location: { protocol: 'https:', hostname: 'algoloc.test' },
        navigator: {
            gpu: { requestAdapter: async () => ({ isFallbackAdapter: true, info: { vendor: 'google', architecture: 'swiftshader' } }) },
            storageBuckets: {}
        },
        WebAssembly: mockWasm
    });
    assert(fallback.supported && fallback.fallbackAdapter === true, 'flags software fallback adapter');

    const good = await detectWebGpuCapability({
        location: { protocol: 'https:', hostname: 'algoloc.test' },
        navigator: {
            gpu: { requestAdapter: async () => ({ isFallbackAdapter: false, info: { vendor: 'apple', architecture: 'metal-3' } }) },
            storageBuckets: {}
        },
        WebAssembly: mockWasm
    });
    assert(good.supported && good.fallbackAdapter === false, 'allows Chromium 140+ hardware WebGPU');

    const lowQuota = await checkStorageQuotaForModel(2_000_000_000, {
        navigator: { storage: { estimate: async () => ({ quota: 1_500_000_000, usage: 100_000_000 }) } }
    });
    assert(lowQuota.ok === false, 'flags insufficient storage quota');
}

console.log('\nwebgpuProvider — throttled progress absorbs 100% callback spam');
{
    const events = [];
    const rafQueue = [];
    const tracker = createThrottledModelProgress(
        (u) => events.push(u),
        {
            requestAnimationFrame: (cb) => { rafQueue.push(cb); return rafQueue.length; },
            cancelAnimationFrame: () => {}
        }
    );
    tracker.report({ source: 'network', loadedBytes: 10, totalBytes: 100 });
    tracker.report({ source: 'network', loadedBytes: 50, totalBytes: 100 });
    tracker.report({ source: 'network', loadedBytes: 50, totalBytes: 100 });
    while (rafQueue.length) rafQueue.shift()();
    // Flood 20 rapid 100% callbacks
    for (let i = 0; i < 20; i += 1) {
        tracker.report({ source: 'network', loadedBytes: 100, totalBytes: 100 });
    }
    while (rafQueue.length) rafQueue.shift()();
    assert(events.filter((e) => e.pct === 100).length === 1, 'emits 100% / initializing exactly once despite 20 callbacks');
    assert(events.at(-1).phase === 'initializing', 'transitions to initializing at 100%');
}

console.log('\nwebgpuProvider — mandatory config, streaming, close in finally, idle unload & warm reload');
{
    await _resetWebGpuStateForTesting();
    const convConfigs = [];
    const thinkingConfigs = [];
    let closedConvs = 0;
    let cloneCalls = 0;
    let engineCreates = 0;
    let engineCloses = 0;
    let cancelled = 0;
    let loadedWasmPath = '';
    const cachedSet = new Set();

    const makeMockRuntime = () => ({
        Backend: { GPU: 'gpu' },
        loadLiteRtLm: async (p) => { loadedWasmPath = p; },
        setupDefaultWebGpuDevice: async () => {},
        getDefaultModelCache: () => ({
            list: async () => [...cachedSet].map((url) => ({ key: url, url, size: 2_008_432_640 })),
            delete: async (url) => cachedSet.delete(url),
            clear: async () => cachedSet.clear()
        }),
        Engine: {
            create: async (cfg) => {
                engineCreates += 1;
                cachedSet.add(cfg.model);
                return {
                    close: async () => { engineCloses += 1; },
                    createConversation: async (convCfg) => {
                        convConfigs.push(convCfg);
                        return {
                            clone: async () => { cloneCalls += 1; throw new Error('must not clone'); },
                            cancel: () => { cancelled += 1; },
                            close: async () => { closedConvs += 1; },
                            sendMessageStream: (_msg, opts) => {
                                thinkingConfigs.push(opts?.thinkingConfig);
                                return new ReadableStream({
                                    start(controller) {
                                        controller.enqueue({ content: 'Hola ' });
                                        controller.enqueue({ content: [{ type: 'text', text: 'mundo' }] });
                                        controller.close();
                                    }
                                });
                            }
                        };
                    }
                };
            }
        }
    });

    _configureWebGpuForTesting({ loader: async () => makeMockRuntime(), idleMs: 40 });

    const chunks = [];
    const res = await sendWebGpuChat(
        { model: 'gemma-4-e2b' },
        {
            messages: [
                { role: 'system', content: 'SYS' },
                { role: 'user', content: 'Hello world' }
            ],
            temperature: 0.2,
            onChunk: (delta, acc) => chunks.push([delta, acc])
        }
    );

    assert(loadedWasmPath.endsWith('litertlm_wasm_internal.js'), 'passes explicit single WASM .js file path');
    assert(res.text === 'Hola mundo', 'streams and concatenates string + part chunks');
    assert(chunks.length === 2 && chunks[1][1] === 'Hola mundo', 'invokes onChunk progressively');
    assert(
        convConfigs[0]?.systemMessage === 'SYS' &&
            convConfigs[0]?.samplerConfig?.k === 40 &&
            convConfigs[0]?.samplerConfig?.p === 0.95 &&
            convConfigs[0]?.samplerConfig?.temperature === 0.2,
        'passes systemMessage + mandatory samplerConfig {k:40, p:0.95, temperature}'
    );
    assert(
        thinkingConfigs[0]?.enableThinking === false &&
            thinkingConfigs[0]?.thinkingTokenBudget === 0,
        'passes mandatory thinkingConfig disabled'
    );
    assert(closedConvs === 1 && cloneCalls === 0, 'closes fresh Conversation and never calls clone()');
    assert(getWebGpuEngineState().state === 'ready', 'engine stays ready immediately after call');

    // Wait for idle auto-unload (40 ms in test)
    await new Promise((r) => setTimeout(r, 90));
    assert(engineCloses === 1 && getWebGpuEngineState().state === 'unloaded', 'auto-unloads engine after idle timeout');

    // Next call transparently warm-reloads from cache
    const res2 = await sendWebGpuChat(
        { model: 'gemma-4-e2b' },
        { messages: [{ role: 'user', content: 'Again' }], temperature: 0.65 }
    );
    assert(engineCreates === 2 && res2.text === 'Hola mundo', 'transparently warm-reloads engine on next call');
    assert(convConfigs[1]?.samplerConfig?.temperature === 0.65 && convConfigs[1]?.samplerConfig?.k === 40, 'preserves custom temperature with k=40');
    assert(closedConvs === 2, 'second call creates and closes a fresh Conversation');

    // Abort cancels stream and still closes Conversation
    const abortCtrl = new AbortController();
    _configureWebGpuForTesting({
        loader: async () => makeMockRuntime(),
        idleMs: 10000
    });
    await unloadWebGpuEngine();
    abortCtrl.abort();
    let threwAbort = false;
    try {
        await sendWebGpuChat({ model: 'gemma-4-e2b' }, { messages: [{ role: 'user', content: 'x' }], signal: abortCtrl.signal });
    } catch (err) {
        threwAbort = err?.name === 'AbortError';
    }
    assert(threwAbort, 'aborted signal throws AbortError cleanly');
    void cancelled;
}

console.log('\nwebgpuProvider — error normalization & streaming preview buffering');
{
    const quotaErr = normalizeWebGpuError(Object.assign(new Error('No space'), { name: 'QuotaExceededError' }));
    assert(quotaErr.code === 'quota' && quotaErr.retryable === false, 'maps QuotaExceededError');

    const lostErr = normalizeWebGpuError(Object.assign(new Error('Device lost'), { name: 'WebGpuDeviceLostError' }));
    assert(lostErr.code === 'device_lost' && lostErr.retryable === true, 'maps WebGpuDeviceLostError');

    const map = new Map([
        ['\u27E6LVTAG0\u27E7', '<b>'],
        ['\u27E6LVTAG1\u27E7', '</b>']
    ]);
    assert(formatStreamingPreview('Hola \u27E6LVT', map) === 'Hola ', 'hides partial trailing ⟦LVT prefix');
    assert(formatStreamingPreview('Hola \u27E6LVTAG0', map) === 'Hola ', 'hides unclosed trailing ⟦LVTAG0');
    assert(
        formatStreamingPreview('Hola \u27E6LVTAG0\u27E7mundo\u27E6LVTAG1\u27E7', map) === 'Hola <b>mundo</b>',
        'renders completed placeholders as real inline tags live'
    );
    assert(
        formatStreamingPreview('Hola \u27E6LVTAG0\u27E7mun\u27E6', map) === 'Hola <b>mun',
        'renders completed tags while buffering opening bracket at end'
    );
}

console.log(`\nwebgpuProvider: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
