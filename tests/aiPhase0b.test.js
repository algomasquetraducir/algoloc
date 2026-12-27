// tests/aiPhase0b.test.js
// Tightened local-first CSP, job lock, redacted diagnostics, provenance.

const memoryLocal = new Map();
const memorySession = new Map();

function makeStorage(map) {
    return {
        getItem: (key) => map.get(key) ?? null,
        setItem: (key, value) => map.set(key, String(value)),
        removeItem: (key) => map.delete(key)
    };
}

globalThis.localStorage = makeStorage(memoryLocal);
globalThis.sessionStorage = makeStorage(memorySession);

const {
    buildProductionCsp,
    AI_LOCAL_CONNECT_ORIGINS,
    LOCAL_MODEL_CONNECT_ORIGINS
} = await import('../src/core/ai/cspPolicy.js');
const {
    createIdleAiJobLockState,
    isAiJobLocked,
    reduceAiJobLock
} = await import('../src/core/ai/aiJobState.js');
const {
    buildRedactedAiDiagnostics,
    formatRedactedAiDiagnostics,
    looksLikeSecret
} = await import('../src/core/ai/aiDiagnostics.js');
const {
    normalizeAiMeta,
    normalizeAiProjectPreferences,
    segmentFieldsForAlgolocExport
} = await import('../src/core/ai/aiProvenance.js');
const { ALGOLOC_VERSION } = await import('../src/core/algolocSchema.js');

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

console.log('\naiPhase0b — tightened local-only CSP');
{
    const csp = buildProductionCsp();
    assert(csp.includes("script-src 'self' 'wasm-unsafe-eval'"), 'script-src allows self + wasm-unsafe-eval');
    assert(csp.includes("font-src 'self' data:"), 'font-src allows self and inlined data: fonts');
    assert(csp.includes("worker-src 'self' blob:"), 'worker-src allows self and blob:');
    assert(!csp.includes('frame-ancestors'), 'meta CSP omits frame-ancestors to avoid browser console warning');
    assert(!csp.includes('fonts.googleapis.com') && !csp.includes('fonts.gstatic.com'), 'no external Google Fonts hosts');
    const httpCsp = buildProductionCsp({ delivery: 'http' });
    assert(httpCsp.includes("frame-ancestors 'none'"), 'http CSP includes frame-ancestors none');

    // Allowed local loopback origins (LM Studio, Jan, Ollama)
    assert(csp.includes('http://127.0.0.1:1234'), 'allows LM Studio 127.0.0.1:1234');
    assert(csp.includes('http://localhost:1234'), 'allows LM Studio localhost:1234');
    assert(csp.includes('http://127.0.0.1:1337'), 'allows Jan 127.0.0.1:1337');
    assert(csp.includes('http://localhost:1337'), 'allows Jan localhost:1337');
    assert(csp.includes('http://127.0.0.1:11434'), 'allows Ollama 127.0.0.1:11434');
    assert(csp.includes('http://localhost:11434'), 'allows Ollama localhost:11434');
    assert(csp.includes('https://huggingface.co'), 'allows huggingface.co');
    assert(csp.includes('https://*.hf.co'), 'allows *.hf.co');
    assert(csp.includes('blob:'), 'allows blob:');

    // Removed cloud + CDN origins
    assert(!csp.includes('api.openai.com'), 'removes OpenAI origin');
    assert(!csp.includes('api.anthropic.com'), 'removes Anthropic origin');
    assert(!csp.includes('generativelanguage.googleapis.com'), 'removes Gemini origin');
    assert(!csp.includes('openrouter.ai'), 'removes OpenRouter origin');
    assert(!csp.includes('api.groq.com'), 'removes Groq origin');
    assert(!csp.includes('cdn.jsdelivr'), 'no CDN hosts');

    assert(AI_LOCAL_CONNECT_ORIGINS.length === 6, 'exports loopback origins for LM Studio, Jan, and Ollama');
    assert(LOCAL_MODEL_CONNECT_ORIGINS.length === 2, 'only Hugging Face origins exported');
}

console.log('\naiPhase0b — job lock reducer');
{
    let state = createIdleAiJobLockState();
    assert(!isAiJobLocked(state), 'idle is unlocked');
    state = reduceAiJobLock(state, { type: 'AI_JOB_PREPARE', jobId: 1, projectId: 9, total: 10, at: 1 });
    assert(isAiJobLocked(state) && state.status === 'preparing', 'preparing locks');
    state = reduceAiJobLock(state, { type: 'AI_JOB_START', at: 2 });
    assert(state.status === 'running', 'running');
    state = reduceAiJobLock(state, { type: 'AI_JOB_PROGRESS', done: 3, at: 3 });
    assert(state.done === 3 && isAiJobLocked(state), 'progress stays locked');
    state = reduceAiJobLock(state, { type: 'AI_JOB_PAUSE', at: 4 });
    assert(state.status === 'paused' && isAiJobLocked(state), 'pause stays locked');
    state = reduceAiJobLock(state, { type: 'AI_JOB_RESUME', at: 5 });
    assert(state.status === 'running', 'resume');
    state = reduceAiJobLock(state, { type: 'AI_JOB_BLOCK', reasonCode: 'device_lost', at: 6 });
    assert(state.status === 'blocked' && state.blockedReasonCode === 'device_lost' && isAiJobLocked(state), 'blocked locks');
    state = reduceAiJobLock(state, { type: 'AI_JOB_COMPLETE', done: 10, at: 7 });
    assert(state.status === 'completed' && !isAiJobLocked(state), 'complete unlocks');
    state = reduceAiJobLock(createIdleAiJobLockState(), {
        type: 'AI_JOB_PREPARE',
        jobId: 2,
        total: 5,
        at: 8
    });
    state = reduceAiJobLock(state, { type: 'AI_JOB_CANCEL', at: 9 });
    assert(state.status === 'cancelled' && !isAiJobLocked(state), 'cancel unlocks');
}

console.log('\naiPhase0b — redacted diagnostics');
{
    const diag = buildRedactedAiDiagnostics({
        provider: 'webgpu',
        model: 'gemma-4-e2b',
        providerClass: 'local',
        runId: 'run-1',
        status: 'blocked',
        errorCode: 'device_lost',
        done: 12,
        total: 40,
        apiKey: 'sk-should-not-appear',
        prompt: 'Translate this confidential source'
    });
    const text = formatRedactedAiDiagnostics(diag);
    assert(!text.includes('sk-should'), 'no apiKey in diagnostics');
    assert(!text.includes('confidential'), 'no prompt/source in diagnostics');
    assert(diag.provider === 'webgpu' && diag.errorCode === 'device_lost', 'keeps safe fields');
    assert(looksLikeSecret('sk-abcdefghijklmnopqrstuvwxyz'), 'detects openai-like secret');
    assert(!looksLikeSecret('hello world'), 'plain text is not a secret');
}

console.log('\naiPhase0b — provenance + algoloc version');
{
    assert(ALGOLOC_VERSION === 3, 'algoloc schema is v3');
    const meta = normalizeAiMeta({
        runId: 'r1',
        provider: 'webgpu',
        model: 'gemma-4-e2b',
        providerClass: 'local',
        apiKey: 'secret',
        prompt: 'nope',
        warnings: ['tag'],
        userEdited: true,
        generatedAt: 42
    });
    assert(meta && meta.runId === 'r1' && meta.userEdited === true, 'safe aiMeta kept');
    assert(!('apiKey' in meta) && !('prompt' in meta), 'unsafe aiMeta keys dropped');
    const prefs = normalizeAiProjectPreferences({
        provider: 'gemini',
        model: 'gemini-2.5-flash',
        projectInstructions: 'Use formal tone',
        apiKey: 'sk-leak',
        customBaseUrl: 'https://proxy.example/v1/'
    });
    assert(prefs.provider === 'gemini' && prefs.projectInstructions.startsWith('Use formal'), 'legacy prefs still readable');
    assert(!('apiKey' in prefs), 'prefs drop apiKey');
    const exported = segmentFieldsForAlgolocExport({
        id: 9,
        projectId: 1,
        source: 'Hi',
        target: 'Hola',
        aiDraft: true,
        aiMeta: meta,
        note: ''
    });
    assert(exported.aiDraft === true && !('id' in exported) && !('projectId' in exported), 'export strips ids');
}

console.log(`\naiPhase0b: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
