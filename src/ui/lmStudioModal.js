// src/ui/lmStudioModal.js
// Clean 1-screen modal for local desktop AI apps (LM Studio, Jan, Ollama).
// Auto-detects loopback OpenAI-compatible servers (:1234, :1337, :11434),
// keeps the guided LM Studio walkthrough primary, and adds a collapsible guide
// for Jan, Ollama, and other local servers.

import { t, tp } from '../core/i18n.js';
import {
    getAiBaseUrl,
    getAiModel,
    setAiLocalBaseUrl,
    setAiProvider,
    setAiModel,
    setAiConnected
} from '../core/aiSettings.js';
import {
    JAN_DOCS_URL,
    LMSTUDIO_DOCS_URL,
    discoverLocalAiServers,
    probeLmStudio
} from '../core/ai/providers/lmstudio.js';
import { unloadWebGpuEngine } from '../core/ai/providers/webgpu.js';
import { isSafariBrowser, isSecureHostedContext } from '../core/ai/connectionDoctor.js';
import { createListPicker } from './listPicker.js';
import { el, createAiBusySpinner } from './aiDomHelpers.js';
import { hideTooltip } from './tooltip.js';

/** @type {{ onConnected?: () => void, onCancel?: () => void } | null} */
let activeCallbacks = null;
/** @type {((event: KeyboardEvent) => void) | null} */
let escapeHandler = null;
let detectGen = 0;

/**
 * @typedef {{ key: string, appId: string, appLabel: string, baseUrl: string, modelId: string, label: string }} DiscoveredModelOption
 */

/** @type {{ status: 'checking'|'ready'|'empty'|'offline', models: DiscoveredModelOption[], readyApps: string[], emptyApp: string, selectedKey: string, connecting: boolean, error: string }} */
let modalState = createInitialState();

function makeModelKey(baseUrl, modelId) {
    return `${baseUrl}||${modelId}`;
}

function createInitialState() {
    const savedBase = getAiBaseUrl('lmstudio');
    const savedModel = getAiModel('lmstudio') || '';
    return {
        status: 'checking',
        models: [],
        readyApps: [],
        emptyApp: '',
        selectedKey: savedModel ? makeModelKey(savedBase, savedModel) : '',
        connecting: false,
        error: ''
    };
}

function getSelectedEntry() {
    return modalState.models.find((m) => m.key === modalState.selectedKey) || null;
}

/**
 * Opens the local AI app connection modal and starts live auto-detection.
 * @param {{ onConnected?: () => void, onCancel?: () => void }} [callbacks]
 */
export function openLmStudioModal(callbacks = {}) {
    const modal = document.getElementById('lmStudioModal');
    const root = document.getElementById('lm-studio-modal-root');
    if (!modal || !root) return;

    closeLmStudioModal({ silent: true });
    activeCallbacks = callbacks;
    modalState = createInitialState();
    modal.classList.remove('hidden');
    renderModal();
    hideTooltip();

    escapeHandler = (event) => {
        if (event.key === 'Escape') {
            event.preventDefault();
            if (modalState.connecting) return;
            closeLmStudioModal();
        }
    };
    document.addEventListener('keydown', escapeHandler);

    void runAutoDetect();
}

/**
 * Closes the local AI app modal.
 * @param {{ silent?: boolean }} [opts]
 */
export function closeLmStudioModal(opts = {}) {
    detectGen += 1;
    const modal = document.getElementById('lmStudioModal');
    const root = document.getElementById('lm-studio-modal-root');
    if (escapeHandler) {
        document.removeEventListener('keydown', escapeHandler);
        escapeHandler = null;
    }
    modal?.classList.add('hidden');
    root?.replaceChildren();
    const cbs = activeCallbacks;
    activeCallbacks = null;
    if (!opts.silent) cbs?.onCancel?.();
}

async function runAutoDetect() {
    const myGen = ++detectGen;
    modalState.status = 'checking';
    modalState.error = '';
    renderModal();

    try {
        const servers = await discoverLocalAiServers();
        if (myGen !== detectGen) return;

        const serversWithModels = servers.filter((s) => s.reachable && s.models.length > 0);
        const reachableEmpty = servers.filter((s) => s.reachable && s.models.length === 0);
        const authBlocked = servers.filter((s) => s.authRequired);
        const originBlocked = servers.filter((s) => s.originBlocked);

        if (serversWithModels.length > 0) {
            const multiApp = serversWithModels.length > 1;
            const entries = [];
            for (const server of serversWithModels) {
                for (const modelId of server.models) {
                    entries.push({
                        key: makeModelKey(server.baseUrl, modelId),
                        appId: server.id,
                        appLabel: server.label,
                        baseUrl: server.baseUrl,
                        modelId,
                        label: multiApp ? `${modelId} (${server.label})` : modelId
                    });
                }
            }
            modalState.models = entries;
            modalState.readyApps = serversWithModels.map((s) => s.label);
            modalState.emptyApp = '';
            modalState.status = 'ready';
            if (!entries.some((e) => e.key === modalState.selectedKey)) {
                modalState.selectedKey = entries[0].key;
            }
        } else if (reachableEmpty.length > 0) {
            modalState.models = [];
            modalState.readyApps = [];
            modalState.emptyApp = reachableEmpty[0].label;
            modalState.status = 'empty';
            modalState.selectedKey = '';
        } else if (authBlocked.length > 0) {
            modalState.models = [];
            modalState.readyApps = [];
            modalState.emptyApp = authBlocked[0].label;
            modalState.status = 'offline';
            modalState.error = t('ai_local_err_auth_required', { app: authBlocked[0].label });
        } else if (originBlocked.length > 0) {
            modalState.models = [];
            modalState.readyApps = [];
            modalState.emptyApp = originBlocked[0].label;
            modalState.status = 'offline';
            modalState.error = t('ai_local_err_origin_blocked', {
                app: originBlocked[0].label,
                origin: window.location.origin
            });
        } else {
            modalState.models = [];
            modalState.readyApps = [];
            modalState.emptyApp = '';
            modalState.status = 'offline';
        }
    } catch {
        if (myGen !== detectGen) return;
        modalState.models = [];
        modalState.readyApps = [];
        modalState.emptyApp = '';
        modalState.status = 'offline';
    }
    renderModal();
}

function mapProbeErrorMessage(code, fallback, appLabel = 'LM Studio') {
    if (code === 'offline' || code === 'network') return t('ai_lmstudio_err_offline');
    if (code === 'cors') return t('ai_lmstudio_err_cors');
    if (code === 'auth') {
        return t('ai_local_err_auth_required', { app: appLabel });
    }
    if (code === 'model' || code === 'model_not_found') return t('ai_lmstudio_err_no_model');
    if (code === 'timeout') return t('ai_lmstudio_err_load');
    return fallback || t('ai_lmstudio_connect_failed');
}

async function handleConnect() {
    const selected = getSelectedEntry();
    if (modalState.connecting || modalState.status !== 'ready' || !selected) return;
    modalState.connecting = true;
    modalState.error = '';
    renderModal();

    const probe = await probeLmStudio({
        baseUrl: selected.baseUrl,
        model: selected.modelId
    });

    if (!activeCallbacks) return;
    modalState.connecting = false;

    if (!probe.ok) {
        modalState.error = mapProbeErrorMessage(probe.error?.code, probe.error?.message, selected.appLabel);
        renderModal();
        return;
    }

    await unloadWebGpuEngine();
    setAiLocalBaseUrl(selected.baseUrl);
    setAiProvider('lmstudio');
    setAiModel(selected.modelId, 'lmstudio');
    setAiConnected(true);
    document.dispatchEvent(new CustomEvent('algoloc:ai-connected-change'));

    const cbs = activeCallbacks;
    closeLmStudioModal({ silent: true });
    cbs?.onConnected?.();
}

function buildLabeledStep(labelText, bodyText) {
    const li = document.createElement('li');
    li.className = 'lm-step';
    const label = el('strong', 'lm-step-label', labelText);
    li.append(label, document.createTextNode(` ${bodyText}`));
    return li;
}

function buildOfflineStepsList() {
    const list = el('ol', 'lm-steps');

    const getLi = document.createElement('li');
    getLi.className = 'lm-step';
    const getLabel = el('strong', 'lm-step-label', t('ai_lmstudio_step_get_label'));
    const link = document.createElement('a');
    link.href = LMSTUDIO_DOCS_URL;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.className = 'about-link';
    link.textContent = t('ai_lmstudio_download_link');
    getLi.append(
        getLabel,
        document.createTextNode(` ${t('ai_lmstudio_step_get_before')}`),
        link,
        document.createTextNode(t('ai_lmstudio_step_get_after'))
    );
    list.appendChild(getLi);

    list.appendChild(
        buildLabeledStep(t('ai_lmstudio_step_model_label'), t('ai_lmstudio_step_model_body'))
    );
    list.appendChild(
        buildLabeledStep(t('ai_lmstudio_step_server_label'), t('ai_lmstudio_step_server_body'))
    );
    list.appendChild(
        buildLabeledStep(t('ai_lmstudio_step_check_label'), t('ai_lmstudio_step_check_body'))
    );

    return list;
}

function buildOtherAppsDetails() {
    const details = document.createElement('details');
    details.className = 'settings-details lm-other-apps';

    const summary = document.createElement('summary');
    summary.className = 'settings-details-summary';
    summary.textContent = t('ai_local_other_summary');
    details.appendChild(summary);

    const list = el('ol', 'lm-steps lm-steps--compact');

    const step1 = document.createElement('li');
    step1.className = 'lm-step';
    const janLink = document.createElement('a');
    janLink.href = JAN_DOCS_URL;
    janLink.target = '_blank';
    janLink.rel = 'noopener noreferrer';
    janLink.className = 'about-link';
    janLink.textContent = 'Jan';
    step1.append(
        document.createTextNode(t('ai_local_other_step_1_before')),
        janLink,
        document.createTextNode(t('ai_local_other_step_1_after'))
    );
    list.appendChild(step1);

    const step2 = el('li', 'lm-step', t('ai_local_other_step_2'));
    const step3 = el('li', 'lm-step', t('ai_local_other_step_3'));
    list.append(step2, step3);

    details.appendChild(list);
    return details;
}

function buildEmptyModelStepsList(appName) {
    const list = el('ol', 'lm-steps');
    const items = [
        t('ai_lmstudio_empty_step_1', { app: appName }),
        t('ai_lmstudio_empty_step_2', { app: appName }),
        t('ai_lmstudio_empty_step_3')
    ];
    for (const text of items) {
        const li = document.createElement('li');
        li.className = 'lm-step';
        li.textContent = text;
        list.appendChild(li);
    }
    return list;
}

function renderModal() {
    const root = document.getElementById('lm-studio-modal-root');
    if (!root) return;
    root.replaceChildren();

    const header = el('div', 'modal-header-row');
    const title = el('h2', '', t('ai_lmstudio_modal_title'));
    title.id = 'lmStudioModalTitle';
    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'btn-modal-close';
    closeBtn.textContent = '×';
    closeBtn.disabled = modalState.connecting;
    closeBtn.setAttribute('aria-label', t('close_btn'));
    closeBtn.addEventListener('click', () => closeLmStudioModal());
    header.append(title, closeBtn);
    root.appendChild(header);

    const body = el('div', 'lm-modal-body');
    const isReadyWithModels = modalState.status === 'ready' && modalState.models.length > 0;
    body.appendChild(
        el('p', 'settings-help', t(isReadyWithModels ? 'ai_lmstudio_modal_lead_ready' : 'ai_lmstudio_modal_lead'))
    );

    if (isSafariBrowser() && isSecureHostedContext()) {
        const safariWarn = el('p', 'ai-notice ai-notice--warn', t('ai_lmstudio_safari_warn'));
        safariWarn.setAttribute('role', 'status');
        body.appendChild(safariWarn);
    }

    // Live auto-detection status row
    const statusRow = el('div', `lm-status-row is-${modalState.status}`);
    statusRow.setAttribute('role', 'status');
    statusRow.setAttribute('aria-live', 'polite');

    const statusLeft = el('div', 'lm-status-left');
    if (modalState.status === 'checking') {
        statusLeft.appendChild(createAiBusySpinner());
        statusLeft.appendChild(el('span', 'lm-status-text', t('ai_lmstudio_status_checking')));
    } else if (modalState.status === 'ready') {
        statusLeft.appendChild(el('span', 'lm-status-dot is-ok'));
        const appLabel = modalState.readyApps.join(', ');
        statusLeft.appendChild(
            el('span', 'lm-status-text', tp('ai_lmstudio_status_ready', modalState.models.length, { app: appLabel }))
        );
    } else if (modalState.status === 'empty') {
        statusLeft.appendChild(el('span', 'lm-status-dot is-warn'));
        statusLeft.appendChild(
            el('span', 'lm-status-text', t('ai_lmstudio_status_empty', { app: modalState.emptyApp || 'LM Studio' }))
        );
    } else {
        statusLeft.appendChild(el('span', 'lm-status-dot is-off'));
        statusLeft.appendChild(el('span', 'lm-status-text', t('ai_lmstudio_status_offline')));
    }
    statusRow.appendChild(statusLeft);

    const recheckBtn = document.createElement('button');
    recheckBtn.type = 'button';
    recheckBtn.className = 'btn-secondary lm-recheck-btn';
    recheckBtn.textContent = t('ai_lmstudio_check_again');
    recheckBtn.disabled = modalState.status === 'checking' || modalState.connecting;
    recheckBtn.addEventListener('click', () => void runAutoDetect());
    statusRow.appendChild(recheckBtn);
    body.appendChild(statusRow);

    if (modalState.status === 'ready' && modalState.models.length) {
        const field = el('div', 'lm-model-field');
        const label = document.createElement('label');
        label.setAttribute('for', 'lm-studio-model-picker');
        label.textContent = t('ai_lmstudio_model_label');
        const picker = createListPicker({
            id: 'lm-studio-model-picker',
            value: modalState.selectedKey,
            options: modalState.models.map((entry) => ({ value: entry.key, label: entry.label })),
            ariaLabel: t('ai_lmstudio_model_label'),
            onChange: (value) => {
                modalState.selectedKey = value;
            }
        });
        field.append(label, picker);
        body.appendChild(field);

        body.appendChild(el('p', 'settings-help lm-ready-tip', t('ai_lmstudio_ready_tip')));
    } else if (modalState.status === 'empty') {
        body.appendChild(buildEmptyModelStepsList(modalState.emptyApp || 'LM Studio'));
    } else {
        body.appendChild(el('p', 'lm-setup-heading', t('ai_lmstudio_quick_heading')));
        body.appendChild(buildOfflineStepsList());
        body.appendChild(buildOtherAppsDetails());
    }

    if (modalState.error) {
        const err = el('p', 'ai-inline-error', modalState.error);
        err.setAttribute('role', 'alert');
        body.appendChild(err);
    }

    root.appendChild(body);

    const actions = el('div', 'modal-actions');
    const cancelBtn = document.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.className = 'btn-modal-neutral';
    cancelBtn.textContent = t('cancel_button');
    cancelBtn.disabled = modalState.connecting;
    cancelBtn.addEventListener('click', () => closeLmStudioModal());

    const connectBtn = document.createElement('button');
    connectBtn.type = 'button';
    connectBtn.className = 'btn-modal-primary';
    connectBtn.id = 'lm-studio-connect-btn';
    connectBtn.textContent = modalState.connecting
        ? t('ai_lmstudio_connecting')
        : t('ai_lmstudio_connect_btn');
    connectBtn.disabled =
        modalState.connecting || modalState.status !== 'ready' || !getSelectedEntry();
    connectBtn.addEventListener('click', () => void handleConnect());

    actions.append(cancelBtn, connectBtn);
    root.appendChild(actions);
}
