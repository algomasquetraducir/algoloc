// src/core/ai/providers/registry.js
// Provider registry + single sendChat() seam (100% local-first: WebGPU + LM Studio).
// Keeps the provider-agnostic `providerClass: 'local' | 'cloud'` contract so future
// providers can plug in cleanly without dead scaffolding.

import {
    WEBGPU_DEFAULT_MODEL,
    listWebGpuModels,
    probeWebGpu,
    sendWebGpuChat
} from './webgpu.js';
import {
    LMSTUDIO_DEFAULT_BASE,
    LMSTUDIO_DEFAULT_MODEL,
    LMSTUDIO_DOCS_URL,
    listLmStudioModels,
    probeLmStudio,
    sendLmStudioChat
} from './lmstudio.js';
import { createAiError } from './errors.js';

/**
 * @type {readonly import('./types.js').AiProviderDefinition[]}
 */
export const AI_PROVIDERS = Object.freeze([
    {
        id: 'webgpu',
        providerClass: 'local',
        displayName: 'Built-in AI (WebGPU)',
        displayNameKey: 'ai_provider_webgpu',
        requiresApiKey: false,
        supportsUnload: true,
        supportsStreaming: true,
        defaultBaseUrl: '',
        defaultModel: WEBGPU_DEFAULT_MODEL,
        sendChat: sendWebGpuChat,
        listModels: listWebGpuModels,
        probe: probeWebGpu
    },
    {
        id: 'lmstudio',
        providerClass: 'local',
        displayName: 'LM Studio (local)',
        displayNameKey: 'ai_provider_lmstudio',
        requiresApiKey: false,
        supportsUnload: false,
        supportsStreaming: true,
        defaultBaseUrl: LMSTUDIO_DEFAULT_BASE,
        defaultModel: LMSTUDIO_DEFAULT_MODEL,
        docsUrl: LMSTUDIO_DOCS_URL,
        sendChat: sendLmStudioChat,
        listModels: listLmStudioModels,
        probe: probeLmStudio
    }
]);

const BY_ID = new Map(AI_PROVIDERS.map((p) => [p.id, p]));

/**
 * @param {string} providerId
 * @returns {import('./types.js').AiProviderDefinition|null}
 */
export function getProvider(providerId) {
    if (!providerId) return null;
    return BY_ID.get(providerId) || null;
}

/**
 * @returns {import('./types.js').AiProviderDefinition[]}
 */
export function listLocalProviders() {
    return AI_PROVIDERS.filter((p) => p.providerClass === 'local');
}

/**
 * Single chat seam used by Suggestion Box, Pre-translate, and Voice AI-Edit.
 * Forwards `onChunk` for live token streaming.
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

    return provider.sendChat(creds, {
        ...request,
        model: request.model || creds.model,
        onChunk: request.onChunk,
        ...(request.maxVisionTokensPerImage !== undefined
            ? { maxVisionTokensPerImage: request.maxVisionTokensPerImage }
            : {}),
        ...(request.maxNumImages !== undefined ? { maxNumImages: request.maxNumImages } : {})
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
 * True when a base URL should be treated as local (loopback).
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
 * Effective provider class for provenance/UI.
 * @param {string} providerId
 * @returns {'cloud'|'local'}
 */
export function resolveProviderClass(providerId) {
    const provider = getProvider(providerId);
    return provider?.providerClass || 'local';
}
