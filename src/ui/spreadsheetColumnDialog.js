// Minimal column picker for a spreadsheet that already has several columns.

import { t } from '../core/i18n.js';
import {
    columnChoiceLabel,
    columnChoices,
    guessColumnRoles,
    previewColumnRows
} from '../core/spreadsheetColumns.js';

/**
 * @param {string[][]} rows
 * @param {{ sheetCount?: number }} [options]
 * @returns {Promise<{ sourceCol: number, targetCol: number, headerRow: boolean } | null>}
 */
export function askSpreadsheetColumns(rows, options = {}) {
    const modal = document.getElementById('sheetColumnModal');
    const sourceSelect = document.getElementById('sheetColumnSource');
    const targetSelect = document.getElementById('sheetColumnTarget');
    const preview = document.getElementById('sheetColumnPreview');
    const previewSource = document.getElementById('sheetColumnPreviewSource');
    const previewTarget = document.getElementById('sheetColumnPreviewTarget');
    const sheetsNote = document.getElementById('sheetColumnSheets');
    const same = document.getElementById('sheetColumnSame');
    const openBtn = document.getElementById('sheetColumnOpen');
    const cancelBtn = document.getElementById('sheetColumnCancel');
    const closeBtn = document.getElementById('sheetColumnCloseBtn');
    if (!modal || !sourceSelect || !targetSelect || !preview || !openBtn || !cancelBtn) {
        return Promise.resolve(null);
    }

    const choices = columnChoices(rows);
    const guess = guessColumnRoles(rows);
    const sheetCount = options.sheetCount || 1;
    if (sheetsNote) {
        const severalSheets = sheetCount > 1;
        sheetsNote.textContent = severalSheets ? t('sheet_column_all_sheets') : '';
        sheetsNote.classList.toggle('is-hidden', !severalSheets);
    }

    fillSelect(sourceSelect, choices, guess.sourceCol);
    fillSelect(targetSelect, choices, guess.targetCol);

    const refresh = () => {
        const mapping = currentMapping(sourceSelect, targetSelect, guess.headerRow);
        const sameColumn = mapping.sourceCol === mapping.targetCol;
        same?.classList.toggle('is-hidden', !sameColumn);
        openBtn.disabled = sameColumn;
        const sourceChoice = choices.find((choice) => choice.index === mapping.sourceCol);
        const targetChoice = choices.find((choice) => choice.index === mapping.targetCol);
        if (previewSource) previewSource.textContent = sourceChoice ? columnChoiceLabel(sourceChoice) : '';
        if (previewTarget) previewTarget.textContent = targetChoice ? columnChoiceLabel(targetChoice) : '';
        renderPreview(preview, rows, mapping);
    };

    return new Promise((resolve) => {
        const finish = (value) => {
            sourceSelect.removeEventListener('change', refresh);
            targetSelect.removeEventListener('change', refresh);
            openBtn.removeEventListener('click', onOpen);
            cancelBtn.removeEventListener('click', onCancel);
            closeBtn?.removeEventListener('click', onCancel);
            document.removeEventListener('keydown', onKey);
            modal.classList.add('hidden');
            resolve(value);
        };
        const onOpen = () => {
            const mapping = currentMapping(sourceSelect, targetSelect, guess.headerRow);
            if (mapping.sourceCol === mapping.targetCol) return;
            finish(mapping);
        };
        const onCancel = () => finish(null);
        const onKey = (event) => {
            if (event.key === 'Escape') {
                event.preventDefault();
                onCancel();
            }
        };

        sourceSelect.addEventListener('change', refresh);
        targetSelect.addEventListener('change', refresh);
        openBtn.addEventListener('click', onOpen);
        cancelBtn.addEventListener('click', onCancel);
        closeBtn?.addEventListener('click', onCancel);
        document.addEventListener('keydown', onKey);
        refresh();
        modal.classList.remove('hidden');
        sourceSelect.focus();
    });
}

/**
 * @param {HTMLSelectElement} select
 * @param {Array<{ index: number, letter: string, header: string, sample: string }>} choices
 * @param {number} selected
 */
function fillSelect(select, choices, selected) {
    select.replaceChildren();
    choices.forEach((choice) => {
        const option = document.createElement('option');
        option.value = String(choice.index);
        option.textContent = columnChoiceLabel(choice);
        select.appendChild(option);
    });
    select.value = String(selected);
}

/**
 * @param {HTMLSelectElement} sourceSelect
 * @param {HTMLSelectElement} targetSelect
 * @param {boolean} headerRow
 */
function currentMapping(sourceSelect, targetSelect, headerRow) {
    return {
        sourceCol: Number(sourceSelect.value),
        targetCol: Number(targetSelect.value),
        headerRow
    };
}

/**
 * @param {HTMLElement} preview
 * @param {string[][]} rows
 * @param {{ sourceCol: number, targetCol: number, headerRow: boolean }} mapping
 */
function renderPreview(preview, rows, mapping) {
    preview.replaceChildren();
    previewColumnRows(rows, mapping).forEach((row) => {
        const tr = document.createElement('tr');
        const source = document.createElement('td');
        const target = document.createElement('td');
        source.textContent = row.source;
        if (row.target) {
            target.textContent = row.target;
        } else {
            target.textContent = t('sheet_column_empty');
            target.className = 'is-empty';
        }
        tr.append(source, target);
        preview.appendChild(tr);
    });
}
