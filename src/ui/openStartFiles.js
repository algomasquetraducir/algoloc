// Start screen: a document opens the editor. A screenshot folder or pictures open the screenshot room.

import { loadFiles, detectFileType } from '../core/fileManager.js';
import { isImageFile, screenshotDropPlan } from '../core/screenshotPairs.js';
import { isTmImportFile } from '../core/resourceImport.js';
import { isValidAlgolocZipBytes } from '../core/algolocSchema.js';
import { t } from '../core/i18n.js';

/**
 * Skip Finder junk and other hidden names from a dropped folder.
 * @param {{ name?: string }|null|undefined} file
 */
export function isVisibleDropFile(file) {
    const raw = String(file?.name || '');
    const base = raw.includes('/') ? raw.slice(raw.lastIndexOf('/') + 1) : raw;
    if (!base || base === '.' || base === '..') return false;
    if (base.startsWith('.')) return false;
    if (base === 'Thumbs.db' || base === 'desktop.ini') return false;
    return true;
}

/**
 * @param {FileSystemEntry} entry
 * @returns {Promise<File[]>}
 */
function readEntry(entry) {
    return new Promise((resolve) => {
        if (!entry) {
            resolve([]);
            return;
        }
        if (entry.isFile) {
            const base = String(entry.name || '');
            if (base.startsWith('.') || base === 'Thumbs.db' || base === 'desktop.ini') {
                resolve([]);
                return;
            }
            const relPath = String(entry.fullPath || '').replace(/^\/+/, '');
            entry.file((file) => {
                if (relPath && !file.webkitRelativePath) {
                    try {
                        Object.defineProperty(file, '_relativePath', {
                            value: relPath,
                            configurable: true
                        });
                    } catch {
                        // Ignore read-only environments; pairing falls back to file.name.
                    }
                }
                resolve([file]);
            }, () => resolve([]));
            return;
        }
        if (!entry.isDirectory) {
            resolve([]);
            return;
        }
        if (String(entry.name || '').startsWith('.')) {
            resolve([]);
            return;
        }
        const reader = entry.createReader();
        const files = [];
        const readBatch = () => {
            reader.readEntries(async (batch) => {
                if (!batch?.length) {
                    resolve(files);
                    return;
                }
                for (const child of batch) {
                    files.push(...await readEntry(child));
                }
                readBatch();
            }, () => resolve(files));
        };
        readBatch();
    });
}

/**
 * @param {DataTransfer|null|undefined} dataTransfer
 * @returns {Promise<File[]>}
 */
export async function filesFromDataTransfer(dataTransfer) {
    const items = [...(dataTransfer?.items || [])];
    const entries = items.map((item) => item.webkitGetAsEntry?.()).filter(Boolean);
    if (entries.some((entry) => entry.isDirectory)) {
        const files = [];
        for (const entry of entries) {
            files.push(...await readEntry(entry));
        }
        return files.filter(isVisibleDropFile);
    }
    return [...(dataTransfer?.files || [])].filter(isVisibleDropFile);
}

/**
 * @param {string} message
 */
function showDropNote(message) {
    const note = document.getElementById('drop-shot-note');
    if (note) {
        note.hidden = false;
        note.textContent = message;
    }
    const live = document.getElementById('drop-zone-live');
    if (live) live.textContent = message;
}

function clearDropNote() {
    const note = document.getElementById('drop-shot-note');
    if (note) {
        note.hidden = true;
        note.textContent = '';
    }
}

/**
 * @param {FileList|File[]} fileList
 */
export async function openStartFiles(fileList) {
    const files = [...(fileList || [])].filter(isVisibleDropFile);
    if (!files.length) {
        showDropNote(t('shot_drop_need_pair'));
        return;
    }

    const images = files.filter(isImageFile);
    const others = files.filter((file) => !isImageFile(file));
    if (images.length && !others.length) {
        clearDropNote();
        const sourceEl = document.getElementById('drop-src-lang');
        const targetEl = document.getElementById('drop-tgt-lang');
        const plan = screenshotDropPlan(images, {
            sourceLang: sourceEl?.value || sourceEl?.dataset?.value || '',
            targetLang: targetEl?.value || targetEl?.dataset?.value || ''
        });
        const sourceLang = plan.detectedSourceLang || sourceEl?.value || sourceEl?.dataset?.value || '';
        const targetLang = plan.detectedTargetLang || targetEl?.value || targetEl?.dataset?.value || '';
        const { openScreenshotFiles } = await import('./screenshotRoom.js');
        await openScreenshotFiles(plan.needsSetup ? plan.unmatched : plan.pairs, {
            setup: plan.needsSetup,
            initialPairs: plan.needsSetup ? plan.pairs : [],
            sourceLang,
            targetLang
        });
        return;
    }

    if (files.length === 1 && isTmImportFile(files[0])) {
        clearDropNote();
        const { openDroppedResource } = await import('./openResourceFile.js');
        await openDroppedResource(files[0]);
        return;
    }

    if (files.length === 1 && String(files[0].name || '').toLowerCase().endsWith('.tbx')) {
        clearDropNote();
        const { openDroppedResource } = await import('./openResourceFile.js');
        await openDroppedResource(files[0]);
        return;
    }

    if (!others.length) {
        showDropNote(t('shot_drop_need_pair'));
        return;
    }

    // Single .algoloc bundle (or .zip re-exported as .algoloc bundle)
    if (others.length === 1) {
        const single = others[0];
        const lower = String(single.name || '').toLowerCase();
        if (detectFileType(single.name) === 'algoloc') {
            clearDropNote();
            await loadFiles([single]);
            return;
        }
        if (lower.endsWith('.zip')) {
            try {
                if (await isValidAlgolocZipBytes(await single.arrayBuffer())) {
                    clearDropNote();
                    await loadFiles([single]);
                    return;
                }
            } catch {
                /* fall through */
            }
        }
    }

    // Partition mixed drops: translatable source files + optional .tmx/.tbx + unsupported skips (incl. stray images).
    const translatable = [];
    const extraTmxFiles = [];
    const extraTbxFiles = [];
    const skippedNames = images.map((img) => img.name);

    for (const file of others) {
        const lower = String(file.name || '').toLowerCase();
        if (isTmImportFile(file)) {
            extraTmxFiles.push(file);
            continue;
        }
        if (lower.endsWith('.tbx')) {
            extraTbxFiles.push(file);
            continue;
        }
        const detected = detectFileType(file.name);
        if (detected && detected !== 'algoloc') {
            translatable.push(file);
        } else {
            skippedNames.push(file.name);
        }
    }

    clearDropNote();
    if (!translatable.length) {
        await loadFiles(others);
        return;
    }

    await loadFiles(translatable, {
        extraTmxFiles,
        extraTbxFiles,
        skippedNames
    });
}
