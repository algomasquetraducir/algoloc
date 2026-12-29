// src/ui/tmPanel.js
// Renders the prototype TM panel from Dexie with live fuzzy matches.

import { getState, setState } from '../core/state.js';
import { t } from '../core/i18n.js';
import { calculateSimilarity } from '../core/tm.js';
import { diffWords } from 'diff';
import { showMessage } from '../core/fileManager.js';
import { hiddenForeignLangNote, showResourceImportToast, showResourceLangMismatchToast } from './importToast.js';
import { getInsertShortcutLabel } from './shortcutTooltips.js';
import {
    fetchAllTmEntries,
    isTmPanelActive,
    countMainTmEntries,
    importTmxContent,
    resolveTmLangPair,
    langPairsEqual,
    rankTmMatches,
    searchTmEntries
} from '../core/tmStore.js';
import {
    resolveResourceImportOrigin,
    isTmImportFile
} from '../core/resourceImport.js';
import { buildSegmentNeighbors, evaluateTmContextMatch } from '../core/tmContext.js';
import { fetchProjectSegments, getBlockSourceText } from '../core/projectStore.js';
import { insertIntoActiveSegment, getActiveSegmentTarget } from './segmentInsert.js';
import { resolveTmInsertText } from '../core/segmentation.js';
import { extractTags, getEditorTagProfile, renderInlineTokens } from '../core/inlineTokens.js';
import { describeInlineToken } from '../core/tags/tagA11y.js';
import { ensureEmptyTmGlossary } from '../core/resourceSession.js';
import { bindPanelFileDrop } from './resourcePanelDrop.js';
import { syncTmGlossarySplit } from './resizers.js';
import { flashResourceUnsupportedDrop, clearResourceUnsupportedDrop } from './resourceDropReject.js';
import { buildResourceEmptyState } from './brandCharacters.js';
import { hideTooltip } from './tooltip.js';

const INFO_ICON_SVG =
    '<svg class="icon-info" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="10"></circle><line x1="12" y1="16" x2="12" y2="12"></line><line x1="12" y1="8" x2="12.01" y2="8"></line></svg>';

/**
 * Compact (i) on the Main TM badge.
 * @returns {string}
 */
function buildMainHintButton() {
    const text = escapeHtml(t('tm_main_hint'));
    return `<button type="button" class="db-main-hint" data-i18n-tooltip="tm_main_hint" data-tooltip="${text}" aria-label="${text}">${INFO_ICON_SVG}</button>`;
}

let panelEventsBound = false;
/** @type {string} */
let activeSourceText = '';
/** @type {{ blockId: number, sentenceIndex: number } | null} */
let activeSegmentPosition = null;

/**
 * @param {number} score
 * @returns {string}
 */
export function getMatchCssClass(score) {
    const s = Number(score);
    if (s >= 101) return 'match-101';
    if (s >= 100) return 'match-100';
    if (s >= 95) return 'match-95';
    if (s >= 75) return 'match-75';
    if (s >= 50) return 'match-50';
    return 'match-new';
}

/**
 * @param {number} score
 * @returns {string}
 */
function getMatchLabel(score) {
    const s = Number(score);
    if (s >= 101) return t('tm_match_context');
    if (s >= 100) return t('tm_match_exact');
    if (s >= 95) return t('tm_match_high_fuzzy');
    if (s >= 75) return t('tm_match_fuzzy');
    if (s >= 50) return t('tm_match_low_fuzzy');
    return t('tm_match_new');
}

/**
 * Tags stay one token in the diff, then render as the same chips as the editor.
 * @param {string} text
 * @param {Map<string, string>} dict token → placeholder
 * @returns {string}
 */
const TAG_SEP = '\u0001';

function maskTags(text, dict) {
    const tags = extractTags(text, getEditorTagProfile());
    let out = '';
    let cursor = 0;
    tags.forEach((tag) => {
        out += text.slice(cursor, tag.index);
        let placeholder = '';
        dict.forEach((token, key) => {
            if (token === tag.token) placeholder = key;
        });
        if (!placeholder) {
            placeholder = `TAGPLACEHOLDER${dict.size}END`;
            dict.set(placeholder, tag.token);
        }
        out += `${TAG_SEP}${placeholder}${TAG_SEP}`;
        cursor = tag.index + tag.token.length;
    });
    return out + text.slice(cursor);
}

/**
 * @param {string} masked
 * @param {Map<string, string>} dict
 * @returns {string}
 */
function htmlWithChips(masked, dict) {
    const profile = getEditorTagProfile();
    const source = String(masked).split(TAG_SEP).join('');
    const re = /TAGPLACEHOLDER(\d+)END/g;
    let html = '';
    let last = 0;
    let match = re.exec(source);
    while (match) {
        html += escapeHtml(source.slice(last, match.index));
        const token = dict.get(`TAGPLACEHOLDER${match[1]}END`) || '';
        html += renderInlineTokens(token, profile, {
            showSpaces: false,
            buildChipAriaLabel: (tok, cls) => describeInlineToken(tok, cls, t)
        });
        last = match.index + match[0].length;
        match = re.exec(source);
    }
    return html + escapeHtml(source.slice(last));
}

/**
 * @param {string} text
 * @returns {string}
 */
function tmPlainHtml(text) {
    const dict = new Map();
    return htmlWithChips(maskTags(text, dict), dict);
}

export function buildTmDiffHtml(tmSource, segmentSource) {
    if (!segmentSource) return tmPlainHtml(tmSource);

    const dict = new Map();
    const differences = diffWords(maskTags(tmSource, dict), maskTags(segmentSource, dict));
    return differences
        .map((part) => {
            const inner = htmlWithChips(part.value, dict);
            if (part.added) return `<ins class="diff-ins">${inner}</ins>`;
            if (part.removed) return `<del class="diff-del">${inner}</del>`;
            return inner;
        })
        .join('');
}

/**
 * @param {string} text
 * @returns {string}
 */
function escapeHtml(text) {
    return String(text)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}

/** Resolves default TM language pair from session config, project, or user settings. */
async function resolveDefaultLangPair() {
    const { currentProjectId } = getState();
    return resolveTmLangPair(currentProjectId);
}

/**
 * @param {Array<object>} entries
 * @returns {Array<{ origin: string, isMain: boolean, entries: Array<object> }>}
 */
function groupByOrigin(entries) {
    const groups = new Map();

    entries.forEach((entry) => {
        const origin = entry.origin || 'Main';
        if (!groups.has(origin)) groups.set(origin, []);
        groups.get(origin).push(entry);
    });

    const sorted = [...groups.entries()].sort((a, b) => {
        if (a[0] === 'Main') return -1;
        if (b[0] === 'Main') return 1;
        return a[0].localeCompare(b[0]);
    });

    return sorted.map(([origin, groupEntries]) => ({
        origin,
        isMain: origin === 'Main',
        entries: groupEntries
    }));
}

/**
 * Wraps case-insensitive query hits for concordance cards without matching
 * inside inline tag tokens or placeholder strings.
 * @param {string} text
 * @param {string} query
 * @returns {string}
 */
export function highlightQueryHtml(text, query) {
    const raw = String(text ?? '');
    const profile = getEditorTagProfile();
    const tags = extractTags(raw, profile);
    const needle = String(query ?? '').trim();
    const escaped = needle ? needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') : '';
    const re = escaped ? new RegExp(escaped, 'gi') : null;

    const highlightPlain = (slice) => {
        if (!slice) return '';
        if (!re) return escapeHtml(slice);
        re.lastIndex = 0;
        let out = '';
        let last = 0;
        let match;
        while ((match = re.exec(slice)) !== null) {
            out += escapeHtml(slice.slice(last, match.index));
            out += `<mark class="tm-concordance-hit">${escapeHtml(match[0])}</mark>`;
            last = match.index + match[0].length;
            if (match[0].length === 0) re.lastIndex += 1;
        }
        return out + escapeHtml(slice.slice(last));
    };

    let html = '';
    let cursor = 0;
    for (const tag of tags) {
        if (tag.index > cursor) {
            html += highlightPlain(raw.slice(cursor, tag.index));
        }
        html += renderInlineTokens(tag.token, profile, {
            showSpaces: false,
            buildChipAriaLabel: (tok, cls) => describeInlineToken(tok, cls, t)
        });
        cursor = tag.index + tag.token.length;
    }
    if (cursor < raw.length) {
        html += highlightPlain(raw.slice(cursor));
    }
    return html;
}

/**
 * Clips a context preview line cleanly for tooltips and expandable context drawers.
 * @param {string} text
 * @param {number} [maxChars=90]
 * @returns {string}
 */
function clipContextSnippet(text, maxChars = 90) {
    const clean = String(text ?? '').replace(/[\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim();
    if (clean.length <= maxChars) return clean;
    return `${clean.slice(0, maxChars - 1).trim()}…`;
}

/**
 * Builds the calm caution pill + expandable context preview for a 100% TM match
 * whose stored key or surrounding segments differ from the active segment.
 * @param {object} match
 * @param {ReturnType<typeof evaluateTmContextMatch>} ctxEval
 * @returns {{ cautionBtnHtml: string, drawerHtml: string }}
 */
function buildContextCautionMarkup(match, ctxEval) {
    const rows = [];
    if (ctxEval.tmKey) {
        rows.push({
            label: t('tm_context_key_label'),
            value: clipContextSnippet(ctxEval.tmKey, 80)
        });
    }
    if (ctxEval.tmPrev) {
        rows.push({
            label: t('tm_context_before_label'),
            value: clipContextSnippet(ctxEval.tmPrev, 90)
        });
    }
    if (ctxEval.tmNext) {
        rows.push({
            label: t('tm_context_after_label'),
            value: clipContextSnippet(ctxEval.tmNext, 90)
        });
    }

    const tooltipLines = [t('tm_context_saved_in')];
    for (const row of rows) {
        tooltipLines.push(`${row.label}: ${row.value}`);
    }
    const tooltipText = tooltipLines.join('\n');
    const drawerId = `tm-ctx-${match.id}`;
    const checkLabel = t('tm_context_check');

    const cautionBtnHtml = `<button type="button" class="tm-context-caution-btn" data-action="toggle-tm-context" aria-expanded="false" aria-controls="${escapeHtml(drawerId)}" data-tooltip="${escapeHtml(tooltipText)}" data-tooltip-preview="${escapeHtml(tooltipText)}" data-tooltip-wide><span class="tm-context-dot" aria-hidden="true"></span><span>${escapeHtml(checkLabel)}</span><span class="tm-context-chevron" aria-hidden="true">▾</span></button>`;

    const detailItemsHtml = rows
        .map(
            (row) =>
                `<div class="tm-context-row"><span class="tm-context-row-label">${escapeHtml(row.label)}</span><span class="tm-context-row-value">${escapeHtml(row.value)}</span></div>`
        )
        .join('');

    const drawerHtml = `<div id="${escapeHtml(drawerId)}" class="tm-context-drawer" hidden><div class="tm-context-drawer-title">${escapeHtml(t('tm_context_saved_in'))}</div>${detailItemsHtml}</div>`;

    return { cautionBtnHtml, drawerHtml };
}

/**
 * @param {object} match
 * @param {number} shortcutIndex
 * @param {string} segmentSource
 * @param {{ prevSource?: string, nextSource?: string, contextKey?: string } | null} [activeContext=null]
 * @returns {string}
 */
function buildMatchCardHtml(match, shortcutIndex, segmentSource, activeContext = null) {
    const isConcordance = match.concordance === true;
    const score = isConcordance ? 100 : (match.score ?? calculateSimilarity(segmentSource, match.source));
    const matchClass = getMatchCssClass(score);
    const scoreLabel = Math.round(score);
    const sourceHtml = isConcordance
        ? highlightQueryHtml(match.source, segmentSource)
        : buildTmDiffHtml(match.source, segmentSource);
    const targetHtml = isConcordance
        ? highlightQueryHtml(match.target, segmentSource)
        : tmPlainHtml(match.target);
    // Badge only in the header (color + %). The shortcut stays on the tooltip
    // so the sentence can use the full width of a narrow side panel.
    const matchLabel = isConcordance ? t('tm_match_contains') : getMatchLabel(scoreLabel);
    const badgeText = isConcordance ? matchLabel : t('format_percent', { value: scoreLabel });
    const ctxEval = !isConcordance ? evaluateTmContextMatch(match, activeContext, scoreLabel) : null;
    const caution = ctxEval?.caution ? buildContextCautionMarkup(match, ctxEval) : null;
    const labelsHtml = `<span class="tm-badge ${matchClass}" data-tooltip="${escapeHtml(matchLabel)}" aria-label="${escapeHtml(matchLabel)}">${escapeHtml(badgeText)}</span>${caution ? caution.cautionBtnHtml : ''}`;
    const insertLabel = t('tm_insert_match');
    const insertShortcut = getInsertShortcutLabel('tm', shortcutIndex);
    const insertTooltip = insertShortcut
        ? t('tooltip_with_shortcut', { action: insertLabel, shortcut: insertShortcut })
        : insertLabel;
    const cardClass = caution ? `tm-result ${matchClass} is-context-caution` : `tm-result ${matchClass}`;

    return `
      <div class="${cardClass}" data-tm-id="${match.id}">
        <div class="tm-header">
          <div class="tm-header-labels">
            ${labelsHtml}
          </div>
          <button type="button" class="btn-apply" data-action="insert-tm" data-insert-kind="tm" data-insert-index="${shortcutIndex}" data-tm-source="${escapeHtml(match.source)}" data-insert-text="${escapeHtml(match.target)}" data-tooltip="${escapeHtml(insertTooltip)}" aria-label="${escapeHtml(insertTooltip)}">
            ${escapeHtml(insertLabel)}
          </button>
        </div>
        <div class="tm-source">${sourceHtml}</div>
        <div class="tm-target">${targetHtml}</div>
        ${caution ? caution.drawerHtml : ''}
      </div>`;
}

/**
 * @param {boolean} hasData
 */
function toggleTmViews(hasData) {
    document.getElementById('tm-results')?.classList.toggle('is-hidden', !hasData);
    document.getElementById('tm-actions')?.classList.toggle('is-hidden', !hasData);
}

/** @returns {HTMLElement} */
function buildTmWorkingEmpty() {
    return buildResourceEmptyState({
        bubbleKey: 'tm_empty_bubble',
        pose: 'pablo_explicando',
        faceEnd: false
    });
}

/**
 * @param {string} [sourceText]
 * @param {{ blockId: number, sentenceIndex: number } | null} [position]
 */
export async function renderTmPanel(sourceText = activeSourceText, position = activeSegmentPosition) {
    try {
        await renderTmPanelBody(sourceText, position);
    } finally {
        syncTmGlossarySplit();
        document.dispatchEvent(new CustomEvent('algoloc-tm-changed'));
    }
}

/**
 * @param {string} [sourceText]
 * @param {{ blockId: number, sentenceIndex: number } | null} [position]
 */
async function renderTmPanelBody(sourceText = activeSourceText, position = activeSegmentPosition) {
    activeSourceText = sourceText || '';
    if (position !== undefined) {
        activeSegmentPosition = position;
    }

    // Same working empty in every mode if Dexie still has no units.
    if (getState('currentProjectId') && !(await isTmPanelActive())) {
        await ensureEmptyTmGlossary();
    }

    const hasData = await isTmPanelActive();
    toggleTmViews(hasData);

    if (!hasData) {
        setState({ currentTMLatestSearchResults: [] });
        return;
    }

    const resultsEl = document.getElementById('tm-results');
    if (!resultsEl) return;

    const allEntries = await fetchAllTmEntries();
    const langPair = await resolveDefaultLangPair();

    let context = null;
    if (activeSegmentPosition?.blockId != null && activeSegmentPosition?.sentenceIndex != null) {
        const { currentProjectId } = getState();
        const segments = await fetchProjectSegments(currentProjectId);
        context = buildSegmentNeighbors(
            segments,
            activeSegmentPosition.blockId,
            activeSegmentPosition.sentenceIndex,
            getState('documentBlocks')
        );
    }

    const matches = rankTmMatches(allEntries, activeSourceText, langPair, {
        tagProfile: getEditorTagProfile(),
        context
    });

    setState({
        currentTMLatestSearchResults: matches.map((m) => ({
            tgtText: m.target,
            srcText: m.source,
            score: m.score
        }))
    });

    if (allEntries.length === 0) {
        resultsEl.replaceChildren(buildTmWorkingEmpty());
        return;
    }

    const hiddenNote = hiddenForeignLangNote('tm', allEntries, langPair);
    if (hiddenNote) {
        resultsEl.innerHTML = `<p class="panel-hint">${escapeHtml(hiddenNote)}</p>`;
        return;
    }

    if (!activeSourceText.trim()) {
        resultsEl.innerHTML = `<p class="panel-hint">${escapeHtml(t('tm_focus_segment_hint'))}</p>`;
        return;
    }

    if (matches.length === 0) {
        resultsEl.innerHTML = `<p class="panel-hint">${escapeHtml(t('tm_no_match_found'))}</p>`;
        return;
    }

    resultsEl.innerHTML = buildTmGroupedCardsHtml(matches, activeSourceText, context);
}

/**
 * Origin-grouped TM cards for live matches or tab-level lookup.
 * @param {Array<object>} matches
 * @param {string} compareSource
 * @param {{ prevSource?: string, nextSource?: string, contextKey?: string } | null} [activeContext=null]
 * @returns {string}
 */
function buildTmGroupedCardsHtml(matches, compareSource, activeContext = null) {
    const grouped = groupByOrigin(matches);
    const hasReference = grouped.some((group) => !group.isMain);
    let shortcutIndex = 0;
    let html = '';

    grouped.forEach((group) => {
        if (group.isMain && hasReference) {
            html += `
              <div class="db-header">
                <div class="db-main-badge">
                  ${escapeHtml(t('tm_main_badge'))}
                  ${buildMainHintButton()}
                </div>
              </div>`;
        } else if (!group.isMain) {
            const refLabel = `${t('tm_reference_badge_prefix')} (${group.origin})`;
            html += `
              <div class="db-header">
                <div class="db-ref-badge">${escapeHtml(refLabel)}</div>
              </div>`;
        }

        group.entries.forEach((match) => {
            shortcutIndex += 1;
            html += buildMatchCardHtml(match, shortcutIndex, compareSource, activeContext);
        });
    });

    return html;
}

/**
 * Lookup cards for the tab-level TM/glossary search. Empty string omits the group.
 * @param {string} query
 * @returns {Promise<string>}
 */
export async function buildTmLookupHtml(query) {
    const trimmed = query.trim();
    if (!trimmed) return '';

    const allEntries = await fetchAllTmEntries();
    const langPair = await resolveDefaultLangPair();
    const matches = searchTmEntries(allEntries, trimmed, langPair, {
        tagProfile: getEditorTagProfile()
    });
    if (matches.length === 0) return '';
    return buildTmGroupedCardsHtml(matches, trimmed);
}

/**
 * @param {string} sourceText
 * @param {{ blockId: number, sentenceIndex: number } | null} [position]
 */
export function refreshTmPanelForSegment(sourceText, position = null) {
    return renderTmPanel(sourceText, position);
}

/**
 * Inserts a TM target into the active editor row (sub-segment or sliced from a full TU).
 * @param {string} tmTarget
 * @param {string} [tmSource]
 * @returns {Promise<boolean>}
 */
export async function insertTmMatchTarget(tmTarget, tmSource = '') {
    const active = getActiveSegmentTarget();
    let insertText = tmTarget || '';

    if (active) {
        const sentenceIndex = Number(active.row.dataset.sentenceIndex);
        const activeSourcePlain = active.row.dataset.sourcePlain || '';
        const blockId = Number(active.row.dataset.blockId);
        const blockSource = getBlockSourceText(getState('documentBlocks'), blockId);
        const targetLang = await resolveProjectTargetLang();

        insertText = resolveTmInsertText({
            tmSource,
            tmTarget: insertText,
            activeSourcePlain,
            blockSource,
            sentenceIndex,
            targetLang,
            joinSuffix: active.row.dataset.joinSuffix || ''
        });
    }

    return insertIntoActiveSegment(insertText, { mode: 'replace' });
}

/** @returns {Promise<string>} */
async function resolveProjectTargetLang() {
    const { currentProjectId } = getState();
    const { targetLang } = await resolveTmLangPair(currentProjectId);
    return targetLang;
}

/**
 * @param {File} file
 * @param {{ origin?: 'Main' | 'Reference' }} [options]
 */
async function handleTmxFile(file, { origin = 'Main' } = {}) {
    if (!file) return;
    if (!isTmImportFile(file)) {
        flashResourceUnsupportedDrop('tm', file);
        return;
    }

    clearResourceUnsupportedDrop('tm');

    const mainCount = await countMainTmEntries();
    const resolved = resolveResourceImportOrigin(origin, mainCount);

    try {
        const content = await file.text();
        const imported = await importTmxContent(content, {
            origin: resolved.origin,
            fileName: file.name
        });
        showResourceImportToast('tm', {
            origin: resolved.origin,
            count: imported.count,
            fileName: file.name,
            divertedToReference: resolved.divertedToReference
        });

        const projectId = getState('currentProjectId');
        if (projectId) {
            const projectPair = await resolveTmLangPair(projectId);
            const filePair = {
                sourceLang: imported.sourceLang,
                targetLang: imported.targetLang
            };
            if (!langPairsEqual(filePair, projectPair)) {
                showResourceLangMismatchToast('tm', { filePair, projectPair });
            }
        }

        await renderTmPanel(activeSourceText);
    } catch (error) {
        showMessage(error.message || t('error_loading_tmx_file'));
    }
}

/** Wires TM panel UI, panel drop, and delegated insert actions. */
export function initTmPanel() {
    if (panelEventsBound) return;
    panelEventsBound = true;

    const panel = document.getElementById('panel-tm');
    const tmContent = document.getElementById('tm-content');
    const tmFileInput = document.getElementById('tmFileInput');
    const tmReferenceFileInput = document.getElementById('tmReferenceFileInput');

    document.getElementById('btn-tm-add-reference')?.addEventListener('click', () => {
        tmReferenceFileInput?.click();
    });

    bindPanelFileDrop(panel, {
        isAcceptable: isTmImportFile,
        onFile: (file) => handleTmxFile(file, { origin: 'Main' }),
        onReject: (file) => flashResourceUnsupportedDrop('tm', file)
    });

    tmFileInput?.addEventListener('change', async (event) => {
        const file = event.target.files?.[0];
        await handleTmxFile(file, { origin: 'Main' });
        event.target.value = '';
    });

    tmReferenceFileInput?.addEventListener('change', async (event) => {
        const file = event.target.files?.[0];
        await handleTmxFile(file, { origin: 'Reference' });
        event.target.value = '';
    });

    tmContent?.addEventListener('click', async (event) => {
        if (event.target.closest('.resource-empty-drop')) {
            event.preventDefault();
            tmFileInput?.click();
            return;
        }

        if (event.target.closest('.db-main-hint')) {
            event.preventDefault();
            return;
        }

        const ctxToggle = event.target.closest('[data-action="toggle-tm-context"]');
        if (ctxToggle) {
            event.preventDefault();
            const controlsId = ctxToggle.getAttribute('aria-controls');
            const drawer = controlsId ? document.getElementById(controlsId) : null;
            if (drawer) {
                const willExpand = drawer.hasAttribute('hidden');
                drawer.toggleAttribute('hidden', !willExpand);
                ctxToggle.setAttribute('aria-expanded', willExpand ? 'true' : 'false');
                if (willExpand) {
                    ctxToggle.setAttribute('data-tooltip', t('tm_context_hide'));
                    ctxToggle.removeAttribute('data-tooltip-wide');
                } else {
                    const preview = ctxToggle.getAttribute('data-tooltip-preview') || '';
                    if (preview) ctxToggle.setAttribute('data-tooltip', preview);
                    ctxToggle.setAttribute('data-tooltip-wide', '');
                }
            }
            hideTooltip();
            return;
        }

        const btn = event.target.closest('[data-action="insert-tm"]');
        if (!btn) return;

        event.preventDefault();
        const fullTarget = btn.getAttribute('data-insert-text') || '';
        const tmSource = btn.getAttribute('data-tm-source') || '';
        await insertTmMatchTarget(fullTarget, tmSource);
    });

    renderTmPanel();
}
