// src/core/ai/connectionDoctor.js
// Plain-language connection checks for local AI providers (LM Studio + WebGPU).

import { getProvider, probeProvider, resolveProviderClass } from './providers/registry.js';
import { createAiError } from './providers/errors.js';

/**
 * @typedef {object} ConnectionDoctorStep
 * @property {string} id
 * @property {'pass'|'fail'|'warn'|'info'} status
 * @property {string} titleKey
 * @property {string} [detailKey]
 * @property {string} [detail]
 */

/**
 * Detects Safari (hosted HTTPS + local LM Studio is a known CORS footgun).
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
 * Runs connection doctor checks for the selected local provider.
 * @param {{
 *   providerId: string,
 *   baseUrl?: string,
 *   model?: string,
 *   fetchImpl?: typeof fetch,
 *   userAgent?: string,
 *   pageHref?: string
 * }} input
 */
export async function runConnectionDoctor(input) {
    const provider = getProvider(input.providerId);
    /** @type {ConnectionDoctorStep[]} */
    const steps = [];
    const providerClass = resolveProviderClass(input.providerId);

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

    if (provider.id === 'lmstudio' && isSafariBrowser(input.userAgent) && isSecureHostedContext(input.pageHref)) {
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
                    message: 'Safari on a hosted HTTPS site cannot talk to LM Studio reliably. Use Chrome, Firefox, or Edge.',
                    retryable: false,
                    provider: 'lmstudio'
                })
            },
            providerClass
        };
    }

    const probe = await probeProvider(
        provider.id,
        {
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
        steps.push({
            id: 'probe',
            status: 'fail',
            titleKey: 'ai_doctor_probe_fail',
            detail: probe.error?.message || probe.detail || ''
        });
    }

    return { ok: Boolean(probe.ok), steps, probe, providerClass };
}
