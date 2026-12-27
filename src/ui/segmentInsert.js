// src/ui/segmentInsert.js
// Inserts TM/glossary text into the active segment target editor.

import { pushToUndoStack } from '../core/state.js';
import {
    renderInlineTokens,
    extractPlainTextFromElement,
    getEditorTagProfile,
    getCanonicalSelectionOffsets
} from '../core/inlineTokens.js';
import { getTargetEditorRenderOptions } from './tagEditor.js';
import { showAutosaveSaving, showAutosaveSaved } from './autosave.js';
import { updateStatsDisplay } from './stats.js';
import {
    writeTargetToDocumentBlocks,
    updateSegmentTarget,
    updateSegmentPropagation,
    updateSegmentValidated
} from '../core/projectStore.js';
import { getState } from '../core/state.js';
import { t, tp } from '../core/i18n.js';
import { normalizeAiMeta } from '../core/ai/aiProvenance.js';
import { buildSegmentKey, isRepeatGroupInSync } from '../core/autoPropagation.js';

/** Circular refresh icon for manual propagation in the status column. */
export const PROPAGATE_ICON_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><polyline points="23 4 23 10 17 10"></polyline><polyline points="1 20 1 14 7 14"></polyline><path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15"></path></svg>';

/**
 * Returns the localized screen-reader status label for a segment.
 * @param {boolean} validated
 * @param {string} targetPlain
 * @returns {string}
 */
export function resolveSegmentStatusText(validated, targetPlain) {
    if (validated) return t('editor_segment_status_validated');
    if (String(targetPlain ?? '').trim()) return t('editor_segment_status_draft');
    return t('editor_segment_status_empty');
}

/**
 * Keeps the hidden screen-reader validation status element in sync with row state.
 * Only writes DOM when text changes to avoid unnecessary accessibility mutations.
 * @param {HTMLElement|null|undefined} row
 */
export function syncSegmentStatusA11y(row) {
    if (!row) return;
    const statusSr = row.querySelector('[data-segment-status-sr]');
    if (!statusSr) return;
    const nextText = resolveSegmentStatusText(
        row.dataset.validated === 'true',
        row.dataset.targetPlain || ''
    );
    if (statusSr.textContent !== nextText) {
        statusSr.textContent = nextText;
    }
}

/**
 * Tooltip for the source row. `others` is the repeat group size minus this segment.
 * @param {string} baseKey
 * @param {number} others
 * @returns {string}
 */
function repeatOthersTooltip(baseKey, others) {
    return tp(baseKey, others);
}

/**
 * Builds clickable propagate control in the status column (above validate).
 * Priority: import-fuzzy badge wins; propagate button hidden when repeatCount &lt; 2.
 * Lime (`.propagated`) = active link family (child with propagatedFrom, or source
 * with at least one linked child). Grey (`.repeat`) = repeats exist but not linked yet.
 * `.is-synced` = an unlinked group already shares this translation: the icon only
 * informs (no action, no shortcut hint). A linked head in that state unlinks
 * this segment instead, so a later repeat filled first can still leave the chain.
 *
 * @param {{ propagatedFrom?: string, repeatCount?: number, importFuzzy?: boolean, targetPlain?: string, isLinkedFamily?: boolean, isSynced?: boolean }} options
 * @returns {string}
 */
export function buildStatusCornerHtml({
    propagatedFrom = '',
    repeatCount = 0,
    importFuzzy = false,
    targetPlain = '',
    isLinkedFamily = false,
    isSynced = false
} = {}) {
    if (importFuzzy || repeatCount < 2) return '';

    const isChild = Boolean(propagatedFrom);
    const isLinked = isChild || Boolean(isLinkedFamily);
    // A later repeat filled first becomes the chain head. When the group is
    // already in sync, that head has nothing to re-propagate, so the click
    // unlinks this segment instead of doing nothing.
    const unlinkHead = !isChild && isLinked && Boolean(isSynced);
    const unlinkThis = isChild || unlinkHead;
    // Unlinked in-sync groups stay informational (click would change nothing).
    const synced = !isChild && Boolean(isSynced) && !unlinkHead;
    const others = Math.max(1, repeatCount - 1);
    let tooltip;
    if (isChild) {
        tooltip = t('editor_propagated_aria');
    } else if (unlinkHead) {
        tooltip = repeatOthersTooltip('editor_repeat_linked_unlink_aria', others);
    } else if (isLinked) {
        tooltip = repeatOthersTooltip(
            synced ? 'editor_repeat_linked_synced_aria' : 'editor_repeat_linked_aria',
            others
        );
    } else {
        tooltip = repeatOthersTooltip(
            synced ? 'editor_repeat_synced_aria' : 'editor_repeat_source_aria',
            others
        );
    }

    const classes = ['status-corner', 'status-propagate-btn', isLinked ? 'propagated' : 'repeat'];
    if (synced) classes.push('is-synced');
    let stateAttrs = unlinkThis ? ' data-propagate-mode="unlink"' : '';
    if (!String(targetPlain ?? '').trim()) {
        tooltip = repeatOthersTooltip('editor_repeat_need_target_aria', others);
        stateAttrs = ' disabled aria-disabled="true"';
    } else if (synced) {
        stateAttrs = ' aria-disabled="true"';
    }

    return `<button type="button" class="${classes.join(' ')}" data-action="propagate-repeats" data-tooltip-base="${tooltip}" data-tooltip="${tooltip}" aria-label="${tooltip}"${stateAttrs}>${PROPAGATE_ICON_SVG}</button>`;
}

/**
 * Re-renders the propagate button on one row from precomputed group state.
 * @param {HTMLElement} row
 * @param {{ isLinkedFamily: boolean, isSynced: boolean }} groupState
 */
function renderStatusCorner(row, { isLinkedFamily, isSynced }) {
    const statusEl = row.querySelector('.segment-status');
    if (!statusEl) return;

    statusEl.querySelectorAll('.status-propagate-btn').forEach((el) => el.remove());

    // Visible import Fuzzy suppresses propagate; AI corner does not (propagate offsets below AI).
    const importFuzzy = Boolean(
        statusEl.querySelector('.import-fuzzy-corner:not([hidden])')
    );
    const html = buildStatusCornerHtml({
        propagatedFrom: row.dataset.propagatedFrom || '',
        repeatCount: Number(row.dataset.repeatCount) || 0,
        importFuzzy,
        targetPlain: row.dataset.targetPlain || '',
        isLinkedFamily,
        isSynced
    });

    if (!html) return;

    const actions = statusEl.querySelector('.status-actions') || statusEl;
    const validateBtn = actions.querySelector('.status-check-btn');
    if (validateBtn) {
        validateBtn.insertAdjacentHTML('beforebegin', html);
    } else {
        actions.insertAdjacentHTML('beforeend', html);
    }
}

/**
 * Refreshes the propagate button on a live row and on every other row with the
 * same source: link and sync state belong to the whole repeat group, so one
 * edit (or propagation fill) can change the icon on its siblings.
 * @param {HTMLElement} row
 */
export function refreshSegmentStatusCorner(row) {
    if (!row) return;

    const sourcePlain = row.dataset.sourcePlain || '';
    const group = sourcePlain && (Number(row.dataset.repeatCount) || 0) >= 2
        ? [...document.querySelectorAll('#editor-container .segment-row')]
            .filter((other) => (other.dataset.sourcePlain || '') === sourcePlain)
        : [row];

    const isSynced = isRepeatGroupInSync(group.map((other) => other.dataset.targetPlain || ''));
    const linkedSourceKeys = new Set(
        group.map((other) => other.dataset.propagatedFrom || '').filter(Boolean)
    );

    for (const groupRow of group) {
        const key = buildSegmentKey(groupRow.dataset.blockId, groupRow.dataset.sentenceIndex);
        renderStatusCorner(groupRow, {
            isLinkedFamily: !groupRow.dataset.propagatedFrom && linkedSourceKeys.has(key),
            isSynced
        });
    }

    import('./shortcutTooltips.js').then((module) => module.refreshEditorShortcutTooltips());
}

/**
 * Stores the target snapshot taken at validation time (used to detect edits).
 * @param {HTMLElement} row
 */
export function captureValidatedTargetPlain(row) {
    if (!row) return;

    const targetBox = row.querySelector('.text-box.target-editor');
    const plain = targetBox
        ? extractPlainTextFromElement(targetBox, getEditorTagProfile())
        : row.dataset.targetPlain || '';
    row.dataset.validatedTargetPlain = plain;
}

/**
 * Clears validation when the user edits a previously validated segment.
 * @param {HTMLElement} row
 * @returns {boolean} True when validation was cleared on this edit.
 */
export function maybeUnvalidateOnEdit(row) {
    if (!row || row.dataset.validated !== 'true') return false;

    const targetBox = row.querySelector('.text-box.target-editor');
    const newPlain = targetBox
        ? extractPlainTextFromElement(targetBox, getEditorTagProfile())
        : row.dataset.targetPlain || '';
    const validatedPlain = row.dataset.validatedTargetPlain ?? row.dataset.lastPersistedPlain ?? '';

    if (newPlain === validatedPlain) return false;

    row.dataset.validated = 'false';
    delete row.dataset.validatedTargetPlain;
    row.querySelector('.status-check')?.classList.remove('validated');
    row.querySelector('[data-action="toggle-validate"]')?.setAttribute('aria-pressed', 'false');

    const segmentId = Number(row.dataset.segmentId);
    if (segmentId) {
        const blockId = Number(row.dataset.blockId);
        const sentenceIndex = Number(row.dataset.sentenceIndex);

        updateSegmentValidated(segmentId, false);
        writeTargetToDocumentBlocks(getState('documentBlocks'), blockId, sentenceIndex, newPlain, { validated: false });
    }

    updateStatsDisplay();
    syncSegmentStatusA11y(row);
    import('./previewPanel.js').then((mod) => mod.refreshPreviewBulkTargets()).catch(() => {});
    return true;
}

/**
 * Writes propagation link fields on one row and, when it has a Dexie id, persists them.
 * @param {HTMLElement} row
 * @param {string} propagatedFrom
 * @param {boolean} locked
 */
async function writePropagationLink(row, propagatedFrom, locked) {
    row.dataset.propagatedFrom = propagatedFrom;
    row.dataset.propagationLocked = locked ? 'true' : 'false';

    const segmentId = Number(row.dataset.segmentId);
    if (!segmentId) return;

    await updateSegmentPropagation(segmentId, {
        propagatedFrom,
        propagationLocked: locked,
        silent: true
    });
}

/**
 * Disconnects a propagated child from its link chain (validate-time "only this segment").
 * @param {HTMLElement} row
 */
export async function lockPropagationOnSegment(row) {
    if (!row?.dataset.propagatedFrom) return;

    await writePropagationLink(row, '', true);
    refreshSegmentStatusCorner(row);
}

/**
 * Drops a chain head out of the family. The earliest remaining member becomes
 * the new head so the other repeats stay linked to each other. The detached
 * row is locked so a later validate does not pull it back in.
 * @param {HTMLElement} row
 */
async function detachPropagationHead(row) {
    const headKey = buildSegmentKey(row.dataset.blockId, row.dataset.sentenceIndex);
    if (!headKey || headKey === '-') return;

    const children = [...document.querySelectorAll('#editor-container .segment-row')]
        .filter((other) => (other.dataset.propagatedFrom || '') === headKey);
    if (!children.length) return;

    const newHead = children[0];
    const newHeadKey = buildSegmentKey(newHead.dataset.blockId, newHead.dataset.sentenceIndex);
    await writePropagationLink(newHead, '', false);
    for (const child of children.slice(1)) {
        await writePropagationLink(child, newHeadKey, false);
    }
    await writePropagationLink(row, '', true);
    refreshSegmentStatusCorner(row);
}

/**
 * Unlinks this segment whether it is a linked child or the chain head.
 * A head with no children is left alone.
 * @param {HTMLElement} row
 */
export async function releaseSegmentFromLink(row) {
    if (!row) return;
    if (row.dataset.propagatedFrom) {
        await lockPropagationOnSegment(row);
        return;
    }
    await detachPropagationHead(row);
}

/**
 * Returns the active segment row and its target contenteditable.
 * @returns {{ row: HTMLElement, targetBox: HTMLElement } | null}
 */
export function getActiveSegmentTarget() {
    const row = document.querySelector('#editor-container .segment-row.state-active');
    const targetBox = row?.querySelector('.text-box.target-editor');
    if (!row || !targetBox) return null;
    return { row, targetBox };
}

/**
 * Inserts or replaces text in the active segment target field.
 * @param {string} text
 * @param {{ mode?: 'replace' | 'insert', aiDraft?: boolean, aiMeta?: object|null, forceUnvalidated?: boolean }} [options]
 */
export async function insertIntoActiveSegment(text, { mode = 'replace', aiDraft = false, aiMeta = null, forceUnvalidated = false } = {}) {
    const { isCurrentAiJobLocked } = await import('../core/ai/aiJobLockStore.js');
    if (isCurrentAiJobLocked()) return false;

    const active = getActiveSegmentTarget();
    if (!active || !text) return false;

    const { row, targetBox } = active;
    pushToUndoStack();

    let newText = text;
    if (mode === 'insert') {
        const profile = getEditorTagProfile();
        const plain = extractPlainTextFromElement(targetBox, profile);
        const { start: insertAt } = getCanonicalSelectionOffsets(targetBox, profile);
        newText = `${plain.slice(0, insertAt)}${text}${plain.slice(insertAt)}`;
    }

    targetBox.innerHTML = renderInlineTokens(newText, getEditorTagProfile(), getTargetEditorRenderOptions());
    row.dataset.targetPlain = newText;

    let validated = row.dataset.validated === 'true';
    if (forceUnvalidated || aiDraft) {
        validated = false;
        row.dataset.validated = 'false';
        delete row.dataset.validatedTargetPlain;
        row.querySelector('.status-check')?.classList.remove('validated');
        row.querySelector('[data-action="toggle-validate"]')?.setAttribute('aria-pressed', 'false');
    } else if (maybeUnvalidateOnEdit(row)) {
        validated = false;
    }
    syncSegmentStatusA11y(row);
    import('./editorFilter.js').then(({ applyEditorFilters }) => applyEditorFilters());

    const charCount = row.querySelector('.segment-meta-target .char-count');
    if (charCount) charCount.textContent = String(newText.length);

    showAutosaveSaving();

    const segmentId = Number(row.dataset.segmentId);
    const blockId = Number(row.dataset.blockId);
    const sentenceIndex = Number(row.dataset.sentenceIndex);

    const priorFallback = row.dataset.lastPersistedPlain ?? '';
    const existingAiDraft = row.dataset.aiDraft === 'true';
    const isReplaceNonAi = mode === 'replace' && !aiDraft;
    const isInsertIntoAi = mode === 'insert' && !aiDraft && existingAiDraft;
    const effectiveAiDraft = aiDraft ? true : isInsertIntoAi;

    let metaForStore;
    if (aiDraft) {
        metaForStore = normalizeAiMeta({
            ...(aiMeta || {}),
            generatedTarget: newText,
            priorTarget:
                aiMeta && typeof aiMeta.priorTarget === 'string'
                    ? aiMeta.priorTarget
                    : priorFallback,
            userEdited: false
        });
    } else if (isReplaceNonAi) {
        metaForStore = null;
    } else if (isInsertIntoAi) {
        const generated = row.dataset.aiGeneratedTarget;
        metaForStore = generated !== undefined
            ? normalizeAiMeta({
                runId: row.dataset.aiRunId,
                generatedTarget: generated,
                priorTarget: row.dataset.aiPriorTarget ?? '',
                userEdited: newText !== generated
            })
            : undefined;
    }

    if (aiDraft && metaForStore) {
        applyAiDraftDatasets(row, true, metaForStore);
    } else if (isReplaceNonAi) {
        applyAiDraftDatasets(row, false, null);
    } else if (isInsertIntoAi && metaForStore) {
        applyAiDraftDatasets(row, true, metaForStore);
    }
    refreshSegmentStatusCorner(row);
    refreshAiDraftBadge(row);

    const storeAiOptions = isReplaceNonAi
        ? { aiDraft: false, aiMeta: null }
        : effectiveAiDraft
            ? { aiDraft: true, ...(metaForStore !== undefined ? { aiMeta: metaForStore } : {}) }
            : {};

    await updateSegmentTarget(segmentId, newText, {
        validated,
        ...storeAiOptions,
        silent: false
    });
    writeTargetToDocumentBlocks(getState('documentBlocks'), blockId, sentenceIndex, newText, { validated });
    row.dataset.lastPersistedPlain = newText;

    updateStatsDisplay();
    showAutosaveSaved();
    import('./previewPanel.js').then((mod) => mod.refreshPreviewBulkTargets()).catch(() => {});
    targetBox.focus();
    return true;
}

/**
 * Syncs AI draft dataset flags used by badges, filters, and conditional revert.
 * @param {HTMLElement} row
 * @param {boolean} aiDraft
 * @param {import('../core/ai/aiProvenance.js').AiMeta|null} [aiMeta]
 */
export function applyAiDraftDatasets(row, aiDraft, aiMeta = null) {
    if (!row) return;
    const meta = normalizeAiMeta(aiMeta);
    if (!aiDraft) {
        row.dataset.aiDraft = 'false';
        delete row.dataset.aiRunId;
        delete row.dataset.aiGeneratedTarget;
        delete row.dataset.aiPriorTarget;
        delete row.dataset.aiUserEdited;
        row.classList.remove('is-ai-draft', 'is-ai-draft-edited');
        return;
    }

    row.dataset.aiDraft = 'true';
    row.classList.add('is-ai-draft');
    if (!meta) {
        row.classList.remove('is-ai-draft-edited');
        return;
    }

    if (meta.runId) row.dataset.aiRunId = meta.runId;
    else delete row.dataset.aiRunId;
    if (meta.generatedTarget !== undefined) row.dataset.aiGeneratedTarget = meta.generatedTarget;
    else delete row.dataset.aiGeneratedTarget;
    if (meta.priorTarget !== undefined) row.dataset.aiPriorTarget = meta.priorTarget;
    else delete row.dataset.aiPriorTarget;
    row.dataset.aiUserEdited = meta.userEdited ? 'true' : 'false';
    row.classList.toggle('is-ai-draft-edited', Boolean(meta.userEdited));
}

/**
 * Updates or removes the AI draft status corner (same slot family as import Fuzzy).
 * AI wins that top corner when present; propagate sits below it.
 * @param {HTMLElement} row
 */
export function refreshAiDraftBadge(row) {
    if (!row) return;
    row.querySelectorAll('.ai-draft-badge, .ai-draft-corner').forEach((el) => el.remove());

    const statusEl = row.querySelector('.segment-status');
    if (!statusEl) {
        row.classList.remove('is-ai-draft', 'is-ai-draft-edited', 'has-ai-draft-corner');
        return;
    }

    if (row.dataset.aiDraft !== 'true') {
        row.classList.remove('is-ai-draft', 'is-ai-draft-edited', 'has-ai-draft-corner');
        statusEl.classList.remove('has-ai-draft-corner');
        statusEl.querySelectorAll('.import-fuzzy-corner').forEach((el) => {
            el.hidden = false;
        });
        return;
    }

    const validated = row.dataset.validated === 'true';
    const edited =
        row.dataset.aiUserEdited === 'true' ||
        (row.dataset.aiGeneratedTarget !== undefined &&
            (row.dataset.targetPlain || '') !== (row.dataset.aiGeneratedTarget || ''));

    row.classList.add('is-ai-draft');
    row.classList.toggle('is-ai-draft-edited', edited);
    row.classList.add('has-ai-draft-corner');
    statusEl.classList.add('has-ai-draft-corner');

    // Only AI in the Fuzzy corner slot (hide import Fuzzy while an AI draft is active).
    statusEl.querySelectorAll('.import-fuzzy-corner').forEach((el) => {
        el.hidden = true;
    });

    const corner = document.createElement('div');
    const cornerClasses = [
        'ai-draft-corner',
        edited ? 'is-edited' : '',
        validated ? 'is-validated' : ''
    ].filter(Boolean).join(' ');
    corner.className = cornerClasses;
    corner.textContent = t('editor_ai_draft_badge');
    const tip = validated
        ? (edited ? t('editor_ai_draft_badge_validated_edited_aria') : t('editor_ai_draft_badge_validated_aria'))
        : (edited ? t('editor_ai_draft_badge_edited_aria') : t('editor_ai_draft_badge_aria'));
    corner.title = tip;
    corner.setAttribute('aria-label', tip);

    const actions = statusEl.querySelector('.status-actions');
    if (actions) {
        statusEl.insertBefore(corner, actions);
    } else {
        statusEl.prepend(corner);
    }
}

/**
 * Writes target text into a specific segment row (propagation draft; does not validate).
 * @param {HTMLElement} row
 * @param {string} text
 * @param {{ propagatedFrom?: string }} [options]
 * @returns {Promise<boolean>}
 */
export async function writeTargetToSegmentRow(row, text, options = {}) {
    if (!row) return false;

    const targetBox = row.querySelector('.text-box.target-editor');
    if (!targetBox) return false;

    const newText = text ?? '';
    targetBox.innerHTML = renderInlineTokens(newText, getEditorTagProfile(), getTargetEditorRenderOptions());
    row.dataset.targetPlain = newText;
    row.dataset.lastPersistedPlain = newText;

    const charCount = row.querySelector('.segment-meta-target .char-count');
    if (charCount) charCount.textContent = String(newText.length);

    const segmentId = Number(row.dataset.segmentId);
    if (!segmentId) return true;

    const blockId = Number(row.dataset.blockId);
    const sentenceIndex = Number(row.dataset.sentenceIndex);
    const validated = row.dataset.validated === 'true';

    await updateSegmentTarget(segmentId, newText, { validated, silent: true });
    writeTargetToDocumentBlocks(getState('documentBlocks'), blockId, sentenceIndex, newText, { validated });

    if (options.propagatedFrom !== undefined) {
        row.dataset.propagatedFrom = options.propagatedFrom;
        row.dataset.propagationLocked = 'false';
        await updateSegmentPropagation(segmentId, {
            propagatedFrom: options.propagatedFrom,
            propagationLocked: false,
            silent: true
        });
    }

    refreshSegmentStatusCorner(row);
    syncSegmentStatusA11y(row);
    return true;
}
