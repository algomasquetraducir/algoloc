// src/core/errorBoundary.js
// Global error boundary — keeps load/parse/render/export/Dexie failures user-visible.

import { resetProjectState } from './state.js';

const HANDLED = Symbol('algolocHandled');

/** Recoverable operation labels for logging and i18n prefix selection. */
export const ErrorContext = {
    LOAD: 'load',
    PARSE: 'parse',
    RENDER: 'render',
    EXPORT: 'export',
    DEXIE: 'dexie',
    INIT: 'init',
    GLOBAL: 'global'
};

const CONTEXT_MESSAGE_KEYS = {
    [ErrorContext.LOAD]: 'error_reading_file',
    [ErrorContext.PARSE]: 'error_reading_file',
    [ErrorContext.RENDER]: 'error_render_editor',
    [ErrorContext.EXPORT]: 'error_saving_file',
    [ErrorContext.DEXIE]: 'error_dexie',
    [ErrorContext.INIT]: 'error_init_app',
    [ErrorContext.GLOBAL]: 'error_unexpected'
};

/**
 * @param {unknown} error
 */
export function markErrorHandled(error) {
    if (error && typeof error === 'object') {
        error[HANDLED] = true;
    }
}

/**
 * @param {unknown} error
 * @returns {boolean}
 */
export function isErrorHandled(error) {
    return Boolean(error && typeof error === 'object' && error[HANDLED] === true);
}

/**
 * @param {string} [context]
 * @returns {string}
 */
export function getContextMessageKey(context = ErrorContext.GLOBAL) {
    return CONTEXT_MESSAGE_KEYS[context] || CONTEXT_MESSAGE_KEYS[ErrorContext.GLOBAL];
}

/**
 * True when the error detail is a programming fault (not useful in the modal).
 * @param {unknown} error
 * @returns {boolean}
 */
function isInternalProgrammingError(error) {
    if (!(error instanceof Error)) return false;
    const name = String(error.name || '');
    return name === 'ReferenceError' || name === 'TypeError' || name === 'SyntaxError';
}

/**
 * Builds a user-facing message for a caught error.
 * @param {string} prefix - Localized prefix from i18n.
 * @param {unknown} error
 * @returns {string}
 */
export function formatAppErrorMessage(prefix, error) {
    // Keep programming faults in the console only; the modal stays human-readable.
    if (isInternalProgrammingError(error)) return String(prefix || '').trim();

    const detail = error instanceof Error ? error.message : String(error ?? '');
    const trimmedDetail = detail.trim();

    if (!trimmedDetail) return String(prefix || '').trim();

    const base = String(prefix || '').trim();
    if (base.endsWith(':') || base.endsWith(': ')) {
        return `${base.replace(/\s*$/, '')} ${trimmedDetail}`.trim();
    }

    return `${base} ${trimmedDetail}`.trim();
}

/**
 * Resolves i18n prefix and formats a user-facing error message.
 * @param {unknown} error
 * @param {string} [context]
 * @returns {Promise<string>}
 */
export async function buildAppErrorMessage(error, context = ErrorContext.GLOBAL) {
    const key = getContextMessageKey(context);
    try {
        const { t } = await import('./i18n.js');
        return formatAppErrorMessage(t(key), error);
    } catch {
        const fallbacks = {
            error_reading_file: 'Error reading or parsing file: ',
            error_saving_file: 'Error saving file: ',
            error_render_editor: 'Could not display segments.',
            error_dexie: 'Could not access local project data.',
            error_init_app: 'AlgoLoc could not start fully.',
            error_unexpected: 'Something went wrong.'
        };
        return formatAppErrorMessage(fallbacks[key] || fallbacks.error_unexpected, error);
    }
}

/**
 * Hides blocking overlays so modals can appear after a failure.
 */
export async function recoverUiAfterError() {
    try {
        const { hideLoadingOverlay } = await import('./fileManager.js');
        hideLoadingOverlay();
    } catch {
        if (typeof document !== 'undefined') {
            document.getElementById('loadingOverlay')?.classList.add('hidden');
        }
    }
}

/**
 * Shows a friendly modal for a handled application error.
 * @param {unknown} error
 * @param {string} [context]
 */
export async function notifyUserError(message) {
    await recoverUiAfterError();

    try {
        const { showMessage } = await import('./fileManager.js');
        showMessage(message);
    } catch {
        console.error(message);
    }
}

/**
 * Logs, recovers UI chrome, and shows a modal for an application error.
 * @param {unknown} error
 * @param {string} [context]
 */
export async function handleAppError(error, context = ErrorContext.GLOBAL) {
    if (isErrorHandled(error)) return;

    markErrorHandled(error);
    console.error(`[AlgoLoc:${context}]`, error);

    const message = await buildAppErrorMessage(error, context);
    await notifyUserError(message);
}

/**
 * Restores the prior editor session after a failed file load, or returns to welcome.
 * @param {number|null} priorProjectId
 */
export async function recoverFailedFileLoad(priorProjectId) {
    const { resetBinaryFileState, hydrateStoredProject } = await import('./fileManager.js');
    resetBinaryFileState();

    if (!priorProjectId) {
        resetProjectState();
        const { hideEditorWorkspace } = await import('../ui/editorView.js');
        hideEditorWorkspace();
        return;
    }

    try {
        const restored = await hydrateStoredProject(priorProjectId);
        if (restored) return;
        resetProjectState();
        const { hideEditorWorkspace } = await import('../ui/editorView.js');
        hideEditorWorkspace();
    } catch (recoveryError) {
        console.error('[AlgoLoc:recoverFailedFileLoad]', recoveryError);
        resetProjectState();
        const { hideEditorWorkspace } = await import('../ui/editorView.js');
        hideEditorWorkspace();
    }
}

/**
 * Runs an async function and routes failures through the global error handler.
 * @param {() => Promise<unknown>|unknown} fn
 * @param {string} [context]
 * @returns {Promise<unknown|undefined>}
 */
export async function runSafe(fn, context = ErrorContext.GLOBAL) {
    try {
        return await fn();
    } catch (error) {
        await handleAppError(error, context);
        return undefined;
    }
}

/**
 * Registers window-level error and unhandled promise rejection handlers.
 */
export function installGlobalErrorHandlers() {
    if (typeof window === 'undefined') return;

    window.addEventListener('error', (event) => {
        const error = event.error instanceof Error
            ? event.error
            : new Error(event.message || 'Unknown error');

        if (isErrorHandled(error)) {
            event.preventDefault();
            return;
        }

        void handleAppError(error, ErrorContext.GLOBAL);
        event.preventDefault();
    });

    window.addEventListener('unhandledrejection', (event) => {
        const reason = event.reason;
        const error = reason instanceof Error ? reason : new Error(String(reason ?? 'Promise rejection'));

        if (isErrorHandled(error)) {
            event.preventDefault();
            return;
        }

        void handleAppError(error, ErrorContext.GLOBAL);
        event.preventDefault();
    });
}
