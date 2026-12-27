// src/ui/export.js
// Phase 7: Blob export system — final file, TMX, TBX, .algoloc bundle.

import { getState, setState, resetProjectState } from '../core/state.js';
import { t, tp } from '../core/i18n.js';
import { getDb } from '../core/db.js';
import JSZip from 'jszip';
import {
    showMessage,
    showPrompt,
    confirmAsync,
    showLoadingOverlay,
    hideLoadingOverlay,
    buildExportBlob,
    downloadBlob,
    downloadExportResult,
    restoreBinaryZipContext,
    resetBinaryFileState
} from '../core/fileManager.js';
import {
    syncDocumentBlocksFromDexie,
    fetchProjectSegments,
    restoreProjectSnapshot,
    saveProjectWorkingCopy
} from '../core/projectStore.js';
import { exportTmxFromDexie } from '../core/tmStore.js';
import { exportTbxFromDexie, importTbxContent } from '../core/glossaryStore.js';
import { importTmxContent } from '../core/tmStore.js';
import { applyFormatState, collectFormatState } from '../core/formatState.js';
import { replaceResourceTablesIfNeeded } from '../core/resourceSession.js';
import { RESOURCE_CLEAR_ALGOLOC_IMPORT } from '../core/resourceLifecycle.js';
import { onEditorProjectReady } from './editorView.js';
import { renderTmPanel } from './tmPanel.js';
import { renderGlossaryPanel } from './glossaryPanel.js';
import { handleAppError, runSafe, ErrorContext, recoverFailedFileLoad } from '../core/errorBoundary.js';
import {
    normalizeAiProjectPreferences,
    segmentFieldsForAlgolocExport,
    assertAlgolocSnapshotHasNoSecrets
} from '../core/ai/aiProvenance.js';
import { isAiJobLocked } from '../core/ai/aiJobState.js';
import { getAiJobLockState } from '../core/ai/aiJobLockStore.js';
import {
    ALGOLOC_VERSION
} from '../core/algolocSchema.js';
import {
    fetchProjectFeedback,
    feedbackItemsForAlgolocExport,
    normalizeReviewPreviousTarget
} from '../core/feedbackStore.js';

export { ALGOLOC_VERSION } from '../core/algolocSchema.js';

const PROJECT_JSON = 'project.json';
const BINARY_FORMATS = new Set(['docx', 'xlsx', 'pptx', 'odt', 'ods', 'odp', 'epub', 'mqxlz']);

/**
 * Ensures documentBlocks reflect latest Dexie segment targets before export.
 */
export async function prepareExportState() {
    await syncDocumentBlocksFromDexie();
}

/** Exports the reconstructed source file in its original format. */
export async function exportFinalFile() {
    await runSafe(async () => {
        const projectId = getState('currentProjectId');
        if (projectId) {
            const segments = await fetchProjectSegments(projectId);
            const unvalidatedAiCount = segments.filter(
                (seg) => Boolean(seg?.aiDraft) && !Boolean(seg?.validated)
            ).length;
            if (unvalidatedAiCount > 0) {
                const ok = await confirmAsync(
                    tp('export_unvalidated_ai_confirm', unvalidatedAiCount, { count: unvalidatedAiCount }),
                    {
                        primaryLabel: t('export_unvalidated_ai_proceed'),
                        secondaryLabel: t('cancel_button')
                    }
                );
                if (!ok) return;
            }
        }
        await prepareExportState();
        const result = await buildExportBlob();
        if (!result) return;
        downloadExportResult(result);
    }, ErrorContext.EXPORT);
}

/** Downloads TM as TMX from Dexie. */
export async function exportTmx() {
    showLoadingOverlay(t('saving_file'));
    try {
        const tmxContent = await exportTmxFromDexie();
        if (!tmxContent) {
            showMessage(t('cannot_download_empty_tm'));
            return;
        }
        const blob = new Blob([tmxContent], { type: 'application/xml;charset=utf-8' });
        downloadBlob(blob, 'translation_memory.tmx');
    } catch (error) {
        await handleAppError(error, ErrorContext.EXPORT);
    } finally {
        hideLoadingOverlay();
    }
}

/** Downloads glossary as TBX-Basic from Dexie. */
export async function exportTbx() {
    showLoadingOverlay(t('saving_file'));
    try {
        const tbxContent = await exportTbxFromDexie();
        if (!tbxContent) {
            showMessage(t('cannot_download_empty_or_unconfigured_glossary'));
            return;
        }
        const blob = new Blob([tbxContent], { type: 'application/xml;charset=utf-8' });
        downloadBlob(blob, 'glossary.tbx');
    } catch (error) {
        await handleAppError(error, ErrorContext.EXPORT);
    } finally {
        hideLoadingOverlay();
    }
}

/**
 * Builds the project.json snapshot for a .algoloc bundle.
 * Never includes API keys, active AI jobs, or prompt payloads.
 * @returns {Promise<object>}
 */
async function buildProjectSnapshot() {
    const { currentProjectId, documentBlocks, currentFileType, currentFileName, aiJobLock } =
        getState();
    if (!currentProjectId) {
        throw new Error(t('no_project_to_save'));
    }
    const lock = aiJobLock || getAiJobLockState();
    if (isAiJobLocked(lock)) {
        throw new Error(t('editor_ai_job_lock_export_blocked'));
    }

    const project = await getDb().projects.get(currentProjectId);
    const segments = await fetchProjectSegments(currentProjectId);
    const feedbackRows = await fetchProjectFeedback(currentProjectId);
    const aiPreferences = normalizeAiProjectPreferences(project?.aiPreferences);

    const snapshot = {
        version: ALGOLOC_VERSION,
        project: {
            name: project?.name || currentFileName,
            sourceLang: project?.sourceLang,
            targetLang: project?.targetLang,
            format: project?.format || currentFileType,
            fileName: project?.fileName || currentFileName,
            createdAt: project?.createdAt,
            aiPreferences
        },
        segments: segments.map((seg) => ({
            ...segmentFieldsForAlgolocExport(seg),
            reviewPreviousTarget: normalizeReviewPreviousTarget(seg.reviewPreviousTarget)
        })),
        feedback: feedbackItemsForAlgolocExport(feedbackRows, segments),
        documentBlocks: JSON.parse(JSON.stringify(documentBlocks)),
        formatState: collectFormatState()
    };

    assertAlgolocSnapshotHasNoSecrets(snapshot);
    return snapshot;
}

/**
 * Saves a .algoloc project bundle (reconstructed file + TM + glossary + snapshot).
 * @param {string} [filename] Base name without extension.
 */
export async function saveAlgolocProject(filename) {
    const { currentProjectId, currentFileName } = getState();
    if (!currentProjectId) {
        showMessage(t('no_project_to_save'));
        return;
    }

    let baseName = filename;
    if (!baseName) {
        const defaultName = currentFileName.replace(/\.[^.]+$/, '') || 'project';
        baseName = await showPrompt(t('save_project_title'), defaultName, {
            confirmLabelKey: 'save_button',
            bubbleKey: 'save_project_bubble',
            showFieldLabel: true
        });
    }
    if (!baseName) return;

    showLoadingOverlay(t('saving_file'));
    try {
        await prepareExportState();
        const exportResult = await buildExportBlob({ manageOverlay: false });
        if (!exportResult) return;

        const snapshot = await buildProjectSnapshot();
        const zip = new JSZip();

        zip.file(PROJECT_JSON, JSON.stringify(snapshot, null, 2));
        zip.file(snapshot.project.fileName || exportResult.filename, exportResult.blob);

        const tmxContent = await exportTmxFromDexie();
        if (tmxContent) zip.file('memory.tmx', tmxContent);

        const tbxContent = await exportTbxFromDexie();
        if (tbxContent) zip.file('glossary.tbx', tbxContent);

        const zipBlob = await zip.generateAsync({ type: 'blob' });
        const stem = baseName.replace(/\.algoloc$/i, '');
        const outName = `${stem}.algoloc`;
        downloadBlob(zipBlob, outName);
        const { markProjectDownloaded } = await import('../core/projectDownload.js');
        markProjectDownloaded(currentProjectId);

        document.getElementById('saveProjectModal')?.classList.add('hidden');
    } catch (error) {
        await handleAppError(error, ErrorContext.EXPORT);
    } finally {
        hideLoadingOverlay();
    }
}

/**
 * Restores TM and glossary Dexie tables from optional bundle files.
 * @param {JSZip} zip
 */
async function importTmGlossaryFromZip(zip) {
    const tasks = [];

    zip.forEach((relativePath, zipEntry) => {
        const lower = zipEntry.name.toLowerCase();
        if (lower.endsWith('memory.tmx') || lower.endsWith('.tmx')) {
            tasks.push(
                zipEntry.async('string').then((content) => importTmxContent(content, { origin: 'Main' }))
            );
        } else if (lower.endsWith('glossary.tbx') || lower.endsWith('.tbx')) {
            tasks.push(
                zipEntry.async('string').then((content) => importTbxContent(content, { origin: 'Main' }))
            );
        }
    });

    await Promise.all(tasks);
}

/**
 * Loads a .algoloc project bundle.
 * @param {File|Blob} file
 */
export async function loadAlgolocProject(file) {
    if (!file) return;

    const priorProjectId = getState('currentProjectId');
    showLoadingOverlay(t('loading_project'));
    try {
        resetProjectState();
        resetBinaryFileState();

        const zip = await JSZip.loadAsync(file);
        const projectEntry = zip.file(PROJECT_JSON);

        if (projectEntry) {
            const snapshot = JSON.parse(await projectEntry.async('string'));
            if (!snapshot?.project || !Array.isArray(snapshot.segments)) {
                throw new Error(t('invalid_project_file'));
            }

            const schemaVersion = Number(snapshot.version);
            if (schemaVersion !== ALGOLOC_VERSION) {
                throw new Error(t('unsupported_project_version'));
            }

            setState({
                documentBlocks: snapshot.documentBlocks || [],
                currentFileType: snapshot.project.format || '',
                currentFileName: snapshot.project.fileName || 'project',
                xliffSourceLang: snapshot.formatState?.xliffSourceLang || '',
                xliffTargetLang: snapshot.formatState?.xliffTargetLang || ''
            });
            applyFormatState(snapshot.formatState || {});

            await restoreProjectSnapshot({
                project: snapshot.project,
                segments: snapshot.segments,
                feedback: snapshot.feedback
            });

            await replaceResourceTablesIfNeeded(RESOURCE_CLEAR_ALGOLOC_IMPORT);
            await importTmGlossaryFromZip(zip);

            const sourceName = snapshot.project.fileName;
            const sourceEntry = sourceName ? zip.file(sourceName) : null;
            const fileType = snapshot.project.format;
            let sourceBlob = file;

            if (sourceEntry) {
                const buffer = await sourceEntry.async('arraybuffer');
                sourceBlob = new Blob([buffer]);
                if (BINARY_FORMATS.has(fileType)) {
                    await restoreBinaryZipContext(fileType, buffer);
                }
            }

            await saveProjectWorkingCopy(getState('currentProjectId'), { sourcePackage: sourceBlob });
            const { markProjectDownloaded } = await import('../core/projectDownload.js');
            markProjectDownloaded(getState('currentProjectId'));
            await onEditorProjectReady();
            renderTmPanel();
            renderGlossaryPanel();
            return;
        }

        throw new Error(t('invalid_project_file'));
    } catch (error) {
        await handleAppError(error, ErrorContext.LOAD);
        await recoverFailedFileLoad(priorProjectId);
    } finally {
        hideLoadingOverlay();
    }
}

/** Enables/disables File menu export actions when a project is loaded. */
export function updateExportMenuState() {
    const hasProject = Boolean(getState('currentProjectId'));
    const ids = [
        'editor-export-file-btn',
        'editor-save-project-btn',
        'editor-load-project-btn'
    ];

    ids.forEach((id) => {
        const el = document.getElementById(id);
        if (!el) return;
        el.classList.toggle('menu-item-disabled', !hasProject);
        el.setAttribute('aria-disabled', hasProject ? 'false' : 'true');
    });
}

/** Wires File menu export actions. */
export function initExportUI() {
    document.getElementById('editor-export-file-btn')?.addEventListener('click', (event) => {
        event.preventDefault();
        if (event.currentTarget.classList.contains('menu-item-disabled')) return;
        exportFinalFile();
    });

    document.getElementById('editor-save-project-btn')?.addEventListener('click', async (event) => {
        event.preventDefault();
        if (event.currentTarget.classList.contains('menu-item-disabled')) return;
        await saveAlgolocProject();
    });

    document.getElementById('editor-load-project-btn')?.addEventListener('click', (event) => {
        event.preventDefault();
        document.getElementById('projectFile')?.click();
    });

    document.getElementById('saveProjectConfirmBtn')?.addEventListener('click', async () => {
        const filename = document.getElementById('projectFilenameInput')?.value.trim();
        await saveAlgolocProject(filename);
    });

    const closeSaveProject = () => {
        document.getElementById('saveProjectModal')?.classList.add('hidden');
    };
    document.getElementById('saveProjectCloseBtn')?.addEventListener('click', closeSaveProject);
    document.getElementById('saveProjectCancelBtn')?.addEventListener('click', closeSaveProject);

    updateExportMenuState();
}
