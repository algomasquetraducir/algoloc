// tests/aiProviders.test.js
// Local-only provider registry, LM Studio reasoning_effort:'none', 400 fallback, and SSE streaming.

import { normalizeHttpError, normalizeNetworkError } from '../src/core/ai/providers/errors.js';
import {
    AI_PROVIDERS,
    getProvider,
    listLocalProviders,
    resolveProviderClass,
    sendChat
} from '../src/core/ai/providers/registry.js';
import {
    LMSTUDIO_DEFAULT_BASE,
    discoverLocalAiServers,
    getLocalAiServerLabel,
    isAllowedLocalAiBaseUrl,
    listLmStudioModels,
    sendLmStudioChat,
    probeLmStudio
} from '../src/core/ai/providers/lmstudio.js';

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

console.log('\naiProviders — local-only registry');
{
    assert(AI_PROVIDERS.length === 2, 'registry has exactly 2 providers');
    assert(listLocalProviders().length === 2, 'both providers are local');
    assert(Boolean(getProvider('webgpu')), 'webgpu registered');
    assert(Boolean(getProvider('lmstudio')), 'lmstudio registered');
    assert(getProvider('openrouter') === null, 'openrouter removed');
    assert(getProvider('gemini') === null, 'gemini removed');
    assert(getProvider('anthropic') === null, 'anthropic removed');
    assert(getProvider('openai') === null, 'openai removed');
    assert(getProvider('ollama') === null, 'ollama removed');
    assert(resolveProviderClass('webgpu') === 'local', 'webgpu class is local');
    assert(resolveProviderClass('lmstudio') === 'local', 'lmstudio class is local');
    assert(getProvider('webgpu').supportsUnload === true, 'webgpu supports unload');
    assert(getProvider('lmstudio').supportsUnload === false, 'lmstudio does not support unload');
}

console.log('\naiProviders — error normalization');
{
    assert(normalizeHttpError(500).code === 'server', '500 maps to server');
    assert(normalizeNetworkError(new TypeError('Failed to fetch')).code === 'cors', 'fetch TypeError maps to cors');
    assert(normalizeNetworkError(Object.assign(new Error('abort'), { name: 'AbortError' })).code === 'timeout', 'AbortError maps to timeout');
}

console.log('\naiProviders — LM Studio list / non-stream / 400 fallback / SSE stream');
{
    const mockListFetch = async () => ({
        ok: true,
        status: 200,
        headers: new Headers(),
        text: async () => JSON.stringify({
            data: [
                { id: 'google/gemma-4-e4b' },
                { id: 'text-embedding-nomic-embed-text-v1.5' }
            ]
        })
    });
    const models = await listLmStudioModels({ baseUrl: LMSTUDIO_DEFAULT_BASE }, { fetchImpl: mockListFetch });
    assert(models.length === 1 && models[0] === 'google/gemma-4-e4b', 'filters out embedding models');

    let capturedBody = null;
    const mockChatFetch = async (_url, init) => {
        capturedBody = JSON.parse(init.body);
        return {
            ok: true,
            status: 200,
            headers: new Headers({ 'content-type': 'application/json' }),
            text: async () => JSON.stringify({
                model: 'google/gemma-4-e4b',
                choices: [{ message: { content: 'Hola' }, finish_reason: 'stop' }]
            })
        };
    };
    const res = await sendLmStudioChat(
        { baseUrl: LMSTUDIO_DEFAULT_BASE, model: 'google/gemma-4-e4b' },
        { messages: [{ role: 'user', content: 'Hi' }], fetchImpl: mockChatFetch }
    );
    assert(capturedBody.reasoning_effort === 'none', 'sends reasoning_effort: none by default');
    assert(capturedBody.stream === false, 'non-stream request uses stream: false');
    assert(res.text === 'Hola', 'parses completion text');

    // 400 fallback removes reasoning_effort
    const payloads = [];
    const mock400Fallback = async (_url, init) => {
        const body = JSON.parse(init.body);
        payloads.push(body);
        if (payloads.length === 1) {
            return {
                ok: false,
                status: 400,
                headers: new Headers(),
                text: async () => JSON.stringify({ error: { message: 'unknown field reasoning_effort' } })
            };
        }
        return {
            ok: true,
            status: 200,
            headers: new Headers({ 'content-type': 'application/json' }),
            text: async () => JSON.stringify({
                model: 'test-model',
                choices: [{ message: { content: 'OK' } }]
            })
        };
    };
    const fb = await sendLmStudioChat(
        { baseUrl: LMSTUDIO_DEFAULT_BASE, model: 'test-model' },
        { messages: [{ role: 'user', content: 'Hi' }], fetchImpl: mock400Fallback }
    );
    assert(payloads.length === 2 && !('reasoning_effort' in payloads[1]) && fb.text === 'OK', 'retries without reasoning_effort on HTTP 400');

    // SSE streaming via sendChat seam
    const ssePayload = [
        'data: {"model":"google/gemma-4-e4b","choices":[{"delta":{"content":"Hola "}}]}\n\n',
        'data: {"model":"google/gemma-4-e4b","choices":[{"delta":{"content":"mundo"},"finish_reason":"stop"}]}\n\n',
        'data: [DONE]\n\n'
    ].join('');
    const encoder = new TextEncoder();
    const mockSseFetch = async (_url, init) => {
        const body = JSON.parse(init.body);
        assert(body.stream === true && body.reasoning_effort === 'none', 'SSE stream keeps reasoning_effort: none');
        return {
            ok: true,
            status: 200,
            headers: new Headers({ 'content-type': 'text/event-stream' }),
            body: new ReadableStream({
                start(controller) {
                    controller.enqueue(encoder.encode(ssePayload));
                    controller.close();
                }
            })
        };
    };
    const chunks = [];
    const sseRes = await sendChat(
        'lmstudio',
        { baseUrl: LMSTUDIO_DEFAULT_BASE, model: 'google/gemma-4-e4b' },
        {
            messages: [{ role: 'user', content: 'Hi' }],
            fetchImpl: mockSseFetch,
            onChunk: (delta, acc) => chunks.push([delta, acc])
        }
    );
    assert(sseRes.text === 'Hola mundo', 'SSE stream accumulates final text');
    assert(chunks.length === 2 && chunks[1][1] === 'Hola mundo', 'SSE stream emits incremental onChunk updates');

    // Probe OK
    let probeStep = 0;
    const mockProbeFetch = async () => {
        probeStep += 1;
        if (probeStep === 1) {
            return {
                ok: true,
                status: 200,
                headers: new Headers(),
                text: async () => JSON.stringify({ data: [{ id: 'google/gemma-4-e4b' }] })
            };
        }
        return {
            ok: true,
            status: 200,
            headers: new Headers({ 'content-type': 'application/json' }),
            text: async () => JSON.stringify({ choices: [{ message: { content: 'OK' } }] })
        };
    };
    const probe = await probeLmStudio({ baseUrl: LMSTUDIO_DEFAULT_BASE, model: 'google/gemma-4-e4b' }, { fetchImpl: mockProbeFetch });
    assert(probe.ok === true && probe.models[0] === 'google/gemma-4-e4b', 'probe succeeds when model answers');

    // Local server discovery & labeling (LM Studio, Jan, Ollama)
    assert(getLocalAiServerLabel('http://127.0.0.1:1234') === 'LM Studio', 'labels port 1234 as LM Studio');
    assert(getLocalAiServerLabel('http://127.0.0.1:1337') === 'Jan', 'labels port 1337 as Jan');
    assert(getLocalAiServerLabel('http://127.0.0.1:11434') === 'Ollama', 'labels port 11434 as Ollama');
    assert(isAllowedLocalAiBaseUrl('http://127.0.0.1:1337') === true, 'allows Jan loopback');
    assert(isAllowedLocalAiBaseUrl('https://api.openai.com') === false, 'rejects non-loopback origin');

    const discovered = await discoverLocalAiServers({
        fetchImpl: async (url) => {
            if (String(url).startsWith('http://127.0.0.1:1337/')) {
                return {
                    ok: true,
                    status: 200,
                    headers: new Headers(),
                    text: async () => JSON.stringify({ data: [{ id: 'apertus-8b' }] })
                };
            }
            throw new TypeError('Failed to fetch');
        },
        timeoutMs: 300
    });
    const jan = discovered.find((s) => s.id === 'jan');
    const lm = discovered.find((s) => s.id === 'lmstudio');
    assert(jan?.reachable === true && jan.models[0] === 'apertus-8b', 'discovers running Jan server');
    assert(lm?.reachable === false && lm.models.length === 0, 'marks unreachable LM Studio offline');
}

console.log(`\naiProviders: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
