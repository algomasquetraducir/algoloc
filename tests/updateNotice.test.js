import assert from 'node:assert/strict';
import {
    LAST_SEEN_VERSION_KEY,
    hasPriorAppState,
    resolveUpdateNoticeState,
    markVersionSeen
} from '../src/core/updateNotice.js';

function createMemoryStorage(initial = {}) {
    const map = new Map(Object.entries(initial));
    return {
        get length() {
            return map.size;
        },
        key(index) {
            return [...map.keys()][index] ?? null;
        },
        getItem(k) {
            return map.has(k) ? map.get(k) : null;
        },
        setItem(k, v) {
            map.set(k, String(v));
        },
        removeItem(k) {
            map.delete(k);
        }
    };
}

let passed = 0;
let failed = 0;

function check(label, fn) {
    try {
        fn();
        passed += 1;
        console.log(`  ✓ ${label}`);
    } catch (error) {
        failed += 1;
        console.log(`  ✗ ${label}: ${error.message}`);
    }
}

console.log('\n── updateNotice.test.js ──\n');

check('first-time visitor sees no dot and persists current version', () => {
    const storage = createMemoryStorage();
    const res = resolveUpdateNoticeState('1.1.1', storage);
    assert.equal(res.hasUpdate, false);
    assert.equal(storage.getItem(LAST_SEEN_VERSION_KEY), '1.1.1');
});

check('returning user on same version sees no dot', () => {
    const storage = createMemoryStorage({ [LAST_SEEN_VERSION_KEY]: '1.1.1' });
    const res = resolveUpdateNoticeState('1.1.1', storage);
    assert.equal(res.hasUpdate, false);
    assert.equal(res.previousVersion, '1.1.1');
});

check('returning user after version bump sees update dot', () => {
    const storage = createMemoryStorage({ [LAST_SEEN_VERSION_KEY]: '1.1.0' });
    const res = resolveUpdateNoticeState('1.1.1', storage);
    assert.equal(res.hasUpdate, true);
    assert.equal(res.previousVersion, '1.1.0');
    assert.equal(storage.getItem(LAST_SEEN_VERSION_KEY), '1.1.0');
});

check('returning user with prior algoloc_* setting but no version key sees update dot', () => {
    const storage = createMemoryStorage({ algoloc_theme: 'dark' });
    assert.equal(hasPriorAppState(storage), true);
    const res = resolveUpdateNoticeState('1.1.1', storage);
    assert.equal(res.hasUpdate, true);
    assert.equal(storage.getItem(LAST_SEEN_VERSION_KEY), null);
});

check('markVersionSeen clears subsequent update dot', () => {
    const storage = createMemoryStorage({ [LAST_SEEN_VERSION_KEY]: '1.1.0' });
    assert.equal(resolveUpdateNoticeState('1.1.1', storage).hasUpdate, true);
    markVersionSeen('1.1.1', storage);
    assert.equal(storage.getItem(LAST_SEEN_VERSION_KEY), '1.1.1');
    assert.equal(resolveUpdateNoticeState('1.1.1', storage).hasUpdate, false);
});

check('handles missing currentVersion or storage gracefully', () => {
    assert.equal(resolveUpdateNoticeState('', createMemoryStorage()).hasUpdate, false);
    assert.equal(resolveUpdateNoticeState('1.1.1', null).hasUpdate, false);
});

console.log(`\nupdateNotice: ${passed} passed, ${failed} failed\n`);
if (failed > 0) process.exit(1);
