// src/core/ai/connectionDoctor.js
// Plain-language connection checks for cloud + local (Ollama) setup.

import { getProvider, probeProvider, resolveProviderClass } from './providers/registry.js';
import { createAiError } from './providers/errors.js';
import { ollamaPullCommand } from './providers/ollama.js';

/**
 * @typedef {object} ConnectionDoctorStep
 * @property {string} id
 * @property {'pass'|'fail'|'warn'|'info'} status
 * @property {string} titleKey
 * @property {string} [detailKey]
 * @property {string} [detail]
 * @property {string} [fixCommand]
 */

/**
 * Detects Safari (hosted HTTPS + local Ollama is a known CORS footgun).
 * @param {string} [ua]
 * @returns {boolean}
 */
export function isSafariBrowser(ua = typeof navigator !== 'undefined' ? navigator.userAgent : '') {
    const s = String(ua || '');
    return /safari/i.test(s) && !/chrome|chromium|android|crios|fxios|edg/i.test(s);
}

/**
 * @param {string} [href]
 * @returns {boolean}
 */
export function isSecureHostedContext(href = typeof location !== 'undefined' ? location.href : '') {
    try {
        const url = new URL(href);
        if (url.protocol !== 'https:') return false;
        return url.hostname !== 'localhost' && url.hostname !== '127.0.0.1';
    } catch {
        return false;
    }
}

/**
 * Runs connection doctor checks for the selected provider.
 * @param {{
 *   providerId: string,
 *   apiKey?: string,
 *   baseUrl?: string,
 *   model?: string,
 *   fetchImpl?: typeof fetch,
 *   userAgent?: string,
 *   pageHref?: string,
 *   preferredModel?: string
 * }} input
 * @returns {Promise<{ ok: boolean, steps: ConnectionDoctorStep[], probe: import('./providers/types.js').AiProbeResult|null, providerClass: 'cloud'|'local' }>}
 */
export async function runConnectionDoctor(input) {
    const provider = getProvider(input.providerId);
    const steps = /** @type {ConnectionDoctorStep[]} */ ([]);
    const providerClass = resolveProviderClass(input.providerId, input.baseUrl);

    if (!provider) {
        steps.push({
            id: 'provider',
            status: 'fail',
            titleKey: 'ai_doctor_unknown_provider',
            detail: String(input.providerId || '')
        });
        return { ok: false, steps, probe: null, providerClass };
    }

    steps.push({
        id: 'provider',
        status: 'pass',
        titleKey: 'ai_doctor_provider_ok',
        detail: provider.displayName
    });

    if (providerClass === 'local') {
        const safari = isSafariBrowser(input.userAgent);
        const hostedHttps = isSecureHostedContext(input.pageHref);
        if (safari && hostedHttps) {
            steps.push({
                id: 'safari',
                status: 'fail',
                titleKey: 'ai_doctor_safari_blocked',
                detailKey: 'ai_doctor_safari_blocked_detail'
            });
            return {
                ok: false,
                steps,
                probe: {
                    ok: false,
                    error: createAiError({
                        code: 'cors',
                        message: 'Safari on a hosted HTTPS site cannot talk to local AI reliably. Use Chrome, Firefox, or Edge.',
                        retryable: false,
                        provider: provider.id
                    })
                },
                providerClass
            };
        }

        steps.push({
            id: 'local_expect',
            status: 'info',
            titleKey: 'ai_doctor_local_expect_title',
            detailKey: 'ai_doctor_local_expect_detail'
        });
    } else {
        if (provider.requiresApiKey && !String(input.apiKey || '').trim()) {
            steps.push({
                id: 'api_key',
                status: 'fail',
                titleKey: 'ai_doctor_missing_key',
                detailKey: 'ai_doctor_missing_key_detail'
            });
            return { ok: false, steps, probe: null, providerClass };
        }
        steps.push({
            id: 'api_key',
            status: 'pass',
            titleKey: 'ai_doctor_key_present'
        });
    }

    if (provider.id === 'openai_compatible' && !String(input.baseUrl || '').trim()) {
        steps.push({
            id: 'base_url',
            status: 'fail',
            titleKey: 'ai_doctor_missing_base_url'
        });
        return { ok: false, steps, probe: null, providerClass };
    }

    const probe = await probeProvider(
        provider.id,
        {
            apiKey: input.apiKey || '',
            baseUrl: input.baseUrl || provider.defaultBaseUrl,
            model: input.model || provider.defaultModel
        },
        { fetchImpl: input.fetchImpl }
    );

    if (probe.ok) {
        steps.push({
            id: 'probe',
            status: 'pass',
            titleKey: 'ai_doctor_probe_ok',
            detail: probe.detail || ''
        });
    } else {
        const fixCommand =
            provider.id === 'ollama'
                ? suggestOllamaFixCommand(probe.error?.code, input.preferredModel || input.model)
                : '';
        steps.push({
            id: 'probe',
            status: 'fail',
            titleKey: 'ai_doctor_probe_fail',
            detail: probe.error?.message || probe.detail || '',
            fixCommand
        });
    }

    return { ok: Boolean(probe.ok), steps, probe, providerClass };
}

/**
 * @param {string} [code]
 * @param {string} [preferredModel]
 * @returns {string}
 */
function suggestOllamaFixCommand(code, preferredModel) {
    if (code === 'model') {
        return ollamaPullCommand(preferredModel);
    }
    return '';
}
