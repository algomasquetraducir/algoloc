// src/core/fileManager.js
import { getState, setState, resetProjectState } from './state.js';
import { t, tp } from './i18n.js';
import { parsePoContent, reconstructPo } from './parsers/po.js';
import { parseJsonProject, reconstructJson } from './parsers/json.js';
import { parseHtmlProject, reconstructHtml } from './parsers/html.js';
import { parseDocxContent, reconstructDocx } from './parsers/docx.js';
import { parseXlsxContent, reconstructXlsx, readXlsxColumnGrid, entriesFromXlsxColumns } from './parsers/xlsx.js';
import { parseOdtContent, reconstructOdt } from './parsers/odt.js';
import { parseOdsContent, reconstructOds, readOdsColumnGrid, entriesFromOdsColumns } from './parsers/ods.js';
import { parseTxtContent, reconstructTxt } from './parsers/txt.js';
import { parseOdpContent, reconstructOdp } from './parsers/odp.js';
import { parsePptxContent, reconstructPptx } from './parsers/pptx.js';
import { parseXliffContent, reconstructXliff } from './parsers/xliff.js';
import { isXliff2Content, parseXliff2Content, parseXliff2ContentAsync, reconstructXliff2 } from './parsers/xliff2.js';
import { parseXliffBaseAsync } from './parsers/_xliffBase.js';
import { parseCsvContent, reconstructCsv } from './parsers/csv.js';
import { parseTsvContent, parseTsvGrid, reconstructTsv } from './parsers/tsv.js';
import { parseCsvGrid, needsColumnSetup, buildColumnEntries } from './spreadsheetColumns.js';
import { askSpreadsheetColumns } from '../ui/spreadsheetColumnDialog.js';
import { parsePropertiesContent, reconstructProperties } from './parsers/properties.js';
import { parseResxContent, reconstructResx } from './parsers/resx.js';
import { parseWxlContent, reconstructWxl } from './parsers/wxl.js';
import { parseArbContent, reconstructArb } from './parsers/arb.js';
import { parseQtTsContent, reconstructQtTs, isQtTranslationSource } from './parsers/qtts.js';
import { isAndroidResourcesXml, parseAndroidXmlContent, reconstructAndroidXml } from './parsers/androidXml.js';
import { parseXcstringsContent, reconstructXcstrings } from './parsers/xcstrings.js';
import { parseAppleStringsContent, reconstructAppleStrings } from './parsers/appleStrings.js';
import { parseYamlContent, reconstructYaml } from './parsers/yaml.js';
import { parseIniContent, reconstructIni } from './parsers/ini.js';
import { parseLngContent, reconstructLng } from './parsers/lng.js';
import { parseTomlContent, reconstructToml } from './parsers/toml.js';
import { parseFtlContent, reconstructFtl } from './parsers/ftl.js';
import { parseMoContent } from './parsers/mo.js';
import { parseSdlXliffContent, reconstructSdlXliff } from './parsers/sdlxliff.js';
import { parseMxliffContent, reconstructMxliff } from './parsers/mxliff.js';
import { parseMqxlfContent, reconstructMqxlf } from './parsers/mqxliff.js';
import { parseMqxlfzContent, reconstructMqxlfz } from './parsers/mqxlz.js';
import { parseMdContent, reconstructMd } from './parsers/md.js';
import { parseIdmlContent, reconstructIdml, reconstructIdmlZip } from './parsers/idml.js';
import { parseDitaContent, parseDitamapContent, reconstructDita } from './parsers/dita.js';
import { parseEpubContent, reconstructEpub } from './parsers/epub.js';
import { applySentenceSegmentation, applySentenceSegmentationAsync } from './segmentation.js';
import { getPendingLoadLangPair } from './pendingLoadLangs.js';
import { getDefaultLangPair } from './langDefaults.js';
import { isValidAlgolocZipBytes } from './algolocSchema.js';
import { commitLoadedDocument, persistSegmentFieldsFromDocumentBlocks, setPendingSourceBlob, saveProjectWorkingCopy, isResumableProject, syncDocumentBlocksFromDexie } from './projectStore.js';
import { applyFormatState } from './formatState.js';
import { getDb } from './db.js';
import { onEditorProjectReady, notifyUnsupportedSourceFile, flashDropZoneAccept } from '../ui/editorView.js';
import {
    auditDocumentTagIntegrity,
    repairDocumentTagIntegrity
} from './tags/tagIntegrity.js';
import { getTagProfileForFormat } from './tags/tagProfiles.js';
import { buildPseudoTranslatedBlocks, buildPseudoExportFilename } from './pseudoTranslate.js';
import {
    ErrorContext,
    handleAppError,
    recoverFailedFileLoad
} from './errorBoundary.js';

// --- UI HELPERS ---

/**
 * Post-parse sentence sub-segmentation for loaded document blocks.
 * @param {Array<object>} entries
 * @param {{ sourceLang?: string, targetLang?: string }} [langOptions]
 * @returns {Array<object>}
 */
const CHUNKED_XML_BYTES = 512 * 1024;

let activeLoadGen = 0;
/** @type {(() => void) | null} */
let activeCancelHandler = null;

function isAbortError(error) {
    return error?.name === 'AbortError';
}

/**
 * Column setup sits on top of the page, so the loading veil has to step aside.
 * @param {string[][]} rows
 * @param {number|object} [sheetCountOrOpts]
 * @returns {Promise<{ sourceCol: number, targetCol: number, headerRow: boolean, includeHiddenSheets?: boolean } | null>}
 */
async function chooseSpreadsheetColumns(rows, sheetCountOrOpts = 1) {
    hideLoadingOverlay();
    const pending = getPendingLoadLangPair();
    const defaults = getDefaultLangPair();
    const opts = typeof sheetCountOrOpts === 'object' && sheetCountOrOpts !== null
        ? {
            sourceLang: pending.sourceLang || defaults.sourceLang,
            targetLang: pending.targetLang || defaults.targetLang,
            ...sheetCountOrOpts
        }
        : {
            sheetCount: sheetCountOrOpts || 1,
            sourceLang: pending.sourceLang || defaults.sourceLang,
            targetLang: pending.targetLang || defaults.targetLang
        };
    const choice = await askSpreadsheetColumns(rows, opts);
    if (choice) {
        showLoadingOverlay(t('loading_file'), { onCancel: activeCancelHandler || undefined });
    }
    return choice;
}

/**
 * @param {ArrayBuffer} arrayBuffer
 * @param {{ signal?: AbortSignal, onProgress?: (info: { phase: string, current: number, total: number }) => void }} [options]
 * @returns {Promise<{ entries: Array<object>, zip: import('jszip'), originalXml: string, inlineData: object } | null>}
 */
async function prepareXlsxBuffer(arrayBuffer, options = {}) {
    const grid = await readXlsxColumnGrid(arrayBuffer, options);
    if (grid.needsSetup) {
        const choice = await chooseSpreadsheetColumns(grid.previewRows, {
            sheetCount: grid.sheetCount,
            sheets: grid.sheets
        });
        if (!choice) return null;
        return {
            entries: entriesFromXlsxColumns(grid.sheets, choice),
            zip: grid.zip,
            originalXml: grid.originalXml,
            inlineData: {}
        };
    }
    const result = await parseXlsxContent(arrayBuffer);
    return {
        entries: result.entries,
        zip: result.zip,
        originalXml: result.originalXml,
        inlineData: result.inlineData || {}
    };
}

/**
 * @param {ArrayBuffer} arrayBuffer
 * @returns {Promise<{ entries: Array<object>, zip: import('jszip'), originalXml: string } | null>}
 */
async function prepareOdsBuffer(arrayBuffer) {
    const grid = await readOdsColumnGrid(arrayBuffer);
    if (grid.needsSetup) {
        const choice = await chooseSpreadsheetColumns(grid.previewRows, {
            sheetCount: grid.sheetCount,
            sheets: grid.sheets
        });
        if (!choice) return null;
        return {
            entries: entriesFromOdsColumns(grid.sheets, choice),
            zip: grid.zip,
            originalXml: grid.originalXml
        };
    }
    const result = await parseOdsContent(arrayBuffer);
    return {
        entries: result.entries,
        zip: result.zip,
        originalXml: result.originalXml
    };
}

function prepareLoadedEntries(entries, langOptions = {}) {
    const pending = getPendingLoadLangPair();
    applySentenceSegmentation(entries, {
        sourceLang: langOptions.sourceLang || pending.sourceLang,
        targetLang: langOptions.targetLang || pending.targetLang
    });
    return entries;
}

async function prepareLoadedEntriesAsync(entries, langOptions = {}, control = {}) {
    const pending = getPendingLoadLangPair();
    await applySentenceSegmentationAsync(entries, {
        sourceLang: langOptions.sourceLang || pending.sourceLang,
        targetLang: langOptions.targetLang || pending.targetLang
    }, control);
    return entries;
}

/**
 * Persists loaded blocks to Dexie and reveals the editor workspace.
 * @param {{ signal?: AbortSignal, onProgress?: (info: { phase: string, current: number, total: number }) => void }} [options]
 * @returns {Promise<number|null>} Dexie project id when committed
 */
async function finalizeDocumentLoad(options = {}) {
    const projectId = await commitLoadedDocument(options);
    if (!projectId) return null;

    await onEditorProjectReady();
    return projectId;
}

/**
 * @param {string} title
 */
function setMessageTitle(title) {
    const titleEl = document.getElementById('messageTitle');
    const messageBox = document.getElementById('messageBox');
    if (!titleEl) return;
    const text = String(title || '').trim();
    titleEl.textContent = text;
    titleEl.hidden = !text;
    if (text) messageBox?.setAttribute('aria-labelledby', 'messageTitle');
    else messageBox?.removeAttribute('aria-labelledby');
}

/**
 * @param {string} msg
 * @param {{ title?: string, character?: 'pablo'|'rafa' }} [options]
 */
export function showMessage(msg, options = {}) {
    const messageText = document.getElementById('messageText');
    const messageBox = document.getElementById('messageBox');
    const messageCancel = document.getElementById('messageCancel');
    const messageClose = document.getElementById('messageClose');
    const messageCloseIcon = document.getElementById('messageCloseIconBtn');
    if (messageText && messageBox && messageClose) {
        messageText.textContent = msg;
        setMessageTitle(options?.title || '');
        messageCancel?.classList.add('is-hidden');
        messageCancel?.classList.add('hidden');
        messageBox.classList.remove('hidden');
        const dismiss = () => {
            messageBox.classList.add('hidden');
            messageClose.onclick = null;
            if (messageCloseIcon) messageCloseIcon.onclick = null;
            document.removeEventListener('keydown', onKeyDown);
        };
        const onKeyDown = (event) => {
            if (event.key === 'Escape') {
                event.preventDefault();
                dismiss();
            }
        };
        messageClose.onclick = dismiss;
        if (messageCloseIcon) messageCloseIcon.onclick = dismiss;
        document.addEventListener('keydown', onKeyDown);
    } else if (typeof alert === 'function') {
        alert(msg);
    } else {
        console.error(msg);
    }
}

/**
 * Shows a text input modal and returns the user's input.
 * @param {string} title - Dialog name (aria) and default bubble text when bubbleKey is omitted.
 * @param {string} defaultValue - The initial value of the input field.
 * @param {{ selectAll?: boolean, confirmLabelKey?: string, bubbleKey?: string, showFieldLabel?: boolean }} [options]
 * @returns {Promise<string|null>} The input string, or null if cancelled.
 */
export function showPrompt(title, defaultValue, options = {}) {
  const { selectAll = true, confirmLabelKey = 'ok', bubbleKey, showFieldLabel = false } = options;
  return new Promise(resolve => {
    document.querySelectorAll('#editor-app .menu-bar .dropdown.is-open').forEach((el) => el.classList.remove('is-open'));
    const modal = document.getElementById('textInputModal');
    const titleEl = document.getElementById('textInputTitle');
    const bubbleEl = document.getElementById('textInputBubble');
    const fieldWrap = document.getElementById('textInputFieldWrap');
    const inputEl = document.getElementById('textInputField');
    const confirmBtn = document.getElementById('textInputConfirmBtn');
    const cancelBtn = document.getElementById('textInputCancelBtn');
    const closeIconBtn = document.getElementById('textInputCloseBtn');
    if (!modal || !titleEl || !inputEl || !confirmBtn || !cancelBtn) {
      resolve(null);
      return;
    }
    titleEl.textContent = title;
    if (bubbleEl) {
      if (bubbleKey) {
        bubbleEl.textContent = t(bubbleKey);
        bubbleEl.hidden = false;
      } else {
        bubbleEl.textContent = '';
        bubbleEl.hidden = true;
      }
    }
    fieldWrap?.classList.toggle('is-unlabeled', !showFieldLabel);
    inputEl.value = defaultValue || '';
    confirmBtn.textContent = t(confirmLabelKey);
    modal.classList.remove('hidden');
    inputEl.focus();
    if (selectAll) {
      inputEl.select();
    } else {
      const len = inputEl.value.length;
      inputEl.setSelectionRange(len, len);
    }

    const onModalKeyDown = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        cancelBtn.onclick();
      }
    };

    const cleanup = () => {
      modal.classList.add('hidden');
      confirmBtn.onclick = null;
      cancelBtn.onclick = null;
      if (closeIconBtn) closeIconBtn.onclick = null;
      inputEl.onkeydown = null;
      document.removeEventListener('keydown', onModalKeyDown);
    };

    confirmBtn.onclick = () => {
      const val = inputEl.value;
      cleanup();
      resolve(val);
    };

    cancelBtn.onclick = () => {
      cleanup();
      resolve(null);
    };
    if (closeIconBtn) closeIconBtn.onclick = cancelBtn.onclick;

    inputEl.onkeydown = (e) => {
      if (e.key === 'Enter') {
        confirmBtn.onclick();
      }
    };
    document.addEventListener('keydown', onModalKeyDown);
  });
}

/**
 * Shows a confirmation dialog. Calls onConfirm when the right button is pressed, onCancel for the left.
 * A normal confirm paints the right button lime (the commit). An equal choice
 * (`options.equalChoice`) leaves both buttons neutral: neither outcome is recommended.
 * Keyboard focus starts on the left button so Enter takes the narrower action.
 * @param {string} msg - The confirmation message.
 * @param {() => void} onConfirm - Callback for the right button.
 * @param {() => void} [onCancel] - Callback for the left button.
 * @param {{ primaryLabel?: string, secondaryLabel?: string, title?: string, equalChoice?: boolean }} [options]
 */
export function showConfirm(msg, onConfirm, onCancel, options = {}) {
    const messageText = document.getElementById('messageText');
    const messageBox = document.getElementById('messageBox');
    const messageCancel = document.getElementById('messageCancel');
    const messageClose = document.getElementById('messageClose');
    const messageCloseIcon = document.getElementById('messageCloseIconBtn');
    if (messageText && messageBox && messageCancel && messageClose) {
        const defaultPrimaryLabel = messageClose.textContent;
        const defaultSecondaryLabel = messageCancel.textContent;
        const primaryLabel = options.primaryLabel ?? t('yes_button');
        const secondaryLabel = options.secondaryLabel ?? t('cancel_button');
        const equalChoice = options.equalChoice === true;

        messageText.textContent = msg;
        setMessageTitle(options.title || '');
        messageClose.textContent = primaryLabel;
        messageCancel.textContent = secondaryLabel;
        messageCancel.classList.remove('hidden', 'is-hidden');
        if (equalChoice) {
            messageClose.classList.remove('btn-modal-primary');
            messageClose.classList.add('btn-modal-neutral');
            messageCancel.setAttribute('data-initial-focus', '');
            messageBox.classList.add('is-equal-choice');
        } else {
            messageClose.classList.add('btn-modal-primary');
            messageClose.classList.remove('btn-modal-neutral');
            messageCancel.removeAttribute('data-initial-focus');
            messageBox.classList.remove('is-equal-choice');
        }
        messageBox.classList.remove('hidden');
        const onKeyDown = (event) => {
            if (event.key === 'Escape') {
                event.preventDefault();
                handleCancel();
            }
        };
        const cleanup = () => {
            messageBox.classList.add('hidden');
            messageCancel.classList.add('hidden', 'is-hidden');
            messageClose.textContent = defaultPrimaryLabel;
            messageCancel.textContent = defaultSecondaryLabel;
            messageClose.classList.add('btn-modal-primary');
            messageClose.classList.remove('btn-modal-neutral');
            messageCancel.removeAttribute('data-initial-focus');
            messageBox.classList.remove('is-equal-choice');
            setMessageTitle('');
            messageClose.onclick = null;
            messageCancel.onclick = null;
            if (messageCloseIcon) messageCloseIcon.onclick = null;
            document.removeEventListener('keydown', onKeyDown);
        };
        const handleCancel = () => {
            cleanup();
            if (onCancel) onCancel();
        };
        messageClose.onclick = () => {
            cleanup();
            if (onConfirm) onConfirm();
        };
        messageCancel.onclick = handleCancel;
        if (messageCloseIcon) messageCloseIcon.onclick = handleCancel;
        document.addEventListener('keydown', onKeyDown);
    }
}

/**
 * @param {string} msg
 * @param {{ primaryLabel?: string, secondaryLabel?: string, character?: 'pablo'|'rafa' }} [options]
 * @returns {Promise<boolean>}
 */
export function confirmAsync(msg, options = {}) {
    return new Promise((resolve) => {
        showConfirm(msg, () => resolve(true), () => resolve(false), options);
    });
}

/**
 * Asks before replacing an open file. Saves the working copy first if they continue.
 * @returns {Promise<boolean>}
 */
export async function confirmReplaceOpenProject() {
    const currentId = getState('currentProjectId');
    if (!currentId) return true;
    const ok = await confirmAsync(t('editor_replace_project_confirm'), {
        title: t('editor_replace_project_title'),
        primaryLabel: t('editor_replace_project_button')
    });
    if (!ok) return false;
    try {
        const { flushPendingEditorSaves } = await import('../ui/editor.js');
        await flushPendingEditorSaves();
    } catch {
        /* best-effort flush */
    }
    await saveProjectWorkingCopy(currentId);
    return true;
}

export function showLoadingOverlay(message, options = {}) {
    const loadingMessage = document.getElementById('loadingMessage');
    const loadingDetail = document.getElementById('loadingDetail');
    const loadingCancelBtn = document.getElementById('loadingCancelBtn');
    const loadingOverlay = document.getElementById('loadingOverlay');
    if (loadingMessage) loadingMessage.textContent = message;
    if (loadingDetail) {
        const detail = String(options?.detail || '');
        loadingDetail.textContent = detail;
        loadingDetail.classList.toggle('is-hidden', !detail);
    }
    if (loadingCancelBtn instanceof HTMLButtonElement) {
        const onCancel = typeof options?.onCancel === 'function' ? options.onCancel : null;
        loadingCancelBtn.classList.toggle('is-hidden', !onCancel);
        loadingCancelBtn.disabled = false;
        loadingCancelBtn.onclick = onCancel
            ? () => {
                loadingCancelBtn.disabled = true;
                updateLoadingOverlay(t('loading_cancelling'), '');
                onCancel();
            }
            : null;
    }
    if (loadingOverlay) loadingOverlay.classList.remove('hidden');
}

export function updateLoadingOverlay(message, detail = '') {
    const loadingMessage = document.getElementById('loadingMessage');
    const loadingDetail = document.getElementById('loadingDetail');
    if (loadingMessage && message) loadingMessage.textContent = message;
    if (loadingDetail) {
        const text = String(detail || '');
        loadingDetail.textContent = text;
        loadingDetail.classList.toggle('is-hidden', !text);
    }
}

export function hideLoadingOverlay() {
    const loadingOverlay = document.getElementById('loadingOverlay');
    const loadingDetail = document.getElementById('loadingDetail');
    const loadingCancelBtn = document.getElementById('loadingCancelBtn');
    if (loadingOverlay) loadingOverlay.classList.add('hidden');
    if (loadingDetail) {
        loadingDetail.textContent = '';
        loadingDetail.classList.add('is-hidden');
    }
    if (loadingCancelBtn instanceof HTMLButtonElement) {
        loadingCancelBtn.classList.add('is-hidden');
        loadingCancelBtn.disabled = false;
        loadingCancelBtn.onclick = null;
    }
}

/**
 * Prompts the user to select a file and returns its content and name.
 * @param {string} inputId - The ID of the hidden file input element.
 * @returns {Promise<{content: string, name: string}>}
 */
export function selectFile(inputId) {
    return new Promise((resolve, reject) => {
        const fileInput = document.getElementById(inputId);
        if (!fileInput) {
            return reject(new Error(`File input with ID "${inputId}" not found.`));
        }

        const changeHandler = async (event) => {
            const file = event.target.files[0];
            if (file) {
                try {
                    const content = await file.text();
                    resolve({ content: content, name: file.name });
                } catch (error) {
                    reject(new Error(`${t('error_reading_file')} ${error.message}`));
                }
            } else {
                reject(new Error(t('select_file_error')));
            }
            fileInput.removeEventListener('change', changeHandler);
            fileInput.value = ''; 
        };

        fileInput.addEventListener('change', changeHandler);
        fileInput.click();
    });
}

// --- UNIFIED FILE LOADER & SAVER ---

function detectFileType(filename) {
    const name = filename.toLowerCase();
    if (name.endsWith('.po')) return 'po';
    if (name.endsWith('.json')) return 'json';
    if (name.endsWith('.html') || name.endsWith('.htm')) return 'html';
    if (name.endsWith('.docx')) return 'docx';
    if (name.endsWith('.pptx')) return 'pptx';
    if (name.endsWith('.xlsx')) return 'xlsx';
    if (name.endsWith('.odt')) return 'odt';
    if (name.endsWith('.ods')) return 'ods';
    if (name.endsWith('.txt')) return 'txt';
    if (name.endsWith('.odp')) return 'odp';
    if (name.endsWith('.xlf') || name.endsWith('.xliff')) return 'xliff';
    if (name.endsWith('.csv')) return 'csv';
    if (name.endsWith('.tsv')) return 'tsv';
    if (name.endsWith('.properties')) return 'properties';
    if (name.endsWith('.resx')) return 'resx';
    if (name.endsWith('.wxl')) return 'wxl';
    if (name.endsWith('.arb')) return 'arb';
    if (name.endsWith('.ts')) return 'ts';
    if (name.endsWith('.xml')) return 'android_xml';
    if (name.endsWith('.xcstrings')) return 'xcstrings';
    if (name.endsWith('.strings')) return 'strings';
    if (name.endsWith('.yml') || name.endsWith('.yaml')) return 'yaml';
    if (name.endsWith('.ini') || name.endsWith('.cfg')) return 'ini';
    if (name.endsWith('.lng')) return 'lng';
    if (name.endsWith('.toml')) return 'toml';
    if (name.endsWith('.ftl')) return 'ftl';
    if (name.endsWith('.mo')) return 'mo';
    if (name.endsWith('.sdlxliff')) return 'sdlxliff';
    if (name.endsWith('.mxliff')) return 'mxliff';
    if (name.endsWith('.mqxliff')) return 'mqxliff';
    if (name.endsWith('.mqxlz')) return 'mqxlz';
    if (name.endsWith('.md') || name.endsWith('.markdown')) return 'md';
    if (name.endsWith('.idml')) return 'idml';
    if (name.endsWith('.dita')) return 'dita';
    if (name.endsWith('.ditamap')) return 'ditamap';
    if (name.endsWith('.epub')) return 'epub';
    if (name.endsWith('.algoloc') || name.endsWith('.algoloc.zip')) return 'algoloc';
    return null;
}

export async function loadFile(file) {
    const type = detectFileType(file.name);
    if (!type) {
        if (String(file?.name || '').toLowerCase().endsWith('.zip')) {
            try {
                const isBundle = await isValidAlgolocZipBytes(await file.arrayBuffer());
                if (isBundle) {
                    await openProject(file);
                    return;
                }
            } catch {
                /* fall through to unsupported notice */
            }
        }
        notifyUnsupportedSourceFile(file.name);
        return;
    }

    if (type === 'algoloc') {
        await openProject(file);
        return;
    }

    if (!(await confirmReplaceOpenProject())) return;

    const loadGen = ++activeLoadGen;
    const abortController = new AbortController();
    const { signal } = abortController;
    activeCancelHandler = () => abortController.abort();

    const onProgress = (info) => {
        if (loadGen !== activeLoadGen || signal.aborted) return;
        if (info.phase === 'sheet') {
            updateLoadingOverlay(
                t('loading_file'),
                t('loading_reading_sheet', { current: info.current, total: info.total })
            );
        } else if (info.phase === 'parse') {
            updateLoadingOverlay(
                t('loading_file'),
                t('loading_parsing_units', { current: info.current.toLocaleString(), total: info.total.toLocaleString() })
            );
        } else if (info.phase === 'segment') {
            updateLoadingOverlay(
                t('loading_file'),
                t('loading_preparing_segments', { current: info.current.toLocaleString(), total: info.total.toLocaleString() })
            );
        } else if (info.phase === 'save') {
            updateLoadingOverlay(
                t('loading_file'),
                t('loading_saving_segments', { current: info.current.toLocaleString(), total: info.total.toLocaleString() })
            );
        }
    };

    setPendingSourceBlob(file);
    const priorProjectId = getState('currentProjectId');
    resetBinaryFileState();
    setState({ spreadsheetGrid: null });

    await flashDropZoneAccept();

    showLoadingOverlay(t('loading_file'), { onCancel: activeCancelHandler });
    // Yield one paint frame so the spinning loader and Cancel button render before heavy synchronous DOMParser work.
    await new Promise((resolve) => (
        typeof requestAnimationFrame === 'function'
            ? requestAnimationFrame(() => setTimeout(resolve, 0))
            : setTimeout(resolve, 0)
    ));
    let loadCommitted = false;
    try {
        if (type === 'po' || type === 'json' || type === 'html' || type === 'xliff' || type === 'csv' || type === 'tsv' || type === 'properties' || type === 'resx' || type === 'wxl' || type === 'arb' || type === 'ts' || type === 'android_xml' || type === 'xcstrings' || type === 'strings' || type === 'yaml' || type === 'ini' || type === 'lng' || type === 'toml' || type === 'ftl' || type === 'sdlxliff' || type === 'mxliff' || type === 'mqxliff' || type === 'md' || type === 'idml' || type === 'dita' || type === 'ditamap' || type === 'txt') {
            const content = await file.text();
            if (type === 'po') {
                const entries = prepareLoadedEntries(parsePoContent(content));
                setState({ documentBlocks: entries, currentFileType: 'po', currentFileName: file.name, xliffSourceLang: '', xliffTargetLang: '', xliffOriginalXml: '', rawSourceContent: '' });
            } else if (type === 'json') {
                const entries = prepareLoadedEntries(parseJsonProject(content));
                setState({ documentBlocks: entries, currentFileType: 'json', currentFileName: file.name, xliffSourceLang: '', xliffTargetLang: '', xliffOriginalXml: '', rawSourceContent: '' });
            } else if (type === 'html') {
                const { entries, htmlNodeMap, doc } = parseHtmlProject(content);
                prepareLoadedEntries(entries);
                setState({ documentBlocks: entries, currentFileType: 'html', currentFileName: file.name, currentRawHtml: content, htmlNodeMap, htmlDoc: doc, xliffSourceLang: '', xliffTargetLang: '', xliffOriginalXml: '', rawSourceContent: '' });
            } else if (type === 'xliff') {
                if (isXliff2Content(content)) {
                    const result = content.length > CHUNKED_XML_BYTES
                        ? await parseXliff2ContentAsync(content, { signal, onProgress })
                        : parseXliff2Content(content);
                    await prepareLoadedEntriesAsync(result.entries, { sourceLang: result.sourceLang, targetLang: result.targetLang }, { signal, onProgress });
                    setState({ documentBlocks: result.entries, currentFileType: 'xliff2', currentFileName: file.name, xliffSourceLang: result.sourceLang, xliffTargetLang: result.targetLang, xliffOriginalXml: result.originalXml || content, rawSourceContent: '' });
                } else {
                    const result = content.length > CHUNKED_XML_BYTES
                        ? await parseXliffBaseAsync(content, { signal, onProgress })
                        : parseXliffContent(content);
                    await prepareLoadedEntriesAsync(result.entries, { sourceLang: result.sourceLang, targetLang: result.targetLang }, { signal, onProgress });
                    setState({ documentBlocks: result.entries, currentFileType: 'xliff', currentFileName: file.name, xliffSourceLang: result.sourceLang, xliffTargetLang: result.targetLang, xliffOriginalXml: result.originalXml || content, rawSourceContent: '' });
                }
            } else if (type === 'tsv') {
                const grid = parseTsvGrid(content);
                let entries;
                /** @type {object|null} */
                let spreadsheetGrid = null;
                if (needsColumnSetup(grid.rows)) {
                    const choice = await chooseSpreadsheetColumns(grid.rows, 1);
                    if (!choice) {
                        await recoverFailedFileLoad(priorProjectId);
                        return;
                    }
                    entries = prepareLoadedEntries(buildColumnEntries(grid.rows, choice));
                    spreadsheetGrid = {
                        rows: grid.rows,
                        delimiter: '\t',
                        sourceCol: choice.sourceCol,
                        targetCol: choice.targetCol,
                        headerRow: choice.headerRow,
                        mappedCols: Array.from(new Set(
                            [choice.sourceCol, choice.targetCol, choice.keyCol, choice.contextCol, choice.maxCharsCol, choice.maxLinesCol]
                                .filter((c) => Number.isInteger(c) && c >= 0)
                        ))
                    };
                } else {
                    entries = prepareLoadedEntries(parseTsvContent(content));
                }
                setState({ documentBlocks: entries, currentFileType: 'tsv', currentFileName: file.name, spreadsheetGrid, xliffSourceLang: '', xliffTargetLang: '', xliffOriginalXml: '', rawSourceContent: '' });
            } else if (type === 'android_xml') {
                if (!isAndroidResourcesXml(content)) {
                    showMessage(t('xml_not_android_resources'));
                    return;
                }
                const entries = prepareLoadedEntries(parseAndroidXmlContent(content));
                setState({ documentBlocks: entries, currentFileType: 'android_xml', currentFileName: file.name, rawSourceContent: content, xliffSourceLang: '', xliffTargetLang: '', xliffOriginalXml: '' });
            } else if (type === 'xcstrings') {
                const entries = prepareLoadedEntries(parseXcstringsContent(content));
                setState({ documentBlocks: entries, currentFileType: 'xcstrings', currentFileName: file.name, rawSourceContent: content, xliffSourceLang: '', xliffTargetLang: '', xliffOriginalXml: '' });
            } else if (type === 'strings') {
                const entries = prepareLoadedEntries(parseAppleStringsContent(content));
                setState({ documentBlocks: entries, currentFileType: 'strings', currentFileName: file.name, rawSourceContent: content, xliffSourceLang: '', xliffTargetLang: '', xliffOriginalXml: '' });
            } else if (type === 'yaml') {
                const entries = prepareLoadedEntries(parseYamlContent(content));
                setState({ documentBlocks: entries, currentFileType: 'yaml', currentFileName: file.name, rawSourceContent: content, xliffSourceLang: '', xliffTargetLang: '', xliffOriginalXml: '' });
            } else if (type === 'ini') {
                const entries = prepareLoadedEntries(parseIniContent(content));
                setState({ documentBlocks: entries, currentFileType: 'ini', currentFileName: file.name, rawSourceContent: content, xliffSourceLang: '', xliffTargetLang: '', xliffOriginalXml: '' });
            } else if (type === 'lng') {
                const entries = prepareLoadedEntries(parseLngContent(content));
                setState({ documentBlocks: entries, currentFileType: 'lng', currentFileName: file.name, rawSourceContent: content, xliffSourceLang: '', xliffTargetLang: '', xliffOriginalXml: '' });
            } else if (type === 'toml') {
                const entries = prepareLoadedEntries(parseTomlContent(content));
                setState({ documentBlocks: entries, currentFileType: 'toml', currentFileName: file.name, rawSourceContent: content, xliffSourceLang: '', xliffTargetLang: '', xliffOriginalXml: '' });
            } else if (type === 'ftl') {
                const entries = prepareLoadedEntries(parseFtlContent(content));
                setState({ documentBlocks: entries, currentFileType: 'ftl', currentFileName: file.name, rawSourceContent: content, xliffSourceLang: '', xliffTargetLang: '', xliffOriginalXml: '' });
            } else if (type === 'csv') {
                const grid = parseCsvGrid(content);
                let entries;
                /** @type {object|null} */
                let spreadsheetGrid = null;
                if (needsColumnSetup(grid.rows)) {
                    const choice = await chooseSpreadsheetColumns(grid.rows, 1);
                    if (!choice) {
                        await recoverFailedFileLoad(priorProjectId);
                        return;
                    }
                    entries = prepareLoadedEntries(buildColumnEntries(grid.rows, choice));
                    spreadsheetGrid = {
                        rows: grid.rows,
                        delimiter: grid.delimiter,
                        sourceCol: choice.sourceCol,
                        targetCol: choice.targetCol,
                        headerRow: choice.headerRow,
                        mappedCols: Array.from(new Set(
                            [choice.sourceCol, choice.targetCol, choice.keyCol, choice.contextCol, choice.maxCharsCol, choice.maxLinesCol]
                                .filter((c) => Number.isInteger(c) && c >= 0)
                        ))
                    };
                } else {
                    entries = prepareLoadedEntries(parseCsvContent(content));
                }
                setState({ documentBlocks: entries, currentFileType: 'csv', currentFileName: file.name, spreadsheetGrid, xliffSourceLang: '', xliffTargetLang: '' });
            } else if (type === 'properties') {
                const entries = prepareLoadedEntries(parsePropertiesContent(content));
                setState({ documentBlocks: entries, currentFileType: 'properties', currentFileName: file.name, xliffSourceLang: '', xliffTargetLang: '' });
            } else if (type === 'resx') {
                const entries = prepareLoadedEntries(parseResxContent(content));
                setState({ documentBlocks: entries, currentFileType: 'resx', currentFileName: file.name, xliffSourceLang: '', xliffTargetLang: '' });
            } else if (type === 'wxl') {
                const entries = prepareLoadedEntries(parseWxlContent(content));
                setState({ documentBlocks: entries, currentFileType: 'wxl', currentFileName: file.name, xliffSourceLang: '', xliffTargetLang: '' });
            } else if (type === 'arb') {
                const entries = prepareLoadedEntries(parseArbContent(content));
                setState({ documentBlocks: entries, currentFileType: 'arb', currentFileName: file.name, xliffSourceLang: '', xliffTargetLang: '' });
            } else if (type === 'ts') {
                if (!isQtTranslationSource(content)) {
                    showMessage(t('ts_not_qt_linguist'));
                    return;
                }
                const entries = prepareLoadedEntries(parseQtTsContent(content));
                setState({ documentBlocks: entries, currentFileType: 'ts', currentFileName: file.name, xliffSourceLang: '', xliffTargetLang: '' });
            } else if (type === 'sdlxliff') {
                const result = content.length > CHUNKED_XML_BYTES
                    ? await parseXliffBaseAsync(content, { signal, onProgress })
                    : parseSdlXliffContent(content);
                await prepareLoadedEntriesAsync(result.entries, { sourceLang: result.sourceLang, targetLang: result.targetLang }, { signal, onProgress });
                setState({ documentBlocks: result.entries, currentFileType: 'sdlxliff', currentFileName: file.name, xliffSourceLang: result.sourceLang, xliffTargetLang: result.targetLang, xliffOriginalXml: result.originalXml || content });
            } else if (type === 'mxliff') {
                const result = content.length > CHUNKED_XML_BYTES
                    ? await parseXliffBaseAsync(content, { signal, onProgress })
                    : parseMxliffContent(content);
                await prepareLoadedEntriesAsync(result.entries, { sourceLang: result.sourceLang, targetLang: result.targetLang }, { signal, onProgress });
                setState({ documentBlocks: result.entries, currentFileType: 'mxliff', currentFileName: file.name, xliffSourceLang: result.sourceLang, xliffTargetLang: result.targetLang, xliffOriginalXml: result.originalXml || content });
            } else if (type === 'mqxliff') {
                const result = content.length > CHUNKED_XML_BYTES
                    ? await parseXliffBaseAsync(content, { signal, onProgress })
                    : parseMqxlfContent(content);
                await prepareLoadedEntriesAsync(result.entries, { sourceLang: result.sourceLang, targetLang: result.targetLang }, { signal, onProgress });
                setState({ documentBlocks: result.entries, currentFileType: 'mqxliff', currentFileName: file.name, xliffSourceLang: result.sourceLang, xliffTargetLang: result.targetLang, xliffOriginalXml: result.originalXml || content });
            } else if (type === 'md') {
                const entries = prepareLoadedEntries(parseMdContent(content));
                setState({ documentBlocks: entries, currentFileType: 'md', currentFileName: file.name, mdOriginalContent: content, xliffSourceLang: '', xliffTargetLang: '' });
            } else if (type === 'idml') {
                const ab = await file.arrayBuffer();
                const bytes = new Uint8Array(ab);
                const isZip = bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4B;
                if (isZip) {
                    const entries = prepareLoadedEntries(await parseIdmlContent(ab));
                    _idmlBuffer = ab;
                    setState({ documentBlocks: entries, currentFileType: 'idml', currentFileName: file.name, idmlOriginalContent: '', xliffSourceLang: '', xliffTargetLang: '' });
                } else {
                    const text = new TextDecoder('utf-8').decode(bytes);
                    const entries = prepareLoadedEntries(parseIdmlContent(text));
                    setState({ documentBlocks: entries, currentFileType: 'idml', currentFileName: file.name, idmlOriginalContent: text, xliffSourceLang: '', xliffTargetLang: '' });
                }
            } else if (type === 'dita') {
                const entries = prepareLoadedEntries(parseDitaContent(content));
                setState({ documentBlocks: entries, currentFileType: 'dita', currentFileName: file.name, ditaOriginalContent: content, xliffSourceLang: '', xliffTargetLang: '' });
            } else if (type === 'ditamap') {
                const entries = prepareLoadedEntries(parseDitamapContent(content));
                setState({ documentBlocks: entries, currentFileType: 'ditamap', currentFileName: file.name, ditaOriginalContent: content, xliffSourceLang: '', xliffTargetLang: '' });
            } else if (type === 'txt') {
                const entries = prepareLoadedEntries(parseTxtContent(content));
                setState({ documentBlocks: entries, currentFileType: 'txt', currentFileName: file.name, txtOriginalContent: content, xliffSourceLang: '', xliffTargetLang: '' });
            }
        } else {
            const ab = await file.arrayBuffer();
            if (type === 'mo') {
                const entries = prepareLoadedEntries(parseMoContent(ab));
                setState({ documentBlocks: entries, currentFileType: 'mo', currentFileName: file.name, xliffSourceLang: '', xliffTargetLang: '' });
            } else if (type === 'mqxlz') {
                const result = await parseMqxlfzContent(ab);
                prepareLoadedEntries(result.entries, { sourceLang: result.sourceLang, targetLang: result.targetLang });
                setState({ documentBlocks: result.entries, currentFileType: 'mqxlz', currentFileName: file.name, xliffSourceLang: result.sourceLang, xliffTargetLang: result.targetLang, xliffOriginalXml: result.originalXml || '' });
            } else if (type === 'epub') {
                const result = await parseEpubContent(ab);
                _epubZip = result.zip;
                prepareLoadedEntries(result.entries);
                setState({
                    documentBlocks: result.entries,
                    currentFileType: 'epub',
                    currentFileName: file.name,
                    epubXhtmlMap: result.xhtmlMap,
                    epubFiles: result.files,
                    xliffSourceLang: '',
                    xliffTargetLang: ''
                });
            } else if (type === 'docx') {
                const result = await parseDocxContent(ab);
                _docxZip = result.zip;
                prepareLoadedEntries(result.entries);
                setState({ documentBlocks: result.entries, currentFileType: 'docx', currentFileName: file.name, docxNodeMap: result.nodeMap, docxOriginalXml: result.originalXml, docxHeaderFooterData: result.headerFooterData || {}, xliffSourceLang: '', xliffTargetLang: '' });
            } else if (type === 'pptx') {
                const result = await parsePptxContent(ab);
                _pptxZip = result.zip;
                prepareLoadedEntries(result.entries);
                setState({ documentBlocks: result.entries, currentFileType: 'pptx', currentFileName: file.name, xliffSourceLang: '', xliffTargetLang: '' });
            } else if (type === 'xlsx') {
                const result = await prepareXlsxBuffer(ab, { signal, onProgress });
                if (!result) {
                    await recoverFailedFileLoad(priorProjectId);
                    return;
                }
                _xlsxZip = result.zip;
                await prepareLoadedEntriesAsync(result.entries, {}, { signal, onProgress });
                setState({ documentBlocks: result.entries, currentFileType: 'xlsx', currentFileName: file.name, xlsxOriginalXml: result.originalXml, xlsxInlineData: result.inlineData || {}, spreadsheetGrid: null, xliffSourceLang: '', xliffTargetLang: '' });
            } else if (type === 'odt') {
                const result = await parseOdtContent(ab);
                _odtZip = result.zip;
                prepareLoadedEntries(result.entries);
                setState({ documentBlocks: result.entries, currentFileType: 'odt', currentFileName: file.name, odtOriginalXml: result.originalXml, xliffSourceLang: '', xliffTargetLang: '' });
            } else if (type === 'ods') {
                const result = await prepareOdsBuffer(ab);
                if (!result) {
                    await recoverFailedFileLoad(priorProjectId);
                    return;
                }
                _odsZip = result.zip;
                prepareLoadedEntries(result.entries);
                setState({ documentBlocks: result.entries, currentFileType: 'ods', currentFileName: file.name, odsOriginalXml: result.originalXml, spreadsheetGrid: null, xliffSourceLang: '', xliffTargetLang: '' });
            } else if (type === 'odp') {
                const result = await parseOdpContent(ab);
                _odpZip = result.zip;
                prepareLoadedEntries(result.entries);
                setState({ documentBlocks: result.entries, currentFileType: 'odp', currentFileName: file.name, odpOriginalXml: result.originalXml, xliffSourceLang: '', xliffTargetLang: '' });
            }
        }

        if (signal.aborted) {
            await recoverFailedFileLoad(priorProjectId);
            return;
        }

        const loadedBlocks = getState('documentBlocks') || [];

        const projectId = await finalizeDocumentLoad({ signal, onProgress });
        loadCommitted = Boolean(projectId);
        if (!projectId) {
            await recoverFailedFileLoad(priorProjectId);
            showMessage(t('error_empty_file'));
        }
    } catch (error) {
        if (isAbortError(error) || signal.aborted) {
            await recoverFailedFileLoad(loadCommitted ? null : priorProjectId);
            return;
        }
        await recoverFailedFileLoad(loadCommitted ? null : priorProjectId);
        await handleAppError(error, ErrorContext.LOAD);
    } finally {
        if (loadGen === activeLoadGen) {
            activeCancelHandler = null;
            hideLoadingOverlay();
        }
    }
}

export async function saveFile() {
    const result = await buildExportBlob();
    if (!result) return;

    downloadExportResult(result);
}

/**
 * Downloads an export blob; for .po files also downloads the compiled .mo.
 * @param {{ blob: Blob, filename: string }} result
 */
export function downloadExportResult(result) {
    downloadBlob(result.blob, result.filename);
    if (getState().currentFileType === 'po') {
        convertAndDownloadMo();
    }
}

/**
 * Prompts to repair broken inline tags before export, or cancels export.
 * @param {Array<object>} documentBlocks
 * @param {string} format
 * @returns {Promise<boolean>} true when export may proceed
 */
function ensureDocumentTagIntegrityForExport(documentBlocks, format) {
    const { issueCount } = auditDocumentTagIntegrity(documentBlocks, format);
    if (issueCount === 0) {
        return Promise.resolve(true);
    }

    const message = tp('export_tag_integrity_message', issueCount);

    return new Promise((resolve) => {
        showConfirm(
            message,
            async () => {
                repairDocumentTagIntegrity(documentBlocks, format);
                setState({ documentBlocks });
                await persistSegmentFieldsFromDocumentBlocks();
                resolve(true);
            },
            () => resolve(false),
            {
                primaryLabel: t('export_repair_and_continue'),
                secondaryLabel: t('cancel_button')
            }
        );
    });
}

/**
 * Builds the export blob for the current project (after documentBlocks are up to date).
 * @param {{ manageOverlay?: boolean }} [options]
 * @returns {Promise<{ blob: Blob, filename: string }|null>}
 */
export async function buildExportBlob({ manageOverlay = true } = {}) {
    const { documentBlocks, currentFileType, currentFileName } = getState();
    if (documentBlocks.length === 0) {
        showMessage(t('no_translations_to_save'));
        return null;
    }

    const integrityOk = await ensureDocumentTagIntegrityForExport(documentBlocks, currentFileType);
    if (!integrityOk) {
        return null;
    }

    if (manageOverlay) showLoadingOverlay(t('saving_file'));
    try {
        if (currentFileType === 'po') {
            const poContent = reconstructPo(documentBlocks);
            return {
                blob: new Blob([poContent], { type: 'text/plain;charset=utf-8' }),
                filename: currentFileName.replace(/\.po$/i, '') + '.po'
            };
        }
        if (currentFileType === 'json') {
            let targetName = await showPrompt(t('json_save_filename_prompt'), currentFileName.replace(/\.json$/i, '') + '.json', {
                confirmLabelKey: 'save_button',
                showFieldLabel: true
            });
            if (!targetName) return null;
            if (!targetName.toLowerCase().endsWith('.json')) targetName += '.json';
            return {
                blob: new Blob([reconstructJson(documentBlocks)], { type: 'application/json;charset=utf-8' }),
                filename: targetName,
            };
        }
        if (currentFileType === 'html') {
            const { htmlNodeMap, htmlDoc } = getState();
            if (!htmlDoc) return null;
            return {
                blob: new Blob([reconstructHtml(documentBlocks, htmlNodeMap, htmlDoc)], { type: 'text/html;charset=utf-8' }),
                filename: currentFileName.replace(/\.(html|htm)$/i, '') + '.html'
            };
        }
        if (currentFileType === 'xliff') {
            const { xliffSourceLang, xliffTargetLang, xliffOriginalXml } = getState();
            return {
                blob: new Blob([reconstructXliff(documentBlocks, xliffSourceLang || 'en', xliffTargetLang || '', xliffOriginalXml || '')], { type: 'application/xml;charset=utf-8' }),
                filename: currentFileName.replace(/\.(xlf|xliff)$/i, '') + '.xliff',
            };
        }
        if (currentFileType === 'xliff2') {
            const { xliffSourceLang, xliffTargetLang, xliffOriginalXml } = getState();
            const ext = /\.xlf$/i.test(currentFileName) ? '.xlf' : '.xliff';
            return {
                blob: new Blob([reconstructXliff2(documentBlocks, xliffSourceLang || 'en', xliffTargetLang || '', xliffOriginalXml || '')], { type: 'application/xml;charset=utf-8' }),
                filename: currentFileName.replace(/\.(xlf|xliff)$/i, '') + ext,
            };
        }
        if (currentFileType === 'csv') {
            return {
                blob: new Blob([reconstructCsv(documentBlocks, getState('spreadsheetGrid'))], { type: 'text/csv;charset=utf-8' }),
                filename: currentFileName.replace(/\.csv$/i, '') + '.csv',
            };
        }
        if (currentFileType === 'tsv') {
            return {
                blob: new Blob([reconstructTsv(documentBlocks, getState('spreadsheetGrid'))], { type: 'text/tab-separated-values;charset=utf-8' }),
                filename: currentFileName.replace(/\.tsv$/i, '') + '.tsv',
            };
        }
        if (currentFileType === 'android_xml') {
            return {
                blob: new Blob([reconstructAndroidXml(documentBlocks, getState('rawSourceContent') || '')], { type: 'application/xml;charset=utf-8' }),
                filename: currentFileName.replace(/\.xml$/i, '') + '.xml',
            };
        }
        if (currentFileType === 'xcstrings') {
            return {
                blob: new Blob([reconstructXcstrings(documentBlocks, getState('rawSourceContent') || '', getState('xliffTargetLang') || 'es')], { type: 'application/json;charset=utf-8' }),
                filename: currentFileName.replace(/\.xcstrings$/i, '') + '.xcstrings',
            };
        }
        if (currentFileType === 'strings') {
            return {
                blob: new Blob([reconstructAppleStrings(documentBlocks, getState('rawSourceContent') || '')], { type: 'text/plain;charset=utf-8' }),
                filename: currentFileName.replace(/\.strings$/i, '') + '.strings',
            };
        }
        if (currentFileType === 'yaml') {
            const ext = /\.yaml$/i.test(currentFileName) ? '.yaml' : '.yml';
            return {
                blob: new Blob([reconstructYaml(documentBlocks, getState('rawSourceContent') || '')], { type: 'application/yaml;charset=utf-8' }),
                filename: currentFileName.replace(/\.(yml|yaml)$/i, '') + ext,
            };
        }
        if (currentFileType === 'ini') {
            const ext = /\.cfg$/i.test(currentFileName) ? '.cfg' : '.ini';
            return {
                blob: new Blob([reconstructIni(documentBlocks, getState('rawSourceContent') || '')], { type: 'text/plain;charset=utf-8' }),
                filename: currentFileName.replace(/\.(ini|cfg)$/i, '') + ext,
            };
        }
        if (currentFileType === 'lng') {
            return {
                blob: new Blob([reconstructLng(documentBlocks, getState('rawSourceContent') || '')], { type: 'text/plain;charset=utf-8' }),
                filename: currentFileName.replace(/\.lng$/i, '') + '.lng',
            };
        }
        if (currentFileType === 'toml') {
            return {
                blob: new Blob([reconstructToml(documentBlocks, getState('rawSourceContent') || '')], { type: 'text/plain;charset=utf-8' }),
                filename: currentFileName.replace(/\.toml$/i, '') + '.toml',
            };
        }
        if (currentFileType === 'ftl') {
            return {
                blob: new Blob([reconstructFtl(documentBlocks, getState('rawSourceContent') || '')], { type: 'text/plain;charset=utf-8' }),
                filename: currentFileName.replace(/\.ftl$/i, '') + '.ftl',
            };
        }
        if (currentFileType === 'properties') {
            return {
                blob: new Blob([reconstructProperties(documentBlocks)], { type: 'text/plain;charset=utf-8' }),
                filename: currentFileName.replace(/\.properties$/i, '') + '.properties',
            };
        }
        if (currentFileType === 'resx') {
            return {
                blob: new Blob([reconstructResx(documentBlocks)], { type: 'application/xml;charset=utf-8' }),
                filename: currentFileName.replace(/\.resx$/i, '') + '.resx',
            };
        }
        if (currentFileType === 'wxl') {
            return {
                blob: new Blob([reconstructWxl(documentBlocks)], { type: 'application/xml;charset=utf-8' }),
                filename: currentFileName.replace(/\.wxl$/i, '') + '.wxl',
            };
        }
        if (currentFileType === 'arb') {
            return {
                blob: new Blob([reconstructArb(documentBlocks)], { type: 'application/json;charset=utf-8' }),
                filename: currentFileName.replace(/\.arb$/i, '') + '.arb',
            };
        }
        if (currentFileType === 'ts') {
            return {
                blob: new Blob([reconstructQtTs(documentBlocks)], { type: 'application/xml;charset=utf-8' }),
                filename: currentFileName.replace(/\.ts$/i, '') + '.ts',
            };
        }
        if (currentFileType === 'mqxlz') {
            const { xliffSourceLang, xliffTargetLang, xliffOriginalXml } = getState();
            const buf = await reconstructMqxlfz(documentBlocks, xliffSourceLang || 'en', xliffTargetLang || '', xliffOriginalXml || '');
            return {
                blob: new Blob([buf], { type: 'application/octet-stream' }),
                filename: currentFileName.replace(/\.mqxlz$/i, '') + '.mqxlz',
            };
        }
        if (currentFileType === 'md') {
            const { mdOriginalContent } = getState();
            return {
                blob: new Blob([reconstructMd(documentBlocks, mdOriginalContent || '')], { type: 'text/markdown;charset=utf-8' }),
                filename: currentFileName.replace(/\.(md|markdown)$/i, '') + '.md',
            };
        }
        if (currentFileType === 'idml') {
            const { idmlOriginalContent } = getState();
            if (_idmlBuffer) {
                const blob = await reconstructIdmlZip(documentBlocks, _idmlBuffer);
                return {
                    blob,
                    filename: currentFileName.replace(/\.idml$/i, '') + '.idml',
                };
            }
            return {
                blob: new Blob([reconstructIdml(documentBlocks, idmlOriginalContent || '')], { type: 'application/xml;charset=utf-8' }),
                filename: currentFileName.replace(/\.idml$/i, '') + '.idml',
            };
        }
        if (currentFileType === 'dita' || currentFileType === 'ditamap') {
            const { ditaOriginalContent } = getState();
            const ext = currentFileType === 'ditamap' ? 'ditamap' : 'dita';
            return {
                blob: new Blob([reconstructDita(documentBlocks, ditaOriginalContent || '')], { type: 'application/xml;charset=utf-8' }),
                filename: currentFileName.replace(/\.(dita|ditamap)$/i, '') + '.' + ext,
            };
        }
        if (currentFileType === 'mo') {
            const poContent = reconstructPo(documentBlocks);
            const messages = parsePoForMo(poContent);
            const moArrayBuffer = compileMo(messages);
            return {
                blob: new Blob([moArrayBuffer], { type: 'application/octet-stream' }),
                filename: currentFileName.replace(/\.mo$/i, '') + '.mo',
            };
        }
        if (currentFileType === 'sdlxliff') {
            const { xliffSourceLang, xliffTargetLang, xliffOriginalXml } = getState();
            return {
                blob: new Blob([reconstructSdlXliff(documentBlocks, xliffSourceLang || 'en', xliffTargetLang || '', xliffOriginalXml || '')], { type: 'application/xml;charset=utf-8' }),
                filename: currentFileName.replace(/\.sdlxliff$/i, '') + '.sdlxliff',
            };
        }
        if (currentFileType === 'mxliff') {
            const { xliffSourceLang, xliffTargetLang, xliffOriginalXml } = getState();
            return {
                blob: new Blob([reconstructMxliff(documentBlocks, xliffSourceLang || 'en', xliffTargetLang || '', xliffOriginalXml || '')], { type: 'application/xml;charset=utf-8' }),
                filename: currentFileName.replace(/\.mxliff$/i, '') + '.mxliff',
            };
        }
        if (currentFileType === 'mqxliff') {
            const { xliffSourceLang, xliffTargetLang, xliffOriginalXml } = getState();
            return {
                blob: new Blob([reconstructMqxlf(documentBlocks, xliffSourceLang || 'en', xliffTargetLang || '', xliffOriginalXml || '')], { type: 'application/xml;charset=utf-8' }),
                filename: currentFileName.replace(/\.mqxliff$/i, '') + '.mqxliff',
            };
        }
        if (currentFileType === 'txt') {
            const { txtOriginalContent } = getState();
            return {
                blob: new Blob([reconstructTxt(documentBlocks, txtOriginalContent || '')], { type: 'text/plain;charset=utf-8' }),
                filename: currentFileName.replace(/\.txt$/i, '') + '.txt',
            };
        }
        if (currentFileType === 'pptx') {
            if (!_pptxZip) {
                showMessage(t('no_pptx_to_save'));
                return null;
            }
            const blob = await reconstructPptx(documentBlocks, _pptxZip);
            return {
                blob,
                filename: currentFileName.replace(/\.pptx$/i, '') + '.pptx',
            };
        }
        if (currentFileType === 'docx') {
            const { docxNodeMap, docxOriginalXml, docxHeaderFooterData } = getState();
            if (!docxOriginalXml || !_docxZip) {
                showMessage(t('no_docx_to_save'));
                return null;
            }
            const blob = await reconstructDocx(documentBlocks, docxNodeMap, docxOriginalXml, _docxZip, docxHeaderFooterData);
            return {
                blob,
                filename: currentFileName.replace(/\.docx$/i, '') + '.docx',
            };
        }
        if (currentFileType === 'xlsx') {
            const { xlsxOriginalXml, xlsxInlineData } = getState();
            const columnMode = documentBlocks.some((entry) => entry?.targetCellRef && entry?.sheetPath);
            if (!_xlsxZip || (!xlsxOriginalXml && !columnMode)) {
                showMessage(t('no_xlsx_to_save'));
                return null;
            }
            const blob = await reconstructXlsx(documentBlocks, xlsxOriginalXml, _xlsxZip, xlsxInlineData);
            return {
                blob,
                filename: currentFileName.replace(/\.xlsx$/i, '') + '.xlsx',
            };
        }
        if (currentFileType === 'odt') {
            const { odtOriginalXml } = getState();
            if (!odtOriginalXml || !_odtZip) {
                showMessage(t('no_odt_to_save'));
                return null;
            }
            const blob = await reconstructOdt(documentBlocks, odtOriginalXml, _odtZip);
            return {
                blob,
                filename: currentFileName.replace(/\.odt$/i, '') + '.odt',
            };
        }
        if (currentFileType === 'ods') {
            const { odsOriginalXml } = getState();
            if (!odsOriginalXml || !_odsZip) {
                showMessage(t('no_ods_to_save'));
                return null;
            }
            const blob = await reconstructOds(documentBlocks, odsOriginalXml, _odsZip);
            return {
                blob,
                filename: currentFileName.replace(/\.ods$/i, '') + '.ods',
            };
        }
        if (currentFileType === 'odp') {
            const { odpOriginalXml } = getState();
            if (!odpOriginalXml || !_odpZip) {
                showMessage(t('no_odp_to_save'));
                return null;
            }
            const blob = await reconstructOdp(documentBlocks, odpOriginalXml, _odpZip);
            return {
                blob,
                filename: currentFileName.replace(/\.odp$/i, '') + '.odp',
            };
        }
        if (currentFileType === 'epub') {
            const { epubXhtmlMap, epubFiles } = getState();
            if (!epubXhtmlMap || !_epubZip) {
                showMessage(t('no_epub_to_save'));
                return null;
            }
            const blob = await reconstructEpub(documentBlocks, epubXhtmlMap, _epubZip, epubFiles);
            return {
                blob,
                filename: currentFileName.replace(/\.epub$/i, '') + '.epub',
            };
        }

        showMessage(t('no_translations_to_save'));
        return null;
    } catch (error) {
        await handleAppError(error, ErrorContext.EXPORT);
        return null;
    } finally {
        if (manageOverlay) hideLoadingOverlay();
    }
}

/**
 * Clones a JSZip archive so export reconstruction never mutates the live workspace copy.
 * @param {import('jszip')} zip
 * @returns {Promise<import('jszip')>}
 */
async function cloneZipArchive(zip) {
    const { default: JSZip } = await import('jszip');
    const bytes = await zip.generateAsync({ type: 'arraybuffer' });
    return JSZip.loadAsync(bytes);
}

/**
 * Re-parses raw HTML into fresh `{ htmlNodeMap, doc }` so live `state.htmlDoc` stays untouched.
 * @param {string} rawHtml
 * @returns {{ htmlNodeMap: Array<object>, doc: Document } | null}
 */
function parseFreshHtmlSnapshot(rawHtml) {
    if (!rawHtml) return null;
    const parsed = parseHtmlProject(rawHtml);
    return parsed?.doc ? { htmlNodeMap: parsed.htmlNodeMap, doc: parsed.doc } : null;
}

/**
 * Builds a pseudo-translated test export blob without mutating editor state,
 * `documentBlocks`, `htmlDoc`, Dexie, TM, or any live `JSZip` archive.
 * @param {{ expand?: boolean, brackets?: boolean, manageOverlay?: boolean }} [options]
 * @returns {Promise<{ blob: Blob, filename: string }|null>}
 */
export async function buildPseudoExportBlob({ expand = true, brackets = true, manageOverlay = true } = {}) {
    const { documentBlocks, currentFileType, currentFileName } = getState();
    if (!Array.isArray(documentBlocks) || documentBlocks.length === 0) {
        showMessage(t('no_translations_to_save'));
        return null;
    }

    const profile = getTagProfileForFormat(currentFileType);
    const pseudoBlocks = buildPseudoTranslatedBlocks(documentBlocks, { profile, expand, brackets });
    const pseudoName = (ext) =>
        buildPseudoExportFilename(
            currentFileName.replace(/\.[^./\\]+$/, '') + (ext.startsWith('.') ? ext : `.${ext}`)
        );

    if (manageOverlay) showLoadingOverlay(t('saving_file'));
    try {
        if (currentFileType === 'po') {
            return {
                blob: new Blob([reconstructPo(pseudoBlocks)], { type: 'text/plain;charset=utf-8' }),
                filename: pseudoName('.po')
            };
        }
        if (currentFileType === 'json') {
            return {
                blob: new Blob([reconstructJson(pseudoBlocks)], { type: 'application/json;charset=utf-8' }),
                filename: pseudoName('.json')
            };
        }
        if (currentFileType === 'html') {
            const rawHtml =
                getState('currentRawHtml') ||
                getState('htmlDoc')?.documentElement?.outerHTML ||
                '';
            const fresh = parseFreshHtmlSnapshot(rawHtml);
            if (!fresh) return null;
            return {
                blob: new Blob([reconstructHtml(pseudoBlocks, fresh.htmlNodeMap, fresh.doc)], {
                    type: 'text/html;charset=utf-8'
                }),
                filename: pseudoName('.html')
            };
        }
        if (currentFileType === 'xliff') {
            const { xliffSourceLang, xliffTargetLang, xliffOriginalXml } = getState();
            return {
                blob: new Blob(
                    [reconstructXliff(pseudoBlocks, xliffSourceLang || 'en', xliffTargetLang || '', xliffOriginalXml || '')],
                    { type: 'application/xml;charset=utf-8' }
                ),
                filename: pseudoName('.xliff')
            };
        }
        if (currentFileType === 'xliff2') {
            const { xliffSourceLang, xliffTargetLang, xliffOriginalXml } = getState();
            const ext = /\.xlf$/i.test(currentFileName) ? '.xlf' : '.xliff';
            return {
                blob: new Blob(
                    [reconstructXliff2(pseudoBlocks, xliffSourceLang || 'en', xliffTargetLang || '', xliffOriginalXml || '')],
                    { type: 'application/xml;charset=utf-8' }
                ),
                filename: pseudoName(ext)
            };
        }
        if (currentFileType === 'csv') {
            return {
                blob: new Blob([reconstructCsv(pseudoBlocks, getState('spreadsheetGrid'))], {
                    type: 'text/csv;charset=utf-8'
                }),
                filename: pseudoName('.csv')
            };
        }
        if (currentFileType === 'tsv') {
            return {
                blob: new Blob([reconstructTsv(pseudoBlocks, getState('spreadsheetGrid'))], {
                    type: 'text/tab-separated-values;charset=utf-8'
                }),
                filename: pseudoName('.tsv')
            };
        }
        if (currentFileType === 'android_xml') {
            return {
                blob: new Blob([reconstructAndroidXml(pseudoBlocks, getState('rawSourceContent') || '')], {
                    type: 'application/xml;charset=utf-8'
                }),
                filename: pseudoName('.xml')
            };
        }
        if (currentFileType === 'xcstrings') {
            return {
                blob: new Blob(
                    [reconstructXcstrings(pseudoBlocks, getState('rawSourceContent') || '', getState('xliffTargetLang') || 'es')],
                    { type: 'application/json;charset=utf-8' }
                ),
                filename: pseudoName('.xcstrings')
            };
        }
        if (currentFileType === 'strings') {
            return {
                blob: new Blob([reconstructAppleStrings(pseudoBlocks, getState('rawSourceContent') || '')], {
                    type: 'text/plain;charset=utf-8'
                }),
                filename: pseudoName('.strings')
            };
        }
        if (currentFileType === 'yaml') {
            const ext = /\.yaml$/i.test(currentFileName) ? '.yaml' : '.yml';
            return {
                blob: new Blob([reconstructYaml(pseudoBlocks, getState('rawSourceContent') || '')], {
                    type: 'application/yaml;charset=utf-8'
                }),
                filename: pseudoName(ext)
            };
        }
        if (currentFileType === 'ini') {
            const ext = /\.cfg$/i.test(currentFileName) ? '.cfg' : '.ini';
            return {
                blob: new Blob([reconstructIni(pseudoBlocks, getState('rawSourceContent') || '')], {
                    type: 'text/plain;charset=utf-8'
                }),
                filename: pseudoName(ext)
            };
        }
        if (currentFileType === 'lng') {
            return {
                blob: new Blob([reconstructLng(pseudoBlocks, getState('rawSourceContent') || '')], {
                    type: 'text/plain;charset=utf-8'
                }),
                filename: pseudoName('.lng')
            };
        }
        if (currentFileType === 'toml') {
            return {
                blob: new Blob([reconstructToml(pseudoBlocks, getState('rawSourceContent') || '')], {
                    type: 'text/plain;charset=utf-8'
                }),
                filename: pseudoName('.toml')
            };
        }
        if (currentFileType === 'ftl') {
            return {
                blob: new Blob([reconstructFtl(pseudoBlocks, getState('rawSourceContent') || '')], {
                    type: 'text/plain;charset=utf-8'
                }),
                filename: pseudoName('.ftl')
            };
        }
        if (currentFileType === 'properties') {
            return {
                blob: new Blob([reconstructProperties(pseudoBlocks)], { type: 'text/plain;charset=utf-8' }),
                filename: pseudoName('.properties')
            };
        }
        if (currentFileType === 'resx') {
            return {
                blob: new Blob([reconstructResx(pseudoBlocks)], { type: 'application/xml;charset=utf-8' }),
                filename: pseudoName('.resx')
            };
        }
        if (currentFileType === 'wxl') {
            return {
                blob: new Blob([reconstructWxl(pseudoBlocks)], { type: 'application/xml;charset=utf-8' }),
                filename: pseudoName('.wxl')
            };
        }
        if (currentFileType === 'arb') {
            return {
                blob: new Blob([reconstructArb(pseudoBlocks)], { type: 'application/json;charset=utf-8' }),
                filename: pseudoName('.arb')
            };
        }
        if (currentFileType === 'ts') {
            return {
                blob: new Blob([reconstructQtTs(pseudoBlocks)], { type: 'application/xml;charset=utf-8' }),
                filename: pseudoName('.ts')
            };
        }
        if (currentFileType === 'mqxlz') {
            const { xliffSourceLang, xliffTargetLang, xliffOriginalXml } = getState();
            const buf = await reconstructMqxlfz(pseudoBlocks, xliffSourceLang || 'en', xliffTargetLang || '', xliffOriginalXml || '');
            return {
                blob: new Blob([buf], { type: 'application/octet-stream' }),
                filename: pseudoName('.mqxlz')
            };
        }
        if (currentFileType === 'md') {
            return {
                blob: new Blob([reconstructMd(pseudoBlocks, getState('mdOriginalContent') || '')], {
                    type: 'text/markdown;charset=utf-8'
                }),
                filename: pseudoName('.md')
            };
        }
        if (currentFileType === 'idml') {
            if (_idmlBuffer) {
                const clonedBuf = _idmlBuffer.slice(0);
                const blob = await reconstructIdmlZip(pseudoBlocks, clonedBuf);
                return { blob, filename: pseudoName('.idml') };
            }
            return {
                blob: new Blob([reconstructIdml(pseudoBlocks, getState('idmlOriginalContent') || '')], {
                    type: 'application/xml;charset=utf-8'
                }),
                filename: pseudoName('.idml')
            };
        }
        if (currentFileType === 'dita' || currentFileType === 'ditamap') {
            const ext = currentFileType === 'ditamap' ? '.ditamap' : '.dita';
            return {
                blob: new Blob([reconstructDita(pseudoBlocks, getState('ditaOriginalContent') || '')], {
                    type: 'application/xml;charset=utf-8'
                }),
                filename: pseudoName(ext)
            };
        }
        if (currentFileType === 'mo') {
            const poContent = reconstructPo(pseudoBlocks);
            const messages = parsePoForMo(poContent);
            const moArrayBuffer = compileMo(messages);
            return {
                blob: new Blob([moArrayBuffer], { type: 'application/octet-stream' }),
                filename: pseudoName('.mo')
            };
        }
        if (currentFileType === 'sdlxliff') {
            const { xliffSourceLang, xliffTargetLang, xliffOriginalXml } = getState();
            return {
                blob: new Blob(
                    [reconstructSdlXliff(pseudoBlocks, xliffSourceLang || 'en', xliffTargetLang || '', xliffOriginalXml || '')],
                    { type: 'application/xml;charset=utf-8' }
                ),
                filename: pseudoName('.sdlxliff')
            };
        }
        if (currentFileType === 'mxliff') {
            const { xliffSourceLang, xliffTargetLang, xliffOriginalXml } = getState();
            return {
                blob: new Blob(
                    [reconstructMxliff(pseudoBlocks, xliffSourceLang || 'en', xliffTargetLang || '', xliffOriginalXml || '')],
                    { type: 'application/xml;charset=utf-8' }
                ),
                filename: pseudoName('.mxliff')
            };
        }
        if (currentFileType === 'mqxliff') {
            const { xliffSourceLang, xliffTargetLang, xliffOriginalXml } = getState();
            return {
                blob: new Blob(
                    [reconstructMqxlf(pseudoBlocks, xliffSourceLang || 'en', xliffTargetLang || '', xliffOriginalXml || '')],
                    { type: 'application/xml;charset=utf-8' }
                ),
                filename: pseudoName('.mqxliff')
            };
        }
        if (currentFileType === 'txt') {
            return {
                blob: new Blob([reconstructTxt(pseudoBlocks, getState('txtOriginalContent') || '')], {
                    type: 'text/plain;charset=utf-8'
                }),
                filename: pseudoName('.txt')
            };
        }
        if (currentFileType === 'pptx') {
            if (!_pptxZip) {
                showMessage(t('no_pptx_to_save'));
                return null;
            }
            const clonedZip = await cloneZipArchive(_pptxZip);
            const blob = await reconstructPptx(pseudoBlocks, clonedZip);
            return { blob, filename: pseudoName('.pptx') };
        }
        if (currentFileType === 'docx') {
            const { docxNodeMap, docxOriginalXml, docxHeaderFooterData } = getState();
            if (!docxOriginalXml || !_docxZip) {
                showMessage(t('no_docx_to_save'));
                return null;
            }
            const clonedZip = await cloneZipArchive(_docxZip);
            const blob = await reconstructDocx(pseudoBlocks, docxNodeMap, docxOriginalXml, clonedZip, docxHeaderFooterData);
            return { blob, filename: pseudoName('.docx') };
        }
        if (currentFileType === 'xlsx') {
            const { xlsxOriginalXml, xlsxInlineData } = getState();
            const columnMode = pseudoBlocks.some((entry) => entry?.targetCellRef && entry?.sheetPath);
            if (!_xlsxZip || (!xlsxOriginalXml && !columnMode)) {
                showMessage(t('no_xlsx_to_save'));
                return null;
            }
            const clonedZip = await cloneZipArchive(_xlsxZip);
            const blob = await reconstructXlsx(pseudoBlocks, xlsxOriginalXml, clonedZip, xlsxInlineData);
            return { blob, filename: pseudoName('.xlsx') };
        }
        if (currentFileType === 'odt') {
            const { odtOriginalXml } = getState();
            if (!odtOriginalXml || !_odtZip) {
                showMessage(t('no_odt_to_save'));
                return null;
            }
            const clonedZip = await cloneZipArchive(_odtZip);
            const blob = await reconstructOdt(pseudoBlocks, odtOriginalXml, clonedZip);
            return { blob, filename: pseudoName('.odt') };
        }
        if (currentFileType === 'ods') {
            const { odsOriginalXml } = getState();
            if (!odsOriginalXml || !_odsZip) {
                showMessage(t('no_ods_to_save'));
                return null;
            }
            const clonedZip = await cloneZipArchive(_odsZip);
            const blob = await reconstructOds(pseudoBlocks, odsOriginalXml, clonedZip);
            return { blob, filename: pseudoName('.ods') };
        }
        if (currentFileType === 'odp') {
            const { odpOriginalXml } = getState();
            if (!odpOriginalXml || !_odpZip) {
                showMessage(t('no_odp_to_save'));
                return null;
            }
            const clonedZip = await cloneZipArchive(_odpZip);
            const blob = await reconstructOdp(pseudoBlocks, odpOriginalXml, clonedZip);
            return { blob, filename: pseudoName('.odp') };
        }
        if (currentFileType === 'epub') {
            const { epubXhtmlMap, epubFiles } = getState();
            if (!epubXhtmlMap || !_epubZip) {
                showMessage(t('no_epub_to_save'));
                return null;
            }
            const clonedZip = await cloneZipArchive(_epubZip);
            const freshMap = [];
            for (const item of epubXhtmlMap) {
                const fileEntry = clonedZip.file(item.file);
                if (!fileEntry) continue;
                const rawChapter = await fileEntry.async('string');
                const parsed = parseHtmlProject(rawChapter);
                if (parsed?.doc) {
                    freshMap.push({ file: item.file, htmlNodeMap: parsed.htmlNodeMap, doc: parsed.doc });
                }
            }
            const blob = await reconstructEpub(pseudoBlocks, freshMap, clonedZip, Array.isArray(epubFiles) ? epubFiles.slice() : []);
            return { blob, filename: pseudoName('.epub') };
        }

        showMessage(t('no_translations_to_save'));
        return null;
    } catch (error) {
        await handleAppError(error, ErrorContext.EXPORT);
        return null;
    } finally {
        if (manageOverlay) hideLoadingOverlay();
    }
}

/**
 * Generates and downloads a pseudo-translated test file without altering the active project.
 * @param {{ expand?: boolean, brackets?: boolean }} [options]
 * @returns {Promise<boolean>}
 */
export async function exportPseudoTranslatedFile(options = {}) {
    const result = await buildPseudoExportBlob(options);
    if (!result) return false;
    downloadBlob(result.blob, result.filename);
    return true;
}

/**
 * Prompts the user to select a file and returns its content as ArrayBuffer.
 * @param {string} inputId - The ID of the hidden file input element.
 * @returns {Promise<{content: ArrayBuffer, name: string}>}
 */
export function selectFileBinary(inputId) {
    return new Promise((resolve, reject) => {
        const fileInput = document.getElementById(inputId);
        if (!fileInput) {
            return reject(new Error(`File input with ID "${inputId}" not found.`));
        }

        const changeHandler = async (event) => {
            const file = event.target.files[0];
            if (file) {
                try {
                    const content = await file.arrayBuffer();
                    resolve({ content, name: file.name });
                } catch (error) {
                    reject(new Error(`${t('error_reading_file')} ${error.message}`));
                }
            } else {
                reject(new Error(t('select_file_error')));
            }
            fileInput.removeEventListener('change', changeHandler);
            fileInput.value = '';
        };

        fileInput.addEventListener('change', changeHandler);
        fileInput.click();
    });
}

/** @type {JSZip|null} */
let _docxZip = null;

/** @type {JSZip|null} */
let _pptxZip = null;

/** @type {JSZip|null} */
let _odtZip = null;

/** @type {JSZip|null} */
let _odsZip = null;

/** @type {JSZip|null} */
let _odpZip = null;

/** @type {JSZip|null} */
let _epubZip = null;

/** @type {ArrayBuffer|null} */
let _idmlBuffer = null;

/**
 * Returns the active read-only JSZip handle for Live Preview rendering.
 * Never mutates the archive used for export.
 * @param {string | null | undefined} fileType
 * @returns {JSZip | null}
 */
export function getBinaryZipForPreview(fileType) {
    if (fileType === 'docx') return _docxZip;
    if (fileType === 'pptx') return _pptxZip;
    if (fileType === 'xlsx') return _xlsxZip;
    if (fileType === 'odt') return _odtZip;
    if (fileType === 'ods') return _odsZip;
    if (fileType === 'odp') return _odpZip;
    if (fileType === 'epub') return _epubZip;
    return null;
}

export function resetBinaryFileState() {
    _docxZip = null;
    _pptxZip = null;
    _xlsxZip = null;
    _odtZip = null;
    _odsZip = null;
    _odpZip = null;
    _epubZip = null;
    _idmlBuffer = null;
}

/**
 * Restores module-level ZIP handles and format metadata after loading a .algoloc bundle.
 * @param {string} fileType
 * @param {ArrayBuffer} arrayBuffer
 */
export async function restoreBinaryZipContext(fileType, arrayBuffer) {
    if (fileType === 'docx') {
        const result = await parseDocxContent(arrayBuffer);
        _docxZip = result.zip;
        setState({
            docxNodeMap: result.nodeMap,
            docxOriginalXml: result.originalXml,
            docxHeaderFooterData: result.headerFooterData || {}
        });
    } else if (fileType === 'pptx') {
        const result = await parsePptxContent(arrayBuffer);
        _pptxZip = result.zip;
    } else if (fileType === 'xlsx') {
        const result = await parseXlsxContent(arrayBuffer);
        _xlsxZip = result.zip;
        setState({
            xlsxOriginalXml: result.originalXml,
            xlsxInlineData: result.inlineData || {}
        });
    } else if (fileType === 'odt') {
        const result = await parseOdtContent(arrayBuffer);
        _odtZip = result.zip;
        setState({ odtOriginalXml: result.originalXml });
    } else if (fileType === 'ods') {
        const result = await parseOdsContent(arrayBuffer);
        _odsZip = result.zip;
        setState({ odsOriginalXml: result.originalXml });
    } else if (fileType === 'odp') {
        const result = await parseOdpContent(arrayBuffer);
        _odpZip = result.zip;
        setState({ odpOriginalXml: result.originalXml });
    } else if (fileType === 'epub') {
        const result = await parseEpubContent(arrayBuffer);
        _epubZip = result.zip;
        setState({
            epubXhtmlMap: result.xhtmlMap,
            epubFiles: result.files
        });
    } else if (fileType === 'mqxlz') {
        const result = await parseMqxlfzContent(arrayBuffer);
        setState({
            xliffSourceLang: result.sourceLang,
            xliffTargetLang: result.targetLang
        });
    } else if (fileType === 'idml') {
        const bytes = new Uint8Array(arrayBuffer);
        if (bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4B) {
            _idmlBuffer = arrayBuffer;
        }
    }
}

/**
 * Reopens a Dexie working copy (segments + snapshot + original bytes).
 * @param {number} projectId
 * @returns {Promise<boolean>}
 */
export async function hydrateStoredProject(projectId) {
    const id = Number(projectId);
    if (!Number.isFinite(id)) return false;

    const project = await getDb().projects.get(id);
    if (!isResumableProject(project)) return false;

    resetBinaryFileState();
    resetProjectState();

    const blocks = project.documentBlocks;
    setState({
        currentProjectId: id,
        documentBlocks: Array.isArray(blocks) ? blocks : [],
        currentFileName: project.fileName || project.name || 'translations',
        currentFileType: project.format || null
    });
    applyFormatState(project.formatState || {});

    const pack = project.sourcePackage;
    if (pack && typeof pack.arrayBuffer === 'function' && project.format) {
        try {
            const buffer = await pack.arrayBuffer();
            await restoreBinaryZipContext(project.format, buffer);
        } catch {
            /* Text formats and some CAT files resume from the snapshot alone. */
        }
    }

    await syncDocumentBlocksFromDexie(id);
    await getDb().projects.update(id, { lastModified: Date.now() });
    await onEditorProjectReady();
    return true;
}

export async function loadDocxFile() {
    const priorProjectId = getState('currentProjectId');
    showLoadingOverlay(t('loading_file'));
    let loadCommitted = false;
    try {
        const fileData = await selectFileBinary('docxSourceFile');
        const result = await parseDocxContent(fileData.content);
        _docxZip = result.zip;

        setState({
            documentBlocks: prepareLoadedEntries(result.entries),
            currentFileType: 'docx',
            currentFileName: fileData.name,
            docxNodeMap: result.nodeMap,
            docxOriginalXml: result.originalXml,
            docxHeaderFooterData: result.headerFooterData || {},
            xliffSourceLang: '',
            xliffTargetLang: ''
        });

        const projectId = await finalizeDocumentLoad();
        loadCommitted = Boolean(projectId);
        if (!projectId) {
            await recoverFailedFileLoad(priorProjectId);
            showMessage(t('error_empty_file'));
        }
    } catch (error) {
        await recoverFailedFileLoad(loadCommitted ? null : priorProjectId);
        await handleAppError(error, ErrorContext.LOAD);
    } finally {
        hideLoadingOverlay();
    }
}

export async function saveDocxFile() {
    const { documentBlocks, docxNodeMap, docxOriginalXml, docxHeaderFooterData, currentFileName } = getState();
    if (documentBlocks.length === 0 || !docxOriginalXml || !_docxZip) {
        showMessage(t('no_docx_to_save'));
        return;
    }

    showLoadingOverlay(t('saving_file'));
    try {
        const blob = await reconstructDocx(documentBlocks, docxNodeMap, docxOriginalXml, _docxZip, docxHeaderFooterData);
        const targetName = currentFileName.replace(/\.docx$/i, '') + '.docx';
        downloadBlob(blob, targetName);
    } catch (error) {
        showMessage(t('error_saving_docx') + error.message);
    } finally {
        hideLoadingOverlay();
    }
}

/** @type {JSZip|null} */
let _xlsxZip = null;

export async function loadXlsxFile() {
    const priorProjectId = getState('currentProjectId');
    showLoadingOverlay(t('loading_file'));
    let loadCommitted = false;
    try {
        const fileData = await selectFileBinary('xlsxSourceFile');
        const result = await prepareXlsxBuffer(fileData.content);
        if (!result) {
            await recoverFailedFileLoad(priorProjectId);
            return;
        }
        _xlsxZip = result.zip;

        setState({
            documentBlocks: prepareLoadedEntries(result.entries),
            currentFileType: 'xlsx',
            currentFileName: fileData.name,
            xlsxOriginalXml: result.originalXml,
            xlsxInlineData: result.inlineData || {},
            spreadsheetGrid: null,
            xliffSourceLang: '',
            xliffTargetLang: ''
        });

        const projectId = await finalizeDocumentLoad();
        loadCommitted = Boolean(projectId);
        if (!projectId) {
            await recoverFailedFileLoad(priorProjectId);
            showMessage(t('error_empty_file'));
        }
    } catch (error) {
        await recoverFailedFileLoad(loadCommitted ? null : priorProjectId);
        await handleAppError(error, ErrorContext.LOAD);
    } finally {
        hideLoadingOverlay();
    }
}

export async function saveXlsxFile() {
    const { documentBlocks, xlsxOriginalXml, xlsxInlineData, currentFileName } = getState();
    const columnMode = documentBlocks.some((entry) => entry?.targetCellRef && entry?.sheetPath);
    if (documentBlocks.length === 0 || !_xlsxZip || (!xlsxOriginalXml && !columnMode)) {
        showMessage(t('no_xlsx_to_save'));
        return;
    }

    showLoadingOverlay(t('saving_file'));
    try {
        const blob = await reconstructXlsx(documentBlocks, xlsxOriginalXml, _xlsxZip, xlsxInlineData);
        const targetName = currentFileName.replace(/\.xlsx$/i, '') + '.xlsx';
        downloadBlob(blob, targetName);
    } catch (error) {
        showMessage(t('error_saving_xlsx') + error.message);
    } finally {
        hideLoadingOverlay();
    }
}

// --- PROJECT (.algoloc) MANAGEMENT ---

export async function executeSaveProject(filename) {
    const { saveAlgolocProject } = await import('../ui/export.js');
    await saveAlgolocProject(filename);
}

export async function openProject(file) {
    if (!(await confirmReplaceOpenProject())) return;
    setPendingSourceBlob(file);
    await flashDropZoneAccept();
    const { loadAlgolocProject } = await import('../ui/export.js');
    await loadAlgolocProject(file);
}

// --- HELPER: MO CONVERTER ---

export function convertAndDownloadMo() {
    const { documentBlocks, currentFileName } = getState();
    try {
        const poContent = reconstructPo(documentBlocks);
        // Simple internal parser strictly for MO generation
        const messages = parsePoForMo(poContent);
        const moArrayBuffer = compileMo(messages);

        const blob = new Blob([moArrayBuffer], { type: 'application/octet-stream' });
        downloadBlob(blob, currentFileName.replace(/\.po$/, '.mo'));
    } catch (error) {
        showMessage(t('mo_conversion_error'));
        console.error(error);
    }
}

function parsePoForMo(poText) {
    const lines = poText.split('\n');
    const messages = [];
    let currentMsg = {};
    let state = '';
    const unescapeMap = { n: '\n', t: '\t', r: '\r', '"': '"', '\\': '\\' };
    const unescape = (str) => str.replace(/\\([ntr"\\])/g, (_, ch) => unescapeMap[ch] ?? ch);

    for (const line of lines) {
        const trimmedLine = line.trim();
        if (trimmedLine.startsWith('#')) continue;

        if (trimmedLine.length === 0) {
            if (currentMsg.msgid !== undefined) messages.push(currentMsg);
            currentMsg = {}; state = ''; continue;
        }

        if (trimmedLine.startsWith('msgctxt')) {
            state = 'msgctxt'; currentMsg.msgctxt = unescape(trimmedLine.substring(7).trim().slice(1, -1));
        } else if (trimmedLine.startsWith('msgid_plural')) {
            state = 'msgid_plural'; currentMsg.msgid_plural = unescape(trimmedLine.substring(12).trim().slice(1, -1));
        } else if (trimmedLine.startsWith('msgid')) {
            state = 'msgid'; currentMsg.msgid = unescape(trimmedLine.substring(5).trim().slice(1, -1));
        } else if (trimmedLine.startsWith('msgstr[')) {
            const match = trimmedLine.match(/msgstr\[(\d+)\]/);
            state = `msgstr[${match[1]}]`;
            if (!currentMsg.msgstr) currentMsg.msgstr = [];
            currentMsg.msgstr[parseInt(match[1], 10)] = unescape(trimmedLine.substring(match[0].length).trim().slice(1, -1));
        } else if (trimmedLine.startsWith('msgstr')) {
            state = 'msgstr'; currentMsg.msgstr = [unescape(trimmedLine.substring(6).trim().slice(1, -1))];
        } else if (trimmedLine.startsWith('"')) {
            const str = unescape(trimmedLine.slice(1, -1));
            if (state === 'msgid') currentMsg.msgid += str;
            else if (state === 'msgid_plural') currentMsg.msgid_plural += str;
            else if (state === 'msgctxt') currentMsg.msgctxt += str;
            else if (state === 'msgstr') currentMsg.msgstr[0] += str;
            else if (state.startsWith('msgstr[')) {
                const match = state.match(/msgstr\[(\d+)\]/);
                const index = parseInt(match[1], 10);
                if(!currentMsg.msgstr[index]) currentMsg.msgstr[index] = '';
                currentMsg.msgstr[index] += str;
            }
        }
    }
    if (currentMsg.msgid !== undefined) messages.push(currentMsg);
    return messages;
}

function compileMo(messages) {
    const textEncoder = new TextEncoder();
    const MAGIC = 0x950412de;
    const REVISION = 0;

    let header = messages.find(m => m.msgid === '');
    if (header && header.msgstr && header.msgstr[0]) {
        if(!header.msgstr[0].includes('Content-Type')) {
            header.msgstr[0] += '\nContent-Type: text/plain; charset=UTF-8\n';
        }
    } else {
        header = { msgid: "", msgstr: ["Content-Type: text/plain; charset=UTF-8\n"] };
    }

    const translations = messages.filter(m => m.msgid !== '');
    const compareBytes = (a, b) => {
        const len = Math.min(a.length, b.length);
        for (let i = 0; i < len; i++) {
            if (a[i] !== b[i]) return a[i] - b[i];
        }
        return a.length - b.length;
    };
    const encodedPairs = translations.map(msg => {
        const originalStr = msg.msgid_plural
            ? ((msg.msgctxt ? msg.msgctxt + '\u0004' : '') + msg.msgid + '\u0000' + msg.msgid_plural)
            : ((msg.msgctxt ? msg.msgctxt + '\u0004' : '') + msg.msgid);
        const translationStr = (msg.msgstr || []).join('\u0000');
        return {
            original: textEncoder.encode(originalStr),
            translation: textEncoder.encode(translationStr)
        };
    });
    encodedPairs.sort((a, b) => compareBytes(a.original, b.original));

    const stringCount = encodedPairs.length + 1;
    const headerSize = 28;
    const originalsTableOffset = headerSize;
    const translationsTableOffset = headerSize + (stringCount * 8);

    const stringData = [
        {
            original: textEncoder.encode(""),
            translation: textEncoder.encode(header.msgstr[0]),
        },
        ...encodedPairs
    ];
    let currentOffset = translationsTableOffset + (stringCount * 8);

    const originalsTable = [];
    const translationsTable = [];

    stringData.forEach(data => {
        originalsTable.push({ length: data.original.length, offset: currentOffset });
        currentOffset += data.original.length + 1;
    });
    stringData.forEach(data => {
        translationsTable.push({ length: data.translation.length, offset: currentOffset });
        currentOffset += data.translation.length + 1;
    });

    const buffer = new ArrayBuffer(currentOffset);
    const view = new DataView(buffer);
    let byteOffset = 0;

    view.setUint32(byteOffset, MAGIC, true); byteOffset += 4;
    view.setUint32(byteOffset, REVISION, true); byteOffset += 4;
    view.setUint32(byteOffset, stringCount, true); byteOffset += 4;
    view.setUint32(byteOffset, originalsTableOffset, true); byteOffset += 4;
    view.setUint32(byteOffset, translationsTableOffset, true); byteOffset += 4;
    view.setUint32(byteOffset, 0, true); byteOffset += 4;
    view.setUint32(byteOffset, 0, true); byteOffset += 4;

    originalsTable.forEach(entry => {
        view.setUint32(byteOffset, entry.length, true); byteOffset += 4;
        view.setUint32(byteOffset, entry.offset, true); byteOffset += 4;
    });
    translationsTable.forEach(entry => {
        view.setUint32(byteOffset, entry.length, true); byteOffset += 4;
        view.setUint32(byteOffset, entry.offset, true); byteOffset += 4;
    });

    stringData.forEach(data => {
        new Uint8Array(buffer, byteOffset).set(data.original);
        byteOffset += data.original.length + 1;
    });
    stringData.forEach(data => {
        new Uint8Array(buffer, byteOffset).set(data.translation);
        byteOffset += data.translation.length + 1;
    });

    return buffer;
}

/**
 * Utility to trigger a file download from a Blob.
 * @param {Blob} blob
 * @param {string} filename
 */
export function downloadBlob(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
}