import { differentTranslationIds, duplicateSourceIds, exactCopyIdsToDrop } from '../src/core/memoryChecks.js';

let failed = 0;

function assert(condition, message) {
    if (condition) console.log(`  ✓ ${message}`);
    else {
        failed += 1;
        console.log(`  ✗ ${message}`);
    }
}

console.log('\nmemoryChecks');

const copies = exactCopyIdsToDrop([
    { id: 4, source: 'Save', target: 'Guarda' },
    { id: 2, source: 'Save', target: 'Guarda' },
    { id: 3, source: 'Save', target: 'Guardar' }
]);
assert(copies.length === 1 && copies[0] === 4, 'the later exact copy is the one to drop');

const dupes = duplicateSourceIds([
    { id: 1, source: 'Save' },
    { id: 2, source: 'save' },
    { id: 3, source: 'Close' }
]);
assert(dupes.has(1) && dupes.has(2) && !dupes.has(3), 'repeated sources are marked even when targets differ');

const different = differentTranslationIds([
    { id: 1, source: 'Save', target: 'Guarda' },
    { id: 2, source: 'Save', target: 'Guardar' },
    { id: 3, source: 'Save', target: 'Guarda' },
    { id: 4, source: 'Close', target: 'Cierra' },
    { id: 5, source: 'Close', target: 'Cierra' }
]);
assert(different.has(1) && different.has(2) && different.has(3), 'a source with two targets is flagged');
assert(!different.has(4) && !different.has(5), 'exact copies are not different translations');

console.log(`\nmemoryChecks: ${failed === 0 ? 'ok' : `${failed} failed`}`);
if (failed) process.exit(1);
