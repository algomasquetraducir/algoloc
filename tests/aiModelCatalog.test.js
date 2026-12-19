// tests/aiModelCatalog.test.js
// Curated model catalog + live-list merging.

import {
    CUSTOM_MODEL_VALUE,
    buildModelSelectOptions,
    filterLiveModelIds,
    formatModelOptionLabel,
    getFriendlyModelLabel,
    getShortModelLabel,
    getShortProviderLabel,
    getRecommendedModelId,
    getNewerDefaultOffer,
    pickNewestAnthropicSonnet,
    pickNewestGeminiFlash,
    pickNewestOpenAiInLane,
    promoteListedModelSelection,
    resolveModelAfterProbe,
    shouldOfferNewerDefault,
    newerDefaultSkippedOnConnect
} from '../src/core/ai/modelCatalog.js';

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

console.log('\naiModelCatalog');

assert(getRecommendedModelId('openrouter') === 'openrouter/free', 'openrouter recommended is openrouter/free');
assert(
    getRecommendedModelId('openrouter', ['anthropic/claude-sonnet-5-5', 'openai/gpt-6-luna']) ===
        'openrouter/free',
    'openrouter keeps openrouter/free recommended even with live models'
);
assert(getRecommendedModelId('gemini') === 'gemini-helium', 'gemini recommended is helium');
assert(
    getRecommendedModelId('gemini', [
        'gemini-helium',
        'gemini-4-hydrogen',
        'gemini-4-neon',
        'gemini-4-carbon',
        'gemini-3.8-flash'
    ]) === 'gemini-helium',
    'gemini live recommended prefers helium over hydrogen and flash'
);
assert(
    getRecommendedModelId('gemini', [
        'gemini-4-hydrogen',
        'gemini-4-neon',
        'gemini-4-carbon',
        'gemini-3.8-flash'
    ]) === 'gemini-4-hydrogen',
    'gemini live recommended falls back to hydrogen over flash when no helium'
);
assert(
    getRecommendedModelId('gemini', [
        'gemini-3.7-flash',
        'gemini-3.6-flash',
        'gemini-3.5-flash-lite',
        'gemini-3.1-flash-image'
    ]) === 'gemini-3.7-flash',
    'gemini live recommended falls back to newest non-lite flash when no hydrogen'
);
assert(getRecommendedModelId('lmstudio') === '', 'lmstudio recommended is empty until live');
assert(
    getRecommendedModelId('lmstudio', ['gemma-4-e2b-it', 'qwen3-8b']) === 'gemma-4-e2b-it',
    'lmstudio live recommended picks first available model'
);
assert(getRecommendedModelId('ollama') === 'gemma4:e2b', 'ollama recommended is gemma4:e2b');
assert(getRecommendedModelId('openai') === 'gpt-6-luna', 'openai recommended is GPT-6 Luna');
assert(getRecommendedModelId('anthropic') === 'claude-sonnet-5-5', 'anthropic recommended is sonnet 5.5');
assert(
    getRecommendedModelId('anthropic', [
        'claude-sonnet-5-5',
        'claude-sonnet-6',
        'claude-opus-5-5',
        'claude-haiku-5-5'
    ]) === 'claude-sonnet-6',
    'anthropic live recommended is newest sonnet'
);
assert(
    getRecommendedModelId('openai', ['gpt-5.6-luna', 'gpt-5.7-luna', 'gpt-5.6-sol', 'gpt-6-astra']) ===
        'gpt-5.7-luna',
    'openai live recommended follows newest Luna (not Astra)'
);
assert(
    getRecommendedModelId('ollama', ['gemma4:e2b', 'gemma5:latest', 'llama3.2']) === 'gemma4:e2b',
    'ollama live list keeps e2b recommended'
);
assert(getRecommendedModelId('openai_compatible') === 'gpt-6-luna', 'openai_compatible defaults to gpt-6-luna');

const openRouterOpts = buildModelSelectOptions('openrouter', [
    'meta-llama/llama-4-scout:free',
    'openai/gpt-6-luna',
    'openai/text-embedding-3-small'
]);
assert(openRouterOpts[0]?.id === 'openrouter/free', 'openrouter/free sorts first');
assert(
    openRouterOpts.find((o) => o.id === 'openrouter/free')?.recommended === true,
    'openrouter/free marked recommended'
);
assert(openRouterOpts.some((o) => o.id === 'openrouter/auto'), 'openrouter includes auto');
assert(
    openRouterOpts.some((o) => o.id === 'meta-llama/llama-4-scout:free'),
    'openrouter keeps :free live models'
);
assert(
    !openRouterOpts.some((o) => o.id === 'openai/text-embedding-3-small'),
    'openrouter filters embedding models'
);
assert(
    openRouterOpts.findIndex((o) => o.id === 'meta-llama/llama-4-scout:free') <
        openRouterOpts.findIndex((o) => o.id === 'openai/gpt-6-luna'),
    'openrouter prioritizes :free live models before paid ones'
);

const geminiOpts = buildModelSelectOptions('gemini');
assert(geminiOpts.some((o) => o.id === 'gemini-helium'), 'gemini curated includes helium');
assert(!geminiOpts.some((o) => o.id === 'gemini-4-hydrogen'), 'gemini curated drops 4 hydrogen');
assert(geminiOpts.some((o) => o.id === 'gemini-4-neon'), 'gemini curated includes 4 neon');
assert(geminiOpts.some((o) => o.id === 'gemini-4-carbon'), 'gemini curated includes 4 carbon');
assert(!geminiOpts.some((o) => o.id === 'gemini-4-argon'), 'gemini curated drops 4 argon');
assert(!geminiOpts.some((o) => o.id === 'gemini-3.8-flash'), 'gemini curated drops 3.8 flash');
assert(!geminiOpts.some((o) => o.id === 'gemini-3.6-flash'), 'gemini curated drops 3.6 flash');
assert(!geminiOpts.some((o) => o.id === 'gemini-2.5-flash'), 'gemini curated drops 2.5 flash');
assert(
    geminiOpts.find((o) => o.id === 'gemini-helium')?.recommended === true,
    'offline gemini marks helium as recommended'
);
assert(
    geminiOpts.findIndex((o) => o.id === 'gemini-helium') <
        geminiOpts.findIndex((o) => o.id === 'gemini-4-neon') &&
        geminiOpts.findIndex((o) => o.id === 'gemini-4-neon') <
            geminiOpts.findIndex((o) => o.id === 'gemini-4-carbon'),
    'gemini lists helium > neon > carbon'
);
assert(geminiOpts.at(-1)?.id === CUSTOM_MODEL_VALUE, 'custom is last');

const ollamaOpts = buildModelSelectOptions('ollama');
assert(ollamaOpts.some((o) => o.id === 'gemma4:e4b'), 'ollama curated includes gemma4:e4b');
assert(ollamaOpts.some((o) => o.id === 'gemma4:e2b'), 'ollama curated includes gemma4:e2b');
assert(!ollamaOpts.some((o) => o.id === 'llama3.2'), 'ollama curated drops llama3.2');
assert(
    ollamaOpts.find((o) => o.id === 'gemma4:e2b')?.recommended === true,
    'ollama marks gemma4:e2b recommended'
);

const lmStudioOpts = buildModelSelectOptions('lmstudio', ['gemma-4-e2b-it', 'qwen3-8b']);
assert(lmStudioOpts.some((o) => o.id === 'gemma-4-e2b-it'), 'lmstudio includes live model');
assert(
    !formatModelOptionLabel(lmStudioOpts[0], (k) => (k === 'ai_model_recommended_suffix' ? '(recommended)' : k), 'lmstudio').includes('(recommended)'),
    'lmstudio skips recommended suffix'
);

const withLive = buildModelSelectOptions('openai', [
    'gpt-5.6-luna',
    'gpt-5.6-terra',
    'gpt-4o',
    'text-embedding-3-small',
    'dall-e-3',
    'whisper-1'
]);
assert(withLive.some((o) => o.id === 'gpt-5.6-terra'), 'keeps chat model');
assert(!withLive.some((o) => o.id === 'dall-e-3'), 'filters image model');
assert(!withLive.some((o) => o.id === 'whisper-1'), 'filters whisper');
assert(
    withLive.findIndex((o) => o.id === 'gpt-5.6-luna') <
        withLive.findIndex((o) => o.id === 'gpt-4o'),
    'openai lists 5.6 before 4o'
);

const ollamaLive = resolveModelAfterProbe('ollama', 'gemma4:e2b', [
    'mistral:latest',
    'gemma4:e2b'
]);
assert(ollamaLive === 'gemma4:e2b', 'keeps live e2b match for recommended');

const ollamaUpgrade = resolveModelAfterProbe('ollama', 'llama3.2', [
    'llama3.2:latest',
    'gemma4:e2b'
]);
assert(ollamaUpgrade === 'gemma4:e2b', 'upgrades stale ollama llama default');

const ollamaKeepE4b = resolveModelAfterProbe('ollama', 'gemma4:e4b', [
    'gemma4:e2b',
    'gemma4:e4b'
]);
assert(ollamaKeepE4b === 'gemma4:e4b', 'keeps explicit gemma4:e4b choice');

const fallback = resolveModelAfterProbe('ollama', 'gemini-2.0-flash', ['qwen2.5:latest']);
assert(fallback === 'qwen2.5:latest', 'drops foreign model when live list exists');

const filtered = filterLiveModelIds('gemini', ['models/gemini-3.6-flash', 'models/embedding-001']);
assert(filtered.includes('gemini-3.6-flash'), 'strips models/ prefix');
assert(!filtered.includes('embedding-001'), 'filters embedding');

const anthropicFiltered = filterLiveModelIds('anthropic', ['claude-sonnet-5', 'other-model']);
assert(anthropicFiltered.includes('claude-sonnet-5'), 'keeps claude ids');
assert(!anthropicFiltered.includes('other-model'), 'filters non-claude');

const upgraded = resolveModelAfterProbe('gemini', 'gemini-2.5-flash', [
    'gemini-2.5-flash',
    'gemini-3.6-flash',
    'gemini-3.5-flash-lite'
]);
assert(upgraded === 'gemini-3.6-flash', 'upgrades stale gemini flash when recommended is live');

const gemini37Live = [
    'gemini-3.7-flash',
    'gemini-3.6-flash',
    'gemini-3.5-flash',
    'gemini-3.5-flash-lite',
    'gemini-3.1-flash-image',
    'gemini-3.1-flash-tts-preview'
];
const upgradedFromCurrentDefault = resolveModelAfterProbe(
    'gemini',
    'gemini-3.6-flash',
    gemini37Live
);
assert(
    upgradedFromCurrentDefault === 'gemini-3.6-flash',
    'keeps saved 3.6 flash when 3.7 is live'
);
assert(
    resolveModelAfterProbe('gemini', '', gemini37Live) === 'gemini-3.7-flash',
    'new gemini connect picks newest live flash'
);
assert(
    resolveModelAfterProbe('gemini', '', ['gemini-3.8-flash', 'gemini-3.7-flash', 'gemini-3.6-flash']) ===
        'gemini-3.8-flash',
    'new gemini connect picks 3.8 flash when it is live'
);

const gemini37Opts = buildModelSelectOptions('gemini', gemini37Live);
assert(
    gemini37Opts.find((o) => o.id === 'gemini-3.7-flash')?.recommended === true,
    'live gemini marks newest flash as recommended'
);
assert(
    gemini37Opts.find((o) => o.id === 'gemini-3.6-flash')?.recommended !== true,
    'live gemini does not keep recommended on older flash'
);
assert(
    gemini37Opts.findIndex((o) => o.id === 'gemini-3.7-flash') <
        gemini37Opts.findIndex((o) => o.id === 'gemini-3.6-flash'),
    'live gemini lists 3.7 before 3.6'
);

const keepCustom = resolveModelAfterProbe('gemini', 'gemini-3.5-flash-lite', [
    'gemini-3.5-flash-lite',
    'gemini-3.6-flash',
    'gemini-3.7-flash'
]);
assert(keepCustom === 'gemini-3.5-flash-lite', 'keeps explicit non-stale flash-lite choice');

const keepImage = resolveModelAfterProbe('gemini', 'gemini-3.1-flash-image', gemini37Live);
assert(keepImage === 'gemini-3.1-flash-image', 'keeps explicit gemini image pick');

assert(
    resolveModelAfterProbe('gemini', 'gemini-3.7-flash', gemini37Live) === 'gemini-3.7-flash',
    'keeps newest flash when it is already selected'
);

const keepPro = resolveModelAfterProbe('gemini', 'gemini-3-pro', [
    ...gemini37Live,
    'gemini-3-pro'
]);
assert(keepPro === 'gemini-3-pro', 'keeps explicit gemini pro pick');

const openaiUpgrade = resolveModelAfterProbe('openai', 'gpt-4o-mini', [
    'gpt-4o-mini',
    'gpt-6-luna',
    'gpt-5.6-luna',
    'gpt-6-astra'
]);
assert(openaiUpgrade === 'gpt-6-luna', 'upgrades stale openai mini default to newest Luna');

const openaiKeepSol = resolveModelAfterProbe('openai', 'gpt-5.6-sol', [
    'gpt-5.6-sol',
    'gpt-6-luna',
    'gpt-6-astra'
]);
assert(openaiKeepSol === 'gpt-5.6-sol', 'keeps explicit openai sol choice');

const anthropicUpgrade = resolveModelAfterProbe('anthropic', 'claude-sonnet-4-20250514', [
    'claude-sonnet-4-20250514',
    'claude-sonnet-5',
    'claude-opus-5'
]);
assert(anthropicUpgrade === 'claude-sonnet-5', 'upgrades stale anthropic sonnet default');

const anthropicKeepOpus = resolveModelAfterProbe('anthropic', 'claude-opus-5', [
    'claude-opus-5',
    'claude-sonnet-5'
]);
assert(anthropicKeepOpus === 'claude-opus-5', 'keeps explicit anthropic opus choice');

const anthropic36Live = [
    'claude-sonnet-6',
    'claude-sonnet-5',
    'claude-opus-5',
    'claude-haiku-4-5-20251001'
];
assert(
    resolveModelAfterProbe('anthropic', 'claude-sonnet-5', anthropic36Live) === 'claude-sonnet-5',
    'keeps saved sonnet 5 when sonnet 6 is live'
);
assert(
    resolveModelAfterProbe('anthropic', 'claude-opus-5', anthropic36Live) === 'claude-opus-5',
    'keeps opus when a newer sonnet is live'
);
assert(
    getRecommendedModelId('anthropic', anthropic36Live) === 'claude-sonnet-6',
    'anthropic dropdown recommended follows newest live sonnet'
);
assert(
    pickNewestAnthropicSonnet(anthropic36Live) === 'claude-sonnet-6',
    'newest sonnet skips opus and haiku'
);

const openaiNewerLive = ['gpt-5.6-luna', 'gpt-5.7-luna', 'gpt-5.6-sol', 'gpt-6-astra', 'gpt-4o-mini'];
assert(
    resolveModelAfterProbe('openai', 'gpt-5.6-luna', openaiNewerLive) === 'gpt-5.6-luna',
    'keeps openai luna when a newer Luna is live (notice, not auto-switch)'
);
const openaiNewerOpts = buildModelSelectOptions('openai', openaiNewerLive);
assert(
    openaiNewerOpts.find((o) => o.id === 'gpt-5.7-luna')?.recommended === true,
    'openai marks newest live Luna as recommended'
);
assert(
    openaiNewerOpts.find((o) => o.id === 'gpt-6-astra')?.recommended !== true,
    'openai does not mark Astra as the novice recommended default'
);
assert(
    pickNewestOpenAiInLane(openaiNewerLive, 'luna') === 'gpt-5.7-luna',
    'newest OpenAI Luna skips Astra and Sol'
);
assert(
    pickNewestOpenAiInLane(openaiNewerLive, 'astra') === 'gpt-6-astra',
    'Astra lane picks gpt-6-astra'
);

const ollamaNewerLive = ['gemma4:e2b', 'gemma4:e4b', 'gemma5:latest'];
assert(
    resolveModelAfterProbe('ollama', 'gemma4:e2b', ollamaNewerLive) === 'gemma4:e2b',
    'keeps ollama e2b when a newer family is installed'
);
assert(
    resolveModelAfterProbe('ollama', 'gemma4:e4b', ollamaNewerLive) === 'gemma4:e4b',
    'keeps explicit ollama e4b when a newer family is installed'
);

assert(
    shouldOfferNewerDefault('gemini', 'gemini-3.6-flash', gemini37Live) === true,
    'offers newer gemini flash on the AI tab'
);
assert(
    shouldOfferNewerDefault('gemini', 'gemini-3.5-flash-lite', gemini37Live) === false,
    'does not offer newer flash when lite is an explicit pick'
);
assert(
    shouldOfferNewerDefault('anthropic', 'claude-sonnet-5', anthropic36Live) === true,
    'offers newer anthropic sonnet on the AI tab'
);
assert(
    shouldOfferNewerDefault('anthropic', 'claude-opus-5', anthropic36Live) === false,
    'does not offer newer sonnet when opus is selected'
);
assert(
    shouldOfferNewerDefault('openai', 'gpt-5.6-luna', openaiNewerLive) === true,
    'offers newer OpenAI Luna on the AI tab'
);
assert(
    shouldOfferNewerDefault('openai', 'gpt-5.6-sol', openaiNewerLive) === false,
    'does not offer Luna notice when Sol is selected'
);
assert(
    shouldOfferNewerDefault('openai', 'gpt-6-astra', ['gpt-6-astra', 'gpt-6-luna']) === false,
    'does not offer when already on newest Astra'
);
assert(
    getNewerDefaultOffer('openai', 'gpt-5.6-luna', openaiNewerLive)?.recommendedId ===
        'gpt-5.7-luna',
    'OpenAI newer offer points at newest Luna'
);
assert(
    shouldOfferNewerDefault('ollama', 'gemma4:e2b', ollamaNewerLive) === false,
    'does not offer local newer-model notice'
);

assert(
    newerDefaultSkippedOnConnect('gemini', 'gemini-3.6-flash', gemini37Live)?.recommendedId ===
        'gemini-3.7-flash',
    'Connect on 3.6 while 3.7 is live is a skipped newer default'
);
assert(
    newerDefaultSkippedOnConnect('gemini', 'gemini-3.7-flash', gemini37Live) === null,
    'Connect on newest flash does not skip a notice'
);
assert(
    newerDefaultSkippedOnConnect('gemini', 'gemini-3.5-flash-lite', gemini37Live) === null,
    'Connect on flash-lite does not skip a flash notice'
);
assert(
    newerDefaultSkippedOnConnect('anthropic', 'claude-sonnet-5', anthropic36Live)?.recommendedId ===
        'claude-sonnet-6',
    'Connect on sonnet 5 while 6 is live is a skipped newer default'
);
assert(
    newerDefaultSkippedOnConnect('openai', 'gpt-5.6-luna', openaiNewerLive)?.recommendedId ===
        'gpt-5.7-luna',
    'OpenAI Connect on older Luna records skipped newer Luna'
);

const anthropicOpusLive = ['claude-opus-5', 'claude-opus-5-5', 'claude-sonnet-5'];
assert(
    shouldOfferNewerDefault('anthropic', 'claude-opus-5', anthropicOpusLive) === true,
    'offers newer Anthropic Opus when on Opus'
);
assert(
    getNewerDefaultOffer('anthropic', 'claude-opus-5', anthropicOpusLive)?.recommendedId ===
        'claude-opus-5-5',
    'Opus newer offer stays in the Opus lane'
);
assert(
    shouldOfferNewerDefault('anthropic', 'claude-opus-5', anthropic36Live) === false,
    'does not offer Sonnet when Opus is selected and only Sonnet is newer'
);

assert(
    getFriendlyModelLabel('openai', 'gpt-6-astra', (k) =>
        k === 'ai_model_openai_astra' ? 'GPT-6 Astra' : k
    ) === 'GPT-6 Astra',
    'curated GPT-6 Astra uses official name'
);
assert(
    getFriendlyModelLabel('openai', 'gpt-7-nova', () => '') === 'GPT-7 Nova',
    'humanizes unknown GPT ids with official GPT- casing'
);

assert(
    pickNewestGeminiFlash(['gemini-2.5-flash', 'gemini-3.6-flash', 'gemini-3.5-flash-lite']) ===
        'gemini-3.6-flash',
    'newest flash ignores lite'
);
assert(
    pickNewestGeminiFlash(gemini37Live) === 'gemini-3.7-flash',
    'newest flash prefers 3.7 over 3.6 and skips image/tts'
);
assert(
    pickNewestGeminiFlash(['gemini-3.8-flash', 'gemini-3.7-flash', 'gemini-3.6-flash', 'gemini-3.5-flash-lite']) ===
        'gemini-3.8-flash',
    'newest flash prefers 3.8 over 3.7 and skips lite'
);

const translate = (k) =>
    ({
        ai_model_gemini_flash: 'Gemini 3.8 Flash',
        ai_model_gemini_flash_36: 'Gemini 3.6 Flash',
        ai_model_recommended_suffix: '(recommended)',
        ai_model_ollama_gemma4_e2b: 'Gemma 4 E2B: lighter and faster (~8 GB RAM, or if unsure)'
    })[k] || k;

const friendly = getFriendlyModelLabel('gemini', 'gemini-3.8-flash', (k) =>
    k === 'ai_model_gemini_flash' ? 'Gemini 3.8 Flash (recommended)' : k
);
assert(friendly === 'Gemini 3.8 Flash', 'friendly label strips recommended');

const rec37 = formatModelOptionLabel(
    { id: 'gemini-3.7-flash', label: 'Gemini 3.7 Flash', recommended: true },
    translate,
    'gemini'
);
assert(rec37 === 'Gemini 3.7 Flash (recommended)', 'dropdown appends recommended to live winner');

const rec36 = formatModelOptionLabel(
    { id: 'gemini-3.6-flash', labelKey: 'ai_model_gemini_flash_36', recommended: false },
    translate,
    'gemini'
);
assert(rec36 === 'Gemini 3.6 Flash', 'dropdown omits recommended on older flash');

const ollamaLabel = formatModelOptionLabel(
    { id: 'gemma4:e2b', labelKey: 'ai_model_ollama_gemma4_e2b', recommended: true },
    translate,
    'ollama'
);
assert(
    ollamaLabel === 'Gemma 4 E2B: lighter and faster (~8 GB RAM, or if unsure)',
    'ollama dropdown skips recommended suffix'
);

const shortLocal = getShortModelLabel('ollama', 'gemma4:e2b', (k) =>
    k === 'ai_model_ollama_gemma4_e2b'
        ? 'Gemma 4 E2B: lighter and faster (~8 GB RAM, or if unsure)'
        : k
);
assert(shortLocal === 'Gemma 4 E2B', 'short label keeps name before colon');

const pinnedGemini = buildModelSelectOptions('gemini', [], 'gemini-3.7-flash');
assert(
    pinnedGemini.some((o) => o.id === 'gemini-3.7-flash'),
    'pins saved Gemini 3.7 before the live list arrives'
);
assert(pinnedGemini.at(-1)?.id === CUSTOM_MODEL_VALUE, 'pinned Gemini still ends with Custom');
assert(
    !pinnedGemini.find((o) => o.id === 'gemini-3.7-flash')?.labelKey,
    'pinned Gemini uses a humanized live-style label'
);

const pinnedSonnet = buildModelSelectOptions('anthropic', [], 'claude-sonnet-6');
assert(
    pinnedSonnet.some((o) => o.id === 'claude-sonnet-6'),
    'pins saved Sonnet 6 before the live list arrives'
);

const pinnedLuna = buildModelSelectOptions('openai', [], 'gpt-5.7-luna');
assert(
    pinnedLuna.some((o) => o.id === 'gpt-5.7-luna'),
    'pins saved OpenAI live-only id before the live list arrives'
);

const pinnedOllama = buildModelSelectOptions('ollama', [], 'gemma5:latest');
assert(
    pinnedOllama.some((o) => o.id === 'gemma5:latest'),
    'pins saved Ollama live-only id before the live list arrives'
);

const pinNoDup = buildModelSelectOptions('gemini', gemini37Live, 'gemini-3.7-flash');
assert(
    pinNoDup.filter((o) => o.id === 'gemini-3.7-flash').length === 1,
    'pin does not duplicate a live Gemini id'
);

const manyLive = Array.from({ length: 16 }, (_, i) => `gpt-5.6-extra-${String(i).padStart(2, '0')}`);
const slicedPin = buildModelSelectOptions('openai', ['gpt-5.6-luna', ...manyLive], 'gpt-4.1-mini');
assert(
    slicedPin.some((o) => o.id === 'gpt-4.1-mini'),
    'pin keeps a saved id that would miss the newest-extras cap'
);

const liftGemini = promoteListedModelSelection(
    'gemini',
    gemini37Live,
    CUSTOM_MODEL_VALUE,
    'gemini-3.7-flash'
);
assert(liftGemini.modelId === 'gemini-3.7-flash', 'lifts Custom Gemini 3.7 onto the live named option');
assert(liftGemini.customModel === '', 'clears custom text after lifting Gemini 3.7');

const liftSonnet = promoteListedModelSelection(
    'anthropic',
    anthropic36Live,
    CUSTOM_MODEL_VALUE,
    'claude-sonnet-6'
);
assert(liftSonnet.modelId === 'claude-sonnet-6', 'lifts Custom Sonnet 6 onto the live named option');

const keepTrueCustom = promoteListedModelSelection(
    'gemini',
    gemini37Live,
    CUSTOM_MODEL_VALUE,
    'my-fine-tune'
);
assert(keepTrueCustom.modelId === CUSTOM_MODEL_VALUE, 'true custom ids stay on Custom');
assert(keepTrueCustom.customModel === 'my-fine-tune', 'true custom text is preserved');

const keepOfflineCustom = promoteListedModelSelection(
    'gemini',
    [],
    CUSTOM_MODEL_VALUE,
    'gemini-3.7-flash'
);
assert(
    keepOfflineCustom.modelId === CUSTOM_MODEL_VALUE,
    'Custom 3.7 stays Custom until the live list includes it'
);

const keepRealId = promoteListedModelSelection('gemini', [], 'gemini-3.7-flash', '');
assert(keepRealId.modelId === 'gemini-3.7-flash', 'already-named live-only ids are not dumped to Custom');

assert(
    resolveModelAfterProbe('gemini', 'gemini-3.7-flash', []) === 'gemini-3.7-flash',
    'empty live list keeps a saved live-only Gemini id'
);
assert(
    resolveModelAfterProbe('anthropic', 'claude-sonnet-6', []) === 'claude-sonnet-6',
    'empty live list keeps a saved live-only Sonnet id'
);

assert(
    getFriendlyModelLabel('gemini', 'gemini-4-hydrogen', () => '') === 'Gemini 4 Hydrogen',
    'humanizes gemini-4-hydrogen without minor version'
);
assert(
    getFriendlyModelLabel('openrouter', 'meta-llama/llama-4-scout:free', () => '') ===
        'Meta Llama 4 Scout (free)',
    'humanizes OpenRouter vendor/model slugs cleanly'
);
assert(
    getFriendlyModelLabel('openrouter', 'meta-llama/llama-4-scout:free', (k) =>
        k === 'ai_model_free_suffix' ? '(gratis)' : ''
    ) === 'Meta Llama 4 Scout (gratis)',
    'localizes OpenRouter (free) suffix via translate'
);

{
    const realLiveOpenRouter = [
        'openrouter/free',
        'openrouter/auto',
        'openrouter/sherlock-alpha',
        'nvidia/nemotron-3.5-lightning:free',
        'nvidia/nemotron-3.5-super-vl:free',
        'liquid/lfm-3-1.7b:free',
        'meta/muse-ember-1.1:free',
        'recursive/flint-v1.1:free',
        '~recursive/flint-latest:free',
        'google/gemma-4-26b-a4b-it:free',
        'google/gemma-4-31b-it:free',
        'google/gemma-4-31b-it:tee',
        'google/gemma-4-31b-it',
        'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free',
        'mistralai/mistral-small-4:free',
        'google/gemini-4-hydrogen',
        'google/gemini-4-neon',
        'anthropic/claude-sonnet-5-5-20260901',
        'anthropic/claude-sonnet-5.5',
        'anthropic/claude-haiku-5-5',
        'openai/gpt-6-luna'
    ];
    const opts = buildModelSelectOptions('openrouter', realLiveOpenRouter);
    const ids = opts.map((o) => o.id);

    assert(ids[0] === 'openrouter/free' && ids[1] === 'openrouter/auto', 'openrouter curated slots stay #1 and #2');
    assert(!ids.includes('~recursive/flint-latest:free'), 'filters ~ experimental aliases');
    assert(!ids.includes('openrouter/sherlock-alpha'), 'filters extra openrouter/ meta-routers');
    assert(!ids.includes('google/gemma-4-31b-it:tee'), 'filters :tee and other non-:free routing suffixes');
    assert(!ids.includes('liquid/lfm-3-1.7b:free'), 'filters sub-4B models');
    assert(!ids.includes('nvidia/nemotron-3.5-super-vl:free'), 'filters -vl models');
    assert(!ids.includes('nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free'), 'filters -omni / -reasoning models');

    const gemma31Idx = ids.indexOf('google/gemma-4-31b-it:free');
    const gemma26Idx = ids.indexOf('google/gemma-4-26b-a4b-it:free');
    const mistralIdx = ids.indexOf('mistralai/mistral-small-4:free');
    const metaIdx = ids.indexOf('meta/muse-ember-1.1:free');
    const hydrogenIdx = ids.indexOf('google/gemini-4-hydrogen');
    const sonnetIdx = ids.indexOf('anthropic/claude-sonnet-5.5');
    const lunaIdx = ids.indexOf('openai/gpt-6-luna');
    const customIdx = ids.indexOf(CUSTOM_MODEL_VALUE);

    assert(gemma31Idx > 1 && gemma31Idx < gemma26Idx, 'Google Gemma 4 31B sorts before 26B');
    assert(gemma26Idx < mistralIdx && mistralIdx < metaIdx, 'OpenRouter free models sort Google > Mistral > Meta');
    assert(!ids.includes('nvidia/nemotron-3.5-lightning:free') && !ids.includes('recursive/flint-v1.1:free'), 'caps :free extras to top 4');
    assert(!ids.includes('google/gemma-4-31b-it'), 'paid Gemini 4 Hydrogen beats paid Gemma 4 31B');
    assert(!ids.includes('anthropic/claude-sonnet-5-5-20260901') && sonnetIdx > 0, 'deduplicates Anthropic Sonnet 5.5 and prefers canonical slug');
    assert(metaIdx < hydrogenIdx && hydrogenIdx < sonnetIdx && sonnetIdx < lunaIdx && lunaIdx < customIdx, 'paid flagships appear after :free models and before Custom');
    assert(!ids.includes('google/gemini-4-neon') && !ids.includes('anthropic/claude-haiku-5-5'), 'caps OpenRouter paid extras at 1 per vendor (top 3 paid total)');
    assert(opts.length === 10, 'crisp 10-item OpenRouter list: 2 auto + 4 free + 3 paid + Custom');

    const trEn = (k) =>
        ({
            ai_model_openrouter_free: 'Free models: automatic',
            ai_model_openrouter_auto: 'Paid models: automatic',
            ai_model_openrouter_free_short: 'Free (auto)',
            ai_model_openrouter_auto_short: 'Paid (auto)',
            ai_model_recommended_suffix: '(recommended)',
            ai_model_free_suffix: '(free)',
            ai_model_paid_suffix: '(paid)',
            ai_status_provider_openrouter: 'OpenRouter',
            ai_status_provider_gemini: 'Google Gemini',
            ai_status_provider_anthropic: 'Anthropic',
            ai_status_provider_openai: 'OpenAI',
            ai_status_provider_openai_compatible: 'Custom API',
            ai_status_provider_lmstudio: 'LM Studio',
            ai_status_provider_ollama: 'Ollama'
        })[k] || '';
    const trEs = (k) =>
        ({
            ai_model_openrouter_free: 'Modelos gratuitos: automático',
            ai_model_openrouter_free_short: 'Gratis (auto)',
            ai_model_openrouter_auto_short: 'Pago (auto)',
            ai_model_recommended_suffix: '(recomendado)',
            ai_model_free_suffix: '(gratis)',
            ai_model_paid_suffix: '(de pago)',
            ai_status_provider_openai_compatible: 'API personalizada'
        })[k] || '';

    assert(
        formatModelOptionLabel(opts[0], trEn, 'openrouter') === 'Free models: automatic (recommended)',
        'openrouter/free label avoids double parentheses'
    );
    assert(
        formatModelOptionLabel(opts[gemma31Idx], trEn, 'openrouter') === 'Google Gemma 4 31B (free)',
        'humanizes google/gemma-4-31b-it:free cleanly'
    );
    assert(
        formatModelOptionLabel(opts[gemma31Idx], trEs, 'openrouter') === 'Google Gemma 4 31B (gratis)',
        'localizes Google Gemma 4 31B (gratis) in ES'
    );
    assert(
        formatModelOptionLabel(opts[gemma26Idx], trEn, 'openrouter') === 'Google Gemma 4 26B (free)',
        'humanizes google/gemma-4-26b-a4b-it:free cleanly'
    );
    assert(
        formatModelOptionLabel(opts[mistralIdx], trEn, 'openrouter') === 'Mistral Small 4 (free)',
        'avoids duplicate vendor prefix on mistralai/mistral-small-4:free'
    );
    assert(
        formatModelOptionLabel(opts[hydrogenIdx], trEn, 'openrouter') === 'Google Gemini 4 Hydrogen (paid)',
        'tags google/gemini-4-hydrogen with (paid) in EN'
    );
    assert(
        formatModelOptionLabel(opts[hydrogenIdx], trEs, 'openrouter') === 'Google Gemini 4 Hydrogen (de pago)',
        'tags google/gemini-4-hydrogen with (de pago) in ES'
    );
    assert(
        formatModelOptionLabel(opts[sonnetIdx], trEn, 'openrouter') === 'Anthropic Claude Sonnet 5.5 (paid)',
        'tags anthropic/claude-sonnet-5.5 with (paid)'
    );
    assert(
        formatModelOptionLabel(opts[lunaIdx], trEn, 'openrouter') === 'OpenAI GPT-6 Luna (paid)',
        'tags openai/gpt-6-luna with (paid)'
    );
    assert(
        getShortModelLabel('openrouter', 'openrouter/free', trEn) === 'Free (auto)' &&
            getShortModelLabel('openrouter', 'openrouter/free', trEs) === 'Gratis (auto)',
        'short label for openrouter/free uses concise Free/Gratis (auto)'
    );
    assert(
        getShortModelLabel('openrouter', 'openrouter/auto', trEn) === 'Paid (auto)',
        'short label for openrouter/auto uses concise Paid (auto)'
    );
    assert(
        getShortModelLabel('openrouter', 'google/gemma-4-31b-it:free', trEn) === 'Gemma 4 31B (free)' &&
            getShortModelLabel('openrouter', 'google/gemma-4-31b-it:free', trEs) === 'Gemma 4 31B (gratis)',
        'short label for OpenRouter strips redundant vendor prefix and keeps localized (free)'
    );
    assert(
        getShortModelLabel('openrouter', 'google/gemini-4-hydrogen', trEn) === 'Gemini 4 Hydrogen (paid)' &&
            getShortModelLabel('openrouter', 'google/gemini-4-hydrogen', trEs) === 'Gemini 4 Hydrogen (de pago)',
        'short label for OpenRouter paid flagship omits vendor prefix and includes (paid)/(de pago)'
    );
    assert(
        getShortProviderLabel('openrouter', trEn) === 'OpenRouter' &&
            getShortProviderLabel('gemini', trEn) === 'Google Gemini' &&
            getShortProviderLabel('anthropic', trEn) === 'Anthropic' &&
            getShortProviderLabel('openai', trEn) === 'OpenAI' &&
            getShortProviderLabel('lmstudio', trEn) === 'LM Studio' &&
            getShortProviderLabel('ollama', trEn) === 'Ollama' &&
            getShortProviderLabel('local', trEn) === 'Ollama' &&
            getShortProviderLabel('openai_compatible', trEn) === 'Custom API' &&
            getShortProviderLabel('openai_compatible', trEs) === 'API personalizada',
        'getShortProviderLabel returns consistent compact vendor names across all providers'
    );
}
assert(
    shouldOfferNewerDefault('gemini', 'gemini-4-hydrogen', ['gemini-helium', 'gemini-4-hydrogen']) ===
        true &&
        getNewerDefaultOffer('gemini', 'gemini-4-hydrogen', ['gemini-helium', 'gemini-4-hydrogen'])
            ?.recommendedId === 'gemini-helium',
    'offers Gemini Helium when user is on Gemini 4 Hydrogen'
);
assert(
    shouldOfferNewerDefault('gemini', 'gemini-3.8-flash', ['gemini-helium', 'gemini-4-hydrogen', 'gemini-3.8-flash']) ===
        true &&
        getNewerDefaultOffer('gemini', 'gemini-3.8-flash', ['gemini-helium', 'gemini-4-hydrogen', 'gemini-3.8-flash'])
            ?.recommendedId === 'gemini-helium',
    'offers Gemini Helium when user is on Gemini 3.8 Flash'
);
assert(
    shouldOfferNewerDefault('openrouter', 'openrouter/free', ['openrouter/free', 'openrouter/auto']) ===
        false,
    'does not show newer-model notice for OpenRouter'
);

{
    const tr = (k) => k;
    const lmsOpts = buildModelSelectOptions('lmstudio', ['google/gemma-4-e4b']);
    assert(
        lmsOpts.every((o) => o.id !== CUSTOM_MODEL_VALUE),
        'lmstudio hides Custom option when live models are listed'
    );
    assert(
        formatModelOptionLabel(lmsOpts[0], tr, 'lmstudio') === 'Google Gemma 4 E4B',
        'lmstudio Google Gemma 4 E4B has no (paid) or (free) tag'
    );
    assert(
        getFriendlyModelLabel('lmstudio', 'google/gemma-4-e4b', tr) === 'Google Gemma 4 E4B',
        'getFriendlyModelLabel omits (paid) for LM Studio slash ids'
    );
    assert(
        buildModelSelectOptions('ollama').every((o) => o.id !== CUSTOM_MODEL_VALUE),
        'ollama hides Custom option when curated/live models are present'
    );
}

console.log(`\naiModelCatalog: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
