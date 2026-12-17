// Character budget: round up, ?characters bookmark query, and Count characters dialog defaults.

import { JSDOM } from 'jsdom';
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

// --- Dialog UI tests (0% default, non-persisting init, 5% stepper, custom input) ---
const dom = new JSDOM(`<!DOCTYPE html>
<html lang="en">
<body>
  <div id="charCountModal" class="modal hidden">
    <div class="modal-content char-count-modal-content">
      <div class="char-count-header">
        <h2 id="charCountTitle">Count characters</h2>
        <div class="char-count-rule">
          <span id="charCountRuleBefore">Translation may be at most</span>
          <span class="char-count-stepper">
            <button type="button" id="charCountAllowanceDec">−</button>
            <input type="text" id="charCountAllowance" value="0">
            <button type="button" id="charCountAllowanceInc">+</button>
          </span>
          <span id="charCountRuleAfter">% longer than the source</span>
        </div>
        <button type="button" id="charCountCloseBtn">&times;</button>
      </div>
      <textarea id="charCountSource"></textarea>
      <p id="charCountSourceReadout">0</p>
      <textarea id="charCountTarget"></textarea>
      <p id="charCountTargetReadout">0</p>
      <p id="charCountLive"></p>
    </div>
  </div>
</body>
</html>`, { url: 'https://algoloc.test/' });

global.window = dom.window;
global.document = dom.window.document;
global.HTMLElement = dom.window.HTMLElement;
global.HTMLButtonElement = dom.window.HTMLButtonElement;
global.HTMLTextAreaElement = dom.window.HTMLTextAreaElement;
global.HTMLInputElement = dom.window.HTMLInputElement;
global.Event = dom.window.Event;
global.requestAnimationFrame = () => 1;

const lsMap = new Map([['algoloc.charAllowance', '30']]);
global.localStorage = {
    getItem: (k) => (lsMap.has(k) ? lsMap.get(k) : null),
    setItem: (k, v) => lsMap.set(k, String(v)),
    removeItem: (k) => lsMap.delete(k)
};

const { initCharCountDialog, openCharCountDialog } = await import('../src/ui/charCountDialog.js');

initCharCountDialog();

const allowanceInput = document.getElementById('charCountAllowance');
const decBtn = document.getElementById('charCountAllowanceDec');
const incBtn = document.getElementById('charCountAllowanceInc');
const sourceBox = document.getElementById('charCountSource');
const targetBox = document.getElementById('charCountTarget');
const sourceReadout = document.getElementById('charCountSourceReadout');
const targetReadout = document.getElementById('charCountTargetReadout');

assertEqual(allowanceInput.value, '0', 'fresh init defaults allowance to 0% even with legacy algoloc.charAllowance=30');
assertEqual(decBtn.disabled, true, 'minus button starts disabled at 0%');
assertEqual(localStorage.getItem('algoloc.charAllowance.v2'), null, 'init does not auto-persist untouched default');

openCharCountDialog();
sourceBox.value = '1234567890';
sourceBox.dispatchEvent(new Event('input', { bubbles: true }));
assertEqual(sourceReadout.textContent, '10', 'Source readout shows exact 10 characters');
assertEqual(targetReadout.textContent, '0 / 10 · 10 left', 'Target readout matches 1:1 budget at 0%');

incBtn.click();
assertEqual(allowanceInput.value, '5', 'clicking + steps allowance from 0 to 5');
assertEqual(decBtn.disabled, false, 'minus button enables above 0%');
assertEqual(localStorage.getItem('algoloc.charAllowance.v2'), '5', 'stepping persists allowance under v2 key');
assertEqual(targetReadout.textContent, '0 / 11 · 11 left', 'Target budget reflects 5% allowance (ceil(10.5) = 11)');

targetBox.value = '12345678';
targetBox.dispatchEvent(new Event('input', { bubbles: true }));
assertEqual(targetReadout.textContent, '8 / 11 · 3 left', 'Target readout updates live as target text is typed');

allowanceInput.value = '12';
allowanceInput.dispatchEvent(new Event('input', { bubbles: true }));
assertEqual(localStorage.getItem('algoloc.charAllowance.v2'), '12', 'typing custom integer 12 works and persists');
decBtn.click();
assertEqual(allowanceInput.value, '7', 'clicking - steps custom 12 down by 5 to 7');
decBtn.click();
assertEqual(allowanceInput.value, '2', 'clicking - steps 7 down by 5 to 2');
decBtn.click();
assertEqual(allowanceInput.value, '0', 'clicking - below 5 clamps cleanly to 0');
assertEqual(decBtn.disabled, true, 'minus button disables again at 0');

console.log(`\ncharCount: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
