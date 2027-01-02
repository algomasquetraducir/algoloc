// src/ui/projectRecents.js
// Recent working copies on the idle drop zone (IndexedDB, not downloaded files).

import { t, tp } from '../core/i18n.js';
import { getState, resetProjectState } from '../core/state.js';
import { listRecentProjects, deleteStoredProject, saveProjectWorkingCopy } from '../core/projectStore.js';
import { getDb } from '../core/db.js';
import {
    hydrateStoredProject,
    resetBinaryFileState,
    showMessage,
    confirmAsync
} from '../core/fileManager.js';
import { updateSaveButtonsState } from './interface.js';
import { updateExportMenuState } from './export.js';
import { hideEditorWorkspace } from './editorView.js';
import { isAutosavePending } from './autosave.js';
import { createInfoHintButton } from './aiDomHelpers.js';
import { formatStamp } from '../core/utils/datetime.js';

/**
 * Puts the open file back into Recent (Dexie) and shows the drop zone.
 */
export async function putAwayCurrentProject() {
    const { isCurrentAiJobLocked } = await import('../core/ai/aiJobLockStore.js');
    if (isCurrentAiJobLocked()) {
        const { pausePretranslateJob } = await import('../core/ai/aiJobRunner.js');
        pausePretranslateJob();
    }
    const projectId = getState('currentProjectId');
    if (projectId) {
        try {
            const { flushPendingEditorSaves } = await import('./editor.js');
            await flushPendingEditorSaves();
            await saveProjectWorkingCopy(projectId);
        } catch (error) {
            console.error('[AlgoLoc:putAwayCurrentProject]', error);
            // Still leave the editor so a bad formatState cannot trap the user.
        }
    }
    resetBinaryFileState();
    resetProjectState();
    hideEditorWorkspace();
    updateSaveButtonsState();
    updateExportMenuState();
    const { syncDocumentTitle } = await import('./pageTitle.js');
    syncDocumentTitle();
    await renderProjectRecents();
}

/** Drops a render that lost the race with a newer one. */
let recentsRender = 0;

/**
 * Renders the Recent list above the drop card. Hidden when there are none.
 * Startup calls this twice (init and the string refresh). The awaits used to
 * let both writes land, so the heading and the rows showed twice.
 */
export async function renderProjectRecents() {
    const host = document.getElementById('drop-recents');
    if (!host) return;
    const ticket = ++recentsRender;

    const recents = await listRecentProjects();
    if (ticket !== recentsRender) return;
    const dropContainer = document.getElementById('drop-zone-container');

    await syncExampleRow();
    if (ticket !== recentsRender) return;

    host.replaceChildren();
    if (!recents.length) {
        host.hidden = true;
        host.classList.add('is-hidden');
        dropContainer?.classList.remove('has-recents');
        return;
    }

    host.hidden = false;
    host.classList.remove('is-hidden');
    dropContainer?.classList.add('has-recents');

    const headingRow = document.createElement('div');
    headingRow.className = 'drop-recents-heading-row';

    const heading = document.createElement('h2');
    heading.className = 'drop-recents-heading';
    heading.id = 'drop-recents-heading';
    heading.textContent = t('editor_recents_heading');
    headingRow.appendChild(heading);
    headingRow.appendChild(createInfoHintButton(t('editor_recents_hint')));
    host.appendChild(headingRow);

    const list = document.createElement('ul');
    list.className = 'drop-recents-list';
    list.setAttribute('aria-labelledby', 'drop-recents-heading');

    recents.forEach((row, idx) => {
        const isMulti = Number(row.fileCount || 0) >= 2;
        const displayName = row.format === 'screenshots' && row.isSample
            ? t('shot_example')
            : (isMulti ? String(row.name || row.fileName || '').replace(/\s*\(\+\d+\)$/, '') : row.fileName);
        const item = document.createElement('li');
        item.className = idx >= 2 ? 'drop-recents-item drop-recents-item--extra' : 'drop-recents-item';

        const openBtn = document.createElement('button');
        openBtn.type = 'button';
        openBtn.className = 'drop-recents-open';
        openBtn.setAttribute('aria-label', t('editor_recents_open_aria', { name: displayName }));

        const info = document.createElement('span');
        info.className = 'drop-recents-info';

        const name = document.createElement('span');
        name.className = 'drop-recents-name';
        name.textContent = displayName;

        const meta = document.createElement('span');
        meta.className = 'drop-recents-meta';
        const langs = [row.sourceLang, row.targetLang].filter(Boolean).join(' → ');
        const when = formatStamp(row.lastModified, getState('currentLanguage'));
        const kindLabel = row.format === 'screenshots'
            ? t('editor_format_screenshots')
            : row.format === 'tmx'
                ? t('editor_format_memories')
                : row.format === 'tbx'
                    ? t('editor_format_glossaries')
                    : (row.format ? `.${row.format}` : '');
        const metaLead = row.format === 'screenshots' ? kindLabel : (langs || kindLabel);
        const metaParts = [];
        if (isMulti && row.format !== 'screenshots' && row.format !== 'tmx' && row.format !== 'tbx') {
            metaParts.push(tp('editor_recents_files_count', row.fileCount, { count: row.fileCount }));
        }
        if (metaLead) metaParts.push(metaLead);
        if (when) metaParts.push(when);
        meta.textContent = metaParts.join(' · ');
        if (when) {
            openBtn.setAttribute('aria-label', t('editor_recents_open_aria_dated', {
                name: displayName,
                when
            }));
        }

        info.appendChild(name);
        if (meta.textContent) info.appendChild(meta);
        openBtn.appendChild(info);

        const showProgress =
            row.progressPercent !== null &&
            row.progressPercent !== undefined &&
            row.format !== 'tmx' &&
            row.format !== 'tbx';
        let progressBarEl = null;
        if (showProgress) {
            const pctValue = Math.max(0, Math.min(100, Number(row.progressPercent) || 0));
            const pct = document.createElement('span');
            pct.className = 'drop-recents-pct';
            pct.textContent = t('format_percent', { value: pctValue });
            openBtn.appendChild(pct);

            progressBarEl = document.createElement('span');
            progressBarEl.className = 'drop-recents-progress-bar';
            progressBarEl.setAttribute('aria-hidden', 'true');
            progressBarEl.style.setProperty('--progress', `${pctValue}%`);
        }

        openBtn.addEventListener('click', (event) => {
            event.preventDefault();
            event.stopPropagation();
            void openRecentProject(row.id);
        });

        const removeBtn = document.createElement('button');
        removeBtn.type = 'button';
        removeBtn.className = 'drop-recents-remove';
        removeBtn.setAttribute('aria-label', t('editor_recents_remove_aria', { name: displayName }));
        removeBtn.textContent = '×';
        removeBtn.addEventListener('click', (event) => {
            event.preventDefault();
            event.stopPropagation();
            void removeRecentProject(row.id, displayName);
        });

        item.appendChild(openBtn);
        item.appendChild(removeBtn);
        if (progressBarEl) item.appendChild(progressBarEl);
        list.appendChild(item);
    });

    host.appendChild(list);

    if (recents.length > 2) {
        const toggleBtn = document.createElement('button');
        toggleBtn.type = 'button';
        toggleBtn.className = 'drop-recents-toggle';
        toggleBtn.setAttribute('aria-expanded', 'false');
        toggleBtn.textContent = t('editor_recents_show_all', { count: recents.length });
        toggleBtn.addEventListener('click', () => {
            const expanded = list.classList.toggle('is-expanded');
            toggleBtn.setAttribute('aria-expanded', expanded ? 'true' : 'false');
            toggleBtn.textContent = expanded
                ? t('editor_recents_show_fewer')
                : t('editor_recents_show_all', { count: recents.length });
        });
        host.appendChild(toggleBtn);
    }
}

/**
 * @param {number} projectId
 */
async function openRecentProject(projectId) {
    const { isCurrentAiJobLocked } = await import('../core/ai/aiJobLockStore.js');
    if (isCurrentAiJobLocked()) {
        const { pausePretranslateJob } = await import('../core/ai/aiJobRunner.js');
        pausePretranslateJob();
    }
    const project = await getDb().projects.get(Number(projectId));
    if (project?.format === 'screenshots') {
        const { openStoredScreenshots } = await import('./screenshotRoom.js');
        await openStoredScreenshots(project.id);
        return;
    }
    if (project?.format === 'tmx' || project?.format === 'tbx') {
        const url = new URL(window.location.href);
        url.searchParams.set('room', project.format === 'tbx' ? 'glossary' : 'memory');
        url.searchParams.set('project', String(project.id));
        window.location.assign(url.toString());
        return;
    }
    const ok = await hydrateStoredProject(projectId);
    if (!ok) {
        showMessage(t('editor_recents_resume_error'));
        await renderProjectRecents();
    }
}

/**
 * @param {number} projectId
 * @param {string} fileName
 */
async function removeRecentProject(projectId, fileName) {
    const ok = await confirmAsync(t('editor_recents_remove_confirm', { name: fileName || 'Untitled' }), {
        primaryLabel: t('editor_recents_remove_button'),
        character: 'pablo'
    });
    if (!ok) return;
    await deleteStoredProject(projectId);
    if (getState('currentProjectId') === projectId) {
        resetBinaryFileState();
        resetProjectState();
        hideEditorWorkspace();
        updateSaveButtonsState();
        updateExportMenuState();
    }
    await renderProjectRecents();
}

/**
 * Each sample button leaves once that sample is in this browser.
 * An empty library shows both again. Other projects leave the unused sample up.
 */
async function syncExampleRow() {
    const slot = document.getElementById('drop-example-slot');
    if (!slot) return;
    const rows = await getDb().projects.toArray();
    const hasHtml = rows.some((row) => String(row.fileName || '').toLowerCase() === 'example.html');
    const htmlBtn = document.getElementById('drop-sample-link');
    const invite = document.getElementById('drop-example-invite');
    if (htmlBtn) htmlBtn.hidden = hasHtml;
    if (invite) invite.hidden = hasHtml;
    slot.hidden = hasHtml;
}

/** Wires recents + a tab-close warning only while a Dexie write is in flight. */
export function initProjectRecents() {
    void renderProjectRecents();
    window.addEventListener('beforeunload', (event) => {
        if (!isAutosavePending()) return;
        event.preventDefault();
        event.returnValue = '';
    });
}
