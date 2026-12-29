// src/core/ai/segmentTranslate.js
// Pure helpers for per-segment AI translation, context summaries, and LM Studio batch parsing.

/**
 * Short disclosure chips for a context pack (UI).
 * @param {import('./contextPack.js').ContextPack} pack
 * @returns {{ glossaryCount: number, tmBestScore: number|null, neighborCount: number, hasMeta: boolean, dropped: string[] }}
 */
export function summarizeContextPack(pack) {
    const glossaryCount = pack?.glossaryHits?.length || 0;
    const neighborCount = pack?.neighbors?.length || 0;
    const tm = pack?.tmMatches || [];
    const tmBestScore = tm.length ? Number(tm[0].score) || null : null;
    return {
        glossaryCount,
        tmBestScore,
        neighborCount,
        hasMeta: Boolean(pack?.segmentMeta),
        dropped: Array.isArray(pack?.dropped) ? pack.dropped.slice() : []
    };
}

/**
 * Stable short hash for provenance (not cryptographic).
 * @param {string} text
 * @returns {string}
 */
export function hashForAiMeta(text) {
    const s = String(text ?? '');
    let h = 2166136261;
    for (let i = 0; i < s.length; i++) {
        h ^= s.charCodeAt(i);
        h = Math.imul(h, 16777619);
    }
    return (h >>> 0).toString(16).padStart(8, '0');
}

/**
 * @param {string} raw
 * @returns {unknown[]|null}
 */
function tryParseJsonArray(raw) {
    try {
        const start = raw.indexOf('[');
        const end = raw.lastIndexOf(']');
        if (start < 0 || end <= start) return null;
        const parsed = JSON.parse(raw.slice(start, end + 1));
        return Array.isArray(parsed) ? parsed : null;
    } catch {
        return null;
    }
}

/**
 * Parses a batch pre-translation JSON object response into an id -> translation map.
 * Supports `{ "id": "..." }` objects (preferred) and same-length JSON arrays as fallback.
 * @param {string} raw
 * @param {string[]} expectedIds
 * @returns {Map<string, string>|null}
 */
export function parseBatchTranslationResponse(raw, expectedIds) {
    const text = String(raw ?? '').trim();
    const ids = Array.isArray(expectedIds) ? expectedIds.map((id) => String(id)) : [];
    if (!text || !ids.length) return null;

    const unfenced = text
        .replace(/^```(?:json)?\s*/i, '')
        .replace(/\s*```$/i, '')
        .trim();

    for (const candidate of [unfenced, text]) {
        const start = candidate.indexOf('{');
        const end = candidate.lastIndexOf('}');
        if (start >= 0 && end > start) {
            try {
                const parsed = JSON.parse(candidate.slice(start, end + 1));
                if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
                    const out = new Map();
                    for (const id of ids) {
                        if (typeof parsed[id] === 'string') {
                            out.set(id, parsed[id]);
                        }
                    }
                    if (out.size > 0) return out;
                }
            } catch {
                /* fall through to array fallback */
            }
        }
    }

    const fromArray = tryParseJsonArray(unfenced) || tryParseJsonArray(text);
    if (fromArray && fromArray.length === ids.length && fromArray.every((v) => typeof v === 'string')) {
        const out = new Map();
        ids.forEach((id, idx) => out.set(id, fromArray[idx]));
        return out;
    }

    return null;
}

/**
 * @returns {string}
 */
export function createAiRunId() {
    return `seg_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}
