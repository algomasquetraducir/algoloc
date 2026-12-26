// tests/localModelStorage.test.js
// Unified local storage inspection, byte formatting, and unload-before-delete contracts.

import {
    formatStorageBytes,
    inspectLocalModelStorage,
    deleteGemmaModelStorage,
    deleteWhisperModelStorage,
    deleteAllLocalModelStorage
} from '../src/core/localModelStorage.js';
import { WEBGPU_MODELS } from '../src/core/ai/providers/webgpu.js';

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

console.log('\nlocalModelStorage — formatting & inspection');
{
    assert(formatStorageBytes(0) === '0 MB', '0 bytes displays 0 MB');
    assert(formatStorageBytes(248_000_000, 'en') === '248 MB', 'MB formatting');
    assert(formatStorageBytes(2_008_432_640, 'en').includes('2.01 GB'), 'decimal GB formatting EN');

    const report = await inspectLocalModelStorage({
        listGemma: async () => [
            { key: 'e2b', url: WEBGPU_MODELS[0].url, size: 2_008_432_640 }
        ],
        whisperUsage: async () => ({ cached: true, totalBytes: 248_000_000, fileCount: 4 })
    });
    assert(report.gemma.models.length === 1 && report.gemma.models[0].displayName === 'Gemma 4 E2B', 'enriches Gemma entry label');
    assert(report.gemma.totalBytes === 2_008_432_640, 'sums Gemma bytes');
    assert(report.whisper.totalBytes === 248_000_000 && report.whisper.cached === true, 'reports Whisper bytes');
    assert(report.totalBytes === 2_256_432_640, 'combines exact Gemma + Whisper bytes');
}

console.log('\nlocalModelStorage — unload-before-delete & separate/combined delete');
{
    const order = [];
    const gemmaDel = await deleteGemmaModelStorage(undefined, {
        unloadEngine: async () => { order.push('unload'); },
        deleteGemma: async () => { order.push('delete-gemma'); return { deletedBytes: 2_008_432_640, deletedCount: 1 }; }
    });
    assert(order.join(',') === 'unload,delete-gemma', 'always unloads WebGPU engine before deleting cache');
    assert(gemmaDel.deletedCount === 1, 'returns deleted Gemma count');

    const whisperDel = await deleteWhisperModelStorage({
        clearWhisper: async () => { order.push('delete-whisper'); return { deletedBytes: 248_000_000, deletedFiles: 4 }; }
    });
    assert(whisperDel.deletedFiles === 4 && order.at(-1) === 'delete-whisper', 'deletes Whisper separately');

    const allOrder = [];
    const allDel = await deleteAllLocalModelStorage({
        unloadEngine: async () => { allOrder.push('unload'); },
        deleteGemma: async () => { allOrder.push('gemma'); return { deletedBytes: 100, deletedCount: 1 }; },
        clearWhisper: async () => { allOrder.push('whisper'); return { deletedBytes: 50, deletedFiles: 2 }; }
    });
    assert(allDel.deletedBytes === 150 && allOrder.includes('unload') && allOrder.includes('gemma') && allOrder.includes('whisper'), 'deleteAll clears both stores');
}

console.log(`\nlocalModelStorage: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
