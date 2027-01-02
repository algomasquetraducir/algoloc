// src/ui/fileSwitcher.js
// Progressive-disclosure file switcher dropdown + quiet end-of-file bar (2+ files only).

import { getState } from '../core/state.js';
import { t, tp } from '../core/i18n.js';
import { splitFilePath, combineFileSummaries } from '../core/projectFileUtils.js';
import { reorderProjectFile, removeProjectFile } from '../core/projectStore.js';
import { switchProjectFile, confirmAsync, showMessage } from '../core/fileManager.js';
import { isCurrentAiJobLocked } from '../core/ai/aiJobLockStore.js';
import { updateExportMenuState } from './export.js';

let initialized = false;
let popoverOpen = false;

/** Returns a locale-aware number formatter for the current UI language. */
function getNumberFormatter() {
    const lang = getState('currentLanguage') || 'en';
    const tag = lang === 'es' ? 'es' : lang === 'custom' ? undefined : lang;
    try {
        return new Intl.NumberFormat(tag);
    } catch {
        return new Intl.NumberFormat('en');
    }
}

/** @returns {Array<object>} */
function getFiles() {
    const files = getState('projectFiles');
    return Array.isArray(files) ? files : [];
}

/** Updates trigger button label, counter, and visibility (zero clutter on 1 file). */
export function refreshFileSwitcher() {
    const plainWrap = document.getElementById('stat-filename-wrap');
    const switcherWrap = document.getElementById('stat-file-switcher-wrap');
    const trigger = document.getElementById('stat-file-switcher');
    const files = getFiles();
    const isMulti = Boolean(getState('currentProjectId')) && files.length >= 2;

    if (!isMulti) {
        if (plainWrap) {
            plainWrap.classList.remove('is-hidden');
            plainWrap.hidden = false;
        }
        if (switcherWrap) {
            switcherWrap.classList.add('is-hidden');
            switcherWrap.hidden = true;
        }
        closeFileSwitcher({ restoreFocus: false });
        renderEndOfFileBar();
        return;
    }

    if (plainWrap) {
        plainWrap.classList.add('is-hidden');
        plainWrap.hidden = true;
    }
    if (switcherWrap) {
        switcherWrap.classList.remove('is-hidden');
        switcherWrap.hidden = false;
    }

    const activeFileId = Number(getState('currentFileId'));
    const activeIdx = Math.max(0, files.findIndex((f) => Number(f.id) === activeFileId));
    const activeFile = files[activeIdx] || files[0];
    const activePath = activeFile?.relativePath || activeFile?.fileName || getState('currentFileName') || '—';

    if (trigger) {
        trigger.setAttribute('aria-label', t('editor_file_switcher_aria'));
        trigger.setAttribute('aria-expanded', popoverOpen ? 'true' : 'false');
        trigger.replaceChildren();

        const pathSpan = document.createElement('span');
        pathSpan.className = 'stat-file-switcher-path';
        pathSpan.textContent = activePath;

        const counterSpan = document.createElement('span');
        counterSpan.className = 'stat-file-switcher-count';
        counterSpan.textContent = `${activeIdx + 1} / ${files.length}`;

        const chev = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        chev.setAttribute('viewBox', '0 0 24 24');
        chev.setAttribute('class', 'stat-file-switcher-chevron');
        chev.setAttribute('aria-hidden', 'true');
        const poly = document.createElementNS('http://www.w3.org/2000/svg', 'polyline');
        poly.setAttribute('points', '6 9 12 15 18 9');
        chev.appendChild(poly);

        trigger.append(pathSpan, counterSpan, chev);
    }

    if (popoverOpen) {
        renderPopoverContents();
    }
    renderEndOfFileBar();
}

/** Builds the popover list of files, reorder/remove controls, and Add files footer. */
function renderPopoverContents() {
    const popover = document.getElementById('file-switcher-popover');
    if (!popover) return;
    const files = getFiles();
    const projectId = Number(getState('currentProjectId'));
    const activeFileId = Number(getState('currentFileId'));
    const nf = getNumberFormatter();
    const combined = combineFileSummaries(files);

    popover.replaceChildren();

    const header = document.createElement('div');
    header.className = 'file-switcher-header';
    const title = document.createElement('span');
    title.className = 'file-switcher-title';
    title.textContent = t('editor_file_switcher_heading');
    const meta = document.createElement('span');
    meta.className = 'file-switcher-meta';
    meta.textContent = tp('editor_file_switcher_meta', files.length, {
        count: nf.format(files.length),
        words: nf.format(combined.totalWords)
    });
    header.append(title, meta);
    popover.appendChild(header);

    const list = document.createElement('ul');
    list.className = 'file-switcher-list';
    list.setAttribute('aria-label', t('editor_file_switcher_heading'));

    const jobLocked = isCurrentAiJobLocked();

    files.forEach((file, idx) => {
        const fid = Number(file.id);
        const isActive = fid === activeFileId;
        const relPath = file.relativePath || file.fileName || 'untitled';
        const { dir, base } = splitFilePath(relPath);
        const pct = Math.max(0, Math.min(100, Number(file.percentage ?? file.progressPercent ?? 0)));

        const item = document.createElement('li');
        item.className = isActive ? 'file-switcher-item is-active' : 'file-switcher-item';
        item.dataset.fileId = String(fid);

        const openBtn = document.createElement('button');
        openBtn.type = 'button';
        openBtn.className = 'file-switcher-open';
        openBtn.dataset.fileId = String(fid);
        if (isActive) openBtn.setAttribute('aria-current', 'true');

        const nameLine = document.createElement('span');
        nameLine.className = 'file-switcher-name';
        if (dir) {
            const dirSpan = document.createElement('span');
            dirSpan.className = 'file-switcher-dir';
            dirSpan.textContent = dir;
            nameLine.appendChild(dirSpan);
        }
        const baseSpan = document.createElement('span');
        baseSpan.className = 'file-switcher-base';
        baseSpan.textContent = base;
        nameLine.appendChild(baseSpan);

        const detailLine = document.createElement('span');
        detailLine.className = 'file-switcher-detail';
        const fmt = file.format ? file.format.toUpperCase() : '';
        const words = nf.format(Number(file.totalWords || 0));
        const wordsLabel = `${words} ${t('editor_stat_words_unit')}`;
        detailLine.textContent = fmt ? `${fmt} · ${wordsLabel}` : wordsLabel;

        const pctSpan = document.createElement('span');
        pctSpan.className = 'file-switcher-pct';
        pctSpan.textContent = t('format_percent', { value: pct });

        const infoWrap = document.createElement('span');
        infoWrap.className = 'file-switcher-info';
        infoWrap.append(nameLine, detailLine);

        openBtn.append(infoWrap, pctSpan);
        openBtn.addEventListener('click', () => {
            closeFileSwitcher({ restoreFocus: false });
            void switchProjectFile(fid);
        });

        const progressTrack = document.createElement('span');
        progressTrack.className = 'file-switcher-progress';
        progressTrack.setAttribute('aria-hidden', 'true');
        progressTrack.style.setProperty('--progress', `${pct}%`);

        const actions = document.createElement('div');
        actions.className = 'file-switcher-actions';

        const upBtn = document.createElement('button');
        upBtn.type = 'button';
        upBtn.className = 'file-switcher-action-btn';
        upBtn.dataset.move = 'up';
        upBtn.dataset.fileId = String(fid);
        upBtn.textContent = '↑';
        upBtn.disabled = idx === 0 || jobLocked;
        upBtn.setAttribute('aria-label', t('editor_file_move_up', { name: base }));
        upBtn.addEventListener('click', async (event) => {
            event.stopPropagation();
            if (idx === 0 || isCurrentAiJobLocked()) return;
            await reorderProjectFile(projectId, fid, 'up');
            refreshFileSwitcher();
            const movedItem = popover.querySelector(`.file-switcher-item[data-file-id="${fid}"]`);
            const nextBtn = movedItem?.querySelector('.file-switcher-action-btn[data-move="up"]:not(:disabled)')
                || movedItem?.querySelector('.file-switcher-action-btn[data-move="down"]:not(:disabled)')
                || movedItem?.querySelector('.file-switcher-open');
            nextBtn?.focus();
        });

        const downBtn = document.createElement('button');
        downBtn.type = 'button';
        downBtn.className = 'file-switcher-action-btn';
        downBtn.dataset.move = 'down';
        downBtn.dataset.fileId = String(fid);
        downBtn.textContent = '↓';
        downBtn.disabled = idx === files.length - 1 || jobLocked;
        downBtn.setAttribute('aria-label', t('editor_file_move_down', { name: base }));
        downBtn.addEventListener('click', async (event) => {
            event.stopPropagation();
            if (idx === files.length - 1 || isCurrentAiJobLocked()) return;
            await reorderProjectFile(projectId, fid, 'down');
            refreshFileSwitcher();
            const movedItem = popover.querySelector(`.file-switcher-item[data-file-id="${fid}"]`);
            const nextBtn = movedItem?.querySelector('.file-switcher-action-btn[data-move="down"]:not(:disabled)')
                || movedItem?.querySelector('.file-switcher-action-btn[data-move="up"]:not(:disabled)')
                || movedItem?.querySelector('.file-switcher-open');
            nextBtn?.focus();
        });

        const removeBtn = document.createElement('button');
        removeBtn.type = 'button';
        removeBtn.className = 'file-switcher-action-btn file-switcher-remove-btn';
        removeBtn.textContent = '×';
        removeBtn.disabled = jobLocked;
        removeBtn.setAttribute('aria-label', t('editor_file_remove', { name: base }));
        removeBtn.addEventListener('click', async (event) => {
            event.stopPropagation();
            if (isCurrentAiJobLocked()) {
                showMessage(t('editor_ai_job_lock_banner'));
                return;
            }
            closeFileSwitcher({ restoreFocus: false });
            const ok = await confirmAsync(t('editor_file_remove_confirm', { name: relPath }), {
                primaryLabel: t('editor_file_remove_button'),
                character: 'pablo'
            });
            if (!ok) return;
            const res = await removeProjectFile(projectId, fid);
            if (!res.removed) return;
            if (fid === activeFileId && res.nextActiveFileId) {
                await switchProjectFile(res.nextActiveFileId);
            } else {
                const { updateStatsDisplay } = await import('./stats.js');
                updateStatsDisplay();
                refreshFileSwitcher();
                updateExportMenuState();
            }
        });

        actions.append(upBtn, downBtn, removeBtn);
        item.append(openBtn, actions, progressTrack);
        list.appendChild(item);
    });

    popover.appendChild(list);

    const footer = document.createElement('div');
    footer.className = 'file-switcher-footer';
    const addBtn = document.createElement('button');
    addBtn.type = 'button';
    addBtn.className = 'btn-secondary btn-panel-action file-switcher-add-btn';
    addBtn.textContent = t('editor_add_files_to_project');
    addBtn.addEventListener('click', () => {
        closeFileSwitcher({ restoreFocus: false });
        document.getElementById('addProjectFilesInput')?.click();
    });
    footer.appendChild(addBtn);
    popover.appendChild(footer);
}

/** Computes viewport coordinates for the fixed file-switcher popover beneath its trigger. */
function positionFileSwitcherPopover() {
    const popover = document.getElementById('file-switcher-popover');
    const trigger = document.getElementById('stat-file-switcher');
    if (!popover || !trigger || popover.hidden) return;
    const rect = trigger.getBoundingClientRect();
    const popWidth = Math.min(360, window.innerWidth - 24);
    const centeredLeft = rect.left + rect.width / 2 - popWidth / 2;
    const paneRight = document.getElementById('pane-right');
    const paneRightLeft = paneRight && !paneRight.classList.contains('is-hidden')
        ? paneRight.getBoundingClientRect().left
        : window.innerWidth;
    const maxLeft = Math.max(12, Math.min(window.innerWidth - popWidth - 12, paneRightLeft - popWidth - 8));
    const left = Math.max(12, Math.min(centeredLeft, maxLeft));
    const top = Math.max(8, Math.round(rect.bottom + 6));
    popover.style.setProperty('--switcher-top', `${top}px`);
    popover.style.setProperty('--switcher-left', `${Math.round(left)}px`);
    popover.style.setProperty('--switcher-width', `${Math.round(popWidth)}px`);
}

/** Opens the file switcher popover. */
export function openFileSwitcher() {
    const files = getFiles();
    if (files.length < 2) return;
    const popover = document.getElementById('file-switcher-popover');
    const trigger = document.getElementById('stat-file-switcher');
    if (!popover || !trigger) return;

    popoverOpen = true;
    renderPopoverContents();
    popover.tabIndex = -1;
    popover.hidden = false;
    popover.classList.remove('is-hidden');
    positionFileSwitcherPopover();
    trigger.setAttribute('aria-expanded', 'true');

    popover.focus({ preventScroll: true });
}

/**
 * Closes the file switcher popover.
 * @param {{ restoreFocus?: boolean }} [options]
 */
export function closeFileSwitcher(options = {}) {
    const { restoreFocus = false } = options;
    const popover = document.getElementById('file-switcher-popover');
    const trigger = document.getElementById('stat-file-switcher');
    const wasOpen = popoverOpen;
    popoverOpen = false;
    if (popover) {
        popover.hidden = true;
        popover.classList.add('is-hidden');
    }
    if (trigger) {
        trigger.setAttribute('aria-expanded', 'false');
        if (wasOpen && restoreFocus) trigger.focus();
    }
}

/**
 * Switches to the previous (`-1`) or next (`+1`) file inside a multi-file project.
 * @param {-1|1} delta
 * @returns {Promise<boolean>}
 */
export async function switchToAdjacentFile(delta) {
    const files = getFiles();
    if (files.length < 2) return false;
    const activeFileId = Number(getState('currentFileId'));
    const idx = files.findIndex((f) => Number(f.id) === activeFileId);
    if (idx === -1) return false;
    const nextIdx = idx + delta;
    if (nextIdx < 0 || nextIdx >= files.length) return false;
    return switchProjectFile(Number(files[nextIdx].id));
}

/** Renders the quiet end-of-file navigation strip below the segment list (2+ files only). */
export function renderEndOfFileBar() {
    const bar = document.getElementById('editor-eof-bar');
    if (!bar) return;
    const files = getFiles();
    const isMulti = Boolean(getState('currentProjectId')) && files.length >= 2;

    if (!isMulti) {
        bar.hidden = true;
        bar.classList.add('is-hidden');
        bar.replaceChildren();
        return;
    }

    const activeFileId = Number(getState('currentFileId'));
    const idx = Math.max(0, files.findIndex((f) => Number(f.id) === activeFileId));
    const activeFile = files[idx] || files[0];
    const prevFile = idx > 0 ? files[idx - 1] : null;
    const nextFile = idx < files.length - 1 ? files[idx + 1] : null;

    bar.replaceChildren();
    bar.hidden = false;
    bar.classList.remove('is-hidden');

    const prevSlot = document.createElement('div');
    prevSlot.className = 'editor-eof-slot editor-eof-slot--prev';
    if (prevFile) {
        const prevBtn = document.createElement('button');
        prevBtn.type = 'button';
        prevBtn.className = 'editor-eof-btn';
        prevBtn.textContent = t('editor_eof_prev', {
            name: splitFilePath(prevFile.relativePath || prevFile.fileName).base
        });
        prevBtn.addEventListener('click', () => {
            void switchProjectFile(Number(prevFile.id));
        });
        prevSlot.appendChild(prevBtn);
    }

    const currentLabel = document.createElement('span');
    currentLabel.className = 'editor-eof-current';
    currentLabel.textContent = t('editor_eof_label', {
        name: activeFile?.relativePath || activeFile?.fileName || ''
    });

    const nextSlot = document.createElement('div');
    nextSlot.className = 'editor-eof-slot editor-eof-slot--next';
    if (nextFile) {
        const nextBtn = document.createElement('button');
        nextBtn.type = 'button';
        nextBtn.className = 'editor-eof-btn';
        nextBtn.textContent = t('editor_eof_next', {
            name: splitFilePath(nextFile.relativePath || nextFile.fileName).base
        });
        nextBtn.addEventListener('click', () => {
            void switchProjectFile(Number(nextFile.id));
        });
        nextSlot.appendChild(nextBtn);
    }

    bar.append(prevSlot, currentLabel, nextSlot);
}

/** Wires file switcher trigger, outside-click dismissal, and keyboard navigation. */
export function initFileSwitcher() {
    if (initialized) return;
    initialized = true;

    const trigger = document.getElementById('stat-file-switcher');
    const popover = document.getElementById('file-switcher-popover');

    trigger?.addEventListener('click', (event) => {
        event.stopPropagation();
        if (popoverOpen) closeFileSwitcher({ restoreFocus: false });
        else openFileSwitcher();
    });

    popover?.addEventListener('keydown', (event) => {
        if (event.key === 'Escape') {
            event.preventDefault();
            event.stopPropagation();
            closeFileSwitcher({ restoreFocus: true });
            return;
        }
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            const buttons = [...popover.querySelectorAll('.file-switcher-open')];
            if (!buttons.length) return;
            event.preventDefault();
            const currentIdx = buttons.indexOf(document.activeElement);
            const delta = event.key === 'ArrowDown' ? 1 : -1;
            const nextIdx = currentIdx === -1
                ? (event.key === 'ArrowDown' ? 0 : buttons.length - 1)
                : (currentIdx + delta + buttons.length) % buttons.length;
            buttons[nextIdx].focus();
        }
    });

    document.addEventListener('click', (event) => {
        if (!popoverOpen) return;
        const wrap = document.getElementById('stat-file-switcher-wrap');
        if (wrap && !wrap.contains(event.target)) {
            closeFileSwitcher({ restoreFocus: false });
        }
    });

    document.addEventListener('keydown', (event) => {
        if (popoverOpen && event.key === 'Escape') {
            event.preventDefault();
            closeFileSwitcher({ restoreFocus: true });
        }
    });

    window.addEventListener('resize', () => {
        if (popoverOpen) positionFileSwitcherPopover();
    });

    refreshFileSwitcher();
}
