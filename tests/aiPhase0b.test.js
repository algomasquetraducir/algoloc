// tests/aiPhase0b.test.js
// Phase 0b: CSP, job lock, diagnostics, provenance, credentials session default.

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
    originFromCustomEndpoint,
    AI_PROVIDER_CONNECT_ORIGINS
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
const {
    getAiApiKey,
    setAiApiKey,
    clearAiApiKey,
    getAiApiKeyRemember,
    setAiApiKeyRemember,
    getAiProvider,
    AI_API_KEY_STORAGE_KEY
} = await import('../src/core/aiSettings.js');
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

console.log('\naiPhase0b — CSP');
{
    const csp = buildProductionCsp();
    assert(csp.includes("script-src 'self'"), 'script-src self');
    assert(csp.includes("font-src 'self' data:"), 'font-src allows self and inlined data: fonts');
    assert(!csp.includes('frame-ancestors'), 'meta CSP omits frame-ancestors to avoid browser console warning');
    assert(!csp.includes('fonts.googleapis.com') && !csp.includes('fonts.gstatic.com'), 'no external Google Fonts hosts in CSP');
    const httpCsp = buildProductionCsp({ delivery: 'http' });
    assert(httpCsp.includes("frame-ancestors 'none'"), 'http CSP includes frame-ancestors none');
    assert(csp.includes("connect-src"), 'has connect-src');
    assert(csp.includes('https://api.openai.com'), 'allows OpenAI');
    assert(csp.includes('http://127.0.0.1:11434'), 'allows Ollama loopback');
    assert(!csp.includes('cdn.jsdelivr'), 'no CDN hosts');
    const withCustom = buildProductionCsp({
        customEndpoints: ['https://llm.example.com/v1', 'not-a-url']
    });
    assert(withCustom.includes('https://llm.example.com'), 'custom HTTPS origin allowed');
    assert(originFromCustomEndpoint('https://x.test/v1') === 'https://x.test', 'originFromCustomEndpoint');
    assert(AI_PROVIDER_CONNECT_ORIGINS.length >= 3, 'provider origin list present');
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
    state = reduceAiJobLock(state, { type: 'AI_JOB_BLOCK', reasonCode: 'auth', at: 6 });
    assert(state.status === 'blocked' && state.blockedReasonCode === 'auth' && isAiJobLocked(state), 'blocked locks');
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
        provider: 'openai',
        model: 'gpt-4o-mini',
        providerClass: 'cloud',
        runId: 'run-1',
        status: 'blocked',
        errorCode: 401,
        done: 12,
        total: 40,
        apiKey: 'sk-should-not-appear',
        prompt: 'Translate this confidential source'
    });
    const text = formatRedactedAiDiagnostics(diag);
    assert(!text.includes('sk-should'), 'no apiKey in diagnostics');
    assert(!text.includes('confidential'), 'no prompt/source in diagnostics');
    assert(diag.provider === 'openai' && diag.errorCode === '401', 'keeps safe fields');
    assert(looksLikeSecret('sk-abcdefghijklmnopqrstuvwxyz'), 'detects openai-like secret');
    assert(!looksLikeSecret('hello world'), 'plain text is not a secret');
}

console.log('\naiPhase0b — provenance + algoloc version');
{
    assert(ALGOLOC_VERSION === 3, 'algoloc schema is v3');
    const meta = normalizeAiMeta({
        runId: 'r1',
        provider: 'ollama',
        model: 'llama3.2',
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
        provider: 'openai',
        model: 'gpt-4o-mini',
        projectInstructions: 'Use formal tone',
        apiKey: 'sk-leak',
        customBaseUrl: 'https://proxy.example/v1/'
    });
    assert(prefs.provider === 'openai' && prefs.projectInstructions.startsWith('Use formal'), 'prefs kept');
    assert(!('apiKey' in prefs), 'prefs drop apiKey');
    assert(prefs.customBaseUrl === 'https://proxy.example/v1', 'custom URL normalized');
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

console.log('\naiPhase0b — credentials session default');
{
    clearAiApiKey();
    memoryLocal.clear();
    memorySession.clear();
    setAiApiKey('  session-secret  ');
    assert(getAiApiKey() === 'session-secret', 'writes trimmed key');
    const scoped = `${AI_API_KEY_STORAGE_KEY}_${getAiProvider()}`;
    assert(memorySession.get(scoped) === 'session-secret', 'in sessionStorage');
    assert(memoryLocal.get(scoped) === 'session-secret', 'in localStorage by default (remember on)');
    assert(getAiApiKeyRemember() === true, 'remember on by default');
    setAiApiKey('session-only', { remember: false });
    assert(getAiApiKeyRemember() === false, 'remember flag off when opted out');
    assert(!memoryLocal.has(scoped), 'removed from localStorage when remember is false');
    assert(memorySession.get(scoped) === 'session-only', 'kept in sessionStorage when remember is false');
    clearAiApiKey();
    assert(getAiApiKeyRemember() === true, 'clearAiApiKey restores remember default true');
    // Legacy local-only key migrates into session and respects remember=false
    setAiApiKeyRemember(false);
    memoryLocal.set(AI_API_KEY_STORAGE_KEY, 'legacy-key');
    assert(getAiApiKey() === 'legacy-key', 'migrates legacy local key');
    assert(memorySession.get(scoped) === 'legacy-key', 'legacy copied to session');
    assert(!memoryLocal.has(AI_API_KEY_STORAGE_KEY), 'legacy removed from local when not remember');
    setAiApiKeyRemember(false);
}

console.log(`\naiPhase0b: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
