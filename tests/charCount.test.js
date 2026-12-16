// Character budget: round up, and the ?characters bookmark query.

import {
    characterBudget,
    characterFit,
    hasCharactersParam,
    parseAllowance,
    searchWithCharacters
} from '../src/core/charCount.js';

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

console.log('\ncharCount');

assertEqual(characterBudget(48, 30), 63, '48 characters at 30% rounds up to 63');
assertEqual(characterBudget(10, 30), 13, '10 characters at 30% is 13');
assertEqual(characterBudget(1, 30), 2, '1 character at 30% rounds up to 2');
assertEqual(characterBudget(0, 30), null, 'an empty source has no budget');
assertEqual(characterBudget(40, 0), 40, 'a zero allowance matches the source length');
assertEqual(characterBudget(40, -5), null, 'a negative allowance has no budget');

const fit = characterFit(48, 41, 30);
assertEqual(fit.kind, 'fit', '41 of a 48-character source fits');
assertEqual(fit.left, 22, '22 characters left under the rounded budget');

const over = characterFit(48, 74, 30);
assertEqual(over.kind, 'over', '74 is over the budget');
assertEqual(over.over, 11, '11 characters over');

const empty = characterFit(48, 0, 30);
assertEqual(empty.kind, 'empty', 'an empty target waits on the budget');
assertEqual(empty.budget, 63, 'the empty target still knows the budget');

const plain = characterFit(0, 10, 30);
assertEqual(plain.kind, 'plain', 'an empty source leaves the target as a length');

const exact = characterFit(48, 48, 0);
assertEqual(exact.kind, 'fit', 'a zero allowance allows the source length');
assertEqual(exact.left, 0, 'nothing is left when the lengths match');
assertEqual(characterFit(40, 41, 0).over, 1, 'one character over a zero allowance');

assertEqual(parseAllowance('30'), 30, 'parses 30');
assertEqual(parseAllowance(''), null, 'an empty allowance is not a number yet');
assertEqual(parseAllowance('1500'), 100, 'caps the allowance at 100');
assertEqual(characterBudget(10, 150), 20, 'a percent above 100 counts as 100');
assertEqual(parseAllowance('-4'), 0, 'floors the allowance at 0');

assertEqual(hasCharactersParam('?characters'), true, 'bare ?characters is the bookmark');
assertEqual(hasCharactersParam('?characters=1'), true, '?characters=1 also opens the dialog');
assertEqual(hasCharactersParam(''), false, 'no param stays closed');
assertEqual(searchWithCharacters('', true), '?characters', 'opening writes ?characters');
assertEqual(searchWithCharacters('?characters', false), '', 'closing removes the param');
assertEqual(
    searchWithCharacters('?room=memory&project=2', true),
    '?room=memory&project=2&characters',
    'the bookmark flag keeps the other params'
);

console.log(`\ncharCount: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
