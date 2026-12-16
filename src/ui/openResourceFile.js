// A dropped .tmx or .tbx opens that memory or glossary on its own.

import { createProject, getDb } from '../core/db.js';
import { deleteStoredProject } from '../core/projectStore.js';
import { parseTmxToRows, importTmxContent } from '../core/tmStore.js';
import { parseTbxToRows, importTbxContent } from '../core/glossaryStore.js';
import { setState, resetProjectState } from '../core/state.js';
import { t } from '../core/i18n.js';

/**
 * @param {File} file
 * @param {string} message
 */
function fail(file, message) {
    const note = document.getElementById('drop-shot-note');
    if (note) {
        note.hidden = false;
        note.textContent = message;
    }
    const live = document.getElementById('drop-zone-live');
    if (live) live.textContent = message;
    console.error('[AlgoLoc:openResourceFile]', file?.name, message);
}

/**
 * Creates a project for this file, fills its memory or glossary, then opens that room.
 * @param {File} file
 */
export async function openDroppedResource(file) {
    const tmx = String(file?.name || '').toLowerCase().endsWith('.tmx');
    const text = await file.text();
    let parsed;
    try {
        parsed = tmx
            ? parseTmxToRows(text, { fileName: file.name, origin: 'Main' })
            : parseTbxToRows(text, { fileName: file.name, origin: 'Main' });
    } catch (error) {
        fail(file, t(tmx ? 'error_loading_tmx_file' : 'error_loading_tbx_file'));
        return;
    }
    if (!parsed?.rows?.length) {
        fail(file, t(tmx ? 'error_loading_tmx_file' : 'error_loading_tbx_file'));
        return;
    }

    const format = tmx ? 'tmx' : 'tbx';
    let projectId = 0;
    try {
        projectId = await createProject({
            name: file.name,
            fileName: file.name,
            format,
            sourceLang: parsed.sourceLang,
            targetLang: parsed.targetLang,
            documentBlocks: null
        });
        setState({
            currentProjectId: projectId,
            currentFileName: file.name,
            currentFileType: format,
            documentBlocks: null
        });
        if (tmx) await importTmxContent(text, { origin: 'Main', fileName: file.name });
        else await importTbxContent(text, { origin: 'Main', fileName: file.name });
        await getDb().projects.update(projectId, {
            sourceLang: parsed.sourceLang,
            targetLang: parsed.targetLang
        });
    } catch (error) {
        if (projectId) {
            await deleteStoredProject(projectId).catch(() => {});
            resetProjectState();
        }
        fail(file, error?.message || t(tmx ? 'error_loading_tmx_file' : 'error_loading_tbx_file'));
        return;
    }

    const url = new URL(window.location.href);
    url.searchParams.set('room', tmx ? 'memory' : 'glossary');
    url.searchParams.set('project', String(projectId));
    window.location.assign(url.toString());
}
