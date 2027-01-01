// src/ui/segmentAnnouncer.js
// Polite screen-reader announcements for active segment TM and glossary hits.

import { getState } from '../core/state.js';
import { tp } from '../core/i18n.js';
import { getActiveEditorSegment } from './editorStore.js';

let announceToken = 0;
let lastAnnouncedSegmentKey = '';
let lastSpokenText = '';

/**
 * Formats a concise, localized summary of TM and glossary hits for screen readers.
 * Returns an empty string when there are no hits so silent navigation stays quiet.
 * @param {Array<{ score?: number }>} tmMatches
 * @param {Array<object>} glossaryMatches
 * @param {(key: string, count: number, vars?: Record<string, string|number>) => string} [translatePlural]
 * @returns {string}
 */
export function buildMatchAnnouncement(tmMatches = [], glossaryMatches = [], translatePlural = tp) {
    const parts = [];

    if (Array.isArray(tmMatches) && tmMatches.length > 0) {
        const bestScore = Math.round(
            Math.max(...tmMatches.map((match) => Number(match?.score) || 0))
        );
        parts.push(translatePlural('editor_announce_tm_matches', tmMatches.length, { score: bestScore }));
    }

    if (Array.isArray(glossaryMatches) && glossaryMatches.length > 0) {
        parts.push(translatePlural('editor_announce_glossary_terms', glossaryMatches.length));
    }

    if (parts.length === 0) return '';
    return `${parts.join('. ')}.`;
}

/**
 * Returns the active segment's block-sentence key from the editor DOM.
 * @returns {string}
 */
function defaultGetActiveKey() {
    const active = document.querySelector('#editor-container .segment-row.state-active');
    if (active) return `${active.dataset.blockId}-${active.dataset.sentenceIndex}`;
    const seg = getActiveEditorSegment();
    return seg ? `${seg.blockId}-${seg.sentenceIndex}` : '';
}

/**
 * Writes text to the polite live region, clearing first if identical to the previous
 * announcement so consecutive segments with identical hit counts are still announced.
 * @param {HTMLElement} announcer
 * @param {string} text
 */
function writeAnnouncement(announcer, text) {
    if (!announcer || !text) return;
    if (announcer.textContent === text || lastSpokenText === text) {
        announcer.textContent = '';
        queueMicrotask(() => {
            if (announcer.isConnected) {
                announcer.textContent = text;
            }
        });
    } else {
        announcer.textContent = text;
    }
    lastSpokenText = text;
}

/**
 * Coalesces async TM and glossary refreshes into one polite announcement when moving
 * to a new segment. Rapid segment switches cancel earlier pending announcements.
 * @param {string} segmentKey
 * @param {Promise<unknown>} [panelsReadyPromise]
 * @param {{
 *   getTmMatches?: () => Array<{ score?: number }>,
 *   getGlossaryMatches?: () => Array<object>,
 *   getActiveKey?: () => string,
 *   announcerEl?: HTMLElement | null
 * }} [options]
 * @returns {Promise<boolean>}
 */
export async function scheduleSegmentAnnouncement(segmentKey, panelsReadyPromise, options = {}) {
    if (!segmentKey || segmentKey === lastAnnouncedSegmentKey) return false;

    const myToken = ++announceToken;
    const getTmMatches = options.getTmMatches || (() => getState('currentTMLatestSearchResults') || []);
    const getGlossaryMatches = options.getGlossaryMatches || (() => getState('currentGlossaryLatestResults') || []);
    const getActiveKey = options.getActiveKey || defaultGetActiveKey;

    try {
        await Promise.resolve(panelsReadyPromise);
    } catch {
        // Ignore panel load errors; announce whatever data is available.
    }

    if (myToken !== announceToken) return false;
    if (getActiveKey() !== segmentKey) return false;

    lastAnnouncedSegmentKey = segmentKey;

    const announcer = options.announcerEl !== undefined
        ? options.announcerEl
        : document.getElementById('editor-segment-announcer');
    if (!announcer) return false;

    const text = buildMatchAnnouncement(getTmMatches(), getGlossaryMatches());
    if (!text) return false;

    writeAnnouncement(announcer, text);
    return true;
}

/**
 * Resets announcement state when clearing or switching projects.
 */
export function resetSegmentAnnouncer() {
    announceToken += 1;
    lastAnnouncedSegmentKey = '';
    lastSpokenText = '';
    const announcer = document.getElementById('editor-segment-announcer');
    if (announcer) announcer.textContent = '';
}
