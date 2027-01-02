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
    resetBinaryFileState,
    reconstructFileBlobFromRecord,
    compileMoBlobFromBlocks,
    addFilesToCurrentProject
} from '../core/fileManager.js';
import {
    syncDocumentBlocksFromDexie,
    syncFileDocumentBlocksFromDexie,
    fetchProjectSegments,
    fetchProjectFiles,
    restoreProjectSnapshot,
    restoreMultiFileProjectSnapshot,
    saveProjectWorkingCopy
} from '../core/projectStore.js';
import {
    safeZipRelativePath,
    replaceFileExtension,
    normalizeRelativePath
} from '../core/projectFileUtils.js';
import { auditDocumentTagIntegrity, repairDocumentTagIntegrity } from '../core/tags/tagIntegrity.js';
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
    ALGOLOC_VERSION,
    ALGOLOC_VERSION_MULTI
} from '../core/algolocSchema.js';
import {
    fetchProjectFeedback,
    feedbackItemsForAlgolocExport,
    normalizeReviewPreviousTarget
} from '../core/feedbackStore.js';

export { ALGOLOC_VERSION, ALGOLOC_VERSION_MULTI } from '../core/algolocSchema.js';

const PROJECT_JSON = 'project.json';
const BINARY_FORMATS = new Set(['docx', 'xlsx', 'pptx', 'odt', 'ods', 'odp', 'epub', 'mqxlz', 'idml']);

/**
 * Ensures documentBlocks reflect latest Dexie segment targets before export.
 */
export async function prepareExportState() {
    await syncDocumentBlocksFromDexie();
}

/** Exports the reconstructed source file in its original format. */
export async function exportFinalFile() {
    await runSafe(async () => {
        const lock = getState('aiJobLock') || getAiJobLockState();
        if (isAiJobLocked(lock)) {
            showMessage(t('editor_ai_job_lock_export_blocked'));
            return;
        }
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
 * Exports all files in a multi-file project as a single `.zip` preserving relative folder paths.
 * Runs unvalidated-AI and tag-integrity checks once across all files.
 * For every `.po` file, compiles and includes its sibling `.mo` file.
 */
export async function exportAllFilesZip() {
    await runSafe(async () => {
        const lock = getState('aiJobLock') || getAiJobLockState();
        if (isAiJobLocked(lock)) {
            showMessage(t('editor_ai_job_lock_export_blocked'));
            return;
        }
        const projectId = getState('currentProjectId');
        if (!projectId) {
            showMessage(t('no_translations_to_save'));
            return;
        }

        try {
            const { flushPendingEditorSaves } = await import('./editor.js');
            await flushPendingEditorSaves();
        } catch {
            /* best-effort flush */
        }
        await saveProjectWorkingCopy(projectId);

        const [project, files, allSegments] = await Promise.all([
            getDb().projects.get(projectId),
            fetchProjectFiles(projectId),
            fetchProjectSegments(projectId, { allFiles: true })
        ]);

        if (!files.length) {
            showMessage(t('no_translations_to_save'));
            return;
        }

        const unvalidatedAiCount = allSegments.filter(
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

        /** @type {Array<{ file: object, blocks: Array<object> }>} */
        const syncedList = [];
        let totalTagIssues = 0;
        for (const file of files) {
            const blocks = await syncFileDocumentBlocksFromDexie(projectId, file.id, file.documentBlocks || []);
            const { issueCount } = auditDocumentTagIntegrity(blocks, file.format);
            totalTagIssues += issueCount;
            syncedList.push({ file, blocks });
        }

        if (totalTagIssues > 0) {
            const repairOk = await confirmAsync(tp('export_tag_integrity_message', totalTagIssues), {
                primaryLabel: t('export_repair_and_continue'),
                secondaryLabel: t('cancel_button')
            });
            if (!repairOk) return;
            for (const entry of syncedList) {
                repairDocumentTagIntegrity(entry.blocks, entry.file.format);
            }
        }

        showLoadingOverlay(t('saving_file'));
        try {
            const zip = new JSZip();
            const activeFileId = Number(getState('currentFileId'));
            let exportedCount = 0;

            for (const { file, blocks } of syncedList) {
                let result = null;
                if (Number(file.id) === activeFileId && file.format !== 'json') {
                    // Use live active blocks cleanly
                    result = await reconstructFileBlobFromRecord(
                        { ...file, formatState: collectFormatState() },
                        blocks,
                        { promptJsonName: false }
                    );
                } else {
                    result = await reconstructFileBlobFromRecord(file, blocks, { promptJsonName: false });
                }
                if (!result) continue;
                const zipPath = safeZipRelativePath(file.relativePath || result.filename, result.filename);
                zip.file(zipPath, result.blob);
                exportedCount += 1;

                if (file.format === 'po') {
                    const mo = compileMoBlobFromBlocks(blocks, file.fileName);
                    zip.file(replaceFileExtension(zipPath, '.mo'), mo.blob);
                }
            }

            if (exportedCount === 0) {
                showMessage(t('no_translations_to_save'));
                return;
            }

            const zipBlob = await zip.generateAsync({ type: 'blob' });
            const baseStem = String(project?.name || 'project')
                .replace(/\.[^./\\]+$/, '')
                .replace(/[^\w.-]+/g, '-')
                .replace(/^-+|-+$/g, '') || 'project';
            downloadBlob(zipBlob, `${baseStem}-translated.zip`);
        } finally {
            hideLoadingOverlay();
        }
    }, ErrorContext.EXPORT);
}

/**
 * Builds the project.json snapshot for a single-file `.algoloc` v3 bundle.
 * Never includes API keys, active AI jobs, or prompt payloads.
 * @returns {Promise<object>}
 */
async function buildProjectSnapshot() {
    const { currentProjectId, currentFileId, documentBlocks, currentFileType, currentFileName, aiJobLock } =
        getState();
    if (!currentProjectId) {
        throw new Error(t('no_project_to_save'));
    }
    const lock = aiJobLock || getAiJobLockState();
    if (isAiJobLocked(lock)) {
        throw new Error(t('editor_ai_job_lock_export_blocked'));
    }

    const project = await getDb().projects.get(currentProjectId);
    const segments = await fetchProjectSegments(currentProjectId, currentFileId ? { fileId: currentFileId } : {});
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
 * Saves a `.algoloc` project bundle:
 * - 1 file: schema v3 (backwards-compatible with AlgoLoc v2.10)
 * - 2+ files: schema v4 (all files, segments, feedback, sources, TM, glossary)
 * @param {string} [filename] Base name without extension.
 */
export async function saveAlgolocProject(filename) {
    const { currentProjectId, currentFileName, currentFileId } = getState();
    if (!currentProjectId) {
        showMessage(t('no_project_to_save'));
        return;
    }

    const lock = getState('aiJobLock') || getAiJobLockState();
    if (isAiJobLocked(lock)) {
        showMessage(t('editor_ai_job_lock_export_blocked'));
        return;
    }

    try {
        const { flushPendingEditorSaves } = await import('./editor.js');
        await flushPendingEditorSaves();
    } catch {
        /* best-effort flush */
    }
    await saveProjectWorkingCopy(currentProjectId);

    const [project, files] = await Promise.all([
        getDb().projects.get(currentProjectId),
        fetchProjectFiles(currentProjectId)
    ]);

    const isMulti = files.length >= 2;
    let baseName = filename;
    if (!baseName) {
        const defaultName = (isMulti ? (project?.name || currentFileName) : currentFileName)
            .replace(/\.[^.]+$/, '') || 'project';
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
        const zip = new JSZip();

        if (!isMulti) {
            const snapshot = await buildProjectSnapshot();
            zip.file(PROJECT_JSON, JSON.stringify(snapshot, null, 2));

            const singleFile = files[0];
            if (singleFile?.sourcePackage && typeof singleFile.sourcePackage.arrayBuffer === 'function') {
                const buf = await singleFile.sourcePackage.arrayBuffer();
                zip.file(snapshot.project.fileName || singleFile.fileName || 'source', buf);
            } else {
                const rebuilt = singleFile
                    ? await reconstructFileBlobFromRecord(
                        { ...singleFile, formatState: collectFormatState() },
                        snapshot.documentBlocks,
                        { promptJsonName: false }
                    )
                    : await buildExportBlob({ manageOverlay: false });
                if (!rebuilt) return;
                zip.file(snapshot.project.fileName || rebuilt.filename, rebuilt.blob);
            }
        } else {
            const allFeedback = await fetchProjectFeedback(currentProjectId);
            const aiPreferences = normalizeAiProjectPreferences(project?.aiPreferences);
            const fileSnapshots = [];
            let activeFileIndex = 0;

            for (let idx = 0; idx < files.length; idx += 1) {
                const file = files[idx];
                if (Number(file.id) === Number(currentFileId)) activeFileIndex = idx;

                const segments = await fetchProjectSegments(currentProjectId, { fileId: file.id });
                const segIds = new Set(segments.map((s) => Number(s.id)));
                const fileFeedback = allFeedback.filter((fb) => segIds.has(Number(fb.segmentId)));
                const syncedBlocks = await syncFileDocumentBlocksFromDexie(currentProjectId, file.id, file.documentBlocks || []);

                const safeName = String(file.fileName || `file-${idx + 1}`).replace(/[^a-zA-Z0-9._-]+/g, '_');
                const sourceEntryPath = `sources/${idx}-${safeName}`;
                if (file.sourcePackage && typeof file.sourcePackage.arrayBuffer === 'function') {
                    const buf = await file.sourcePackage.arrayBuffer();
                    zip.file(sourceEntryPath, buf);
                } else {
                    const rebuilt = await reconstructFileBlobFromRecord(file, syncedBlocks, { promptJsonName: false });
                    if (rebuilt?.blob) zip.file(sourceEntryPath, rebuilt.blob);
                }

                fileSnapshots.push({
                    order: idx,
                    fileName: file.fileName,
                    relativePath: normalizeRelativePath(file.relativePath || file.fileName),
                    format: file.format || '',
                    sourceEntryPath,
                    documentBlocks: JSON.parse(JSON.stringify(syncedBlocks)),
                    formatState: file.formatState || {},
                    segments: segments.map((seg) => ({
                        ...segmentFieldsForAlgolocExport(seg),
                        reviewPreviousTarget: normalizeReviewPreviousTarget(seg.reviewPreviousTarget)
                    })),
                    feedback: feedbackItemsForAlgolocExport(fileFeedback, segments)
                });
            }

            const snapshot = {
                version: ALGOLOC_VERSION_MULTI,
                project: {
                    name: project?.name || 'project',
                    sourceLang: project?.sourceLang,
                    targetLang: project?.targetLang,
                    createdAt: project?.createdAt,
                    aiPreferences
                },
                activeFileIndex,
                files: fileSnapshots
            };
            assertAlgolocSnapshotHasNoSecrets(snapshot);
            zip.file(PROJECT_JSON, JSON.stringify(snapshot, null, 2));
        }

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
            const schemaVersion = Number(snapshot?.version);

            if (schemaVersion === ALGOLOC_VERSION_MULTI) {
                if (!snapshot?.project || !Array.isArray(snapshot.files) || !snapshot.files.length) {
                    throw new Error(t('invalid_project_file'));
                }

                const restoredFiles = [];
                for (let idx = 0; idx < snapshot.files.length; idx += 1) {
                    const entry = snapshot.files[idx];
                    let sourcePackage = null;
                    if (entry.sourceEntryPath) {
                        const zipFile = zip.file(entry.sourceEntryPath);
                        if (zipFile) {
                            sourcePackage = new Blob([await zipFile.async('arraybuffer')]);
                        }
                    }
                    restoredFiles.push({
                        fileName: entry.fileName || `file-${idx + 1}`,
                        relativePath: entry.relativePath || entry.fileName || `file-${idx + 1}`,
                        format: entry.format || '',
                        documentBlocks: entry.documentBlocks || [],
                        formatState: entry.formatState || {},
                        segments: Array.isArray(entry.segments) ? entry.segments : [],
                        feedback: Array.isArray(entry.feedback) ? entry.feedback : [],
                        sourcePackage
                    });
                }

                const activeIdx = Math.max(0, Math.min(restoredFiles.length - 1, Number(snapshot.activeFileIndex) || 0));
                const activeFile = restoredFiles[activeIdx];

                await restoreMultiFileProjectSnapshot({
                    project: snapshot.project,
                    activeFileIndex: activeIdx,
                    files: restoredFiles
                });

                await replaceResourceTablesIfNeeded(RESOURCE_CLEAR_ALGOLOC_IMPORT);
                await importTmGlossaryFromZip(zip);

                setState({
                    documentBlocks: activeFile.documentBlocks || [],
                    currentFileType: activeFile.format || '',
                    currentFileName: activeFile.fileName || 'project',
                    xliffSourceLang: activeFile.formatState?.xliffSourceLang || '',
                    xliffTargetLang: activeFile.formatState?.xliffTargetLang || ''
                });
                applyFormatState(activeFile.formatState || {});

                if (activeFile.sourcePackage && BINARY_FORMATS.has(activeFile.format)) {
                    const buffer = await activeFile.sourcePackage.arrayBuffer();
                    await restoreBinaryZipContext(activeFile.format, buffer);
                }

                const { markProjectDownloaded } = await import('../core/projectDownload.js');
                markProjectDownloaded(getState('currentProjectId'));
                const { consumePendingSourceBlob } = await import('../core/fileManager.js');
                consumePendingSourceBlob?.();
                await onEditorProjectReady();
                renderTmPanel();
                renderGlossaryPanel();
                return;
            }

            if (schemaVersion !== ALGOLOC_VERSION) {
                throw new Error(t('unsupported_project_version'));
            }

            if (!snapshot?.project || !Array.isArray(snapshot.segments)) {
                throw new Error(t('invalid_project_file'));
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
            let sourceBlob = null;

            if (sourceEntry) {
                const buffer = await sourceEntry.async('arraybuffer');
                sourceBlob = new Blob([buffer]);
                if (BINARY_FORMATS.has(fileType)) {
                    await restoreBinaryZipContext(fileType, buffer);
                }
            }

            const { consumePendingSourceBlob } = await import('../core/fileManager.js');
            consumePendingSourceBlob?.();
            await saveProjectWorkingCopy(
                getState('currentProjectId'),
                sourceBlob ? { sourcePackage: sourceBlob } : undefined
            );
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

/** Enables/disables File menu export actions and toggles single vs multi-file labels. */
export function updateExportMenuState() {
    const hasProject = Boolean(getState('currentProjectId'));
    const projectFiles = getState('projectFiles') || [];
    const isMulti = hasProject && projectFiles.length >= 2;
    const ids = [
        'editor-export-file-btn',
        'editor-save-project-btn',
        'editor-load-project-btn',
        'editor-add-files-btn',
        'editor-export-all-btn'
    ];

    ids.forEach((id) => {
        const el = document.getElementById(id);
        if (!el) return;
        const disabled = id === 'editor-load-project-btn' ? false : !hasProject;
        el.classList.toggle('menu-item-disabled', disabled);
        el.setAttribute('aria-disabled', disabled ? 'true' : 'false');
    });

    const exportBtn = document.getElementById('editor-export-file-btn');
    if (exportBtn) {
        const key = isMulti ? 'editor_export_current_file' : 'editor_export_final_file';
        exportBtn.setAttribute('data-i18n', key);
        exportBtn.textContent = t(key);
    }

    const exportAllBtn = document.getElementById('editor-export-all-btn');
    if (exportAllBtn) {
        exportAllBtn.classList.toggle('is-hidden', !isMulti);
        exportAllBtn.hidden = !isMulti;
    }

    const addFilesBtn = document.getElementById('editor-add-files-btn');
    if (addFilesBtn) {
        addFilesBtn.classList.toggle('is-hidden', !hasProject);
        addFilesBtn.hidden = !hasProject;
    }
}

/** Wires File menu export actions. */
export function initExportUI() {
    document.getElementById('editor-export-file-btn')?.addEventListener('click', (event) => {
        event.preventDefault();
        if (event.currentTarget.classList.contains('menu-item-disabled')) return;
        exportFinalFile();
    });

    document.getElementById('editor-export-all-btn')?.addEventListener('click', (event) => {
        event.preventDefault();
        if (event.currentTarget.classList.contains('menu-item-disabled')) return;
        void exportAllFilesZip();
    });

    document.getElementById('editor-add-files-btn')?.addEventListener('click', (event) => {
        event.preventDefault();
        if (event.currentTarget.classList.contains('menu-item-disabled')) return;
        document.getElementById('addProjectFilesInput')?.click();
    });

    document.getElementById('addProjectFilesInput')?.addEventListener('change', async (event) => {
        const input = event.target;
        const files = input?.files ? [...input.files] : [];
        if (input) input.value = '';
        if (files.length) {
            await addFilesToCurrentProject(files);
        }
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
    document.addEventListener('keydown', (event) => {
        if (event.key !== 'Escape') return;
        const modal = document.getElementById('saveProjectModal');
        if (modal && !modal.classList.contains('hidden')) {
            event.preventDefault();
            closeSaveProject();
        }
    });

    updateExportMenuState();
}
