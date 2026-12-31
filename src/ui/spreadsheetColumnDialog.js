// Minimal column picker for a spreadsheet that already has several columns.

import { t } from '../core/i18n.js';
import { getListPickerRoot, replaceSelectWithListPicker, setListPickerOptions } from './listPicker.js';
import {
    columnChoiceLabel,
    columnChoices,
    guessColumnRoles,
    previewColumnRows
} from '../core/spreadsheetColumns.js';

/**
 * @param {string[][]} rows
 * @param {{ sheetCount?: number }} [options]
 * @returns {Promise<{ sourceCol: number, targetCol: number, maxCharsCol: number, maxLinesCol: number, contextCol: number, headerRow: boolean } | null>}
 */
export function askSpreadsheetColumns(rows, options = {}) {
    const modal = document.getElementById('sheetColumnModal');
    const sourceHost = document.getElementById('sheetColumnSource');
    const targetHost = document.getElementById('sheetColumnTarget');
    const maxCharsHost = document.getElementById('sheetColumnMaxChars');
    const maxLinesHost = document.getElementById('sheetColumnMaxLines');
    const contextHost = document.getElementById('sheetColumnContext');
    const limitsDetails = document.getElementById('sheetColumnLimitsDetails');
    const preview = document.getElementById('sheetColumnPreview');
    const previewSource = document.getElementById('sheetColumnPreviewSource');
    const previewTarget = document.getElementById('sheetColumnPreviewTarget');
    const previewContext = document.getElementById('sheetColumnPreviewContext');
    const previewLimit = document.getElementById('sheetColumnPreviewLimit');
    const sheetsNote = document.getElementById('sheetColumnSheets');
    const same = document.getElementById('sheetColumnSame');
    const openBtn = document.getElementById('sheetColumnOpen');
    const cancelBtn = document.getElementById('sheetColumnCancel');
    const closeBtn = document.getElementById('sheetColumnCloseBtn');
    if (!modal || !sourceHost || !targetHost || !preview || !openBtn || !cancelBtn) {
        return Promise.resolve(null);
    }

    // Upgrade native <select> elements to AlgoLoc's branded list picker (single crisp chevron, no WebView double-arrow).
    [sourceHost, targetHost, maxCharsHost, maxLinesHost, contextHost].forEach((host) => {
        if (host?.tagName === 'SELECT') {
            replaceSelectWithListPicker(host, { className: 'list-picker--sheet-col' });
        }
    });
    const sourceSelect = document.getElementById('sheetColumnSource') || sourceHost;
    const targetSelect = document.getElementById('sheetColumnTarget') || targetHost;
    const maxCharsSelect = document.getElementById('sheetColumnMaxChars') || maxCharsHost;
    const maxLinesSelect = document.getElementById('sheetColumnMaxLines') || maxLinesHost;
    const contextSelect = document.getElementById('sheetColumnContext') || contextHost;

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
    if (maxCharsSelect) fillOptionalSelect(maxCharsSelect, choices, guess.maxCharsCol ?? -1);
    if (maxLinesSelect) fillOptionalSelect(maxLinesSelect, choices, guess.maxLinesCol ?? -1);
    if (contextSelect) fillOptionalSelect(contextSelect, choices, guess.contextCol ?? -1);
    if (limitsDetails instanceof HTMLDetailsElement) {
        limitsDetails.open =
            (guess.maxCharsCol ?? -1) >= 0 ||
            (guess.maxLinesCol ?? -1) >= 0 ||
            (guess.contextCol ?? -1) >= 0;
    }

    const refresh = () => {
        const mapping = currentMapping(sourceSelect, targetSelect, maxCharsSelect, maxLinesSelect, contextSelect, guess.headerRow);
        const sameColumn = mapping.sourceCol === mapping.targetCol;
        same?.classList.toggle('is-hidden', !sameColumn);
        openBtn.disabled = sameColumn;
        const sourceChoice = choices.find((choice) => choice.index === mapping.sourceCol);
        const targetChoice = choices.find((choice) => choice.index === mapping.targetCol);
        const contextChoice = choices.find((choice) => choice.index === mapping.contextCol);
        const maxCharsChoice = choices.find((choice) => choice.index === mapping.maxCharsCol);
        const maxLinesChoice = choices.find((choice) => choice.index === mapping.maxLinesCol);
        const previewRows = previewColumnRows(rows, mapping);
        const showContextCol = mapping.contextCol >= 0;
        const showLimitCol = mapping.maxCharsCol >= 0
            || mapping.maxLinesCol >= 0
            || previewRows.some((row) => Boolean(row.limitText));
        if (previewSource) previewSource.textContent = sourceChoice ? columnChoiceLabel(sourceChoice) : '';
        if (previewTarget) previewTarget.textContent = targetChoice ? columnChoiceLabel(targetChoice) : '';
        if (previewContext) {
            previewContext.textContent = contextChoice
                ? columnChoiceLabel(contextChoice)
                : t('sheet_column_preview_context');
            previewContext.classList.toggle('is-hidden', !showContextCol);
        }
        if (previewLimit) {
            const limitLetters = [maxCharsChoice?.letter, maxLinesChoice?.letter]
                .filter(Boolean)
                .filter((letter, i, arr) => arr.indexOf(letter) === i);
            previewLimit.textContent = limitLetters.length
                ? `${limitLetters.join(', ')} · ${t('sheet_column_preview_limit')}`
                : t('sheet_column_preview_limit');
            previewLimit.classList.toggle('is-hidden', !showLimitCol);
        }
        renderPreview(preview, previewRows, showContextCol, showLimitCol);
    };

    return new Promise((resolve) => {
        const finish = (value) => {
            sourceSelect.removeEventListener('change', refresh);
            targetSelect.removeEventListener('change', refresh);
            maxCharsSelect?.removeEventListener('change', refresh);
            maxLinesSelect?.removeEventListener('change', refresh);
            contextSelect?.removeEventListener('change', refresh);
            openBtn.removeEventListener('click', onOpen);
            cancelBtn.removeEventListener('click', onCancel);
            closeBtn?.removeEventListener('click', onCancel);
            document.removeEventListener('keydown', onKey);
            modal.classList.add('hidden');
            resolve(value);
        };
        const onOpen = () => {
            const mapping = currentMapping(sourceSelect, targetSelect, maxCharsSelect, maxLinesSelect, contextSelect, guess.headerRow);
            if (mapping.sourceCol === mapping.targetCol) return;
            finish(mapping);
        };
        const onCancel = () => finish(null);
        const onKey = (event) => {
            if (event.key === 'Escape') {
                if (document.querySelector('.list-picker.is-open')) return;
                event.preventDefault();
                onCancel();
            }
        };

        sourceSelect.addEventListener('change', refresh);
        targetSelect.addEventListener('change', refresh);
        maxCharsSelect?.addEventListener('change', refresh);
        maxLinesSelect?.addEventListener('change', refresh);
        contextSelect?.addEventListener('change', refresh);
        openBtn.addEventListener('click', onOpen);
        cancelBtn.addEventListener('click', onCancel);
        closeBtn?.addEventListener('click', onCancel);
        document.addEventListener('keydown', onKey);
        refresh();
        modal.classList.remove('hidden');
        if (guess.sourceCol !== guess.targetCol) {
            openBtn.focus();
        } else {
            sourceSelect.focus();
        }
    });
}

/**
 * @param {HTMLElement} control
 * @param {Array<{ index: number, letter: string, header: string, sample: string }>} choices
 * @param {number} selected
 */
function fillSelect(control, choices, selected) {
    const picker = getListPickerRoot(control);
    if (picker) {
        setListPickerOptions(picker, choices.map((choice) => ({
            value: String(choice.index),
            label: columnChoiceLabel(choice)
        })));
        control.value = String(selected);
        return;
    }
    control.replaceChildren();
    choices.forEach((choice) => {
        const option = document.createElement('option');
        option.value = String(choice.index);
        option.textContent = columnChoiceLabel(choice);
        control.appendChild(option);
    });
    control.value = String(selected);
}

/**
 * @param {HTMLElement} control
 * @param {Array<{ index: number, letter: string, header: string, sample: string }>} choices
 * @param {number} selected
 */
function fillOptionalSelect(control, choices, selected) {
    const nextVal = choices.some((c) => c.index === selected) ? String(selected) : '-1';
    const picker = getListPickerRoot(control);
    if (picker) {
        setListPickerOptions(picker, [
            { value: '-1', label: t('sheet_column_none') },
            ...choices.map((choice) => ({
                value: String(choice.index),
                label: columnChoiceLabel(choice)
            }))
        ]);
        control.value = nextVal;
        return;
    }
    control.replaceChildren();
    const noneOption = document.createElement('option');
    noneOption.value = '-1';
    noneOption.textContent = t('sheet_column_none');
    control.appendChild(noneOption);
    choices.forEach((choice) => {
        const option = document.createElement('option');
        option.value = String(choice.index);
        option.textContent = columnChoiceLabel(choice);
        control.appendChild(option);
    });
    control.value = nextVal;
}

/**
 * @param {HTMLSelectElement} sourceSelect
 * @param {HTMLSelectElement} targetSelect
 * @param {HTMLSelectElement | null} maxCharsSelect
 * @param {HTMLSelectElement | null} maxLinesSelect
 * @param {HTMLSelectElement | null} contextSelect
 * @param {boolean} headerRow
 */
function currentMapping(sourceSelect, targetSelect, maxCharsSelect, maxLinesSelect, contextSelect, headerRow) {
    return {
        sourceCol: Number(sourceSelect.value),
        targetCol: Number(targetSelect.value),
        maxCharsCol: maxCharsSelect ? Number(maxCharsSelect.value) : -1,
        maxLinesCol: maxLinesSelect ? Number(maxLinesSelect.value) : -1,
        contextCol: contextSelect ? Number(contextSelect.value) : -1,
        headerRow
    };
}

/**
 * @param {HTMLElement} preview
 * @param {Array<{ source: string, target: string, contextText: string, limitText: string }>} previewRows
 * @param {boolean} showContextCol
 * @param {boolean} showLimitCol
 */
function renderPreview(preview, previewRows, showContextCol, showLimitCol) {
    preview.replaceChildren();
    previewRows.forEach((row) => {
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
        if (showContextCol) {
            const contextCell = document.createElement('td');
            contextCell.className = row.contextText ? 'sheet-column-preview-context-cell' : 'is-empty';
            contextCell.textContent = row.contextText || '—';
            tr.appendChild(contextCell);
        }
        if (showLimitCol) {
            const limitCell = document.createElement('td');
            limitCell.className = row.limitText ? 'sheet-column-preview-limit-cell' : 'is-empty';
            limitCell.textContent = row.limitText || '—';
            tr.appendChild(limitCell);
        }
        preview.appendChild(tr);
    });
}
