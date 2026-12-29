// Pure pre-translate planning: scope, auto-copy, TM stage, ETA helpers.

import { hashForAiMeta } from './segmentTranslate.js';
import { evaluateTmContextMatch } from '../tmContext.js';

const URL_RE = /^(https?:\/\/\S+|www\.\S+)$/i;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PUNCT_WS_RE = /^[\s\p{P}\p{S}]*$/u;

/**
 * @param {object} segment Dexie segment row
 * @param {{ scope?: 'empty' }} [options]
 * @returns {boolean}
 */
export function segmentInPretranslateScope(segment, options = {}) {
    const scope = options.scope || 'empty';
    if (segment?.validated) return false;
    if (scope === 'empty') {
        return !String(segment?.target ?? '').trim();
    }
    return true;
}

/**
 * Auto-copy without calling a model (punctuation/whitespace, URL, email).
 * @param {string} source
 * @returns {{ copy: boolean, target: string, origin: 'copy' }|null}
 */
export function tryAutoCopySource(source) {
    const s = String(source ?? '');
    const trimmed = s.trim();
    if (!trimmed) return { copy: true, target: s, origin: 'copy' };
    if (URL_RE.test(trimmed) || EMAIL_RE.test(trimmed)) {
        return { copy: true, target: s, origin: 'copy' };
    }
    if (PUNCT_WS_RE.test(s)) {
        return { copy: true, target: s, origin: 'copy' };
    }
    return null;
}

/**
 * Stage from exact Main TM when all 100% candidates agree (or single 101%).
 * When `activeContext` is provided, refuses to auto-stage any 100% match whose
 * stored key or surrounding context differs from the active segment so Local AI
 * can translate it with `META:` instead.
 * @param {Array<{ source: string, target: string, score: number, origin?: string, prevSource?: string, nextSource?: string, contextKey?: string }>} matches
 * @param {{ prevSource?: string, nextSource?: string, contextKey?: string } | null} [activeContext=null]
 * @returns {{ target: string, origin: 'tm' }|null}
 */
export function pickConsensusTmTarget(matches, activeContext = null) {
    if (!Array.isArray(matches) || !matches.length) return null;

    const contextHits = matches.filter((m) => Number(m.score) >= 101);
    if (contextHits.length === 1 && String(contextHits[0].target ?? '').length) {
        return { target: String(contextHits[0].target), origin: 'tm' };
    }

    const exact = matches.filter((m) => Number(m.score) >= 100 && Number(m.score) < 101);
    if (!exact.length) return null;

    if (activeContext && exact.some((m) => evaluateTmContextMatch(m, activeContext, m.score).caution)) {
        return null;
    }

    const targets = exact.map((m) => String(m.target ?? ''));
    const first = targets[0];
    if (!first.trim()) return null;
    if (targets.every((t) => t === first)) {
        return { target: first, origin: 'tm' };
    }
    return null;
}

/**
 * Context-aware dedupe key: identical source alone is not enough.
 * @param {{ source: string, contextLabel?: string, prevSource?: string, nextSource?: string, tokenSignature?: string }} parts
 * @returns {string}
 */
export function buildDedupeKey(parts) {
    return [
        String(parts.source ?? ''),
        String(parts.tokenSignature ?? ''),
        String(parts.contextLabel ?? ''),
        String(parts.prevSource ?? ''),
        String(parts.nextSource ?? '')
    ].join('\u0001');
}

/**
 * Rolling ETA from recent segment durations (ms).
 * @param {number[]} recentDurationsMs
 * @param {number} remaining
 * @returns {{ etaMs: number|null, avgMs: number|null }}
 */
export function estimateEta(recentDurationsMs, remaining) {
    const samples = (recentDurationsMs || []).filter((n) => Number.isFinite(n) && n > 0);
    if (!samples.length || remaining <= 0) {
        return { etaMs: remaining <= 0 ? 0 : null, avgMs: null };
    }
    const avgMs = samples.reduce((a, b) => a + b, 0) / samples.length;
    return { etaMs: Math.round(avgMs * remaining), avgMs: Math.round(avgMs) };
}

/**
 * Soft time band for preflight (not a promise).
 * @param {number} segmentCount
 * @param {'cloud'|'local'} providerClass
 * @returns {{ minMinutes: number, maxMinutes: number }}
 */
export function estimateSoftTimeBand(segmentCount, providerClass) {
    const n = Math.max(0, Number(segmentCount) || 0);
    const perSegSec = providerClass === 'local' ? 8 : 1.5;
    const totalSec = n * perSegSec;
    const minMinutes = Math.max(1, Math.round(totalSec / 60 * 0.6));
    const maxMinutes = Math.max(minMinutes + 1, Math.round(totalSec / 60 * 1.8));
    return { minMinutes, maxMinutes };
}

/**
 * @param {string} source
 * @returns {string}
 */
export function hashSegmentSource(source) {
    return hashForAiMeta(source);
}

/**
 * Formats ETA for UI.
 * @param {number|null} etaMs
 * @returns {string|null} e.g. "about 3 min"
 */
export function formatEtaMinutes(etaMs) {
    if (etaMs == null || !Number.isFinite(etaMs)) return null;
    if (etaMs < 15000) return 'lt1';
    const minutes = Math.max(1, Math.round(etaMs / 60000));
    return String(minutes);
}
