// tests/autoPropagation.test.js

import {
    buildSegmentKey,
    buildSourceRepeatCounts,
    buildLinkedFamilySourceKeys,
    buildSyncedRepeatSources,
    isRepeatGroupInSync,
    planAutoPropagation
} from '../src/core/autoPropagation.js';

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

function assertEqual(actual, expected, message) {
    assert(actual === expected, `${message} (expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)})`);
}

const segments = [
    { key: '0-0', sourcePlain: 'Hello', targetPlain: 'Hola', validated: false, propagationLocked: false },
    { key: '1-0', sourcePlain: 'Hello', targetPlain: '', validated: false, propagationLocked: false },
    { key: '2-0', sourcePlain: 'Hello', targetPlain: 'Existing', validated: false, propagationLocked: false },
    { key: '3-0', sourcePlain: 'Bye', targetPlain: '', validated: false, propagationLocked: false }
];

console.log('\nplanAutoPropagation');
{
    const plan = planAutoPropagation(segments, 'Hello', '0-0', 'Hola');
    assertEqual(plan.emptyKeys.length, 1, 'one empty match');
    assertEqual(plan.emptyKeys[0], '1-0', 'empty match key');
    assertEqual(plan.populated.length, 1, 'one populated match');
    assertEqual(plan.populated[0].key, '2-0', 'populated match key');
    assertEqual(plan.lockedPopulated.length, 0, 'no locked matches by default');
}

console.log('\nplanAutoPropagation — no-op cases');
{
    assertEqual(
        planAutoPropagation(segments, 'Hello', '0-0', '').emptyKeys.length,
        0,
        'empty translation'
    );
    assertEqual(
        planAutoPropagation(segments, '', '0-0', 'Hola').emptyKeys.length,
        0,
        'empty source'
    );
    assertEqual(
        planAutoPropagation(segments, 'Unique', '0-0', 'Hola').emptyKeys.length,
        0,
        'no matching source'
    );
}

console.log('\nplanAutoPropagation — skip validated siblings');
{
    const guarded = [
        { key: '0-0', sourcePlain: 'Repeat', targetPlain: 'A', validated: true, propagationLocked: false },
        { key: '1-0', sourcePlain: 'Repeat', targetPlain: '', validated: false, propagationLocked: false },
        { key: '2-0', sourcePlain: 'Repeat', targetPlain: 'Other', validated: false, propagationLocked: false }
    ];
    const plan = planAutoPropagation(guarded, 'Repeat', '0-0', 'A');
    assertEqual(plan.emptyKeys.length, 1, 'only unlocked empty sibling');
    assertEqual(plan.emptyKeys[0], '1-0', 'unlocked empty key');
    assertEqual(plan.populated.length, 1, 'one unlocked populated sibling');
    assertEqual(plan.populated[0].key, '2-0', 'unlocked populated key');
}

console.log('\nplanAutoPropagation — connected validated siblings update silently');
{
    const segments = [
        { key: '0-0', sourcePlain: 'Label:', targetPlain: 'New', validated: true, propagationLocked: false },
        { key: '1-0', sourcePlain: 'Label:', targetPlain: 'Old', validated: true, propagationLocked: false, propagatedFrom: '0-0' },
        { key: '2-0', sourcePlain: 'Label:', targetPlain: 'Other', validated: true, propagationLocked: false }
    ];
    const autoPlan = planAutoPropagation(segments, 'Label:', '0-0', 'New');
    assertEqual(autoPlan.connectedKeys.length, 1, 'auto updates connected validated sibling');
    assertEqual(autoPlan.connectedKeys[0], '1-0', 'connected key');
    assertEqual(autoPlan.populated.length, 0, 'auto skips unconnected validated sibling');
}

console.log('\nplanAutoPropagation — familyKey treats same-chain siblings as connected');
{
    const segments = [
        { key: '0-0', sourcePlain: 'Label:', targetPlain: 'Root', validated: true, propagationLocked: false },
        { key: '1-0', sourcePlain: 'Label:', targetPlain: 'New', validated: false, propagationLocked: false, propagatedFrom: '0-0' },
        { key: '2-0', sourcePlain: 'Label:', targetPlain: 'Old', validated: true, propagationLocked: false, propagatedFrom: '0-0' },
        { key: '3-0', sourcePlain: 'Label:', targetPlain: 'Other', validated: true, propagationLocked: false }
    ];
    const familyPlan = planAutoPropagation(segments, 'Label:', '1-0', 'New', { familyKey: '0-0' });
    assertEqual(familyPlan.connectedKeys.length, 2, 'chain head and family sibling both update');
    assert(familyPlan.connectedKeys.includes('0-0'), 'chain head is part of the linked update');
    assert(familyPlan.connectedKeys.includes('2-0'), 'family sibling key');
    assertEqual(familyPlan.populated.length, 0, 'unlinked validated sibling not in family plan');
}

console.log('\nplanAutoPropagation — locked siblings');
{
    const locked = [
        { key: '0-0', sourcePlain: 'Repeat', targetPlain: 'A', validated: false, propagationLocked: false },
        { key: '1-0', sourcePlain: 'Repeat', targetPlain: '', validated: false, propagationLocked: true },
        { key: '2-0', sourcePlain: 'Repeat', targetPlain: 'Custom', validated: false, propagationLocked: true }
    ];
    const autoPlan = planAutoPropagation(locked, 'Repeat', '0-0', 'A');
    assertEqual(autoPlan.emptyKeys.length, 0, 'auto skips locked empty');
    assertEqual(autoPlan.populated.length, 0, 'auto skips locked populated');
    assertEqual(autoPlan.lockedPopulated.length, 0, 'auto does not list locked');

    const manualPlan = planAutoPropagation(locked, 'Repeat', '0-0', 'A', {
        includeLocked: true,
        includeValidated: true
    });
    assertEqual(manualPlan.emptyKeys.length, 1, 'manual fills locked empty sibling');
    assertEqual(manualPlan.emptyKeys[0], '1-0', 'locked empty key');
    assertEqual(manualPlan.populated.length, 0, 'manual has no unlocked populated');
    assertEqual(manualPlan.lockedPopulated.length, 1, 'manual lists locked populated');
    assertEqual(manualPlan.lockedPopulated[0].key, '2-0', 'locked populated key');
}

console.log('\nbuildSourceRepeatCounts');
{
    const counts = buildSourceRepeatCounts([
        { sourcePlain: 'Hello' },
        { sourcePlain: 'Hello' },
        { sourcePlain: 'Hello' },
        { sourcePlain: 'Bye' }
    ]);
    assertEqual(counts.get('Hello'), 3, 'Hello appears three times');
    assertEqual(counts.get('Bye'), 1, 'Bye appears once');
    assertEqual(counts.get('Missing'), undefined, 'missing source not counted');
}

console.log('\nbuildSegmentKey');
{
    assertEqual(buildSegmentKey(3, 1), '3-1', 'block and sentence index');
}

console.log('\nbuildLinkedFamilySourceKeys');
{
    const empty = buildLinkedFamilySourceKeys([
        { blockId: 0, sentenceIndex: 0, propagatedFrom: '' },
        { blockId: 1, sentenceIndex: 0, propagatedFrom: '' }
    ]);
    assertEqual(empty.size, 0, 'no links → empty set');

    const linked = buildLinkedFamilySourceKeys([
        { blockId: 0, sentenceIndex: 0, source: 'A', propagatedFrom: '' },
        { blockId: 1, sentenceIndex: 0, source: 'A', propagatedFrom: '0-0' },
        { blockId: 2, sentenceIndex: 0, source: 'A', propagatedFrom: '0-0' }
    ]);
    assert(linked.has('0-0'), 'source key is marked when children point at it');
    assertEqual(linked.size, 1, 'only the parent key is collected');
    assert(!linked.has('1-0'), 'child keys are not treated as link sources');
}

console.log('\nisRepeatGroupInSync / buildSyncedRepeatSources');
{
    assert(isRepeatGroupInSync(['Hola', 'Hola']), 'identical targets are in sync');
    assert(isRepeatGroupInSync(['Hola ', ' Hola']), 'trim-equal targets are in sync (matches planner)');
    assert(!isRepeatGroupInSync(['Hola', '']), 'an empty repeat is not in sync');
    assert(!isRepeatGroupInSync(['', '']), 'all-empty group is not in sync');
    assert(!isRepeatGroupInSync(['Hola', 'Adiós']), 'different targets are not in sync');
    assert(!isRepeatGroupInSync(['Hola']), 'single segment is never a synced group');

    const synced = buildSyncedRepeatSources([
        { source: 'A', target: 'x' },
        { source: 'A', target: 'x' },
        { source: 'B', target: 'y' },
        { source: 'B', target: '' },
        { source: 'C', target: 'z' }
    ]);
    assert(synced.has('A'), 'fully matching group is synced');
    assert(!synced.has('B'), 'group with an empty repeat is not synced');
    assert(!synced.has('C'), 'non-repeated source is not synced');

    // Synced must mean "manual propagate would do nothing".
    const rows = [
        { key: '0-0', sourcePlain: 'A', targetPlain: 'x', validated: true, propagationLocked: false },
        { key: '1-0', sourcePlain: 'A', targetPlain: 'x', validated: false, propagationLocked: true }
    ];
    const plan = planAutoPropagation(rows, 'A', '0-0', 'x', { includeLocked: true, includeValidated: true });
    const planEmpty = !plan.emptyKeys.length && !plan.connectedKeys.length
        && !plan.populated.length && !plan.lockedPopulated.length;
    assert(planEmpty && isRepeatGroupInSync(rows.map((r) => r.targetPlain)), 'synced group ⇔ empty manual plan');
}

console.log(`\n${'─'.repeat(40)}`);
console.log(`Auto-propagation tests: ${passed}/${passed + failed} passed${failed ? `, ${failed} FAILED` : ''}`);

if (failed > 0) {
    process.exit(1);
}
