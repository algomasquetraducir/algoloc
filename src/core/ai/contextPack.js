// Budget-aware context pack for AI prompts.
// Only matched glossary, capped TM/neighbors, and bounded instructions.
// Never sends the entire TM or glossary.

/**
 * Rough token estimate (chars / 4). Conservative for budgeting, not billing.
 * @param {string} text
 * @returns {number}
 */
export function estimateTokenCount(text) {
    const s = String(text ?? '');
    if (!s) return 0;
    return Math.max(1, Math.ceil(s.length / 4));
}

/**
 * @typedef {{ id?: string, source: string, target: string, score?: number }} ContextTmMatch
 * @typedef {{ term: string, target: string }} ContextGlossaryHit
 * @typedef {{ role: 'prev'|'next', source: string, target?: string }} ContextNeighbor
 */

/**
 * @typedef {Object} ContextPackInput
 * @property {string} source
 * @property {string} [segmentId]
 * @property {ContextNeighbor[]} [neighbors]
 * @property {ContextTmMatch[]} [tmMatches]
 * @property {ContextGlossaryHit[]} [glossaryHits]
 * @property {string} [projectInstructions]
 * @property {string} [presetInstruction]
 * @property {number} [budgetTokens] Default 3500 for one segment pack
 * @property {number} [maxTm] Default 3
 * @property {number} [maxNeighbors] Default 2
 */

/**
 * @typedef {Object} ContextPack
 * @property {string} source
 * @property {string} [segmentId]
 * @property {ContextNeighbor[]} neighbors
 * @property {ContextTmMatch[]} tmMatches
 * @property {ContextGlossaryHit[]} glossaryHits
 * @property {string} projectInstructions
 * @property {string} presetInstruction
 * @property {number} usedTokens
 * @property {number} budgetTokens
 * @property {string[]} dropped  Human-readable drop reasons for disclosure
 */

/**
 * Builds a context pack that fits within a token budget.
 * Protected (never truncated): current source, glossary hits that match, instructions up to a soft cap.
 * Dropped first when over budget: lower TM matches, then farther neighbors.
 * @param {ContextPackInput} input
 * @returns {ContextPack}
 */
export function buildContextPack(input) {
    const budget = Math.max(200, Number(input.budgetTokens) > 0 ? Number(input.budgetTokens) : 3500);
    const maxTm = input.maxTm != null ? Math.max(0, Number(input.maxTm)) : 3;
    const maxNeighbors = input.maxNeighbors != null ? Math.max(0, Number(input.maxNeighbors)) : 2;
    /** @type {string[]} */
    const dropped = [];

    const source = String(input.source ?? '');
    const segmentId = input.segmentId ? String(input.segmentId) : undefined;

    const projectInstructions = clampText(String(input.projectInstructions ?? ''), 1200);
    const presetInstruction = clampText(String(input.presetInstruction ?? ''), 600);

    // Glossary: only entries already matched to this source (caller responsibility).
    const glossaryHits = (input.glossaryHits || [])
        .filter((g) => g && String(g.term || '').trim())
        .map((g) => ({
            term: String(g.term),
            target: String(g.target ?? '')
        }));

    let tmMatches = (input.tmMatches || [])
        .filter((m) => m && String(m.source || '').trim())
        .slice()
        .sort((a, b) => (Number(b.score) || 0) - (Number(a.score) || 0))
        .slice(0, maxTm)
        .map((m) => ({
            id: m.id,
            source: String(m.source),
            target: String(m.target ?? ''),
            score: Number(m.score) || 0
        }));

    let neighbors = (input.neighbors || [])
        .filter((n) => n && String(n.source || '').trim())
        .slice(0, maxNeighbors)
        .map((n) => ({
            role: n.role === 'next' ? 'next' : 'prev',
            source: String(n.source),
            target: n.target != null ? String(n.target) : undefined
        }));

    const pack = () => ({
        source,
        segmentId,
        neighbors: neighbors.slice(),
        tmMatches: tmMatches.slice(),
        glossaryHits: glossaryHits.slice(),
        projectInstructions,
        presetInstruction,
        usedTokens: measurePack({
            source,
            neighbors,
            tmMatches,
            glossaryHits,
            projectInstructions,
            presetInstruction
        }),
        budgetTokens: budget,
        dropped: dropped.slice()
    });

    let current = pack();
    while (current.usedTokens > budget && tmMatches.length > 0) {
        const removed = tmMatches.pop();
        dropped.push(`tm:${removed?.score ?? '?'}`);
        current = pack();
    }
    while (current.usedTokens > budget && neighbors.length > 0) {
        const removed = neighbors.pop();
        dropped.push(`neighbor:${removed?.role ?? '?'}`);
        current = pack();
    }

    // Still over budget: trim project instructions (never source or glossary).
    if (current.usedTokens > budget && projectInstructions) {
        const overflow = current.usedTokens - budget;
        const trimChars = Math.min(projectInstructions.length, overflow * 4 + 32);
        const trimmed = projectInstructions.slice(0, Math.max(0, projectInstructions.length - trimChars)).trim();
        if (trimmed !== projectInstructions) {
            dropped.push('instructions:trimmed');
            return {
                ...current,
                projectInstructions: trimmed,
                usedTokens: measurePack({
                    source,
                    neighbors,
                    tmMatches,
                    glossaryHits,
                    projectInstructions: trimmed,
                    presetInstruction
                }),
                dropped: dropped.slice()
            };
        }
    }

    return current;
}

/**
 * @param {object} parts
 * @returns {number}
 */
function measurePack(parts) {
    let total = estimateTokenCount(parts.source);
    total += estimateTokenCount(parts.projectInstructions);
    total += estimateTokenCount(parts.presetInstruction);
    for (const g of parts.glossaryHits || []) {
        total += estimateTokenCount(`${g.term}\0${g.target}`);
    }
    for (const m of parts.tmMatches || []) {
        total += estimateTokenCount(`${m.source}\0${m.target}`);
    }
    for (const n of parts.neighbors || []) {
        total += estimateTokenCount(`${n.source}\0${n.target || ''}`);
    }
    return total;
}

/**
 * @param {string} text
 * @param {number} maxChars
 */
function clampText(text, maxChars) {
    if (text.length <= maxChars) return text;
    return text.slice(0, maxChars).trim();
}
