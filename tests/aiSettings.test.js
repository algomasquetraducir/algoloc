// tests/aiSettings.test.js
// Local-only AI settings + v1.2.0 upgrade migration tests.

function makeStorage() {
    const map = new Map();
    return {
        getItem: (key) => (map.has(key) ? map.get(key) : null),
        setItem: (key, value) => map.set(key, String(value)),
        removeItem: (key) => map.delete(key),
        clear: () => map.clear(),
        key: (index) => [...map.keys()][index] ?? null,
        get length() {
            return map.size;
        },
        _map: map
    };
}

const localMock = makeStorage();
const sessionMock = makeStorage();
globalThis.localStorage = localMock;
globalThis.sessionStorage = sessionMock;

const {
    AI_PROVIDER_OPTIONS,
    AI_DEFAULT_PROVIDER,
    AI_PROVIDER_STORAGE_KEY,
    AI_CONNECTED_KEY,
    AI_LOCAL_MIGRATION_KEY,
    getAiProvider,
    setAiProvider,
    getAiModel,
    setAiModel,
    getAiBaseUrl,
    setAiLocalBaseUrl,
    getAiConnected,
    setAiConnected,
    getAiLocalModelUnloaded,
    setAiLocalModelUnloaded,
    getAiBatchDeepReasoning,
    setAiBatchDeepReasoning,
    getAiCredentials,
    isAiReady,
    migrateLegacyAiSettings
} = await import('../src/core/aiSettings.js');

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

console.log('\naiSettings — local-only defaults');
{
    localMock.clear();
    sessionMock.clear();
    assert(AI_DEFAULT_PROVIDER === 'webgpu', 'default provider is webgpu');
    assert(AI_PROVIDER_OPTIONS.join(',') === 'webgpu,lmstudio', 'only webgpu and lmstudio registered');
    assert(getAiProvider() === 'webgpu', 'unset provider resolves to webgpu');
    assert(getAiModel('webgpu') === 'gemma-4-e2b', 'default webgpu model is gemma-4-e2b');
    assert(getAiBaseUrl('webgpu') === '', 'webgpu base URL is empty');
    assert(getAiBaseUrl('lmstudio') === 'http://127.0.0.1:1234', 'lmstudio base URL is loopback 1234');
    assert(isAiReady() === false, 'disconnected initially');

    setAiModel('gemma-4-e4b', 'webgpu');
    setAiConnected(true);
    assert(getAiModel('webgpu') === 'gemma-4-e4b', 'saves selected webgpu model');
    assert(getAiConnected() === true && isAiReady() === true, 'connected webgpu is ready');
    assert(getAiCredentials('webgpu').apiKey === '', 'credentials never carry API key');

    setAiLocalModelUnloaded(true);
    assert(getAiLocalModelUnloaded() === true, 'tracks unloaded RAM state');
    setAiProvider('lmstudio');
    assert(getAiConnected() === false && isAiReady() === false, 'switching provider clears connected state');
    assert(getAiLocalModelUnloaded() === false, 'switching provider clears unloaded flag');

    setAiBatchDeepReasoning(true);
    assert(getAiBatchDeepReasoning() === true, 'persists LM Studio deep reasoning flag');

    setAiLocalBaseUrl('http://127.0.0.1:1337');
    assert(getAiBaseUrl('lmstudio') === 'http://127.0.0.1:1337', 'accepts Jan loopback URL');
    setAiLocalBaseUrl('http://127.0.0.1:11434');
    assert(getAiBaseUrl('lmstudio') === 'http://127.0.0.1:11434', 'accepts Ollama loopback URL');
    setAiLocalBaseUrl('https://evil.example.com');
    assert(getAiBaseUrl('lmstudio') === 'http://127.0.0.1:1234', 'rejects non-loopback URL and falls back to LM Studio default');
}

console.log('\naiSettings — v1.2.0 migration wipes legacy cloud/Ollama keys');
{
    localMock.clear();
    sessionMock.clear();
    localMock.setItem(AI_PROVIDER_STORAGE_KEY, 'openrouter');
    localMock.setItem(AI_CONNECTED_KEY, '1');
    localMock.setItem('algoloc_ai_api_key', 'sk-legacy');
    localMock.setItem('algoloc_ai_api_key_openrouter', 'sk-or-legacy');
    localMock.setItem('algoloc_ai_api_key_openai', 'sk-oa-legacy');
    localMock.setItem('algoloc_ai_cloud_ack', '1');
    localMock.setItem('algoloc_ai_cloud_slow_seen', '1');
    localMock.setItem('algoloc_ai_model_openrouter', 'openrouter/free');
    localMock.setItem('algoloc_ai_base_url', 'https://proxy.example/v1');
    localMock.setItem('algoloc_ai_openrouter_pkce_state', 'xyz');
    sessionMock.setItem('algoloc_ai_api_key_gemini', 'AIza-legacy');
    sessionMock.setItem(AI_CONNECTED_KEY, '1');

    const res = migrateLegacyAiSettings();
    assert(res.migrated === true, 'migration ran');
    assert(res.wasConnectedLegacy === true, 'flags toast when previously connected to removed provider');
    assert(res.clearedKeys === 9, 'scrubbed all 9 legacy keys across local & session storage');
    assert(getAiProvider() === 'webgpu', 'resets removed provider to webgpu');
    assert(getAiConnected() === false, 'resets connection state to disconnected');
    assert(localMock.getItem('algoloc_ai_api_key_openrouter') === null, 'openrouter key deleted');
    assert(sessionMock.getItem('algoloc_ai_api_key_gemini') === null, 'gemini session key deleted');
    assert(localMock.getItem('algoloc_ai_openrouter_pkce_state') === null, 'oauth pkce state deleted');
    assert(localMock.getItem(AI_LOCAL_MIGRATION_KEY) === '1', 'writes migration marker');

    const second = migrateLegacyAiSettings();
    assert(second.migrated === false && second.wasConnectedLegacy === false, 'migration is idempotent');
}

console.log('\naiSettings — migration preserves existing LM Studio connection');
{
    localMock.clear();
    sessionMock.clear();
    localMock.setItem(AI_PROVIDER_STORAGE_KEY, 'lmstudio');
    localMock.setItem('algoloc_ai_model_lmstudio', 'google/gemma-4-e4b');
    localMock.setItem(AI_CONNECTED_KEY, '1');
    localMock.setItem('algoloc_ai_api_key_openai', 'stray-key');

    const res = migrateLegacyAiSettings();
    assert(res.migrated === true, 'migration ran');
    assert(res.wasConnectedLegacy === false, 'no legacy disconnect toast for LM Studio users');
    assert(getAiProvider() === 'lmstudio', 'keeps lmstudio provider');
    assert(getAiModel('lmstudio') === 'google/gemma-4-e4b', 'keeps lmstudio model');
    assert(getAiConnected() === true, 'keeps lmstudio connected');
    assert(localMock.getItem('algoloc_ai_api_key_openai') === null, 'still wipes stray cloud key');
}

console.log(`\naiSettings: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
