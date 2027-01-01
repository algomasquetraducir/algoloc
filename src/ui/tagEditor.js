// src/ui/tagEditor.js
// Tag editor interactions: smart clipboard, drag/drop, format toolbar, source-tag insert.

import { getState, pushToUndoStack } from '../core/state.js';
import { t } from '../core/i18n.js';
import { getEditorRenderOptions } from '../core/tagDisplayPrefs.js';
import { formatFixedShortcut } from '../core/shortcutRegistry.js';
import { describeInlineToken } from '../core/tags/tagA11y.js';
import {
    INLINE_CLIPBOARD_MIME,
    containsInlineTokens,
    getEditorTagProfile,
    renderInlineTokens,
    extractPlainTextFromElement,
    extractTags,
    insertCanonicalAtSelection,
    getSelectedCanonicalText,
    caretAfterClosingTagInsert,
    applyFormatWrap,
    rerenderSegmentRowTags,
    getUniformOuterFormat,
    hasEmptyFormatSeed,
    placeCaretBetweenChips,
    getChipCanonicalOffset,
    snapCanonicalOffsetFromPoint,
    stepCanonicalOffsetVertical,
    getCanonicalSelectionOffsets,
    getCanonicalOffsetAtBoundary,
    getCanonicalOffsetClientRect,
    moveCanonicalToken,
    sanitizeGhostFormatTags,
    setCanonicalCaretOffset,
    setCanonicalSelectionRange,
    setCanonicalSelectionAnchorFocus,
    updateChipSelectionVisual,
    clearChipSelectionVisual,
    advanceCanonicalOffset,
    advanceCanonicalWordOffset
} from '../core/inlineTokens.js';
import { recordSegmentEdit } from '../core/segmentUndo.js';
import { getEntryIndexForBlockId } from '../core/projectStore.js';
import { eventTargetElement } from '../core/utils/dom.js';
import { wordRangeAtOffset } from '../core/utils/text.js';
import { showPrompt } from '../core/fileManager.js';

/**
 * Render options for source column chips (short Traduversia tooltip + aria).
 * @returns {{ showSpaces: boolean, chipAriaLabel: string, buildChipAriaLabel: (token: string, classified: import('../core/tags/tagProfiles.js').ClassifiedToken) => string, chipTitle: string }}
 */
export function getSourceEditorRenderOptions() {
    const insertShortcut = formatFixedShortcut('insertNextTag');
    return {
        ...getEditorRenderOptions(),
        chipAriaLabel: t('editor_tag_chip_source_aria'),
        buildChipAriaLabel: (token, classified) => describeInlineToken(token, classified, t),
        chipTitle: t('editor_tag_chip_source_title', { shortcut: insertShortcut })
    };
}

/**
 * Render options for target editors (accessibility hint for editable tag chips).
 * @returns {{ showSpaces: boolean, chipAriaLabel: string, buildChipAriaLabel: (token: string, classified: import('../core/tags/tagProfiles.js').ClassifiedToken) => string }}
 */
export function getTargetEditorRenderOptions() {
    return {
        ...getEditorRenderOptions(),
        chipAriaLabel: t('editor_tag_chip_edit_aria'),
        buildChipAriaLabel: (token, classified) => describeInlineToken(token, classified, t)
    };
}

/**
 * Letter match that survives macOS Option remapping (event.key → †, etc.).
 * @param {KeyboardEvent} event
 * @param {string} letter
 * @returns {boolean}
 */
function eventMatchesLetter(event, letter) {
    const want = String(letter || '').toLowerCase();
    if (!want || want.length !== 1) return false;
    if (String(event.key || '').toLowerCase() === want) return true;
    return event.code === `Key${want.toUpperCase()}`;
}

/**
 * Arrow match that prefers event.code when Option changes event.key.
 * @param {KeyboardEvent} event
 * @param {'ArrowLeft'|'ArrowRight'|'ArrowUp'|'ArrowDown'} arrow
 * @returns {boolean}
 */
function eventMatchesArrow(event, arrow) {
    return event.key === arrow || event.code === arrow;
}

/** @type {boolean} */
let tagEditorEventsBound = false;

/**
 * @typedef {object} TagDragState
 * @property {'move'|'copy'} mode
 * @property {string} token
 * @property {HTMLElement|null} sourceBox
 * @property {number} sourceOffset
 * @property {HTMLElement|null} chip
 */

/** @type {TagDragState|null} */
let tagDragState = null;

/** @type {number|null} */
let tagDropOffset = null;

/** @type {HTMLElement|null} */
let tagDropTargetBox = null;

/** @type {HTMLElement|null} */
let tagDropCaret = null;

/** @type {HTMLElement|null} */
let tagDragGhost = null;

/**
 * Pinned canonical selection range (survives DOM selection collapse after mouseup).
 * @type {{ box: HTMLElement, anchor: number, focus: number }|null}
 */
let activeCanonicalSelection = null;

/** Last known caret/selection offset per target editor (fallback if blurred before a source-chip click). */
/** @type {WeakMap<HTMLElement, { start: number, end: number }>} */
const lastTargetCaret = new WeakMap();

/** Target box currently leaving focus via Tab (prevents Chromium's selection reset from clobbering lastTargetCaret). */
/** @type {HTMLElement|null} */
let lastTabBlurTarget = null;

/**
 * True when `targetBox` (or a descendant inside it) currently holds DOM focus.
 * @param {HTMLElement|null|undefined} targetBox
 * @returns {boolean}
 */
function isTargetFocused(targetBox) {
    return Boolean(
        targetBox
        && (document.activeElement === targetBox || targetBox.contains(document.activeElement))
    );
}

/**
 * Remembers the current caret/selection inside `targetBox` before blur or a source-chip click.
 * Only reads live `window.getSelection()` while `targetBox` owns focus so a stale reset
 * selection (e.g. after Tab blur / innerHTML refresh) never clobbers the saved offset.
 * @param {HTMLElement|null|undefined} targetBox
 * @param {import('../core/tags/tagProfiles.js').TagProfile} profile
 */
function rememberTargetCaret(targetBox, profile) {
    if (!targetBox) return;
    if (activeCanonicalSelection?.box === targetBox) {
        lastTargetCaret.set(targetBox, {
            start: Math.min(activeCanonicalSelection.anchor, activeCanonicalSelection.focus),
            end: Math.max(activeCanonicalSelection.anchor, activeCanonicalSelection.focus)
        });
        return;
    }
    if (!isTargetFocused(targetBox)) return;
    const sel = window.getSelection();
    if (sel?.rangeCount && targetBox.contains(sel.anchorNode)) {
        lastTargetCaret.set(targetBox, getCanonicalSelectionOffsets(targetBox, profile));
    }
}

/**
 * Focuses a target box without scrolling before setting a canonical caret/selection.
 * @param {HTMLElement} targetBox
 */
function focusTargetWithoutScroll(targetBox) {
    if (!targetBox || document.activeElement === targetBox) return;
    try {
        targetBox.focus({ preventScroll: true });
    } catch {
        targetBox.focus();
    }
}

/** Minimum pointer movement before a chip drag starts (allows text selection). */
const TAG_DRAG_THRESHOLD_PX = 5;

/** Minimum movement before custom text selection replaces native selection. */
const TEXT_SELECT_THRESHOLD_PX = 2;

/**
 * @typedef {object} PointerTagDrag
 * @property {HTMLElement} chip
 * @property {string} token
 * @property {'move'|'copy'} mode
 * @property {HTMLElement|null} sourceBox
 * @property {number} sourceOffset
 * @property {number} startX
 * @property {number} startY
 * @property {boolean} active
 */

/** @type {PointerTagDrag|null} */
let pointerTagDrag = null;

/**
 * @typedef {object} TextSelectState
 * @property {HTMLElement} box
 * @property {number} anchorOffset
 * @property {number} startX
 * @property {number} startY
 * @property {boolean} moved
 * @property {boolean} [shiftExtend]
 * @property {number} [focusOffset]
 * @property {number} [rangeStart]
 * @property {number} [rangeEnd]
 */

/** @type {TextSelectState|null} */
let textSelectState = null;

/** Maps keyboard keys to Office/HTML format tag names. */
const FORMAT_SHORTCUT_TAGS = {
    b: 'b',
    i: 'i',
    u: 'u'
};

/** Browser beforeinput types that apply WYSIWYG formatting instead of tag chips. */
const BLOCKED_FORMAT_INPUT_TYPES = new Set([
    'formatBold',
    'formatItalic',
    'formatUnderline',
    'formatStrikeThrough',
    'formatSuperscript',
    'formatSubscript'
]);

/**
 * Resolves exact source tag literal for re-insert (XLIFF source-tag table).
 * @param {HTMLElement} row
 * @param {string} token
 * @returns {string}
 */
function resolveSourceTagLiteral(row, token) {
    const blockId = Number(row.dataset.blockId);
    const entryIndex = getEntryIndexForBlockId(getState('documentBlocks'), blockId);
    const block = entryIndex >= 0 ? getState('documentBlocks')[entryIndex] : null;
    const table = block?.xliffSourceTagTable;

    if (!table) return token;

    const tagIdMatch = token.match(/\bid="([^"]+)"/);
    const tagId = tagIdMatch?.[1];
    if (!tagId || !table[tagId]) return token;

    const entry = table[tagId];
    if (entry.selfClosing) return entry.selfClosing;
    if (/^<\//.test(token) && entry.close) return entry.close;
    if (entry.open && !/^<\//.test(token)) return entry.open;
    return token;
}

/**
 * Updates format toolbar visibility for the active segment row.
 */
export function refreshFormatToolbarVisibility() {
    const profile = getEditorTagProfile();
    const showFormat = profile.supportsFormatting;

    document.querySelectorAll('[data-format-toolbar]').forEach((toolbar) => {
        toolbar.classList.toggle('is-hidden', !showFormat);
    });
}

/**
 * Clears format-toolbar pressed styling (implicit seeding must not highlight buttons).
 * @param {HTMLElement|null} [_row]
 */
export function refreshFormatToolbarActiveState(_row) {
    document.querySelectorAll('[data-format-tag].is-active').forEach((btn) => {
        btn.classList.remove('is-active');
    });
}

/**
 * Moves caret between seeded format chips after focus/click (deferred so click position does not win).
 * @param {HTMLElement} row
 * @param {HTMLElement} box
 */
function scheduleCaretInEmptyFormatSeed(row, box) {
    if (!box || !row) return;

    const profile = getEditorTagProfile();
    const uniform = row.dataset.implicitFormat || '';
    if (!uniform) return;

    const hasContent = extractPlainTextFromElement(box, profile).trim().length > 0;
    if (hasContent) return;
    if (!hasEmptyFormatSeed(box, uniform, profile)) return;

    queueMicrotask(() => {
        if (!box.isConnected) return;
        placeCaretBetweenChips(box);
        requestAnimationFrame(() => {
            if (!box.isConnected) return;
            placeCaretBetweenChips(box);
        });
    });
}

/**
 * Seeds empty tag pair chips when source has uniform outer formatting.
 * @param {HTMLElement} row
 * @param {HTMLElement} [targetBox]
 */
export function seedFormatTagsOnFocus(row, targetBox) {
    const profile = getEditorTagProfile();
    const sourcePlain = row.dataset.sourcePlain || '';
    const box = targetBox || row.querySelector('.text-box.target-editor');
    const hasContent = box ? extractPlainTextFromElement(box, profile).trim().length > 0 : false;
    const uniform = !hasContent ? getUniformOuterFormat(sourcePlain, profile) : null;

    if (uniform) {
        row.dataset.implicitFormat = uniform;
        const alreadySeeded = hasEmptyFormatSeed(box, uniform, profile);
        if (box && !hasContent && !alreadySeeded) {
            const seed = `<${uniform}></${uniform}>`;
            box.innerHTML = renderInlineTokens(seed, profile, getTargetEditorRenderOptions());
        }
        scheduleCaretInEmptyFormatSeed(row, box);
    } else {
        delete row.dataset.implicitFormat;
    }
}

/** @deprecated Use seedFormatTagsOnFocus */
export const syncImplicitFormatFromSource = seedFormatTagsOnFocus;

/**
 * Re-renders all segment rows after display preferences change.
 */
export function rerenderAllSegmentTags() {
    const profile = getEditorTagProfile();

    document.querySelectorAll('#editor-container .segment-row').forEach((row) => {
        rerenderSegmentRowTags(row, profile, {
            sourceOptions: getSourceEditorRenderOptions(),
            targetOptions: getTargetEditorRenderOptions()
        });
    });

    import('./editor.js')
        .then((mod) => mod.refreshEditorRenderContext?.())
        .catch(() => {});
}

/**
 * Inserts a tag literal into the active target at the selection.
 * @param {HTMLElement} row
 * @param {HTMLElement} targetBox
 * @param {string} token
 * @param {number} [dropOffset]
 */
function insertTagIntoTarget(row, targetBox, token, dropOffset) {
    const profile = getEditorTagProfile();
    const literal = resolveSourceTagLiteral(row, token);
    const renderOptions = getTargetEditorRenderOptions();

    if (typeof dropOffset !== 'number') {
        syncPinnedSelectionToDom(targetBox, profile);
    }

    let merged;
    let insertAt;
    if (typeof dropOffset === 'number') {
        const plain = extractPlainTextFromElement(targetBox, profile);
        insertAt = Math.max(0, Math.min(dropOffset, plain.length));
        merged = `${plain.slice(0, insertAt)}${literal}${plain.slice(insertAt)}`;
        targetBox.innerHTML = renderInlineTokens(merged, profile, renderOptions);
    } else {
        const offsets = getCanonicalSelectionOffsets(targetBox, profile);
        insertAt = Math.min(offsets.start, offsets.end);
        merged = insertCanonicalAtSelection(targetBox, literal, profile, {
            ...renderOptions,
            keepEmptyFormatPairs: true
        });
    }
    focusTargetWithoutScroll(targetBox);
    const nextCaret = caretAfterClosingTagInsert(merged, insertAt, literal, profile);
    setCanonicalCaretOffset(targetBox, nextCaret, profile);
    lastTargetCaret.set(targetBox, { start: nextCaret, end: nextCaret });

    recordSegmentEdit(targetBox, merged);
    row.dataset.targetPlain = merged;
    releasePinnedTargetSelection(targetBox);
    import('./editor.js').then((module) => {
        module.refreshRowCharCount(row);
        module.scheduleSilentSaveFromTagEditor?.(row);
    });
}

/**
 * Best insert offset for a source-chip action (double-click).
 * Prefer a pinned or live caret in the target; otherwise reuse the last remembered caret
 * before falling back to the end of the segment.
 * @param {HTMLElement} targetBox
 * @param {import('../core/tags/tagProfiles.js').TagProfile} profile
 * @returns {number}
 */
function resolveSourceChipInsertOffset(targetBox, profile) {
    if (activeCanonicalSelection?.box === targetBox) {
        return Math.max(activeCanonicalSelection.anchor, activeCanonicalSelection.focus);
    }
    if (isTargetFocused(targetBox)) {
        const sel = window.getSelection();
        if (sel?.rangeCount && targetBox.contains(sel.anchorNode)) {
            return getCanonicalSelectionOffsets(targetBox, profile).end;
        }
    }
    const remembered = lastTargetCaret.get(targetBox);
    if (remembered) {
        const len = extractPlainTextFromElement(targetBox, profile).length;
        return Math.max(0, Math.min(remembered.end, len));
    }
    return extractPlainTextFromElement(targetBox, profile).length;
}

/**
 * Inserts the next source tag that is still missing from the target (source order).
 * @param {HTMLElement} row
 * @param {HTMLElement} targetBox
 * @returns {boolean}
 */
export function insertNextSourceTagAtCaret(row, targetBox) {
    const profile = getEditorTagProfile();
    const sourcePlain = row.dataset.sourcePlain || '';
    const targetPlain = extractPlainTextFromElement(targetBox, profile);
    const sourceTags = extractTags(sourcePlain, profile);
    if (!sourceTags.length) return false;

    /** @type {Map<string, number>} */
    const used = new Map();
    for (const tag of extractTags(targetPlain, profile)) {
        used.set(tag.token, (used.get(tag.token) || 0) + 1);
    }

    let nextToken = null;
    for (const tag of sourceTags) {
        const count = used.get(tag.token) || 0;
        if (count > 0) {
            used.set(tag.token, count - 1);
            continue;
        }
        nextToken = tag.token;
        break;
    }
    if (!nextToken) return false;

    pushToUndoStack();
    insertTagIntoTarget(row, targetBox, nextToken);
    return true;
}

/**
 * Moves the tag chip touching the caret one step left or right.
 * @param {HTMLElement} row
 * @param {HTMLElement} targetBox
 * @param {'left'|'right'} direction
 * @returns {boolean}
 */
export function moveTagBesideCaret(row, targetBox, direction) {
    const profile = getEditorTagProfile();
    const plain = extractPlainTextFromElement(targetBox, profile);
    const tags = extractTags(plain, profile);
    if (!tags.length) return false;

    const caret = getCanonicalSelectionOffsets(targetBox, profile).end;
    let chosen = null;
    for (const tag of tags) {
        const end = tag.index + tag.token.length;
        if (caret >= tag.index && caret <= end) {
            chosen = tag;
            break;
        }
    }
    if (!chosen) {
        // Prefer the nearest tag to the left of the caret, else the next on the right.
        for (let i = tags.length - 1; i >= 0; i--) {
            if (tags[i].index + tags[i].token.length <= caret) {
                chosen = tags[i];
                break;
            }
        }
        if (!chosen) chosen = tags[0];
    }

    const fromOffset = chosen.index;
    const tokenLen = chosen.token.length;
    let toOffset = direction === 'left' ? fromOffset - 1 : fromOffset + tokenLen + 1;
    toOffset = Math.max(0, Math.min(toOffset, plain.length - (direction === 'right' ? 0 : 0)));

    // Snap past neighboring tags when moving right past the next token start.
    if (direction === 'right') {
        const after = tags.find((tag) => tag.index >= fromOffset + tokenLen);
        if (after && toOffset > after.index && toOffset < after.index + after.token.length) {
            toOffset = after.index + after.token.length;
        }
    } else {
        const before = [...tags].reverse().find((tag) => tag.index + tag.token.length <= fromOffset);
        if (before && toOffset > before.index && toOffset < before.index + before.token.length) {
            toOffset = before.index;
        }
    }

    pushToUndoStack();
    const merged = moveCanonicalToken(
        targetBox,
        chosen.token,
        fromOffset,
        toOffset,
        profile,
        getTargetEditorRenderOptions()
    );
    if (merged == null) return false;
    recordSegmentEdit(targetBox, merged);
    row.dataset.targetPlain = merged;
    releasePinnedTargetSelection(targetBox);
    import('./editor.js').then((module) => {
        module.refreshRowCharCount(row);
        module.scheduleSilentSaveFromTagEditor?.(row);
    });
    return true;
}

/**
 * Opens a prompt to replace a target tag chip literal (e.g. change href on an anchor).
 * @param {HTMLElement} chip
 */
async function editTargetChipLiteral(chip) {
    const targetBox = chip.closest('.text-box.target-editor');
    const row = chip.closest('.segment-row');
    if (!targetBox || !row) return;

    const profile = getEditorTagProfile();
    const token = chip.getAttribute('data-token') || chip.textContent || '';
    if (!token) return;

    const chipStart = getChipCanonicalOffset(chip, targetBox, profile);
    if (chipStart < 0) return;

    const edited = await showPrompt(t('editor_edit_tag_title'), token, {
        selectAll: false,
        confirmLabelKey: 'save_button'
    });
    if (edited === null || edited === token) return;

    pushToUndoStack();
    const plain = extractPlainTextFromElement(targetBox, profile);
    const merged = `${plain.slice(0, chipStart)}${edited}${plain.slice(chipStart + token.length)}`;
    row.dataset.targetPlain = merged;
    targetBox.innerHTML = renderInlineTokens(merged, profile, getTargetEditorRenderOptions());
    setCanonicalCaretOffset(targetBox, chipStart + edited.length, profile);
    releasePinnedTargetSelection(targetBox);

    import('./editor.js').then((module) => {
        module.scheduleSilentSaveFromTagEditor(row);
        module.refreshRowCharCount(row);
    });
}

function clearActiveCanonicalSelection(box) {
    if (box && activeCanonicalSelection?.box !== box) return;
    activeCanonicalSelection = null;
}

/**
 * Drops a pinned range after an edit leaves a collapsed caret.
 * Arrow keys trust the pin over the live caret, so a stale range makes the
 * next arrow jump back to the old selection.
 * @param {HTMLElement} targetBox
 */
export function releasePinnedTargetSelection(targetBox) {
    if (!targetBox) return;
    clearChipSelectionVisual(targetBox);
    clearActiveCanonicalSelection(targetBox);
}

/**
 * Resolves copy/cut selection offsets, preferring a pinned custom range.
 * @param {HTMLElement} targetBox
 * @param {import('./tags/tagProfiles.js').TagProfile} profile
 * @returns {{ start: number, end: number }}
 */
function resolveSelectionOffsets(targetBox, profile) {
    if (
        activeCanonicalSelection?.box === targetBox
        && activeCanonicalSelection.anchor !== activeCanonicalSelection.focus
    ) {
        const { anchor, focus } = activeCanonicalSelection;
        return {
            start: Math.min(anchor, focus),
            end: Math.max(anchor, focus)
        };
    }
    return getCanonicalSelectionOffsets(targetBox, profile);
}

/**
 * Returns canonical plain text for the current editor selection.
 * @param {HTMLElement} targetBox
 * @param {import('./tags/tagProfiles.js').TagProfile} profile
 * @returns {string}
 */
function getSelectionCanonicalText(targetBox, profile) {
    const plain = extractPlainTextFromElement(targetBox, profile);
    const { start, end } = resolveSelectionOffsets(targetBox, profile);
    if (start === end) return '';
    return plain.slice(start, end);
}

/**
 * Deletes the current canonical selection and returns updated plain text.
 * @param {HTMLElement} targetBox
 * @param {import('./tags/tagProfiles.js').TagProfile} profile
 * @returns {string}
 */
function deleteSelectionCanonicalText(targetBox, profile) {
    const plain = extractPlainTextFromElement(targetBox, profile);
    const { start, end } = resolveSelectionOffsets(targetBox, profile);
    const merged = sanitizeGhostFormatTags(
        `${plain.slice(0, start)}${plain.slice(end)}`,
        profile
    );
    targetBox.innerHTML = renderInlineTokens(merged, profile, getTargetEditorRenderOptions());
    setCanonicalCaretOffset(targetBox, start, profile);
    clearChipSelectionVisual(targetBox);
    clearActiveCanonicalSelection(targetBox);
    return merged;
}

/**
 * Pins a non-collapsed canonical range for copy/cut and chip highlight sync.
 * @param {HTMLElement} box
 * @param {number} start
 * @param {number} end
 * @param {import('./tags/tagProfiles.js').TagProfile} profile
 */
function pinCanonicalSelection(box, anchor, focus, profile) {
    if (anchor === focus) {
        clearActiveCanonicalSelection(box);
        clearChipSelectionVisual(box);
        setCanonicalCaretOffset(box, anchor, profile);
        return;
    }

    setCanonicalSelectionAnchorFocus(box, anchor, focus, profile);
    updateChipSelectionVisual(box, Math.min(anchor, focus), Math.max(anchor, focus), profile);
    activeCanonicalSelection = { box, anchor, focus };
}

/**
 * Fixed anchor offset for Shift+click or Shift+arrow range extension.
 * @param {HTMLElement} targetBox
 * @param {import('./tags/tagProfiles.js').TagProfile} profile
 * @returns {number}
 */
function resolveSelectionAnchorOffset(targetBox, profile) {
    const sel = window.getSelection();
    if (sel?.rangeCount && targetBox.contains(sel.anchorNode)) {
        return getCanonicalOffsetAtBoundary(
            targetBox,
            sel.anchorNode,
            sel.anchorOffset,
            profile
        );
    }

    if (
        activeCanonicalSelection?.box === targetBox
        && activeCanonicalSelection.anchor !== activeCanonicalSelection.focus
    ) {
        return activeCanonicalSelection.anchor;
    }

    return getCanonicalSelectionOffsets(targetBox, profile).start;
}

/** Navigation keys that may change caret or selection in a target editor. */
const SELECTION_NAV_KEYS = new Set(['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End']);

/**
 * Reads anchor/focus canonical offsets for keyboard navigation.
 * @param {HTMLElement} targetBox
 * @param {import('./tags/tagProfiles.js').TagProfile} profile
 * @returns {{ anchor: number, focus: number }}
 */
function resolveKeyboardAnchorFocus(targetBox, profile) {
    if (activeCanonicalSelection?.box === targetBox) {
        return {
            anchor: activeCanonicalSelection.anchor,
            focus: activeCanonicalSelection.focus
        };
    }

    const sel = window.getSelection();
    if (sel?.rangeCount && targetBox.contains(sel.anchorNode)) {
        return {
            anchor: getCanonicalOffsetAtBoundary(
                targetBox,
                sel.anchorNode,
                sel.anchorOffset,
                profile
            ),
            focus: getCanonicalOffsetAtBoundary(
                targetBox,
                sel.focusNode,
                sel.focusOffset,
                profile
            )
        };
    }

    const offset = getCanonicalSelectionOffsets(targetBox, profile).end;
    return { anchor: offset, focus: offset };
}

/**
 * @param {string} key
 * @param {HTMLElement} element
 * @param {number} focus
 * @param {number} plainLen
 * @param {import('./tags/tagProfiles.js').TagProfile} profile
 * @returns {number}
 */
function stepKeyboardFocus(key, element, focus, plainLen, profile) {
    switch (key) {
        case 'ArrowLeft':
            return advanceCanonicalOffset(element, focus, -1, profile);
        case 'ArrowRight':
            return advanceCanonicalOffset(element, focus, 1, profile);
        case 'ArrowUp':
            return stepCanonicalOffsetVertical(element, focus, -1, profile);
        case 'ArrowDown':
            return stepCanonicalOffsetVertical(element, focus, 1, profile);
        case 'Home':
            return 0;
        case 'End':
            return plainLen;
        default:
            return focus;
    }
}

/**
 * Handles arrow/Home/End via canonical offsets (tags are chip-aware, not Selection.modify).
 * @param {KeyboardEvent} event
 * @param {HTMLElement} targetBox
 * @returns {boolean} Whether the event was handled
 */
function handleSelectionNavKeydown(event, targetBox) {
    if (event.isComposing || event.key === 'Process') return false;
    if (!SELECTION_NAV_KEYS.has(event.key)) return false;

    const horizontal = event.key === 'ArrowLeft' || event.key === 'ArrowRight';
    // macOS Option+Arrow / Windows Ctrl+Arrow word stepping is ours: native
    // word jumps get confused by chips / markers, and they left the pinned
    // canonical range stale.
    const wordStep = horizontal && !event.metaKey
        && (event.altKey || event.ctrlKey) && !(event.altKey && event.ctrlKey);

    // Any move we leave to the browser (Cmd+arrow line jumps, Alt+Up/Down,
    // plain Up/Down) changes the live selection behind our back: drop the
    // pinned canonical range first, or the next Shift+arrow resurrects the
    // old selection (felt as "cannot select backwards").
    const nativeMove = !wordStep && (
        event.metaKey || event.ctrlKey || event.altKey
        || ((event.key === 'ArrowUp' || event.key === 'ArrowDown') && !event.shiftKey)
    );
    if (nativeMove) {
        clearActiveCanonicalSelection(targetBox);
        clearChipSelectionVisual(targetBox);
        return false;
    }

    event.preventDefault();
    event.stopPropagation();

    const profile = getEditorTagProfile();
    const plainLen = extractPlainTextFromElement(targetBox, profile).length;
    const { anchor, focus } = resolveKeyboardAnchorFocus(targetBox, profile);

    // Plain Left/Right with an active selection collapses to the selection
    // edge (standard editor behavior), it does not step from the focus.
    if (!event.shiftKey && !wordStep && horizontal && anchor !== focus) {
        const edge = event.key === 'ArrowLeft' ? Math.min(anchor, focus) : Math.max(anchor, focus);
        clearActiveCanonicalSelection(targetBox);
        clearChipSelectionVisual(targetBox);
        setCanonicalCaretOffset(targetBox, edge, profile);
        return true;
    }

    const newFocus = wordStep
        ? advanceCanonicalWordOffset(targetBox, focus, event.key === 'ArrowRight' ? 1 : -1, profile)
        : stepKeyboardFocus(event.key, targetBox, focus, plainLen, profile);

    if (event.shiftKey) {
        if (newFocus === focus) return true;
        pinCanonicalSelection(targetBox, anchor, newFocus, profile);
        return true;
    }

    clearActiveCanonicalSelection(targetBox);
    clearChipSelectionVisual(targetBox);
    setCanonicalCaretOffset(targetBox, newFocus, profile);
    return true;
}

/** Re-applies a pinned range to the live DOM selection before edit operations. */
function syncPinnedSelectionToDom(targetBox, profile) {
    if (
        activeCanonicalSelection?.box === targetBox
        && activeCanonicalSelection.anchor !== activeCanonicalSelection.focus
    ) {
        setCanonicalSelectionAnchorFocus(
            targetBox,
            activeCanonicalSelection.anchor,
            activeCanonicalSelection.focus,
            profile
        );
    }
}

/** Removes the floating token ghost that follows the pointer during drag. */
function removeTagDragGhost() {
    tagDragGhost?.remove();
    tagDragGhost = null;
}

/** Removes the floating tag-drop insertion caret. */
function removeTagDropCaret() {
    tagDropCaret?.remove();
    tagDropCaret = null;
    tagDropOffset = null;
    tagDropTargetBox?.classList.remove('is-tag-drop-target');
    tagDropTargetBox = null;
}

/** Restores chip pointer hit-testing after a drag ends. */
function restoreChipPointerEvents(chip) {
    if (chip?.style) chip.style.pointerEvents = '';
}

/** Resets in-progress tag drag state. */
function clearTagDragState() {
    restoreChipPointerEvents(tagDragState?.chip);
    tagDragState?.chip?.classList.remove('is-tag-dragging');
    tagDragState = null;
    removeTagDragGhost();
    removeTagDropCaret();
}

/**
 * Positions a floating chip ghost near the pointer while dragging.
 * @param {string} token
 * @param {number} clientX
 * @param {number} clientY
 */
function updateTagDragGhost(token, clientX, clientY) {
    if (!token) return;

    if (!tagDragGhost) {
        tagDragGhost = document.createElement('span');
        tagDragGhost.className = 'inline-tag tag-drag-ghost';
        tagDragGhost.setAttribute('aria-hidden', 'true');
        document.body.appendChild(tagDragGhost);
    }

    tagDragGhost.textContent = token;
    tagDragGhost.style.left = `${clientX + 12}px`;
    tagDragGhost.style.top = `${clientY + 12}px`;
}

/**
 * Resolves the canonical drop offset for caret preview during a tag drag.
 * @param {HTMLElement} targetBox
 * @param {number} clientX
 * @param {number} clientY
 * @param {TagDragState|null} dragState
 * @param {import('./tags/tagProfiles.js').TagProfile} profile
 * @returns {number}
 */
function resolveTagDropPreviewOffset(targetBox, clientX, clientY, dragState, profile) {
    const raw = snapCanonicalOffsetFromPoint(targetBox, clientX, clientY, profile);

    if (
        dragState?.mode !== 'move'
        || dragState.sourceBox !== targetBox
        || dragState.sourceOffset < 0
    ) {
        return raw;
    }

    const tokenLen = dragState.token.length;
    const plain = extractPlainTextFromElement(targetBox, profile);
    if (plain.slice(dragState.sourceOffset, dragState.sourceOffset + tokenLen) !== dragState.token) {
        return raw;
    }

    let insertAt = raw;
    if (raw > dragState.sourceOffset) insertAt -= tokenLen;
    insertAt = Math.max(0, Math.min(insertAt, plain.length - tokenLen));

    return insertAt <= dragState.sourceOffset ? insertAt : insertAt + tokenLen;
}

/**
 * Shows a lightweight insertion caret at the drop offset (no full re-render).
 * @param {HTMLElement} targetBox
 * @param {number} clientX
 * @param {number} clientY
 * @param {TagDragState} dragState
 * @returns {number|null}
 */
function updateTagDropCaret(targetBox, clientX, clientY, dragState) {
    if (!dragState?.token) return null;

    const profile = getEditorTagProfile();
    const dropOffset = resolveTagDropPreviewOffset(targetBox, clientX, clientY, dragState, profile);

    tagDropOffset = dropOffset;

    if (tagDropTargetBox && tagDropTargetBox !== targetBox) {
        tagDropTargetBox.classList.remove('is-tag-drop-target');
    }
    tagDropTargetBox = targetBox;
    targetBox.classList.add('is-tag-drop-target');

    const rect = getCanonicalOffsetClientRect(targetBox, dropOffset, profile);
    if (!rect) {
        tagDropCaret?.remove();
        tagDropCaret = null;
        return dropOffset;
    }

    if (!tagDropCaret) {
        tagDropCaret = document.createElement('span');
        tagDropCaret.className = 'tag-drop-caret';
        tagDropCaret.setAttribute('aria-hidden', 'true');
        document.body.appendChild(tagDropCaret);
    }

    const height = Math.max(rect.height, 16);
    tagDropCaret.style.left = `${rect.left}px`;
    tagDropCaret.style.top = `${rect.top + (rect.height - height) / 2}px`;
    tagDropCaret.style.height = `${height}px`;

    return dropOffset;
}

/**
 * Resolves the target editor under viewport coordinates.
 * @param {number} clientX
 * @param {number} clientY
 * @returns {HTMLElement|null}
 */
function resolveTargetBoxAtPoint(clientX, clientY) {
    if (typeof document.elementsFromPoint === 'function') {
        for (const el of document.elementsFromPoint(clientX, clientY)) {
            const box = el.closest?.('.text-box.target-editor');
            if (box) return box;
        }
        return null;
    }

    const el = document.elementFromPoint(clientX, clientY);
    return el?.closest('.text-box.target-editor') || null;
}

/**
 * Resolves the best target editor for completing a tag drop.
 * @param {number} clientX
 * @param {number} clientY
 * @returns {HTMLElement|null}
 */
function resolveTagDropTargetBox(clientX, clientY) {
    return resolveTargetBoxAtPoint(clientX, clientY)
        || tagDropTargetBox
        || tagDragState?.sourceBox
        || pointerTagDrag?.chip?.closest('.text-box.target-editor')
        || null;
}

/**
 * Inserts or moves a tag chip after a drop gesture completes.
 * @param {HTMLElement} targetBox
 * @param {number} clientX
 * @param {number} clientY
 */
function completeTagDrop(targetBox, clientX, clientY) {
    const row = targetBox.closest('.segment-row');
    if (!row) return;

    const profile = getEditorTagProfile();
    const dragState = tagDragState;

    pushToUndoStack();

    const dropOffset = snapCanonicalOffsetFromPoint(
        targetBox,
        clientX,
        clientY,
        profile
    );

    let merged;
    if (
        dragState?.mode === 'move'
        && dragState.sourceBox === targetBox
        && dragState.sourceOffset >= 0
    ) {
        merged = moveCanonicalToken(
            targetBox,
            dragState.token,
            dragState.sourceOffset,
            dropOffset,
            profile,
            getTargetEditorRenderOptions()
        );
        if (merged === null) {
            clearTagDragState();
            return;
        }
    } else {
        insertTagIntoTarget(row, targetBox, dragState?.token || '', dropOffset);
        merged = row.dataset.targetPlain;
    }

    clearTagDragState();

    row.dataset.targetPlain = merged || extractPlainTextFromElement(targetBox, profile);
    import('./editor.js').then((module) => {
        module.refreshRowCharCount(row);
        module.scheduleSilentSaveFromTagEditor?.(row);
    });
    targetBox.focus();
}

/** @param {MouseEvent} event */
function onPointerTagDragMove(event) {
    if (!pointerTagDrag) return;

    const dx = event.clientX - pointerTagDrag.startX;
    const dy = event.clientY - pointerTagDrag.startY;

    if (!pointerTagDrag.active) {
        if (Math.abs(dx) < TAG_DRAG_THRESHOLD_PX && Math.abs(dy) < TAG_DRAG_THRESHOLD_PX) return;

        pointerTagDrag.active = true;
        tagDragState = {
            mode: pointerTagDrag.mode,
            token: pointerTagDrag.token,
            sourceBox: pointerTagDrag.sourceBox,
            sourceOffset: pointerTagDrag.sourceOffset,
            chip: pointerTagDrag.chip
        };
        pointerTagDrag.chip.classList.add('is-tag-dragging');
        pointerTagDrag.chip.style.pointerEvents = 'none';
        window.getSelection()?.removeAllRanges();

        if (textSelectState) {
            document.removeEventListener('mousemove', onTextSelectMove);
            document.removeEventListener('mouseup', onTextSelectEnd);
            textSelectState = null;
        }
    }

    const targetBox = resolveTargetBoxAtPoint(event.clientX, event.clientY);
    if (targetBox && tagDragState) {
        updateTagDragGhost(tagDragState.token, event.clientX, event.clientY);
        updateTagDropCaret(targetBox, event.clientX, event.clientY, tagDragState);
    } else {
        removeTagDragGhost();
        removeTagDropCaret();
    }
}

/** @param {MouseEvent} event */
function onTextSelectMove(event) {
    if (!textSelectState || !(event.buttons & 1)) return;
    if (pointerTagDrag?.active) return;

    const dx = event.clientX - textSelectState.startX;
    const dy = event.clientY - textSelectState.startY;
    if (!textSelectState.moved) {
        if (Math.abs(dx) < TEXT_SELECT_THRESHOLD_PX && Math.abs(dy) < TEXT_SELECT_THRESHOLD_PX) return;
        textSelectState.moved = true;
    }

    const profile = getEditorTagProfile();
    const focusOffset = snapCanonicalOffsetFromPoint(
        textSelectState.box,
        event.clientX,
        event.clientY,
        profile
    );
    const startPos = Math.min(textSelectState.anchorOffset, focusOffset);
    const endPos = Math.max(textSelectState.anchorOffset, focusOffset);
    textSelectState.rangeStart = startPos;
    textSelectState.rangeEnd = endPos;
    setCanonicalSelectionRange(
        textSelectState.box,
        textSelectState.anchorOffset,
        focusOffset,
        profile
    );
    updateChipSelectionVisual(
        textSelectState.box,
        startPos,
        endPos,
        profile
    );
    event.preventDefault();
}

/** @param {MouseEvent} event */
function onTextSelectEnd(event) {
    document.removeEventListener('mousemove', onTextSelectMove);
    document.removeEventListener('mouseup', onTextSelectEnd);

    if (textSelectState && !textSelectState.moved) {
        focusTargetWithoutScroll(textSelectState.box);
        if (textSelectState.shiftExtend) {
            const profile = getEditorTagProfile();
            const focusOffset = textSelectState.focusOffset ?? textSelectState.anchorOffset;
            pinCanonicalSelection(
                textSelectState.box,
                textSelectState.anchorOffset,
                focusOffset,
                profile
            );
        } else {
            clearChipSelectionVisual(textSelectState.box);
            clearActiveCanonicalSelection(textSelectState.box);
            setCanonicalCaretOffset(
                textSelectState.box,
                textSelectState.anchorOffset,
                getEditorTagProfile()
            );
        }
    } else if (textSelectState?.moved) {
        focusTargetWithoutScroll(textSelectState.box);
        const profile = getEditorTagProfile();
        const start = textSelectState.rangeStart ?? textSelectState.anchorOffset;
        const end = textSelectState.rangeEnd ?? textSelectState.anchorOffset;
        pinCanonicalSelection(textSelectState.box, start, end, profile);
    }

    textSelectState = null;
}

/** @param {MouseEvent} event */
function onPointerTagDragEnd(event) {
    document.removeEventListener('mousemove', onPointerTagDragMove);
    document.removeEventListener('mouseup', onPointerTagDragEnd);

    const pending = pointerTagDrag;

    if (pending?.active) {
        const targetBox = resolveTagDropTargetBox(event.clientX, event.clientY);
        if (targetBox) {
            completeTagDrop(targetBox, event.clientX, event.clientY);
        } else {
            clearTagDragState();
        }
    } else if (pending?.chip) {
        const profile = getEditorTagProfile();
        const targetBox = pending.chip.closest('.text-box.target-editor');
        if (targetBox) {
            const offset = getChipCanonicalOffset(pending.chip, targetBox, profile);
            if (offset >= 0) {
                setCanonicalCaretOffset(targetBox, offset + pending.token.length, profile);
            }
        }
    }

    pointerTagDrag = null;
}

/**
 * Applies a format tag pair via toolbar click or keyboard shortcut.
 * @param {HTMLElement} row
 * @param {HTMLElement} targetBox
 * @param {string} tagName
 * @returns {boolean}
 */
function applyFormatAction(row, targetBox, tagName) {
    const profile = getEditorTagProfile();
    if (!profile.supportsFormatting || !profile.formattingTags.includes(tagName)) return false;

    syncPinnedSelectionToDom(targetBox, profile);

    if (hasEmptyFormatSeed(targetBox, tagName, profile)) {
        placeCaretBetweenChips(targetBox);
        return true;
    }

    pushToUndoStack();
    const merged = applyFormatWrap(targetBox, tagName, profile, getTargetEditorRenderOptions());
    if (merged === null) return false;

    clearActiveCanonicalSelection(targetBox);

    recordSegmentEdit(targetBox, merged);
    row.dataset.targetPlain = merged;
    import('./editor.js').then((module) => {
        module.refreshRowCharCount(row);
        module.scheduleSilentSaveFromTagEditor?.(row);
    });
    targetBox.focus();
    return true;
}

/**
 * Resolves a format tag name from Cmd/Ctrl + letter shortcuts.
 * @param {KeyboardEvent} event
 * @returns {string|null}
 */
function resolveFormatTagFromKeyboard(event) {
    if (!(event.metaKey || event.ctrlKey) || event.altKey) return null;
    return FORMAT_SHORTCUT_TAGS[event.key.toLowerCase()] || null;
}

/**
 * @param {HTMLElement} container
 */
export function bindTagEditorEvents(container) {
    if (tagEditorEventsBound || !container) return;
    tagEditorEventsBound = true;

    container.addEventListener('selectstart', (event) => {
        const targetBox = eventTargetElement(event.target)?.closest('.text-box.target-editor');
        if (!targetBox) return;
        // Shift+arrow / Shift+click extend and OS Voice Control programmatic selections use native selection;
        // suppress only while our custom mouse pointer drag is active.
        if (event.shiftKey) return;
        if (textSelectState || pointerTagDrag) {
            event.preventDefault();
        }
    });

    container.addEventListener('mouseup', (event) => {
        const targetBox = eventTargetElement(event.target)?.closest('.text-box.target-editor');
        if (!targetBox) return;
        const row = targetBox.closest('.segment-row');
        if (!row) return;

        if (textSelectState?.moved) return;

        if (
            activeCanonicalSelection?.box === targetBox
            && activeCanonicalSelection.anchor !== activeCanonicalSelection.focus
        ) {
            return;
        }

        const sel = window.getSelection();
        if (sel && !sel.isCollapsed && sel.anchorNode && targetBox.contains(sel.anchorNode)) {
            return;
        }

        scheduleCaretInEmptyFormatSeed(row, targetBox);
    });

    container.addEventListener('keydown', (event) => {
        const targetBox = eventTargetElement(event.target)?.closest('.text-box.target-editor');
        if (!targetBox) return;

        const row = targetBox.closest('.segment-row');
        if (!row) return;

        // Never steal keys during IME / dead-key composition (accents, CJK, etc.).
        if (event.isComposing || event.key === 'Process') return;

        // Snapshot caret before Tab blurs the target so Chromium's selection reset
        // cannot overwrite the remembered offset before focusout runs.
        if (event.key === 'Tab') {
            rememberTargetCaret(targetBox, getEditorTagProfile());
            lastTabBlurTarget = targetBox;
            return;
        }

        const primary = event.metaKey || event.ctrlKey;

        // Segment undo / redo (browser history is cleared by chip re-renders).
        if (primary && !event.altKey && eventMatchesLetter(event, 'z')) {
            event.preventDefault();
            event.stopPropagation();
            import('./editor.js').then((module) => {
                if (event.shiftKey) module.redoActiveTargetEdit(targetBox, row);
                else module.undoActiveTargetEdit(targetBox, row);
            });
            return;
        }
        if (primary && !event.altKey && !event.shiftKey && eventMatchesLetter(event, 'y')) {
            event.preventDefault();
            event.stopPropagation();
            import('./editor.js').then((module) => module.redoActiveTargetEdit(targetBox, row));
            return;
        }

        // Insert next missing source tag / move tag beside caret (Ctrl/Cmd+Alt+…).
        // Match event.code so macOS Option dead-keys (e.g. † for T) still work.
        if (primary && event.altKey && !event.shiftKey && eventMatchesLetter(event, 't')) {
            event.preventDefault();
            event.stopPropagation();
            insertNextSourceTagAtCaret(row, targetBox);
            return;
        }
        if (
            primary &&
            event.altKey &&
            !event.shiftKey &&
            (eventMatchesArrow(event, 'ArrowLeft') || eventMatchesArrow(event, 'ArrowRight'))
        ) {
            event.preventDefault();
            event.stopPropagation();
            moveTagBesideCaret(
                row,
                targetBox,
                eventMatchesArrow(event, 'ArrowLeft') ? 'left' : 'right'
            );
            return;
        }

        if (primary && !event.altKey && eventMatchesLetter(event, 'a')) {
            event.preventDefault();
            event.stopPropagation();
            const profile = getEditorTagProfile();
            const plain = extractPlainTextFromElement(targetBox, profile);
            pinCanonicalSelection(targetBox, 0, plain.length, profile);
            return;
        }

        if (handleSelectionNavKeydown(event, targetBox)) return;

        const tagName = resolveFormatTagFromKeyboard(event);
        if (!tagName) return;

        event.preventDefault();
        event.stopPropagation();
        clearActiveCanonicalSelection(targetBox);
        applyFormatAction(row, targetBox, tagName);
    }, true);

    container.addEventListener('beforeinput', (event) => {
        const targetBox = eventTargetElement(event.target)?.closest('.text-box.target-editor');
        if (!targetBox) return;
        if (!getEditorTagProfile().supportsFormatting) return;
        if (!BLOCKED_FORMAT_INPUT_TYPES.has(event.inputType)) return;
        event.preventDefault();
    });

    container.addEventListener('focusin', (event) => {
        const targetBox = eventTargetElement(event.target)?.closest('.text-box.target-editor');
        if (targetBox && lastTabBlurTarget === targetBox) {
            lastTabBlurTarget = null;
        }
    }, true);

    container.addEventListener('focusout', (event) => {
        const targetBox = eventTargetElement(event.target)?.closest('.text-box.target-editor');
        if (!targetBox) return;
        if (lastTabBlurTarget === targetBox) {
            lastTabBlurTarget = null;
            return;
        }
        rememberTargetCaret(targetBox, getEditorTagProfile());
    }, true);

    document.addEventListener('selectionchange', () => {
        const active = document.activeElement;
        if (!(active instanceof HTMLElement)) return;
        const targetBox = active.closest('#editor-container .text-box.target-editor');
        if (!targetBox || lastTabBlurTarget === targetBox) return;
        rememberTargetCaret(targetBox, getEditorTagProfile());
    });

    document.addEventListener('copy', (event) => {
        const BOX_SELECTOR = '#editor-container .text-box.target-editor, #editor-container .text-box.source-readonly';
        let box = eventTargetElement(event.target)?.closest(BOX_SELECTOR) || null;

        if (!box) {
            const sel = window.getSelection();
            if (sel?.rangeCount && sel.anchorNode && sel.focusNode) {
                const anchorEl = eventTargetElement(sel.anchorNode);
                const focusEl = eventTargetElement(sel.focusNode);
                const anchorBox = anchorEl?.closest?.(BOX_SELECTOR) || null;
                const focusBox = focusEl?.closest?.(BOX_SELECTOR) || null;
                if (anchorBox && anchorBox === focusBox) {
                    box = anchorBox;
                }
            }
        }

        if (
            !box
            && activeCanonicalSelection?.box?.isConnected
            && activeCanonicalSelection.anchor !== activeCanonicalSelection.focus
        ) {
            const activeEl = document.activeElement;
            const inOtherInput = activeEl instanceof HTMLElement && (
                activeEl.tagName === 'INPUT'
                || activeEl.tagName === 'TEXTAREA'
                || (activeEl.classList?.contains('target-editor') && activeEl !== activeCanonicalSelection.box)
            );
            if (!inOtherInput) {
                box = activeCanonicalSelection.box;
            }
        }

        if (!box) return;

        const profile = getEditorTagProfile();
        const canonical = box.classList.contains('target-editor')
            ? getSelectionCanonicalText(box, profile)
            : getSelectedCanonicalText(box, profile);
        if (!canonical) return;

        event.clipboardData?.setData('text/plain', canonical);
        event.clipboardData?.setData(INLINE_CLIPBOARD_MIME, canonical);
        event.preventDefault();
    });

    container.addEventListener('cut', (event) => {
        const targetBox = eventTargetElement(event.target)?.closest('.text-box.target-editor');
        if (!targetBox) return;

        const profile = getEditorTagProfile();
        const canonical = getSelectionCanonicalText(targetBox, profile);
        if (!canonical) return;

        event.clipboardData?.setData('text/plain', canonical);
        event.clipboardData?.setData(INLINE_CLIPBOARD_MIME, canonical);
        event.preventDefault();

        pushToUndoStack();
        const merged = deleteSelectionCanonicalText(targetBox, profile);
        recordSegmentEdit(targetBox, merged);
        const row = targetBox.closest('.segment-row');
        if (row) {
            row.dataset.targetPlain = merged;
            import('./editor.js').then((module) => {
                module.refreshRowCharCount(row);
                module.scheduleSilentSaveFromTagEditor?.(row);
            });
        }
    });

    container.addEventListener('paste', (event) => {
        const targetBox = eventTargetElement(event.target)?.closest('.text-box.target-editor');
        if (!targetBox) return;

        event.preventDefault();
        const profile = getEditorTagProfile();
        const renderOptions = getTargetEditorRenderOptions();
        const internal = event.clipboardData?.getData(INLINE_CLIPBOARD_MIME) || '';
        const plain = (internal || event.clipboardData?.getData('text/plain') || '').replace(/\r\n?/g, '\n');
        const hasInlineTags = containsInlineTokens(plain, profile);

        pushToUndoStack();
        syncPinnedSelectionToDom(targetBox, profile);

        if (
            !internal
            && !hasInlineTags
            && !plain.includes('\n')
            && !renderOptions.showSpaces
            && document.queryCommandSupported('insertText')
        ) {
            document.execCommand('insertText', false, plain);
            releasePinnedTargetSelection(targetBox);
            const row = targetBox.closest('.segment-row');
            if (row) {
                const updated = extractPlainTextFromElement(targetBox, profile);
                recordSegmentEdit(targetBox, updated);
                row.dataset.targetPlain = updated;
                import('./editor.js').then((module) => module.refreshRowCharCount(row));
            }
            return;
        }

        const merged = insertCanonicalAtSelection(targetBox, plain, profile, {
            ...renderOptions,
            keepEmptyFormatPairs: hasInlineTags
        });
        recordSegmentEdit(targetBox, merged);
        releasePinnedTargetSelection(targetBox);
        const row = targetBox.closest('.segment-row');
        if (row) {
            row.dataset.targetPlain = merged;
            import('./editor.js').then((module) => {
                module.refreshRowCharCount(row);
                module.scheduleSilentSaveFromTagEditor?.(row);
            });
        }
    });

    container.addEventListener('mousedown', (event) => {
        if (event.button !== 0) return;

        const chip = eventTargetElement(event.target)?.closest('.inline-var, .inline-tag');
        const targetBox = eventTargetElement(event.target)?.closest('.text-box.target-editor');

        if (targetBox && !chip) {
            event.preventDefault();
            const profile = getEditorTagProfile();

            // Triple click selects the whole segment text. Native triple-click
            // never fires because we preventDefault on mousedown, so pin it here.
            if (event.detail >= 3) {
                const plainLen = extractPlainTextFromElement(targetBox, profile).length;
                if (plainLen > 0) pinCanonicalSelection(targetBox, 0, plainLen, profile);
                return;
            }

            const clickOffset = snapCanonicalOffsetFromPoint(
                targetBox,
                event.clientX,
                event.clientY,
                profile
            );
            const shiftExtend = event.shiftKey;
            const anchorOffset = shiftExtend
                ? resolveSelectionAnchorOffset(targetBox, profile)
                : clickOffset;

            if (!shiftExtend) {
                clearActiveCanonicalSelection(targetBox);
                clearChipSelectionVisual(targetBox);
            }

            if (shiftExtend && clickOffset !== anchorOffset) {
                setCanonicalSelectionRange(targetBox, anchorOffset, clickOffset, profile);
                updateChipSelectionVisual(
                    targetBox,
                    anchorOffset,
                    clickOffset,
                    profile
                );
            }

            textSelectState = {
                box: targetBox,
                anchorOffset,
                focusOffset: clickOffset,
                shiftExtend,
                startX: event.clientX,
                startY: event.clientY,
                moved: shiftExtend && clickOffset !== anchorOffset,
                rangeStart: Math.min(anchorOffset, clickOffset),
                rangeEnd: Math.max(anchorOffset, clickOffset)
            };
            document.addEventListener('mousemove', onTextSelectMove);
            document.addEventListener('mouseup', onTextSelectEnd);
            return;
        }

        if (!chip) return;

        // Source chips insert via double-click / shortcut — no drag from source.
        // Prevent focus/blur from stealing the active target caret before dblclick fires.
        const dragTargetBox = chip.closest('.text-box.target-editor');
        if (!dragTargetBox) {
            const srcRow = chip.closest('.segment-row');
            const rowTargetBox = srcRow?.querySelector('.text-box.target-editor');
            if (rowTargetBox) {
                rememberTargetCaret(rowTargetBox, getEditorTagProfile());
            }
            event.preventDefault();
            return;
        }

        const profile = getEditorTagProfile();
        const token = chip.getAttribute('data-token') || chip.textContent || '';
        if (!token) return;

        event.preventDefault();

        clearActiveCanonicalSelection(dragTargetBox);
        clearChipSelectionVisual(dragTargetBox);

        pointerTagDrag = {
            chip,
            token,
            mode: 'move',
            sourceBox: dragTargetBox,
            sourceOffset: getChipCanonicalOffset(chip, dragTargetBox, profile),
            startX: event.clientX,
            startY: event.clientY,
            active: false
        };

        document.addEventListener('mousemove', onPointerTagDragMove);
        document.addEventListener('mouseup', onPointerTagDragEnd);
    });

    container.addEventListener('contextmenu', (event) => {
        const targetChip = eventTargetElement(event.target)?.closest('.text-box.target-editor .inline-var, .text-box.target-editor .inline-tag');
        if (!targetChip) return;

        event.preventDefault();
        editTargetChipLiteral(targetChip);
    });

    container.addEventListener('dblclick', (event) => {
        const targetChip = eventTargetElement(event.target)?.closest('.text-box.target-editor .inline-var, .text-box.target-editor .inline-tag');
        if (targetChip) {
            event.preventDefault();
            editTargetChipLiteral(targetChip);
            return;
        }

        // Double-click on plain text selects the word under the pointer.
        // Native word selection never fires (mousedown is preventDefault'ed).
        const dblTargetBox = eventTargetElement(event.target)?.closest('.text-box.target-editor');
        if (dblTargetBox) {
            event.preventDefault();
            const profile = getEditorTagProfile();
            const plain = extractPlainTextFromElement(dblTargetBox, profile);
            if (!plain) return;
            const offset = snapCanonicalOffsetFromPoint(
                dblTargetBox,
                event.clientX,
                event.clientY,
                profile
            );
            const { start, end } = wordRangeAtOffset(plain, offset);
            if (start !== end) pinCanonicalSelection(dblTargetBox, start, end, profile);
            return;
        }

        const chip = eventTargetElement(event.target)?.closest('.text-box.source-readonly .inline-var, .text-box.source-readonly .inline-tag');
        if (!chip) return;

        const row = chip.closest('.segment-row');
        const targetBox = row?.querySelector('.text-box.target-editor');
        if (!row || !targetBox) return;

        const token = chip.getAttribute('data-token') || chip.textContent || '';
        if (!token) return;

        event.preventDefault();
        const profile = getEditorTagProfile();
        // Capture caret before focus — focusing the target often jumps the caret to 0.
        const insertAt = resolveSourceChipInsertOffset(targetBox, profile);
        pushToUndoStack();
        insertTagIntoTarget(row, targetBox, token, insertAt);
    });

    container.addEventListener('mousedown', (event) => {
        const formatBtn = eventTargetElement(event.target)?.closest('[data-format-tag]');
        if (!formatBtn) return;
        event.preventDefault();
    });

    container.addEventListener('click', (event) => {
        const formatBtn = eventTargetElement(event.target)?.closest('[data-format-tag]');
        if (!formatBtn) return;

        const row = formatBtn.closest('.segment-row');
        const targetBox = row?.querySelector('.text-box.target-editor');
        if (!row || !targetBox) return;

        event.preventDefault();
        const tagName = formatBtn.dataset.formatTag;
        if (!tagName) return;

        applyFormatAction(row, targetBox, tagName);
    });
}

/**
 * Returns HTML for the B/I/U/sup format toolbar (hidden when unsupported).
 * @returns {string}
 */
export function buildFormatToolbarHtml() {
    return `
      <div class="format-toolbar is-hidden" data-format-toolbar aria-label="${t('editor_format_toolbar_label')}">
        <button type="button" class="btn-format" data-format-tag="b" data-i18n-tooltip="editor_format_bold" aria-label="${t('editor_format_bold')}"><strong>B</strong></button>
        <button type="button" class="btn-format" data-format-tag="i" data-i18n-tooltip="editor_format_italic" aria-label="${t('editor_format_italic')}"><em>I</em></button>
        <button type="button" class="btn-format" data-format-tag="u" data-i18n-tooltip="editor_format_underline" aria-label="${t('editor_format_underline')}"><span class="format-u">U</span></button>
        <button type="button" class="btn-format btn-format-sup" data-format-tag="sup" data-i18n-tooltip="editor_format_superscript" aria-label="${t('editor_format_superscript')}">x<sup>2</sup></button>
        <span class="action-icons-separator" aria-hidden="true"></span>
      </div>`;
}
