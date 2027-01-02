// src/ui/feedbackPanel.js
// Constructive review Feedback tab: lean categorized peer notes + report export.

import { getState } from '../core/state.js';
import { t, tp, updateUIStrings } from '../core/i18n.js';
import { getDb } from '../core/db.js';
import { fetchProjectSegments, fetchProjectFiles } from '../core/projectStore.js';
import {
    addFeedbackItem,
    updateFeedbackItem,
    deleteFeedbackItem,
    fetchProjectFeedback,
    hasCapturedReviewPrevious,
    segmentTargetChangedInReview
} from '../core/feedbackStore.js';
import {
    FEEDBACK_CATEGORIES,
    FEEDBACK_SEVERITIES,
    FEEDBACK_DEFAULT_CATEGORY,
    FEEDBACK_DEFAULT_SEVERITY,
    feedbackCategoryLabelKey,
    feedbackCategoryHintKey,
    feedbackSeverityLabelKey,
    feedbackSeverityHintKey,
    compareFeedbackSeverityDesc
} from '../core/feedbackTaxonomy.js';
import { buildFeedbackReportHtml } from '../core/feedbackReport.js';
import { buildReviewDiffHtml, escapeHtml } from '../core/feedbackDiff.js';
import { downloadBlob, showConfirm } from '../core/fileManager.js';
import { navigateToSegmentById } from './editor.js';
import {
    getActiveSegmentId as getStoreActiveSegmentId,
    getAllEditorSegments,
    flushMountedTargetToStore
} from './editorStore.js';
import { buildTipCharacterBlock } from './brandCharacters.js';
import { createListPicker } from './listPicker.js';
import { showFeedbackInlineError } from './inlineNotice.js';

let panelEventsBound = false;
/** Guards against nested refresh while ensureFirstSegmentActive re-enters the panel. */
let feedbackRefreshInFlight = false;
/** @type {number|null} */
let refreshTimer = null;

/**
 * In-progress compose form (survives panel refresh while the same segment stays active).
 * @type {{
 *   segmentId: number,
 *   editId: number,
 *   category: string,
 *   severity: string,
 *   comment: string
 * }|null}
 */
let composeState = null;

/** Pencil tip points down-left (standard edit affordance). */
const EDIT_PENCIL_SVG =
    '<svg class="feedback-item-edit-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>';

const INFO_ICON_SVG =
    '<svg class="icon-info" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="10"></circle><line x1="12" y1="16" x2="12" y2="12"></line><line x1="12" y1="8" x2="12.01" y2="8"></line></svg>';

/**
 * @returns {boolean}
 */
export function isFeedbackTabActive() {
    const panel = document.getElementById('tab-feedback');
    return Boolean(panel && !panel.classList.contains('is-hidden'));
}

/**
 * @returns {number|null}
 */
function getActiveSegmentId() {
    const storeId = getStoreActiveSegmentId();
    if (Number.isFinite(storeId) && storeId > 0) return storeId;
    const row = document.querySelector('#editor-container .segment-row.state-active');
    const id = Number(row?.dataset.segmentId);
    return Number.isFinite(id) && id > 0 ? id : null;
}

/**
 * @returns {HTMLElement|null}
 */
function getPanelBody() {
    return document.querySelector('#feedback-panel .mode-panel-body');
}

/**
 * Edited-in-review segments that still lack feedback (active segment excluded when known).
 * @param {Array<{ id?: number, target?: string, reviewPreviousTarget?: string|null }>} segments
 * @param {Array<{ segmentId?: number }>} items
 * @param {number|null} [activeSegmentId]
 * @returns {object[]}
 */
function listOrphanEditedSegments(segments, items, activeSegmentId = getActiveSegmentId()) {
    const feedbackSegIds = new Set((items || []).map((item) => Number(item.segmentId)));
    return (segments || []).filter((seg) => {
        const id = Number(seg.id);
        if (activeSegmentId && id === activeSegmentId) return false;
        return segmentTargetChangedInReview(seg) && !feedbackSegIds.has(id);
    });
}

/**
 * Show Feedback header (Export) when there is feedback or orphan edits to report.
 * @param {Array<object>} items
 * @param {Array<object>} segments
 * @returns {boolean}
 */
function shouldShowFeedbackHeader(items, segments) {
    if ((items || []).length > 0) return true;
    return listOrphanEditedSegments(segments, items).length > 0;
}

function clearComposeState() {
    composeState = null;
}

/**
 * Opens compose for a segment (new note or edit existing).
 * @param {number} segmentId
 * @param {object} [item]
 */
function beginCompose(segmentId, item = null) {
    composeState = {
        segmentId: Number(segmentId),
        editId: item?.id ? Number(item.id) : 0,
        category: item?.category || FEEDBACK_DEFAULT_CATEGORY,
        severity: item?.severity || FEEDBACK_DEFAULT_SEVERITY,
        comment: item?.comment || ''
    };
}

/**
 * If compose is open for a different segment than the active one, close it.
 * @returns {boolean} true when compose was closed due to a segment switch
 */
function syncComposeWithActiveSegment() {
    if (!composeState) return false;
    const activeId = getActiveSegmentId();
    if (activeId && activeId === composeState.segmentId) return false;
    clearComposeState();
    return true;
}

/**
 * Captures draft fields from the live form into composeState.
 * @param {HTMLFormElement} form
 */
function persistComposeFromForm(form) {
    if (!composeState || !(form instanceof HTMLFormElement)) return;
    const categoryPicker = /** @type {HTMLElement & { value?: string }} */ (
        form.querySelector('[data-feedback-category]')
    );
    const severityPicker = /** @type {HTMLElement & { value?: string }} */ (
        form.querySelector('[data-feedback-severity]')
    );
    const comment = /** @type {HTMLTextAreaElement|null} */ (
        form.querySelector('[data-feedback-comment]')
    )?.value;
    composeState.category =
        categoryPicker?.value || categoryPicker?.dataset?.value || composeState.category;
    composeState.severity =
        severityPicker?.value || severityPicker?.dataset?.value || composeState.severity;
    composeState.comment = comment ?? composeState.comment;
    composeState.editId = Number(form.dataset.editId) || 0;
}

/**
 * Compact (i) next to the selected picker value (not the field label).
 * @param {string} text
 * @returns {HTMLButtonElement}
 */
function createHintButton(text) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'ai-hint-btn feedback-hint-btn';
    btn.setAttribute('data-tooltip', text);
    btn.setAttribute('aria-label', text);
    btn.innerHTML = INFO_ICON_SVG;
    btn.addEventListener('click', (event) => {
        event.preventDefault();
        event.stopPropagation();
    });
    return btn;
}

/**
 * Updates the (i) tooltips to match the selected category/severity.
 * @param {HTMLElement} form
 */
function syncPickerHintButtons(form) {
    const categoryPicker = form.querySelector('[data-feedback-category]');
    const severityPicker = form.querySelector('[data-feedback-severity]');
    const categoryHint = form.querySelector('[data-feedback-category-info]');
    const severityHint = form.querySelector('[data-feedback-severity-info]');

    if (categoryPicker && categoryHint) {
        const key = feedbackCategoryHintKey(/** @type {HTMLElement} */ (categoryPicker).value);
        const text = key ? t(key) : '';
        categoryHint.setAttribute('data-tooltip', text);
        categoryHint.setAttribute('aria-label', text);
    }
    if (severityPicker && severityHint) {
        const key = feedbackSeverityHintKey(/** @type {HTMLElement} */ (severityPicker).value);
        const text = key ? t(key) : '';
        severityHint.setAttribute('data-tooltip', text);
        severityHint.setAttribute('aria-label', text);
    }
}

/**
 * Severity does not apply to Kudos — hide the field.
 * Uses `.is-hidden` (display:none !important) because `.feedback-field { display:flex }`
 * overrides the native `[hidden]` attribute in this stylesheet.
 * @param {HTMLElement} form
 */
function syncSeverityFieldVisibility(form) {
    const categoryPicker = /** @type {HTMLElement & { value?: string }} */ (
        form.querySelector('[data-feedback-category]')
    );
    const severityField = form.querySelector('[data-feedback-severity-field]');
    if (!severityField) return;
    const category = categoryPicker?.value || categoryPicker?.dataset?.value || '';
    const hide = category === 'kudos';
    severityField.hidden = hide;
    severityField.classList.toggle('is-hidden', hide);
    severityField.setAttribute('aria-hidden', hide ? 'true' : 'false');
}

/**
 * @param {object} [item]
 * @returns {HTMLFormElement}
 */
function createFeedbackForm(item = null) {
    const draft = composeState;
    const isEdit = Boolean(item?.id) || Boolean(draft?.editId);
    const category = draft?.category || item?.category || FEEDBACK_DEFAULT_CATEGORY;
    const severity = draft?.severity || item?.severity || FEEDBACK_DEFAULT_SEVERITY;
    const comment = draft?.comment ?? item?.comment ?? '';
    const editId = draft?.editId || item?.id || 0;

    const form = document.createElement('form');
    form.className = 'feedback-form';
    form.dataset.feedbackForm = '1';
    form.dataset.editId = editId ? String(editId) : '';

    const title = document.createElement('h3');
    title.className = 'feedback-form-title';
    title.textContent = isEdit ? t('editor_feedback_form_edit_title') : t('editor_feedback_form_add_title');
    form.appendChild(title);

    const row = document.createElement('div');
    row.className = 'feedback-form-row';

    const categoryField = document.createElement('div');
    categoryField.className = 'feedback-field';
    const categoryLabel = document.createElement('span');
    categoryLabel.className = 'feedback-label';
    categoryLabel.textContent = t('editor_feedback_category_label');
    const categoryPickerRow = document.createElement('div');
    categoryPickerRow.className = 'feedback-picker-row';
    const categoryPicker = createListPicker({
        id: 'feedback-category-picker',
        value: category,
        ariaLabel: t('editor_feedback_category_label'),
        options: FEEDBACK_CATEGORIES.map((id) => ({
            value: id,
            label: t(feedbackCategoryLabelKey(id))
        })),
        onChange: () => {
            syncPickerHintButtons(form);
            syncSeverityFieldVisibility(form);
            persistComposeFromForm(form);
        },
        className: 'list-picker--feedback'
    });
    categoryPicker.dataset.feedbackCategory = '1';
    const categoryInfo = createHintButton(t(feedbackCategoryHintKey(category)));
    categoryInfo.dataset.feedbackCategoryInfo = '1';
    categoryPickerRow.append(categoryPicker, categoryInfo);
    categoryField.append(categoryLabel, categoryPickerRow);

    const severityField = document.createElement('div');
    severityField.className = 'feedback-field';
    severityField.dataset.feedbackSeverityField = '1';
    const severityLabel = document.createElement('span');
    severityLabel.className = 'feedback-label';
    severityLabel.textContent = t('editor_feedback_severity_label');
    const severityPickerRow = document.createElement('div');
    severityPickerRow.className = 'feedback-picker-row';
    const severityPicker = createListPicker({
        id: 'feedback-severity-picker',
        value: severity,
        ariaLabel: t('editor_feedback_severity_label'),
        options: FEEDBACK_SEVERITIES.map((id) => ({
            value: id,
            label: t(feedbackSeverityLabelKey(id))
        })),
        onChange: () => {
            syncPickerHintButtons(form);
            persistComposeFromForm(form);
        },
        className: 'list-picker--feedback'
    });
    severityPicker.dataset.feedbackSeverity = '1';
    const severityInfo = createHintButton(t(feedbackSeverityHintKey(severity)));
    severityInfo.dataset.feedbackSeverityInfo = '1';
    severityPickerRow.append(severityPicker, severityInfo);
    severityField.append(severityLabel, severityPickerRow);

    row.append(categoryField, severityField);
    form.appendChild(row);

    const commentField = document.createElement('div');
    commentField.className = 'feedback-field';
    const commentLabel = document.createElement('label');
    commentLabel.className = 'feedback-label';
    commentLabel.htmlFor = 'feedback-comment-input';
    commentLabel.textContent = t('editor_feedback_comment_label');
    const textarea = document.createElement('textarea');
    textarea.id = 'feedback-comment-input';
    textarea.className = 'feedback-comment';
    textarea.rows = 5;
    textarea.dataset.feedbackComment = '1';
    textarea.placeholder = t('editor_feedback_comment_placeholder');
    textarea.value = comment;
    textarea.setAttribute('aria-describedby', 'feedback-comment-error');
    const commentError = document.createElement('p');
    commentError.id = 'feedback-comment-error';
    commentError.className = 'feedback-field-error';
    commentError.hidden = true;
    commentError.setAttribute('role', 'alert');
    textarea.addEventListener('input', () => {
        textarea.classList.remove('is-invalid');
        textarea.removeAttribute('aria-invalid');
        commentError.hidden = true;
        commentError.textContent = '';
        persistComposeFromForm(form);
    });
    commentField.append(commentLabel, textarea, commentError);
    form.appendChild(commentField);
    form.noValidate = true;

    const actions = document.createElement('div');
    actions.className = 'feedback-form-actions';
    const submit = document.createElement('button');
    submit.type = 'submit';
    submit.className = 'btn-primary feedback-submit-btn feedback-add-btn-wide';
    submit.textContent = isEdit ? t('editor_feedback_form_save_btn') : t('editor_feedback_add_btn');
    actions.appendChild(submit);
    const cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.className = 'btn-secondary';
    cancel.dataset.feedbackCancelEdit = '1';
    cancel.textContent = t('editor_feedback_form_cancel_btn');
    actions.appendChild(cancel);
    form.appendChild(actions);

    syncPickerHintButtons(form);
    syncSeverityFieldVisibility(form);
    return form;
}

/**
 * @param {object[]} segments
 * @returns {Map<number, number>}
 */
function buildSegmentDisplayIndex(segments) {
    const map = new Map();
    (segments || []).forEach((seg, index) => {
        map.set(Number(seg.id), index + 1);
    });
    return map;
}

/**
 * Document order, then severity (strongest first) within a segment.
 * @param {object[]} items
 * @param {object[]} segments
 * @returns {object[]}
 */
function sortFeedbackForList(items, segments) {
    const order = new Map((segments || []).map((seg, index) => [Number(seg.id), index]));
    return items.slice().sort((a, b) => {
        const oa = order.has(Number(a.segmentId))
            ? order.get(Number(a.segmentId))
            : Number.MAX_SAFE_INTEGER;
        const ob = order.has(Number(b.segmentId))
            ? order.get(Number(b.segmentId))
            : Number.MAX_SAFE_INTEGER;
        if (oa !== ob) return oa - ob;
        return compareFeedbackSeverityDesc(a.severity, b.severity);
    });
}

/**
 * @param {object[]} segments
 * @returns {boolean}
 */
function projectHasAnyTranslatedTarget(segments) {
    return (segments || []).some((seg) => String(seg?.target ?? '').trim().length > 0);
}

/**
 * @param {object} item
 * @param {Map<number, object>} segmentById
 * @param {number|string} displayN
 * @returns {string}
 */
function buildItemCardHtml(item, segmentById, displayN) {
    const seg = segmentById.get(Number(item.segmentId));
    const prev = hasCapturedReviewPrevious(seg?.reviewPreviousTarget)
        ? String(seg.reviewPreviousTarget)
        : null;
    const current = String(seg?.target ?? '');
    const showDiff = prev !== null && prev !== current;
    const isKudos = item.category === 'kudos';
    const showNoChangeFlag = !showDiff && !isKudos;
    const catLabel = escapeHtml(t(feedbackCategoryLabelKey(item.category)));
    const sevLabel = isKudos ? '' : escapeHtml(t(feedbackSeverityLabelKey(item.severity)));
    const jumpAria = escapeHtml(
        t('editor_feedback_jump_aria').replace('{n}', String(displayN))
    );
    const severityClass = isKudos ? 'kudos' : escapeHtml(item.severity);

    return `
      <article class="feedback-item severity-${severityClass}${showNoChangeFlag ? ' is-no-change' : ''}" data-action="jump-feedback" data-feedback-id="${item.id}" data-segment-id="${item.segmentId}" title="${jumpAria}">
        <header class="feedback-item-header">
          <div class="feedback-item-meta">
            <span class="feedback-item-cat">${catLabel}</span>
            ${sevLabel ? `<span class="feedback-item-sev">${sevLabel}</span>` : ''}
            ${
                showNoChangeFlag
                    ? `<span class="feedback-item-flag">${escapeHtml(t('editor_feedback_no_change_flag'))}</span>`
                    : ''
            }
          </div>
          <div class="feedback-item-actions">
            <button type="button" class="btn-icon feedback-item-edit" data-action="edit-feedback" data-feedback-id="${item.id}" data-i18n-tooltip="editor_feedback_edit_tooltip" aria-label="${escapeHtml(t('editor_feedback_edit_tooltip'))}">${EDIT_PENCIL_SVG}</button>
            <button type="button" class="btn-icon feedback-item-delete" data-action="delete-feedback" data-feedback-id="${item.id}" data-i18n-tooltip="editor_feedback_delete_tooltip" aria-label="${escapeHtml(t('editor_feedback_delete_tooltip'))}">✕</button>
          </div>
        </header>
        <pre class="feedback-item-comment">${escapeHtml(item.comment)}</pre>
        ${
            showDiff
                ? `<div class="feedback-item-diff" aria-label="${escapeHtml(t('editor_feedback_diff_aria'))}">${buildReviewDiffHtml(prev, current)}</div>`
                : ''
        }
      </article>`;
}

/**
 * Notice for targets edited in review with no feedback yet.
 * Skips the active segment so editing-then-adding feedback is not nagged mid-flow.
 * Each orphan shows the same tag-safe previous→current diff as Feedback cards.
 * @param {object[]} segments
 * @param {object[]} items
 * @param {Map<number, number>} displayIndexById
 * @returns {HTMLElement|null}
 */
function buildEditedNoFeedbackNotice(segments, items, displayIndexById) {
    const orphans = listOrphanEditedSegments(segments, items);
    if (!orphans.length) return null;

    const notice = document.createElement('div');
    notice.className = 'feedback-orphan-edits';
    const lead = document.createElement('p');
    lead.className = 'feedback-orphan-edits-lead';
    const count = orphans.length;
    lead.textContent = tp('editor_feedback_edited_no_feedback_lead', count);
    notice.appendChild(lead);

    const list = document.createElement('div');
    list.className = 'feedback-orphan-edits-list';
    orphans.forEach((seg) => {
        const id = Number(seg.id);
        const n = displayIndexById.get(id) ?? '?';
        const card = document.createElement('button');
        card.type = 'button';
        card.className = 'feedback-orphan-edit-card';
        card.dataset.action = 'jump-feedback';
        card.dataset.segmentId = String(id);
        card.dataset.openFeedback = '1';
        card.setAttribute(
            'aria-label',
            t('editor_feedback_orphan_jump_aria').replace('{n}', String(n))
        );

        const heading = document.createElement('span');
        heading.className = 'feedback-orphan-edit-heading';
        heading.textContent = t('editor_feedback_segment_heading').replace('{n}', String(n));
        card.appendChild(heading);

        const prev = hasCapturedReviewPrevious(seg.reviewPreviousTarget)
            ? String(seg.reviewPreviousTarget)
            : null;
        const current = String(seg.target ?? '');
        if (prev !== null && prev !== current) {
            const diff = document.createElement('div');
            diff.className = 'feedback-item-diff feedback-orphan-edit-diff';
            diff.setAttribute('aria-hidden', 'true');
            diff.innerHTML = buildReviewDiffHtml(prev, current);
            card.appendChild(diff);
        }

        const hint = document.createElement('span');
        hint.className = 'feedback-orphan-edit-hint';
        hint.textContent = t('editor_feedback_orphan_add_hint');
        card.appendChild(hint);

        list.appendChild(card);
    });
    notice.appendChild(list);
    return notice;
}

/**
 * @param {object[]} items
 * @param {Map<number, object>} segmentById
 * @param {Map<number, number>} displayIndexById
 * @returns {string}
 */
function buildGroupedListHtml(items, segmentById, displayIndexById) {
    const parts = [];
    let lastSegId = null;

    items.forEach((item) => {
        const segId = Number(item.segmentId);
        const displayN = displayIndexById.get(segId) ?? '?';
        if (lastSegId !== null && lastSegId !== segId) {
            parts.push('<div class="feedback-segment-sep" role="separator" aria-hidden="true"></div>');
        }
        if (lastSegId !== segId) {
            const heading = escapeHtml(
                t('editor_feedback_segment_heading').replace('{n}', String(displayN))
            );
            parts.push(`
              <h4 class="feedback-segment-heading">
                <button type="button" class="feedback-segment-jump" data-action="jump-feedback" data-segment-id="${segId}">
                  ${heading}
                </button>
              </h4>`);
            lastSegId = segId;
        }
        parts.push(buildItemCardHtml(item, segmentById, displayN));
    });

    return parts.join('');
}

/**
 * @param {boolean} showHeader
 */
function syncFeedbackPanelHeader(showHeader) {
    const header = document.querySelector('#feedback-panel .panel-header');
    if (!header) return;

    header.hidden = !showHeader;
    header.classList.toggle('is-hidden', !showHeader);

    if (!showHeader) return;

    if (!header.querySelector('[data-feedback-export]')) {
        const exportBtn = document.createElement('button');
        exportBtn.type = 'button';
        exportBtn.className = 'btn-secondary feedback-export-btn';
        exportBtn.dataset.feedbackExport = '1';
        exportBtn.dataset.i18n = 'editor_feedback_export_btn';
        exportBtn.textContent = t('editor_feedback_export_btn');
        header.appendChild(exportBtn);
    }
}

/**
 * @param {HTMLElement} body
 * @param {{ leadKey?: string, bubbleKey: string, showAddButton?: boolean }} copy
 */
function renderIdle(body, copy) {
    body.replaceChildren();
    if (copy.leadKey) {
        const lead = document.createElement('p');
        lead.className = 'mode-panel-lead';
        lead.textContent = t(copy.leadKey);
        body.appendChild(lead);
    }
    if (copy.showAddButton) {
        const actions = document.createElement('div');
        actions.className = 'feedback-idle-actions';
        actions.innerHTML = `
          <button type="button" class="btn-primary feedback-add-btn-wide" data-action="open-feedback-form">
            ${escapeHtml(t('editor_feedback_add_btn'))}
          </button>`;
        body.appendChild(actions);
    }
    body.appendChild(
        buildTipCharacterBlock({
            bubbleKey: copy.bubbleKey,
            pose: 'pablo_explicando',
            className: 'brand-tip-block feedback-idle-character'
        })
    );
}

/**
 * @param {{ editItem?: object|null, showForm?: boolean, focusComment?: boolean }} [options]
 */
export async function refreshFeedbackPanel(options = {}) {
    const body = getPanelBody();
    if (!body) return;
    if (feedbackRefreshInFlight) return;

    if (refreshTimer) {
        clearTimeout(refreshTimer);
        refreshTimer = null;
    }

    feedbackRefreshInFlight = true;
    try {
        await refreshFeedbackPanelBody(options);
    } finally {
        feedbackRefreshInFlight = false;
    }
}

/**
 * Updates orphan notice + feedback list without remounting an open compose form.
 * @param {HTMLElement} body
 * @param {object[]} items
 * @param {object[]} segments
 * @param {Map<number, object>} segmentById
 * @param {Map<number, number>} displayIndexById
 * @param {boolean} showForm
 */
function renderFeedbackLiveRegions(body, items, segments, segmentById, displayIndexById, showForm) {
    let orphanSlot = body.querySelector('[data-feedback-orphan-slot]');
    if (!orphanSlot) {
        orphanSlot = document.createElement('div');
        orphanSlot.dataset.feedbackOrphanSlot = '1';
        const form = body.querySelector('[data-feedback-form]');
        if (form?.nextSibling) body.insertBefore(orphanSlot, form.nextSibling);
        else if (form) body.appendChild(orphanSlot);
        else body.prepend(orphanSlot);
    }
    orphanSlot.replaceChildren();
    const orphanNotice = buildEditedNoFeedbackNotice(segments, items, displayIndexById);
    if (orphanNotice) orphanSlot.appendChild(orphanNotice);

    let addSlot = body.querySelector('[data-feedback-add-slot]');
    if (!addSlot) {
        addSlot = document.createElement('div');
        addSlot.dataset.feedbackAddSlot = '1';
        orphanSlot.after(addSlot);
    }
    addSlot.replaceChildren();
    const hasItems = items.length > 0;
    if (hasItems && !showForm) {
        addSlot.innerHTML = `
          <div class="feedback-add-bar">
            <button type="button" class="btn-primary feedback-add-btn-wide" data-action="open-feedback-form">
              ${escapeHtml(t('editor_feedback_add_btn'))}
            </button>
          </div>`;
    }

    let listSlot = body.querySelector('[data-feedback-list-slot]');
    if (!listSlot) {
        listSlot = document.createElement('div');
        listSlot.dataset.feedbackListSlot = '1';
        addSlot.after(listSlot);
    }
    listSlot.replaceChildren();
    if (hasItems) {
        const list = document.createElement('div');
        list.className = 'feedback-list';
        list.innerHTML = buildGroupedListHtml(
            sortFeedbackForList(items, segments),
            segmentById,
            displayIndexById
        );
        listSlot.appendChild(list);
    }
}

/**
 * Light update while compose is open: badges + orphan/list only.
 */
async function patchFeedbackPanelWhileComposing() {
    const body = getPanelBody();
    if (!body || !composeState) return;

    const form = /** @type {HTMLFormElement|null} */ (body.querySelector('[data-feedback-form]'));
    if (form) persistComposeFromForm(form);

    syncComposeWithActiveSegment();
    if (!composeState) {
        await refreshFeedbackPanel();
        return;
    }

    const { currentProjectId } = getState();
    if (!currentProjectId) {
        clearComposeState();
        await refreshFeedbackPanel();
        return;
    }

    const [items, segments] = await Promise.all([
        fetchProjectFeedback(currentProjectId),
        fetchProjectSegments(currentProjectId)
    ]);
    const segmentById = new Map(segments.map((s) => [Number(s.id), s]));
    const displayIndexById = buildSegmentDisplayIndex(segments);
    syncFeedbackPanelHeader(shouldShowFeedbackHeader(items, segments));
    renderFeedbackLiveRegions(body, items, segments, segmentById, displayIndexById, true);
    updateUIStrings();
    await syncFeedbackRowIndicators();
}

/**
 * @param {{ editItem?: object|null, showForm?: boolean, focusComment?: boolean }} [options]
 */
async function refreshFeedbackPanelBody(options = {}) {
    const body = getPanelBody();
    if (!body) return;

    const { currentProjectId } = getState();

    if (!currentProjectId) {
        clearComposeState();
        syncFeedbackPanelHeader(false);
        renderIdle(body, {
            leadKey: 'editor_feedback_idle_lead_no_project',
            bubbleKey: 'editor_feedback_idle_bubble_no_project'
        });
        await syncFeedbackRowIndicators();
        return;
    }

    const { ensureFirstSegmentActive } = await import('./editor.js');
    ensureFirstSegmentActive();

    const existingForm = /** @type {HTMLFormElement|null} */ (
        body.querySelector('[data-feedback-form]')
    );
    if (existingForm && composeState) {
        persistComposeFromForm(existingForm);
    }

    syncComposeWithActiveSegment();

    const activeSegmentId = getActiveSegmentId();
    if (options.editItem) {
        beginCompose(Number(options.editItem.segmentId) || activeSegmentId, options.editItem);
    } else if (options.showForm === true && activeSegmentId) {
        if (!composeState || composeState.segmentId !== activeSegmentId) {
            beginCompose(activeSegmentId);
        }
    }

    const [items, segments] = await Promise.all([
        fetchProjectFeedback(currentProjectId),
        fetchProjectSegments(currentProjectId)
    ]);
    const { setReviewCommentSegmentIds } = await import('./editorFilter.js');
    setReviewCommentSegmentIds(items.map((item) => Number(item.segmentId)));

    const segmentById = new Map(segments.map((s) => [Number(s.id), s]));
    const displayIndexById = buildSegmentDisplayIndex(segments);
    const showForm = Boolean(composeState);
    const hasItems = items.length > 0;
    const focusComment = options.focusComment === true || options.showForm === true || Boolean(options.editItem);

    syncFeedbackPanelHeader(shouldShowFeedbackHeader(items, segments));

    if (!hasItems && !showForm) {
        const orphanNotice = buildEditedNoFeedbackNotice(segments, items, displayIndexById);
        if (orphanNotice) {
            body.replaceChildren();
            body.appendChild(orphanNotice);
            const addBar = document.createElement('div');
            addBar.className = 'feedback-add-bar';
            addBar.innerHTML = `
              <button type="button" class="btn-primary feedback-add-btn-wide" data-action="open-feedback-form">
                ${escapeHtml(t('editor_feedback_add_btn'))}
              </button>`;
            body.appendChild(addBar);
            updateUIStrings();
            await syncFeedbackRowIndicators();
            return;
        }

        const allEmpty =
            segments.length > 0 && !projectHasAnyTranslatedTarget(segments);
        renderIdle(body, {
            bubbleKey: allEmpty
                ? 'editor_feedback_idle_bubble_untranslated'
                : 'editor_feedback_idle_bubble',
            showAddButton: true
        });
        await syncFeedbackRowIndicators();
        return;
    }

    body.replaceChildren();

    if (showForm) {
        const editItem =
            composeState?.editId
                ? items.find((row) => Number(row.id) === composeState.editId) || {
                      id: composeState.editId,
                      category: composeState.category,
                      severity: composeState.severity,
                      comment: composeState.comment,
                      segmentId: composeState.segmentId
                  }
                : null;
        body.appendChild(createFeedbackForm(editItem));
    }

    renderFeedbackLiveRegions(body, items, segments, segmentById, displayIndexById, showForm);

    updateUIStrings();
    await syncFeedbackRowIndicators();

    if (showForm && focusComment) {
        body.querySelector('[data-feedback-comment]')?.focus();
    }
}

/**
 * Strips leftover review gutters/badges from segment rows (no overlay in the editor).
 */
export async function syncFeedbackRowIndicators() {
    document.querySelectorAll('#editor-container .segment-row-wrap').forEach((wrap) => {
        wrap.querySelector('.segment-feedback-gutter')?.remove();
        wrap.querySelector('.segment-review-changed')?.remove();
    });
}

/**
 * Opens the add-feedback form for the active segment (shortcut entry).
 */
export async function openFeedbackFormForActiveSegment() {
    if (
        typeof document !== 'undefined' &&
        document.body?.dataset?.mode !== 'review' &&
        document.body?.dataset?.review !== 'on'
    ) {
        return;
    }
    const { ensureFirstSegmentActive } = await import('./editor.js');
    ensureFirstSegmentActive();
    const activeId = getActiveSegmentId();
    if (!activeId) {
        showFeedbackInlineError(t('editor_feedback_need_segment_hint'));
        return;
    }
    document.querySelector('#editor-app [data-editor-tab="feedback"]')?.click();
    beginCompose(activeId);
    await refreshFeedbackPanel({ showForm: true, focusComment: true });
}

/**
 * @param {object} project
 * @param {object[]} segments
 * @param {object[]} feedback
 */
function downloadFeedbackReport(project, segments, feedback) {
    const html = buildFeedbackReportHtml({
        projectName: project?.name || project?.fileName || 'project',
        sourceLang: project?.sourceLang || '',
        targetLang: project?.targetLang || '',
        segments,
        feedback,
        t
    });

    const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
    const base = (project?.fileName || project?.name || 'review').replace(/\.[^.]+$/, '');
    downloadBlob(blob, `${base}-review-report.html`);
}

async function handleExportReport() {
    const { currentProjectId } = getState();
    if (!currentProjectId) {
        showFeedbackInlineError(t('editor_feedback_export_no_project'));
        return;
    }

    flushMountedTargetToStore();

    const [project, files, dbSegments, feedback] = await Promise.all([
        getDb().projects.get(currentProjectId),
        fetchProjectFiles(currentProjectId),
        fetchProjectSegments(currentProjectId, { allFiles: true }),
        fetchProjectFeedback(currentProjectId)
    ]);

    const filePathById = new Map(
        (files || []).map((f) => [Number(f.id), f.relativePath || f.fileName || ''])
    );
    const liveById = new Map(
        getAllEditorSegments().map((seg) => [Number(seg.id), seg])
    );
    const segments = dbSegments.map((dbSeg) => {
        const filePath = files.length > 1 ? (filePathById.get(Number(dbSeg.fileId)) || '') : '';
        const live = liveById.get(Number(dbSeg.id));
        if (!live) return filePath ? { ...dbSeg, filePath } : dbSeg;
        const dbTarget = String(dbSeg.target ?? '');
        const liveTarget = String(live.target ?? '');
        if (liveTarget === dbTarget) return filePath ? { ...dbSeg, filePath } : dbSeg;
        const reviewPreviousTarget = hasCapturedReviewPrevious(dbSeg.reviewPreviousTarget)
            ? dbSeg.reviewPreviousTarget
            : dbTarget;
        return {
            ...dbSeg,
            ...(filePath ? { filePath } : {}),
            target: liveTarget,
            reviewPreviousTarget
        };
    });

    const reportProject = files.length > 1
        ? { ...project, fileName: project?.name || project?.fileName || 'review' }
        : project;
    downloadFeedbackReport(reportProject, segments, feedback);
}

/**
 * @param {Event} event
 */
async function onPanelClick(event) {
    const target = event.target;
    if (!(target instanceof Element)) return;

    if (target.closest('[data-feedback-export]')) {
        event.preventDefault();
        await handleExportReport();
        return;
    }

    const openBtn = target.closest('[data-action="open-feedback-form"]');
    if (openBtn) {
        event.preventDefault();
        await openFeedbackFormForActiveSegment();
        return;
    }

    const cancelEdit = target.closest('[data-feedback-cancel-edit]');
    if (cancelEdit) {
        event.preventDefault();
        clearComposeState();
        await refreshFeedbackPanel();
        return;
    }

    const editBtn = target.closest('[data-action="edit-feedback"]');
    if (editBtn) {
        event.preventDefault();
        event.stopPropagation();
        const feedbackId = Number(editBtn.getAttribute('data-feedback-id'));
        const { currentProjectId } = getState();
        const items = await fetchProjectFeedback(currentProjectId);
        const item = items.find((row) => Number(row.id) === feedbackId);
        if (item) {
            beginCompose(Number(item.segmentId), item);
            await refreshFeedbackPanel({ editItem: item, showForm: true, focusComment: true });
        }
        return;
    }

    const deleteBtn = target.closest('[data-action="delete-feedback"]');
    if (deleteBtn) {
        event.preventDefault();
        event.stopPropagation();
        const feedbackId = Number(deleteBtn.getAttribute('data-feedback-id'));
        showConfirm(t('editor_feedback_delete_confirm'), async () => {
            await deleteFeedbackItem(feedbackId);
            if (composeState?.editId === feedbackId) clearComposeState();
            await refreshFeedbackPanel();
        });
        return;
    }

    const jumpBtn = target.closest('[data-action="jump-feedback"]');
    if (jumpBtn) {
        event.preventDefault();
        const segmentId = Number(jumpBtn.getAttribute('data-segment-id'));
        if (!segmentId) return;
        const openCompose = jumpBtn.getAttribute('data-open-feedback') === '1';
        navigateToSegmentById(segmentId, { flash: true });
        if (openCompose) {
            beginCompose(segmentId);
            await refreshFeedbackPanel({ showForm: true, focusComment: true });
        }
    }
}

/**
 * @param {Event} event
 */
async function onPanelSubmit(event) {
    const form = event.target;
    if (!(form instanceof HTMLFormElement) || !form.matches('[data-feedback-form]')) return;
    event.preventDefault();

    const { currentProjectId } = getState();
    const targetSegmentId = composeState?.segmentId || getActiveSegmentId();
    const editId = Number(form.dataset.editId) || 0;
    const categoryPicker = /** @type {HTMLElement & { value?: string }} */ (
        form.querySelector('[data-feedback-category]')
    );
    const severityPicker = /** @type {HTMLElement & { value?: string }} */ (
        form.querySelector('[data-feedback-severity]')
    );
    const category = categoryPicker?.value || categoryPicker?.dataset?.value;
    const severity = severityPicker?.value || severityPicker?.dataset?.value;
    const comment = /** @type {HTMLTextAreaElement|null} */ (form.querySelector('[data-feedback-comment]'))
        ?.value;

    if (!currentProjectId) return;

    if (editId) {
        const ok = await updateFeedbackItem(editId, { category, severity, comment });
        if (!ok) {
            const textarea = /** @type {HTMLTextAreaElement|null} */ (
                form.querySelector('[data-feedback-comment]')
            );
            const err = form.querySelector('#feedback-comment-error');
            if (textarea && !String(comment ?? '').trim()) {
                textarea.classList.add('is-invalid');
                textarea.setAttribute('aria-invalid', 'true');
                if (err instanceof HTMLElement) {
                    err.textContent = t('editor_feedback_comment_required');
                    err.hidden = false;
                }
                textarea.focus();
            } else {
                showFeedbackInlineError(t('editor_feedback_save_failed'));
            }
            return;
        }
        clearComposeState();
        await refreshFeedbackPanel();
        return;
    }

    if (!targetSegmentId) {
        showFeedbackInlineError(t('editor_feedback_need_segment_hint'));
        return;
    }

    if (!String(comment ?? '').trim()) {
        const textarea = /** @type {HTMLTextAreaElement|null} */ (
            form.querySelector('[data-feedback-comment]')
        );
        const err = form.querySelector('#feedback-comment-error');
        if (textarea) {
            textarea.classList.add('is-invalid');
            textarea.setAttribute('aria-invalid', 'true');
            if (err instanceof HTMLElement) {
                err.textContent = t('editor_feedback_comment_required');
                err.hidden = false;
            }
            textarea.focus();
        }
        return;
    }

    const id = await addFeedbackItem({
        projectId: currentProjectId,
        segmentId: targetSegmentId,
        category,
        severity,
        comment
    });
    if (!id) {
        showFeedbackInlineError(t('editor_feedback_save_failed'));
        return;
    }

    clearComposeState();
    await refreshFeedbackPanel();
}

/** Initializes Feedback panel (Review mode). */
export function initFeedbackPanel() {
    const panel = document.getElementById('feedback-panel');
    if (!panel || panelEventsBound) {
        void refreshFeedbackPanel();
        return;
    }

    panelEventsBound = true;
    panel.addEventListener('click', (event) => {
        void onPanelClick(event);
    });
    panel.addEventListener('submit', (event) => {
        void onPanelSubmit(event);
    });

    document.addEventListener('algoloc-language-changed', () => {
        if (isFeedbackTabActive()) void refreshFeedbackPanel();
    });

    void refreshFeedbackPanel();
}

/**
 * Debounced refresh when Feedback tab is open (after segment edits / activation).
 * Keeps an open compose form mounted; only patches list/orphan regions.
 */
export function scheduleFeedbackRefreshIfActive() {
    if (feedbackRefreshInFlight) return;
    if (
        !isFeedbackTabActive() &&
        document.body?.dataset?.mode !== 'review' &&
        document.body?.dataset?.review !== 'on'
    ) {
        return;
    }
    if (refreshTimer) clearTimeout(refreshTimer);
    refreshTimer = setTimeout(() => {
        refreshTimer = null;
        if (feedbackRefreshInFlight) return;
        void syncFeedbackRowIndicators();
        if (!isFeedbackTabActive()) return;
        if (composeState && getPanelBody()?.querySelector('[data-feedback-form]')) {
            void patchFeedbackPanelWhileComposing();
            return;
        }
        void refreshFeedbackPanel();
    }, 400);
}
