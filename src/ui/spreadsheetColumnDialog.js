// Header-driven column picker for spreadsheets with multiple columns or sheets.
// One calm role dropdown per column header; zero conflicts, automatic swap.

import { t, tp } from '../core/i18n.js';
import {
    createListPicker,
    getListPickerRoot,
    replaceSelectWithListPicker,
    setListPickerOptions
} from './listPicker.js';
import {
    clipSample,
    columnLetter,
    guessColumnRoles,
    previewAllColumnsGrid,
    summarizeImportableSegments
} from '../core/spreadsheetColumns.js';

/**
 * @typedef {'skip'|'source'|'target'|'key'|'context'|'maxChars'|'maxLines'} ColumnRole
 */

/** @type {Array<{ value: ColumnRole, labelKey: string }>} */
const ROLE_OPTIONS = [
    { value: 'skip', labelKey: 'sheet_column_role_skip' },
    { value: 'source', labelKey: 'sheet_column_role_source' },
    { value: 'target', labelKey: 'sheet_column_role_target' },
    { value: 'key', labelKey: 'sheet_column_key' },
    { value: 'context', labelKey: 'sheet_column_context' },
    { value: 'maxChars', labelKey: 'sheet_column_max_chars' },
    { value: 'maxLines', labelKey: 'sheet_column_max_lines' }
];

const ROLE_TO_FIELD = {
    source: 'sourceCol',
    target: 'targetCol',
    key: 'keyCol',
    context: 'contextCol',
    maxChars: 'maxCharsCol',
    maxLines: 'maxLinesCol'
};

const REDUNDANT_HEADER_LABELS = {
    source: ['source', 'src', 'origen', 'fuente', 'original'],
    target: ['target', 'tgt', 'translation', 'traduccion', 'destino', 'meta'],
    key: ['key', 'id', 'string id', 'stringid', 'msgctxt', 'identifier', 'clave', 'id de cadena'],
    context: ['context', 'contexto', 'notes', 'notas', 'note', 'nota', 'comment', 'comments', 'comentario', 'comentarios', 'context or notes', 'contexto o notas'],
    maxChars: ['max chars', 'max char', 'maxchars', 'max length', 'maxlength', 'char limit', 'max caracteres', 'limite de caracteres'],
    maxLines: ['max lines', 'max line', 'maxlines', 'line limit', 'max lineas', 'limite de lineas']
};

/**
 * Normalizes a header or role label for deduplication matching.
 * @param {string} text
 * @returns {string}
 */
function normalizeChipMatch(text) {
    return String(text || '')
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-z0-9]+/g, ' ')
        .trim();
}

/**
 * Formats the value portion of a summary chip, omitting the header text when it repeats the role.
 * @param {number} colIdx
 * @param {string} header
 * @param {ColumnRole} role
 * @param {string} roleLabel
 * @param {string} missingLabel
 * @returns {string}
 */
export function formatColumnChipValue(colIdx, header, role, roleLabel, missingLabel = '') {
    if (colIdx < 0) return missingLabel;
    const letter = columnLetter(colIdx);
    const hdr = String(header || '').trim();
    if (!hdr) return letter;
    const normHdr = normalizeChipMatch(hdr);
    const normRole = normalizeChipMatch(roleLabel);
    if (normHdr && (normHdr === normRole || REDUNDANT_HEADER_LABELS[role]?.includes(normHdr))) {
        return letter;
    }
    return `${letter} · ${clipSample(hdr, 18)}`;
}

/**
 * @param {string[][]} rows
 * @returns {boolean}
 */
function sheetHasText(rows) {
    return (rows || []).some((row) => Array.isArray(row) && row.some((cell) => String(cell || '').trim() !== ''));
}

/**
 * Returns the active role for a column index.
 * @param {{ sourceCol: number, targetCol: number, keyCol: number, contextCol: number, maxCharsCol: number, maxLinesCol: number }} mapping
 * @param {number} colIndex
 * @returns {ColumnRole}
 */
function roleForColumn(mapping, colIndex) {
    if (colIndex === mapping.sourceCol) return 'source';
    if (colIndex === mapping.targetCol) return 'target';
    if (colIndex === mapping.keyCol) return 'key';
    if (colIndex === mapping.contextCol) return 'context';
    if (colIndex === mapping.maxCharsCol) return 'maxChars';
    if (colIndex === mapping.maxLinesCol) return 'maxLines';
    return 'skip';
}

/**
 * Conflict-free role assignment: swaps Source and Target cleanly when crossed,
 * moves any optional/primary role off its previous column, and clears prior role
 * on the target column.
 * @param {{ sourceCol: number, targetCol: number, keyCol: number, contextCol: number, maxCharsCol: number, maxLinesCol: number }} mapping
 * @param {number} colIndex
 * @param {ColumnRole} nextRole
 */
function assignColumnRole(mapping, colIndex, nextRole) {
    const clearCol = (target) => {
        if (mapping.sourceCol === target) mapping.sourceCol = -1;
        if (mapping.targetCol === target) mapping.targetCol = -1;
        if (mapping.keyCol === target) mapping.keyCol = -1;
        if (mapping.contextCol === target) mapping.contextCol = -1;
        if (mapping.maxCharsCol === target) mapping.maxCharsCol = -1;
        if (mapping.maxLinesCol === target) mapping.maxLinesCol = -1;
    };

    if (nextRole === 'skip') {
        clearCol(colIndex);
        return;
    }

    if (nextRole === 'source' && colIndex === mapping.targetCol) {
        mapping.targetCol = mapping.sourceCol;
        mapping.sourceCol = colIndex;
        return;
    }

    if (nextRole === 'target' && colIndex === mapping.sourceCol) {
        mapping.sourceCol = mapping.targetCol;
        mapping.targetCol = colIndex;
        return;
    }

    const field = ROLE_TO_FIELD[nextRole];
    if (!field) return;

    clearCol(colIndex);
    mapping[field] = colIndex;
}

/**
 * @param {string[][]} rows
 * @param {{
 *   sheetCount?: number,
 *   sheets?: Array<{ name: string, rows: string[][], hidden?: boolean, hiddenCols?: number[] }>,
 *   sourceLang?: string,
 *   targetLang?: string,
 *   hiddenCols?: number[],
 *   fileName?: string
 * }} [options]
 * @returns {Promise<{ sourceCol: number, targetCol: number, keyCol: number, maxCharsCol: number, maxLinesCol: number, contextCol: number, headerRow: boolean, includeHiddenSheets: boolean } | null>}
 */
export function askSpreadsheetColumns(rows, options = {}) {
    const modal = document.getElementById('sheetColumnModal');
    const titleEl = document.getElementById('sheetColumnTitle');
    const barEl = document.getElementById('sheetColumnBar');
    const sheetSwitchWrap = document.getElementById('sheetColumnSheetSwitchWrap');
    const sheetSwitchHost = document.getElementById('sheetColumnPreviewSheet');
    const includeHiddenWrap = document.getElementById('sheetColumnIncludeHiddenWrap');
    const includeHiddenCheck = document.getElementById('sheetColumnIncludeHidden');
    const includeHiddenLabel = document.getElementById('sheetColumnIncludeHiddenLabel');
    const sheetsNote = document.getElementById('sheetColumnSheets');
    const allWrap = document.getElementById('sheetColumnAllWrap');
    const allHead = document.getElementById('sheetColumnAllHead');
    const allBody = document.getElementById('sheetColumnAllBody');
    const truncNote = document.getElementById('sheetColumnAllTruncNote');
    const footerSummary = document.getElementById('sheetColumnFooterSummary');
    const openBtn = document.getElementById('sheetColumnOpen');
    const cancelBtn = document.getElementById('sheetColumnCancel');
    const closeBtn = document.getElementById('sheetColumnCloseBtn');

    if (!modal || !allHead || !allBody || !openBtn || !cancelBtn) {
        return Promise.resolve(null);
    }

    if (sheetSwitchHost?.tagName === 'SELECT') {
        replaceSelectWithListPicker(sheetSwitchHost, { className: 'list-picker--sheet-col' });
    }
    const sheetSelect = document.getElementById('sheetColumnPreviewSheet') || sheetSwitchHost;

    const allSheets = Array.isArray(options.sheets) && options.sheets.length > 0
        ? options.sheets
        : [{ name: '', rows, hidden: false, hiddenCols: options.hiddenCols || [] }];
    const visibleSheets = allSheets.filter((sheet) => !sheet.hidden);
    const hiddenSheetsWithData = allSheets.filter((sheet) => sheet.hidden && sheetHasText(sheet.rows));
    const hasHiddenOption = hiddenSheetsWithData.length > 0 && visibleSheets.length > 0;
    const hiddenTag = t('sheet_hidden_tag');

    if (includeHiddenWrap && includeHiddenCheck && includeHiddenLabel) {
        includeHiddenWrap.classList.toggle('is-hidden', !hasHiddenOption);
        includeHiddenCheck.checked = false;
        if (hasHiddenOption) {
            includeHiddenLabel.textContent = tp('sheet_column_include_hidden', hiddenSheetsWithData.length);
        }
    }

    const availableSheets = () => {
        if (visibleSheets.length === 0) return allSheets;
        if (includeHiddenCheck?.checked) return allSheets;
        return visibleSheets;
    };

    const initialPool = availableSheets();
    let activeSheetIndex = Math.max(
        0,
        initialPool.findIndex((sheet) => sheet.rows === rows)
    );
    if (!initialPool[activeSheetIndex]) activeSheetIndex = 0;
    if (initialPool.length > 1) {
        const initOpts = (sheet) => ({
            sourceLang: options.sourceLang || '',
            targetLang: options.targetLang || '',
            hiddenCols: sheet.hiddenCols || []
        });
        if (guessColumnRoles(initialPool[activeSheetIndex].rows, initOpts(initialPool[activeSheetIndex])).confidence !== 'high') {
            const firstHighIdx = initialPool.findIndex(
                (sheet) => guessColumnRoles(sheet.rows, initOpts(sheet)).confidence === 'high'
            );
            if (firstHighIdx >= 0) activeSheetIndex = firstHighIdx;
        }
    }

    const getActiveSheet = () => {
        const list = availableSheets();
        return list[activeSheetIndex] || list[0] || { name: '', rows, hidden: false, hiddenCols: [] };
    };

    const initialSheet = getActiveSheet();
    const initialGuess = guessColumnRoles(initialSheet.rows, {
        sourceLang: options.sourceLang || '',
        targetLang: options.targetLang || '',
        hiddenCols: initialSheet.hiddenCols || []
    });

    const mapping = {
        sourceCol: initialGuess.sourceCol,
        targetCol: initialGuess.targetCol,
        keyCol: initialGuess.keyCol ?? -1,
        contextCol: initialGuess.contextCol ?? -1,
        maxCharsCol: initialGuess.maxCharsCol ?? -1,
        maxLinesCol: initialGuess.maxLinesCol ?? -1,
        headerRow: Boolean(initialGuess.headerRow),
        includeHiddenSheets: false
    };

    const syncSheetDropdown = () => {
        const list = availableSheets();
        const showSheetPicker = list.length > 1;
        sheetSwitchWrap?.classList.toggle('is-hidden', !showSheetPicker);
        barEl?.classList.toggle('is-hidden', !showSheetPicker && !hasHiddenOption);
        if (sheetsNote) {
            const totalCount = options.sheetCount || list.length;
            const severalSheets = totalCount > 1;
            sheetsNote.textContent = severalSheets ? t('sheet_column_all_sheets') : '';
            sheetsNote.classList.toggle('is-hidden', !severalSheets);
        }
        if (!sheetSelect || !showSheetPicker) return;
        const opts = list.map((sheet, idx) => ({
            value: String(idx),
            label: sheet.hidden ? `${sheet.name || `Sheet ${idx + 1}`} (${hiddenTag})` : (sheet.name || `Sheet ${idx + 1}`)
        }));
        const picker = getListPickerRoot(sheetSelect);
        if (picker) {
            setListPickerOptions(picker, opts);
        } else {
            sheetSelect.replaceChildren();
            opts.forEach((opt) => {
                const el = document.createElement('option');
                el.value = opt.value;
                el.textContent = opt.label;
                sheetSelect.appendChild(el);
            });
        }
        if (activeSheetIndex >= list.length) activeSheetIndex = 0;
        sheetSelect.value = String(activeSheetIndex);
    };

    const columnChipText = (colIdx, headerMap, role, roleLabel) => formatColumnChipValue(
        colIdx,
        headerMap.get(colIdx) || '',
        role,
        roleLabel,
        t('sheet_column_choose_missing')
    );

    const scrollColumnIntoView = (colIdx, { onlyIfHidden = false } = {}) => {
        if (!allWrap || colIdx < 0) return;
        const th = allHead.querySelector(`th[data-col-index="${colIdx}"]`);
        if (!th) return;
        const wrapLeft = allWrap.scrollLeft;
        const wrapWidth = allWrap.clientWidth;
        if (onlyIfHidden && wrapWidth > 0) {
            const colLeft = th.offsetLeft;
            const colRight = colLeft + th.offsetWidth;
            if (colLeft >= wrapLeft && colRight <= wrapLeft + wrapWidth) {
                return;
            }
        }
        const targetLeft = th.offsetLeft - Math.max(0, (wrapWidth - th.offsetWidth) / 2);
        if (typeof allWrap.scrollTo === 'function') {
            allWrap.scrollTo({ left: Math.max(0, targetLeft), behavior: 'smooth' });
        } else {
            allWrap.scrollLeft = Math.max(0, wrapLeft === targetLeft ? 0 : targetLeft);
        }
    };

    const closeOpenRolePickers = () => {
        // Closing via Escape/cleanup ensures no portaled dropdown stays stranded on document.body.
        document.querySelectorAll('.list-picker.is-open .list-picker-trigger').forEach((btn) => {
            if (btn instanceof HTMLElement) btn.click();
        });
    };

    const renderSummaryAndFooter = () => {
        const missingSource = mapping.sourceCol < 0;
        const missingTarget = mapping.targetCol < 0;
        const invalid = missingSource || missingTarget || mapping.sourceCol === mapping.targetCol;
        openBtn.disabled = invalid;

        if (!footerSummary) return;
        footerSummary.replaceChildren();
        footerSummary.classList.toggle('is-missing', invalid);

        if (invalid) {
            footerSummary.textContent = t('sheet_column_missing_roles');
            return;
        }

        const parts = [];
        const { total, translated, activeSheets } = summarizeImportableSegments(allSheets, mapping);
        if (activeSheets > 1) {
            parts.push(tp('sheet_column_footer_segments_sheets', total, {
                count: total.toLocaleString(),
                sheets: activeSheets.toLocaleString()
            }));
        } else {
            parts.push(tp('sheet_column_footer_segments', total, { count: total.toLocaleString() }));
        }
        if (translated > 0) {
            parts.push(tp('sheet_column_footer_translated', translated, { count: translated.toLocaleString() }));
        }
        if (hasHiddenOption && !mapping.includeHiddenSheets) {
            parts.push(tp('sheet_column_footer_hidden_skipped', hiddenSheetsWithData.length));
        }
        footerSummary.textContent = parts.join(' · ');
    };

    const roleOptions = ROLE_OPTIONS.map((opt) => ({
        value: opt.value,
        label: t(opt.labelKey)
    }));

    const renderGrid = () => {
        const sheet = getActiveSheet();
        const grid = previewAllColumnsGrid(sheet.rows, {
            headerRow: mapping.headerRow,
            hiddenCols: sheet.hiddenCols || [],
            maxRows: 8,
            maxCols: 30
        });
        const headerMap = new Map();
        grid.columns.forEach((col) => headerMap.set(col.index, col.header));

        // Note: clean up any stray portaled menus before replacing table headers.
        closeOpenRolePickers();
        allHead.replaceChildren();
        allBody.replaceChildren();

        const headRow = document.createElement('tr');
        grid.columns.forEach((col) => {
            const role = roleForColumn(mapping, col.index);
            const th = document.createElement('th');
            th.scope = 'col';
            th.dataset.colIndex = String(col.index);
            th.className = 'sheet-all-col-head';
            if (role === 'source') th.classList.add('is-role-source');
            else if (role === 'target') th.classList.add('is-role-target');
            else if (role === 'key' || role === 'context' || role === 'maxChars' || role === 'maxLines') th.classList.add('is-role-optional');
            if (col.hidden) th.classList.add('is-col-hidden');

            const label = document.createElement('div');
            label.className = 'sheet-all-col-label';
            label.textContent = col.header
                ? `${col.letter} · ${clipSample(col.header, 24)}`
                : col.letter;
            if (col.header && col.header.length > 24) {
                label.title = col.header;
            }
            if (col.hidden) {
                const hTag = document.createElement('span');
                hTag.className = 'sheet-all-hidden-note';
                hTag.textContent = ` (${hiddenTag})`;
                label.appendChild(hTag);
            }
            th.appendChild(label);

            const roleStateClass = role === 'skip'
                ? 'is-role-skip'
                : (role === 'source' ? 'is-role-source' : (role === 'target' ? 'is-role-target' : 'is-role-optional'));
            const picker = createListPicker({
                value: role,
                options: roleOptions,
                ariaLabel: t('sheet_column_role_picker_aria', {
                    col: col.header ? `${col.letter} · ${col.header}` : col.letter
                }),
                className: `list-picker--col-role ${roleStateClass}`,
                onChange: (nextRole) => {
                    assignColumnRole(mapping, col.index, /** @type {ColumnRole} */ (nextRole));
                    renderGrid();
                }
            });
            picker.dataset.colIndex = String(col.index);
            th.appendChild(picker);
            headRow.appendChild(th);
        });
        allHead.appendChild(headRow);

        grid.rows.forEach((vals) => {
            const tr = document.createElement('tr');
            grid.columns.forEach((col, i) => {
                const role = roleForColumn(mapping, col.index);
                const td = document.createElement('td');
                if (role === 'source') td.classList.add('is-role-source');
                else if (role === 'target') td.classList.add('is-role-target');
                if (col.hidden) td.classList.add('is-col-hidden');
                const val = vals[i] || '';
                td.textContent = val ? clipSample(val, 64) : '—';
                if (val.length > 64) td.title = val;
                if (!val) td.classList.add('is-empty');
                tr.appendChild(td);
            });
            allBody.appendChild(tr);
        });

        if (truncNote) {
            truncNote.classList.toggle('is-hidden', grid.truncatedCols <= 0);
            if (grid.truncatedCols > 0) {
                truncNote.textContent = tp('sheet_column_more_cols', grid.truncatedCols);
            }
        }

        renderSummaryAndFooter();
    };

    const onSheetChange = () => {
        activeSheetIndex = Number(sheetSelect?.value || 0) || 0;
        const sheet = getActiveSheet();
        mapping.headerRow = guessColumnRoles(sheet.rows, {
            sourceLang: options.sourceLang || '',
            targetLang: options.targetLang || '',
            hiddenCols: sheet.hiddenCols || []
        }).headerRow;
        renderGrid();
    };

    const onIncludeHiddenToggle = () => {
        mapping.includeHiddenSheets = Boolean(includeHiddenCheck?.checked);
        syncSheetDropdown();
        renderGrid();
    };

    syncSheetDropdown();

    const originalTitleText = titleEl?.textContent || '';
    if (titleEl) {
        titleEl.textContent = options.fileName
            ? `${t('sheet_column_title')} · ${options.fileName}`
            : t('sheet_column_title');
    }

    return new Promise((resolve) => {
        const finish = (value) => {
            closeOpenRolePickers();
            sheetSelect?.removeEventListener('change', onSheetChange);
            includeHiddenCheck?.removeEventListener('change', onIncludeHiddenToggle);
            openBtn.removeEventListener('click', onOpen);
            cancelBtn.removeEventListener('click', onCancel);
            closeBtn?.removeEventListener('click', onCancel);
            document.removeEventListener('keydown', onKey);
            if (titleEl) titleEl.textContent = originalTitleText || t('sheet_column_title');
            modal.classList.add('hidden');
            resolve(value);
        };
        const onOpen = () => {
            if (mapping.sourceCol < 0 || mapping.targetCol < 0 || mapping.sourceCol === mapping.targetCol) {
                return;
            }
            finish({ ...mapping });
        };
        const onCancel = () => finish(null);
        const onKey = (event) => {
            if (event.key === 'Escape') {
                if (document.querySelector('.list-picker.is-open')) return;
                event.preventDefault();
                onCancel();
            }
        };

        sheetSelect?.addEventListener('change', onSheetChange);
        includeHiddenCheck?.addEventListener('change', onIncludeHiddenToggle);
        openBtn.addEventListener('click', onOpen);
        cancelBtn.addEventListener('click', onCancel);
        closeBtn?.addEventListener('click', onCancel);
        document.addEventListener('keydown', onKey);

        modal.classList.remove('hidden');
        renderGrid();

        // Start cleanly at column A, revealing assigned Source only when outside the viewport.
        if (allWrap) allWrap.scrollLeft = 0;
        if (mapping.sourceCol >= 0) {
            scrollColumnIntoView(mapping.sourceCol, { onlyIfHidden: true });
        }
        if (!openBtn.disabled) {
            openBtn.focus();
        } else {
            cancelBtn.focus();
        }
    });
}
