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
import {
    commitLoadedDocument,
    persistSegmentFieldsFromDocumentBlocks,
    setPendingSourceBlob,
    saveProjectWorkingCopy,
    isResumableProject,
    syncDocumentBlocksFromDexie,
    persistNewMultiFileProject,
    appendFilesToProject,
    fetchProjectFiles,
    fetchProjectFile,
    refreshProjectFilesState,
    hasTranslatableBlocks
} from './projectStore.js';
import { getFileRelativePath } from './projectFileUtils.js';
import { applyFormatState } from './formatState.js';
import { getDb } from './db.js';
import { isAiJobLocked } from './ai/aiJobState.js';
import { getAiJobLockState } from './ai/aiJobLockStore.js';
import { setInlineNotice } from '../ui/inlineNotice.js';
import { importTmxContent } from './tmStore.js';
import { importTbxContent } from './glossaryStore.js';
import { isTmImportFile } from './resourceImport.js';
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
 * @param {{ signal?: AbortSignal, onProgress?: (info: { phase: string, current: number, total: number }) => void, fileName?: string }} [options]
 * @returns {Promise<{ entries: Array<object>, zip: import('jszip'), originalXml: string, inlineData: object } | null>}
 */
async function prepareXlsxBuffer(arrayBuffer, options = {}) {
    const grid = await readXlsxColumnGrid(arrayBuffer, options);
    if (grid.needsSetup) {
        const choice = await chooseSpreadsheetColumns(grid.previewRows, {
            sheetCount: grid.sheetCount,
            sheets: grid.sheets,
            fileName: options.fileName || ''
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
 * @param {{ fileName?: string }} [options]
 * @returns {Promise<{ entries: Array<object>, zip: import('jszip'), originalXml: string } | null>}
 */
async function prepareOdsBuffer(arrayBuffer, options = {}) {
    const grid = await readOdsColumnGrid(arrayBuffer);
    if (grid.needsSetup) {
        const choice = await chooseSpreadsheetColumns(grid.previewRows, {
            sheetCount: grid.sheetCount,
            sheets: grid.sheets,
            fileName: options.fileName || ''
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

export function detectFileType(filename) {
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

/**
 * Parses one supported source File into an isolated artifact without mutating global editor state
 * or module-level binary ZIP handles. Returns null when cancelled or empty/invalid.
 * @param {File} file
 * @param {{
 *   signal?: AbortSignal,
 *   onProgress?: (info: { phase: string, current: number, total: number }) => void,
 *   showFileNameInDialog?: boolean
 * }} [options]
 */
export async function parseFileToArtifact(file, options = {}) {
    const { signal, onProgress, showFileNameInDialog = false } = options || {};
    const type = detectFileType(file?.name || '');
    if (!type || type === 'algoloc') return null;

    const dialogFileName = showFileNameInDialog ? (file.name || '') : '';
    const relativePath = getFileRelativePath(file);
    /** @type {object} */
    const formatState = {};
    /** @type {object} */
    const runtime = {};
    let documentBlocks = [];
    let format = type;
    let detectedSourceLang = '';
    let detectedTargetLang = '';

    const isTextType = (
        type === 'po' || type === 'json' || type === 'html' || type === 'xliff' ||
        type === 'csv' || type === 'tsv' || type === 'properties' || type === 'resx' ||
        type === 'wxl' || type === 'arb' || type === 'ts' || type === 'android_xml' ||
        type === 'xcstrings' || type === 'strings' || type === 'yaml' || type === 'ini' ||
        type === 'lng' || type === 'toml' || type === 'ftl' || type === 'sdlxliff' ||
        type === 'mxliff' || type === 'mqxliff' || type === 'md' || type === 'idml' ||
        type === 'dita' || type === 'ditamap' || type === 'txt'
    );

    if (isTextType) {
        if (type === 'idml') {
            const ab = await file.arrayBuffer();
            const bytes = new Uint8Array(ab);
            const isZip = bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4B;
            if (isZip) {
                documentBlocks = prepareLoadedEntries(await parseIdmlContent(ab));
                runtime.idmlBuffer = ab;
            } else {
                const text = new TextDecoder('utf-8').decode(bytes);
                documentBlocks = prepareLoadedEntries(parseIdmlContent(text));
                formatState.idmlOriginalContent = text;
            }
        } else {
            const content = await file.text();
            if (type === 'po') {
                documentBlocks = prepareLoadedEntries(parsePoContent(content));
            } else if (type === 'json') {
                documentBlocks = prepareLoadedEntries(parseJsonProject(content));
            } else if (type === 'html') {
                const { entries, htmlNodeMap, doc } = parseHtmlProject(content);
                prepareLoadedEntries(entries);
                documentBlocks = entries;
                formatState.currentRawHtml = content;
                runtime.htmlNodeMap = htmlNodeMap;
                runtime.htmlDoc = doc;
            } else if (type === 'xliff') {
                if (isXliff2Content(content)) {
                    format = 'xliff2';
                    const result = content.length > CHUNKED_XML_BYTES
                        ? await parseXliff2ContentAsync(content, { signal, onProgress })
                        : parseXliff2Content(content);
                    await prepareLoadedEntriesAsync(result.entries, { sourceLang: result.sourceLang, targetLang: result.targetLang }, { signal, onProgress });
                    documentBlocks = result.entries;
                    detectedSourceLang = result.sourceLang || '';
                    detectedTargetLang = result.targetLang || '';
                    formatState.xliffSourceLang = detectedSourceLang;
                    formatState.xliffTargetLang = detectedTargetLang;
                    formatState.xliffOriginalXml = result.originalXml || content;
                } else {
                    const result = content.length > CHUNKED_XML_BYTES
                        ? await parseXliffBaseAsync(content, { signal, onProgress })
                        : parseXliffContent(content);
                    await prepareLoadedEntriesAsync(result.entries, { sourceLang: result.sourceLang, targetLang: result.targetLang }, { signal, onProgress });
                    documentBlocks = result.entries;
                    detectedSourceLang = result.sourceLang || '';
                    detectedTargetLang = result.targetLang || '';
                    formatState.xliffSourceLang = detectedSourceLang;
                    formatState.xliffTargetLang = detectedTargetLang;
                    formatState.xliffOriginalXml = result.originalXml || content;
                }
            } else if (type === 'tsv') {
                const grid = parseTsvGrid(content);
                if (needsColumnSetup(grid.rows)) {
                    const choice = await chooseSpreadsheetColumns(grid.rows, { sheetCount: 1, fileName: dialogFileName });
                    if (!choice) return null;
                    documentBlocks = prepareLoadedEntries(buildColumnEntries(grid.rows, choice));
                    formatState.spreadsheetGrid = {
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
                    documentBlocks = prepareLoadedEntries(parseTsvContent(content));
                }
            } else if (type === 'android_xml') {
                if (!isAndroidResourcesXml(content)) {
                    if (!showFileNameInDialog) showMessage(t('xml_not_android_resources'));
                    return null;
                }
                documentBlocks = prepareLoadedEntries(parseAndroidXmlContent(content));
                formatState.rawSourceContent = content;
            } else if (type === 'xcstrings') {
                documentBlocks = prepareLoadedEntries(parseXcstringsContent(content));
                formatState.rawSourceContent = content;
            } else if (type === 'strings') {
                documentBlocks = prepareLoadedEntries(parseAppleStringsContent(content));
                formatState.rawSourceContent = content;
            } else if (type === 'yaml') {
                documentBlocks = prepareLoadedEntries(parseYamlContent(content));
                formatState.rawSourceContent = content;
            } else if (type === 'ini') {
                documentBlocks = prepareLoadedEntries(parseIniContent(content));
                formatState.rawSourceContent = content;
            } else if (type === 'lng') {
                documentBlocks = prepareLoadedEntries(parseLngContent(content));
                formatState.rawSourceContent = content;
            } else if (type === 'toml') {
                documentBlocks = prepareLoadedEntries(parseTomlContent(content));
                formatState.rawSourceContent = content;
            } else if (type === 'ftl') {
                documentBlocks = prepareLoadedEntries(parseFtlContent(content));
                formatState.rawSourceContent = content;
            } else if (type === 'csv') {
                const grid = parseCsvGrid(content);
                if (needsColumnSetup(grid.rows)) {
                    const choice = await chooseSpreadsheetColumns(grid.rows, { sheetCount: 1, fileName: dialogFileName });
                    if (!choice) return null;
                    documentBlocks = prepareLoadedEntries(buildColumnEntries(grid.rows, choice));
                    formatState.spreadsheetGrid = {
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
                    documentBlocks = prepareLoadedEntries(parseCsvContent(content));
                }
            } else if (type === 'properties') {
                documentBlocks = prepareLoadedEntries(parsePropertiesContent(content));
            } else if (type === 'resx') {
                documentBlocks = prepareLoadedEntries(parseResxContent(content));
            } else if (type === 'wxl') {
                documentBlocks = prepareLoadedEntries(parseWxlContent(content));
            } else if (type === 'arb') {
                documentBlocks = prepareLoadedEntries(parseArbContent(content));
            } else if (type === 'ts') {
                if (!isQtTranslationSource(content)) {
                    if (!showFileNameInDialog) showMessage(t('ts_not_qt_linguist'));
                    return null;
                }
                documentBlocks = prepareLoadedEntries(parseQtTsContent(content));
            } else if (type === 'sdlxliff') {
                const result = content.length > CHUNKED_XML_BYTES
                    ? await parseXliffBaseAsync(content, { signal, onProgress })
                    : parseSdlXliffContent(content);
                await prepareLoadedEntriesAsync(result.entries, { sourceLang: result.sourceLang, targetLang: result.targetLang }, { signal, onProgress });
                documentBlocks = result.entries;
                detectedSourceLang = result.sourceLang || '';
                detectedTargetLang = result.targetLang || '';
                formatState.xliffSourceLang = detectedSourceLang;
                formatState.xliffTargetLang = detectedTargetLang;
                formatState.xliffOriginalXml = result.originalXml || content;
            } else if (type === 'mxliff') {
                const result = content.length > CHUNKED_XML_BYTES
                    ? await parseXliffBaseAsync(content, { signal, onProgress })
                    : parseMxliffContent(content);
                await prepareLoadedEntriesAsync(result.entries, { sourceLang: result.sourceLang, targetLang: result.targetLang }, { signal, onProgress });
                documentBlocks = result.entries;
                detectedSourceLang = result.sourceLang || '';
                detectedTargetLang = result.targetLang || '';
                formatState.xliffSourceLang = detectedSourceLang;
                formatState.xliffTargetLang = detectedTargetLang;
                formatState.xliffOriginalXml = result.originalXml || content;
            } else if (type === 'mqxliff') {
                const result = content.length > CHUNKED_XML_BYTES
                    ? await parseXliffBaseAsync(content, { signal, onProgress })
                    : parseMqxlfContent(content);
                await prepareLoadedEntriesAsync(result.entries, { sourceLang: result.sourceLang, targetLang: result.targetLang }, { signal, onProgress });
                documentBlocks = result.entries;
                detectedSourceLang = result.sourceLang || '';
                detectedTargetLang = result.targetLang || '';
                formatState.xliffSourceLang = detectedSourceLang;
                formatState.xliffTargetLang = detectedTargetLang;
                formatState.xliffOriginalXml = result.originalXml || content;
            } else if (type === 'md') {
                documentBlocks = prepareLoadedEntries(parseMdContent(content));
                formatState.mdOriginalContent = content;
            } else if (type === 'dita') {
                documentBlocks = prepareLoadedEntries(parseDitaContent(content));
                formatState.ditaOriginalContent = content;
            } else if (type === 'ditamap') {
                documentBlocks = prepareLoadedEntries(parseDitamapContent(content));
                formatState.ditaOriginalContent = content;
            } else if (type === 'txt') {
                documentBlocks = prepareLoadedEntries(parseTxtContent(content));
                formatState.txtOriginalContent = content;
            }
        }
    } else {
        const ab = await file.arrayBuffer();
        if (type === 'mo') {
            documentBlocks = prepareLoadedEntries(parseMoContent(ab));
        } else if (type === 'mqxlz') {
            const result = await parseMqxlfzContent(ab);
            prepareLoadedEntries(result.entries, { sourceLang: result.sourceLang, targetLang: result.targetLang });
            documentBlocks = result.entries;
            detectedSourceLang = result.sourceLang || '';
            detectedTargetLang = result.targetLang || '';
            formatState.xliffSourceLang = detectedSourceLang;
            formatState.xliffTargetLang = detectedTargetLang;
            formatState.xliffOriginalXml = result.originalXml || '';
        } else if (type === 'epub') {
            const result = await parseEpubContent(ab);
            runtime.epubZip = result.zip;
            runtime.epubXhtmlMap = result.xhtmlMap;
            prepareLoadedEntries(result.entries);
            documentBlocks = result.entries;
            formatState.epubFiles = result.files;
        } else if (type === 'docx') {
            const result = await parseDocxContent(ab);
            runtime.docxZip = result.zip;
            prepareLoadedEntries(result.entries);
            documentBlocks = result.entries;
            formatState.docxNodeMap = result.nodeMap;
            formatState.docxOriginalXml = result.originalXml;
            formatState.docxHeaderFooterData = result.headerFooterData || {};
        } else if (type === 'pptx') {
            const result = await parsePptxContent(ab);
            runtime.pptxZip = result.zip;
            prepareLoadedEntries(result.entries);
            documentBlocks = result.entries;
        } else if (type === 'xlsx') {
            const result = await prepareXlsxBuffer(ab, { signal, onProgress, fileName: dialogFileName });
            if (!result) return null;
            runtime.xlsxZip = result.zip;
            await prepareLoadedEntriesAsync(result.entries, {}, { signal, onProgress });
            documentBlocks = result.entries;
            formatState.xlsxOriginalXml = result.originalXml;
            formatState.xlsxInlineData = result.inlineData || {};
        } else if (type === 'odt') {
            const result = await parseOdtContent(ab);
            runtime.odtZip = result.zip;
            prepareLoadedEntries(result.entries);
            documentBlocks = result.entries;
            formatState.odtOriginalXml = result.originalXml;
        } else if (type === 'ods') {
            const result = await prepareOdsBuffer(ab, { fileName: dialogFileName });
            if (!result) return null;
            runtime.odsZip = result.zip;
            prepareLoadedEntries(result.entries);
            documentBlocks = result.entries;
            formatState.odsOriginalXml = result.originalXml;
        } else if (type === 'odp') {
            const result = await parseOdpContent(ab);
            runtime.odpZip = result.zip;
            prepareLoadedEntries(result.entries);
            documentBlocks = result.entries;
            formatState.odpOriginalXml = result.originalXml;
        }
    }

    if (!hasTranslatableBlocks(documentBlocks)) {
        return null;
    }

    return {
        fileName: file.name,
        relativePath,
        format,
        documentBlocks,
        formatState,
        sourcePackage: file,
        runtime,
        detectedSourceLang,
        detectedTargetLang
    };
}

function applyArtifactToActiveState(artifact) {
    resetBinaryFileState();
    const rt = artifact?.runtime || {};
    if (rt.docxZip) _docxZip = rt.docxZip;
    if (rt.pptxZip) _pptxZip = rt.pptxZip;
    if (rt.xlsxZip) _xlsxZip = rt.xlsxZip;
    if (rt.odtZip) _odtZip = rt.odtZip;
    if (rt.odsZip) _odsZip = rt.odsZip;
    if (rt.odpZip) _odpZip = rt.odpZip;
    if (rt.epubZip) _epubZip = rt.epubZip;
    if (rt.idmlBuffer) _idmlBuffer = rt.idmlBuffer;

    setState({
        documentBlocks: artifact.documentBlocks,
        currentFileType: artifact.format || '',
        currentFileName: artifact.fileName || 'translations',
        currentRawHtml: '',
        htmlNodeMap: [],
        htmlDoc: null,
        epubXhtmlMap: [],
        epubFiles: [],
        docxNodeMap: [],
        docxOriginalXml: '',
        docxHeaderFooterData: {},
        xlsxOriginalXml: '',
        xlsxInlineData: {},
        odtOriginalXml: '',
        odsOriginalXml: '',
        odpOriginalXml: '',
        mdOriginalContent: '',
        idmlOriginalContent: '',
        ditaOriginalContent: '',
        txtOriginalContent: '',
        spreadsheetGrid: null,
        xliffSourceLang: '',
        xliffTargetLang: '',
        xliffOriginalXml: '',
        rawSourceContent: ''
    });

    applyFormatState(artifact.formatState || {});

    if (rt.htmlNodeMap && rt.htmlDoc) {
        setState({ htmlNodeMap: rt.htmlNodeMap, htmlDoc: rt.htmlDoc });
    }
    if (rt.epubXhtmlMap) {
        setState({ epubXhtmlMap: rt.epubXhtmlMap });
    }
}

function showMultiFileInlineNotice({ addedCount = 0, importedTmCount = 0, importedGlossaryCount = 0, skippedNames = [] }) {
    const parts = [];
    if (addedCount > 0) {
        parts.push(tp('multifile_notice_added', addedCount, { count: addedCount }));
    }
    if (importedTmCount > 0) {
        parts.push(tp('multifile_notice_imported_tm', importedTmCount, { count: importedTmCount }));
    }
    if (importedGlossaryCount > 0) {
        parts.push(tp('multifile_notice_imported_glossary', importedGlossaryCount, { count: importedGlossaryCount }));
    }
    if (skippedNames.length > 0) {
        const preview = skippedNames.slice(0, 3).join(', ');
        const extra = skippedNames.length > 3 ? ` (+${skippedNames.length - 3})` : '';
        parts.push(tp('multifile_notice_skipped', skippedNames.length, { count: skippedNames.length, files: `${preview}${extra}` }));
    }
    if (!parts.length) return;
    const tone = skippedNames.length > 0 ? 'error' : 'info';
    setInlineNotice(document.getElementById('editor-header-area'), parts.join(' '), {
        tone,
        dismissible: true
    });
}

async function autoImportSidecarResources(tmxFiles = [], tbxFiles = []) {
    let importedTmCount = 0;
    let importedGlossaryCount = 0;
    for (const file of tmxFiles) {
        try {
            const content = await file.text();
            const res = await importTmxContent(content, { origin: 'Main' });
            importedTmCount += Number(res?.imported ?? res?.added ?? res?.count ?? 0);
        } catch (err) {
            console.warn('[AlgoLoc:autoImportTmx]', file?.name, err);
        }
    }
    for (const file of tbxFiles) {
        try {
            const content = await file.text();
            const res = await importTbxContent(content, { origin: 'Main' });
            importedGlossaryCount += Number(res?.imported ?? res?.added ?? res?.count ?? 0);
        } catch (err) {
            console.warn('[AlgoLoc:autoImportTbx]', file?.name, err);
        }
    }
    return { importedTmCount, importedGlossaryCount };
}

/**
 * Loads one or more files into a new AlgoLoc project (single or multi-file).
 * @param {File[]|FileList} fileList
 * @param {{ extraTmxFiles?: File[], extraTbxFiles?: File[], skippedNames?: string[] }} [extras]
 */
export async function loadFiles(fileList, extras = {}) {
    const incoming = [...(fileList || [])].filter(Boolean);
    if (!incoming.length) return;
    try {
        const { isCurrentAiJobLocked } = await import('./ai/aiJobLockStore.js');
        if (isCurrentAiJobLocked()) {
            const { pausePretranslateJob } = await import('./ai/aiJobRunner.js');
            pausePretranslateJob();
        }
    } catch {
        /* ignore optional lock check */
    }

    const extraTmxFiles = Array.isArray(extras.extraTmxFiles) ? extras.extraTmxFiles : [];
    const extraTbxFiles = Array.isArray(extras.extraTbxFiles) ? extras.extraTbxFiles : [];
    const skippedNames = Array.isArray(extras.skippedNames) ? [...extras.skippedNames] : [];

    if (incoming.length === 1 && !extraTmxFiles.length && !extraTbxFiles.length) {
        const single = incoming[0];
        const type = detectFileType(single.name);
        if (!type) {
            if (String(single?.name || '').toLowerCase().endsWith('.zip')) {
                try {
                    if (await isValidAlgolocZipBytes(await single.arrayBuffer())) {
                        await openProject(single);
                        return;
                    }
                } catch {
                    /* fall through */
                }
            }
            notifyUnsupportedSourceFile(single.name);
            return;
        }
        if (type === 'algoloc') {
            await openProject(single);
            return;
        }
    }

    const translatableFiles = [];
    for (const file of incoming) {
        const type = detectFileType(file.name);
        if (type && type !== 'algoloc') {
            translatableFiles.push(file);
        } else {
            skippedNames.push(file.name);
        }
    }

    if (!translatableFiles.length) {
        notifyUnsupportedSourceFile(skippedNames[0] || incoming[0]?.name || '');
        return;
    }

    if (!(await confirmReplaceOpenProject())) return;

    const loadGen = ++activeLoadGen;
    const abortController = new AbortController();
    const { signal } = abortController;
    activeCancelHandler = () => abortController.abort();

    const isBatch = translatableFiles.length > 1;
    let currentFileIdx = 0;
    const onProgress = (info) => {
        if (loadGen !== activeLoadGen || signal.aborted) return;
        const heading = isBatch ? t('loading_files_batch', { current: currentFileIdx + 1, total: translatableFiles.length }) : t('loading_file');
        if (info.phase === 'sheet') {
            updateLoadingOverlay(heading, t('loading_reading_sheet', { current: info.current, total: info.total }));
        } else if (info.phase === 'parse') {
            updateLoadingOverlay(heading, t('loading_parsing_units', { current: info.current.toLocaleString(), total: info.total.toLocaleString() }));
        } else if (info.phase === 'segment') {
            updateLoadingOverlay(heading, t('loading_preparing_segments', { current: info.current.toLocaleString(), total: info.total.toLocaleString() }));
        } else if (info.phase === 'save') {
            updateLoadingOverlay(heading, t('loading_saving_segments', { current: info.current.toLocaleString(), total: info.total.toLocaleString() }));
        }
    };

    const priorProjectId = getState('currentProjectId');
    await flashDropZoneAccept();

    showLoadingOverlay(
        isBatch ? t('loading_files_batch', { current: 1, total: translatableFiles.length }) : t('loading_file'),
        { onCancel: activeCancelHandler }
    );
    await new Promise((resolve) => (
        typeof requestAnimationFrame === 'function'
            ? requestAnimationFrame(() => setTimeout(resolve, 0))
            : setTimeout(resolve, 0)
    ));

    let loadCommitted = false;
    try {
        const artifacts = [];
        for (let i = 0; i < translatableFiles.length; i += 1) {
            currentFileIdx = i;
            if (signal.aborted) {
                await recoverFailedFileLoad(priorProjectId);
                return;
            }
            const file = translatableFiles[i];
            if (isBatch) {
                updateLoadingOverlay(t('loading_files_batch', { current: i + 1, total: translatableFiles.length }), file.name);
            }
            try {
                const artifact = await parseFileToArtifact(file, {
                    signal,
                    onProgress,
                    showFileNameInDialog: isBatch
                });
                if (!artifact) {
                    if (!isBatch) {
                        await recoverFailedFileLoad(priorProjectId);
                        return;
                    }
                    skippedNames.push(file.name);
                    continue;
                }
                artifacts.push(artifact);
            } catch (fileErr) {
                if (isAbortError(fileErr) || signal.aborted) throw fileErr;
                if (!isBatch) throw fileErr;
                console.warn('[AlgoLoc:loadFiles:skip]', file?.name, fileErr);
                skippedNames.push(file.name);
            }
        }

        if (signal.aborted || !artifacts.length) {
            await recoverFailedFileLoad(priorProjectId);
            if (!signal.aborted && !artifacts.length) {
                showMessage(t('error_empty_file'));
            }
            return;
        }

        const defaults = getDefaultLangPair();
        const pending = getPendingLoadLangPair();
        const detectedSource = artifacts.find((a) => a.detectedSourceLang)?.detectedSourceLang || '';
        const detectedTarget = artifacts.find((a) => a.detectedTargetLang)?.detectedTargetLang || '';
        const sourceLang = detectedSource || pending.sourceLang || defaults.sourceLang;
        const targetLang = detectedTarget || pending.targetLang || defaults.targetLang;

        const { projectId, activeFileId } = await persistNewMultiFileProject({
            sourceLang,
            targetLang,
            files: artifacts.map((a) => ({
                fileName: a.fileName,
                relativePath: a.relativePath,
                format: a.format,
                documentBlocks: a.documentBlocks,
                sourcePackage: a.sourcePackage,
                formatState: a.formatState
            }))
        }, { signal, onProgress });

        loadCommitted = true;
        applyArtifactToActiveState(artifacts[0]);
        setState({ currentProjectId: projectId, currentFileId: activeFileId });
        const { clearPendingLoadLangPair } = await import('./pendingLoadLangs.js');
        clearPendingLoadLangPair();

        let importedTmCount = 0;
        let importedGlossaryCount = 0;
        if (extraTmxFiles.length || extraTbxFiles.length) {
            const imported = await autoImportSidecarResources(extraTmxFiles, extraTbxFiles);
            importedTmCount = imported.importedTmCount;
            importedGlossaryCount = imported.importedGlossaryCount;
        }

        await refreshProjectFilesState(projectId);
        void import('../ui/qaPanel.js').then((m) => m.resetQaCache()).catch(() => {});
        await onEditorProjectReady();

        if (importedTmCount > 0 || importedGlossaryCount > 0 || skippedNames.length > 0) {
            showMultiFileInlineNotice({
                addedCount: isBatch ? artifacts.length : 0,
                importedTmCount,
                importedGlossaryCount,
                skippedNames
            });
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

/**
 * Adds one or more files (and optional sidecar `.tmx`/`.tbx`) to the currently open project.
 * @param {File[]|FileList} fileList
 */
export async function addFilesToCurrentProject(fileList) {
    const projectId = getState('currentProjectId');
    if (!projectId) {
        await loadFiles(fileList);
        return;
    }

    const lock = getState('aiJobLock') || getAiJobLockState();
    if (isAiJobLocked(lock)) {
        setInlineNotice(document.getElementById('editor-header-area'), t('multifile_ai_lock_blocked'), { dismissible: true });
        return;
    }

    const incoming = [...(fileList || [])].filter(Boolean);
    if (!incoming.length) return;

    const translatable = [];
    const extraTmxFiles = [];
    const extraTbxFiles = [];
    const skippedNames = [];

    for (const file of incoming) {
        const lower = String(file.name || '').toLowerCase();
        if (isTmImportFile(file)) {
            extraTmxFiles.push(file);
            continue;
        }
        if (lower.endsWith('.tbx')) {
            extraTbxFiles.push(file);
            continue;
        }
        const type = detectFileType(file.name);
        if (type && type !== 'algoloc') {
            translatable.push(file);
        } else {
            skippedNames.push(file.name);
        }
    }

    if (!translatable.length && !extraTmxFiles.length && !extraTbxFiles.length) {
        showMultiFileInlineNotice({ skippedNames });
        return;
    }

    try {
        const { flushPendingEditorSaves } = await import('../ui/editor.js');
        await flushPendingEditorSaves();
    } catch {
        /* best-effort flush */
    }
    await saveProjectWorkingCopy(projectId);

    const abortController = new AbortController();
    const { signal } = abortController;
    activeCancelHandler = () => abortController.abort();
    showLoadingOverlay(t('loading_file'), { onCancel: activeCancelHandler });

    try {
        const artifacts = [];
        for (let i = 0; i < translatable.length; i += 1) {
            if (signal.aborted) break;
            const file = translatable[i];
            updateLoadingOverlay(t('loading_files_batch', { current: i + 1, total: translatable.length }), file.name);
            try {
                const artifact = await parseFileToArtifact(file, {
                    signal,
                    showFileNameInDialog: true
                });
                if (artifact) artifacts.push(artifact);
                else skippedNames.push(file.name);
            } catch (err) {
                if (isAbortError(err) || signal.aborted) break;
                console.warn('[AlgoLoc:addFiles:skip]', file?.name, err);
                skippedNames.push(file.name);
            }
        }

        const { importedTmCount, importedGlossaryCount } = await autoImportSidecarResources(extraTmxFiles, extraTbxFiles);

        let firstAddedId = null;
        if (artifacts.length > 0) {
            const { addedFileIds } = await appendFilesToProject(projectId, artifacts.map((a) => ({
                fileName: a.fileName,
                relativePath: a.relativePath,
                format: a.format,
                documentBlocks: a.documentBlocks,
                sourcePackage: a.sourcePackage,
                formatState: a.formatState
            })));
            firstAddedId = addedFileIds[0] || null;
        }

        if (importedTmCount > 0) {
            const { renderTmPanel } = await import('../ui/tmPanel.js');
            void renderTmPanel();
        }
        if (importedGlossaryCount > 0) {
            const { renderGlossaryPanel } = await import('../ui/glossaryPanel.js');
            void renderGlossaryPanel();
        }

        if (firstAddedId) {
            await switchProjectFile(firstAddedId, { preserveSearch: false });
        } else {
            const { updateStatsDisplay } = await import('../ui/stats.js');
            updateStatsDisplay();
            const { refreshFileSwitcher } = await import('../ui/fileSwitcher.js');
            refreshFileSwitcher();
        }

        showMultiFileInlineNotice({
            addedCount: artifacts.length,
            importedTmCount,
            importedGlossaryCount,
            skippedNames
        });
    } catch (error) {
        await handleAppError(error, ErrorContext.LOAD);
    } finally {
        activeCancelHandler = null;
        hideLoadingOverlay();
    }
}

/**
 * Switches the active editor slot to another file inside the open project.
 * @param {number} targetFileId
 * @param {{ focusSegmentId?: number|null, preserveSearch?: boolean }} [options]
 * @returns {Promise<boolean>}
 */
export async function switchProjectFile(targetFileId, options = {}) {
    const projectId = Number(getState('currentProjectId'));
    const nextFileId = Number(targetFileId);
    if (!Number.isFinite(projectId) || projectId <= 0 || !Number.isFinite(nextFileId) || nextFileId <= 0) {
        return false;
    }

    const currentFileId = Number(getState('currentFileId'));
    if (currentFileId === nextFileId) {
        if (options.focusSegmentId) {
            const { navigateToSegmentById } = await import('../ui/editor.js');
            navigateToSegmentById(options.focusSegmentId);
        }
        return true;
    }

    const lock = getState('aiJobLock') || getAiJobLockState();
    if (isAiJobLocked(lock)) {
        setInlineNotice(document.getElementById('editor-header-area'), t('multifile_ai_lock_blocked'), { dismissible: true });
        return false;
    }

    const targetRecord = await fetchProjectFile(nextFileId);
    if (!targetRecord || Number(targetRecord.projectId) !== projectId) {
        return false;
    }

    const searchInput = document.getElementById('editor-search-input');
    const savedSearch = options.preserveSearch ? (searchInput?.value || '') : '';

    try {
        const { flushPendingEditorSaves } = await import('../ui/editor.js');
        await flushPendingEditorSaves();
    } catch {
        /* best-effort flush */
    }
    if (currentFileId > 0) {
        await saveProjectWorkingCopy(projectId, { fileId: currentFileId });
    }

    const { clearBatchHistory } = await import('./segmentUndo.js');
    clearBatchHistory();
    setState({ undoStack: [] });
    resetBinaryFileState();

    const blocks = Array.isArray(targetRecord.documentBlocks) ? targetRecord.documentBlocks : [];
    setState({
        currentFileId: nextFileId,
        documentBlocks: blocks,
        currentFileName: targetRecord.fileName || 'translations',
        currentFileType: targetRecord.format || null,
        currentRawHtml: '',
        htmlNodeMap: [],
        htmlDoc: null,
        epubXhtmlMap: [],
        epubFiles: [],
        docxNodeMap: [],
        docxOriginalXml: '',
        docxHeaderFooterData: {},
        xlsxOriginalXml: '',
        xlsxInlineData: {},
        odtOriginalXml: '',
        odsOriginalXml: '',
        odpOriginalXml: '',
        mdOriginalContent: '',
        idmlOriginalContent: '',
        ditaOriginalContent: '',
        txtOriginalContent: '',
        spreadsheetGrid: null,
        xliffSourceLang: '',
        xliffTargetLang: '',
        xliffOriginalXml: '',
        rawSourceContent: ''
    });

    applyFormatState(targetRecord.formatState || {});

    const pack = targetRecord.sourcePackage;
    if (pack && typeof pack.arrayBuffer === 'function' && targetRecord.format) {
        try {
            const buffer = await pack.arrayBuffer();
            await restoreBinaryZipContext(targetRecord.format, buffer);
        } catch {
            /* Text formats resume cleanly from stored snapshot. */
        }
    }

    await syncDocumentBlocksFromDexie(projectId);
    await getDb().projects.update(projectId, {
        activeFileId: nextFileId,
        fileName: targetRecord.fileName || '',
        format: targetRecord.format || '',
        documentBlocks: getState('documentBlocks'),
        formatState: targetRecord.formatState || null,
        lastModified: Date.now()
    });
    await refreshProjectFilesState(projectId);

    if (searchInput) {
        searchInput.value = savedSearch;
    }

    await onEditorProjectReady();
    void import('../ui/qaPanel.js').then((m) => m.syncQaPanelForFileSwitch?.()).catch(() => {});

    if (options.focusSegmentId) {
        const { navigateToSegmentById } = await import('../ui/editor.js');
        navigateToSegmentById(options.focusSegmentId);
    }

    return true;
}

export async function loadFile(file) {
    await loadFiles([file]);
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
        _xlsxZip = await JSZip.loadAsync(arrayBuffer);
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
 * Compiles a `.mo` binary Blob from PO-style documentBlocks without mutating global state.
 * @param {Array<object>} documentBlocks
 * @param {string} fileName
 * @returns {{ blob: Blob, filename: string }}
 */
export function compileMoBlobFromBlocks(documentBlocks, fileName) {
    const poContent = reconstructPo(documentBlocks);
    const messages = parsePoForMo(poContent);
    const moArrayBuffer = compileMo(messages);
    return {
        blob: new Blob([moArrayBuffer], { type: 'application/octet-stream' }),
        filename: String(fileName || 'translations').replace(/\.(po|mo)$/i, '') + '.mo'
    };
}

/**
 * Reconstructs any project file (active or non-active) into a `{ blob, filename }` pair
 * WITHOUT mutating global `state` or module-level `_docxZip`..`_idmlBuffer` handles.
 * @param {{ fileName: string, relativePath?: string, format: string, formatState?: object|null, sourcePackage?: Blob|File|null }} fileRecord
 * @param {Array<object>} documentBlocks
 * @param {{ promptJsonName?: boolean }} [options]
 * @returns {Promise<{ blob: Blob, filename: string }|null>}
 */
export async function reconstructFileBlobFromRecord(fileRecord, documentBlocks, options = {}) {
    const promptJsonName = Boolean(options.promptJsonName);
    const format = fileRecord?.format || '';
    const fileName = fileRecord?.fileName || 'translations';
    const fs = fileRecord?.formatState || {};
    const pack = fileRecord?.sourcePackage || null;

    if (!Array.isArray(documentBlocks) || documentBlocks.length === 0) return null;

    if (format === 'po') {
        return {
            blob: new Blob([reconstructPo(documentBlocks)], { type: 'text/plain;charset=utf-8' }),
            filename: fileName.replace(/\.po$/i, '') + '.po'
        };
    }
    if (format === 'json') {
        let targetName = fileName.replace(/\.json$/i, '') + '.json';
        if (promptJsonName) {
            const prompted = await showPrompt(t('json_save_filename_prompt'), targetName, {
                confirmLabelKey: 'save_button',
                showFieldLabel: true
            });
            if (!prompted) return null;
            targetName = prompted.toLowerCase().endsWith('.json') ? prompted : `${prompted}.json`;
        }
        return {
            blob: new Blob([reconstructJson(documentBlocks)], { type: 'application/json;charset=utf-8' }),
            filename: targetName
        };
    }
    if (format === 'html') {
        const rawHtml = fs.currentRawHtml || (pack && typeof pack.text === 'function' ? await pack.text() : '');
        const fresh = parseFreshHtmlSnapshot(rawHtml);
        if (!fresh) return null;
        return {
            blob: new Blob([reconstructHtml(documentBlocks, fresh.htmlNodeMap, fresh.doc)], { type: 'text/html;charset=utf-8' }),
            filename: fileName.replace(/\.(html|htm)$/i, '') + '.html'
        };
    }
    if (format === 'xliff') {
        return {
            blob: new Blob([reconstructXliff(documentBlocks, fs.xliffSourceLang || 'en', fs.xliffTargetLang || '', fs.xliffOriginalXml || '')], { type: 'application/xml;charset=utf-8' }),
            filename: fileName.replace(/\.(xlf|xliff)$/i, '') + '.xliff'
        };
    }
    if (format === 'xliff2') {
        const ext = /\.xlf$/i.test(fileName) ? '.xlf' : '.xliff';
        return {
            blob: new Blob([reconstructXliff2(documentBlocks, fs.xliffSourceLang || 'en', fs.xliffTargetLang || '', fs.xliffOriginalXml || '')], { type: 'application/xml;charset=utf-8' }),
            filename: fileName.replace(/\.(xlf|xliff)$/i, '') + ext
        };
    }
    if (format === 'csv') {
        return {
            blob: new Blob([reconstructCsv(documentBlocks, fs.spreadsheetGrid || null)], { type: 'text/csv;charset=utf-8' }),
            filename: fileName.replace(/\.csv$/i, '') + '.csv'
        };
    }
    if (format === 'tsv') {
        return {
            blob: new Blob([reconstructTsv(documentBlocks, fs.spreadsheetGrid || null)], { type: 'text/tab-separated-values;charset=utf-8' }),
            filename: fileName.replace(/\.tsv$/i, '') + '.tsv'
        };
    }
    if (format === 'android_xml') {
        return {
            blob: new Blob([reconstructAndroidXml(documentBlocks, fs.rawSourceContent || '')], { type: 'application/xml;charset=utf-8' }),
            filename: fileName.replace(/\.xml$/i, '') + '.xml'
        };
    }
    if (format === 'xcstrings') {
        return {
            blob: new Blob([reconstructXcstrings(documentBlocks, fs.rawSourceContent || '', fs.xliffTargetLang || 'es')], { type: 'application/json;charset=utf-8' }),
            filename: fileName.replace(/\.xcstrings$/i, '') + '.xcstrings'
        };
    }
    if (format === 'strings') {
        return {
            blob: new Blob([reconstructAppleStrings(documentBlocks, fs.rawSourceContent || '')], { type: 'text/plain;charset=utf-8' }),
            filename: fileName.replace(/\.strings$/i, '') + '.strings'
        };
    }
    if (format === 'yaml') {
        const ext = /\.yaml$/i.test(fileName) ? '.yaml' : '.yml';
        return {
            blob: new Blob([reconstructYaml(documentBlocks, fs.rawSourceContent || '')], { type: 'application/yaml;charset=utf-8' }),
            filename: fileName.replace(/\.(yml|yaml)$/i, '') + ext
        };
    }
    if (format === 'ini') {
        const ext = /\.cfg$/i.test(fileName) ? '.cfg' : '.ini';
        return {
            blob: new Blob([reconstructIni(documentBlocks, fs.rawSourceContent || '')], { type: 'text/plain;charset=utf-8' }),
            filename: fileName.replace(/\.(ini|cfg)$/i, '') + ext
        };
    }
    if (format === 'lng') {
        return {
            blob: new Blob([reconstructLng(documentBlocks, fs.rawSourceContent || '')], { type: 'text/plain;charset=utf-8' }),
            filename: fileName.replace(/\.lng$/i, '') + '.lng'
        };
    }
    if (format === 'toml') {
        return {
            blob: new Blob([reconstructToml(documentBlocks, fs.rawSourceContent || '')], { type: 'text/plain;charset=utf-8' }),
            filename: fileName.replace(/\.toml$/i, '') + '.toml'
        };
    }
    if (format === 'ftl') {
        return {
            blob: new Blob([reconstructFtl(documentBlocks, fs.rawSourceContent || '')], { type: 'text/plain;charset=utf-8' }),
            filename: fileName.replace(/\.ftl$/i, '') + '.ftl'
        };
    }
    if (format === 'properties') {
        return {
            blob: new Blob([reconstructProperties(documentBlocks)], { type: 'text/plain;charset=utf-8' }),
            filename: fileName.replace(/\.properties$/i, '') + '.properties'
        };
    }
    if (format === 'resx') {
        return {
            blob: new Blob([reconstructResx(documentBlocks)], { type: 'application/xml;charset=utf-8' }),
            filename: fileName.replace(/\.resx$/i, '') + '.resx'
        };
    }
    if (format === 'wxl') {
        return {
            blob: new Blob([reconstructWxl(documentBlocks)], { type: 'application/xml;charset=utf-8' }),
            filename: fileName.replace(/\.wxl$/i, '') + '.wxl'
        };
    }
    if (format === 'arb') {
        return {
            blob: new Blob([reconstructArb(documentBlocks)], { type: 'application/json;charset=utf-8' }),
            filename: fileName.replace(/\.arb$/i, '') + '.arb'
        };
    }
    if (format === 'ts') {
        return {
            blob: new Blob([reconstructQtTs(documentBlocks)], { type: 'application/xml;charset=utf-8' }),
            filename: fileName.replace(/\.ts$/i, '') + '.ts'
        };
    }
    if (format === 'mqxlz') {
        const buf = await reconstructMqxlfz(documentBlocks, fs.xliffSourceLang || 'en', fs.xliffTargetLang || '', fs.xliffOriginalXml || '');
        return {
            blob: new Blob([buf], { type: 'application/octet-stream' }),
            filename: fileName.replace(/\.mqxlz$/i, '') + '.mqxlz'
        };
    }
    if (format === 'md') {
        return {
            blob: new Blob([reconstructMd(documentBlocks, fs.mdOriginalContent || '')], { type: 'text/markdown;charset=utf-8' }),
            filename: fileName.replace(/\.(md|markdown)$/i, '') + '.md'
        };
    }
    if (format === 'dita' || format === 'ditamap') {
        const ext = format === 'ditamap' ? 'ditamap' : 'dita';
        return {
            blob: new Blob([reconstructDita(documentBlocks, fs.ditaOriginalContent || '')], { type: 'application/xml;charset=utf-8' }),
            filename: fileName.replace(/\.(dita|ditamap)$/i, '') + '.' + ext
        };
    }
    if (format === 'mo') {
        return compileMoBlobFromBlocks(documentBlocks, fileName);
    }
    if (format === 'sdlxliff') {
        return {
            blob: new Blob([reconstructSdlXliff(documentBlocks, fs.xliffSourceLang || 'en', fs.xliffTargetLang || '', fs.xliffOriginalXml || '')], { type: 'application/xml;charset=utf-8' }),
            filename: fileName.replace(/\.sdlxliff$/i, '') + '.sdlxliff'
        };
    }
    if (format === 'mxliff') {
        return {
            blob: new Blob([reconstructMxliff(documentBlocks, fs.xliffSourceLang || 'en', fs.xliffTargetLang || '', fs.xliffOriginalXml || '')], { type: 'application/xml;charset=utf-8' }),
            filename: fileName.replace(/\.mxliff$/i, '') + '.mxliff'
        };
    }
    if (format === 'mqxliff') {
        return {
            blob: new Blob([reconstructMqxlf(documentBlocks, fs.xliffSourceLang || 'en', fs.xliffTargetLang || '', fs.xliffOriginalXml || '')], { type: 'application/xml;charset=utf-8' }),
            filename: fileName.replace(/\.mqxliff$/i, '') + '.mqxliff'
        };
    }
    if (format === 'txt') {
        return {
            blob: new Blob([reconstructTxt(documentBlocks, fs.txtOriginalContent || '')], { type: 'text/plain;charset=utf-8' }),
            filename: fileName.replace(/\.txt$/i, '') + '.txt'
        };
    }
    if (format === 'idml') {
        if (pack && typeof pack.arrayBuffer === 'function') {
            const ab = await pack.arrayBuffer();
            const bytes = new Uint8Array(ab);
            if (bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4B) {
                const blob = await reconstructIdmlZip(documentBlocks, ab);
                return { blob, filename: fileName.replace(/\.idml$/i, '') + '.idml' };
            }
        }
        return {
            blob: new Blob([reconstructIdml(documentBlocks, fs.idmlOriginalContent || '')], { type: 'application/xml;charset=utf-8' }),
            filename: fileName.replace(/\.idml$/i, '') + '.idml'
        };
    }
    if (pack && typeof pack.arrayBuffer === 'function') {
        const ab = await pack.arrayBuffer();
        if (format === 'docx') {
            const parsed = await parseDocxContent(ab);
            const blob = await reconstructDocx(documentBlocks, fs.docxNodeMap || parsed.nodeMap, fs.docxOriginalXml || parsed.originalXml, parsed.zip, fs.docxHeaderFooterData || parsed.headerFooterData || {});
            return { blob, filename: fileName.replace(/\.docx$/i, '') + '.docx' };
        }
        if (format === 'pptx') {
            const parsed = await parsePptxContent(ab);
            const blob = await reconstructPptx(documentBlocks, parsed.zip);
            return { blob, filename: fileName.replace(/\.pptx$/i, '') + '.pptx' };
        }
        if (format === 'xlsx') {
            const xlsxZip = await JSZip.loadAsync(ab);
            const blob = await reconstructXlsx(documentBlocks, fs.xlsxOriginalXml || '', xlsxZip, fs.xlsxInlineData || {});
            return { blob, filename: fileName.replace(/\.xlsx$/i, '') + '.xlsx' };
        }
        if (format === 'odt') {
            const parsed = await parseOdtContent(ab);
            const blob = await reconstructOdt(documentBlocks, fs.odtOriginalXml || parsed.originalXml, parsed.zip);
            return { blob, filename: fileName.replace(/\.odt$/i, '') + '.odt' };
        }
        if (format === 'ods') {
            const parsed = await parseOdsContent(ab);
            const blob = await reconstructOds(documentBlocks, fs.odsOriginalXml || parsed.originalXml, parsed.zip);
            return { blob, filename: fileName.replace(/\.ods$/i, '') + '.ods' };
        }
        if (format === 'odp') {
            const parsed = await parseOdpContent(ab);
            const blob = await reconstructOdp(documentBlocks, fs.odpOriginalXml || parsed.originalXml, parsed.zip);
            return { blob, filename: fileName.replace(/\.odp$/i, '') + '.odp' };
        }
        if (format === 'epub') {
            const parsed = await parseEpubContent(ab);
            const blob = await reconstructEpub(documentBlocks, parsed.xhtmlMap, parsed.zip, fs.epubFiles || parsed.files || []);
            return { blob, filename: fileName.replace(/\.epub$/i, '') + '.epub' };
        }
    }
    return null;
}

/**
 * Reopens a Dexie working copy (active projectFiles row + snapshot + original bytes).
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

    const files = await fetchProjectFiles(id);
    const activeRecord = files.find((f) => Number(f.id) === Number(project.activeFileId)) || files[0] || null;

    const blocks = activeRecord?.documentBlocks ?? project.documentBlocks;
    const format = activeRecord?.format || project.format || null;
    const fileName = activeRecord?.fileName || project.fileName || project.name || 'translations';
    const formatState = activeRecord?.formatState || project.formatState || {};
    const pack = activeRecord?.sourcePackage || project.sourcePackage || null;
    const activeFileId = activeRecord ? Number(activeRecord.id) : null;

    setState({
        currentProjectId: id,
        currentFileId: activeFileId,
        documentBlocks: Array.isArray(blocks) ? blocks : [],
        currentFileName: fileName,
        currentFileType: format
    });
    applyFormatState(formatState);

    if (pack && typeof pack.arrayBuffer === 'function' && format) {
        try {
            const buffer = await pack.arrayBuffer();
            await restoreBinaryZipContext(format, buffer);
        } catch {
            /* Text formats and some CAT files resume from the snapshot alone. */
        }
    }

    await syncDocumentBlocksFromDexie(id);
    await refreshProjectFilesState(id);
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
    try {
        const { isCurrentAiJobLocked } = await import('./ai/aiJobLockStore.js');
        if (isCurrentAiJobLocked()) {
            const { pausePretranslateJob } = await import('./ai/aiJobRunner.js');
            pausePretranslateJob();
        }
    } catch {
        /* ignore optional lock check */
    }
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