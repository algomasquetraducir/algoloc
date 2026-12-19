// tests/aiProviders.test.js
// Provider adapters + error normalization — mocked fetch only (no live calls).

import {
    normalizeHttpError,
    normalizeNetworkError,
    createAiError
} from '../src/core/ai/providers/errors.js';
import { sendChat, getProvider, resolveProviderClass, probeProvider } from '../src/core/ai/providers/registry.js';
import {
    sendOpenAiCompatibleChat,
    openAiModelOmitsTemperature,
    buildOpenAiChatCompletionsBody
} from '../src/core/ai/providers/openaiCompatible.js';
import {
    OPENROUTER_DEFAULT_MODEL,
    openRouterAttributionHeaders,
    validateOpenRouterKey,
    sendOpenRouterChat,
    probeOpenRouter
} from '../src/core/ai/providers/openrouter.js';
import {
    OPENROUTER_PKCE_STORAGE_KEY,
    OPENROUTER_POPUP_NAME,
    OPENROUTER_MESSAGE_TYPE,
    canUseOpenRouterOAuth,
    computeOpenRouterPopupRect,
    generatePkcePair,
    buildOpenRouterAuthUrl,
    startOpenRouterOAuth,
    startOpenRouterOAuthPopup,
    relayOpenRouterOAuthPopupIfNeeded,
    consumeOpenRouterOAuthCallback
} from '../src/core/ai/openrouterAuth.js';
import {
    LMSTUDIO_DEFAULT_BASE,
    listLmStudioModels,
    sendLmStudioChat,
    probeLmStudio
} from '../src/core/ai/providers/lmstudio.js';
import {
    sendAnthropicChat,
    listAnthropicModels,
    anthropicModelOmitsTemperature,
    buildAnthropicMessagesBody
} from '../src/core/ai/providers/anthropic.js';
import {
    GEMINI_DEFAULT_MODEL,
    sendGeminiChat,
    buildGeminiGenerateContentBody,
    extractGeminiReplyText,
    geminiFastThinkingConfig,
    geminiModelOmitsTemperature
} from '../src/core/ai/providers/gemini.js';
import {
    sendOllamaChat,
    listOllamaModels,
    probeOllama,
    unloadOllamaModel,
    OLLAMA_DEFAULT_MODEL,
    OLLAMA_PULL_COMMAND,
    ollamaModelForRamTier,
    ollamaPullCommand,
    buildOllamaOriginsServeCommand
} from '../src/core/ai/providers/ollama.js';
import { runConnectionDoctor, isSafariBrowser } from '../src/core/ai/connectionDoctor.js';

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

/**
 * @param {*} body
 * @param {number} [status]
 * @param {Record<string, string>} [headers]
 */
function jsonResponse(body, status = 200, headers = {}) {
    const headerMap = new Map(Object.entries(headers));
    return {
        ok: status >= 200 && status < 300,
        status,
        headers: { get: (k) => headerMap.get(k.toLowerCase()) || headerMap.get(k) || null },
        text: async () => (body == null ? '' : typeof body === 'string' ? body : JSON.stringify(body)),
        json: async () => body
    };
}

console.log('\naiProviders — error normalization');
{
    assert(normalizeHttpError(401).code === 'auth', '401 → auth');
    assert(normalizeHttpError(402).code === 'billing', '402 → billing');
    assert(normalizeHttpError(429, { retryAfterHeader: '2' }).retryAfterMs === 2000, '429 retry-after');
    assert(normalizeHttpError(500).retryable === true, '500 retryable');
    assert(normalizeHttpError(404, { bodyHint: 'model_not_found' }).code === 'model', '404 model');
    assert(
        normalizeHttpError(403, { bodyHint: 'insufficient_quota' }).code === 'billing',
        'quota hint → billing'
    );
    assert(
        normalizeHttpError(429, { bodyHint: 'RESOURCE_EXHAUSTED' }).code === 'rate_limit',
        'resource_exhausted → rate_limit'
    );
    assert(
        normalizeHttpError(503, { bodyHint: 'resource_exhausted' }).code === 'rate_limit',
        'resource_exhausted status-agnostic → rate_limit'
    );
    const net = normalizeNetworkError(new TypeError('Failed to fetch'));
    assert(net.code === 'cors' || net.code === 'network', 'fetch failure normalized');
    assert(!createAiError({ code: 'auth', message: 'sk-abc' }).message.includes('Bearer'), 'safe message');
}

console.log('\naiProviders — OpenAI-compatible');
{
    const fetchImpl = async (url, init) => {
        assert(String(url).includes('/chat/completions'), 'openai chat url');
        assert(String(init.headers.Authorization).startsWith('Bearer '), 'openai bearer');
        const body = JSON.parse(init.body);
        assert(body.messages[0].content === 'Hello', 'openai forwards messages');
        assert(body.temperature === 0.2, 'openai classic models keep temperature');
        return jsonResponse({
            model: 'gpt-4o-mini',
            choices: [{ message: { content: 'Hola' }, finish_reason: 'stop' }],
            usage: { prompt_tokens: 3, completion_tokens: 1 }
        });
    };
    const result = await sendOpenAiCompatibleChat(
        { apiKey: 'sk-test' },
        { messages: [{ role: 'user', content: 'Hello' }], model: 'gpt-4o-mini', fetchImpl }
    );
    assert(result.text === 'Hola', 'openai text');

    assert(openAiModelOmitsTemperature('gpt-5.6-luna') === true, 'luna omits temperature');
    assert(openAiModelOmitsTemperature('gpt-6-astra') === true, 'gpt-6-astra omits temperature');
    assert(openAiModelOmitsTemperature('gpt-5-mini') === true, 'gpt-5-mini omits temperature');
    assert(openAiModelOmitsTemperature('o3-mini') === true, 'o3-mini omits temperature');
    assert(openAiModelOmitsTemperature('gpt-4o-mini') === false, '4o-mini keeps temperature');
    const reasoningBody = buildOpenAiChatCompletionsBody({
        model: 'gpt-5-mini',
        messages: [{ role: 'user', content: 'Hi' }],
        temperature: 0.2
    });
    assert(!('temperature' in reasoningBody), 'reasoning body omits temperature');
    assert(reasoningBody.model === 'gpt-5-mini', 'reasoning body keeps model');

    let reasoningSawTemp = false;
    const reasoningFetch = async (_url, init) => {
        const body = JSON.parse(init.body);
        reasoningSawTemp = Object.prototype.hasOwnProperty.call(body, 'temperature');
        return jsonResponse({
            model: 'gpt-5-mini',
            choices: [{ message: { content: 'OK' }, finish_reason: 'stop' }]
        });
    };
    await sendOpenAiCompatibleChat(
        { apiKey: 'sk-test', model: 'gpt-5-mini' },
        {
            messages: [{ role: 'user', content: 'Hi' }],
            model: 'gpt-5-mini',
            temperature: 0.2,
            fetchImpl: reasoningFetch
        }
    );
    assert(reasoningSawTemp === false, 'sendChat omits temperature for gpt-5-mini');

    assert(
        normalizeHttpError(400, {
            bodyHint: "Unsupported value: 'temperature' does not support 0.2 with this model."
        }).code === 'model',
        '400 temperature → model'
    );

    let authThrown = false;
    try {
        await sendOpenAiCompatibleChat({ apiKey: '' }, { messages: [], fetchImpl });
    } catch (e) {
        authThrown = e.code === 'auth';
    }
    assert(authThrown, 'openai missing key');

    const failFetch = async () => jsonResponse({ error: { message: 'invalid_api_key' } }, 401);
    let auth2 = false;
    try {
        await sendOpenAiCompatibleChat({ apiKey: 'bad' }, { messages: [{ role: 'user', content: 'x' }], fetchImpl: failFetch });
    } catch (e) {
        auth2 = e.code === 'auth';
    }
    assert(auth2, 'openai 401 mapped');
}

console.log('\naiProviders — Anthropic');
{
    assert(anthropicModelOmitsTemperature('claude-sonnet-5') === true, 'sonnet-5 omits temperature');
    assert(anthropicModelOmitsTemperature('claude-sonnet-5-5') === true, 'sonnet-5-5 omits temperature');
    assert(anthropicModelOmitsTemperature('claude-haiku-5-5') === true, 'haiku-5-5 omits temperature');
    assert(anthropicModelOmitsTemperature('claude-opus-5-5') === true, 'opus-5-5 omits temperature');
    assert(anthropicModelOmitsTemperature('claude-opus-5') === true, 'opus-5 omits temperature');
    assert(anthropicModelOmitsTemperature('claude-fable-5') === true, 'fable-5 omits temperature');
    assert(anthropicModelOmitsTemperature('claude-opus-4-8') === true, 'opus-4-8 omits temperature');
    assert(anthropicModelOmitsTemperature('claude-opus-4-7') === true, 'opus-4-7 omits temperature');
    assert(
        anthropicModelOmitsTemperature('claude-sonnet-4-6') === false,
        'sonnet-4-6 keeps temperature'
    );
    assert(
        anthropicModelOmitsTemperature('claude-haiku-4-5-20251001') === false,
        'haiku keeps temperature'
    );
    const sonnet5Body = buildAnthropicMessagesBody({
        model: 'claude-sonnet-5',
        messages: [{ role: 'user', content: 'Hi' }],
        temperature: 0
    });
    assert(!('temperature' in sonnet5Body), 'sonnet-5 body omits temperature');
    const legacyBody = buildAnthropicMessagesBody({
        model: 'claude-sonnet-4-6',
        messages: [{ role: 'user', content: 'Hi' }],
        temperature: 0
    });
    assert(legacyBody.temperature === 0, 'sonnet-4-6 body keeps temperature');

    const fetchImpl = async (url, init) => {
        assert(String(url).includes('/v1/messages'), 'anthropic url');
        assert(init.headers['x-api-key'] === 'ant-key', 'anthropic key header');
        const body = JSON.parse(init.body);
        assert(body.system === 'Be brief', 'anthropic system split');
        assert(body.temperature === 0.2, 'legacy anthropic default includes temperature');
        return jsonResponse({
            model: 'claude-sonnet-4-20250514',
            content: [{ type: 'text', text: 'Bonjour' }],
            stop_reason: 'end_turn',
            usage: { input_tokens: 4, output_tokens: 1 }
        });
    };
    const result = await sendAnthropicChat(
        { apiKey: 'ant-key', model: 'claude-sonnet-4-20250514' },
        {
            messages: [
                { role: 'system', content: 'Be brief' },
                { role: 'user', content: 'Hi' }
            ],
            fetchImpl
        }
    );
    assert(result.text === 'Bonjour', 'anthropic text');

    let sonnet5OmitOk = false;
    await sendAnthropicChat(
        { apiKey: 'ant-key' },
        {
            model: 'claude-sonnet-5',
            messages: [{ role: 'user', content: 'Hi' }],
            temperature: 0,
            fetchImpl: async (_url, init) => {
                const body = JSON.parse(init.body);
                sonnet5OmitOk = !('temperature' in body);
                return jsonResponse({
                    model: 'claude-sonnet-5',
                    content: [{ type: 'text', text: 'OK' }],
                    stop_reason: 'end_turn'
                });
            }
        }
    );
    assert(sonnet5OmitOk, 'sendAnthropicChat omits temperature for sonnet-5');

    const listed = await listAnthropicModels(
        { apiKey: 'ant-key' },
        {
            fetchImpl: async (url, init) => {
                assert(String(url).includes('/v1/models'), 'anthropic models url');
                assert(init.headers['x-api-key'] === 'ant-key', 'anthropic models key');
                return jsonResponse({
                    data: [{ id: 'claude-sonnet-5' }, { id: 'claude-opus-5' }]
                });
            }
        }
    );
    assert(listed.includes('claude-sonnet-5') && listed.includes('claude-opus-5'), 'anthropic lists live models');

    const fallback = await listAnthropicModels({});
    assert(fallback.includes('claude-sonnet-5-5'), 'anthropic curated fallback without key');
}

console.log('\naiProviders — Gemini');
{
    assert(GEMINI_DEFAULT_MODEL === 'gemini-helium', 'gemini default is gemini-helium');
    assert(
        geminiFastThinkingConfig('gemini-helium').thinkingLevel === 'MINIMAL' &&
            geminiFastThinkingConfig('gemini-helium').thinkingBudget == null,
        'gemini helium uses thinkingLevel MINIMAL'
    );
    assert(geminiModelOmitsTemperature('gemini-helium') === true, 'gemini helium omits temperature');
    assert(
        geminiFastThinkingConfig('gemini-4-hydrogen').thinkingLevel === 'LOW' &&
            geminiFastThinkingConfig('gemini-4-hydrogen').thinkingBudget == null,
        'gemini 4 hydrogen uses thinkingLevel LOW'
    );
    assert(geminiModelOmitsTemperature('gemini-4-hydrogen') === true, '4 hydrogen omits temperature');
    const deepGeminiBody = buildGeminiGenerateContentBody({
        model: 'gemini-helium',
        messages: [{ role: 'user', content: 'Hi' }],
        allowReasoning: true
    });
    assert(
        !('thinkingConfig' in (deepGeminiBody.generationConfig || {})),
        'gemini allowReasoning omits thinkingConfig'
    );
    assert(
        geminiFastThinkingConfig('gemini-2.5-flash').thinkingBudget === 0 &&
            geminiFastThinkingConfig('gemini-2.5-flash').thinkingLevel == null,
        '2.5 flash uses thinkingBudget 0'
    );
    assert(
        geminiFastThinkingConfig('gemini-3.6-flash').thinkingLevel === 'MINIMAL' &&
            geminiFastThinkingConfig('gemini-3.6-flash').thinkingBudget == null,
        '3.6 flash uses thinkingLevel MINIMAL'
    );
    assert(
        geminiFastThinkingConfig('gemini-3.7-flash').thinkingLevel === 'LOW',
        '3.7 flash uses thinkingLevel LOW (no MINIMAL)'
    );
    assert(
        geminiFastThinkingConfig('gemini-3.8-flash').thinkingLevel === 'LOW',
        '3.8 flash uses thinkingLevel LOW (no MINIMAL)'
    );
    assert(
        geminiFastThinkingConfig('gemini-4-argon').thinkingLevel === 'LOW' &&
            geminiFastThinkingConfig('gemini-4-argon').thinkingBudget == null,
        'gemini 4 argon uses thinkingLevel LOW'
    );
    assert(
        geminiFastThinkingConfig('gemini-3.5-flash-lite').thinkingLevel === 'MINIMAL',
        '3.5 flash-lite uses MINIMAL'
    );

    const payload = buildGeminiGenerateContentBody({
        model: 'gemini-3.6-flash',
        messages: [
            { role: 'system', content: 'Translate.' },
            { role: 'user', content: 'Hi' }
        ],
        temperature: 0.2
    });
    assert(payload.generationConfig?.thinkingConfig?.thinkingLevel === 'MINIMAL', 'gemini 3.6 body is MINIMAL');
    assert(payload.generationConfig?.thinkingConfig?.thinkingBudget == null, 'gemini 3.6 body has no thinkingBudget');
    assert(!('temperature' in payload.generationConfig), 'gemini 3.6 body omits temperature');
    assert(geminiModelOmitsTemperature('gemini-4-argon') === true, '4 argon omits temperature');
    assert(geminiModelOmitsTemperature('gemini-3.8-flash') === true, '3.8 flash omits temperature');
    assert(geminiModelOmitsTemperature('gemini-3.5-flash-lite') === false, '3.5 flash-lite keeps temperature');
    assert(geminiModelOmitsTemperature('gemini-2.5-flash') === false, '2.5 flash keeps temperature');
    assert(payload.systemInstruction?.parts?.[0]?.text === 'Translate.', 'gemini system instruction');
    assert(
        extractGeminiReplyText([
            { thought: true, text: 'I will greet.' },
            { text: 'Ciao' }
        ]) === 'Ciao',
        'gemini drops thought parts'
    );
    assert(
        buildGeminiGenerateContentBody({
            model: 'gemini-2.5-flash',
            messages: [{ role: 'user', content: 'Hi' }]
        }).generationConfig.thinkingConfig.thinkingBudget === 0,
        'gemini 2.5 body is thinkingBudget 0'
    );
    assert(
        buildGeminiGenerateContentBody({
            model: 'gemini-2.5-flash',
            messages: [{ role: 'user', content: 'Hi' }],
            temperature: 0.2
        }).generationConfig.temperature === 0.2,
        'gemini 2.5 body keeps temperature'
    );

    let capturedBody = '';
    const fetchImpl = async (url, init) => {
        assert(String(url).includes('generateContent'), 'gemini url');
        assert(String(url).includes('key=gem-key'), 'gemini key query');
        capturedBody = String(init?.body || '');
        return jsonResponse({
            candidates: [
                {
                    content: {
                        parts: [{ thought: true, text: 'reason' }, { text: 'Ciao' }]
                    },
                    finishReason: 'STOP'
                }
            ],
            usageMetadata: { promptTokenCount: 2, candidatesTokenCount: 1 }
        });
    };
    const result = await sendGeminiChat(
        { apiKey: 'gem-key', model: 'gemini-3.6-flash' },
        { messages: [{ role: 'user', content: 'Hi' }], fetchImpl }
    );
    assert(result.text === 'Ciao', 'gemini text');
    assert(
        JSON.parse(capturedBody).generationConfig.thinkingConfig.thinkingLevel === 'MINIMAL',
        'gemini request uses MINIMAL for 3.6'
    );
    assert(!('temperature' in JSON.parse(capturedBody).generationConfig), 'gemini 3.6 request omits temperature');

    let geminiAttempts = 0;
    const retry400 = await sendGeminiChat(
        { apiKey: 'gem-key', model: 'gemini-3.6-flash' },
        {
            messages: [{ role: 'user', content: 'Hi' }],
            fetchImpl: async (_url, init) => {
                geminiAttempts += 1;
                const sent = JSON.parse(String(init?.body || '{}'));
                if (geminiAttempts === 1) {
                    assert(sent.generationConfig.thinkingConfig, 'first try includes thinkingConfig');
                    return jsonResponse({ error: { message: 'Request contains an invalid argument.' } }, 400);
                }
                assert(!sent.generationConfig.thinkingConfig, '400 retry drops thinkingConfig');
                return jsonResponse({
                    candidates: [{ content: { parts: [{ text: 'Hola' }] }, finishReason: 'STOP' }]
                });
            }
        }
    );
    assert(retry400.text === 'Hola', 'gemini 400 thinking retry succeeds');
    assert(geminiAttempts === 2, 'gemini retries once after thinking 400');
}

console.log('\naiProviders — Ollama');
{
    const fetchImpl = async (url, init) => {
        if (String(url).endsWith('/api/tags')) {
            return jsonResponse({ models: [{ name: 'llama3.2:latest' }] });
        }
        assert(String(url).endsWith('/api/chat'), 'ollama chat url');
        assert(!init.headers.Authorization, 'ollama no auth header');
        return jsonResponse({
            model: 'llama3.2',
            message: { role: 'assistant', content: 'Hola local' },
            done: true
        });
    };
    const models = await listOllamaModels({}, { fetchImpl });
    assert(models.includes('llama3.2:latest'), 'ollama lists models');
    const result = await sendOllamaChat(
        {},
        { messages: [{ role: 'user', content: 'Hi' }], fetchImpl }
    );
    assert(result.text === 'Hola local', 'ollama text');
    assert(OLLAMA_DEFAULT_MODEL === 'gemma4:e2b', 'ollama default is gemma4:e2b');
    assert(OLLAMA_PULL_COMMAND === 'ollama pull gemma4:e2b', 'pull command matches default');
    assert(ollamaModelForRamTier('light') === 'gemma4:e2b', '8 GB → e2b');
    assert(ollamaModelForRamTier('quality') === 'gemma4:e4b', '16 GB → e4b');
    assert(ollamaPullCommand('gemma4:e2b') === 'ollama pull gemma4:e2b', 'pull helper');
    assert(
        buildOllamaOriginsServeCommand('https://example.com/algoloc/index.html?mode=ai') ===
            'pkill -f ollama; killall Ollama 2>/dev/null; OLLAMA_ORIGINS="https://example.com" ollama serve',
        'origins serve stops then starts with page origin (unix)'
    );
    assert(
        buildOllamaOriginsServeCommand('https://example.com/algoloc/', { windows: true }) ===
            'taskkill /F /IM ollama.exe >nul 2>&1 & taskkill /F /IM Ollama.exe >nul 2>&1 & set OLLAMA_ORIGINS=https://example.com&& ollama serve',
        'origins serve windows stop+start'
    );
    assert(
        buildOllamaOriginsServeCommand('http://localhost:5183/?mode=ai') ===
            'pkill -f ollama; killall Ollama 2>/dev/null; OLLAMA_ORIGINS="http://localhost:5183" ollama serve',
        'local http origin is kept'
    );

    const emptyProbe = await probeOllama(
        {},
        { fetchImpl: async () => jsonResponse({ models: [] }) }
    );
    assert(emptyProbe.ok === false, 'empty tags probe fails');
    assert(emptyProbe.error?.code === 'model', 'empty tags → model code');

    const missingModelProbe = await probeOllama(
        { model: 'gemma4:e2b' },
        {
            fetchImpl: async (url) => {
                if (String(url).endsWith('/api/tags')) {
                    return jsonResponse({ models: [{ name: 'llama3.2:latest' }] });
                }
                throw new Error('chat should not run when model missing');
            }
        }
    );
    assert(missingModelProbe.ok === false, 'missing selected model fails');
    assert(missingModelProbe.error?.code === 'model', 'missing selected → model');
    assert(missingModelProbe.models?.includes('llama3.2:latest'), 'still returns tags');

    const chatFailProbe = await probeOllama(
        { model: 'llama3.2:latest' },
        {
            fetchImpl: async (url) => {
                if (String(url).endsWith('/api/tags')) {
                    return jsonResponse({ models: [{ name: 'llama3.2:latest' }] });
                }
                throw new TypeError('Failed to fetch');
            }
        }
    );
    assert(chatFailProbe.ok === false, 'chat fail after tags');
    assert(chatFailProbe.stage === 'chat', 'chat fail stage');
    assert(chatFailProbe.models?.length === 1, 'chat fail keeps models');
    assert(chatFailProbe.error?.code === 'cors', 'chat network → cors code');

    let tagsAttempts = 0;
    const tagsRetryProbe = await probeOllama(
        { model: 'llama3.2:latest' },
        {
            fetchImpl: async (url) => {
                if (String(url).endsWith('/api/tags')) {
                    tagsAttempts += 1;
                    if (tagsAttempts === 1) throw new TypeError('Failed to fetch');
                    return jsonResponse({ models: [{ name: 'llama3.2:latest' }] });
                }
                return jsonResponse({
                    model: 'llama3.2:latest',
                    message: { role: 'assistant', content: 'OK' },
                    done: true
                });
            }
        }
    );
    assert(tagsRetryProbe.ok === true, 'tags retry then chat pass');
    assert(tagsAttempts === 2, 'tags retried once');

    const okProbe = await probeOllama(
        { model: 'llama3.2:latest' },
        {
            fetchImpl: async (url) => {
                if (String(url).endsWith('/api/tags')) {
                    return jsonResponse({ models: [{ name: 'llama3.2:latest' }] });
                }
                return jsonResponse({
                    model: 'llama3.2:latest',
                    message: { role: 'assistant', content: 'OK' },
                    done: true
                });
            }
        }
    );
    assert(okProbe.ok === true, 'tags + tiny chat pass');
    assert(okProbe.stage === 'chat', 'ok probe stage chat');

    let unloadBody = '';
    await unloadOllamaModel(
        { model: 'gemma4:e2b' },
        {
            fetchImpl: async (url, init) => {
                assert(String(url).endsWith('/api/generate'), 'unload uses generate');
                unloadBody = String(init?.body || '');
                return jsonResponse({ model: 'gemma4:e2b', done: true });
            }
        }
    );
    assert(unloadBody.includes('"keep_alive":0'), 'unload sends keep_alive 0');

    const emptyDoc = await runConnectionDoctor({
        providerId: 'ollama',
        userAgent: 'Mozilla/5.0 Chrome/120.0.0.0 Safari/537.36',
        pageHref: 'http://127.0.0.1:5183/',
        preferredModel: 'gemma4:e4b',
        fetchImpl: async () => jsonResponse({ models: [] })
    });
    assert(emptyDoc.ok === false, 'doctor fails when no models');
    assert(
        emptyDoc.steps.some((s) => s.fixCommand === 'ollama pull gemma4:e4b'),
        'doctor suggests preferred pull'
    );
}

console.log('\naiProviders — OpenRouter + PKCE');
{
    assert(OPENROUTER_DEFAULT_MODEL === 'openrouter/free', 'openrouter default is openrouter/free');
    assert(
        openAiModelOmitsTemperature('openai/gpt-6-luna') === true,
        'prefixed openai gpt-6 omits temperature'
    );
    assert(
        openAiModelOmitsTemperature('anthropic/claude-haiku-5-5') === true,
        'prefixed claude-5.5 omits temperature'
    );
    const headers = openRouterAttributionHeaders('https://algoloc.algomasquetraducir.com/');
    assert(headers['HTTP-Referer'] === 'https://algoloc.algomasquetraducir.com', 'openrouter referer');
    assert(headers['X-Title'] === 'AlgoLoc', 'openrouter title');

    const badProbe = await probeOpenRouter(
        { apiKey: 'sk-or-bad' },
        {
            fetchImpl: async (url) => {
                if (String(url).endsWith('/key')) {
                    return jsonResponse({ error: { message: 'Invalid credentials' } }, 401);
                }
                return jsonResponse({ data: [{ id: 'openrouter/free' }] });
            }
        }
    );
    assert(badProbe.ok === false && badProbe.error?.code === 'auth', 'openrouter probe rejects 401 on /key even if /models is 200');

    const okProbe = await probeOpenRouter(
        { apiKey: 'sk-or-good' },
        {
            fetchImpl: async (url) => {
                if (String(url).endsWith('/key')) {
                    return jsonResponse({ data: { label: 'test', is_free_tier: true } });
                }
                return jsonResponse({ data: [{ id: 'openrouter/free' }, { id: 'meta-llama/llama-4-scout:free' }] });
            }
        }
    );
    assert(okProbe.ok === true && okProbe.models.includes('openrouter/free'), 'openrouter probe validates key and lists models');

    let chatSeenHeaders = null;
    let chatSeenBody = null;
    const chatRes = await sendOpenRouterChat(
        { apiKey: 'sk-or-good', model: 'openrouter/free' },
        {
            messages: [{ role: 'user', content: 'Hi' }],
            fetchImpl: async (_url, init) => {
                chatSeenHeaders = init.headers;
                chatSeenBody = JSON.parse(init.body);
                return jsonResponse({
                    model: 'openrouter/free',
                    choices: [{ message: { content: 'Hola' }, finish_reason: 'stop' }]
                });
            }
        }
    );
    assert(chatRes.text === 'Hola', 'openrouter chat returns text');
    assert(chatSeenHeaders?.['X-Title'] === 'AlgoLoc', 'openrouter chat sends X-Title');
    assert(
        chatSeenBody?.reasoning?.effort === 'none',
        'openrouter disables hidden reasoning by default'
    );

    const openRouterPayloads = [];
    const fallbackRes = await sendOpenRouterChat(
        { apiKey: 'sk-or-good', model: 'meta-llama/llama-4-scout:free' },
        {
            messages: [{ role: 'user', content: 'Hi' }],
            fetchImpl: async (_url, init) => {
                const body = JSON.parse(init.body);
                openRouterPayloads.push(body);
                if (openRouterPayloads.length === 1) {
                    return jsonResponse({ error: { message: 'Unsupported reasoning parameter' } }, 400);
                }
                return jsonResponse({
                    model: 'meta-llama/llama-4-scout:free',
                    choices: [{ message: { content: 'Hola' }, finish_reason: 'stop' }]
                });
            }
        }
    );
    assert(fallbackRes.text === 'Hola', 'openrouter 400 retry succeeds');
    assert(
        openRouterPayloads.length === 2 &&
            openRouterPayloads[0].reasoning?.effort === 'none' &&
            !('reasoning' in openRouterPayloads[1]) &&
            !('temperature' in openRouterPayloads[1]),
        'openrouter 400 fallback omits reasoning and temperature'
    );

    for (const status of [404, 422]) {
        const payloads = [];
        const res = await sendOpenRouterChat(
            { apiKey: 'sk-or-good', model: 'openrouter/free' },
            {
                messages: [{ role: 'user', content: 'Hi' }],
                fetchImpl: async (_url, init) => {
                    payloads.push(JSON.parse(init.body));
                    if (payloads.length === 1) {
                        return jsonResponse({ error: { message: 'No endpoints found matching reasoning' } }, status);
                    }
                    return jsonResponse({
                        model: 'openrouter/free',
                        choices: [{ message: { content: 'Listo' }, finish_reason: 'stop' }]
                    });
                }
            }
        );
        assert(
            res.text === 'Listo' && payloads.length === 2 && !('reasoning' in payloads[1]),
            `openrouter ${status} fallback retries without reasoning/temperature`
        );
    }

    const emptyRetryPayloads = [];
    const emptyRetryRes = await sendOpenRouterChat(
        { apiKey: 'sk-or-good', model: 'openrouter/free' },
        {
            messages: [{ role: 'user', content: 'Hi' }],
            fetchImpl: async (_url, init) => {
                emptyRetryPayloads.push(JSON.parse(init.body));
                if (emptyRetryPayloads.length === 1) {
                    return jsonResponse({ model: 'openrouter/free', choices: [{ message: { content: null } }] });
                }
                return jsonResponse({
                    model: 'openrouter/free',
                    choices: [{ message: { content: 'Recuperado' }, finish_reason: 'stop' }]
                });
            }
        }
    );
    assert(
        emptyRetryRes.text === 'Recuperado' && emptyRetryPayloads.length === 2 && !('reasoning' in emptyRetryPayloads[1]),
        'openrouter empty completion fallback retries without reasoning/temperature'
    );

    assert(canUseOpenRouterOAuth('https://algoloc.algomasquetraducir.com/') === true, 'https supports PKCE');
    assert(canUseOpenRouterOAuth('http://127.0.0.1:5183/') === true, 'localhost http supports PKCE');
    assert(canUseOpenRouterOAuth('file:///Users/demo/dist/index.html') === false, 'file:// disables PKCE');

    const pair = await generatePkcePair();
    assert(pair.codeVerifier.length >= 43 && pair.codeChallenge.length >= 43, 'PKCE pair generated');
    const authUrl = buildOpenRouterAuthUrl({
        callbackUrl: 'http://127.0.0.1:5183/',
        codeChallenge: pair.codeChallenge
    });
    assert(authUrl.includes('code_challenge_method=S256'), 'auth URL uses S256');

    const memSession = new Map();
    const storage = {
        getItem: (k) => memSession.get(k) ?? null,
        setItem: (k, v) => memSession.set(k, String(v)),
        removeItem: (k) => memSession.delete(k)
    };
    let navigatedTo = '';
    await startOpenRouterOAuth({
        remember: true,
        returnProjectId: 42,
        href: 'http://127.0.0.1:5183/?mode=ai',
        storage,
        navigate: (u) => {
            navigatedTo = u;
        }
    });
    assert(navigatedTo.startsWith('https://openrouter.ai/auth?'), 'startOpenRouterOAuth redirects to OpenRouter');
    assert(Boolean(memSession.get(OPENROUTER_PKCE_STORAGE_KEY)), 'PKCE state saved in sessionStorage');

    let replacedUrl = '';
    const cbOk = await consumeOpenRouterOAuthCallback({
        href: 'http://127.0.0.1:5183/?code=abc123',
        storage,
        historyReplace: (u) => {
            replacedUrl = u;
        },
        fetchImpl: async (url, init) => {
            assert(String(url).includes('/api/v1/auth/keys'), 'PKCE exchange endpoint');
            const body = JSON.parse(init.body);
            assert(body.code === 'abc123' && body.code_challenge_method === 'S256', 'PKCE exchange body');
            return jsonResponse({ key: 'sk-or-v1-exchanged' });
        }
    });
    assert(cbOk.handled && cbOk.ok && cbOk.apiKey === 'sk-or-v1-exchanged', 'PKCE callback returns key');
    assert(cbOk.remember === true && cbOk.returnProjectId === 42, 'PKCE callback restores remember & projectId');
    assert(!replacedUrl.includes('code='), 'PKCE callback strips ?code= from URL');
    assert(!memSession.has(OPENROUTER_PKCE_STORAGE_KEY), 'PKCE verifier cleared after exchange');

    // Popup sizing + relay + fallback
    const wideRect = computeOpenRouterPopupRect({ availWidth: 1440, availHeight: 900, screenX: 0, screenY: 0, outerWidth: 1440, outerHeight: 900 });
    assert(wideRect && wideRect.width === 860 && wideRect.height === 780, 'popup sizes to 860x780 on desktop');
    assert(computeOpenRouterPopupRect({ availWidth: 760, availHeight: 800 }) === null, 'narrow screen skips popup');

    let postedToOpener = null;
    let popupClosed = false;
    let popupReplaced = '';
    const relayed = relayOpenRouterOAuthPopupIfNeeded({
        href: 'http://127.0.0.1:5184/?code=popup_code_99',
        opener: {
            postMessage: (msg, origin) => {
                postedToOpener = { msg, origin };
            }
        },
        windowName: OPENROUTER_POPUP_NAME,
        channelImpl: null,
        historyReplace: (u) => {
            popupReplaced = u;
        },
        closeWindow: () => {
            popupClosed = true;
        }
    });
    assert(relayed === true, 'relay runs inside popup');
    assert(postedToOpener?.msg?.type === OPENROUTER_MESSAGE_TYPE && postedToOpener?.msg?.code === 'popup_code_99', 'relay posts code to opener');
    assert(postedToOpener?.origin === 'http://127.0.0.1:5184', 'relay targets same origin');
    assert(!popupReplaced.includes('code=') && popupClosed, 'relay strips ?code= and closes popup');

    assert(
        relayOpenRouterOAuthPopupIfNeeded({
            href: 'http://127.0.0.1:5184/?code=normal_tab',
            opener: null,
            windowName: ''
        }) === false,
        'relay ignores normal tabs without opener or popup name'
    );

    const listeners = new Set();
    const eventTarget = {
        addEventListener: (_t, fn) => listeners.add(fn),
        removeEventListener: (_t, fn) => listeners.delete(fn)
    };
    const fakePopup = { closed: false, location: { href: '' }, close: () => { fakePopup.closed = true; } };
    let openFeatures = '';
    let popupResult = null;
    const popupHandle = await startOpenRouterOAuthPopup({
        remember: true,
        href: 'http://127.0.0.1:5184/',
        storage,
        screenMetrics: { availWidth: 1440, availHeight: 900, screenX: 0, screenY: 0, outerWidth: 1440, outerHeight: 900 },
        eventTarget,
        channelImpl: null,
        openWindow: (_u, _name, features) => {
            openFeatures = features;
            return fakePopup;
        },
        fetchImpl: async () => jsonResponse({ key: 'sk-or-v1-from-popup' }),
        onComplete: (res) => {
            popupResult = res;
        }
    });
    assert(popupHandle.mode === 'popup', 'opens popup when allowed');
    assert(openFeatures.includes('width=860,height=780') && openFeatures.includes('resizable=yes'), 'popup uses generous resizable window');
    assert(fakePopup.location.href.startsWith('https://openrouter.ai/auth?'), 'popup navigates to OpenRouter auth');
    for (const fn of [...listeners]) {
        fn({
            origin: 'http://127.0.0.1:5184',
            data: { type: OPENROUTER_MESSAGE_TYPE, code: 'code_from_msg' }
        });
    }
    await new Promise((r) => setTimeout(r, 10));
    assert(popupResult?.ok === true && popupResult?.apiKey === 'sk-or-v1-from-popup', 'popup exchanges code via message');

    let fallbackUrl = '';
    let flushedBeforeRedirect = false;
    const fallbackHandle = await startOpenRouterOAuthPopup({
        href: 'http://127.0.0.1:5184/',
        storage,
        screenMetrics: { availWidth: 1440, availHeight: 900 },
        openWindow: () => null,
        onBeforeRedirect: async () => {
            flushedBeforeRedirect = true;
        },
        navigate: (u) => {
            fallbackUrl = u;
        }
    });
    assert(fallbackHandle.mode === 'redirect' && flushedBeforeRedirect && fallbackUrl.startsWith('https://openrouter.ai/auth?'), 'blocked popup falls back to same-tab redirect after flush');
}

console.log('\naiProviders — LM Studio');
{
    assert(LMSTUDIO_DEFAULT_BASE === 'http://127.0.0.1:1234', 'lmstudio default port 1234');
    const lmsModels = await listLmStudioModels(
        {},
        {
            fetchImpl: async () =>
                jsonResponse({
                    data: [{ id: 'gemma-4-e2b-it' }, { id: 'text-embedding-nomic' }]
                })
        }
    );
    assert(lmsModels.includes('gemma-4-e2b-it') && !lmsModels.includes('text-embedding-nomic'), 'lmstudio filters embeddings');

    const lmsChat = await sendLmStudioChat(
        { model: 'gemma-4-e2b-it' },
        {
            messages: [{ role: 'user', content: 'Hi' }],
            fetchImpl: async (url, init) => {
                assert(String(url).endsWith('/v1/chat/completions'), 'lmstudio chat url');
                assert(!init.headers.Authorization, 'lmstudio sends no auth header');
                return jsonResponse({
                    model: 'gemma-4-e2b-it',
                    choices: [{ message: { content: 'Hola LM' }, finish_reason: 'stop' }]
                });
            }
        }
    );
    assert(lmsChat.text === 'Hola LM', 'lmstudio chat returns text');

    const lmsEmptyProbe = await probeLmStudio(
        {},
        { fetchImpl: async () => jsonResponse({ data: [] }) }
    );
    assert(!lmsEmptyProbe.ok && lmsEmptyProbe.stage === 'model', 'lmstudio empty list → model stage');

    const lmsOkProbe = await probeLmStudio(
        { model: 'gemma-4-e2b-it' },
        {
            fetchImpl: async (url) => {
                if (String(url).endsWith('/v1/models')) {
                    return jsonResponse({ data: [{ id: 'gemma-4-e2b-it' }] });
                }
                return jsonResponse({
                    model: 'gemma-4-e2b-it',
                    choices: [{ message: { content: 'OK' }, finish_reason: 'stop' }]
                });
            }
        }
    );
    assert(lmsOkProbe.ok && lmsOkProbe.stage === 'chat', 'lmstudio probe passes');

    const lmsDoctorEmpty = await runConnectionDoctor({
        providerId: 'lmstudio',
        userAgent: 'Mozilla/5.0 Chrome/120.0.0.0',
        pageHref: 'http://127.0.0.1:5183/',
        fetchImpl: async () => jsonResponse({ data: [] })
    });
    assert(
        lmsDoctorEmpty.ok === false &&
            lmsDoctorEmpty.steps.every((s) => !String(s.fixCommand || '').includes('ollama pull')),
        'lmstudio doctor never emits ollama pull'
    );
}

console.log('\naiProviders — registry sendChat');
{
    const fetchImpl = async () =>
        jsonResponse({
            choices: [{ message: { content: 'Via seam' }, finish_reason: 'stop' }]
        });
    const out = await sendChat(
        'openai',
        { apiKey: 'sk' },
        { messages: [{ role: 'user', content: 'x' }], fetchImpl }
    );
    assert(out.text === 'Via seam', 'sendChat seam');
    assert(getProvider('local')?.id === 'ollama', 'local alias → ollama');
    assert(resolveProviderClass('ollama') === 'local', 'ollama is local');
    assert(resolveProviderClass('openai') === 'cloud', 'openai is cloud');
    assert(
        resolveProviderClass('openai_compatible', 'http://127.0.0.1:1234/v1') === 'local',
        'loopback custom is local'
    );

    const probe = await probeProvider(
        'openai',
        { apiKey: 'sk' },
        {
            fetchImpl: async () => jsonResponse({ data: [{ id: 'gpt-4o-mini' }] })
        }
    );
    assert(probe.ok && probe.models.includes('gpt-4o-mini'), 'openai probe lists models');
}

console.log('\naiProviders — connection doctor');
{
    assert(isSafariBrowser('Mozilla/5.0 (Macintosh) Safari/605.1.15'), 'detects Safari');
    assert(!isSafariBrowser('Mozilla/5.0 Chrome/120.0.0.0 Safari/537.36'), 'Chrome not Safari');

    const safariDoc = await runConnectionDoctor({
        providerId: 'ollama',
        userAgent: 'Mozilla/5.0 (Macintosh) Version/17.0 Safari/605.1.15',
        pageHref: 'https://example.com/algoloc/',
        fetchImpl: async () => jsonResponse({ models: [] })
    });
    assert(safariDoc.ok === false, 'Safari+HTTPS local fails early');
    assert(safariDoc.steps.some((s) => s.id === 'safari' && s.status === 'fail'), 'safari step');

    const okDoc = await runConnectionDoctor({
        providerId: 'openai',
        apiKey: 'sk-test',
        fetchImpl: async () => jsonResponse({ data: [{ id: 'gpt-4o-mini' }] })
    });
    assert(okDoc.ok === true, 'cloud doctor pass');
}

console.log('\naiProviders — OpenRouter PKCE wizard DOM integration');
{
    const { JSDOM } = await import('jsdom');
    const dom = new JSDOM(
        '<!DOCTYPE html><html><body><div id="aiSetupWizardModal" class="modal hidden"><div id="ai-setup-wizard-root"></div></div><div id="ai-panel-body"></div></body></html>',
        { url: 'https://algoloc.algomasquetraducir.com/?code=pkce_dom_code' }
    );
    const memLocal = new Map();
    const memSession = new Map();
    const mkStore = (m) => ({
        getItem: (k) => m.get(k) ?? null,
        setItem: (k, v) => m.set(k, String(v)),
        removeItem: (k) => m.delete(k)
    });
    const prevGlobals = {
        window: globalThis.window,
        document: globalThis.document,
        HTMLElement: globalThis.HTMLElement,
        HTMLInputElement: globalThis.HTMLInputElement,
        HTMLButtonElement: globalThis.HTMLButtonElement,
        HTMLTextAreaElement: globalThis.HTMLTextAreaElement,
        HTMLSelectElement: globalThis.HTMLSelectElement,
        Element: globalThis.Element,
        Node: globalThis.Node,
        Event: globalThis.Event,
        CustomEvent: globalThis.CustomEvent,
        localStorage: globalThis.localStorage,
        sessionStorage: globalThis.sessionStorage,
        location: globalThis.location
    };

    try {
        globalThis.window = dom.window;
        globalThis.document = dom.window.document;
        globalThis.HTMLElement = dom.window.HTMLElement;
        globalThis.HTMLInputElement = dom.window.HTMLInputElement;
        globalThis.HTMLButtonElement = dom.window.HTMLButtonElement;
        globalThis.HTMLTextAreaElement = dom.window.HTMLTextAreaElement;
        globalThis.HTMLSelectElement = dom.window.HTMLSelectElement;
        globalThis.Element = dom.window.Element;
        globalThis.Node = dom.window.Node;
        globalThis.Event = dom.window.Event;
        globalThis.CustomEvent = dom.window.CustomEvent;
        globalThis.localStorage = mkStore(memLocal);
        globalThis.sessionStorage = mkStore(memSession);
        Object.defineProperty(globalThis, 'location', {
            configurable: true,
            value: dom.window.location
        });

        const { setAiProvider, setAiApiKey, setAiModel, getAiApiKey, getAiModel } = await import(
            '../src/core/aiSettings.js'
        );
        const { openAiSetupWizardModal, closeAiSetupWizardModal } = await import(
            '../src/ui/aiSetupWizard.js'
        );

        memSession.set(
            OPENROUTER_PKCE_STORAGE_KEY,
            JSON.stringify({
                codeVerifier: 'dom_verifier_123456789012345678901234567890',
                remember: true,
                returnProjectId: null,
                createdAt: Date.now()
            })
        );

        const cbRes = await consumeOpenRouterOAuthCallback({
            href: dom.window.location.href,
            storage: globalThis.sessionStorage,
            historyReplace: (next) => dom.window.history.replaceState({}, '', next),
            fetchImpl: async () => jsonResponse({ key: 'sk-or-v1-dom-ok' })
        });
        assert(cbRes.handled && cbRes.ok && cbRes.apiKey === 'sk-or-v1-dom-ok', 'DOM PKCE callback exchanges code');
        assert(!dom.window.location.search.includes('code='), 'DOM PKCE strips ?code= from location');

        setAiProvider('openrouter');
        setAiApiKey(cbRes.apiKey, { remember: cbRes.remember, providerId: 'openrouter' });
        setAiModel('openrouter/free', 'openrouter');
        assert(getAiApiKey('openrouter') === 'sk-or-v1-dom-ok', 'OpenRouter key saved');
        assert(getAiModel('openrouter') === 'openrouter/free', 'OpenRouter default model saved');

        openAiSetupWizardModal({
            initialStep: 3,
            initialProviderId: 'openrouter',
            oauthStatus: 'ok'
        });

        const root = dom.window.document.getElementById('ai-setup-wizard-root');
        const modal = dom.window.document.getElementById('aiSetupWizardModal');
        assert(!modal.classList.contains('hidden'), 'wizard modal opens on PKCE return');
        const step3CloseBtn = root.querySelector('#ai-wizard-close-btn');
        assert(
            Boolean(
                step3CloseBtn &&
                    step3CloseBtn.classList.contains('btn-modal-close') &&
                    String(step3CloseBtn.getAttribute('aria-label') || '').trim()
            ),
            'Step 3 renders top-right close button with aria-label'
        );
        assert(
            Boolean(root.querySelector('.ai-wizard-oauth-status')?.textContent?.includes('OpenRouter')),
            'Step 3 shows OpenRouter OAuth ready banner'
        );
        const picker = root.querySelector('#ai-wizard-model')?.closest('.list-picker');
        assert(picker?.value === 'openrouter/free', 'Step 3 selects openrouter/free');
        assert(
            Boolean(root.querySelector('.ai-wizard-privacy-callout--compact')),
            'Step 3 shows free-route privacy reminder for openrouter/free'
        );

        closeAiSetupWizardModal({ silent: true });

        openAiSetupWizardModal({
            initialStep: 2,
            initialProviderId: 'openrouter',
            oauthStatus: 'failed'
        });
        const step2CloseBtn = root.querySelector('#ai-wizard-close-btn');
        assert(
            Boolean(
                step2CloseBtn &&
                    step2CloseBtn.classList.contains('btn-modal-close') &&
                    String(step2CloseBtn.getAttribute('aria-label') || '').trim()
            ),
            'Step 2 renders top-right close button with aria-label'
        );
        assert(
            Boolean(root.querySelector('.ai-wizard-footer-error')?.textContent),
            'Step 2 failure path shows footer error'
        );
        const detailsEls = [...root.querySelectorAll('details.ai-wizard-details')];
        assert(
            detailsEls.length === 2 && detailsEls[1].open === true && !detailsEls[0].open,
            'Step 2 failure path auto-expands manual API key details only'
        );

        closeAiSetupWizardModal({ silent: true });
        await Promise.resolve();
    } finally {
        for (const [k, v] of Object.entries(prevGlobals)) {
            if (v === undefined) delete globalThis[k];
            else if (k === 'location') {
                Object.defineProperty(globalThis, 'location', { configurable: true, value: v });
            } else {
                globalThis[k] = v;
            }
        }
    }
}

console.log('\naiProviders — Local AI non-thinking & 400 fallback');
{
    let lmsCalls = 0;
    const lmsReply = await sendLmStudioChat(
        { baseUrl: 'http://127.0.0.1:1234', model: 'google/gemma-4-e4b' },
        {
            messages: [{ role: 'user', content: 'Save changes' }],
            fetchImpl: async (_url, init) => {
                lmsCalls += 1;
                const parsed = JSON.parse(init.body);
                if (lmsCalls === 1) {
                    assert(parsed.reasoning_effort === 'none', 'sendLmStudioChat sends reasoning_effort none');
                    return jsonResponse({ error: { message: 'unknown field reasoning_effort' } }, 400);
                }
                assert(!('reasoning_effort' in parsed), 'sendLmStudioChat retries without reasoning_effort on HTTP 400');
                return jsonResponse({
                    model: 'google/gemma-4-e4b',
                    choices: [{ message: { content: 'Guardar cambios' }, finish_reason: 'stop' }]
                });
            }
        }
    );
    assert(lmsCalls === 2 && lmsReply.text === 'Guardar cambios', 'sendLmStudioChat recovers cleanly from HTTP 400');

    let ollamaCalls = 0;
    const ollamaReply = await sendOllamaChat(
        { baseUrl: 'http://127.0.0.1:11434', model: 'gemma4:e4b' },
        {
            messages: [{ role: 'user', content: 'Save changes' }],
            fetchImpl: async (_url, init) => {
                ollamaCalls += 1;
                const parsed = JSON.parse(init.body);
                if (ollamaCalls === 1) {
                    assert(parsed.think === false, 'sendOllamaChat sends think false');
                    return jsonResponse({ error: 'unknown option think' }, 400);
                }
                assert(!('think' in parsed), 'sendOllamaChat retries without think on HTTP 400');
                return jsonResponse({
                    model: 'gemma4:e4b',
                    message: { content: 'Guardar cambios' },
                    done: true
                });
            }
        }
    );
    assert(ollamaCalls === 2 && ollamaReply.text === 'Guardar cambios', 'sendOllamaChat recovers cleanly from HTTP 400');

    await sendLmStudioChat(
        { baseUrl: 'http://127.0.0.1:1234', model: 'google/gemma-4-e4b' },
        {
            messages: [{ role: 'user', content: 'Save changes' }],
            allowReasoning: true,
            fetchImpl: async (_url, init) => {
                const parsed = JSON.parse(init.body);
                assert(!('reasoning_effort' in parsed), 'sendLmStudioChat omits reasoning_effort when allowReasoning is true');
                return jsonResponse({
                    model: 'google/gemma-4-e4b',
                    choices: [{ message: { content: 'Guardar cambios' }, finish_reason: 'stop' }]
                });
            }
        }
    );

    await sendOllamaChat(
        { baseUrl: 'http://127.0.0.1:11434', model: 'gemma4:e4b' },
        {
            messages: [{ role: 'user', content: 'Save changes' }],
            allowReasoning: true,
            fetchImpl: async (_url, init) => {
                const parsed = JSON.parse(init.body);
                assert(!('think' in parsed), 'sendOllamaChat omits think when allowReasoning is true');
                return jsonResponse({
                    model: 'gemma4:e4b',
                    message: { content: 'Guardar cambios' },
                    done: true
                });
            }
        }
    );

    await sendOpenRouterChat(
        { apiKey: 'sk-or-test', model: 'openrouter/free' },
        {
            messages: [{ role: 'user', content: 'Save changes' }],
            allowReasoning: true,
            fetchImpl: async (_url, init) => {
                const parsed = JSON.parse(init.body);
                assert(!('reasoning' in parsed), 'sendOpenRouterChat omits reasoning effort none when allowReasoning is true');
                return jsonResponse({
                    model: 'openrouter/free',
                    choices: [{ message: { content: 'Guardar cambios' }, finish_reason: 'stop' }]
                });
            }
        }
    );
}

console.log(`\naiProviders: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
