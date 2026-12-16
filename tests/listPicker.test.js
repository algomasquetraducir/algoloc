// tests/listPicker.test.js
// Branded list picker: .value, change events, option refresh, select replacement.

import { JSDOM } from 'jsdom';

const dom = new JSDOM('<!DOCTYPE html><html><body></body></html>', { url: 'https://algoloc.test/' });
global.window = dom.window;
global.document = dom.window.document;
global.HTMLElement = dom.window.HTMLElement;
global.Event = dom.window.Event;

const {
    createListPicker,
    setListPickerOptions,
    replaceSelectWithListPicker,
    getListPickerRoot
} = await import('../src/ui/listPicker.js');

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

console.log('\n── listPicker.test.js ──\n');

{
    const picker = createListPicker({
        id: 'test-picker',
        value: 'b',
        options: [
            { value: 'a', label: 'Alpha' },
            { value: 'b', label: 'Beta' },
            { value: 'c', label: 'Gamma' }
        ]
    });
    document.body.appendChild(picker);

    const trigger = document.getElementById('test-picker');
    assertEqual(picker.value, 'b', 'root .value matches initial option');
    assertEqual(trigger?.value, 'b', 'trigger .value matches (getElementById)');
    assertEqual(picker.querySelector('.list-picker-label')?.textContent, 'Beta', 'closed label shows selected option');

    picker.value = 'c';
    assertEqual(trigger?.value, 'c', 'setting root.value updates trigger.value');
    assertEqual(picker.querySelector('.list-picker-label')?.textContent, 'Gamma', 'setting .value updates closed label');

    trigger.value = 'a';
    assertEqual(picker.value, 'a', 'setting trigger.value updates root.value');

    picker.remove();
}

{
    const picker = createListPicker({
        id: 'change-picker',
        value: 'one',
        options: [
            { value: 'one', label: 'One' },
            { value: 'two', label: 'Two' }
        ]
    });
    document.body.appendChild(picker);
    const trigger = document.getElementById('change-picker');
    let changes = 0;
    trigger.addEventListener('change', () => {
        changes += 1;
    });

    picker.value = 'two';
    assertEqual(changes, 0, 'programmatic .value does not fire change');

    picker.querySelector('.list-picker-option[data-value="two"]')?.click();
    assertEqual(changes, 0, 'clicking the already-selected option does not fire change');

    picker.querySelector('.list-picker-option[data-value="one"]')?.click();
    assertEqual(changes, 1, 'clicking a different option fires change on the trigger');
    assertEqual(trigger.value, 'one', 'change listener can read trigger.value');

    picker.remove();
}

{
    const picker = createListPicker({
        id: 'opts-picker',
        value: 'all',
        options: [
            { value: 'all', label: 'All' },
            { value: 'empty', label: 'Empty' }
        ]
    });
    document.body.appendChild(picker);

    setListPickerOptions(picker, [
        { value: 'all', label: 'All' },
        { value: 'empty', label: 'Empty' },
        { value: 'qa_issues', label: 'QA issues' }
    ]);
    assertEqual(picker.querySelectorAll('.list-picker-option').length, 3, 'setListPickerOptions adds options');
    assertEqual(picker.value, 'all', 'current value kept when still present');

    picker.value = 'qa_issues';
    setListPickerOptions(picker, [
        { value: 'all', label: 'All' },
        { value: 'empty', label: 'Empty' }
    ]);
    assertEqual(picker.value, 'all', 'removed value falls back to first option');
    assertEqual(picker.querySelectorAll('.list-picker-option').length, 2, 'removed option is gone');

    picker.remove();
}

{
    const picker = createListPicker({
        id: 'open-below-picker',
        value: 'noun',
        options: [
            { value: 'noun', label: 'noun' },
            { value: 'verb', label: 'verb' }
        ]
    });
    document.body.appendChild(picker);
    const trigger = picker.querySelector('.list-picker-trigger');
    const list = picker.querySelector('.list-picker-list');
    trigger.click();
    assert(picker.classList.contains('is-open'), 'clicking the trigger opens the picker');
    assertEqual(list?.style.position, 'absolute', 'open menu is positioned against the trigger, not the viewport');
    assert(Boolean(list?.style.top.includes('100%')), 'open menu sits below the trigger');
    trigger.click();
    picker.remove();
}

{
    const select = document.createElement('select');
    select.id = 'host-select';
    select.setAttribute('data-i18n-aria-label', 'workspace_lang_selector_aria');
    select.innerHTML = `
        <option value="en" data-i18n="workspace_lang_en">English</option>
        <option value="es" data-i18n="workspace_lang_es">Español</option>
    `;
    document.body.appendChild(select);
    select.value = 'es';

    const picker = replaceSelectWithListPicker(select, { className: 'list-picker--header' });
    assert(Boolean(picker?.classList.contains('list-picker--header')), 'replaceSelectWithListPicker returns picker root');
    assertEqual(document.getElementById('host-select')?.value, 'es', 'replaced control keeps id and value');
    assertEqual(getListPickerRoot(document.getElementById('host-select')), picker, 'getListPickerRoot finds root from trigger');
    assertEqual(
        picker.querySelector('.list-picker-option[data-value="en"]')?.dataset.i18n,
        'workspace_lang_en',
        'option data-i18n is preserved as labelKey'
    );
    assertEqual(
        document.getElementById('host-select')?.getAttribute('data-i18n-aria-label'),
        'workspace_lang_selector_aria',
        'aria-label i18n attribute is copied to the trigger'
    );

    const again = replaceSelectWithListPicker(document.getElementById('host-select'));
    assertEqual(again, picker, 'replacing an already-mounted picker is a no-op');

    picker.remove();
}

console.log(`\nlistPicker: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
