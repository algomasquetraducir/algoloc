// Screenshot LQA. Pictures open this room. A document does not.

import { t, tp } from '../core/i18n.js';
import { downloadBlob } from '../core/fileManager.js';
import { createProject, getDb } from '../core/db.js';
import { isImageFile } from '../core/screenshotPairs.js';
import {
    resolveEscapeAction,
    shouldInterceptWheel,
    clampPan,
    formatZoomLabel,
    moveMarkRect,
    resizeMarkRect
} from '../core/screenshotState.js';
import { getLocalAiServerLabel } from '../core/ai/providers/lmstudio.js';
import { createListPicker, closeListPicker } from './listPicker.js';
import {
    SCREENSHOT_FEEDBACK_CATEGORIES,
    FEEDBACK_SEVERITIES,
    FEEDBACK_DEFAULT_CATEGORY,
    FEEDBACK_DEFAULT_SEVERITY,
    feedbackCategoryHintKey,
    feedbackSeverityHintKey,
    feedbackCategoryLabelKey,
    feedbackSeverityLabelKey
} from '../core/feedbackTaxonomy.js';
import { getState } from '../core/state.js';
import { fetchAllGlossaryEntries } from '../core/glossaryStore.js';
import { isoLanguagesData, formatLanguageOptionLabel } from '../data/isoLanguages.js';
import {
    isAiReady,
    getAiProvider,
    getAiModel,
    getAiCredentials,
    setAiProvider,
    setAiModel,
    setAiConnected
} from '../core/aiSettings.js';
import {
    WEBGPU_MODELS,
    WEBGPU_ENGINE_STATE_EVENT,
    ensureWebGpuEngine,
    getWebGpuModelSpec,
    listCachedWebGpuModels,
    releaseWebGpuVisionEngine
} from '../core/ai/providers/webgpu.js';
import { detectWebGpuCapability, checkStorageQuotaForModel } from '../core/ai/webgpuSupport.js';
import { formatStorageBytes } from '../core/localModelStorage.js';
import { runVisualLqaOnPair, getVisualLqaMemoryHint } from '../core/ai/visualLqa.js';
import { openLmStudioModal } from './lmStudioModal.js';
import { buildScreenshotReportHtml, reportFilename } from '../core/screenshotReport.js';
import { createInfoHintButton } from './aiDomHelpers.js';
import { hideTooltip } from './tooltip.js';

const EDIT_PENCIL_SVG =
    '<svg class="feedback-item-edit-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>';

/** @type {Array<{ source: string, target: string, sourceName: string, targetName: string }>} */
let pairs = [];
/** @type {string[]} */
let ownedUrls = [];
/** @type {number} */
let projectId = 0;
let sampleFlag = false;
let projectTitle = '';
let projectSourceLang = '';
let projectTargetLang = '';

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
/** @type {number|null} */
let deleteArmedId = null;
/** @type {number|null} */
let pinningMarkId = null;
/** @type {{ id: number, isNew: boolean, snapshot: { category: string, severity: string, text: string, shouldRead: string, origin?: string, updatedAt: number }|null }|null} */
let editing = null;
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
let suppressNextPinClick = false;

/** @type {null|((params: object) => Promise<{ issues: Array<object>, model?: string, providerId?: string, downgradedRetry?: boolean }>)} */
let visualLqaRunnerOverride = null;

/** @type {{
 *   active: boolean,
 *   mode: 'single'|'batch',
 *   currentPair: number,
 *   done: number,
 *   total: number,
 *   phase: string,
 *   pass: string,
 *   pct: number|null,
 *   error: string,
 *   info: { kind: 'cancelled'|'batch_issues'|'batch_none'|'single_none'|'retry', screens?: number, n?: number, retry?: boolean }|null,
 *   hint: string,
 *   showSetup: boolean,
 *   setupBusy: boolean,
 *   setupSupported: boolean|null,
 *   pendingMode: 'single'|'batch'|null,
 *   pendingPairIndex: number,
 *   abortController: AbortController|null,
 *   checkedEmptyPairs: Set<number>
 * }} */
let aiRun = createInitialAiRun();

function createInitialAiRun() {
    return {
        active: false,
        mode: 'single',
        currentPair: -1,
        done: 0,
        total: 0,
        phase: '',
        pass: '',
        pct: null,
        error: '',
        info: null,
        hint: '',
        showSetup: false,
        setupBusy: false,
        setupSupported: null,
        pendingMode: null,
        pendingPairIndex: -1,
        abortController: null,
        checkedEmptyPairs: new Set()
    };
}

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

function abortAiRun() {
    if (aiRun.abortController) {
        try {
            aiRun.abortController.abort();
        } catch {
            /* ignore abort errors */
        }
    }
    aiRun = createInitialAiRun();
}

function resetSession() {
    abortAiRun();
    pairs = [];
    projectId = 0;
    sampleFlag = false;
    projectTitle = '';
    projectSourceLang = '';
    projectTargetLang = '';
    view = 'overview';
    pairIndex = 0;
    cleared = new Set();
    spaceDown = false;
    layoutMode = 'side';
    peekingSource = false;
    hideMarks = false;
    deleteArmedId = null;
    pinningMarkId = null;
    editing = null;
    activeId = null;
    nextId = 1;
    marks = [];
    pool = [];
    setupSources = [];
    setupTargets = [];
    drag = null;
    resetZoom();
}

async function persistLangPair() {
    if (!projectId) return;
    try {
        await getDb().projects.update(projectId, {
            lastModified: Date.now(),
            sourceLang: projectSourceLang,
            targetLang: projectTargetLang
        });
    } catch (error) {
        console.error('[AlgoLoc:screenshot lang persist]', error);
    }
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

function hasCanvasMarks(index = pairIndex) {
    return pairMarks(index).some((mark) => mark.kind !== 'screen');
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

function editingMark() {
    if (!editing) return null;
    return marks.find((mark) => mark.id === editing.id && mark.pair === pairIndex) || null;
}

function tipButton(action, label, tip, extra = '') {
    return `<button type="button" class="btn-secondary btn-panel-action" data-shot="${action}" data-tooltip="${escapeHtml(tip)}" aria-label="${escapeHtml(label)}"${extra}>${escapeHtml(label)}</button>`;
}

function currentProjectDisplayTitle() {
    return sampleFlag ? t('shot_example') : projectTitle;
}

let langPairKey = '';

function paintLangPairBar() {
    const slot = document.getElementById('screenshot-lang-pair');
    if (!slot) return;
    if (view === 'setup' || !pairs.length) {
        if (langPairKey) {
            closeListPicker(slot.querySelector('#shot-src-lang-picker'));
            closeListPicker(slot.querySelector('#shot-tgt-lang-picker'));
            langPairKey = '';
        }
        slot.hidden = true;
        slot.replaceChildren();
        return;
    }
    slot.hidden = false;
    const nextKey = `${getState('currentLanguage') || 'en'}|${projectSourceLang}|${projectTargetLang}`;
    if (langPairKey === nextKey && slot.children.length > 0) return;
    if (slot.children.length > 0) {
        closeListPicker(slot.querySelector('#shot-src-lang-picker'));
        closeListPicker(slot.querySelector('#shot-tgt-lang-picker'));
    }
    langPairKey = nextKey;
    const options = [
        { value: '', label: t('shot_lang_auto') },
        ...isoLanguagesData.map((entry) => ({
            value: entry.code,
            label: formatLanguageOptionLabel(entry)
        }))
    ];
    const srcPicker = createListPicker({
        id: 'shot-src-lang-picker',
        value: projectSourceLang,
        ariaLabel: t('shot_lang_source_aria'),
        className: 'list-picker--shot list-picker--shot-lang',
        options,
        onChange: (value) => {
            projectSourceLang = String(value || '');
            langPairKey = `${getState('currentLanguage') || 'en'}|${projectSourceLang}|${projectTargetLang}`;
            void persistLangPair();
        }
    });
    const arrow = document.createElement('span');
    arrow.className = 'shot-lang-arrow';
    arrow.setAttribute('aria-hidden', 'true');
    arrow.textContent = '→';
    const tgtPicker = createListPicker({
        id: 'shot-tgt-lang-picker',
        value: projectTargetLang,
        ariaLabel: t('shot_lang_target_aria'),
        className: 'list-picker--shot list-picker--shot-lang',
        options,
        onChange: (value) => {
            projectTargetLang = String(value || '');
            void persistLangPair();
        }
    });
    slot.replaceChildren(srcPicker, arrow, tgtPicker);
}

const VISUAL_LQA_RECOMMENDED_MODEL = 'gemma-4-e4b';
const WEBGPU_TIER_COPY = Object.freeze({
    fast: { tierKey: 'ai_webgpu_tier_fast', metaKey: 'ai_webgpu_meta_e2b', infoKey: 'ai_webgpu_info_e2b' },
    quality: { tierKey: 'ai_webgpu_tier_quality', metaKey: 'ai_webgpu_meta_e4b', infoKey: 'ai_webgpu_info_e4b' },
    highest: { tierKey: 'ai_webgpu_tier_highest', metaKey: 'ai_webgpu_meta_12b', infoKey: 'ai_webgpu_info_12b' }
});

/** @type {string} */
let selectedShotAiModel = VISUAL_LQA_RECOMMENDED_MODEL;
/** @type {Set<string>} */
let cachedWebGpuUrls = new Set();

function tierCopyFor(tier) {
    return WEBGPU_TIER_COPY[tier] || WEBGPU_TIER_COPY.quality;
}

function isShotModelCached(modelId) {
    const spec = getWebGpuModelSpec(modelId);
    for (const key of cachedWebGpuUrls) {
        if (key === spec.url || key.includes(spec.url)) return true;
    }
    return false;
}

function isSelectedShotModelAlreadyActive() {
    return Boolean(
        isAiReady() &&
        getAiProvider() === 'webgpu' &&
        getAiModel('webgpu') === selectedShotAiModel
    );
}

function syncSelectedModelFromSettings() {
    if (getAiProvider() === 'webgpu' && isAiReady()) {
        const stored = getAiModel('webgpu');
        if (stored === 'gemma-4-e2b' || stored === 'gemma-4-e4b' || stored === 'gemma-4-12b') {
            selectedShotAiModel = stored;
        }
    }
}

function activeLocalAiTitle() {
    const provider = getAiProvider();
    if (provider === 'lmstudio') {
        const creds = getAiCredentials('lmstudio');
        const label = getLocalAiServerLabel(creds.baseUrl);
        return creds.model
            ? `${label} · ${creds.model}`
            : label;
    }
    const spec = getWebGpuModelSpec(getAiModel('webgpu') || selectedShotAiModel);
    return `${t('shot_ai_card_title')} · ${t(tierCopyFor(spec.tier).tierKey)}`;
}

function formatAiRunInfo() {
    const info = aiRun.info;
    if (!info) return '';
    let base = '';
    if (info.kind === 'cancelled') base = t('shot_ai_cancelled');
    else if (info.kind === 'batch_issues') base = tp('shot_ai_batch_done_issues', info.n, { screens: info.screens, n: info.n });
    else if (info.kind === 'batch_none') base = t('shot_ai_batch_done_none', { screens: info.screens });
    else if (info.kind === 'single_none') base = t('shot_ai_single_done_none');
    if (info.retry) {
        base = base ? `${base} ${t('shot_ai_retry_note')}` : t('shot_ai_retry_note');
    }
    return base;
}

function makeShotAiNotice(kind, text) {
    const strip = document.createElement('div');
    strip.className = `shot-ai-card-notice is-${kind}`;
    const msg = document.createElement('span');
    msg.className = 'shot-ai-banner-msg';
    msg.textContent = text;
    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'btn-icon shot-ai-banner-close';
    closeBtn.dataset.shot = 'ai-banner-dismiss';
    closeBtn.setAttribute('aria-label', t('close_btn'));
    closeBtn.textContent = '✕';
    strip.append(msg, closeBtn);
    return strip;
}

/**
 * Builds the dedicated opt-in Local AI card used in both Overview (below the grid)
 * and Review (inside the right-hand Issues sidebar), mirroring editor AI panel setup.
 * @param {'overview'|'review'} context
 * @returns {HTMLElement}
 */
function buildLocalAiCard(context) {
    syncSelectedModelFromSettings();
    const card = document.createElement('section');
    card.className = `shot-ai-card is-${context}`;
    card.setAttribute('aria-label', t('shot_ai_card_title'));

    if (!document.body.classList.contains('view-ai-on') && !visualLqaRunnerOverride) {
        card.hidden = true;
        return card;
    }

    // 1. Active run (batch or single check, or model download/warming)
    if (aiRun.active) {
        card.classList.add('is-progress');
        const head = document.createElement('div');
        head.className = 'shot-ai-card-head';
        const title = document.createElement('p');
        title.className = 'shot-ai-card-title';
        title.textContent = t('shot_ai_card_title');
        const cancelBtn = document.createElement('button');
        cancelBtn.type = 'button';
        cancelBtn.className = 'btn-secondary btn-panel-action';
        cancelBtn.dataset.shot = 'ai-cancel';
        cancelBtn.textContent = t('shot_ai_cancel');
        head.append(title, cancelBtn);
        card.appendChild(head);

        const statusRow = document.createElement('div');
        statusRow.className = 'shot-ai-status-row';
        const spinner = document.createElement('span');
        spinner.className = 'shot-ai-spinner';
        spinner.setAttribute('aria-hidden', 'true');
        const status = document.createElement('p');
        status.className = 'shot-ai-card-desc';
        status.setAttribute('role', 'status');
        status.setAttribute('aria-live', 'polite');
        if (aiRun.phase === 'downloading') {
            const pct = aiRun.pct !== null ? aiRun.pct : 0;
            status.textContent = t('shot_ai_downloading', {
                model: getWebGpuModelSpec(selectedShotAiModel).displayName,
                pct
            });
        } else if (aiRun.phase === 'initializing') {
            status.textContent = t('ai_webgpu_status_initializing');
        } else if (aiRun.phase === 'warming') {
            status.textContent = t('shot_ai_warming');
        } else if (aiRun.mode === 'batch') {
            const current = Math.min(aiRun.total, aiRun.currentPair + 1);
            const batchKey = aiRun.pass === 'layout'
                ? 'shot_ai_progress_batch_layout'
                : aiRun.pass === 'linguistic'
                    ? 'shot_ai_progress_batch_linguistic'
                    : 'shot_ai_progress_batch';
            status.textContent = t(batchKey, { current, total: aiRun.total });
        } else {
            const singleKey = aiRun.pass === 'layout'
                ? 'shot_ai_progress_single_layout'
                : aiRun.pass === 'linguistic'
                    ? 'shot_ai_progress_single_linguistic'
                    : 'shot_ai_progress_single';
            status.textContent = t(singleKey);
        }
        statusRow.append(spinner, status);
        card.appendChild(statusRow);

        if (aiRun.phase === 'downloading' && aiRun.pct !== null) {
            const bar = document.createElement('progress');
            bar.className = 'ai-download-progress';
            bar.max = 100;
            bar.value = aiRun.pct;
            bar.setAttribute('aria-label', t('ai_webgpu_progress_aria'));
            card.appendChild(bar);
        }

        if (aiRun.hint) {
            const hint = document.createElement('p');
            hint.className = 'shot-ai-banner-hint';
            hint.textContent = aiRun.hint;
            card.appendChild(hint);
        }
        return card;
    }

    // 2. Expanded setup / Switch model (reuses exact editor AI panel tier cards)
    if (aiRun.showSetup) {
        card.classList.add('ai-setup-card', 'is-setup');
        const heading = document.createElement('p');
        heading.className = 'ai-setup-title';
        heading.textContent = isAiReady() ? t('ai_switch_model_title') : t('shot_ai_card_title');
        card.appendChild(heading);

        if (aiRun.setupSupported === false) {
            const box = document.createElement('div');
            box.className = 'ai-notice';
            box.setAttribute('role', 'status');
            const nt = document.createElement('p');
            nt.className = 'ai-notice-title';
            nt.textContent = t('ai_webgpu_unsupported_title');
            const nb = document.createElement('p');
            nb.className = 'ai-notice-body';
            nb.textContent = t('ai_webgpu_unsupported_browser');
            box.append(nt, nb);
            card.appendChild(box);

            const lmCta = document.createElement('button');
            lmCta.type = 'button';
            lmCta.className = 'btn-primary btn-full-width';
            lmCta.dataset.shot = 'ai-open-lmstudio';
            lmCta.textContent = t('ai_lmstudio_connect_cta');
            card.appendChild(lmCta);

            const cancelBtn = document.createElement('button');
            cancelBtn.type = 'button';
            cancelBtn.className = 'btn-secondary btn-full-width';
            cancelBtn.dataset.shot = 'ai-setup-cancel';
            cancelBtn.textContent = t('cancel_button');
            card.appendChild(cancelBtn);
            return card;
        }

        const lead = document.createElement('p');
        lead.className = 'ai-setup-lead';
        lead.textContent = t('shot_ai_setup_lead');
        card.appendChild(lead);

        const fieldset = document.createElement('fieldset');
        fieldset.className = 'ai-model-fieldset';
        const legend = document.createElement('legend');
        legend.className = 'visually-hidden';
        legend.textContent = t('ai_model_picker_legend');
        fieldset.appendChild(legend);

        const cta = document.createElement('button');
        cta.type = 'button';
        cta.className = 'btn-primary btn-full-width';
        cta.dataset.shot = 'ai-enable-webgpu';
        const syncCtaText = () => {
            cta.hidden = isSelectedShotModelAlreadyActive();
            cta.textContent = isShotModelCached(selectedShotAiModel)
                ? t('ai_webgpu_enable_cached_cta')
                : t('ai_webgpu_download_enable_cta');
        };
        syncCtaText();

        for (const model of WEBGPU_MODELS) {
            const isSelected = model.id === selectedShotAiModel;
            const inputId = `shot-ai-opt-${context}-${model.id}`;
            const tierCopy = tierCopyFor(model.tier);

            const optionCard = document.createElement('div');
            optionCard.className = `ai-model-card${isSelected ? ' is-selected' : ''}`;
            optionCard.addEventListener('click', (event) => {
                if (event.target instanceof Element && event.target.closest('.ai-hint-btn')) return;
                const radio = optionCard.querySelector('input[type="radio"]');
                if (radio instanceof HTMLInputElement && !radio.checked) {
                    radio.checked = true;
                    radio.dispatchEvent(new Event('change', { bubbles: true }));
                }
            });

            const input = document.createElement('input');
            input.type = 'radio';
            input.id = inputId;
            input.name = `shot-ai-webgpu-model-${context}`;
            input.value = model.id;
            input.checked = isSelected;
            input.className = 'ai-model-radio';
            input.addEventListener('change', () => {
                selectedShotAiModel = model.id;
                fieldset.querySelectorAll('.ai-model-card').forEach((node) => {
                    const r = node.querySelector('input[type="radio"]');
                    node.classList.toggle('is-selected', Boolean(r instanceof HTMLInputElement && r.checked));
                });
                syncCtaText();
            });

            const copy = document.createElement('label');
            copy.className = 'ai-model-copy';
            copy.setAttribute('for', inputId);
            const head = document.createElement('span');
            head.className = 'ai-model-head';
            const nameEl = document.createElement('span');
            nameEl.className = 'ai-model-name';
            nameEl.textContent = t(tierCopy.tierKey);
            head.appendChild(nameEl);
            if (isShotModelCached(model.id)) {
                const badge = document.createElement('span');
                badge.className = 'ai-model-badge';
                badge.textContent = t('ai_webgpu_cached_badge');
                head.appendChild(badge);
            }
            copy.appendChild(head);

            const meta = document.createElement('span');
            meta.className = 'ai-model-meta';
            meta.textContent = t(tierCopy.metaKey);
            copy.appendChild(meta);

            const infoBtn = createInfoHintButton(t(tierCopy.infoKey));
            infoBtn.classList.add('ai-model-info-btn');

            optionCard.append(input, copy, infoBtn);
            fieldset.appendChild(optionCard);
        }
        card.appendChild(fieldset);

        if (aiRun.error) {
            card.appendChild(makeShotAiNotice('error', aiRun.error));
        }

        const setupActions = document.createElement('div');
        setupActions.className = 'shot-ai-setup-actions';
        const cancelBtn = document.createElement('button');
        cancelBtn.type = 'button';
        cancelBtn.className = 'btn-secondary btn-full-width';
        cancelBtn.dataset.shot = 'ai-setup-cancel';
        cancelBtn.textContent = t('cancel_button');
        setupActions.append(cta, cancelBtn);
        card.appendChild(setupActions);

        const other = document.createElement('div');
        other.className = 'ai-secondary-links';
        const otherHead = document.createElement('p');
        otherHead.className = 'ai-secondary-heading';
        otherHead.textContent = t('ai_other_options_heading');
        const lmLink = document.createElement('button');
        lmLink.type = 'button';
        lmLink.className = 'ai-quiet-link';
        lmLink.dataset.shot = 'ai-open-lmstudio';
        lmLink.textContent = t('ai_use_lmstudio_link');
        other.append(otherHead, lmLink);
        card.appendChild(other);
        return card;
    }

    // 3. Opt-in collapsed (Local AI not connected yet)
    if (!visualLqaRunnerOverride && !isAiReady()) {
        const title = document.createElement('p');
        title.className = 'shot-ai-card-title';
        title.textContent = t('shot_ai_card_title');
        const desc = document.createElement('p');
        desc.className = 'shot-ai-card-desc';
        desc.textContent = t('shot_ai_card_optin_desc');
        const setupBtn = document.createElement('button');
        setupBtn.type = 'button';
        setupBtn.className = 'btn-secondary btn-panel-action btn-full-width';
        setupBtn.dataset.shot = 'ai-open-setup';
        setupBtn.textContent = t('shot_ai_setup_btn');
        card.append(title, desc, setupBtn);
        if (aiRun.error) card.appendChild(makeShotAiNotice('error', aiRun.error));
        const infoText = formatAiRunInfo();
        if (infoText) card.appendChild(makeShotAiNotice('info', infoText));
        return card;
    }

    // 4. Ready state (Overview batch or Review single screen)
    const head = document.createElement('div');
    head.className = 'shot-ai-card-head';
    const titleGroup = document.createElement('span');
    titleGroup.className = 'shot-ai-card-title-group';
    const title = document.createElement('p');
    title.className = 'shot-ai-card-title';
    title.textContent = activeLocalAiTitle();
    titleGroup.appendChild(title);
    if (getAiProvider() === 'webgpu') {
        const spec = getWebGpuModelSpec(getAiModel('webgpu') || selectedShotAiModel);
        const infoBtn = createInfoHintButton(t(tierCopyFor(spec.tier).infoKey));
        infoBtn.classList.add('ai-model-info-btn');
        titleGroup.appendChild(infoBtn);
    }
    const switchLink = document.createElement('button');
    switchLink.type = 'button';
    switchLink.className = 'ai-quiet-link shot-ai-switch-link';
    switchLink.dataset.shot = 'ai-open-setup';
    switchLink.textContent = t('shot_ai_switch_model');
    head.append(titleGroup, switchLink);

    // Overview card sits in the right sidebar rail (same compact width as Review & editor AI panel)
    if (context === 'overview') {
        card.appendChild(head);
        const desc = document.createElement('p');
        desc.className = 'shot-ai-card-desc';
        desc.textContent = t('shot_ai_ready_desc');
        const runBtn = document.createElement('button');
        runBtn.type = 'button';
        runBtn.className = 'btn-secondary btn-panel-action btn-full-width';
        runBtn.dataset.shot = 'ai-check-all';
        runBtn.setAttribute('data-tooltip', t('shot_ai_check_all_tip'));
        runBtn.textContent = t('shot_ai_check_all');
        card.append(desc, runBtn);
    } else {
        card.appendChild(head);
        const runBtn = document.createElement('button');
        runBtn.type = 'button';
        runBtn.className = 'btn-secondary btn-panel-action btn-full-width';
        runBtn.dataset.shot = 'ai-check-screen';
        runBtn.setAttribute('data-tooltip', t('shot_ai_check_screen_tip'));
        runBtn.textContent = t('shot_ai_check_screen');
        card.appendChild(runBtn);
    }

    if (aiRun.error) card.appendChild(makeShotAiNotice('error', aiRun.error));
    const infoText = formatAiRunInfo();
    if (infoText) card.appendChild(makeShotAiNotice('info', infoText));
    return card;
}

function paintAiCard() {
    const existing = document.querySelector('#screenshot-room .shot-ai-card');
    if (existing) {
        const context = view === 'review' ? 'review' : 'overview';
        existing.replaceWith(buildLocalAiCard(context));
    }
    paintAiBanner();
}

function paintAiBanner() {
    const banner = document.getElementById('screenshot-ai-banner');
    if (!banner) return;
    banner.hidden = true;
    banner.replaceChildren();
}

function paintChrome() {
    const back = document.getElementById('screenshot-room-back');
    if (back) back.textContent = t(view === 'review' && pairs.length > 1 ? 'shot_back_pictures' : 'shot_back');
    const subtitle = document.getElementById('screenshot-room-subtitle');
    if (subtitle) {
        const title = view !== 'setup' ? currentProjectDisplayTitle() : '';
        const base = title && title !== t('shot_title') ? title : '';
        const progress = view !== 'setup' && pairs.length > 1
            ? t('shot_progress', { done: reviewedCount(), total: pairs.length })
            : '';
        const text = [base, progress].filter(Boolean).join(' · ');
        subtitle.hidden = !text;
        subtitle.textContent = text;
    }
    const body = document.querySelector('.screenshot-room-body');
    const reviewing = view === 'review';
    const isSetup = view === 'setup';
    body?.classList.toggle('is-overview', view === 'overview');
    body?.classList.toggle('is-setup', isSetup);
    body?.classList.toggle('is-review', reviewing);
    const side = document.querySelector('.screenshot-side');
    if (side) side.hidden = isSetup;
    const resizer = document.getElementById('screenshot-resizer-v');
    if (resizer) resizer.hidden = isSetup;
    const aiToggle = document.getElementById('screenshot-room-ai-toggle');
    if (aiToggle) {
        aiToggle.hidden = isSetup;
        const aiOn = document.body.classList.contains('view-ai-on');
        aiToggle.setAttribute('aria-pressed', aiOn ? 'true' : 'false');
        aiToggle.classList.toggle('is-active', aiOn);
    }
    const report = document.getElementById('screenshot-room-report');
    if (report) {
        report.hidden = isSetup;
        const noReviewYet = reviewedCount() === 0;
        report.setAttribute('aria-disabled', noReviewYet ? 'true' : 'false');
        if (noReviewYet) {
            report.setAttribute('data-tooltip', t('shot_report_need_review_tip'));
        } else {
            report.removeAttribute('data-tooltip');
        }
    }
    paintLangPairBar();
    paintAiBanner();
    const root = document.getElementById('screenshot-room');
    if (root && !root.hidden) {
        document.title = `${t('shot_title')} · AlgoLoc`;
    }
}

function overviewCardStatusText(index) {
    if (aiRun.active && aiRun.mode === 'batch' && aiRun.currentPair === index) {
        return t('shot_ai_checking_card');
    }
    const count = pairMarks(index).length;
    if (count >= 1) return tp('shot_status_issues', count, { n: count });
    if (cleared.has(index)) return t('shot_status_clear');
    if (aiRun.checkedEmptyPairs.has(index)) return t('shot_ai_none_short');
    return t('shot_status_new');
}

function paintOverview() {
    const stage = document.getElementById('screenshot-stage');
    if (!stage) return;
    stage.className = 'screenshot-stage';
    const cards = pairs.map((pair, index) => {
        const checking = aiRun.active && aiRun.mode === 'batch' && aiRun.currentPair === index;
        return `
      <button type="button" class="shot-overview-card${checking ? ' is-ai-checking' : ''}" data-shot="open" data-pair="${index}">
        <img src="${pair.target}" alt="">
        <span class="shot-overview-meta">
          <span class="shot-overview-name">${escapeHtml(pair.targetName || t('shot_pair', { current: index + 1, total: pairs.length }))}</span>
          <span class="shot-overview-status is-${pairKind(index)}${checking ? ' is-checking' : ''}">${escapeHtml(overviewCardStatusText(index))}</span>
        </span>
      </button>`;
    }).join('');
    stage.innerHTML = `
      <div class="shot-overview-head">
        <p class="shot-overview-lead">${escapeHtml(t('shot_overview'))}</p>
        <p class="shot-overview-progress">${escapeHtml(t('shot_progress', { done: reviewedCount(), total: pairs.length }))}</p>
      </div>
      <div class="shot-overview">${cards}</div>`;
    const form = document.getElementById('screenshot-form');
    if (form) {
        form.replaceChildren(buildLocalAiCard('overview'));
    }
}

function slotCard(item, side, index) {
    return `
      <figure class="shot-setup-card">
        <img src="${item.url}" alt="${escapeHtml(item.name)}">
        <span class="shot-slot-index">${escapeHtml(t('shot_pair_slot', { n: index + 1 }))}</span>
        <figcaption>${escapeHtml(item.name)}</figcaption>
        <button type="button" class="btn-secondary btn-panel-action" data-shot="unslot" data-side="${side}" data-id="${item.id}" aria-label="${escapeHtml(t('shot_remove_slot'))}: ${escapeHtml(item.name)}">${escapeHtml(t('shot_remove_slot'))}</button>
      </figure>`;
}

function setupStatusText(ready) {
    if (ready) return tp('shot_setup_ready', setupSources.length, { n: setupSources.length });
    if (setupSources.length > 0 || setupTargets.length > 0) {
        return t('shot_setup_counts', { sources: setupSources.length, targets: setupTargets.length });
    }
    return t('shot_setup_need');
}

function setupPlaceholder(side) {
    const key = side === 'source' ? 'shot_setup_empty_source' : 'shot_setup_empty_target';
    return `<div class="shot-setup-placeholder">${escapeHtml(t(key))}</div>`;
}

function paintSetup() {
    const stage = document.getElementById('screenshot-stage');
    if (!stage) return;
    stage.className = 'screenshot-stage is-setup';
    const ready = setupSources.length > 0 && setupSources.length === setupTargets.length;
    const hasAssigned = setupSources.length > 0 || setupTargets.length > 0;
    const poolSection = pool.length > 0
        ? `
      <h3 class="shot-setup-heading">${escapeHtml(t('shot_setup_pool'))}</h3>
      <div class="shot-setup-pool">${pool.map((item) => `
      <figure class="shot-setup-card">
        <img src="${item.url}" alt="${escapeHtml(item.name)}">
        <figcaption>${escapeHtml(item.name)}</figcaption>
        <span class="shot-setup-actions">
          <button type="button" class="btn-secondary btn-panel-action" data-shot="to-source" data-id="${item.id}" data-tooltip="${escapeHtml(t('shot_use_source_tip'))}" aria-label="${escapeHtml(t('shot_use_source'))}: ${escapeHtml(item.name)}">${escapeHtml(t('shot_use_source'))}</button>
          <button type="button" class="btn-secondary btn-panel-action" data-shot="to-target" data-id="${item.id}" data-tooltip="${escapeHtml(t('shot_use_target_tip'))}" aria-label="${escapeHtml(t('shot_use_target'))}: ${escapeHtml(item.name)}">${escapeHtml(t('shot_use_target'))}</button>
        </span>
      </figure>`).join('')}</div>`
        : '';

    const rowCount = Math.max(1, setupSources.length, setupTargets.length);
    const pairRows = [];
    for (let idx = 0; idx < rowCount; idx += 1) {
        const srcItem = setupSources[idx];
        const tgtItem = setupTargets[idx];
        pairRows.push(`
        <div class="shot-setup-pair-row">
          ${srcItem ? slotCard(srcItem, 'source', idx) : setupPlaceholder('source')}
          ${tgtItem ? slotCard(tgtItem, 'target', idx) : setupPlaceholder('target')}
        </div>`);
    }

    stage.innerHTML = `
      <div class="shot-overview-head">
        <p class="shot-overview-lead">${escapeHtml(t('shot_setup_lead'))}</p>
        <p class="shot-setup-names">${escapeHtml(t('shot_setup_names'))}</p>
        <p class="shot-overview-progress">${escapeHtml(setupStatusText(ready))}</p>
        <div class="shot-setup-toolbar">
          <button type="button" class="btn-secondary btn-panel-action" data-shot="setup-add">${escapeHtml(t('shot_setup_add'))}</button>
          <button type="button" class="btn-secondary btn-panel-action" data-shot="setup-swap"${hasAssigned ? '' : ' disabled'}>${escapeHtml(t('shot_setup_swap'))}</button>
        </div>
      </div>
      ${poolSection}
      <div class="shot-setup-pairs">
        <div class="shot-setup-pairs-head">
          <h3 class="shot-setup-heading">${escapeHtml(t('shot_source'))}</h3>
          <h3 class="shot-setup-heading">${escapeHtml(t('shot_target'))}</h3>
        </div>
        ${pairRows.join('')}
      </div>
      <div class="shot-setup-footer">
        <button type="button" class="btn-primary" data-shot="setup-review"${ready ? '' : ' disabled'}>${escapeHtml(t('shot_setup_review'))}</button>
      </div>`;
}

function markShapes(side) {
    if (side !== 'target') return '';
    return pairMarks().map((mark, index) => {
        if (mark.kind === 'screen') return '';
        const active = mark.id === activeId ? ' is-active' : '';
        const label = escapeHtml(t('shot_mark', { n: index + 1 }));
        if (mark.kind === 'area') {
            return `<button type="button" class="shot-area${active}" data-pin="${mark.id}" style="left:${(mark.x * 100).toFixed(2)}%;top:${(mark.y * 100).toFixed(2)}%;width:${(mark.w * 100).toFixed(2)}%;height:${(mark.h * 100).toFixed(2)}%" aria-label="${label}"><span class="shot-area-num">${index + 1}</span><span class="shot-area-handle shot-area-handle--ne" data-resize-handle="ne" aria-hidden="true"></span><span class="shot-area-handle shot-area-handle--sw" data-resize-handle="sw" aria-hidden="true"></span><span class="shot-area-handle shot-area-handle--se" data-resize-handle="se" aria-hidden="true"></span></button>`;
        }
        return `<button type="button" class="shot-pin${active}" data-pin="${mark.id}" style="left:${(mark.x * 100).toFixed(2)}%;top:${(mark.y * 100).toFixed(2)}%" aria-label="${label}">${index + 1}</button>`;
    }).join('');
}

function cardHtml(side, src, fileName = '') {
    const label = t(side === 'source' ? 'shot_source' : 'shot_target');
    return `
      <figure class="shot-card" data-side="${side}">
        <figcaption class="shot-card-label"><span class="shot-card-side">${escapeHtml(label)}</span>${fileName ? `<span class="shot-card-filename">${escapeHtml(fileName)}</span>` : ''}</figcaption>
        <div class="shot-frame" data-side="${side}"${side === 'target' ? ` tabindex="0" role="region" aria-label="${escapeHtml(t('shot_target'))}${fileName ? `: ${escapeHtml(fileName)}` : ''}"` : ''}>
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
    if (pinningMarkId != null) classes.push('is-pinning-mark');
    return classes.join(' ');
}

function buildScreenPicker() {
    const options = pairs.map((pair, idx) => {
        const name = pair.targetName || pair.sourceName || t('shot_pair', { current: idx + 1, total: pairs.length });
        const kind = pairKind(idx);
        const status = kind === 'clear' ? `✓ ${statusLabel(idx)}` : statusLabel(idx);
        return {
            value: String(idx),
            label: `${idx + 1}/${pairs.length} · ${name} · ${status}`
        };
    });
    return createListPicker({
        id: 'shot-screen-picker',
        value: String(pairIndex),
        ariaLabel: t('shot_screen_select_aria'),
        className: 'list-picker--shot list-picker--shot-nav',
        options,
        onChange: (value) => {
            const nextIdx = Number(value);
            if (!Number.isFinite(nextIdx) || nextIdx === pairIndex || nextIdx < 0 || nextIdx >= pairs.length) {
                return;
            }
            settleActiveEdit();
            pairIndex = nextIdx;
            activeId = null;
            deleteArmedId = null;
            pinningMarkId = null;
            hideMarks = false;
            resetZoom();
            paint({ preserveFocus: false });
        }
    });
}

function paintStage() {
    const stage = document.getElementById('screenshot-stage');
    if (!stage) return;
    const pair = pairs[pairIndex];
    if (!pair) return;
    const marksHere = pairMarks();
    const anchoredHere = hasCanvasMarks();
    if (!anchoredHere) hideMarks = false;
    stage.className = stageStateClasses();
    stage.style.setProperty('--shot-scale', String(scale));
    const peekBtn = layoutMode === 'single'
        ? tipButton('peek', t('shot_source_toggle'), t('shot_tip_peek'), ` aria-pressed="${peekingSource ? 'true' : 'false'}"`)
        : '';
    const toggleMarksLabel = hideMarks ? t('shot_show_marks') : t('shot_hide_marks');
    const toggleMarksTip = hideMarks ? t('shot_tip_show_marks') : t('shot_tip_hide_marks');
    const zoomLabel = formatZoomLabel(scale, t);
    const pagerHtml = pairs.length > 1
        ? `
      <div class="shot-pager">
        ${tipButton('prev', t('shot_prev'), t('shot_tip_prev'), pairIndex === 0 ? ' disabled' : '')}
        <div class="shot-pager-picker-slot"></div>
        ${tipButton('next', t('shot_next'), t('shot_tip_next'), pairIndex === pairs.length - 1 ? ' disabled' : '')}
      </div>`
        : '';
    const hintText = pinningMarkId != null ? t('shot_place_pin_hint') : t('shot_hint');
    stage.innerHTML = `
      <div class="shot-nav">
        <p class="shot-review-hint${pinningMarkId != null ? ' is-pinning' : ''}">${escapeHtml(hintText)}</p>
        <div class="shot-nav-tools">
          ${tipButton('layout', t('shot_side'), t('shot_tip_side'), ` aria-pressed="${layoutMode === 'side' ? 'true' : 'false'}"`)}
          ${peekBtn}
          ${tipButton('hide-marks', toggleMarksLabel, toggleMarksTip, ` aria-pressed="${hideMarks ? 'true' : 'false'}"${anchoredHere ? '' : ' disabled'}`)}
          ${tipButton('zoom', zoomLabel, t('shot_tip_zoom'), ` data-tooltip-placement="below" aria-pressed="${scale > 1 ? 'true' : 'false'}"`)}
        </div>
      </div>
      <div class="shot-cards">
        ${cardHtml('source', pair.source, pair.sourceName)}
        ${cardHtml('target', pair.target, pair.targetName)}
      </div>${pagerHtml}`;
    const pickerSlot = stage.querySelector('.shot-pager-picker-slot');
    if (pickerSlot) pickerSlot.appendChild(buildScreenPicker());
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

function renderSidebarCards(form) {
    const allMarks = pairMarks();
    const savedItems = allMarks.filter((item) => !(editing?.isNew && editing.id === item.id));
    if (!savedItems.length) {
        if (editing) return;
        const isCleared = cleared.has(pairIndex);
        const empty = document.createElement('div');
        empty.className = `shot-empty-card${isCleared ? ' is-cleared' : ''}`;
        const emptyTitle = document.createElement('p');
        emptyTitle.className = 'rw-form-title';
        emptyTitle.textContent = t(isCleared ? 'shot_cleared_title' : 'shot_empty_title');
        const emptyGuide = document.createElement('p');
        emptyGuide.className = 'shot-empty';
        emptyGuide.textContent = t(isCleared ? 'shot_cleared_guide' : 'shot_empty_guide');
        const clearBtn = document.createElement('button');
        clearBtn.type = 'button';
        clearBtn.className = 'btn-secondary btn-panel-action shot-clear-btn';
        clearBtn.dataset.shot = 'clear';
        clearBtn.setAttribute('aria-pressed', isCleared ? 'true' : 'false');
        clearBtn.setAttribute('data-cleared', isCleared ? 'true' : 'false');
        clearBtn.setAttribute('data-tooltip', t('shot_tip_clear'));
        clearBtn.textContent = t(isCleared ? 'shot_marked_clear' : 'shot_mark_clear');
        empty.append(emptyTitle, emptyGuide, clearBtn);
        form.appendChild(empty);
        return;
    }

    const section = document.createElement('div');
    section.className = 'shot-cards-section';
    const hasAiMarks = savedItems.some((item) => item.origin === 'ai');
    const headRow = document.createElement('div');
    headRow.className = 'shot-cards-head-row';
    const heading = document.createElement('p');
    heading.className = 'rw-form-title';
    heading.textContent = tp('shot_status_issues', savedItems.length, { n: savedItems.length });
    headRow.appendChild(heading);
    if (hasAiMarks) {
        const clearAiBtn = document.createElement('button');
        clearAiBtn.type = 'button';
        clearAiBtn.className = 'btn-secondary btn-panel-action shot-clear-ai-btn';
        clearAiBtn.dataset.shot = 'clear-ai-marks';
        clearAiBtn.textContent = t('shot_ai_clear_issues');
        headRow.appendChild(clearAiBtn);
    }
    section.appendChild(headRow);

    const list = document.createElement('div');
    list.className = 'shot-issue-list';
    savedItems.forEach((item) => {
        const number = allMarks.findIndex((m) => m.id === item.id) + 1;
        const sevClass = item.category === 'kudos' ? 'kudos' : (item.severity || 'minor');
        const card = document.createElement('article');
        card.className = `shot-issue-card severity-${sevClass}${item.id === activeId ? ' is-active' : ''}${item.id === pinningMarkId ? ' is-pinning' : ''}`;
        card.addEventListener('keydown', (event) => {
            if (event.target !== card) return;
            if (event.key !== 'Enter' && event.key !== ' ') return;
            event.preventDefault();
            activeId = item.id;
            deleteArmedId = null;
            paint();
        });
        card.dataset.cardId = String(item.id);
        card.tabIndex = 0;

        const header = document.createElement('header');
        header.className = 'shot-card-header';

        const left = document.createElement('div');
        left.className = 'shot-card-head-left';
        const badge = document.createElement('span');
        badge.className = 'shot-issue-badge';
        badge.textContent = String(number);
        const meta = document.createElement('span');
        meta.className = 'shot-issue-meta';
        const cat = t(feedbackCategoryLabelKey(item.category));
        const sev = item.category === 'kudos' ? '' : ` · ${t(feedbackSeverityLabelKey(item.severity))}`;
        meta.textContent = `${cat}${sev}`;
        left.append(badge, meta);
        if (item.origin === 'ai') {
            const aiBadge = document.createElement('span');
            aiBadge.className = 'shot-ai-badge';
            aiBadge.textContent = t('shot_ai_badge');
            left.appendChild(aiBadge);
        }

        const actions = document.createElement('div');
        actions.className = 'shot-card-actions';

        const editBtn = document.createElement('button');
        editBtn.type = 'button';
        editBtn.className = 'btn-icon shot-card-edit';
        editBtn.dataset.shot = 'edit-mark';
        editBtn.dataset.id = String(item.id);
        editBtn.setAttribute('data-tooltip', t('shot_edit_tip'));
        editBtn.setAttribute('aria-label', t('shot_edit_tip'));
        editBtn.innerHTML = EDIT_PENCIL_SVG;

        const delBtn = document.createElement('button');
        delBtn.type = 'button';
        delBtn.className = 'btn-icon shot-card-delete';
        delBtn.dataset.shot = 'arm-delete-card';
        delBtn.dataset.id = String(item.id);
        delBtn.setAttribute('data-tooltip', t('shot_remove'));
        delBtn.setAttribute('aria-label', t('shot_remove'));
        delBtn.textContent = '✕';

        actions.append(editBtn, delBtn);
        header.append(left, actions);
        card.appendChild(header);

        const quotedText = String(item.quoted || '').trim();
        if (quotedText) {
            const quotedEl = document.createElement('p');
            quotedEl.className = 'shot-card-quoted';
            quotedEl.textContent = `"${quotedText}"`;
            card.appendChild(quotedEl);
        }

        const commentText = String(item.text || '').trim();
        const shouldText = String(item.shouldRead || '').trim();
        if (commentText || !shouldText) {
            const bodyText = document.createElement('p');
            bodyText.className = 'shot-card-comment';
            bodyText.textContent = commentText || t('shot_no_comment');
            if (!commentText) bodyText.classList.add('is-muted');
            card.appendChild(bodyText);
        }
        if (shouldText) {
            const shouldLine = document.createElement('p');
            shouldLine.className = 'shot-card-should';
            const labelStrong = document.createElement('strong');
            labelStrong.textContent = `${t('shot_should')}: `;
            shouldLine.append(labelStrong, document.createTextNode(shouldText));
            card.appendChild(shouldLine);
        }

        const added = formatWhen(item.createdAt);
        const updated = formatWhen(item.updatedAt);
        const timeBits = [];
        if (added) timeBits.push(t('shot_added', { when: added }));
        if (updated && updated !== added) timeBits.push(t('shot_updated', { when: updated }));
        if (timeBits.length || item.kind === 'screen') {
            const footer = document.createElement('div');
            footer.className = 'shot-card-footer';
            if (timeBits.length) {
                const timeEl = document.createElement('p');
                timeEl.className = 'shot-meta';
                timeEl.textContent = timeBits.join(' · ');
                footer.appendChild(timeEl);
            }
            if (item.kind === 'screen') {
                const pinLink = document.createElement('button');
                pinLink.type = 'button';
                pinLink.className = `ai-quiet-link shot-card-pin-link${item.id === pinningMarkId ? ' is-active' : ''}`;
                pinLink.dataset.shot = 'place-pin';
                pinLink.dataset.id = String(item.id);
                pinLink.setAttribute('aria-pressed', item.id === pinningMarkId ? 'true' : 'false');
                pinLink.setAttribute('data-tooltip', t('shot_place_pin_tip'));
                pinLink.textContent = t('shot_place_pin');
                footer.appendChild(pinLink);
            }
            card.appendChild(footer);
        }

        if (deleteArmedId === item.id) {
            const confirmWrap = document.createElement('div');
            confirmWrap.className = 'shot-card-delete-confirm';
            const ask = document.createElement('p');
            ask.className = 'shot-delete-ask';
            ask.textContent = t('shot_delete_ask');
            const row = document.createElement('div');
            row.className = 'shot-delete-row';
            const yes = document.createElement('button');
            yes.type = 'button';
            yes.className = 'btn-secondary btn-panel-action rw-delete';
            yes.dataset.shot = 'confirm-delete-card';
            yes.dataset.id = String(item.id);
            yes.textContent = t('shot_delete_yes');
            const no = document.createElement('button');
            no.type = 'button';
            no.className = 'btn-secondary btn-panel-action';
            no.dataset.shot = 'cancel-delete';
            no.textContent = t('shot_delete_cancel');
            row.append(yes, no);
            confirmWrap.append(ask, row);
            card.appendChild(confirmWrap);
        }

        list.appendChild(card);
    });
    section.appendChild(list);
    form.appendChild(section);
}

function paintForm() {
    const form = document.getElementById('screenshot-form');
    if (!form) return;
    form.replaceChildren();
    const mark = editingMark();
    if (mark) {
        const number = pairMarks().findIndex((item) => item.id === mark.id) + 1;
        const compose = document.createElement('div');
        compose.className = 'shot-compose-card';

        const title = document.createElement('p');
        title.className = 'rw-form-title';
        title.textContent = t(editing?.isNew ? 'shot_form_new_title' : 'shot_form_edit_title', { n: number });
        compose.appendChild(title);

        const categoryHint = createInfoHintButton(t(feedbackCategoryHintKey(mark.category)));
        const categoryPicker = createListPicker({
            id: 'shot-category',
            value: mark.category,
            ariaLabel: t('shot_category'),
            className: 'list-picker--shot',
            options: SCREENSHOT_FEEDBACK_CATEGORIES.map((id) => ({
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
            }
        });
        const categoryField = document.createElement('div');
        categoryField.className = 'shot-field';
        const categoryRow = document.createElement('div');
        categoryRow.className = 'shot-picker-row';
        categoryRow.append(categoryPicker, categoryHint);
        categoryField.append(fieldLabel(t('shot_category')), categoryRow);
        compose.appendChild(categoryField);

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
            }
        }), severityHint);
        severityField.append(fieldLabel(t('shot_severity')), severityRow);
        compose.appendChild(severityField);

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
        compose.appendChild(commentWrap);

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
        compose.appendChild(shouldWrap);

        const actions = document.createElement('div');
        actions.className = 'shot-form-actions';
        const saveBtn = document.createElement('button');
        saveBtn.type = 'submit';
        saveBtn.className = 'btn-primary shot-save-btn';
        saveBtn.id = 'shot-save-btn';
        saveBtn.textContent = t('shot_save');
        const cancelBtn = document.createElement('button');
        cancelBtn.type = 'button';
        cancelBtn.className = 'btn-secondary btn-panel-action';
        cancelBtn.id = 'shot-cancel-btn';
        cancelBtn.dataset.shot = 'cancel-edit';
        cancelBtn.textContent = t('shot_delete_cancel');
        actions.append(saveBtn, cancelBtn);
        compose.appendChild(actions);

        form.appendChild(compose);
    }

    renderSidebarCards(form);
    form.appendChild(buildLocalAiCard('review'));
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
    const mark = editingMark();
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

function removeMarkById(id) {
    marks = marks.filter((mark) => mark.id !== id);
    if (activeId === id) activeId = null;
    if (editing?.id === id) editing = null;
    if (deleteArmedId === id) deleteArmedId = null;
    if (pinningMarkId === id) pinningMarkId = null;
    if (!pairMarks().length) hideMarks = false;
    void persistNow();
}

function settleActiveEdit({ discardBlank = true } = {}) {
    if (!editing) return;
    readFormIntoMark();
    const mark = editingMark();
    const id = editing.id;
    const wasNew = editing.isNew;
    editing = null;
    if (discardBlank && wasNew && isMarkBlank(mark)) {
        removeMarkById(id);
        return;
    }
    void persistNow();
}

function startEditMark(id, { isNew = false } = {}) {
    if (editing && editing.id !== id) {
        settleActiveEdit();
    }
    const mark = marks.find((item) => item.id === id && item.pair === pairIndex);
    if (!mark) return;
    const snapshot = isNew
        ? null
        : {
            category: mark.category,
            severity: mark.severity,
            text: mark.text || '',
            shouldRead: mark.shouldRead || '',
            origin: mark.origin,
            updatedAt: Number(mark.updatedAt || 0)
        };
    activeId = mark.id;
    editing = { id: mark.id, isNew, snapshot };
    deleteArmedId = null;
    pinningMarkId = null;
    hideMarks = false;
}

function saveActiveEdit() {
    const mark = editingMark();
    if (!editing || !mark) return;
    readFormIntoMark();
    if (!editing.isNew && mark.origin === 'ai') {
        mark.origin = 'user';
    }
    mark.updatedAt = Date.now();
    activeId = mark.id;
    editing = null;
    deleteArmedId = null;
    void persistNow();
    paint({ preserveFocus: false });
}

function cancelActiveEdit() {
    if (!editing) return;
    const id = editing.id;
    const wasNew = editing.isNew;
    const snapshot = editing.snapshot;
    editing = null;
    deleteArmedId = null;
    if (wasNew) {
        removeMarkById(id);
    } else if (snapshot) {
        const mark = marks.find((item) => item.id === id);
        if (mark) Object.assign(mark, snapshot);
        void persistNow();
    }
    paint({ preserveFocus: false });
}

function addMark(partial) {
    settleActiveEdit();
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
    startEditMark(id, { isNew: true });
    paint({ preserveFocus: false });
    document.getElementById('shot-comment')?.focus();
}

function pointInZoom(event, zoom) {
    const rect = zoom.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    return {
        x: Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width)),
        y: Math.min(1, Math.max(0, (event.clientY - rect.top) / rect.height))
    };
}

function applyMarkElementRect(el, kind, rect) {
    if (!el || !rect) return;
    el.style.left = `${(rect.x * 100).toFixed(2)}%`;
    el.style.top = `${(rect.y * 100).toFixed(2)}%`;
    if (kind === 'area') {
        el.style.width = `${(rect.w * 100).toFixed(2)}%`;
        el.style.height = `${(rect.h * 100).toFixed(2)}%`;
    }
}

function onPointerDown(event) {
    if (view !== 'review') return;
    if (event.button !== 0 && event.button !== 1) return;
    const zoom = event.target.closest('.shot-frame .shot-zoom');
    if (!zoom) return;
    const side = zoom.closest('.shot-frame')?.dataset.side || '';

    // Allow dragging existing pins/area boxes and resizing area corner handles on the target side.
    if (event.button === 0 && side === 'target' && !spaceDown && pinningMarkId == null) {
        const handleEl = event.target.closest('[data-resize-handle]');
        const pinEl = event.target.closest('[data-pin]');
        if (pinEl) {
            const markId = Number(pinEl.dataset.pin);
            const mark = marks.find((item) => item.id === markId && item.pair === pairIndex);
            const point = pointInZoom(event, zoom);
            if (mark && point) {
                event.preventDefault();
                drag = {
                    mode: handleEl && mark.kind === 'area' ? 'resize' : 'move',
                    handle: handleEl?.dataset.resizeHandle || '',
                    markId: mark.id,
                    markKind: mark.kind,
                    startRect: { x: mark.x, y: mark.y, w: mark.w || 0, h: mark.h || 0 },
                    nextRect: null,
                    pointerId: event.pointerId,
                    startX: event.clientX,
                    startY: event.clientY,
                    origin: point,
                    moved: false,
                    zoom,
                    el: pinEl
                };
                try {
                    zoom.setPointerCapture?.(event.pointerId);
                } catch {
                    /* A pointer that is already gone should not cancel the interaction. */
                }
                return;
            }
        }
    }

    if (event.target.closest('button, a, input, textarea, select, .list-picker')) return;
    const panning = side === 'source'
        ? scale > 1
        : scale > 1 && (spaceDown || event.button === 1);
    if (side === 'source' && !panning) return;
    if (event.button === 1) event.preventDefault();
    const point = pointInZoom(event, zoom);
    if (!point) return;
    drag = {
        mode: panning ? 'pan' : 'draw',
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
    if (drag.mode === 'move' || drag.mode === 'resize') {
        if (Math.hypot(dx, dy) > 4) drag.moved = true;
        if (!drag.moved) return;
        const point = pointInZoom(event, drag.zoom);
        if (!point) return;
        drag.el?.classList.add('is-dragging');
        const nextRect = drag.mode === 'resize'
            ? resizeMarkRect(drag.startRect, drag.handle, point)
            : moveMarkRect(
                { kind: drag.markKind, ...drag.startRect },
                point.x - drag.origin.x,
                point.y - drag.origin.y
            );
        drag.nextRect = nextRect;
        applyMarkElementRect(drag.el, drag.markKind, nextRect);
        return;
    }
    if (Math.hypot(dx, dy) > 6) drag.moved = true;
    if (drag.panning) {
        if (!drag.moved) return;
        const rect = drag.zoom.closest('.shot-frame')?.getBoundingClientRect();
        const clamped = clampPan({
            panX: drag.panX + dx,
            panY: drag.panY + dy,
            scale,
            frameWidth: rect?.width || 0,
            frameHeight: rect?.height || 0
        });
        panX = clamped.panX;
        panY = clamped.panY;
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
    if (done.mode === 'move' || done.mode === 'resize') {
        done.el?.classList.remove('is-dragging');
        if (!done.moved || !done.nextRect) return;
        const mark = marks.find((item) => item.id === done.markId && item.pair === pairIndex);
        if (!mark) return;
        mark.x = done.nextRect.x;
        mark.y = done.nextRect.y;
        if (mark.kind === 'area') {
            mark.w = done.nextRect.w;
            mark.h = done.nextRect.h;
        }
        mark.updatedAt = Date.now();
        activeId = mark.id;
        suppressNextPinClick = true;
        setTimeout(() => {
            suppressNextPinClick = false;
        }, 0);
        void persistNow();
        paint({ preserveFocus: false });
        return;
    }
    done.zoom.querySelector('.shot-draft')?.remove();
    if (done.panning) return;
    if (pinningMarkId != null) {
        const targetMark = marks.find((item) => item.id === pinningMarkId && item.pair === pairIndex);
        if (targetMark) {
            if (!done.moved) {
                targetMark.kind = 'pin';
                targetMark.x = done.origin.x;
                targetMark.y = done.origin.y;
                targetMark.w = 0;
                targetMark.h = 0;
            } else if (done.box && done.box.w >= 0.01 && done.box.h >= 0.01) {
                targetMark.kind = 'area';
                targetMark.x = done.box.x;
                targetMark.y = done.box.y;
                targetMark.w = done.box.w;
                targetMark.h = done.box.h;
            } else {
                return;
            }
            targetMark.updatedAt = Date.now();
            activeId = targetMark.id;
            pinningMarkId = null;
            hideMarks = false;
            void persistNow();
            paint({ preserveFocus: false });
            return;
        }
        pinningMarkId = null;
    }
    if (!done.moved) {
        if (activeId != null && !editingMark()) {
            activeId = null;
            paint({ preserveFocus: false });
            return;
        }
        addMark({ kind: 'pin', x: done.origin.x, y: done.origin.y });
        return;
    }
    if (!done.box || done.box.w < 0.01 || done.box.h < 0.01) return;
    addMark({ kind: 'area', ...done.box });
}

function onPointerCancel(event) {
    if (!drag || event.pointerId !== drag.pointerId) return;
    if (drag.mode === 'move' || drag.mode === 'resize') {
        drag.el?.classList.remove('is-dragging');
        applyMarkElementRect(drag.el, drag.markKind, drag.startRect);
        drag = null;
        return;
    }
    drag.zoom.querySelector('.shot-draft')?.remove();
    drag = null;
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

async function createShotProject(packed, { sample = false, fileName = '', persist = true, sourceLang = '', targetLang = '' } = {}) {
    const title = fileName || (packed.length === 1 ? packed[0].targetName : t('shot_set_name', { count: packed.length }));
    let id = 0;
    if (persist) {
        id = await createProject({
            name: title,
            fileName: title,
            format: 'screenshots',
            sourceLang: sourceLang || '',
            targetLang: targetLang || '',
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
        const { pruneStoredProjects } = await import('../core/projectStore.js');
        await pruneStoredProjects();
    }
    projectId = id;
    sampleFlag = sample;
    projectTitle = title;
    projectSourceLang = sourceLang || '';
    projectTargetLang = targetLang || '';
    pairs = packed.map((pair) => ({
        source: pair.source,
        target: pair.target,
        sourceName: pair.sourceName || '',
        targetName: pair.targetName || ''
    }));
    marks = [];
    cleared = new Set();
    view = pairs.length === 1 ? 'review' : 'overview';
    pairIndex = 0;
    activeId = null;
    editing = null;
    deleteArmedId = null;
    pinningMarkId = null;
    reveal();
}

function reveal() {
    document.getElementById('editor-app')?.classList.add('screenshot-room-open');
    document.getElementById('editor-app')?.classList.remove('resource-window-open');
    const root = document.getElementById('screenshot-room');
    root?.removeAttribute('hidden');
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
    projectSourceLang = String(project.sourceLang || '');
    projectTargetLang = String(project.targetLang || '');
    marks = Array.isArray(project.formatState?.marks) ? project.formatState.marks.map((mark) => ({ ...mark })) : [];
    cleared = new Set(project.formatState?.cleared || []);
    nextId = marks.reduce((max, mark) => Math.max(max, Number(mark.id) || 0), 0) + 1;
    view = pairs.length === 1 ? 'review' : 'overview';
    reveal();
}

function createSetupItem(file) {
    const url = URL.createObjectURL(file);
    ownedUrls.push(url);
    setupSeq += 1;
    return { id: setupSeq, name: file.name, url, blob: file };
}

/**
 * Appends additional image files to the manual pairing pool while in Setup view.
 * @param {FileList|File[]} fileList
 */
function appendSetupFiles(fileList) {
    const images = [...(fileList || [])].filter(isImageFile);
    if (!images.length) return;
    images.forEach((file) => {
        pool.push(createSetupItem(file));
    });
    paint();
}

/**
 * @param {Array<{ source: File, target: File }>|File[]} items
 * @param {{ setup?: boolean, initialPairs?: Array<{ source: File, target: File }>, persist?: boolean, sourceLang?: string, targetLang?: string }} [options]
 */
export async function openScreenshotFiles(items, { setup = false, initialPairs = [], persist = true, sourceLang = '', targetLang = '' } = {}) {
    releaseOwnedUrls();
    resetSession();
    if (setup) {
        projectSourceLang = sourceLang || '';
        projectTargetLang = targetLang || '';
        (initialPairs || []).forEach((pair) => {
            if (pair?.source) setupSources.push(createSetupItem(pair.source));
            if (pair?.target) setupTargets.push(createSetupItem(pair.target));
        });
        pool = (items || []).map(createSetupItem);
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
    await createShotProject(packed, { persist, sourceLang, targetLang });
}

/** Opens the sample set, restoring marks when this browser already has them. */
export async function openScreenshotRoom() {
    releaseOwnedUrls();
    resetSession();
    const { SAMPLE_PAIRS } = await import('./screenshotSamples.js');
    const db = getDb();
    const rows = await db.projects.toArray();
    const existing = rows.find((row) => row.format === 'screenshots' && row.formatState?.sample);
    if (existing) {
        const existingMarks = Array.isArray(existing.formatState?.marks) ? existing.formatState.marks : [];
        const existingCleared = Array.isArray(existing.formatState?.cleared) ? existing.formatState.cleared : [];
        const pairCount = await db.shotPairs.where('projectId').equals(existing.id).count();
        if (pairCount >= SAMPLE_PAIRS.length || existingMarks.length > 0 || existingCleared.length > 0) {
            await openStoredScreenshots(existing.id);
            return;
        }
        await db.shotPairs.where('projectId').equals(existing.id).delete();
        await db.projects.delete(existing.id);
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
    await createShotProject(packed, {
        sample: true,
        fileName: t('shot_example'),
        sourceLang: 'en-US',
        targetLang: 'es-ES'
    });
}

/**
 * @param {{ fromHistory?: boolean }} [options]
 */
export function closeScreenshotRoom({ fromHistory = false } = {}) {
    const root = document.getElementById('screenshot-room');
    if (!root || root.hidden) return;
    settleActiveEdit();
    void persistNow();
    abortAiRun();
    void releaseWebGpuVisionEngine();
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
    const stage = document.getElementById('screenshot-stage');
    const frame = stage?.querySelector('.shot-frame');
    const rect = frame?.getBoundingClientRect();
    const clamped = clampPan({
        panX,
        panY,
        scale,
        frameWidth: rect?.width || 0,
        frameHeight: rect?.height || 0
    });
    if (rect?.width && rect?.height) {
        panX = clamped.panX;
        panY = clamped.panY;
    }
    document.querySelectorAll('#screenshot-stage .shot-zoom').forEach((el) => {
        el.style.transform = `translate(${panX}px, ${panY}px) scale(${scale})`;
    });
    if (stage) {
        stage.style.setProperty('--shot-scale', String(scale));
        stage.classList.toggle('is-zoomed', scale > 1);
    }
    const zoomBtn = stage?.querySelector('[data-shot="zoom"]');
    if (zoomBtn) {
        const zoomLabel = formatZoomLabel(scale, t);
        zoomBtn.textContent = zoomLabel;
        zoomBtn.setAttribute('aria-label', zoomLabel);
        zoomBtn.setAttribute('aria-pressed', scale > 1 ? 'true' : 'false');
    }
}

function toggleHideMarks(triggerButton = null) {
    if (!hasCanvasMarks()) return;
    hideMarks = !hideMarks;
    const stage = document.getElementById('screenshot-stage');
    stage?.classList.toggle('is-marks-hidden', hideMarks);
    const btn = triggerButton || stage?.querySelector('[data-shot="hide-marks"]');
    if (btn) {
        btn.setAttribute('aria-pressed', hideMarks ? 'true' : 'false');
        const nextLabel = hideMarks ? t('shot_show_marks') : t('shot_hide_marks');
        const nextTip = hideMarks ? t('shot_tip_show_marks') : t('shot_tip_hide_marks');
        btn.textContent = nextLabel;
        btn.setAttribute('aria-label', nextLabel);
        btn.setAttribute('data-tooltip', nextTip);
    }
    hideTooltip();
}

function toggleCurrentPairClear() {
    if (pairMarks().length) return;
    settleActiveEdit();
    if (cleared.has(pairIndex)) cleared.delete(pairIndex);
    else cleared.add(pairIndex);
    activeId = null;
    deleteArmedId = null;
    void persistNow();
    paint({ preserveFocus: false });
}

function syncPeekState(active) {
    peekingSource = Boolean(active);
    const stage = document.getElementById('screenshot-stage');
    stage?.classList.toggle('is-peeking-source', layoutMode === 'single' && peekingSource);
    const btn = stage?.querySelector('[data-shot="peek"]');
    if (btn) btn.setAttribute('aria-pressed', peekingSource ? 'true' : 'false');
}

async function collectWorkspaceGlossary() {
    const live = getState('glossary');
    if (Array.isArray(live) && live.length > 0) {
        return live
            .filter((entry) => entry && String(entry.term || '').trim() && String(entry.target || '').trim())
            .map((entry) => ({ term: String(entry.term), target: String(entry.target) }));
    }
    const wsProjectId = getState('currentProjectId');
    if (!wsProjectId || wsProjectId === projectId) return [];
    try {
        const rows = await fetchAllGlossaryEntries(wsProjectId);
        return (rows || [])
            .filter((entry) => entry && String(entry.term || '').trim() && String(entry.target || '').trim())
            .map((entry) => ({ term: String(entry.term), target: String(entry.target) }));
    } catch {
        return [];
    }
}

function applyAiIssuesToPair(idx, issues) {
    marks = marks.filter((mark) => !(mark.pair === idx && mark.origin === 'ai'));
    const now = Date.now();
    for (const issue of issues || []) {
        const id = nextId;
        nextId += 1;
        marks.push({
            id,
            pair: idx,
            kind: 'screen',
            origin: 'ai',
            x: 0,
            y: 0,
            w: 0,
            h: 0,
            category: issue.category || 'fluency',
            severity: issue.severity || 'minor',
            quoted: issue.quoted || '',
            text: issue.comment || '',
            shouldRead: issue.shouldRead || '',
            createdAt: now,
            updatedAt: now
        });
    }
    if ((issues || []).length > 0) {
        cleared.delete(idx);
        aiRun.checkedEmptyPairs.delete(idx);
    } else {
        aiRun.checkedEmptyPairs.add(idx);
    }
    void persistNow();
}

function clearAiMarksOnCurrentPair() {
    const before = marks.length;
    marks = marks.filter((mark) => !(mark.pair === pairIndex && mark.origin === 'ai'));
    if (marks.length === before) return;
    if (activeId != null && !marks.some((m) => m.id === activeId)) activeId = null;
    if (pinningMarkId != null && !marks.some((m) => m.id === pinningMarkId)) pinningMarkId = null;
    if (editing && !marks.some((m) => m.id === editing.id)) editing = null;
    if (!pairMarks().length) hideMarks = false;
    void persistNow();
    paint({ preserveFocus: false });
}

function formatVisualLqaError(err) {
    if (err && typeof err === 'object' && err.code === 'vision_unsupported') {
        return t('shot_ai_vision_unsupported');
    }
    if (err && typeof err === 'object' && err.code === 'device_lost') {
        return t('shot_ai_device_lost');
    }
    if (err && typeof err === 'object' && typeof err.message === 'string' && err.message.trim()) {
        return err.message.trim();
    }
    return t('shot_ai_failed');
}

async function promptAiSetup(mode = null, targetIdx = -1) {
    syncSelectedModelFromSettings();
    aiRun.showSetup = true;
    aiRun.setupBusy = false;
    aiRun.error = '';
    aiRun.info = null;
    aiRun.pendingMode = mode;
    aiRun.pendingPairIndex = targetIdx;
    aiRun.setupSupported = null;
    paintAiCard();
    try {
        const [cap, list] = await Promise.all([
            detectWebGpuCapability(),
            listCachedWebGpuModels()
        ]);
        aiRun.setupSupported = Boolean(cap?.supported);
        cachedWebGpuUrls = new Set((list || []).map((entry) => String(entry?.url || entry?.key || '')));
    } catch {
        aiRun.setupSupported = false;
    }
    paintAiCard();
}

async function enableBuiltInAiAndContinue() {
    if (aiRun.setupBusy) return;
    const spec = getWebGpuModelSpec(selectedShotAiModel || VISUAL_LQA_RECOMMENDED_MODEL);
    if (!isShotModelCached(spec.id)) {
        const quota = await checkStorageQuotaForModel(spec.sizeBytes);
        if (!quota.ok && quota.availableBytes != null) {
            const lang = document.documentElement.lang || 'en';
            aiRun.error = t('ai_webgpu_error_quota_space', {
                needed: formatStorageBytes(spec.sizeBytes, lang),
                available: formatStorageBytes(quota.availableBytes, lang)
            });
            paintAiCard();
            return;
        }
    }

    aiRun.setupBusy = true;
    aiRun.error = '';
    aiRun.active = true;
    aiRun.phase = isShotModelCached(spec.id) ? 'warming' : 'downloading';
    aiRun.pct = isShotModelCached(spec.id) ? null : 0;
    const controller = new AbortController();
    aiRun.abortController = controller;
    paintAiCard();

    try {
        const modelToEnable = spec.id;
        await ensureWebGpuEngine(modelToEnable, {
            vision: true,
            signal: controller.signal,
            onProgress: (info) => {
                aiRun.phase = info.phase === 'downloading'
                    ? 'downloading'
                    : info.phase === 'initializing'
                        ? 'initializing'
                        : 'warming';
                aiRun.pct = info.phase === 'downloading' ? info.pct : null;
                paintAiCard();
            }
        });
        cachedWebGpuUrls.add(spec.url);
        setAiProvider('webgpu');
        setAiModel(modelToEnable, 'webgpu');
        setAiConnected(true);
        document.dispatchEvent(new CustomEvent('algoloc:ai-connected-change'));
        const nextMode = aiRun.pendingMode;
        const nextIdx = aiRun.pendingPairIndex >= 0 ? aiRun.pendingPairIndex : pairIndex;
        aiRun.active = false;
        aiRun.showSetup = false;
        aiRun.setupBusy = false;
        aiRun.abortController = null;
        aiRun.pendingMode = null;
        aiRun.pendingPairIndex = -1;
        paintAiCard();
        if (nextMode) {
            void startAiCheck({ mode: nextMode, targetPairIndex: nextIdx });
        }
    } catch (err) {
        const aborted = err?.name === 'AbortError' || controller.signal.aborted;
        aiRun.active = false;
        aiRun.setupBusy = false;
        aiRun.abortController = null;
        aiRun.phase = '';
        aiRun.pct = null;
        if (aborted) {
            aiRun.showSetup = false;
            aiRun.info = { kind: 'cancelled' };
        } else {
            aiRun.error = formatVisualLqaError(err);
        }
        paintAiCard();
    }
}

async function startAiCheck({ mode = 'single', targetPairIndex = pairIndex } = {}) {
    if (aiRun.active || !pairs.length) return;
    if (!visualLqaRunnerOverride && !isAiReady()) {
        await promptAiSetup(mode, targetPairIndex);
        return;
    }

    const providerId = getAiProvider();
    const credentials = getAiCredentials(providerId);
    const memoryHintKey = getVisualLqaMemoryHint({
        providerId,
        model: credentials.model,
        deviceMemory: typeof navigator !== 'undefined' ? navigator.deviceMemory : undefined
    });

    const indices = mode === 'batch'
        ? pairs.map((_, idx) => idx)
        : [Math.max(0, Math.min(pairs.length - 1, targetPairIndex))];

    const controller = new AbortController();
    aiRun = {
        ...aiRun,
        active: true,
        mode,
        currentPair: indices[0],
        done: 0,
        total: indices.length,
        phase: '',
        pct: null,
        error: '',
        info: '',
        hint: memoryHintKey === '12b_tight_ram' ? t('shot_ai_memory_hint_12b') : '',
        showSetup: false,
        setupBusy: false,
        abortController: controller
    };
    paint({ preserveFocus: true });

    const runner = visualLqaRunnerOverride || runVisualLqaOnPair;
    const glossaryHits = await collectWorkspaceGlossary();
    const uiLang = document.documentElement.lang === 'es' ? 'es' : 'en';
    let totalIssues = 0;
    let downgraded = false;

    try {
        for (let step = 0; step < indices.length; step += 1) {
            if (controller.signal.aborted) {
                throw new DOMException('Aborted', 'AbortError');
            }
            const idx = indices[step];
            aiRun.currentPair = idx;
            aiRun.done = step;
            aiRun.pass = 'layout';
            paintAiCard();
            if (view === 'overview') paintOverview();

            const pair = pairs[idx];
            if (!pair) continue;
            const result = await runner({
                source: pair.source,
                target: pair.target,
                sourceLang: projectSourceLang,
                targetLang: projectTargetLang,
                glossaryHits,
                uiLang,
                providerId,
                credentials,
                signal: controller.signal,
                onPass: (pass) => {
                    aiRun.pass = pass;
                    paintAiCard();
                }
            });
            if (controller.signal.aborted) {
                throw new DOMException('Aborted', 'AbortError');
            }
            if (result?.downgradedRetry) downgraded = true;
            const found = Array.isArray(result?.issues) ? result.issues : [];
            totalIssues += found.length;
            applyAiIssuesToPair(idx, found);
            aiRun.done = step + 1;
            aiRun.pass = '';

            if (view === 'overview') {
                paintOverview();
                paintChrome();
            } else if (view === 'review' && idx === pairIndex) {
                paintStage();
                paintForm();
                paintChrome();
            } else {
                paintChrome();
            }
        }

        aiRun.active = false;
        aiRun.currentPair = -1;
        aiRun.phase = '';
        aiRun.pass = '';
        aiRun.pct = null;
        aiRun.abortController = null;
        if (mode === 'batch') {
            aiRun.info = totalIssues > 0
                ? { kind: 'batch_issues', screens: indices.length, n: totalIssues, retry: downgraded }
                : { kind: 'batch_none', screens: indices.length, retry: downgraded };
        } else {
            // Single-screen findings appear directly above the card; only announce empty/retry states.
            aiRun.info = totalIssues > 0
                ? (downgraded ? { kind: 'retry', retry: true } : null)
                : { kind: 'single_none', retry: downgraded };
        }
    } catch (err) {
        const aborted = err?.name === 'AbortError' || controller.signal.aborted;
        aiRun.active = false;
        aiRun.currentPair = -1;
        aiRun.phase = '';
        aiRun.pass = '';
        aiRun.pct = null;
        aiRun.abortController = null;
        if (aborted) {
            aiRun.info = { kind: 'cancelled' };
        } else {
            aiRun.error = formatVisualLqaError(err);
        }
    }

    paint({ preserveFocus: true });
}

function onNavClick(event) {
    const button = event.target.closest('[data-shot]');
    if (!button || button.disabled) return;
    const action = button.dataset.shot;
    if (action === 'ai-check-all') {
        void startAiCheck({ mode: 'batch', targetPairIndex: 0 });
        return;
    }
    if (action === 'ai-check-screen') {
        void startAiCheck({ mode: 'single', targetPairIndex: pairIndex });
        return;
    }
    if (action === 'ai-cancel') {
        if (aiRun.abortController) {
            aiRun.abortController.abort();
        }
        return;
    }
    if (action === 'ai-enable-webgpu') {
        void enableBuiltInAiAndContinue();
        return;
    }
    if (action === 'ai-open-setup') {
        void promptAiSetup(null, -1);
        return;
    }
    if (action === 'ai-setup-cancel') {
        aiRun.showSetup = false;
        aiRun.error = '';
        aiRun.pendingMode = null;
        aiRun.pendingPairIndex = -1;
        paintAiCard();
        return;
    }
    if (action === 'ai-open-lmstudio') {
        openLmStudioModal({
            onConnected: () => {
                const nextMode = aiRun.pendingMode;
                const nextIdx = aiRun.pendingPairIndex >= 0 ? aiRun.pendingPairIndex : pairIndex;
                aiRun.showSetup = false;
                aiRun.error = '';
                aiRun.pendingMode = null;
                aiRun.pendingPairIndex = -1;
                paintAiCard();
                if (nextMode) {
                    void startAiCheck({ mode: nextMode, targetPairIndex: nextIdx });
                }
            }
        });
        return;
    }
    if (action === 'ai-banner-dismiss') {
        aiRun.showSetup = false;
        aiRun.error = '';
        aiRun.info = null;
        paintAiCard();
        return;
    }
    if (action === 'clear-ai-marks') {
        clearAiMarksOnCurrentPair();
        return;
    }
    if (action === 'place-pin') {
        const id = Number(button.dataset.id);
        settleActiveEdit();
        pinningMarkId = pinningMarkId === id ? null : id;
        activeId = id;
        hideMarks = false;
        paint({ preserveFocus: false });
        return;
    }
    if (action === 'open') {
        settleActiveEdit();
        pairIndex = Number(button.dataset.pair) || 0;
        view = 'review';
        activeId = null;
        deleteArmedId = null;
        pinningMarkId = null;
        hideMarks = false;
        resetZoom();
    }
    if (action === 'prev' && pairIndex > 0) {
        settleActiveEdit();
        pairIndex -= 1;
        activeId = null;
        deleteArmedId = null;
        pinningMarkId = null;
        hideMarks = false;
        resetZoom();
    }
    if (action === 'next' && pairIndex < pairs.length - 1) {
        settleActiveEdit();
        pairIndex += 1;
        activeId = null;
        deleteArmedId = null;
        pinningMarkId = null;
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
        toggleHideMarks(button);
        return;
    }
    if (action === 'zoom') {
        if (scale > 1) resetZoom();
        else scale = 2;
    }
    if (action === 'clear' && !pairMarks().length) {
        toggleCurrentPairClear();
        return;
    }
    if (action === 'cancel-edit') {
        cancelActiveEdit();
        return;
    }
    if (action === 'edit-mark') {
        startEditMark(Number(button.dataset.id), { isNew: false });
        paint({ preserveFocus: false });
        document.getElementById('shot-comment')?.focus();
        return;
    }
    if (action === 'arm-delete-card') {
        settleActiveEdit();
        const id = Number(button.dataset.id);
        deleteArmedId = id;
        activeId = id;
        paint({ preserveFocus: false });
        return;
    }
    if (action === 'cancel-delete') {
        deleteArmedId = null;
        paint({ preserveFocus: false });
        return;
    }
    if (action === 'confirm-delete-card') {
        removeMarkById(Number(button.dataset.id));
        paint({ preserveFocus: false });
        return;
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
    if (action === 'setup-add') {
        document.getElementById('screenshotSetupAddInput')?.click();
        return;
    }
    if (action === 'setup-swap') {
        [setupSources, setupTargets] = [setupTargets, setupSources];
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
    if (reviewedCount() === 0) return;
    settleActiveEdit();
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

const SHOT_SIDE_WIDTH_KEY = 'algoloc_shot_side_width';

function initScreenshotSideResizer() {
    const resizer = document.getElementById('screenshot-resizer-v');
    const body = document.querySelector('.screenshot-room-body');
    if (!resizer || !(body instanceof HTMLElement)) return;

    try {
        const saved = Number(localStorage.getItem(SHOT_SIDE_WIDTH_KEY));
        if (Number.isFinite(saved) && saved >= 260 && saved <= 540) {
            body.style.setProperty('--shot-side-width', `${Math.round(saved)}px`);
        }
    } catch {
        // Storage may be unavailable.
    }

    let dragging = false;
    let lastWidth = 0;

    resizer.addEventListener('pointerdown', (event) => {
        if (resizer.hidden) return;
        event.preventDefault();
        dragging = true;
        lastWidth = 0;
        resizer.classList.add('resizing');
        document.body.classList.add('is-col-resizing');
    });

    document.addEventListener('pointermove', (event) => {
        if (!dragging) return;
        const rect = body.getBoundingClientRect();
        const maxW = Math.min(540, Math.max(300, Math.floor(rect.width * 0.5)));
        const next = Math.round(Math.max(260, Math.min(maxW, rect.right - event.clientX - 16)));
        lastWidth = next;
        body.style.setProperty('--shot-side-width', `${next}px`);
    });

    const stopDrag = () => {
        if (!dragging) return;
        dragging = false;
        resizer.classList.remove('resizing');
        document.body.classList.remove('is-col-resizing');
        if (lastWidth >= 260 && lastWidth <= 540) {
            try {
                localStorage.setItem(SHOT_SIDE_WIDTH_KEY, String(lastWidth));
            } catch {
                // Storage may be unavailable.
            }
        }
    };

    document.addEventListener('pointerup', stopDrag);
    document.addEventListener('pointercancel', stopDrag);
}

/** Wires the screenshot sample, file/folder pickers, and the review room. */
export function initScreenshotRoom() {
    initScreenshotSideResizer();
    const folderInput = document.getElementById('screenshotFolderInput');
    folderInput?.addEventListener('change', () => {
        const files = [...(folderInput.files || [])];
        folderInput.value = '';
        if (!files.length) return;
        void import('./openStartFiles.js').then((mod) => mod.openStartFiles(files));
    });

    const filesInput = document.getElementById('screenshotFilesInput');
    filesInput?.addEventListener('change', () => {
        const files = [...(filesInput.files || [])];
        filesInput.value = '';
        if (!files.length) return;
        void import('./openStartFiles.js').then((mod) => mod.openStartFiles(files));
    });

    const setupAddInput = document.getElementById('screenshotSetupAddInput');
    setupAddInput?.addEventListener('change', () => {
        const files = [...(setupAddInput.files || [])];
        setupAddInput.value = '';
        if (!files.length) return;
        appendSetupFiles(files);
    });

    document.getElementById('screenshot-room-back')?.addEventListener('click', () => {
        if (view === 'review' && pairs.length > 1) {
            settleActiveEdit();
            view = 'overview';
            activeId = null;
            deleteArmedId = null;
            pinningMarkId = null;
            hideMarks = false;
            resetZoom();
            void persistNow();
            paint({ preserveFocus: false });
            return;
        }
        closeScreenshotRoom();
    });
    document.getElementById('screenshot-room-ai-toggle')?.addEventListener('click', () => {
        document.dispatchEvent(new CustomEvent('algoloc:toggle-view-ai'));
    });
    document.getElementById('screenshot-room-report')?.addEventListener('click', () => {
        if (reviewedCount() === 0) return;
        void downloadReport();
    });
    document.getElementById('screenshot-ai-banner')?.addEventListener('click', (event) => {
        if (event.target.closest('[data-shot]')) onNavClick(event);
    });
    document.addEventListener(WEBGPU_ENGINE_STATE_EVENT, (event) => {
        if (!aiRun.active) return;
        const state = event?.detail?.state;
        if (state === 'warming') aiRun.phase = 'warming';
        else if (state === 'downloading') aiRun.phase = 'downloading';
        else if (state === 'ready' && aiRun.phase !== 'downloading') aiRun.phase = '';
        paintAiCard();
    });
    document.addEventListener('algoloc:view-ai-change', () => {
        paintChrome();
        paintAiCard();
    });
    const stage = document.getElementById('screenshot-stage');
    stage?.addEventListener('click', (event) => {
        if (suppressNextPinClick) {
            suppressNextPinClick = false;
            return;
        }
        const pin = event.target.closest('[data-pin]');
        if (pin) {
            startEditMark(Number(pin.dataset.pin), { isNew: false });
            paint({ preserveFocus: false });
            document.getElementById('shot-comment')?.focus();
            return;
        }
        if (event.target.closest('[data-shot]')) onNavClick(event);
    });
    stage?.addEventListener('pointerdown', onPointerDown);
    stage?.addEventListener('pointermove', onPointerMove);
    stage?.addEventListener('pointerup', onPointerUp);
    stage?.addEventListener('pointercancel', onPointerCancel);
    stage?.addEventListener('wheel', (event) => {
        if (view !== 'review') return;
        const overFrame = Boolean(event.target instanceof Element && event.target.closest('.shot-frame'));
        if (!shouldInterceptWheel({
            overFrame,
            scale,
            deltaY: event.deltaY,
            ctrlOrMeta: event.ctrlKey || event.metaKey
        })) {
            return;
        }
        event.preventDefault();
        const next = scale * (event.deltaY < 0 ? 1.12 : 0.9);
        scale = Math.min(4, Math.max(1, next));
        if (scale <= 1.01) resetZoom();
        applyTransform();
    }, { passive: false });
    const form = document.getElementById('screenshot-form');
    form?.addEventListener('submit', (event) => {
        event.preventDefault();
        saveActiveEdit();
    });
    form?.addEventListener('input', () => {
        readFormIntoMark();
    });
    form?.addEventListener('keydown', (event) => {
        if (event.key === 'Enter' && (event.ctrlKey || event.metaKey) && editingMark()) {
            event.preventDefault();
            saveActiveEdit();
        }
    });
    form?.addEventListener('click', (event) => {
        if (event.target.closest('[data-shot]')) {
            onNavClick(event);
            return;
        }
        const card = event.target.closest('.shot-issue-card[data-card-id]');
        if (card) {
            const clickedId = Number(card.dataset.cardId);
            const wasEditingOrArmed = Boolean(editing) || deleteArmedId != null;
            if (!wasEditingOrArmed) {
                activeId = clickedId;
                form.querySelectorAll('.shot-issue-card[data-card-id]').forEach((el) => {
                    el.classList.toggle('is-active', Number(el.dataset.cardId) === clickedId);
                });
                const stageEl = document.getElementById('screenshot-stage');
                if (hideMarks) {
                    hideMarks = false;
                    stageEl?.classList.remove('is-marks-hidden');
                    const hideBtn = stageEl?.querySelector('[data-shot="hide-marks"]');
                    if (hideBtn) {
                        hideBtn.setAttribute('aria-pressed', 'false');
                        hideBtn.textContent = t('shot_hide_marks');
                        hideBtn.setAttribute('aria-label', t('shot_hide_marks'));
                        hideBtn.setAttribute('data-tooltip', t('shot_tip_hide_marks'));
                    }
                }
                stageEl?.querySelectorAll('[data-pin]').forEach((el) => {
                    el.classList.toggle('is-active', Number(el.dataset.pin) === clickedId);
                });
                return;
            }
            settleActiveEdit();
            activeId = clickedId;
            deleteArmedId = null;
            hideMarks = false;
            paint({ preserveFocus: false });
        }
    });
    form?.addEventListener('dblclick', (event) => {
        if (event.target.closest('button, a, input, textarea, select, .list-picker')) return;
        const card = event.target.closest('.shot-issue-card[data-card-id]');
        if (!card) return;
        const id = Number(card.dataset.cardId);
        if (!Number.isFinite(id)) return;
        startEditMark(id, { isNew: false });
        paint({ preserveFocus: false });
        document.getElementById('shot-comment')?.focus();
    });
    document.addEventListener('keydown', (event) => {
        const root = document.getElementById('screenshot-room');
        if (!root || root.hidden) return;
        const typing = inField(event.target);
        if (event.key === 'Escape') {
            if (drag && (drag.mode === 'move' || drag.mode === 'resize')) {
                event.preventDefault();
                drag.el?.classList.remove('is-dragging');
                applyMarkElementRect(drag.el, drag.markKind, drag.startRect);
                drag = null;
                return;
            }
            if (event.target instanceof Element && event.target.closest('.list-picker')) return;
            const escapeAction = resolveEscapeAction({
                view,
                activeId,
                editing: Boolean(editingMark()),
                isBlank: isMarkBlank(editingMark()),
                typing,
                deleteArmed: deleteArmedId != null,
                pinningMark: pinningMarkId != null,
                singlePair: pairs.length === 1
            });
            if (escapeAction === 'noop') return;
            event.preventDefault();
            if (escapeAction === 'delete-blank') {
                if (editing) removeMarkById(editing.id);
                paint({ preserveFocus: false });
                return;
            }
            if (escapeAction === 'blur-input') {
                if (event.target instanceof HTMLElement) event.target.blur();
                return;
            }
            if (escapeAction === 'cancel-delete') {
                deleteArmedId = null;
                paint();
                return;
            }
            if (escapeAction === 'commit-edit') {
                saveActiveEdit();
                return;
            }
            if (escapeAction === 'cancel-pinning') {
                pinningMarkId = null;
                paint({ preserveFocus: false });
                return;
            }
            if (escapeAction === 'deselect-mark') {
                activeId = null;
                paint({ preserveFocus: false });
                return;
            }
            if (escapeAction === 'to-overview') {
                settleActiveEdit();
                view = 'overview';
                activeId = null;
                deleteArmedId = null;
                pinningMarkId = null;
                hideMarks = false;
                resetZoom();
                void persistNow();
                paint({ preserveFocus: false });
                return;
            }
            closeScreenshotRoom();
            return;
        }
        const openModal = Boolean(document.querySelector('.modal:not(.hidden)'));
        if (openModal) return;
        const targetEl = event.target instanceof Element ? event.target : null;
        const inInteractive = Boolean(targetEl?.closest('button, a, [role="button"], [role="option"], summary'));

        if (event.key === ' ' && view === 'review' && !typing && !inInteractive) {
            event.preventDefault();
            if (!event.repeat) {
                spaceDown = true;
                document.getElementById('screenshot-stage')?.classList.add('is-pan-ready');
            }
            return;
        }
        if (view !== 'review' || typing) return;
        if ((event.key === 's' || event.key === 'S') && layoutMode === 'single' && !inInteractive) {
            event.preventDefault();
            if (!peekingSource) syncPeekState(true);
            return;
        }
        if ((event.key === 'h' || event.key === 'H') && !event.ctrlKey && !event.metaKey && !event.altKey && !inInteractive && hasCanvasMarks()) {
            event.preventDefault();
            toggleHideMarks();
            return;
        }
        if (!event.ctrlKey && !event.metaKey && !event.altKey && !inInteractive && (event.key === '+' || event.key === '=')) {
            event.preventDefault();
            scale = Math.min(4, Number((scale * 1.25).toFixed(2)));
            applyTransform();
            return;
        }
        if (!event.ctrlKey && !event.metaKey && !event.altKey && !inInteractive && event.key === '-') {
            event.preventDefault();
            scale = Math.max(1, Number((scale / 1.25).toFixed(2)));
            if (scale <= 1.02) resetZoom();
            applyTransform();
            return;
        }
        if (!event.ctrlKey && !event.metaKey && !event.altKey && !inInteractive && event.key === '0' && scale > 1) {
            event.preventDefault();
            resetZoom();
            applyTransform();
            return;
        }
        if ((event.key === 'Delete' || event.key === 'Backspace') && activeId && !inInteractive) {
            event.preventDefault();
            if (editing && editing.id === activeId && editing.isNew && isMarkBlank(editingMark())) {
                removeMarkById(activeId);
                paint({ preserveFocus: false });
                return;
            }
            if (deleteArmedId !== activeId) {
                settleActiveEdit();
                deleteArmedId = activeId;
                paintForm();
                return;
            }
            removeMarkById(activeId);
            paint({ preserveFocus: false });
            return;
        }
        if (
            event.key === 'Enter' &&
            targetEl &&
            targetEl.closest('.shot-frame[data-side="target"]') &&
            !targetEl.closest('.shot-pin, .shot-area, button')
        ) {
            event.preventDefault();
            addMark({ kind: 'pin', x: 0.5, y: 0.5 });
            return;
        }
        if ((event.key === 'n' || event.key === 'N') && !inInteractive && !pairMarks().length) {
            event.preventDefault();
            toggleCurrentPairClear();
            return;
        }
        if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
        if (inInteractive) return;
        event.preventDefault();
        settleActiveEdit();
        if (event.key === 'ArrowLeft' && pairIndex > 0) pairIndex -= 1;
        if (event.key === 'ArrowRight' && pairIndex < pairs.length - 1) pairIndex += 1;
        activeId = null;
        deleteArmedId = null;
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

/**
 * Test hook to inject a deterministic Visual LQA runner in jsdom tests.
 * @param {null|((params: object) => Promise<{ issues: Array<object>, model?: string, providerId?: string, downgradedRetry?: boolean }>)} fn
 */
export function _setVisualLqaRunnerForTesting(fn) {
    visualLqaRunnerOverride = typeof fn === 'function' ? fn : null;
}

/**
 * Test helper exposing the current Screenshot Room project language pair.
 * @returns {{ sourceLang: string, targetLang: string }}
 */
export function _getScreenshotLangPairForTesting() {
    return { sourceLang: projectSourceLang, targetLang: projectTargetLang };
}
