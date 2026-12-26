// tests/aiModelCatalog.test.js
// Local-first model catalog (WebGPU Gemma 4 + live LM Studio).

import {
    buildModelSelectOptions,
    filterLiveModelIds,
    getCuratedModels,
    getFriendlyModelLabel,
    getRecommendedModelId,
    getShortModelLabel,
    getShortProviderLabel,
    humanizeModelId
} from '../src/core/ai/modelCatalog.js';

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

console.log('\naiModelCatalog');
{
    assert(getRecommendedModelId('webgpu') === 'gemma-4-e2b', 'webgpu default is gemma-4-e2b');
    const curated = getCuratedModels('webgpu');
    assert(curated.length === 3, 'webgpu has E2B, E4B, and 12B');
    assert(curated[0].id === 'gemma-4-e2b' && curated[0].recommended === true, 'E2B is marked recommended');
    assert(curated[1].id === 'gemma-4-e4b', 'E4B is opt-in');
    assert(curated[2].id === 'gemma-4-12b', '12B is opt-in');

    assert(getShortProviderLabel('webgpu') === 'Local AI', 'webgpu short label');
    assert(getShortProviderLabel('lmstudio') === 'LM Studio', 'lmstudio short label');
    assert(getShortModelLabel('webgpu', 'gemma-4-e2b') === 'Gemma 4 E2B', 'E2B short label');
    assert(getShortModelLabel('webgpu', 'gemma-4-e4b') === 'Gemma 4 E4B', 'E4B short label');
    assert(getShortModelLabel('webgpu', 'gemma-4-12b') === 'Gemma 4 12B', '12B short label');
    assert(humanizeModelId('google/gemma-4-e4b') === 'Gemma 4 E4B', 'humanizes vendor/model id');
    assert(getFriendlyModelLabel('webgpu', 'gemma-4-e2b', () => '') === 'Gemma 4 E2B', 'friendly fallback label');
    assert(getFriendlyModelLabel('webgpu', 'gemma-4-12b', () => '') === 'Gemma 4 12B', '12B friendly fallback label');

    const filtered = filterLiveModelIds('lmstudio', [
        'google/gemma-4-e4b',
        'text-embedding-nomic-embed-text-v1.5',
        'google/gemma-4-e4b'
    ]);
    assert(filtered.length === 1 && filtered[0] === 'google/gemma-4-e4b', 'dedupes and filters embed models');
    assert(getRecommendedModelId('lmstudio', filtered) === 'google/gemma-4-e4b', 'picks first live LM Studio model');

    const opts = buildModelSelectOptions('lmstudio', ['z-model', 'a-model']);
    assert(opts.length === 2 && opts[0].id === 'a-model', 'sorts live LM Studio models alphabetically');
}

console.log(`\naiModelCatalog: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
