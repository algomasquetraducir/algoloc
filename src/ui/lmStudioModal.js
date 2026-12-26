// src/ui/lmStudioModal.js
// Clean 1-screen modal for LM Studio (local desktop server on 127.0.0.1:1234).
// Live auto-detection, concise visual steps, CORS hint, Safari HTTPS note, and model picker.

import { t, tp } from '../core/i18n.js';
import {
    getAiModel,
    setAiProvider,
    setAiModel,
    setAiConnected
} from '../core/aiSettings.js';
import {
    LMSTUDIO_DEFAULT_BASE,
    LMSTUDIO_DOCS_URL,
    listLmStudioModels,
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

/** @type {{ status: 'checking'|'ready'|'empty'|'offline', models: string[], selectedModel: string, connecting: boolean, error: string }} */
let modalState = createInitialState();

function createInitialState() {
    return {
        status: 'checking',
        models: [],
        selectedModel: getAiModel('lmstudio') || '',
        connecting: false,
        error: ''
    };
}

/**
 * Opens the 1-screen LM Studio connection modal and starts live auto-detection.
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
 * Closes the LM Studio modal.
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
        const models = await listLmStudioModels({ baseUrl: LMSTUDIO_DEFAULT_BASE });
        if (myGen !== detectGen) return;
        modalState.models = models;
        if (!models.length) {
            modalState.status = 'empty';
            modalState.selectedModel = '';
        } else {
            modalState.status = 'ready';
            if (!modalState.selectedModel || !models.includes(modalState.selectedModel)) {
                modalState.selectedModel = models[0];
            }
        }
    } catch {
        if (myGen !== detectGen) return;
        modalState.models = [];
        modalState.status = 'offline';
    }
    renderModal();
}

function mapProbeErrorMessage(code, fallback) {
    if (code === 'offline' || code === 'network') return t('ai_lmstudio_err_offline');
    if (code === 'cors') return t('ai_lmstudio_err_cors');
    if (code === 'model_not_found') return t('ai_lmstudio_err_no_model');
    if (code === 'timeout') return t('ai_lmstudio_err_load');
    return fallback || t('ai_lmstudio_connect_failed');
}

async function handleConnect() {
    if (modalState.connecting || modalState.status !== 'ready' || !modalState.selectedModel) return;
    modalState.connecting = true;
    modalState.error = '';
    renderModal();

    const probe = await probeLmStudio({
        baseUrl: LMSTUDIO_DEFAULT_BASE,
        model: modalState.selectedModel
    });

    if (!activeCallbacks) return;
    modalState.connecting = false;

    if (!probe.ok) {
        modalState.error = mapProbeErrorMessage(probe.error?.code, probe.error?.message);
        renderModal();
        return;
    }

    await unloadWebGpuEngine();
    setAiProvider('lmstudio');
    setAiModel(modalState.selectedModel, 'lmstudio');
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

function buildEmptyModelStepsList() {
    const list = el('ol', 'lm-steps');
    const keys = [
        'ai_lmstudio_empty_step_1',
        'ai_lmstudio_empty_step_2',
        'ai_lmstudio_empty_step_3'
    ];
    for (const key of keys) {
        const li = document.createElement('li');
        li.className = 'lm-step';
        li.textContent = t(key);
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
        statusLeft.appendChild(
            el('span', 'lm-status-text', tp('ai_lmstudio_status_ready', modalState.models.length))
        );
    } else if (modalState.status === 'empty') {
        statusLeft.appendChild(el('span', 'lm-status-dot is-warn'));
        statusLeft.appendChild(el('span', 'lm-status-text', t('ai_lmstudio_status_empty')));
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
            value: modalState.selectedModel,
            options: modalState.models.map((id) => ({ value: id, label: id })),
            ariaLabel: t('ai_lmstudio_model_label'),
            onChange: (value) => {
                modalState.selectedModel = value;
            }
        });
        field.append(label, picker);
        body.appendChild(field);

        body.appendChild(el('p', 'settings-help lm-ready-tip', t('ai_lmstudio_ready_tip')));
    } else if (modalState.status === 'empty') {
        body.appendChild(buildEmptyModelStepsList());
    } else {
        body.appendChild(buildOfflineStepsList());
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
        modalState.connecting || modalState.status !== 'ready' || !modalState.selectedModel;
    connectBtn.addEventListener('click', () => void handleConnect());

    actions.append(cancelBtn, connectBtn);
    root.appendChild(actions);
}
