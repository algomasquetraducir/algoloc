// Pure helpers for per-segment Translate / Alternatives (Phase C).

/**
 * Parses an alternatives model response into candidate strings.
 * Prefers a JSON array; falls back to non-empty lines.
 * @param {string} text
 * @param {number} [max=3]
 * @returns {string[]}
 */
export function parseModelAlternatives(text, max = 3) {
    const raw = String(text ?? '').trim();
    if (!raw) return [];

    const fromJson = tryParseJsonArray(raw);
    if (fromJson) {
        return fromJson
            .map((item) => String(item ?? '').trim())
            .filter(Boolean)
            .slice(0, max);
    }

    // Strip common markdown fences then split lines
    const unfenced = raw
        .replace(/^```(?:json)?\s*/i, '')
        .replace(/\s*```$/i, '')
        .trim();
    const fromJson2 = tryParseJsonArray(unfenced);
    if (fromJson2) {
        return fromJson2
            .map((item) => String(item ?? '').trim())
            .filter(Boolean)
            .slice(0, max);
    }

    return unfenced
        .split(/\r?\n/)
        .map((line) => line.replace(/^\s*[-*\d.)]+\s*/, '').trim())
        .filter(Boolean)
        .slice(0, max);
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
 * Short disclosure chips for a context pack (UI).
 * @param {import('./contextPack.js').ContextPack} pack
 * @returns {{ glossaryCount: number, tmBestScore: number|null, neighborCount: number, dropped: string[] }}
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
        dropped: Array.isArray(pack?.dropped) ? pack.dropped.slice() : []
    };
}

/**
 * Parses an Assist model response into kind + text.
 * Prefers JSON `{ kind, text }`; falls back to plain text as an answer.
 * @param {string} raw
 * @returns {{ kind: 'answer'|'rewrite', text: string }}
 */
export function parseAssistResponse(raw) {
    const text = String(raw ?? '').trim();
    if (!text) return { kind: 'answer', text: '' };

    const unfenced = text
        .replace(/^```(?:json)?\s*/i, '')
        .replace(/\s*```$/i, '')
        .trim();

    const fromJson = tryParseAssistJson(unfenced) || tryParseAssistJson(text);
    if (fromJson) return fromJson;

    const kindLine = unfenced.match(/^\s*KIND:\s*(rewrite|answer)\s*$/im);
    const textBlock = unfenced.match(/TEXT:\s*([\s\S]+)/i);
    if (kindLine && textBlock) {
        const kind = kindLine[1].toLowerCase() === 'rewrite' ? 'rewrite' : 'answer';
        return { kind, text: textBlock[1].trim() };
    }

    return { kind: 'answer', text: unfenced };
}

/**
 * @param {string} raw
 * @returns {{ kind: 'answer'|'rewrite', text: string }|null}
 */
function tryParseAssistJson(raw) {
    try {
        const start = raw.indexOf('{');
        const end = raw.lastIndexOf('}');
        if (start < 0 || end <= start) return null;
        const parsed = JSON.parse(raw.slice(start, end + 1));
        if (!parsed || typeof parsed !== 'object') return null;
        const body = String(parsed.text ?? parsed.answer ?? parsed.rewrite ?? '').trim();
        if (!body) return null;
        const kind = parsed.kind === 'rewrite' || parsed.rewrite ? 'rewrite' : 'answer';
        return { kind, text: body };
    } catch {
        return null;
    }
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
