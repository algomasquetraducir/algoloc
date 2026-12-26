// Editor lock banner + contenteditable guard during pre-translate.

import { t } from '../core/i18n.js';
import {
    getAiJobLockState,
    isCurrentAiJobLocked,
    subscribeAiJobLock
} from '../core/ai/aiJobLockStore.js';
import {
    getPretranslateProgressSnapshot,
    pausePretranslateJob,
    resumePretranslateJob,
    stopPretranslateJob
} from '../core/ai/aiJobRunner.js';
import { formatEtaMinutes } from '../core/ai/aiJobPlan.js';
import { WEBGPU_ENGINE_STATE_EVENT, getWebGpuEngineState } from '../core/ai/providers/webgpu.js';
import { showAiInlineError } from './inlineNotice.js';
import { confirmAsync } from '../core/fileManager.js';
import {
    isFocusOnEditorChrome,
    restoreSegmentTargetFocus
} from './editorFocus.js';

let wired = false;
/** @type {boolean} */
let wasLocked = false;
/** @type {{ blockId: string, sentenceIndex: string } | null} */
let lockedFocusSel = null;
/** @type {ReturnType<typeof setInterval> | null} */
let waitCountdownTimer = null;

/** Job statuses where leaving/closing the tab is risky. */
function isActiveAiJobForTabGuard() {
    if (!isCurrentAiJobLocked()) return false;
    const status = getAiJobLockState().status;
    return status === 'preparing' || status === 'running' || status === 'paused' || status === 'blocked';
}

function clearWaitCountdown() {
    if (waitCountdownTimer != null) {
        clearInterval(waitCountdownTimer);
        waitCountdownTimer = null;
    }
}

/**
 * @param {number|null|undefined} waitUntil
 * @returns {number}
 */
function secondsUntil(waitUntil) {
    if (!waitUntil) return 0;
    return Math.max(0, Math.ceil((waitUntil - Date.now()) / 1000));
}

/**
 * Wait status on the left column: countdown + short tip (no HITL lecture).
 * @param {HTMLElement} el
 * @param {number|null|undefined} waitUntil
 */
function paintWaitHint(el, waitUntil) {
    el.textContent = `${t('ai_job_rate_limit_waiting').replace(
        '{n}',
        String(secondsUntil(waitUntil))
    )} ${t('ai_job_slowdown_hint')}`;
}

function createBannerSpinner() {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('class', 'ai-busy-spinner');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', 'M21 12a9 9 0 1 1-6.219-8.56');
    svg.appendChild(path);
    return svg;
}

/**
 * @param {object} snap
 * @param {boolean} waiting
 * @returns {string}
 */
function buildProgressText(snap, waiting) {
    const total = Math.max(0, Number(snap.total) || 0);
    const drafted = Math.min(total, Number(snap.drafted) || 0);
    const failed = Math.max(0, Number(snap.failed) || 0);
    const pct = total > 0 ? Math.min(100, Math.round((drafted / total) * 100)) : 0;
    let text = t('ai_job_progress_with_pct')
        .replace('{done}', String(drafted))
        .replace('{total}', String(total))
        .replace('{pct}', String(pct));
    const etaKey = formatEtaMinutes(snap.etaMs);
    if (!waiting) {
        if (etaKey === 'lt1') text += ` · ${t('ai_job_eta_lt1')}`;
        else if (etaKey) text += ` · ${t('ai_job_eta_minutes').replace('{minutes}', etaKey)}`;
    }
    if (failed > 0) {
        text += ` · ${t('ai_job_failed_count').replace('{count}', String(failed))}`;
    }
    return text;
}

/**
 * Green bar fill = successful drafts only (failures do not advance the bar).
 * @param {object} snap
 * @returns {number}
 */
function draftedPercent(snap) {
    const total = Math.max(1, Number(snap.total) || 1);
    const drafted = Math.max(0, Number(snap.drafted) || 0);
    return Math.min(100, Math.round((drafted / total) * 100));
}

/** Wires banner + body lock class; call once from editor/app init. */
export function initAiJobLockUi() {
    if (wired) return;
    wired = true;
    subscribeAiJobLock(() => {
        void refreshAiJobLockUi();
    });
    document.addEventListener(WEBGPU_ENGINE_STATE_EVENT, () => {
        if (isCurrentAiJobLocked()) {
            void refreshAiJobLockUi();
        }
    });
    document.getElementById('ai-job-lock-banner')?.addEventListener('click', (event) => {
        const target = event.target;
        if (!(target instanceof Element)) return;
        if (target.closest('[data-ai-job="pause"]')) {
            pausePretranslateJob();
            void refreshAiJobLockUi();
            return;
        }
        if (target.closest('[data-ai-job="resume"]')) {
            void resumePretranslateJob().then(() => refreshAiJobLockUi());
            return;
        }
        if (target.closest('[data-ai-job="stop"]')) {
            void handleStopJob();
        }
    });
    window.addEventListener('beforeunload', handleJobBeforeUnload);
    void refreshAiJobLockUi();
}

/** Browser leave dialog on close/refresh while a pre-translate job is active. */
function handleJobBeforeUnload(event) {
    if (!isActiveAiJobForTabGuard()) return;
    event.preventDefault();
    event.returnValue = '';
}

export async function refreshAiJobLockUi() {
    const locked = isCurrentAiJobLocked();
    const lockingNow = locked && !wasLocked;
    const unlockingNow = !locked && wasLocked;
    const activeEl = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const banner = document.getElementById('ai-job-lock-banner');
    const focusInTarget = Boolean(activeEl?.closest('.text-box.target-editor'));
    const focusInBanner = Boolean(banner && activeEl && banner.contains(activeEl));
    const focusedJobAction = focusInBanner && activeEl?.dataset?.aiJob ? activeEl.dataset.aiJob : '';

    if (lockingNow && focusInTarget) {
        const row = activeEl.closest('.segment-row');
        lockedFocusSel = row
            ? { blockId: String(row.dataset.blockId || ''), sentenceIndex: String(row.dataset.sentenceIndex || '') }
            : null;
    }

    wasLocked = locked;
    document.body.classList.toggle('ai-job-locked', locked);

    document.querySelectorAll('#editor-container .text-box.target-editor').forEach((el) => {
        if (el instanceof HTMLElement) {
            el.contentEditable = locked ? 'false' : 'true';
        }
    });

    const dumped = isFocusOnEditorChrome();

    if (!banner) return;

    const snap = await getPretranslateProgressSnapshot();
    if (!locked || !snap) {
        clearWaitCountdown();
        banner.hidden = true;
        banner.classList.add('is-hidden');
        banner.classList.remove('is-running', 'is-waiting');
        banner.replaceChildren();
        if (unlockingNow && (focusInBanner || focusInTarget || dumped)) {
            const sel = lockedFocusSel;
            lockedFocusSel = null;
            const row = sel
                ? document.querySelector(
                      `#editor-container .segment-row[data-block-id="${sel.blockId}"][data-sentence-index="${sel.sentenceIndex}"]`
                  )
                : null;
            queueMicrotask(() => restoreSegmentTargetFocus(row instanceof HTMLElement ? row : null));
        } else if (unlockingNow) {
            lockedFocusSel = null;
        }
        return;
    }

    banner.hidden = false;
    banner.classList.remove('is-hidden');
    banner.replaceChildren();

    const waiting = snap.phase === 'waiting';
    const active =
        snap.status === 'running' || snap.status === 'preparing' || waiting;
    banner.classList.toggle('is-running', snap.status === 'running' || snap.status === 'preparing');
    banner.classList.toggle('is-waiting', waiting);

    const statusLabel = getWebGpuEngineState().state === 'warming'
        ? t('ai_webgpu_status_warming')
        : waiting
          ? t('ai_job_status_waiting')
          : t(`ai_job_status_${snap.status}`) !== `ai_job_status_${snap.status}`
            ? t(`ai_job_status_${snap.status}`)
            : snap.status;

    const columns = document.createElement('div');
    columns.className = 'ai-job-lock-banner-columns';

    // ── Left: machine progress ──────────────────────────────────────────
    const left = document.createElement('div');
    left.className = 'ai-job-lock-banner-status';

    const heading = document.createElement('div');
    heading.className = 'ai-job-lock-banner-heading';
    if (active) {
        heading.appendChild(createBannerSpinner());
    }
    const title = document.createElement('p');
    title.className = 'ai-job-lock-banner-title';
    title.id = 'ai-job-lock-banner-title';
    title.textContent = t('ai_job_lock_banner_title').replace('{status}', statusLabel);
    heading.appendChild(title);
    left.appendChild(heading);
    banner.setAttribute('aria-labelledby', 'ai-job-lock-banner-title');

    const progress = document.createElement('p');
    progress.className = 'ai-job-lock-banner-progress';
    progress.textContent = buildProgressText(snap, waiting);
    left.appendChild(progress);

    const barWrap = document.createElement('div');
    barWrap.className = 'progress-wrapper ai-job-progress-wrapper';
    if (waiting) barWrap.classList.add('is-waiting');
    else if (active) barWrap.classList.add('is-running');
    barWrap.setAttribute('role', 'progressbar');
    barWrap.setAttribute('aria-label', t('ai_job_progress_aria'));
    const pct = draftedPercent(snap);
    barWrap.setAttribute('aria-valuenow', String(pct));
    barWrap.setAttribute('aria-valuemin', '0');
    barWrap.setAttribute('aria-valuemax', '100');
    const bar = document.createElement('div');
    bar.className = 'progress-bar';
    bar.style.width = `${pct}%`;
    barWrap.appendChild(bar);
    left.appendChild(barWrap);

    clearWaitCountdown();
    if (waiting) {
        const waitHint = document.createElement('p');
        waitHint.className = 'ai-job-lock-banner-wait';
        waitHint.id = 'ai-job-wait-hint';
        paintWaitHint(waitHint, snap.waitUntil);
        left.appendChild(waitHint);
        waitCountdownTimer = setInterval(() => {
            const el = document.getElementById('ai-job-wait-hint');
            const lockNow = getAiJobLockState();
            if (!(el instanceof HTMLElement) || lockNow.phase !== 'waiting') {
                clearWaitCountdown();
                return;
            }
            paintWaitHint(el, lockNow.waitUntil);
        }, 1000);
    }

    if (snap.status === 'blocked') {
        const reason = document.createElement('p');
        reason.className = 'ai-wizard-error';
        reason.textContent = t('ai_job_blocked_hint');
        left.appendChild(reason);
    }

    columns.appendChild(left);

    // ── Right: human-in-the-loop + controls ─────────────────────────────
    const right = document.createElement('div');
    right.className = 'ai-job-lock-banner-human';

    if (active || snap.status === 'paused' || snap.status === 'blocked') {
        const edu = document.createElement('p');
        edu.className = 'ai-job-lock-banner-edu';
        edu.textContent = t('ai_job_banner_edu');
        right.appendChild(edu);

        const keepOpen = document.createElement('p');
        keepOpen.className = 'ai-job-lock-banner-keep-open';
        keepOpen.textContent = t('ai_job_keep_open');
        right.appendChild(keepOpen);
    }

    const actions = document.createElement('div');
    actions.className = 'ai-job-lock-banner-actions';
    if ((snap.status === 'running' || snap.status === 'preparing') && !waiting) {
        actions.appendChild(btn('pause', t('ai_job_pause'), 'btn-secondary'));
    }
    if (snap.status === 'paused' || snap.status === 'blocked') {
        actions.appendChild(btn('resume', t('ai_job_resume'), 'btn-primary'));
    }
    actions.appendChild(btn('stop', t('ai_job_stop'), 'btn-secondary'));
    right.appendChild(actions);

    columns.appendChild(right);
    banner.appendChild(columns);

    if (lockingNow && focusInTarget && activeEl instanceof HTMLElement) {
        activeEl.blur();
    }

    if (focusedJobAction && activeEl instanceof HTMLElement && !activeEl.isConnected) {
        const focusFell = !document.activeElement || document.activeElement === document.body;
        if (focusFell) {
            const next = banner.querySelector(`[data-ai-job="${focusedJobAction}"]`)
                || banner.querySelector('.ai-job-lock-banner-actions button');
            if (next instanceof HTMLElement) next.focus({ preventScroll: true });
        }
    }
}

async function handleStopJob() {
    const ok = await confirmAsync(t('ai_job_stop_confirm'), {
        primaryLabel: t('ai_job_stop'),
        secondaryLabel: t('ai_job_stop_keep_going')
    });
    if (!ok) return;
    const result = await stopPretranslateJob();
    if (result && result.ok === false) {
        showAiInlineError(t(result.errorKey || 'ai_job_stop_failed'));
    }
    void refreshAiJobLockUi();
}

function btn(action, label, className) {
    const el = document.createElement('button');
    el.type = 'button';
    el.className = className;
    el.dataset.aiJob = action;
    el.textContent = label;
    return el;
}

/** @returns {boolean} true when the action should be blocked */
export function guardAiJobLockedAction() {
    if (!isCurrentAiJobLocked()) return false;
    showAiInlineError(t('ai_error_job_locked'));
    return true;
}
