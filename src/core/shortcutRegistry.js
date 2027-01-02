// src/core/shortcutRegistry.js
// Keyboard shortcut defaults, matching, formatting, and conflict detection.

/** @typedef {'navigation' | 'validation' | 'segment' | 'tm_glossary' | 'editor'} ShortcutCategory */

/** @typedef {{ ctrlKey?: boolean, metaKey?: boolean, altKey?: boolean, shiftKey?: boolean, key: string, eitherModifier?: boolean }} ShortcutBinding */

/** @typedef {{ category: ShortcutCategory, labelKey: string, customizable: boolean }} ShortcutMeta */

export const SHORTCUT_STORAGE_KEY = 'algoloc_shortcuts';
export const LEGACY_SHORTCUT_STORAGE_KEY = 'lvprojectShortcutConfig';

/** @type {Record<string, ShortcutBinding>} */
export const defaultShortcutConfig = {
    validateAndNext: { ctrlKey: true, altKey: false, shiftKey: false, key: 'Enter' },
    nextSegment: { ctrlKey: true, altKey: false, shiftKey: true, key: 'ArrowDown' },
    prevSegment: { ctrlKey: true, altKey: false, shiftKey: true, key: 'ArrowUp' },
    prevFile: { ctrlKey: false, altKey: true, shiftKey: true, key: 'ArrowUp' },
    nextFile: { ctrlKey: false, altKey: true, shiftKey: true, key: 'ArrowDown' },
    focusTmGlossarySearch: { ctrlKey: true, altKey: false, shiftKey: true, key: 'T' },
    addGlossaryTerm: { ctrlKey: true, altKey: false, shiftKey: true, key: 'E' },
    insertTMMatch1: { ctrlKey: true, altKey: true, shiftKey: false, key: '1' },
    insertTMMatch2: { ctrlKey: true, altKey: true, shiftKey: false, key: '2' },
    insertTMMatch3: { ctrlKey: true, altKey: true, shiftKey: false, key: '3' },
    insertTMMatch4: { ctrlKey: true, altKey: true, shiftKey: false, key: '4' },
    insertTMMatch5: { ctrlKey: true, altKey: true, shiftKey: false, key: '5' },
    insertGlossaryTerm1: { ctrlKey: false, altKey: true, shiftKey: true, key: '1' },
    insertGlossaryTerm2: { ctrlKey: false, altKey: true, shiftKey: true, key: '2' },
    insertGlossaryTerm3: { ctrlKey: false, altKey: true, shiftKey: true, key: '3' },
    insertGlossaryTerm4: { ctrlKey: false, altKey: true, shiftKey: true, key: '4' },
    insertGlossaryTerm5: { ctrlKey: false, altKey: true, shiftKey: true, key: '5' },
    copyOriginal: { ctrlKey: true, altKey: false, shiftKey: true, key: 'S' },
    propagateRepeats: { ctrlKey: true, altKey: false, shiftKey: true, key: 'R' },
    toggleSegmentComment: { ctrlKey: true, altKey: false, shiftKey: true, key: 'N' },
    addFeedback: { ctrlKey: true, altKey: false, shiftKey: true, key: 'F' },
    focusEditorFilter: { eitherModifier: true, altKey: false, shiftKey: false, key: 'f' },
    togglePreview: { ctrlKey: true, altKey: false, shiftKey: true, key: 'P' },
    aiTranslateSegment: { ctrlKey: true, altKey: false, shiftKey: true, key: 'A' },
    applyAiCandidate1: { ctrlKey: true, altKey: false, shiftKey: true, key: '1' },
    toggleVoiceInput: { ctrlKey: false, altKey: true, shiftKey: true, key: 'V' }
};

/** @type {Record<string, ShortcutMeta>} */
export const shortcutRegistry = {
    nextSegment: { category: 'navigation', labelKey: 'shortcut_next', customizable: true },
    prevSegment: { category: 'navigation', labelKey: 'shortcut_prev', customizable: true },
    prevFile: { category: 'navigation', labelKey: 'shortcut_prev_file', customizable: true },
    nextFile: { category: 'navigation', labelKey: 'shortcut_next_file', customizable: true },
    validateAndNext: { category: 'validation', labelKey: 'shortcut_validate', customizable: true },
    copyOriginal: { category: 'segment', labelKey: 'shortcut_copyOriginal', customizable: true },
    propagateRepeats: { category: 'segment', labelKey: 'shortcut_propagateRepeats', customizable: true },
    toggleSegmentComment: { category: 'segment', labelKey: 'shortcut_toggleSegmentComment', customizable: true },
    addFeedback: { category: 'segment', labelKey: 'shortcut_addFeedback', customizable: true },
    focusEditorFilter: { category: 'editor', labelKey: 'shortcut_focusEditorFilter', customizable: true },
    togglePreview: { category: 'editor', labelKey: 'shortcut_toggle_preview', customizable: true },
    aiTranslateSegment: { category: 'segment', labelKey: 'shortcut_ai_translate', customizable: true },
    applyAiCandidate1: { category: 'segment', labelKey: 'shortcut_ai_apply_1', customizable: true },
    toggleVoiceInput: { category: 'segment', labelKey: 'shortcut_voice_toggle', customizable: true },
    focusTmGlossarySearch: { category: 'tm_glossary', labelKey: 'shortcut_focusTmGlossarySearch', customizable: true },
    addGlossaryTerm: { category: 'tm_glossary', labelKey: 'shortcut_addGlossaryTerm', customizable: true },
    insertTMMatch1: { category: 'tm_glossary', labelKey: 'shortcut_tm_insert_1', customizable: true },
    insertTMMatch2: { category: 'tm_glossary', labelKey: 'shortcut_tm_insert_2', customizable: true },
    insertTMMatch3: { category: 'tm_glossary', labelKey: 'shortcut_tm_insert_3', customizable: true },
    insertTMMatch4: { category: 'tm_glossary', labelKey: 'shortcut_tm_insert_4', customizable: true },
    insertTMMatch5: { category: 'tm_glossary', labelKey: 'shortcut_tm_insert_5', customizable: true },
    insertGlossaryTerm1: { category: 'tm_glossary', labelKey: 'shortcut_glossary_insert_1', customizable: true },
    insertGlossaryTerm2: { category: 'tm_glossary', labelKey: 'shortcut_glossary_insert_2', customizable: true },
    insertGlossaryTerm3: { category: 'tm_glossary', labelKey: 'shortcut_glossary_insert_3', customizable: true },
    insertGlossaryTerm4: { category: 'tm_glossary', labelKey: 'shortcut_glossary_insert_4', customizable: true },
    insertGlossaryTerm5: { category: 'tm_glossary', labelKey: 'shortcut_glossary_insert_5', customizable: true }
};

/** Fixed shortcuts shown in the reference section (not customizable). */
export const fixedShortcutReference = [
    { labelKey: 'shortcut_ref_bold', bindingKey: 'formatBold' },
    { labelKey: 'shortcut_ref_italic', bindingKey: 'formatItalic' },
    { labelKey: 'shortcut_ref_underline', bindingKey: 'formatUnderline' },
    { labelKey: 'shortcut_ref_select_all', bindingKey: 'selectAll' },
    { labelKey: 'shortcut_ref_filter_tab', bindingKey: 'filterTab' },
    { labelKey: 'shortcut_ref_insert_next_tag', bindingKey: 'insertNextTag' },
    { labelKey: 'shortcut_ref_move_tag_left', bindingKey: 'moveTagLeft' },
    { labelKey: 'shortcut_ref_move_tag_right', bindingKey: 'moveTagRight' },
    { labelKey: 'shortcut_ref_undo', bindingKey: 'segmentUndo' },
    { labelKey: 'shortcut_ref_redo', bindingKey: 'segmentRedo' }
];

/** @type {Record<string, string>} Section title keys per category. */
export const shortcutSectionKeys = {
    navigation: 'shortcuts_section_navigation',
    validation: 'shortcuts_section_validation',
    segment: 'shortcuts_section_segment',
    tm_glossary: 'shortcuts_section_tm_glossary',
    editor: 'shortcuts_section_editor'
};

/** Category display order in the shortcuts panel. */
export const shortcutCategoryOrder = ['navigation', 'validation', 'segment', 'tm_glossary', 'editor'];

const MODIFIER_KEYS = new Set(['Control', 'Alt', 'Shift', 'Meta', 'AltGraph']);
const UNUSABLE_KEYS = new Set(['Unidentified', 'Process', 'Dead']);
const TEXT_EDIT_KEYS = new Set(['c', 'v', 'x', 'z', 'a']);

/**
 * @param {string} [platform]
 * @returns {boolean}
 */
export function isMacPlatform(platform) {
    if (platform) return platform === 'mac';
    return typeof navigator !== 'undefined' && /Mac|iPhone|iPad|iPod/i.test(navigator.platform);
}

/**
 * iPhone, iPod and iPad. Safari on iPad reports "MacIntel", so touch points tell it apart from a Mac.
 * @param {{ platform?: string, maxTouchPoints?: number }} [nav]
 * @returns {boolean}
 */
export function isAppleTouchDevice(nav = typeof navigator !== 'undefined' ? navigator : undefined) {
    if (!nav) return false;
    if (/iPhone|iPad|iPod/i.test(nav.platform || '')) return true;
    return /Mac/i.test(nav.platform || '') && (nav.maxTouchPoints || 0) > 1;
}

/**
 * Phones and tablets, where desktop-only steps (terminal, local apps) do not apply.
 * @param {{ platform?: string, maxTouchPoints?: number, userAgent?: string }} [nav]
 * @returns {boolean}
 */
export function isHandheldDevice(nav = typeof navigator !== 'undefined' ? navigator : undefined) {
    if (!nav) return false;
    return isAppleTouchDevice(nav) || /Android/i.test(nav.userAgent || '');
}

/**
 * Resolves the locale key for a shortcut action label.
 * @param {string} action
 * @returns {string}
 */
export function getShortcutLabelKey(action) {
    if (shortcutRegistry[action]?.labelKey) return shortcutRegistry[action].labelKey;
    if (action.startsWith('insertTMMatch')) return `shortcut_tm_insert_${action.slice(-1)}`;
    if (action.startsWith('insertGlossaryTerm')) return `shortcut_glossary_insert_${action.slice(-1)}`;
    if (action.startsWith('applyAiCandidate')) return `shortcut_ai_apply_${action.slice(-1)}`;
    return `shortcut_${action}`;
}

/**
 * Normalizes a key name for storage and comparison.
 * @param {string} key
 * @returns {string}
 */
export function normalizeShortcutKey(key) {
    if (!key) return '';
    if (key.length === 1) return key.toLowerCase();
    return key;
}

/**
 * Builds a stable string key for conflict detection.
 * @param {ShortcutBinding} config
 * @returns {string}
 */
export function bindingFingerprint(config) {
    return JSON.stringify({
        ctrlKey: !!config.ctrlKey,
        metaKey: !!config.metaKey,
        altKey: !!config.altKey,
        shiftKey: !!config.shiftKey,
        eitherModifier: !!config.eitherModifier,
        key: normalizeShortcutKey(config.key)
    });
}

/**
 * Formats a shortcut binding for display.
 * @param {ShortcutBinding} config
 * @param {{ platform?: string }} [options]
 * @returns {string}
 */
export function formatShortcut(config, { platform } = {}) {
    if (!config?.key) return '';
    const mac = isMacPlatform(platform);
    const parts = [];

    if (config.eitherModifier) {
        parts.push(mac ? '⌘' : 'Ctrl');
    } else {
        if (config.metaKey) parts.push('⌘');
        if (config.ctrlKey) parts.push('Ctrl');
    }

    if (config.altKey) parts.push(mac ? 'Option' : 'Alt');
    if (config.shiftKey) parts.push('Shift');

    let key = config.key;
    if (key === 'ArrowUp') key = '↑';
    else if (key === 'ArrowDown') key = '↓';
    else if (key === 'ArrowLeft') key = '←';
    else if (key === 'ArrowRight') key = '→';
    else if (key === 'Enter') key = 'Enter';
    else if (key.length === 1) key = key.toUpperCase();

    parts.push(key);
    return parts.join(' + ');
}

/**
 * Formats a fixed reference shortcut (browser-native modifier pattern).
 * @param {string} bindingKey
 * @param {{ platform?: string }} [options]
 * @returns {string}
 */
export function formatFixedShortcut(bindingKey, { platform } = {}) {
    const mac = isMacPlatform(platform);
    const mod = mac ? '⌘' : 'Ctrl';
    const alt = mac ? 'Option' : 'Alt';

    switch (bindingKey) {
        case 'formatBold': return `${mod} + B`;
        case 'formatItalic': return `${mod} + I`;
        case 'formatUnderline': return `${mod} + U`;
        case 'selectAll': return `${mod} + A`;
        case 'filterTab': return 'Tab';
        case 'insertNextTag': return `${mod} + ${alt} + T`;
        case 'moveTagLeft': return `${mod} + ${alt} + ←`;
        case 'moveTagRight': return `${mod} + ${alt} + →`;
        case 'segmentUndo': return `${mod} + Z`;
        case 'segmentRedo': return mac ? `${mod} + Shift + Z` : 'Ctrl + Y';
        default: return '';
    }
}

/**
 * @param {KeyboardEvent|ShortcutBinding} event
 * @param {ShortcutBinding} config
 * @param {{ platform?: string }} [options]
 * @returns {boolean}
 */
export function shortcutEventMatches(event, config, { platform } = {}) {
    if (!config?.key) return false;

    if (isAltGraphText(event, platform)) return false;

    const configKey = normalizeShortcutKey(config.key);
    const eventKey = normalizeShortcutKey(event.key);
    const codeKey = eventCodeToKey(event.code);
    if (eventKey !== configKey && codeKey !== configKey) return false;
    if (event.altKey !== !!config.altKey || event.shiftKey !== !!config.shiftKey) return false;

    if (config.eitherModifier) {
        return event.ctrlKey || event.metaKey;
    }

    return event.ctrlKey === !!config.ctrlKey && event.metaKey === !!config.metaKey;
}

/**
 * True when Ctrl+Alt is really AltGr typing a character (@, #, €) on Windows and Linux layouts.
 * @param {KeyboardEvent|ShortcutBinding} event
 * @param {string} [platform]
 * @returns {boolean}
 */
function isAltGraphText(event, platform) {
    if (typeof event.getModifierState === 'function' && event.getModifierState('AltGraph')) return true;
    if (!event.ctrlKey || !event.altKey || isMacPlatform(platform)) return false;
    if (typeof event.key !== 'string' || event.key.length !== 1) return false;

    const codeKey = eventCodeToKey(event.code);
    return codeKey !== '' && codeKey !== normalizeShortcutKey(event.key);
}

/**
 * Maps KeyboardEvent.code to a normalized binding key when event.key is unreliable.
 * @param {string} code
 * @returns {string}
 */
function eventCodeToKey(code) {
    if (!code) return '';
    if (code.startsWith('Key') && code.length === 4) return code.slice(3).toLowerCase();
    if (code.startsWith('Digit') && code.length === 6) return code.slice(5);
    if (code === 'ArrowUp') return 'ArrowUp';
    if (code === 'ArrowDown') return 'ArrowDown';
    if (code === 'ArrowLeft') return 'ArrowLeft';
    if (code === 'ArrowRight') return 'ArrowRight';
    if (code === 'Enter') return 'Enter';
    return '';
}

/**
 * True when the event is a plain text-editing chord browsers should keep.
 * @param {KeyboardEvent} event
 * @returns {boolean}
 */
export function isTextEditingChord(event) {
    const hasPrimaryMod = event.ctrlKey || event.metaKey;
    if (!hasPrimaryMod || event.altKey || event.shiftKey) return false;
    return TEXT_EDIT_KEYS.has(normalizeShortcutKey(event.key));
}

/**
 * Whether a global AlgoLoc shortcut may fire while focus is in a filter/replace input.
 * @param {KeyboardEvent} event
 * @returns {boolean}
 */
export function isGlobalShortcutEvent(event) {
    if (isTextEditingChord(event)) return false;
    if (event.ctrlKey || event.altKey || event.metaKey) return true;
    return false;
}

/**
 * Converts a keyboard event into a storable binding (modifiers + key).
 * @param {KeyboardEvent} event
 * @returns {ShortcutBinding|null}
 */
export function bindingFromKeyboardEvent(event) {
    if (!event.key || MODIFIER_KEYS.has(event.key) || UNUSABLE_KEYS.has(event.key)) return null;

    return {
        ctrlKey: event.ctrlKey,
        metaKey: event.metaKey,
        altKey: event.altKey,
        shiftKey: event.shiftKey,
        key: event.key.length === 1 ? event.key.toLowerCase() : event.key
    };
}

/**
 * A key on its own would fire while typing, so only function keys may skip the modifier.
 * @param {ShortcutBinding} binding
 * @returns {boolean}
 */
export function bindingNeedsModifier(binding) {
    if (binding.ctrlKey || binding.metaKey || binding.altKey || binding.eitherModifier) return false;
    return !/^F\d{1,2}$/.test(binding.key);
}

/**
 * @param {ShortcutBinding} binding
 * @returns {boolean}
 */
export function usesCommandKeyOnCatAction(binding) {
    return !!binding.metaKey && !binding.eitherModifier;
}

/**
 * Finds duplicate bindings in a shortcut config map.
 * @param {Record<string, ShortcutBinding>} config
 * @returns {Array<{ fingerprint: string, actions: string[] }>}
 */
export function detectShortcutConflicts(config) {
    /** @type {Map<string, string[]>} */
    const map = new Map();

    Object.entries(config).forEach(([action, binding]) => {
        const fp = bindingFingerprint(binding);
        const list = map.get(fp) || [];
        list.push(action);
        map.set(fp, list);
    });

    return [...map.entries()]
        .filter(([, actions]) => actions.length > 1)
        .map(([fingerprint, actions]) => ({ fingerprint, actions }));
}

/**
 * True when a glossary insert binding is the pre-workshop Ctrl+1–5 default
 * that clashed with Chrome tab switching on Windows/Linux.
 * @param {ShortcutBinding} binding
 * @returns {boolean}
 */
function isLegacyGlossaryDigitBinding(binding) {
    if (!binding) return false;
    const key = normalizeShortcutKey(binding.key);
    if (!/^[1-5]$/.test(key)) return false;
    return !!binding.ctrlKey && !binding.metaKey && !binding.altKey && !binding.shiftKey;
}

/**
 * Merges saved config with defaults and applies migrations.
 * @param {string|null} savedJson
 * @returns {Record<string, ShortcutBinding>}
 */
export function mergeShortcutConfig(savedJson) {
    const finalConfig = { ...defaultShortcutConfig };

    if (!savedJson) return finalConfig;

    let savedConfig;
    try {
        savedConfig = JSON.parse(savedJson);
    } catch {
        return finalConfig;
    }
    if (!savedConfig || typeof savedConfig !== 'object') return finalConfig;

    if (savedConfig.toggleSegmentNote && !savedConfig.toggleSegmentComment) {
        savedConfig.toggleSegmentComment = savedConfig.toggleSegmentNote;
    }

    Object.keys(savedConfig).forEach((action) => {
        const binding = savedConfig[action];
        if (Object.prototype.hasOwnProperty.call(defaultShortcutConfig, action) && typeof binding?.key === 'string') {
            finalConfig[action] = binding;
        }
    });

    const filterBinding = finalConfig.focusEditorFilter;
    if (filterBinding.key.toLowerCase() === 'f' && !filterBinding.altKey && !filterBinding.shiftKey) {
        finalConfig.focusEditorFilter = { ...defaultShortcutConfig.focusEditorFilter };
    }

    // Migrate only the old Ctrl+1–5 glossary defaults (leave custom bindings alone).
    for (let i = 1; i <= 5; i++) {
        const action = `insertGlossaryTerm${i}`;
        if (isLegacyGlossaryDigitBinding(finalConfig[action])) {
            finalConfig[action] = { ...defaultShortcutConfig[action] };
        }
    }

    return finalConfig;
}

/**
 * Returns customizable actions grouped by category in display order.
 * @returns {Array<{ category: ShortcutCategory, actions: string[] }>}
 */
export function getShortcutsByCategory() {
    /** @type {Record<ShortcutCategory, string[]>} */
    const groups = {
        navigation: [],
        validation: [],
        segment: [],
        tm_glossary: [],
        editor: []
    };

    Object.keys(defaultShortcutConfig).forEach((action) => {
        const meta = shortcutRegistry[action];
        const category = meta?.category || 'editor';
        groups[category].push(action);
    });

    return shortcutCategoryOrder
        .filter((category) => groups[category].length > 0)
        .map((category) => ({ category, actions: groups[category] }));
}
