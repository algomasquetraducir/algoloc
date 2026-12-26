// src/core/ai/providers/types.js
// Shared AI provider type docs + credential helpers.

/**
 * @typedef {{ type: 'text', text: string } | { type: 'image', data?: Uint8Array, mimeType?: string, dataUrl?: string }} AiContentPart
 */

/**
 * @typedef {object} AiChatMessage
 * @property {'system'|'user'|'assistant'} role
 * @property {string|AiContentPart[]} content
 */

/**
 * @typedef {object} AiChatRequest
 * @property {AiChatMessage[]} messages
 * @property {string} [model]
 * @property {number} [temperature]
 * @property {boolean} [stream]
 * @property {(delta: string, accumulated: string) => void} [onChunk]
 * @property {AbortSignal} [signal]
 * @property {typeof fetch} [fetchImpl]
 * @property {string} [providerId]
 * @property {Record<string, string>} [extraHeaders]
 * @property {boolean} [omitTemperature]
 * @property {boolean} [allowReasoning]
 * @property {number} [maxVisionTokensPerImage]
 * @property {number} [maxNumImages]
 */

/**
 * @typedef {object} AiChatResponse
 * @property {string} text
 * @property {string} model
 * @property {string} [finishReason]
 * @property {{ promptTokens?: number, completionTokens?: number }} [usage]
 */

/**
 * @typedef {object} AiCredentials
 * @property {string} [apiKey]
 * @property {string} [baseUrl]
 * @property {string} [model]
 */

/**
 * @typedef {object} AiProbeResult
 * @property {boolean} ok
 * @property {string} [detail]
 * @property {string[]} [models]
 * @property {'tags'|'model'|'chat'|'capability'} [stage]
 * @property {import('./errors.js').AiError} [error]
 */

/**
 * @typedef {object} AiProviderDefinition
 * @property {string} id
 * @property {'cloud'|'local'} providerClass
 * @property {string} displayName
 * @property {string} [displayNameKey]
 * @property {boolean} requiresApiKey
 * @property {boolean} [supportsUnload]
 * @property {boolean} [supportsStreaming]
 * @property {string} defaultBaseUrl
 * @property {string} defaultModel
 * @property {string} [docsUrl]
 * @property {(creds: AiCredentials, req: AiChatRequest) => Promise<AiChatResponse>} sendChat
 * @property {(creds: AiCredentials, opts?: { fetchImpl?: typeof fetch, signal?: AbortSignal }) => Promise<string[]>} listModels
 * @property {(creds: AiCredentials, opts?: { fetchImpl?: typeof fetch, signal?: AbortSignal }) => Promise<AiProbeResult>} probe
 */

/**
 * Joins a base URL and path without duplicating slashes.
 * @param {string} base
 * @param {string} path
 * @returns {string}
 */
export function joinUrl(base, path) {
    const b = String(base || '').replace(/\/+$/, '');
    const p = String(path || '').replace(/^\/+/, '');
    return `${b}/${p}`;
}

/**
 * @param {AiChatMessage[]} messages
 * @returns {{ system: string, chat: AiChatMessage[] }}
 */
export function splitSystemMessages(messages) {
    const systemParts = [];
    const chat = [];
    for (const msg of messages || []) {
        if (!msg) continue;
        if (msg.role === 'system') {
            if (typeof msg.content === 'string') {
                systemParts.push(msg.content);
            } else if (Array.isArray(msg.content)) {
                systemParts.push(
                    msg.content
                        .filter((part) => part && part.type === 'text' && typeof part.text === 'string')
                        .map((part) => part.text)
                        .join('\n')
                );
            }
        } else {
            chat.push(msg);
        }
    }
    return { system: systemParts.filter(Boolean).join('\n\n'), chat };
}
