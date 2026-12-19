// tests/shortcuts.test.js
import {
    defaultShortcutConfig,
    formatShortcut,
    formatFixedShortcut,
    shortcutEventMatches,
    detectShortcutConflicts,
    bindingFingerprint,
    mergeShortcutConfig,
    isGlobalShortcutEvent,
    isTextEditingChord,
    getShortcutsByCategory,
    bindingFromKeyboardEvent,
    bindingNeedsModifier,
    isAppleTouchDevice,
    isHandheldDevice
} from '../src/core/shortcutRegistry.js';

let passed = 0;
let failed = 0;
let total = 0;

function assert(condition, name) {
    total++;
    if (condition) {
        passed++;
    } else {
        failed++;
    }
    console.log(`  ${condition ? '✓' : '✗'} ${name}`);
}

function assertEqual(actual, expected, name) {
    assert(actual === expected, `${name} (expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)})`);
}

/** @param {Partial<KeyboardEvent>} props */
function fakeKeyEvent(props) {
    return {
        key: '',
        code: '',
        ctrlKey: false,
        metaKey: false,
        altKey: false,
        shiftKey: false,
        ...props
    };
}

console.log('\n── shortcuts.test.js ──\n');

console.log('defaultShortcutConfig');
assertEqual(Object.keys(defaultShortcutConfig).length, 25, '25 customizable actions');
assertEqual(
    formatShortcut(defaultShortcutConfig.toggleVoiceInput, { platform: 'win' }),
    'Alt + Shift + V',
    'voice toggle default on Windows'
);
assertEqual(
    formatShortcut(defaultShortcutConfig.toggleVoiceInput, { platform: 'mac' }),
    'Option + Shift + V',
    'voice toggle default on macOS'
);

console.log('\nformatShortcut');
assertEqual(
    formatShortcut(defaultShortcutConfig.validateAndNext, { platform: 'win' }),
    'Ctrl + Enter',
    'validate on Windows'
);
assertEqual(
    formatShortcut(defaultShortcutConfig.validateAndNext, { platform: 'mac' }),
    'Ctrl + Enter',
    'validate on macOS uses Ctrl label'
);
assertEqual(
    formatShortcut(defaultShortcutConfig.focusEditorFilter, { platform: 'mac' }),
    '⌘ + F',
    'find uses command on mac'
);
assertEqual(
    formatShortcut(defaultShortcutConfig.insertTMMatch1, { platform: 'win' }),
    'Ctrl + Alt + 1',
    'TM insert combo'
);
assertEqual(
    formatShortcut(defaultShortcutConfig.insertGlossaryTerm1, { platform: 'win' }),
    'Alt + Shift + 1',
    'glossary insert avoids Ctrl+digit Chrome clash'
);

console.log('\nformatFixedShortcut');
assertEqual(formatFixedShortcut('formatBold', { platform: 'mac' }), '⌘ + B', 'fixed bold mac');
assertEqual(formatFixedShortcut('formatBold', { platform: 'win' }), 'Ctrl + B', 'fixed bold win');

console.log('\nshortcutEventMatches');
assert(
    shortcutEventMatches(fakeKeyEvent({ key: 'Enter', ctrlKey: true }), defaultShortcutConfig.validateAndNext),
    'Ctrl+Enter matches validate'
);
assert(
    shortcutEventMatches(fakeKeyEvent({ key: 'f', metaKey: true }), defaultShortcutConfig.focusEditorFilter),
    'Cmd+F matches focus filter'
);
assert(
    !shortcutEventMatches(fakeKeyEvent({ key: 'Enter', metaKey: true }), defaultShortcutConfig.validateAndNext),
    'Cmd+Enter does not match validate'
);
assert(
    shortcutEventMatches(fakeKeyEvent({ key: 'S', ctrlKey: true, shiftKey: true }), defaultShortcutConfig.copyOriginal),
    'Ctrl+Shift+S matches copy source'
);
assert(
    shortcutEventMatches(fakeKeyEvent({ key: 'T', ctrlKey: true, shiftKey: true }), defaultShortcutConfig.focusTmGlossarySearch),
    'Ctrl+Shift+T matches TM/glossary search'
);
assert(
    shortcutEventMatches(fakeKeyEvent({ key: 'E', ctrlKey: true, shiftKey: true }), defaultShortcutConfig.addGlossaryTerm),
    'Ctrl+Shift+E matches add glossary term'
);
assert(
    !shortcutEventMatches(fakeKeyEvent({ key: 'E', metaKey: true, shiftKey: true }), defaultShortcutConfig.addGlossaryTerm),
    'Cmd+Shift+E does not match add glossary term (physical Ctrl on Mac)'
);
assert(
    !shortcutEventMatches(fakeKeyEvent({ key: 'S', metaKey: true, shiftKey: true }), defaultShortcutConfig.copyOriginal),
    'Cmd+Shift+S does not match copy source (physical Ctrl on Mac)'
);
assert(
    shortcutEventMatches(
        fakeKeyEvent({ key: 'Dead', code: 'KeyS', ctrlKey: true, shiftKey: true }),
        defaultShortcutConfig.copyOriginal
    ),
    'KeyS code matches copy source when event.key is unreliable'
);

console.log('\nisTextEditingChord / isGlobalShortcutEvent');
assert(isTextEditingChord(fakeKeyEvent({ key: 'c', ctrlKey: true })), 'Ctrl+C is text editing');
assert(isTextEditingChord(fakeKeyEvent({ key: 'c', metaKey: true })), 'Cmd+C is text editing');
assert(
    !isTextEditingChord(fakeKeyEvent({ key: 's', ctrlKey: true, shiftKey: true })),
    'Ctrl+Shift+S is not a plain save chord'
);
assert(!isGlobalShortcutEvent(fakeKeyEvent({ key: 'c', ctrlKey: true })), 'Ctrl+C blocked for global');
assert(
    isGlobalShortcutEvent(fakeKeyEvent({ key: 'S', ctrlKey: true, shiftKey: true })),
    'Ctrl+Shift+S allowed in filter input'
);
assert(isGlobalShortcutEvent(fakeKeyEvent({ key: 'Enter', ctrlKey: true })), 'Ctrl+Enter allowed in filter');
assert(!isGlobalShortcutEvent(fakeKeyEvent({ key: 'a' })), 'plain key blocked in filter');

console.log('\ndetectShortcutConflicts');
const conflictConfig = {
    ...defaultShortcutConfig,
    nextSegment: { ...defaultShortcutConfig.validateAndNext }
};
const conflicts = detectShortcutConflicts(conflictConfig);
assert(conflicts.length >= 1, 'detects duplicate bindings');
assert(conflicts[0].actions.includes('validateAndNext'), 'conflict lists validateAndNext');
assert(conflicts[0].actions.includes('nextSegment'), 'conflict lists nextSegment');

console.log('\nbindingFingerprint');
assertEqual(
    bindingFingerprint(defaultShortcutConfig.validateAndNext),
    bindingFingerprint({ ctrlKey: true, altKey: false, shiftKey: false, key: 'Enter' }),
    'fingerprint stable'
);

console.log('\nmergeShortcutConfig');
const merged = mergeShortcutConfig(JSON.stringify({ toggleSegmentNote: { ctrlKey: true, key: 'n' } }));
assert(merged.toggleSegmentComment?.key === 'n', 'migrates toggleSegmentNote');
assert(
    merged.focusEditorFilter.eitherModifier === true,
    'preserves eitherModifier for find'
);
const savedCopy = mergeShortcutConfig(JSON.stringify({
    copyOriginal: { ctrlKey: true, shiftKey: true, key: 'c' }
}));
assert(
    savedCopy.copyOriginal.key.toLowerCase() === 'c',
    'keeps saved copy binding until user resets defaults'
);

const legacyGlossary = mergeShortcutConfig(JSON.stringify({
    insertGlossaryTerm1: { ctrlKey: true, altKey: false, shiftKey: false, key: '1' },
    insertGlossaryTerm2: { ctrlKey: true, key: '9' }
}));
assertEqual(
    formatShortcut(legacyGlossary.insertGlossaryTerm1, { platform: 'win' }),
    'Alt + Shift + 1',
    'migrates legacy Ctrl+1 glossary default'
);
assertEqual(
    formatShortcut(legacyGlossary.insertGlossaryTerm2, { platform: 'win' }),
    'Ctrl + 9',
    'keeps custom glossary digit binding'
);

console.log('\ngetShortcutsByCategory');
const groups = getShortcutsByCategory();
assert(groups.some((g) => g.category === 'navigation'), 'has navigation group');
assert(groups.some((g) => g.category === 'tm_glossary'), 'has tm_glossary group');
assert(
    groups.find((g) => g.category === 'tm_glossary')?.actions.includes('addGlossaryTerm'),
    'tm_glossary group includes addGlossaryTerm'
);
assert(
    groups.find((g) => g.category === 'segment')?.actions.includes('toggleVoiceInput'),
    'segment group includes toggleVoiceInput'
);
assertEqual(detectShortcutConflicts(defaultShortcutConfig).length, 0, 'no conflicts in default shortcuts');

console.log('\nbindingFromKeyboardEvent');
assertEqual(
    bindingFromKeyboardEvent(fakeKeyEvent({ key: 'Control', ctrlKey: true })),
    null,
    'modifier-only returns null'
);
assertEqual(
    bindingFromKeyboardEvent(fakeKeyEvent({ key: 'r', ctrlKey: true, shiftKey: true }))?.key,
    'r',
    'captures letter key'
);

assertEqual(
    bindingFromKeyboardEvent(fakeKeyEvent({ key: 'Unidentified' })),
    null,
    'virtual keyboard key returns null'
);

console.log('\nbindingNeedsModifier');
assert(bindingNeedsModifier({ key: 'a' }), 'bare letter needs a modifier');
assert(bindingNeedsModifier({ key: 'Enter', shiftKey: true }), 'shift alone is not enough');
assert(!bindingNeedsModifier({ key: 'F2' }), 'function key is fine on its own');
assert(!bindingNeedsModifier({ key: 'a', altKey: true }), 'alt + letter is fine');

console.log('\nAltGr typing');
assert(
    !shortcutEventMatches(
        fakeKeyEvent({ key: '@', code: 'Digit2', ctrlKey: true, altKey: true }),
        defaultShortcutConfig.insertTMMatch2,
        { platform: 'win' }
    ),
    'AltGr+2 typing @ does not insert TM match 2'
);
assert(
    shortcutEventMatches(
        fakeKeyEvent({ key: '2', code: 'Digit2', ctrlKey: true, altKey: true }),
        defaultShortcutConfig.insertTMMatch2,
        { platform: 'win' }
    ),
    'Ctrl+Alt+2 still inserts TM match 2'
);

console.log('\nmergeShortcutConfig with bad input');
assertEqual(
    JSON.stringify(mergeShortcutConfig('{not json')),
    JSON.stringify(defaultShortcutConfig),
    'corrupt JSON falls back to defaults'
);
assertEqual(
    mergeShortcutConfig(JSON.stringify({ validateAndNext: null })).validateAndNext.key,
    'Enter',
    'entry without a key keeps the default'
);
assertEqual(
    formatShortcut(
        mergeShortcutConfig(JSON.stringify({ focusEditorFilter: { altKey: true, key: 'f' } })).focusEditorFilter,
        { platform: 'win' }
    ),
    'Alt + F',
    'keeps a custom filter shortcut on F'
);

console.log('\nplatform detection');
assert(isAppleTouchDevice({ platform: 'iPhone', maxTouchPoints: 5 }), 'iPhone is an Apple touch device');
assert(isAppleTouchDevice({ platform: 'MacIntel', maxTouchPoints: 5 }), 'iPad reporting MacIntel is an Apple touch device');
assert(!isAppleTouchDevice({ platform: 'MacIntel', maxTouchPoints: 0 }), 'Mac is not an Apple touch device');
assert(!isAppleTouchDevice({ platform: 'Win32', maxTouchPoints: 10 }), 'Windows touch laptop is not an Apple touch device');
assert(isHandheldDevice({ platform: 'Linux armv81', userAgent: 'Mozilla/5.0 (Linux; Android 14)' }), 'Android is handheld');
assert(!isHandheldDevice({ platform: 'Win32', maxTouchPoints: 10, userAgent: 'Mozilla/5.0 (Windows NT 10.0)' }), 'Windows touch laptop is not handheld');

console.log(`\n${passed}/${total} passed${failed ? `, ${failed} failed` : ''}\n`);
if (failed > 0) process.exit(1);
