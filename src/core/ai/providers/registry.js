// src/core/ai/providers/registry.js
// Provider registry + single sendChat() seam for all adapters.

import {
    ANTHROPIC_DEFAULT_BASE,
    ANTHROPIC_DEFAULT_MODEL,
    listAnthropicModels,
    probeAnthropic,
    sendAnthropicChat
} from './anthropic.js';
import {
    GEMINI_DEFAULT_BASE,
    GEMINI_DEFAULT_MODEL,
    listGeminiModels,
    probeGemini,
    sendGeminiChat
} from './gemini.js';
import {
    LMSTUDIO_DEFAULT_BASE,
    LMSTUDIO_DEFAULT_MODEL,
    LMSTUDIO_DOCS_URL,
    listLmStudioModels,
    probeLmStudio,
    sendLmStudioChat
} from './lmstudio.js';
import {
    OLLAMA_DEFAULT_BASE,
    OLLAMA_DEFAULT_MODEL,
    listOllamaModels,
    probeOllama,
    sendOllamaChat
} from './ollama.js';
import {
    OPENAI_DEFAULT_BASE,
    OPENAI_DEFAULT_MODEL,
    listOpenAiCompatibleModels,
    probeOpenAiCompatible,
    sendOpenAiCompatibleChat
} from './openaiCompatible.js';
import {
    OPENROUTER_DEFAULT_BASE,
    OPENROUTER_DEFAULT_MODEL,
    OPENROUTER_KEYS_URL,
    OPENROUTER_MODELS_URL,
    OPENROUTER_PRIVACY_URL,
    listOpenRouterModels,
    probeOpenRouter,
    sendOpenRouterChat
} from './openrouter.js';
import { createAiError } from './errors.js';

/**
 * @type {readonly import('./types.js').AiProviderDefinition[]}
 */
export const AI_PROVIDERS = Object.freeze([
    {
        id: 'openrouter',
        providerClass: 'cloud',
        displayName: 'OpenRouter',
        displayNameKey: 'ai_provider_openrouter',
        requiresApiKey: true,
        defaultBaseUrl: OPENROUTER_DEFAULT_BASE,
        defaultModel: OPENROUTER_DEFAULT_MODEL,
        pricingUrl: OPENROUTER_MODELS_URL,
        privacyUrl: OPENROUTER_PRIVACY_URL,
        docsUrl: OPENROUTER_KEYS_URL,
        sendChat: sendOpenRouterChat,
        listModels: listOpenRouterModels,
        probe: probeOpenRouter
    },
    {
        id: 'gemini',
        providerClass: 'cloud',
        displayName: 'Google Gemini',
        displayNameKey: 'ai_provider_gemini',
        requiresApiKey: true,
        defaultBaseUrl: GEMINI_DEFAULT_BASE,
        defaultModel: GEMINI_DEFAULT_MODEL,
        pricingUrl: 'https://ai.google.dev/pricing',
        privacyUrl: 'https://policies.google.com/privacy',
        docsUrl: 'https://aistudio.google.com/apikey',
        sendChat: sendGeminiChat,
        listModels: listGeminiModels,
        probe: probeGemini
    },
    {
        id: 'anthropic',
        providerClass: 'cloud',
        displayName: 'Anthropic (Claude)',
        displayNameKey: 'ai_provider_anthropic',
        requiresApiKey: true,
        defaultBaseUrl: ANTHROPIC_DEFAULT_BASE,
        defaultModel: ANTHROPIC_DEFAULT_MODEL,
        pricingUrl: 'https://www.anthropic.com/pricing#anthropic-api',
        privacyUrl: 'https://www.anthropic.com/legal/privacy',
        docsUrl: 'https://console.anthropic.com/settings/keys',
        sendChat: sendAnthropicChat,
        listModels: listAnthropicModels,
        probe: probeAnthropic
    },
    {
        id: 'openai',
        providerClass: 'cloud',
        displayName: 'OpenAI (ChatGPT)',
        displayNameKey: 'ai_provider_openai',
        requiresApiKey: true,
        defaultBaseUrl: OPENAI_DEFAULT_BASE,
        defaultModel: OPENAI_DEFAULT_MODEL,
        pricingUrl: 'https://openai.com/api/pricing/',
        privacyUrl: 'https://openai.com/policies/privacy-policy',
        docsUrl: 'https://platform.openai.com/api-keys',
        sendChat: sendOpenAiCompatibleChat,
        listModels: (creds, opts) => listOpenAiCompatibleModels(creds, { ...opts, providerId: 'openai' }),
        probe: (creds, opts) => probeOpenAiCompatible(creds, { ...opts, providerId: 'openai' })
    },
    {
        id: 'lmstudio',
        providerClass: 'local',
        displayName: 'LM Studio (local)',
        displayNameKey: 'ai_provider_lmstudio',
        requiresApiKey: false,
        supportsUnload: false,
        defaultBaseUrl: LMSTUDIO_DEFAULT_BASE,
        defaultModel: LMSTUDIO_DEFAULT_MODEL,
        docsUrl: LMSTUDIO_DOCS_URL,
        sendChat: sendLmStudioChat,
        listModels: listLmStudioModels,
        probe: probeLmStudio
    },
    {
        id: 'ollama',
        providerClass: 'local',
        displayName: 'Ollama (local)',
        displayNameKey: 'ai_provider_ollama',
        requiresApiKey: false,
        supportsUnload: true,
        defaultBaseUrl: OLLAMA_DEFAULT_BASE,
        defaultModel: OLLAMA_DEFAULT_MODEL,
        docsUrl: 'https://ollama.com/download',
        sendChat: sendOllamaChat,
        listModels: listOllamaModels,
        probe: probeOllama
    },
    {
        id: 'openai_compatible',
        providerClass: 'cloud',
        displayName: 'OpenAI-compatible (custom)',
        displayNameKey: 'ai_provider_openai_compatible',
        requiresApiKey: true,
        defaultBaseUrl: '',
        defaultModel: OPENAI_DEFAULT_MODEL,
        docsUrl: 'https://console.groq.com/keys',
        sendChat: (creds, req) => sendOpenAiCompatibleChat(creds, { ...req, providerId: 'openai_compatible' }),
        listModels: (creds, opts) =>
            listOpenAiCompatibleModels(creds, { ...opts, providerId: 'openai_compatible' }),
        probe: (creds, opts) =>
            probeOpenAiCompatible(creds, { ...opts, providerId: 'openai_compatible' })
    }
]);

const BY_ID = new Map(AI_PROVIDERS.map((p) => [p.id, p]));

/**
 * @param {string} providerId
 * @returns {import('./types.js').AiProviderDefinition|null}
 */
export function getProvider(providerId) {
    if (!providerId) return null;
    // Legacy scaffold id
    if (providerId === 'local') return BY_ID.get('ollama') || null;
    return BY_ID.get(providerId) || null;
}

/**
 * @returns {import('./types.js').AiProviderDefinition[]}
 */
export function listCloudProviders() {
    return AI_PROVIDERS.filter((p) => p.providerClass === 'cloud' && p.id !== 'openai_compatible');
}

/**
 * @returns {import('./types.js').AiProviderDefinition[]}
 */
export function listLocalProviders() {
    return AI_PROVIDERS.filter((p) => p.providerClass === 'local');
}

/**
 * Single chat seam used by Phase C/D.
 * @param {string} providerId
 * @param {import('./types.js').AiCredentials} credentials
 * @param {import('./types.js').AiChatRequest} request
 * @returns {Promise<import('./types.js').AiChatResponse>}
 */
export async function sendChat(providerId, credentials, request) {
    const provider = getProvider(providerId);
    if (!provider) {
        throw createAiError({
            code: 'unknown',
            message: `Unknown AI provider: ${providerId}`,
            retryable: false
        });
    }

    const creds = {
        apiKey: credentials?.apiKey || '',
        baseUrl: credentials?.baseUrl || provider.defaultBaseUrl,
        model: credentials?.model || provider.defaultModel
    };

    if (provider.id === 'openai_compatible' && !String(creds.baseUrl || '').trim()) {
        throw createAiError({
            code: 'unknown',
            message: 'Custom endpoint URL is required for OpenAI-compatible providers.',
            retryable: false,
            provider: provider.id
        });
    }

    // Treat loopback custom endpoints as local for disclosure (caller may re-label).
    return provider.sendChat(creds, {
        ...request,
        model: request.model || creds.model
    });
}

/**
 * @param {string} providerId
 * @param {import('./types.js').AiCredentials} credentials
 * @param {{ fetchImpl?: typeof fetch, signal?: AbortSignal }} [opts]
 */
export async function probeProvider(providerId, credentials, opts = {}) {
    const provider = getProvider(providerId);
    if (!provider) {
        return {
            ok: false,
            error: createAiError({
                code: 'unknown',
                message: `Unknown AI provider: ${providerId}`,
                retryable: false
            })
        };
    }
    return provider.probe(
        {
            apiKey: credentials?.apiKey || '',
            baseUrl: credentials?.baseUrl || provider.defaultBaseUrl,
            model: credentials?.model || provider.defaultModel
        },
        opts
    );
}

/**
 * True when a base URL should be treated as local (privacy chip).
 * @param {string} baseUrl
 * @returns {boolean}
 */
export function isLoopbackBaseUrl(baseUrl) {
    try {
        const url = new URL(baseUrl);
        return (
            url.hostname === 'localhost' ||
            url.hostname === '127.0.0.1' ||
            url.hostname.endsWith('.local')
        );
    } catch {
        return false;
    }
}

/**
 * Effective provider class for UI disclosure chips.
 * @param {string} providerId
 * @param {string} [baseUrl]
 * @returns {'cloud'|'local'}
 */
export function resolveProviderClass(providerId, baseUrl) {
    const provider = getProvider(providerId);
    if (!provider) return 'cloud';
    if (provider.providerClass === 'local') return 'local';
    if (providerId === 'openai_compatible' && baseUrl && isLoopbackBaseUrl(baseUrl)) {
        return 'local';
    }
    return 'cloud';
}
