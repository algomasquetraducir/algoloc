// tests/aiSettings.test.js
// AI settings helpers — sessionStorage key default + localStorage remember.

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
    getAiApiKey,
    getAiModel,
    setAiModel,
    getAiProvider,
    setAiApiKey,
    setAiProvider,
    clearAiApiKey,
    getAiConnected,
    setAiConnected,
    isAiReady,
    getAiApiKeyRemember,
    setAiApiKeyRemember,
    getAiBatchDeepReasoning,
    setAiBatchDeepReasoning,
    isNewerModelHintDismissed,
    dismissNewerModelHint,
    AI_API_KEY_STORAGE_KEY,
    AI_MODEL_STORAGE_KEY,
    AI_PROVIDER_STORAGE_KEY,
    AI_BATCH_DEEP_REASONING_KEY,
    AI_NEWER_MODEL_DISMISS_KEY,
    AI_CONNECTED_KEY
} = await import('../src/core/aiSettings.js');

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

console.log('\naiSettings — provider + API key');

clearAiApiKey();
memoryLocal.delete(AI_PROVIDER_STORAGE_KEY);
memorySession.clear();
setAiConnected(false);

assert(getAiProvider() === 'openrouter', 'default provider is openrouter');
setAiProvider('anthropic');
assert(getAiProvider() === 'anthropic', 'setAiProvider persists value');
setAiProvider('invalid');
assert(getAiProvider() === 'openrouter', 'invalid provider falls back to openrouter');

assert(getAiBatchDeepReasoning() === false, 'batch deep reasoning defaults to false');
setAiBatchDeepReasoning(true);
assert(memoryLocal.get(AI_BATCH_DEEP_REASONING_KEY) === '1' && getAiBatchDeepReasoning() === true, 'setAiBatchDeepReasoning(true) persists');
setAiBatchDeepReasoning(false);
assert(memoryLocal.get(AI_BATCH_DEEP_REASONING_KEY) === '0' && getAiBatchDeepReasoning() === false, 'setAiBatchDeepReasoning(false) persists');
setAiProvider('lmstudio');
assert(getAiProvider() === 'lmstudio', 'lmstudio persists');
setAiProvider('local');
assert(getAiProvider() === 'ollama', 'local alias maps to ollama');

setAiProvider('openai');
setAiApiKey('  secret-key  ');
assert(getAiApiKey() === 'secret-key', 'setAiApiKey trims whitespace');
assert(getAiApiKeyRemember() === true, 'remember API key defaults to true');
assert(
    memorySession.get(`${AI_API_KEY_STORAGE_KEY}_openai`) === 'secret-key',
    'key lives in sessionStorage scoped by provider'
);
assert(
    memoryLocal.get(`${AI_API_KEY_STORAGE_KEY}_openai`) === 'secret-key',
    'key persisted in localStorage by default'
);

assert(getAiConnected() === false, 'not connected by default');
assert(isAiReady() === false, 'not ready until probe succeeds');
setAiConnected(true);
assert(isAiReady() === true, 'ready when connected + key present');

clearAiApiKey();
memoryLocal.clear();
memorySession.clear();
setAiProvider('openai');
setAiApiKey('openai-only');
memorySession.set(AI_API_KEY_STORAGE_KEY, 'legacy-shared');
assert(getAiApiKey('openai') === 'openai-only', 'scoped openai key wins over legacy');
assert(getAiApiKey('gemini') === '', 'gemini does not inherit openai or legacy key');
assert(!memorySession.has(AI_API_KEY_STORAGE_KEY), 'stale legacy slot discarded when scoped keys exist');
setAiProvider('gemini');
assert(getAiApiKey('gemini') === '', 'active gemini still empty when only openai is scoped');
assert(
    getAiApiKey('openai') === 'openai-only',
    'openai scoped key readable while another provider is active'
);

clearAiApiKey();
memoryLocal.clear();
memorySession.clear();
setAiProvider('gemini');
memoryLocal.set(AI_API_KEY_STORAGE_KEY, 'legacy-gemini');
assert(getAiApiKey('openai') === '', 'legacy key is not offered to a non-active provider');
assert(getAiApiKey('gemini') === 'legacy-gemini', 'legacy migrates only to active provider');
assert(
    memorySession.get(`${AI_API_KEY_STORAGE_KEY}_gemini`) === 'legacy-gemini',
    'legacy moved into scoped session key'
);
assert(!memoryLocal.has(AI_API_KEY_STORAGE_KEY), 'legacy slot cleared after migrate');

// Model isolation: LM Studio slash IDs must never leak into OpenRouter
memoryLocal.clear();
memorySession.clear();
setAiProvider('lmstudio');
setAiModel('google/gemma-4-e2b', 'lmstudio');
assert(getAiModel('lmstudio') === 'google/gemma-4-e2b', 'lmstudio keeps its own scoped model');
assert(!memoryLocal.has(AI_MODEL_STORAGE_KEY), 'setAiModel clears shared legacy model key');
assert(getAiModel('openrouter') === 'openrouter/free', 'openrouter does not inherit lmstudio model');

assert(
    isNewerModelHintDismissed('gemini', 'gemini-3.6-flash', 'gemini-3.7-flash') === false,
    'newer-model notice starts undismissed'
);
dismissNewerModelHint('gemini', 'gemini-3.6-flash', 'gemini-3.7-flash');
assert(
    isNewerModelHintDismissed('gemini', 'gemini-3.6-flash', 'gemini-3.7-flash') === true,
    'newer-model notice remembers hide for that pair'
);
assert(
    isNewerModelHintDismissed('gemini', 'gemini-3.6-flash', 'gemini-3.8-flash') === false,
    'newer-model notice returns for a later recommended id'
);
assert(memoryLocal.has(AI_NEWER_MODEL_DISMISS_KEY), 'newer-model dismiss map is persisted');

clearAiApiKey();
memoryLocal.clear();
memorySession.clear();
setAiProvider('openai');
setAiApiKey('keep-me', { remember: true });
setAiConnected(true);
assert(memoryLocal.get(AI_CONNECTED_KEY) === '1', 'remembered key persists connected flag');
memorySession.clear();
assert(getAiConnected() === true, 'connected survives tab close when the key is remembered');
assert(isAiReady() === true, 'ready after tab close when the key is remembered');

clearAiApiKey();
memoryLocal.clear();
memorySession.clear();
setAiProvider('openai');
setAiApiKeyRemember(false);
setAiApiKey('session-only');
setAiConnected(true);
assert(!memoryLocal.has(AI_CONNECTED_KEY), 'session-only key does not persist connected');
memorySession.clear();
assert(getAiConnected() === false, 'connected does not survive tab close without remember');

clearAiApiKey();
memoryLocal.clear();
memorySession.clear();
setAiProvider('ollama');
setAiConnected(true);
memorySession.clear();
assert(getAiConnected() === true, 'local connection survives tab close (no API key)');

console.log(`\naiSettings: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
