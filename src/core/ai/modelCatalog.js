// src/core/ai/modelCatalog.js
// Curated model picks for novices + helpers to merge live provider lists.

export const CUSTOM_MODEL_VALUE = '__custom__';

/**
 * @typedef {{ id: string, labelKey: string, recommended?: boolean }} AiModelOption
 */

/** @type {Record<string, AiModelOption[]>} */
const CURATED = {
    openrouter: [
        { id: 'openrouter/free', labelKey: 'ai_model_openrouter_free', recommended: true },
        { id: 'openrouter/auto', labelKey: 'ai_model_openrouter_auto' }
    ],
    gemini: [
        { id: 'gemini-helium', labelKey: 'ai_model_gemini_helium', recommended: true },
        { id: 'gemini-4-neon', labelKey: 'ai_model_gemini_4_neon' },
        { id: 'gemini-4-carbon', labelKey: 'ai_model_gemini_4_carbon' }
    ],
    anthropic: [
        { id: 'claude-sonnet-5-5', labelKey: 'ai_model_anthropic_sonnet_55', recommended: true },
        { id: 'claude-haiku-5-5', labelKey: 'ai_model_anthropic_haiku_55' },
        { id: 'claude-opus-5-5', labelKey: 'ai_model_anthropic_opus_55' }
    ],
    openai: [
        { id: 'gpt-6-luna', labelKey: 'ai_model_openai_luna', recommended: true },
        { id: 'gpt-6.2-sol', labelKey: 'ai_model_openai_sol_62' },
        { id: 'gpt-6.2-astra', labelKey: 'ai_model_openai_astra_62' }
    ],
    lmstudio: [],
    ollama: [
        { id: 'gemma4:e2b', labelKey: 'ai_model_ollama_gemma4_e2b', recommended: true },
        { id: 'gemma4:e4b', labelKey: 'ai_model_ollama_gemma4_e4b' }
    ],
    openai_compatible: [
        { id: 'gpt-6-luna', labelKey: 'ai_model_openai_luna', recommended: true }
    ]
};

/**
 * Previous default / starter ids that should move to the current recommended
 * model when that id appears in the live provider list (wizard Test / reconnect).
 * Explicit quality picks (Neon, Carbon, Sol, Opus, Haiku) are left alone.
 * @type {Record<string, string[]>}
 */
const STALE_DEFAULT_IDS = {
    gemini: ['gemini-4-hydrogen', 'gemini-2.5-flash', 'gemini-2.0-flash', 'gemini-1.5-flash'],
    openai: ['gpt-4o-mini', 'gpt-4.1-mini'],
    anthropic: [
        'claude-sonnet-4-20250514',
        'claude-sonnet-4-5-20250929',
        'claude-sonnet-4-5',
        'claude-sonnet-4-6'
    ],
    ollama: ['llama3.2', 'llama3.1', 'mistral', 'qwen2.5', 'gemma4']
};

/**
 * @param {string} providerId
 * @returns {AiModelOption[]}
 */
export function getCuratedModels(providerId) {
    const id = providerId === 'local' ? 'ollama' : providerId;
    return CURATED[id] ? [...CURATED[id]] : [];
}

/**
 * Default model id for a provider.
 * OpenRouter keeps `openrouter/free`; Gemini prefers newest Hydrogen (else Flash);
 * Anthropic prefers newest Sonnet; OpenAI prefers newest Luna; LM Studio picks
 * the first loaded model when live.
 * @param {string} providerId
 * @param {string[]} [liveIds]
 * @returns {string}
 */
export function getRecommendedModelId(providerId, liveIds = []) {
    const list = getCuratedModels(providerId);
    const curated = list.find((m) => m.recommended)?.id || list[0]?.id || '';
    const pid = providerId === 'local' ? 'ollama' : providerId;

    if (pid === 'openrouter') return 'openrouter/free';
    if (pid === 'lmstudio') {
        const live = filterLiveModelIds('lmstudio', liveIds);
        return live[0] || '';
    }
    if (pid === 'gemini' && Array.isArray(liveIds) && liveIds.length) {
        const filtered = filterLiveModelIds('gemini', liveIds);
        const newestHelium = pickNewestGeminiHelium(filtered);
        if (newestHelium) return newestHelium;
        const newestHydrogen = pickNewestGeminiHydrogen(filtered);
        if (newestHydrogen) return newestHydrogen;
        const newestFlash = pickNewestGeminiFlash(filtered);
        if (newestFlash) return newestFlash;
    }
    if (pid === 'anthropic' && Array.isArray(liveIds) && liveIds.length) {
        const newest = pickNewestAnthropicSonnet(filterLiveModelIds('anthropic', liveIds));
        if (newest) return newest;
    }
    if (pid === 'openai' && Array.isArray(liveIds) && liveIds.length) {
        const newest = pickNewestOpenAiInLane(filterLiveModelIds('openai', liveIds), 'luna');
        if (newest) return newest;
    }
    return curated;
}

/**
 * @param {string} label
 * @returns {string}
 */
function stripRecommendedSuffix(label) {
    return String(label || '')
        .replace(/\s*\(recommended\)/gi, '')
        .replace(/\s*\(recomendado\)/gi, '')
        .trim();
}

/**
 * Dropdown label: name plus a live "(recommended)" suffix when marked.
 * Local providers skip the suffix (RAM/loaded hints already guide selection).
 * @param {AiModelOption & { label?: string }} option
 * @param {(key: string) => string} translate
 * @param {string} [providerId]
 * @returns {string}
 */
export function formatModelOptionLabel(option, translate, providerId = '') {
    let raw = '';
    if (option?.labelKey && typeof translate === 'function') {
        raw = String(translate(option.labelKey) || '');
    } else if (
        !option?.labelKey &&
        option?.id &&
        option.id.includes('/') &&
        typeof translate === 'function'
    ) {
        raw = humanizeModelId(option.id, translate, providerId);
    } else {
        raw = String(option?.label || option?.id || '');
    }
    const base = stripRecommendedSuffix(raw) || raw;
    const pid = providerId === 'local' ? 'ollama' : providerId;
    if (!option?.recommended || pid === 'ollama' || pid === 'lmstudio' || typeof translate !== 'function') {
        return base;
    }
    const suffix = String(translate('ai_model_recommended_suffix') || '').trim();
    return suffix ? `${base} ${suffix}` : base;
}

/**
 * Friendly label for status UI (no "recommended" suffix). Falls back to a softened id.
 * @param {string} providerId
 * @param {string} modelId
 * @param {(key: string) => string} translate
 * @returns {string}
 */
export function getFriendlyModelLabel(providerId, modelId, translate) {
    const id = normalizeModelId(modelId);
    if (!id) return '';
    const curated = getCuratedModels(providerId).find((m) => m.id === id);
    if (curated?.labelKey && typeof translate === 'function') {
        const translated = stripRecommendedSuffix(String(translate(curated.labelKey) || ''));
        if (translated) return translated;
    }
    return humanizeModelId(id, translate, providerId);
}

const SHORT_PROVIDER_LABEL_MAP = {
    openrouter: { key: 'ai_status_provider_openrouter', fallback: 'OpenRouter' },
    gemini: { key: 'ai_status_provider_gemini', fallback: 'Google Gemini' },
    anthropic: { key: 'ai_status_provider_anthropic', fallback: 'Anthropic' },
    openai: { key: 'ai_status_provider_openai', fallback: 'OpenAI' },
    openai_compatible: { key: 'ai_status_provider_openai_compatible', fallback: 'Custom API' },
    lmstudio: { key: 'ai_status_provider_lmstudio', fallback: 'LM Studio' },
    ollama: { key: 'ai_status_provider_ollama', fallback: 'Ollama' }
};

/**
 * Compact provider label for the AI status line and manage strip.
 * @param {string} providerId
 * @param {(key: string) => string} [translate]
 * @returns {string}
 */
export function getShortProviderLabel(providerId, translate) {
    const pid = providerId === 'local' ? 'ollama' : String(providerId || '');
    const entry = SHORT_PROVIDER_LABEL_MAP[pid];
    if (!entry) return pid;
    return resolveTranslatedOrFallback(entry.key, entry.fallback, translate);
}

/**
 * Compact label for the AI status line (e.g. "Gemma 4 E2B", not the RAM blurb).
 * On OpenRouter, strips redundant vendor prefixes since the provider line already
 * says OpenRouter.
 * @param {string} providerId
 * @param {string} modelId
 * @param {(key: string) => string} translate
 * @returns {string}
 */
export function getShortModelLabel(providerId, modelId, translate) {
    const pid = providerId === 'local' ? 'ollama' : providerId;
    const id = normalizeModelId(modelId);
    if (!id) return '';
    if (pid === 'openrouter') {
        if (id === 'openrouter/free') {
            return resolveTranslatedOrFallback(
                'ai_model_openrouter_free_short',
                'Free (auto)',
                translate
            );
        }
        if (id === 'openrouter/auto') {
            return resolveTranslatedOrFallback(
                'ai_model_openrouter_auto_short',
                'Paid (auto)',
                translate
            );
        }
        if (id.includes('/')) {
            const { modelName, isFree } = parseOpenRouterSlug(id);
            const suffixKey = isFree ? 'ai_model_free_suffix' : 'ai_model_paid_suffix';
            const suffixFallback = isFree ? '(free)' : '(paid)';
            const tierSuffix = resolveTranslatedOrFallback(suffixKey, suffixFallback, translate);
            return `${modelName} ${tierSuffix}`;
        }
    }
    const full = getFriendlyModelLabel(providerId, id, translate);
    if (!full) return '';
    const beforeColon = full.split(':')[0].trim();
    return beforeColon || full;
}

/**
 * Builds select options: curated + live extras, newest first, Custom last.
 * `pinnedId` keeps a saved real model visible even before the live list
 * arrives, or when it falls outside the newest-extras cap.
 * @param {string} providerId
 * @param {string[]} [liveIds]
 * @param {string} [pinnedId]
 * @returns {AiModelOption[]}
 */
export function buildModelSelectOptions(providerId, liveIds = [], pinnedId = '') {
    const curated = getCuratedModels(providerId);
    const seen = new Set(curated.map((m) => m.id));
    const extras = [];

    for (const raw of liveIds || []) {
        const id = normalizeModelId(raw);
        if (!id || seen.has(id)) continue;
        seen.add(id);
        extras.push({ id, labelKey: '', label: humanizeModelId(id, undefined, providerId) });
    }

    // Prefer chat-ish live models; keep newest extras for novices.
    const sortedFilteredIds = filterLiveModelIds(
        providerId,
        extras.map((e) => e.id)
    ).sort((a, b) => {
        const byAge = compareModelsNewestFirst(a, b);
        if (byAge !== 0) return byAge;
        if (providerId === 'openrouter') {
            const aDated = /-\d{8}(?:$|:)/.test(a);
            const bDated = /-\d{8}(?:$|:)/.test(b);
            if (aDated !== bDated) return aDated ? 1 : -1;
            if (a.length !== b.length) return a.length - b.length;
        }
        return String(a).localeCompare(String(b));
    });

    let pickedExtraIds;
    if (providerId === 'openrouter') {
        const seenLabels = new Set();
        const freeIds = [];
        const paidIds = [];
        const paidVendorCounts = new Map();
        for (const id of sortedFilteredIds) {
            const labelKey = humanizeModelId(id).toLowerCase();
            if (seenLabels.has(labelKey)) continue;
            if (/:free$/i.test(id)) {
                if (freeIds.length < 4) {
                    seenLabels.add(labelKey);
                    freeIds.push(id);
                }
            } else if (paidIds.length < 3) {
                const slash = id.indexOf('/');
                const vendor = slash >= 0 ? id.slice(0, slash).toLowerCase() : '';
                const count = paidVendorCounts.get(vendor) || 0;
                if (vendor && count >= 1) continue;
                seenLabels.add(labelKey);
                paidVendorCounts.set(vendor, count + 1);
                paidIds.push(id);
            }
            if (freeIds.length >= 4 && paidIds.length >= 3) break;
        }
        pickedExtraIds = [...freeIds, ...paidIds];
    } else {
        pickedExtraIds = sortedFilteredIds.slice(0, 12);
    }

    const filteredExtras = pickedExtraIds.map((id) => {
        const row = extras.find((e) => e.id === id);
        return row || { id, labelKey: '', label: humanizeModelId(id, undefined, providerId) };
    });

    const pin = normalizeModelId(pinnedId);
    const listedIds = new Set([
        ...curated.map((m) => m.id),
        ...filteredExtras.map((e) => e.id)
    ]);
    if (pin && pin !== CUSTOM_MODEL_VALUE && !listedIds.has(pin)) {
        filteredExtras.push({ id: pin, labelKey: '', label: humanizeModelId(pin, undefined, providerId) });
    }

    const recommendedId = getRecommendedModelId(providerId, liveIds);
    const merged = [...curated, ...filteredExtras]
        .map((m) => ({ ...m, recommended: Boolean(recommendedId) && m.id === recommendedId }))
        .sort((a, b) => {
            const byAge = compareModelsNewestFirst(a.id, b.id);
            if (byAge !== 0) return byAge;
            if (a.recommended && !b.recommended) return -1;
            if (!a.recommended && b.recommended) return 1;
            return String(a.id).localeCompare(String(b.id));
        });

    const pid = providerId === 'local' ? 'ollama' : providerId;
    if ((pid === 'lmstudio' || pid === 'ollama') && merged.length > 0) {
        return merged;
    }
    return [...merged, { id: CUSTOM_MODEL_VALUE, labelKey: 'ai_model_custom' }];
}

/**
 * If Custom is selected but the typed id is already a named option (curated or
 * live), lift it onto that option. True custom ids stay on Custom.
 * @param {string} providerId
 * @param {string[]} liveIds
 * @param {string} modelId
 * @param {string} [customModel]
 * @returns {{ modelId: string, customModel: string }}
 */
export function promoteListedModelSelection(providerId, liveIds, modelId, customModel = '') {
    const current = normalizeModelId(modelId);
    if (current && current !== CUSTOM_MODEL_VALUE) {
        return { modelId: current, customModel: '' };
    }
    const typed = normalizeModelId(customModel);
    if (!typed) {
        return { modelId: CUSTOM_MODEL_VALUE, customModel: '' };
    }
    const listed = buildModelSelectOptions(providerId, liveIds)
        .filter((row) => row.id !== CUSTOM_MODEL_VALUE)
        .map((row) => row.id);
    if (listed.includes(typed)) {
        return { modelId: typed, customModel: '' };
    }
    const live = filterLiveModelIds(providerId, liveIds);
    const fuzzy = ollamaAwareLiveMatch(providerId, live, typed);
    if (fuzzy && listed.includes(fuzzy)) {
        return { modelId: fuzzy, customModel: '' };
    }
    return { modelId: CUSTOM_MODEL_VALUE, customModel: typed };
}

/**
 * Newer model ids sort before older ones (-1 when a is newer).
 * @param {string} a
 * @param {string} b
 * @returns {number}
 */
export function compareModelsNewestFirst(a, b) {
    return modelRecencyScore(b) - modelRecencyScore(a);
}

/**
 * Priority tier for well-known vendors on OpenRouter (higher = listed earlier).
 * @param {string} vendor
 * @returns {number}
 */
function openRouterVendorPriority(vendor) {
    switch (String(vendor || '').toLowerCase()) {
        case 'google':
            return 6;
        case 'anthropic':
            return 5;
        case 'openai':
            return 4;
        case 'mistralai':
        case 'qwen':
        case 'deepseek':
            return 3;
        case 'meta':
        case 'meta-llama':
            return 2;
        case 'nvidia':
        case 'x-ai':
        case 'cohere':
            return 1;
        default:
            return 0;
    }
}

/**
 * Rough recency score from common provider id patterns (higher = newer).
 * @param {string} id
 * @returns {number}
 */
export function modelRecencyScore(id) {
    const raw = normalizeModelId(id);
    if (!raw) return 0;

    if (raw === 'openrouter/free') return 900_000_000;
    if (raw === 'openrouter/auto') return 899_999_999;

    if (raw.includes('/')) {
        const slash = raw.indexOf('/');
        const vendor = raw.slice(0, slash).toLowerCase();
        const tail = raw.slice(slash + 1).replace(/:free$/i, '');
        const freeBucket = /:free$/i.test(raw) ? 500_000_000 : 100_000_000;
        const vendorBoost = openRouterVendorPriority(vendor) * 20_000_000;
        const tailScore = Math.min(modelRecencyScore(tail), 19_999_999);
        return freeBucket + vendorBoost + tailScore;
    }

    if (/^gemini-helium(?::|$)/i.test(raw)) {
        return 4_500_035;
    }
    const gemini = raw.match(/^gemini-(\d+)(?:\.(\d+))?(?:-|$)/i);
    if (gemini) {
        let score = Number(gemini[1]) * 1_000_000 + Number(gemini[2] || 0) * 1_000 + 500_000;
        if (/-helium(?::|$)/i.test(raw)) score += 35;
        else if (/-hydrogen(?::|$)/i.test(raw)) score += 25;
        else if (/-neon(?::|$)/i.test(raw)) score += 20;
        else if (/-carbon(?::|$)/i.test(raw)) score += 10;
        else if (/flash-lite/i.test(raw)) score -= 50;
        else if (/-flash(?::|$)/i.test(raw)) score += 20;
        else if (/-pro(?::|$)/i.test(raw)) score += 10;
        return score;
    }

    // gemma4, gemma4:e2b, gemma4:e4b, gemma3:12b, gemma-4-31b-it, gemma-4-26b-a4b-it
    const gemma = raw.match(/^gemma-?(\d+)(?:[:\-]|$)/i);
    if (gemma) {
        let score = Number(gemma[1]) * 1_000_000;
        if (/:e2b\b/i.test(raw)) score -= 100;
        else if (/:e4b\b|:latest\b/i.test(raw) || /^gemma-?\d+$/i.test(raw)) score += 40;
        else if (/(?:-|:)31b\b/i.test(raw)) score += 60;
        else if (/(?:-|:)(?:27b|26b)\b/i.test(raw)) score += 50;
        else if (/(?:-|:)12b\b/i.test(raw)) score += 30;
        else if (/-e4b\b/i.test(raw)) score += 20;
        else if (/-e2b\b/i.test(raw)) score += 10;
        return score;
    }

    const gpt = raw.match(/^gpt-(\d+)(?:\.(\d+))?(?:-|$)/i);
    if (gpt) {
        let score = Number(gpt[1]) * 1_000_000 + Number(gpt[2] || 0) * 1_000;
        if (/-luna(?::|$|-)/i.test(raw)) score += 30;
        else if (/-sol(?::|$|-)/i.test(raw)) score += 20;
        else if (/-astra(?::|$|-)/i.test(raw)) score += 10;
        return score;
    }

    // claude-sonnet-5-5, claude-haiku-5-5, claude-opus-5-5
    const claude = raw.match(
        /^claude-(sonnet|opus|haiku|fable|mythos)-(\d+)(?:[-.](\d+))?(?:-\d{8})?/i
    );
    if (claude) {
        let score = Number(claude[2]) * 1_000_000 + Number(claude[3] || 0) * 1_000;
        const family = claude[1].toLowerCase();
        if (family === 'sonnet') score += 30;
        else if (family === 'haiku') score += 20;
        else if (family === 'opus') score += 10;
        return score;
    }

    const plainVer = raw.match(/(\d+)\.(\d+)/);
    if (plainVer) {
        return Number(plainVer[1]) * 1_000_000 + Number(plainVer[2]) * 1_000;
    }

    return 0;
}

/**
 * @param {string} providerId
 * @param {string[]} ids
 * @returns {string[]}
 */
export function filterLiveModelIds(providerId, ids) {
    const unique = [...new Set((ids || []).map(normalizeModelId).filter(Boolean))];
    if (providerId === 'ollama' || providerId === 'local' || providerId === 'lmstudio') return unique;

    if (providerId === 'openrouter') {
        return unique.filter(
            (id) =>
                !id.startsWith('~') &&
                !id.startsWith('openrouter/') &&
                (!id.includes(':') || /:free$/i.test(id)) &&
                !/(?:-vl|-omni|-reasoning)(?::|-|$)/i.test(id) &&
                !/(?:-|_)([0-3](?:\.\d+)?)b(?:-|:|$)/i.test(id) &&
                !/embed|whisper|tts|audio|image|moderation|dall|flux|stable-diffusion|midjourney|sora|veo/i.test(
                    id
                )
        );
    }

    if (providerId === 'gemini') {
        return unique.filter((id) => /gemini/i.test(id) && !/embedding|aqa|gecko/i.test(id));
    }

    if (providerId === 'anthropic') {
        return unique.filter((id) => /claude/i.test(id));
    }

    if (providerId === 'openai') {
        return unique.filter(
            (id) =>
                /^(gpt-|o[1-9]|chatgpt)/i.test(id) &&
                !/instruct|realtime|audio|tts|whisper|embedding|moderation|dall/i.test(id)
        );
    }

    if (providerId === 'openai_compatible') {
        return unique.filter(
            (id) => !/embed|realtime|audio|tts|whisper|moderation|dall/i.test(id)
        );
    }

    return unique.slice(0, 20);
}

/**
 * Picks a safe model after probe: keep current if valid, else recommended/live first.
 * Obsolete starter ids (2.5 Flash, Sonnet 4, …) upgrade to the current recommended.
 * Explicit quality picks (Neon, Carbon, Sol, Astra, Opus, Haiku) stay put.
 * @param {string} providerId
 * @param {string} currentId
 * @param {string[]} [liveIds]
 * @returns {string}
 */
export function resolveModelAfterProbe(providerId, currentId, liveIds = []) {
    const current = normalizeModelId(currentId);
    const live = filterLiveModelIds(
        providerId,
        (liveIds || []).map(normalizeModelId).filter(Boolean)
    );
    const curatedIds = getCuratedModels(providerId).map((m) => m.id);
    const recommended = getRecommendedModelId(providerId, live);

    if (live.length) {
        const liveMatch = (id) => ollamaAwareLiveMatch(providerId, live, id);

        if (current) {
            const currentLive = liveMatch(current);
            if (currentLive) {
                if (shouldUpgradeStaleDefault(providerId, current, recommended, live)) {
                    return liveMatch(recommended) || currentLive;
                }
                return currentLive;
            }
        }

        const matchRec = liveMatch(recommended);
        if (matchRec) return matchRec;

        if (providerId === 'openrouter') return current || 'openrouter/free';

        if (providerId === 'gemini') {
            const newestHelium = pickNewestGeminiHelium(live);
            if (newestHelium) return newestHelium;
            const newestHydrogen = pickNewestGeminiHydrogen(live);
            if (newestHydrogen) return newestHydrogen;
            const newestFlash = pickNewestGeminiFlash(live);
            if (newestFlash) return newestFlash;
        }

        if (providerId === 'anthropic') {
            const newestSonnet = pickNewestAnthropicSonnet(live);
            if (newestSonnet) return newestSonnet;
        }

        if (providerId === 'openai') {
            const newestLuna = pickNewestOpenAiInLane(live, 'luna');
            if (newestLuna) return newestLuna;
        }

        return live[0];
    }

    if (current && curatedIds.includes(current)) return current;
    if (current && current !== CUSTOM_MODEL_VALUE) return current;
    return recommended;
}

/**
 * @param {string} providerId
 * @param {string[]} live
 * @param {string} id
 * @returns {string}
 */
function ollamaAwareLiveMatch(providerId, live, id) {
    const want = normalizeModelId(id);
    if (!want) return '';
    const direct =
        live.find((row) => row === want || row.startsWith(`${want}:`)) || '';
    if (direct) return direct;
    if (providerId !== 'ollama' && providerId !== 'local') return '';

    // Bare gemma4 / :latest from Ollama library resolve to E4B.
    if (want === 'gemma4:e4b' || want === 'gemma4') {
        return (
            live.find(
                (row) =>
                    row === 'gemma4' ||
                    row === 'gemma4:latest' ||
                    row === 'gemma4:e4b' ||
                    row.startsWith('gemma4:e4b')
            ) || ''
        );
    }
    if (want === 'gemma4:e2b') {
        return live.find((row) => row === 'gemma4:e2b' || row.startsWith('gemma4:e2b')) || '';
    }
    return '';
}

/**
 * @param {string} providerId
 * @param {string} current
 * @param {string} recommended
 * @param {string[]} live
 */
function shouldUpgradeStaleDefault(providerId, current, recommended, live) {
    if (!recommended || current === recommended) return false;
    if (!ollamaAwareLiveMatch(providerId, live, recommended)) return false;
    const stale = STALE_DEFAULT_IDS[providerId] || [];
    return stale.includes(current);
}

/**
 * Newest Gemini Helium id from a live list, or ''.
 * @param {string[]} live
 * @returns {string}
 */
export function pickNewestGeminiHelium(live) {
    let best = '';
    let bestScore = -1;
    for (const id of live || []) {
        const score = geminiHeliumSortScore(id);
        if (score == null) continue;
        if (score > bestScore) {
            bestScore = score;
            best = id;
        }
    }
    return best;
}

/**
 * Newest Gemini Hydrogen id from a live list, or ''.
 * @param {string[]} live
 * @returns {string}
 */
export function pickNewestGeminiHydrogen(live) {
    let best = '';
    let bestScore = -1;
    for (const id of live || []) {
        const score = geminiHydrogenSortScore(id);
        if (score == null) continue;
        if (score > bestScore) {
            bestScore = score;
            best = id;
        }
    }
    return best;
}

/**
 * Newest non-lite Gemini Flash id from a live list, or ''.
 * @param {string[]} live
 * @returns {string}
 */
export function pickNewestGeminiFlash(live) {
    let best = '';
    let bestScore = -1;
    for (const id of live || []) {
        if (/flash-lite/i.test(id)) continue;
        const score = geminiFlashSortScore(id);
        if (score == null) continue;
        if (score > bestScore) {
            bestScore = score;
            best = id;
        }
    }
    return best;
}

/**
 * Newest Anthropic Sonnet id from a live list, or ''. Skips Opus and Haiku.
 * @param {string[]} live
 * @returns {string}
 */
export function pickNewestAnthropicSonnet(live) {
    let best = '';
    let bestScore = -1;
    for (const id of live || []) {
        const score = anthropicSonnetSortScore(id);
        if (score == null) continue;
        if (score > bestScore) {
            bestScore = score;
            best = id;
        }
    }
    return best;
}

/**
 * Newest Anthropic Opus id from a live list, or ''.
 * @param {string[]} live
 * @returns {string}
 */
export function pickNewestAnthropicOpus(live) {
    let best = '';
    let bestScore = -1;
    for (const id of live || []) {
        const score = anthropicOpusSortScore(id);
        if (score == null) continue;
        if (score > bestScore) {
            bestScore = score;
            best = id;
        }
    }
    return best;
}

/**
 * Newest OpenAI id in a named tier lane (luna / terra / sol / astra), or ''.
 * @param {string[]} live
 * @param {string} lane
 * @returns {string}
 */
export function pickNewestOpenAiInLane(live, lane) {
    const want = String(lane || '').toLowerCase();
    if (!want) return '';
    let best = '';
    let bestScore = -1;
    for (const id of live || []) {
        const parsed = openAiTierParts(id);
        if (!parsed || parsed.lane !== want) continue;
        if (parsed.score > bestScore) {
            bestScore = parsed.score;
            best = id;
        }
    }
    return best;
}

/**
 * Newer cloud default offer for the AI tab card (same lane only).
 * Gemini → Hydrogen (or Flash → Hydrogen); Anthropic → Sonnet or Opus;
 * OpenAI → Luna/Terra/Sol/Astra. Local / OpenRouter / Other never qualify.
 * @param {string} providerId
 * @param {string} currentId
 * @param {string[]} [liveIds]
 * @returns {{ recommendedId: string }|null}
 */
export function getNewerDefaultOffer(providerId, currentId, liveIds = []) {
    const pid = providerId === 'local' ? 'ollama' : providerId;
    if (pid !== 'gemini' && pid !== 'anthropic' && pid !== 'openai') return null;
    const current = normalizeModelId(currentId);
    if (!current) return null;
    const live = filterLiveModelIds(
        pid,
        (liveIds || []).map(normalizeModelId).filter(Boolean)
    );

    if (pid === 'gemini') {
        const heliumCur = geminiHeliumSortScore(current);
        if (heliumCur != null) {
            const newestHelium = pickNewestGeminiHelium(live);
            if (!newestHelium || newestHelium === current) return null;
            const recScore = geminiHeliumSortScore(newestHelium);
            if (recScore == null || heliumCur >= recScore) return null;
            return { recommendedId: newestHelium };
        }
        const hydroCur = geminiHydrogenSortScore(current);
        if (hydroCur != null) {
            const newestHelium = pickNewestGeminiHelium(live);
            if (newestHelium) return { recommendedId: newestHelium };
            const newestHydro = pickNewestGeminiHydrogen(live);
            if (!newestHydro || newestHydro === current) return null;
            const recScore = geminiHydrogenSortScore(newestHydro);
            if (recScore == null || hydroCur >= recScore) return null;
            return { recommendedId: newestHydro };
        }
        const curScore = geminiFlashSortScore(current);
        if (curScore == null) return null;
        const newestHelium = pickNewestGeminiHelium(live);
        if (newestHelium) return { recommendedId: newestHelium };
        const newestHydro = pickNewestGeminiHydrogen(live);
        if (newestHydro) return { recommendedId: newestHydro };
        const newest = pickNewestGeminiFlash(live);
        if (!newest || newest === current) return null;
        const recScore = geminiFlashSortScore(newest);
        if (recScore == null || curScore >= recScore) return null;
        return { recommendedId: newest };
    }

    if (pid === 'anthropic') {
        const sonnetCur = anthropicSonnetSortScore(current);
        if (sonnetCur != null) {
            const newest = pickNewestAnthropicSonnet(live);
            if (!newest || newest === current) return null;
            const recScore = anthropicSonnetSortScore(newest);
            if (recScore == null || sonnetCur >= recScore) return null;
            return { recommendedId: newest };
        }
        const opusCur = anthropicOpusSortScore(current);
        if (opusCur != null) {
            const newest = pickNewestAnthropicOpus(live);
            if (!newest || newest === current) return null;
            const recScore = anthropicOpusSortScore(newest);
            if (recScore == null || opusCur >= recScore) return null;
            return { recommendedId: newest };
        }
        return null;
    }

    const tier = openAiTierParts(current);
    if (!tier) return null;
    const newest = pickNewestOpenAiInLane(live, tier.lane);
    if (!newest || newest === current) return null;
    const newestTier = openAiTierParts(newest);
    if (!newestTier || newestTier.score <= tier.score) return null;
    return { recommendedId: newest };
}

/**
 * True when a cloud moving-default has a newer live id in the same lane.
 * @param {string} providerId
 * @param {string} currentId
 * @param {string[]} [liveIds]
 * @returns {boolean}
 */
export function shouldOfferNewerDefault(providerId, currentId, liveIds = []) {
    return !!getNewerDefaultOffer(providerId, currentId, liveIds);
}

/**
 * Pair to hide after Connect when the user kept an older lane default while a
 * newer one was already in the live list. Null when the notice should still
 * be allowed (they picked the newest, or this provider does not use the card).
 * @param {string} providerId
 * @param {string} selectedId
 * @param {string[]} [liveIds]
 * @returns {{ providerId: string, currentId: string, recommendedId: string }|null}
 */
export function newerDefaultSkippedOnConnect(providerId, selectedId, liveIds = []) {
    const pid = providerId === 'local' ? 'ollama' : providerId;
    const current = normalizeModelId(selectedId);
    const offer = getNewerDefaultOffer(pid, current, liveIds);
    if (!offer) return null;
    return { providerId: pid, currentId: current, recommendedId: offer.recommendedId };
}

/**
 * @param {string} id
 * @returns {number|null}
 */
function geminiHeliumSortScore(id) {
    const raw = normalizeModelId(id);
    const m = raw.match(/^gemini-(?:(\d+)(?:\.(\d+))?-)?helium(?::|$)/i);
    if (!m) return null;
    if (!m[1]) return 4500;
    return Number(m[1]) * 1000 + Number(m[2] || 0) + 500;
}

/**
 * @param {string} id
 * @returns {number|null}
 */
function geminiHydrogenSortScore(id) {
    const raw = normalizeModelId(id);
    const m = raw.match(/^gemini-(\d+)(?:\.(\d+))?-hydrogen(?::|$)/i);
    if (!m) return null;
    return Number(m[1]) * 1000 + Number(m[2] || 0);
}

/**
 * @param {string} id
 * @returns {number|null}
 */
function geminiFlashSortScore(id) {
    const raw = String(id || '');
    if (/flash-lite|-pro(?:-|$)/i.test(raw)) return null;
    const m = raw.match(/^gemini-(\d+)\.(\d+)-flash(?::|$)/i);
    if (!m) return null;
    return Number(m[1]) * 1000 + Number(m[2]);
}

/**
 * Sonnet-only recency. Dated snapshots (…-YYYYMMDD) do not inflate the minor.
 * @param {string} id
 * @returns {number|null}
 */
function anthropicSonnetSortScore(id) {
    return anthropicFamilySortScore(id, 'sonnet');
}

/**
 * @param {string} id
 * @returns {number|null}
 */
function anthropicOpusSortScore(id) {
    return anthropicFamilySortScore(id, 'opus');
}

/**
 * @param {string} id
 * @param {'sonnet'|'opus'} family
 * @returns {number|null}
 */
function anthropicFamilySortScore(id, family) {
    const raw = normalizeModelId(id);
    const prefix = `claude-${family}-`;
    if (!raw || !raw.toLowerCase().startsWith(prefix)) return null;
    const datedMinor = raw.match(
        new RegExp(`^claude-${family}-(\\d+)-(\\d{1,2})-\\d{8}(?:$|:)`, 'i')
    );
    if (datedMinor) return Number(datedMinor[1]) * 1000 + Number(datedMinor[2]);
    const datedMajor = raw.match(new RegExp(`^claude-${family}-(\\d+)-\\d{8}(?:$|:)`, 'i'));
    if (datedMajor) return Number(datedMajor[1]) * 1000;
    const minor = raw.match(new RegExp(`^claude-${family}-(\\d+)-(\\d{1,2})(?:$|:)`, 'i'));
    if (minor) return Number(minor[1]) * 1000 + Number(minor[2]);
    const major = raw.match(new RegExp(`^claude-${family}-(\\d+)(?:$|:)`, 'i'));
    if (major) return Number(major[1]) * 1000;
    return null;
}

/**
 * @param {string} id
 * @returns {{ lane: string, score: number }|null}
 */
function openAiTierParts(id) {
    const raw = normalizeModelId(id);
    // gpt-6-astra, gpt-6.2-sol, gpt-6-luna (no named lane → null for notices)
    const named = raw.match(/^gpt-(\d+)(?:\.(\d+))?-([a-z][a-z0-9]*)(?:$|:)/i);
    if (!named) return null;
    const lane = named[3].toLowerCase();
    if (!/^(luna|terra|sol|astra)$/.test(lane)) return null;
    return {
        lane,
        score: Number(named[1]) * 1000 + Number(named[2] || 0)
    };
}

const OPENROUTER_VENDOR_LABELS = {
    google: 'Google',
    anthropic: 'Anthropic',
    openai: 'OpenAI',
    mistralai: 'Mistral',
    qwen: 'Qwen',
    deepseek: 'DeepSeek',
    meta: 'Meta',
    'meta-llama': 'Meta',
    nvidia: 'NVIDIA',
    'x-ai': 'xAI',
    cohere: 'Cohere',
    liquid: 'Liquid',
    recursive: 'Recursive'
};

/**
 * Title-cases hyphen/underscore-separated model tokens while uppercasing sizes (31B, E4B)
 * and preserving lowercase version prefixes (v1.1).
 * @param {string} str
 * @returns {string}
 */
function formatGenericModelTokens(str) {
    return String(str || '')
        .replace(/[-_]+/g, ' ')
        .trim()
        .split(/\s+/)
        .filter(Boolean)
        .map((token) => {
            if (/^(?:e?\d+(?:\.\d+)?[bmk])$/i.test(token)) {
                return token.toUpperCase();
            }
            if (/^v\d+(?:\.\d+)*$/i.test(token)) {
                return token.toLowerCase();
            }
            return token.charAt(0).toUpperCase() + token.slice(1);
        })
        .join(' ');
}

/**
 * Humanizes a bare model id without vendor prefix.
 * @param {string} raw
 * @returns {string}
 */
function humanizeBaseModelName(raw) {
    const gpt = raw.match(/^gpt-(\d+)(?:\.(\d+))?(?:-(.+))?$/i);
    if (gpt) {
        const ver = gpt[2] ? `${gpt[1]}.${gpt[2]}` : gpt[1];
        if (!gpt[3]) return `GPT-${ver}`;
        const tier = formatGenericModelTokens(gpt[3]);
        return `GPT-${ver} ${tier}`;
    }

    const claude = raw.match(
        /^claude-(sonnet|opus|haiku|fable|mythos)-(\d+)(?:[-.](\d+))?(?:-\d{8})?(?:$|:)/i
    );
    if (claude) {
        const family = claude[1].charAt(0).toUpperCase() + claude[1].slice(1).toLowerCase();
        const ver = claude[3] ? `${claude[2]}.${claude[3]}` : claude[2];
        return `Claude ${family} ${ver}`;
    }

    const gemini = raw.match(/^gemini-(\d+)(?:\.(\d+))?-(.+)$/i);
    if (gemini) {
        const ver = gemini[2] ? `${gemini[1]}.${gemini[2]}` : gemini[1];
        const tier = formatGenericModelTokens(gemini[3]);
        return `Gemini ${ver} ${tier}`;
    }

    const gemma = raw.match(/^gemma-?(\d+)(?:[:\-](.+))?$/i);
    if (gemma) {
        if (!gemma[2]) return `Gemma ${gemma[1]}`;
        const tier = formatGenericModelTokens(gemma[2]);
        return `Gemma ${gemma[1]} ${tier}`;
    }

    return formatGenericModelTokens(raw);
}

/**
 * @param {string} key
 * @param {string} fallback
 * @param {(key: string) => string} [translate]
 * @returns {string}
 */
function resolveTranslatedOrFallback(key, fallback, translate) {
    if (typeof translate === 'function') {
        const translated = String(translate(key) || '').trim();
        if (translated && translated !== key) {
            return translated;
        }
    }
    return fallback;
}

/**
 * Splits and formats an OpenRouter vendor/model slug without duplicating suffixes.
 * @param {string} raw
 * @returns {{ vendorKey: string, modelName: string, isFree: boolean }}
 */
function parseOpenRouterSlug(raw) {
    const slash = raw.indexOf('/');
    const vendorKey = raw.slice(0, slash).toLowerCase();
    const modelRaw = raw.slice(slash + 1);
    const isFree = /:free$/i.test(modelRaw);
    const cleanedTail = modelRaw
        .replace(/:(?:free|beta|exacto|extended|nitro|floor|online)$/i, '')
        .replace(/-(?:it|instruct)$/i, '')
        .replace(/(\d+b)-a\d+b$/i, '$1');
    return {
        vendorKey,
        modelName: humanizeBaseModelName(cleanedTail),
        isFree
    };
}

/**
 * Official-ish labels for common API ids (fallback when not curated).
 * Only OpenRouter carries `(free)` / `(paid)` tier badges.
 * @param {string} id
 * @param {(key: string) => string} [translate]
 * @param {string} [providerId]
 * @returns {string}
 */
function humanizeModelId(id, translate, providerId = '') {
    const raw = normalizeModelId(id);
    if (!raw) return '';

    if (raw.includes('/')) {
        const { vendorKey, modelName, isFree } = parseOpenRouterSlug(raw);
        const vendorLabel =
            OPENROUTER_VENDOR_LABELS[vendorKey] ||
            vendorKey.replace(/[-_]+/g, ' ').replace(/\b\w/g, (ch) => ch.toUpperCase());
        const lowerModel = modelName.toLowerCase();
        const lowerVendor = vendorLabel.toLowerCase();
        let combined;
        if (lowerModel === lowerVendor || lowerModel.startsWith(`${lowerVendor} `)) {
            combined = `${vendorLabel}${modelName.slice(vendorLabel.length)}`;
        } else {
            combined = `${vendorLabel} ${modelName}`;
        }
        if (providerId === 'openrouter') {
            if (!isFree) {
                const paidSuffix = resolveTranslatedOrFallback('ai_model_paid_suffix', '(paid)', translate);
                return `${combined} ${paidSuffix}`;
            }
            const freeSuffix = resolveTranslatedOrFallback('ai_model_free_suffix', '(free)', translate);
            return `${combined} ${freeSuffix}`;
        }
        return combined;
    }

    return humanizeBaseModelName(raw);
}

/**
 * @param {string} id
 * @returns {string}
 */
export function normalizeModelId(id) {
    return String(id || '').replace(/^models\//, '').trim();
}
