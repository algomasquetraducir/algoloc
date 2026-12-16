// Screenshot LQA. Pictures open this room. A document does not.

import source01 from '../../samples/screenshots/source-01.svg?raw';
import source02 from '../../samples/screenshots/source-02.svg?raw';
import target01 from '../../samples/screenshots/target-01.svg?raw';
import target02 from '../../samples/screenshots/target-02.svg?raw';
import { t, tp } from '../core/i18n.js';
import { downloadBlob } from '../core/fileManager.js';
import { createProject, getDb } from '../core/db.js';
import { createListPicker } from './listPicker.js';
import {
    FEEDBACK_CATEGORIES,
    FEEDBACK_SEVERITIES,
    FEEDBACK_DEFAULT_CATEGORY,
    FEEDBACK_DEFAULT_SEVERITY,
    feedbackCategoryHintKey,
    feedbackSeverityHintKey,
    feedbackCategoryLabelKey,
    feedbackSeverityLabelKey
} from '../core/feedbackTaxonomy.js';
import { buildScreenshotReportHtml, reportFilename } from '../core/screenshotReport.js';
import { createInfoHintButton } from './aiDomHelpers.js';

const SAMPLE_PAIRS = [
    { sourceName: 'source-01.svg', targetName: 'target-01.svg', sourceText: source01, targetText: target01 },
    { sourceName: 'source-02.svg', targetName: 'target-02.svg', sourceText: source02, targetText: target02 }
];

/** @type {Array<{ source: string, target: string, sourceName: string, targetName: string }>} */
let pairs = [];
/** @type {string[]} */
let ownedUrls = [];
/** @type {number} */
let projectId = 0;
let sampleFlag = false;
let projectTitle = '';

/** @type {'overview'|'review'|'setup'} */
let view = 'overview';
let pairIndex = 0;
/** @type {Set<number>} */
let cleared = new Set();
let scale = 1;
let panX = 0;
let panY = 0;
let spaceDown = false;
/** @type {'side'|'single'} */
let layoutMode = 'side';
let peekingSource = false;
let hideMarks = false;
let deleteArmed = false;
/** @type {number|null} */
let activeId = null;
let nextId = 1;
/** @type {Array<object>} */
let marks = [];

/** @type {Array<{ id: number, name: string, url: string, blob: Blob }>} */
let pool = [];
/** @type {Array<{ id: number, name: string, url: string, blob: Blob }>} */
let setupSources = [];
/** @type {Array<{ id: number, name: string, url: string, blob: Blob }>} */
let setupTargets = [];
let setupSeq = 1;

/** @type {object|null} */
let drag = null;

function escapeHtml(text) {
    return String(text)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}

function formatWhen(ts) {
    const time = Number(ts || 0);
    if (!time) return '';
    const lang = document.documentElement.lang === 'es' ? 'es' : 'en';
    return new Intl.DateTimeFormat(lang, {
        day: 'numeric',
        month: 'short',
        hour: 'numeric',
        minute: '2-digit'
    }).format(time);
}

function resetZoom() {
    scale = 1;
    panX = 0;
    panY = 0;
}

function releaseOwnedUrls() {
    ownedUrls.forEach((url) => URL.revokeObjectURL(url));
    ownedUrls = [];
}

function resetSession() {
    pairs = [];
    projectId = 0;
    sampleFlag = false;
    projectTitle = '';
    view = 'overview';
    pairIndex = 0;
    cleared = new Set();
    spaceDown = false;
    layoutMode = 'side';
    peekingSource = false;
    hideMarks = false;
    deleteArmed = false;
    activeId = null;
    nextId = 1;
    marks = [];
    pool = [];
    setupSources = [];
    setupTargets = [];
    drag = null;
    resetZoom();
}

async function persistNow() {
    const id = projectId;
    const payload = {
        sample: sampleFlag,
        marks: marks.map((mark) => ({ ...mark })),
        cleared: [...cleared]
    };
    if (!id) return;
    try {
        await getDb().projects.update(id, {
            lastModified: Date.now(),
            formatState: payload
        });
    } catch (error) {
        console.error('[AlgoLoc:screenshot persist]', error);
    }
}

function pairMarks(index = pairIndex) {
    return marks.filter((mark) => mark.pair === index);
}

function pairKind(index) {
    if (pairMarks(index).length) return 'issues';
    if (cleared.has(index)) return 'clear';
    return 'new';
}

function statusLabel(index) {
    const count = pairMarks(index).length;
    if (count >= 1) return tp('shot_status_issues', count, { n: count });
    if (cleared.has(index)) return t('shot_status_clear');
    return t('shot_status_new');
}

function reviewedCount() {
    return pairs.reduce((count, _pair, index) => count + (pairKind(index) === 'new' ? 0 : 1), 0);
}

function activeMark() {
    return marks.find((mark) => mark.id === activeId && mark.pair === pairIndex) || null;
}

function tipButton(action, label, tip, extra = '') {
    return `<button type="button" class="btn-secondary btn-panel-action" data-shot="${action}" data-tooltip="${escapeHtml(tip)}" aria-label="${escapeHtml(label)}"${extra}>${escapeHtml(label)}</button>`;
}

function currentProjectDisplayTitle() {
    return sampleFlag ? t('shot_example') : projectTitle;
}

function paintChrome() {
    const back = document.getElementById('screenshot-room-back');
    if (back) back.textContent = t(view === 'review' ? 'shot_back_pictures' : 'shot_back');
    const body = document.querySelector('.screenshot-room-body');
    const reviewing = view === 'review';
    body?.classList.toggle('is-overview', view !== 'review');
    body?.classList.toggle('is-setup', view === 'setup');
    body?.classList.toggle('is-review', reviewing);
    const side = document.querySelector('.screenshot-side');
    if (side) side.hidden = !reviewing;
    const report = document.getElementById('screenshot-room-report');
    if (report) report.hidden = view === 'setup';
    const hint = document.getElementById('screenshot-hint');
    if (hint) {
        hint.hidden = true;
        hint.textContent = '';
    }
    const root = document.getElementById('screenshot-room');
    if (root && !root.hidden) {
        document.title = `${t('shot_title')} · AlgoLoc`;
    }
}

function paintOverview() {
    const stage = document.getElementById('screenshot-stage');
    if (!stage) return;
    stage.className = 'screenshot-stage';
    const cards = pairs.map((pair, index) => `
      <button type="button" class="shot-overview-card" data-shot="open" data-pair="${index}">
        <img src="${pair.target}" alt="${escapeHtml(pair.targetName || '')}">
        <span class="shot-overview-meta">
          <span class="shot-overview-name">${escapeHtml(pair.targetName || t('shot_pair', { current: index + 1, total: pairs.length }))}</span>
          <span class="shot-overview-status is-${pairKind(index)}">${escapeHtml(statusLabel(index))}</span>
        </span>
      </button>`).join('');
    stage.innerHTML = `
      <div class="shot-overview-head">
        <p class="shot-overview-lead">${escapeHtml(t('shot_overview'))}</p>
        <p class="shot-overview-progress">${escapeHtml(t('shot_progress', { done: reviewedCount(), total: pairs.length }))}</p>
      </div>
      <div class="shot-overview">${cards}</div>`;
}

function slotCard(item, side, index) {
    return `
      <figure class="shot-setup-card">
        <img src="${item.url}" alt="${escapeHtml(item.name)}">
        <span class="shot-slot-index">${escapeHtml(t('shot_pair_slot', { n: index + 1 }))}</span>
        <figcaption>${escapeHtml(item.name)}</figcaption>
        <button type="button" class="btn-secondary btn-panel-action" data-shot="unslot" data-side="${side}" data-id="${item.id}">${escapeHtml(t('shot_remove_slot'))}</button>
      </figure>`;
}

function paintSetup() {
    const stage = document.getElementById('screenshot-stage');
    if (!stage) return;
    stage.className = 'screenshot-stage is-setup';
    const ready = setupSources.length > 0 && setupSources.length === setupTargets.length;
    const poolCards = pool.map((item) => `
      <figure class="shot-setup-card">
        <img src="${item.url}" alt="${escapeHtml(item.name)}">
        <figcaption>${escapeHtml(item.name)}</figcaption>
        <span class="shot-setup-actions">
          <button type="button" class="btn-secondary btn-panel-action" data-shot="to-source" data-id="${item.id}" data-tooltip="${escapeHtml(t('shot_use_source_tip'))}">${escapeHtml(t('shot_use_source'))}</button>
          <button type="button" class="btn-secondary btn-panel-action" data-shot="to-target" data-id="${item.id}" data-tooltip="${escapeHtml(t('shot_use_target_tip'))}">${escapeHtml(t('shot_use_target'))}</button>
        </span>
      </figure>`).join('');
    stage.innerHTML = `
      <div class="shot-overview-head">
        <p class="shot-overview-lead">${escapeHtml(t('shot_setup_lead'))}</p>
        <p class="shot-setup-names">${escapeHtml(t('shot_setup_names'))}</p>
        <p class="shot-overview-progress">${escapeHtml(ready ? t('shot_progress', { done: 0, total: setupSources.length }) : t('shot_setup_need'))}</p>
      </div>
      <h3 class="shot-setup-heading">${escapeHtml(t('shot_setup_pool'))}</h3>
      <div class="shot-setup-pool">${poolCards || ''}</div>
      <div class="shot-setup-columns">
        <section class="shot-setup-column">
          <h3 class="shot-setup-heading">${escapeHtml(t('shot_source'))}</h3>
          <div class="shot-setup-slots">${setupSources.map((item, idx) => slotCard(item, 'source', idx)).join('')}</div>
        </section>
        <section class="shot-setup-column">
          <h3 class="shot-setup-heading">${escapeHtml(t('shot_target'))}</h3>
          <div class="shot-setup-slots">${setupTargets.map((item, idx) => slotCard(item, 'target', idx)).join('')}</div>
        </section>
      </div>
      <div class="shot-setup-footer">
        <button type="button" class="btn-primary" data-shot="setup-review"${ready ? '' : ' disabled'}>${escapeHtml(t('shot_setup_review'))}</button>
      </div>`;
}

function markShapes(side) {
    if (side !== 'target') return '';
    return pairMarks().map((mark, index) => {
        const active = mark.id === activeId ? ' is-active' : '';
        const label = escapeHtml(t('shot_mark', { n: index + 1 }));
        if (mark.kind === 'area') {
            return `<button type="button" class="shot-area${active}" data-pin="${mark.id}" style="left:${(mark.x * 100).toFixed(2)}%;top:${(mark.y * 100).toFixed(2)}%;width:${(mark.w * 100).toFixed(2)}%;height:${(mark.h * 100).toFixed(2)}%" aria-label="${label}"><span class="shot-area-num">${index + 1}</span></button>`;
        }
        return `<button type="button" class="shot-pin${active}" data-pin="${mark.id}" style="left:${(mark.x * 100).toFixed(2)}%;top:${(mark.y * 100).toFixed(2)}%" aria-label="${label}">${index + 1}</button>`;
    }).join('');
}

function cardHtml(side, src) {
    const label = t(side === 'source' ? 'shot_source' : 'shot_target');
    return `
      <figure class="shot-card" data-side="${side}">
        <figcaption class="shot-card-label">${escapeHtml(label)}</figcaption>
        <div class="shot-frame" data-side="${side}"${side === 'target' ? ' tabindex="0"' : ''}>
          <div class="shot-zoom" style="transform: translate(${panX}px, ${panY}px) scale(${scale})">
            <img src="${src}" alt="${escapeHtml(label)}" draggable="false">
            ${markShapes(side)}
          </div>
        </div>
      </figure>`;
}

function stageStateClasses() {
    const classes = [
        'screenshot-stage',
        layoutMode === 'single' ? 'is-single' : 'is-side'
    ];
    if (scale > 1) classes.push('is-zoomed');
    if (spaceDown) classes.push('is-pan-ready');
    if (layoutMode === 'single' && peekingSource) classes.push('is-peeking-source');
    if (hideMarks) classes.push('is-marks-hidden');
    return classes.join(' ');
}

function paintStage() {
    const stage = document.getElementById('screenshot-stage');
    if (!stage) return;
    const pair = pairs[pairIndex];
    if (!pair) return;
    const marksHere = pairMarks();
    if (!marksHere.length) hideMarks = false;
    stage.className = stageStateClasses();
    const clearBtn = marksHere.length
        ? ''
        : tipButton('clear', t('shot_no_issues'), t('shot_tip_clear'));
    const peekBtn = layoutMode === 'single'
        ? tipButton('peek', t('shot_source_toggle'), t('shot_tip_peek'), ` aria-pressed="${peekingSource ? 'true' : 'false'}"`)
        : '';
    const toggleMarksLabel = hideMarks ? t('shot_show_marks') : t('shot_hide_marks');
    stage.innerHTML = `
      <div class="shot-nav">
        <div class="shot-nav-pair">
          ${tipButton('prev', t('shot_prev'), t('shot_tip_prev'), pairIndex === 0 ? ' disabled' : '')}
          <span class="shot-nav-count">${escapeHtml(t('shot_pair', { current: pairIndex + 1, total: pairs.length }))}</span>
          ${tipButton('next', t('shot_next'), t('shot_tip_next'), pairIndex === pairs.length - 1 ? ' disabled' : '')}
        </div>
        <div class="shot-nav-tools">
          ${tipButton('layout', t('shot_side'), t('shot_tip_side'), ` aria-pressed="${layoutMode === 'side' ? 'true' : 'false'}"`)}
          ${peekBtn}
          ${tipButton('hide-marks', toggleMarksLabel, t('shot_tip_hide_marks'), ` aria-pressed="${hideMarks ? 'true' : 'false'}"${marksHere.length ? '' : ' disabled'}`)}
          ${tipButton('zoom', t('shot_zoom'), t('shot_tip_zoom'), ` aria-pressed="${scale > 1 ? 'true' : 'false'}"`)}
          ${clearBtn}
        </div>
      </div>
      <p class="shot-review-hint">${escapeHtml(t('shot_hint'))}</p>
      <div class="shot-cards">
        ${cardHtml('source', pair.source)}
        ${cardHtml('target', pair.target)}
      </div>`;
}

function fieldLabel(text) {
    const span = document.createElement('span');
    span.className = 'shot-field-label';
    span.textContent = text;
    return span;
}

function formatShouldCount(value) {
    const len = String(value || '').length;
    return len > 0 ? tp('count_characters_length', len, { count: len }) : '';
}

/**
 * @param {HTMLButtonElement} button
 * @param {string} key
 */
function setHint(button, key) {
    const text = t(key);
    button.setAttribute('data-tooltip', text);
    button.setAttribute('aria-label', text);
}

function renderSidebarIssueList(form) {
    const items = pairMarks();
    if (!items.length) {
        const empty = document.createElement('p');
        empty.className = 'shot-empty';
        empty.textContent = t('shot_empty');
        form.appendChild(empty);
        return;
    }
    const heading = document.createElement('p');
    heading.className = 'rw-form-title';
    heading.textContent = tp('shot_status_issues', items.length, { n: items.length });
    form.appendChild(heading);

    const list = document.createElement('ul');
    list.className = 'shot-issue-list';
    items.forEach((item, index) => {
        const li = document.createElement('li');
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'shot-issue-item';
        btn.dataset.pin = String(item.id);

        const badge = document.createElement('span');
        badge.className = 'shot-issue-badge';
        badge.textContent = String(index + 1);

        const body = document.createElement('span');
        body.className = 'shot-issue-body';

        const meta = document.createElement('span');
        meta.className = 'shot-issue-meta';
        const cat = t(feedbackCategoryLabelKey(item.category));
        const sev = item.category === 'kudos' ? '' : ` · ${t(feedbackSeverityLabelKey(item.severity))}`;
        meta.textContent = `${cat}${sev}`;

        const text = document.createElement('span');
        text.className = 'shot-issue-text';
        const preview = String(item.text || '').trim() || String(item.shouldRead || '').trim();
        text.textContent = preview || t('shot_no_comment');
        if (!preview) text.classList.add('is-muted');

        body.append(meta, text);
        btn.append(badge, body);
        li.appendChild(btn);
        list.appendChild(li);
    });
    form.appendChild(list);
}

function paintForm() {
    const form = document.getElementById('screenshot-form');
    if (!form) return;
    form.replaceChildren();
    const mark = activeMark();
    if (!mark) {
        renderSidebarIssueList(form);
        return;
    }
    const number = pairMarks().findIndex((item) => item.id === mark.id) + 1;
    const headRow = document.createElement('div');
    headRow.className = 'shot-form-head';
    const title = document.createElement('p');
    title.className = 'rw-form-title';
    title.textContent = t('shot_mark', { n: number });
    const allIssuesBtn = document.createElement('button');
    allIssuesBtn.type = 'button';
    allIssuesBtn.className = 'shot-back-list-btn';
    allIssuesBtn.dataset.shot = 'all-issues';
    allIssuesBtn.textContent = t('shot_all_issues');
    headRow.append(title, allIssuesBtn);
    form.appendChild(headRow);

    const categoryHint = createInfoHintButton(t(feedbackCategoryHintKey(mark.category)));
    const categoryPicker = createListPicker({
        id: 'shot-category',
        value: mark.category,
        ariaLabel: t('shot_category'),
        className: 'list-picker--shot',
        options: FEEDBACK_CATEGORIES.map((id) => ({
            value: id,
            label: t(`feedback_category_${id}`)
        })),
        onChange: (value) => {
            mark.category = value;
            mark.updatedAt = Date.now();
            setHint(categoryHint, feedbackCategoryHintKey(value));
            const severityField = form.querySelector('[data-shot-severity-field]');
            const hide = value === 'kudos';
            if (severityField) {
                severityField.hidden = hide;
                severityField.classList.toggle('is-hidden', hide);
            }
            void persistNow();
        }
    });
    const categoryField = document.createElement('div');
    categoryField.className = 'shot-field';
    const categoryRow = document.createElement('div');
    categoryRow.className = 'shot-picker-row';
    categoryRow.append(categoryPicker, categoryHint);
    categoryField.append(fieldLabel(t('shot_category')), categoryRow);
    form.appendChild(categoryField);

    const severityHint = createInfoHintButton(t(feedbackSeverityHintKey(mark.severity)));
    const severityField = document.createElement('div');
    severityField.className = 'shot-field';
    severityField.dataset.shotSeverityField = '1';
    const hideSeverity = mark.category === 'kudos';
    severityField.hidden = hideSeverity;
    severityField.classList.toggle('is-hidden', hideSeverity);
    const severityRow = document.createElement('div');
    severityRow.className = 'shot-picker-row';
    severityRow.append(createListPicker({
        id: 'shot-severity',
        value: mark.severity,
        ariaLabel: t('shot_severity'),
        className: 'list-picker--shot',
        options: FEEDBACK_SEVERITIES.map((id) => ({
            value: id,
            label: t(`feedback_severity_${id}`)
        })),
        onChange: (value) => {
            mark.severity = value;
            mark.updatedAt = Date.now();
            setHint(severityHint, feedbackSeverityHintKey(value));
            void persistNow();
        }
    }), severityHint);
    severityField.append(fieldLabel(t('shot_severity')), severityRow);
    form.appendChild(severityField);

    const commentWrap = document.createElement('label');
    commentWrap.className = 'shot-field';
    const commentLabel = fieldLabel(t('shot_comment'));
    commentLabel.id = 'shot-comment-label';
    commentWrap.appendChild(commentLabel);
    const comment = document.createElement('textarea');
    comment.id = 'shot-comment';
    comment.value = mark.text || '';
    comment.placeholder = t('shot_comment_placeholder');
    comment.setAttribute('aria-labelledby', 'shot-comment-label');
    commentWrap.appendChild(comment);
    form.appendChild(commentWrap);

    const shouldWrap = document.createElement('div');
    shouldWrap.className = 'shot-field';
    const shouldHeader = document.createElement('div');
    shouldHeader.className = 'shot-field-label-row';
    const shouldLabel = document.createElement('label');
    shouldLabel.className = 'shot-field-label';
    shouldLabel.htmlFor = 'shot-should';
    shouldLabel.id = 'shot-should-label';
    shouldLabel.textContent = t('shot_should');
    const shouldCount = document.createElement('span');
    shouldCount.className = 'shot-char-count';
    shouldCount.id = 'shot-should-count';
    shouldCount.textContent = formatShouldCount(mark.shouldRead || '');
    shouldHeader.append(shouldLabel, shouldCount);
    const shouldInput = document.createElement('input');
    shouldInput.type = 'text';
    shouldInput.id = 'shot-should';
    shouldInput.value = mark.shouldRead || '';
    shouldInput.placeholder = t('shot_should_placeholder');
    shouldInput.setAttribute('aria-labelledby', 'shot-should-label');
    shouldWrap.append(shouldHeader, shouldInput);
    form.appendChild(shouldWrap);

    const meta = document.createElement('p');
    meta.className = 'shot-meta';
    const added = formatWhen(mark.createdAt);
    const updated = formatWhen(mark.updatedAt);
    const bits = [];
    if (added) bits.push(t('shot_added', { when: added }));
    if (updated && updated !== added) bits.push(t('shot_updated', { when: updated }));
    meta.textContent = bits.join(' · ');
    if (meta.textContent) form.appendChild(meta);

    if (deleteArmed) {
        const ask = document.createElement('p');
        ask.className = 'shot-delete-ask';
        ask.textContent = t('shot_delete_ask');
        form.appendChild(ask);
        const row = document.createElement('div');
        row.className = 'shot-delete-row';
        const yes = document.createElement('button');
        yes.type = 'button';
        yes.className = 'btn-secondary btn-panel-action rw-delete';
        yes.dataset.shot = 'confirm-delete';
        yes.textContent = t('shot_delete_yes');
        const no = document.createElement('button');
        no.type = 'button';
        no.className = 'btn-secondary btn-panel-action';
        no.dataset.shot = 'cancel-delete';
        no.textContent = t('shot_delete_cancel');
        row.append(yes, no);
        form.appendChild(row);
    } else {
        const remove = document.createElement('button');
        remove.type = 'button';
        remove.className = 'btn-secondary btn-panel-action rw-delete';
        remove.dataset.shot = 'arm-delete';
        remove.textContent = t('shot_remove');
        form.appendChild(remove);
    }
}

function captureFocus() {
    const el = document.activeElement;
    const root = document.getElementById('screenshot-room');
    if (!(el instanceof HTMLElement) || !root || !root.contains(el)) return null;
    if (el.id) return { id: el.id };
    if (el.dataset?.pin) return { pin: el.dataset.pin };
    if (el.dataset?.shot) return { shot: el.dataset.shot, pair: el.dataset.pair };
    if (el.closest('.shot-frame[data-side="target"]')) return { targetFrame: true };
    return null;
}

function restoreFocus(saved) {
    if (!saved) return;
    const root = document.getElementById('screenshot-room');
    if (!root) return;
    /** @type {HTMLElement|null} */
    let next = null;
    if (saved.id) next = document.getElementById(saved.id);
    else if (saved.pin) next = root.querySelector(`[data-pin="${saved.pin}"]`);
    else if (saved.shot) {
        const sel = saved.pair != null
            ? `[data-shot="${saved.shot}"][data-pair="${saved.pair}"]`
            : `[data-shot="${saved.shot}"]`;
        next = root.querySelector(sel);
        if (next instanceof HTMLButtonElement && next.disabled) {
            next = root.querySelector('.shot-frame[data-side="target"]');
        }
    } else if (saved.targetFrame) {
        next = root.querySelector('.shot-frame[data-side="target"]');
    }
    if (next instanceof HTMLElement && !(next instanceof HTMLButtonElement && next.disabled)) {
        next.focus({ preventScroll: true });
    }
}

function paint({ preserveFocus = true } = {}) {
    const savedFocus = preserveFocus ? captureFocus() : null;
    paintChrome();
    if (view === 'setup') {
        paintSetup();
        if (savedFocus) restoreFocus(savedFocus);
        return;
    }
    if (view === 'overview') {
        paintOverview();
        if (savedFocus) restoreFocus(savedFocus);
        return;
    }
    paintStage();
    paintForm();
    if (savedFocus) restoreFocus(savedFocus);
}

function readFormIntoMark() {
    const mark = activeMark();
    if (!mark) return;
    const comment = document.getElementById('shot-comment');
    if (comment instanceof HTMLTextAreaElement) mark.text = comment.value;
    const should = document.getElementById('shot-should');
    if (should instanceof HTMLInputElement) {
        mark.shouldRead = should.value;
        const counter = document.getElementById('shot-should-count');
        if (counter) counter.textContent = formatShouldCount(should.value);
    }
}

function isMarkBlank(mark) {
    return Boolean(mark) && !String(mark.text || '').trim() && !String(mark.shouldRead || '').trim();
}

function removeActiveMark() {
    marks = marks.filter((mark) => mark.id !== activeId);
    activeId = null;
    deleteArmed = false;
    void persistNow();
}

function addMark(partial) {
    cleared.delete(pairIndex);
    hideMarks = false;
    const now = Date.now();
    const id = nextId;
    nextId += 1;
    marks.push({
        id,
        pair: pairIndex,
        kind: 'pin',
        x: 0,
        y: 0,
        w: 0,
        h: 0,
        category: FEEDBACK_DEFAULT_CATEGORY,
        severity: FEEDBACK_DEFAULT_SEVERITY,
        text: '',
        shouldRead: '',
        createdAt: now,
        updatedAt: now,
        ...partial
    });
    activeId = id;
    deleteArmed = false;
    paint({ preserveFocus: false });
    document.getElementById('shot-comment')?.focus();
    void persistNow();
}

function pointInZoom(event, zoom) {
    const rect = zoom.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    return {
        x: Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width)),
        y: Math.min(1, Math.max(0, (event.clientY - rect.top) / rect.height))
    };
}

function onPointerDown(event) {
    if (view !== 'review') return;
    if (event.button !== 0 && event.button !== 1) return;
    if (event.target.closest('button, a, input, textarea, select, .list-picker')) return;
    const zoom = event.target.closest('.shot-frame .shot-zoom');
    if (!zoom) return;
    const side = zoom.closest('.shot-frame')?.dataset.side || '';
    const panning = side === 'source'
        ? scale > 1
        : scale > 1 && (spaceDown || event.button === 1);
    if (side === 'source' && !panning) return;
    if (event.button === 1) event.preventDefault();
    const point = pointInZoom(event, zoom);
    if (!point) return;
    drag = {
        pointerId: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        origin: point,
        panX,
        panY,
        moved: false,
        panning,
        zoom
    };
    try {
        zoom.setPointerCapture?.(event.pointerId);
    } catch {
        /* A pointer that is already gone should not cancel the mark. */
    }
}

function onPointerMove(event) {
    if (!drag || event.pointerId !== drag.pointerId) return;
    const dx = event.clientX - drag.startX;
    const dy = event.clientY - drag.startY;
    if (Math.hypot(dx, dy) > 6) drag.moved = true;
    if (drag.panning) {
        if (!drag.moved) return;
        panX = drag.panX + dx;
        panY = drag.panY + dy;
        applyTransform();
        return;
    }
    if (!drag.moved) return;
    const point = pointInZoom(event, drag.zoom);
    if (!point) return;
    const box = {
        x: Math.min(drag.origin.x, point.x),
        y: Math.min(drag.origin.y, point.y),
        w: Math.abs(point.x - drag.origin.x),
        h: Math.abs(point.y - drag.origin.y)
    };
    let draft = drag.zoom.querySelector('.shot-draft');
    if (!draft) {
        draft = document.createElement('div');
        draft.className = 'shot-draft';
        drag.zoom.appendChild(draft);
    }
    draft.style.left = `${(box.x * 100).toFixed(2)}%`;
    draft.style.top = `${(box.y * 100).toFixed(2)}%`;
    draft.style.width = `${(box.w * 100).toFixed(2)}%`;
    draft.style.height = `${(box.h * 100).toFixed(2)}%`;
    drag.box = box;
}

function onPointerUp(event) {
    if (!drag || event.pointerId !== drag.pointerId) return;
    const done = drag;
    drag = null;
    if (done.panning) return;
    if (!done.moved) {
        addMark({ kind: 'pin', x: done.origin.x, y: done.origin.y });
        return;
    }
    if (!done.box || done.box.w < 0.01 || done.box.h < 0.01) return;
    addMark({ kind: 'area', ...done.box });
}

function moveItem(from, id) {
    const index = from.findIndex((item) => item.id === id);
    if (index < 0) return null;
    return from.splice(index, 1)[0];
}

async function finishSetup() {
    if (!setupSources.length || setupSources.length !== setupTargets.length) return;
    const packed = setupSources.map((source, index) => {
        const target = setupTargets[index];
        return {
            source: source.url,
            target: target.url,
            sourceName: source.name,
            targetName: target.name,
            sourceBlob: source.blob,
            targetBlob: target.blob
        };
    });
    const title = packed.length === 1
        ? packed[0].targetName
        : t('shot_set_name', { count: packed.length });
    await createShotProject(packed, { fileName: title });
}

async function createShotProject(packed, { sample = false, fileName = '' } = {}) {
    const title = fileName || (packed.length === 1 ? packed[0].targetName : t('shot_set_name', { count: packed.length }));
    const id = await createProject({
        name: title,
        fileName: title,
        format: 'screenshots',
        sourceLang: '',
        targetLang: '',
        documentBlocks: null,
        formatState: { sample, marks: [], cleared: [] }
    });
    await getDb().shotPairs.bulkAdd(packed.map((pair, index) => ({
        projectId: id,
        index,
        sourceName: pair.sourceName || '',
        targetName: pair.targetName || '',
        sourceBlob: pair.sourceBlob,
        targetBlob: pair.targetBlob
    })));
    projectId = id;
    sampleFlag = sample;
    projectTitle = title;
    pairs = packed.map((pair) => ({
        source: pair.source,
        target: pair.target,
        sourceName: pair.sourceName || '',
        targetName: pair.targetName || ''
    }));
    marks = [];
    cleared = new Set();
    view = 'overview';
    pairIndex = 0;
    activeId = null;
    reveal();
}

function reveal() {
    document.getElementById('editor-app')?.classList.add('screenshot-room-open');
    document.getElementById('editor-app')?.classList.remove('resource-window-open');
    const root = document.getElementById('screenshot-room');
    root?.removeAttribute('hidden');
    const hint = document.getElementById('screenshot-hint');
    if (hint) {
        hint.hidden = true;
        hint.textContent = '';
    }
    if (
        typeof window !== 'undefined' &&
        typeof window.history?.pushState === 'function' &&
        window.history.state?.algolocView !== 'screenshots'
    ) {
        window.history.pushState(
            { algolocView: 'screenshots' },
            '',
            window.location.pathname + window.location.search + window.location.hash
        );
    }
    paint({ preserveFocus: false });
}

/**
 * @param {number} id
 */
export async function openStoredScreenshots(id) {
    releaseOwnedUrls();
    resetSession();
    const project = await getDb().projects.get(Number(id));
    if (!project || project.format !== 'screenshots') return;
    const rows = await getDb().shotPairs.where('projectId').equals(project.id).sortBy('index');
    pairs = rows.map((row) => {
        const source = URL.createObjectURL(row.sourceBlob);
        const target = URL.createObjectURL(row.targetBlob);
        ownedUrls.push(source, target);
        return {
            source,
            target,
            sourceName: row.sourceName || '',
            targetName: row.targetName || ''
        };
    });
    projectId = project.id;
    sampleFlag = Boolean(project.formatState?.sample);
    projectTitle = sampleFlag ? t('shot_example') : (project.fileName || project.name || '');
    marks = Array.isArray(project.formatState?.marks) ? project.formatState.marks.map((mark) => ({ ...mark })) : [];
    cleared = new Set(project.formatState?.cleared || []);
    nextId = marks.reduce((max, mark) => Math.max(max, Number(mark.id) || 0), 0) + 1;
    view = 'overview';
    reveal();
}

/**
 * @param {Array<{ source: File, target: File }>|File[]} items
 * @param {{ setup?: boolean }} [options]
 */
export async function openScreenshotFiles(items, { setup = false } = {}) {
    releaseOwnedUrls();
    resetSession();
    if (setup) {
        pool = items.map((file) => {
            const url = URL.createObjectURL(file);
            ownedUrls.push(url);
            setupSeq += 1;
            return { id: setupSeq, name: file.name, url, blob: file };
        });
        view = 'setup';
        reveal();
        return;
    }
    const packed = items.map((pair) => {
        const source = URL.createObjectURL(pair.source);
        const target = URL.createObjectURL(pair.target);
        ownedUrls.push(source, target);
        return {
            source,
            target,
            sourceName: pair.source.name,
            targetName: pair.target.name,
            sourceBlob: pair.source,
            targetBlob: pair.target
        };
    });
    await createShotProject(packed);
}

/** Opens the sample set, restoring marks when this browser already has them. */
export async function openScreenshotRoom() {
    releaseOwnedUrls();
    resetSession();
    const rows = await getDb().projects.toArray();
    const existing = rows.find((row) => row.format === 'screenshots' && row.formatState?.sample);
    if (existing) {
        await openStoredScreenshots(existing.id);
        return;
    }
    const packed = [];
    for (const pair of SAMPLE_PAIRS) {
        const sourceBlob = new Blob([pair.sourceText], { type: 'image/svg+xml' });
        const targetBlob = new Blob([pair.targetText], { type: 'image/svg+xml' });
        const source = URL.createObjectURL(sourceBlob);
        const target = URL.createObjectURL(targetBlob);
        ownedUrls.push(source, target);
        packed.push({
            source,
            target,
            sourceName: pair.sourceName,
            targetName: pair.targetName,
            sourceBlob,
            targetBlob
        });
    }
    await createShotProject(packed, { sample: true, fileName: t('shot_example') });
}

/**
 * @param {{ fromHistory?: boolean }} [options]
 */
export function closeScreenshotRoom({ fromHistory = false } = {}) {
    const root = document.getElementById('screenshot-room');
    if (!root || root.hidden) return;
    readFormIntoMark();
    void persistNow();
    root.hidden = true;
    document.getElementById('editor-app')?.classList.remove('screenshot-room-open');
    releaseOwnedUrls();
    resetSession();
    import('./pageTitle.js').then((mod) => mod.syncDocumentTitle()).catch(() => {});
    import('./projectRecents.js').then((mod) => mod.renderProjectRecents()).catch(() => {});
    if (
        !fromHistory &&
        typeof window !== 'undefined' &&
        typeof window.history?.back === 'function' &&
        window.history.state?.algolocView === 'screenshots'
    ) {
        window.history.back();
    }
}

function applyTransform() {
    document.querySelectorAll('#screenshot-stage .shot-zoom').forEach((el) => {
        el.style.transform = `translate(${panX}px, ${panY}px) scale(${scale})`;
    });
    document.getElementById('screenshot-stage')?.classList.toggle('is-zoomed', scale > 1);
}

function syncPeekState(active) {
    peekingSource = Boolean(active);
    const stage = document.getElementById('screenshot-stage');
    stage?.classList.toggle('is-peeking-source', layoutMode === 'single' && peekingSource);
    const btn = stage?.querySelector('[data-shot="peek"]');
    if (btn) btn.setAttribute('aria-pressed', peekingSource ? 'true' : 'false');
}

function onNavClick(event) {
    const button = event.target.closest('[data-shot]');
    if (!button || button.disabled) return;
    readFormIntoMark();
    const action = button.dataset.shot;
    if (action === 'open') {
        pairIndex = Number(button.dataset.pair) || 0;
        view = 'review';
        activeId = null;
        deleteArmed = false;
        hideMarks = false;
        resetZoom();
    }
    if (action === 'prev' && pairIndex > 0) {
        pairIndex -= 1;
        activeId = null;
        deleteArmed = false;
        hideMarks = false;
        resetZoom();
    }
    if (action === 'next' && pairIndex < pairs.length - 1) {
        pairIndex += 1;
        activeId = null;
        deleteArmed = false;
        hideMarks = false;
        resetZoom();
    }
    if (action === 'layout') {
        layoutMode = layoutMode === 'side' ? 'single' : 'side';
        peekingSource = false;
    }
    if (action === 'peek' && layoutMode === 'single') {
        syncPeekState(!peekingSource);
        return;
    }
    if (action === 'hide-marks') {
        if (!pairMarks().length) return;
        hideMarks = !hideMarks;
        const stage = document.getElementById('screenshot-stage');
        stage?.classList.toggle('is-marks-hidden', hideMarks);
        button.setAttribute('aria-pressed', hideMarks ? 'true' : 'false');
        const nextLabel = hideMarks ? t('shot_show_marks') : t('shot_hide_marks');
        button.textContent = nextLabel;
        button.setAttribute('aria-label', nextLabel);
        return;
    }
    if (action === 'zoom') {
        if (scale > 1) resetZoom();
        else scale = 2;
    }
    if (action === 'clear' && !pairMarks().length) {
        cleared.add(pairIndex);
        activeId = null;
        view = 'overview';
        void persistNow();
    }
    if (action === 'all-issues') {
        activeId = null;
        deleteArmed = false;
        paint({ preserveFocus: false });
        document.querySelector('#screenshot-form .shot-issue-item')?.focus();
        return;
    }
    if (action === 'arm-delete') {
        readFormIntoMark();
        if (isMarkBlank(activeMark())) {
            removeActiveMark();
        } else {
            deleteArmed = true;
        }
    }
    if (action === 'cancel-delete') deleteArmed = false;
    if (action === 'confirm-delete') {
        removeActiveMark();
    }
    if (action === 'to-source' || action === 'to-target') {
        const item = moveItem(pool, Number(button.dataset.id));
        if (item) (action === 'to-source' ? setupSources : setupTargets).push(item);
    }
    if (action === 'unslot') {
        const list = button.dataset.side === 'source' ? setupSources : setupTargets;
        const item = moveItem(list, Number(button.dataset.id));
        if (item) pool.push(item);
    }
    if (action === 'setup-review') {
        void finishSetup();
        return;
    }
    paint();
    if (action === 'zoom') applyTransform();
}

async function pictureMarkup(url) {
    const response = await fetch(url);
    const blob = await response.blob();
    const asText = blob.type.includes('svg') || /\.svg($|\?)/i.test(url);
    if (asText) {
        const text = await blob.text();
        if (text.includes('<svg')) return text;
    }
    const dataUrl = await new Promise((resolve) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = () => resolve('');
        reader.readAsDataURL(blob);
    });
    return dataUrl ? `<img alt="" src="${dataUrl}">` : '';
}

async function downloadReport() {
    readFormIntoMark();
    const pictures = new Map();
    await Promise.all(pairs.flatMap((pair) => [pair.source, pair.target]).map(async (url) => {
        pictures.set(url, await pictureMarkup(url));
    }));
    const displayTitle = currentProjectDisplayTitle();
    const html = buildScreenshotReportHtml({
        title: displayTitle,
        lang: document.documentElement.lang || 'en',
        pairs,
        marks,
        cleared,
        pictures,
        t,
        tp
    });
    downloadBlob(new Blob([html], { type: 'text/html;charset=utf-8' }), reportFilename(displayTitle));
}

/** Repaints copy after a language change, when the room is open. */
export function refreshScreenshotLanguage() {
    const root = document.getElementById('screenshot-room');
    if (!root || root.hidden) return;
    paint();
}

function inField(target) {
    return target instanceof Element && Boolean(target.closest('textarea, input, select, .list-picker'));
}

/** Wires the screenshot sample, file/folder pickers, and the review room. */
export function initScreenshotRoom() {
    const folderInput = document.getElementById('screenshotFolderInput');
    document.getElementById('screenshot-choose-folder')?.addEventListener('click', (event) => {
        event.preventDefault();
        event.stopPropagation();
        folderInput?.click();
    });
    folderInput?.addEventListener('change', () => {
        const files = [...(folderInput.files || [])];
        folderInput.value = '';
        if (!files.length) return;
        void import('./openStartFiles.js').then((mod) => mod.openStartFiles(files));
    });

    const filesInput = document.getElementById('screenshotFilesInput');
    const openFilesPicker = (event) => {
        event.preventDefault();
        event.stopPropagation();
        filesInput?.click();
    };
    document.getElementById('drop-lqa-open')?.addEventListener('click', openFilesPicker);
    filesInput?.addEventListener('change', () => {
        const files = [...(filesInput.files || [])];
        filesInput.value = '';
        if (!files.length) return;
        void import('./openStartFiles.js').then((mod) => mod.openStartFiles(files));
    });

    document.getElementById('screenshot-room-back')?.addEventListener('click', () => {
        if (view === 'review') {
            readFormIntoMark();
            view = 'overview';
            activeId = null;
            deleteArmed = false;
            resetZoom();
            void persistNow();
            paint({ preserveFocus: false });
            return;
        }
        closeScreenshotRoom();
    });
    document.getElementById('screenshot-room-report')?.addEventListener('click', () => {
        void downloadReport();
    });
    const stage = document.getElementById('screenshot-stage');
    stage?.addEventListener('click', (event) => {
        const pin = event.target.closest('[data-pin]');
        if (pin) {
            readFormIntoMark();
            activeId = Number(pin.dataset.pin);
            deleteArmed = false;
            paint();
            return;
        }
        if (event.target.closest('[data-shot]')) onNavClick(event);
    });
    stage?.addEventListener('pointerdown', onPointerDown);
    stage?.addEventListener('pointermove', onPointerMove);
    stage?.addEventListener('pointerup', onPointerUp);
    stage?.addEventListener('pointercancel', onPointerUp);
    stage?.addEventListener('wheel', (event) => {
        if (view !== 'review') return;
        event.preventDefault();
        const next = scale * (event.deltaY < 0 ? 1.12 : 0.9);
        scale = Math.min(4, Math.max(1, next));
        if (scale === 1) {
            panX = 0;
            panY = 0;
        }
        applyTransform();
        const zoomBtn = stage.querySelector('[data-shot="zoom"]');
        if (zoomBtn) zoomBtn.setAttribute('aria-pressed', scale > 1 ? 'true' : 'false');
    }, { passive: false });
    const form = document.getElementById('screenshot-form');
    form?.addEventListener('input', () => {
        readFormIntoMark();
        const mark = activeMark();
        if (mark) mark.updatedAt = Date.now();
        void persistNow();
    });
    form?.addEventListener('click', (event) => {
        const pin = event.target.closest('[data-pin]');
        if (pin) {
            readFormIntoMark();
            activeId = Number(pin.dataset.pin);
            deleteArmed = false;
            paint({ preserveFocus: false });
            document.getElementById('shot-comment')?.focus();
            return;
        }
        if (event.target.closest('[data-shot]')) onNavClick(event);
    });
    document.addEventListener('keydown', (event) => {
        const root = document.getElementById('screenshot-room');
        if (!root || root.hidden) return;
        const typing = inField(event.target);
        if (event.key === 'Escape') {
            if (event.target instanceof Element && event.target.closest('.list-picker')) return;
            if (view === 'review' && activeId) {
                readFormIntoMark();
                if (isMarkBlank(activeMark())) {
                    event.preventDefault();
                    removeActiveMark();
                    paint({ preserveFocus: false });
                    return;
                }
                if (typing) {
                    event.preventDefault();
                    if (event.target instanceof HTMLElement) event.target.blur();
                    return;
                }
            }
            if (typing) return;
            event.preventDefault();
            if (deleteArmed) {
                deleteArmed = false;
                paint();
                return;
            }
            if (view === 'review') {
                readFormIntoMark();
                view = 'overview';
                activeId = null;
                resetZoom();
                void persistNow();
                paint({ preserveFocus: false });
                return;
            }
            closeScreenshotRoom();
            return;
        }
        if (event.key === ' ' && view === 'review' && !typing) {
            event.preventDefault();
            if (!event.repeat) {
                spaceDown = true;
                document.getElementById('screenshot-stage')?.classList.add('is-pan-ready');
            }
            return;
        }
        if (view !== 'review' || typing) return;
        if ((event.key === 's' || event.key === 'S') && layoutMode === 'single') {
            event.preventDefault();
            if (!peekingSource) syncPeekState(true);
            return;
        }
        if ((event.key === 'Delete' || event.key === 'Backspace') && activeId) {
            event.preventDefault();
            readFormIntoMark();
            if (isMarkBlank(activeMark())) {
                removeActiveMark();
                paint({ preserveFocus: false });
                return;
            }
            if (!deleteArmed) {
                deleteArmed = true;
                paintForm();
                return;
            }
            removeActiveMark();
            paint();
            return;
        }
        if (event.key === 'Enter' && event.target instanceof Element && event.target.closest('.shot-frame[data-side="target"]')) {
            event.preventDefault();
            addMark({ kind: 'pin', x: 0.5, y: 0.5 });
            return;
        }
        if ((event.key === 'n' || event.key === 'N') && !pairMarks().length) {
            event.preventDefault();
            cleared.add(pairIndex);
            view = 'overview';
            void persistNow();
            paint({ preserveFocus: false });
            return;
        }
        if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
        event.preventDefault();
        readFormIntoMark();
        if (event.key === 'ArrowLeft' && pairIndex > 0) pairIndex -= 1;
        if (event.key === 'ArrowRight' && pairIndex < pairs.length - 1) pairIndex += 1;
        activeId = null;
        deleteArmed = false;
        hideMarks = false;
        resetZoom();
        paint();
    });
    document.addEventListener('keyup', (event) => {
        if (event.key === ' ') {
            spaceDown = false;
            document.getElementById('screenshot-stage')?.classList.remove('is-pan-ready');
        }
        if ((event.key === 's' || event.key === 'S') && peekingSource) {
            syncPeekState(false);
        }
    });
    window.addEventListener('blur', () => {
        spaceDown = false;
        document.getElementById('screenshot-stage')?.classList.remove('is-pan-ready');
        if (peekingSource) syncPeekState(false);
    });
}
