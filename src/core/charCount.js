// Character budget for the Count characters dialog.
// Lengths are UTF-16 code units, the same count as a segment row.

/** The translation may be at most this much longer than the source. */
export const MAX_ALLOWANCE = 100;

/**
 * @param {number} sourceLength
 * @param {number} allowancePercent
 * @returns {number|null} Rounded-up budget, or null when there is nothing to compare.
 */
export function characterBudget(sourceLength, allowancePercent) {
    const length = Math.max(0, Math.trunc(Number(sourceLength) || 0));
    const percent = Math.trunc(Number(allowancePercent));
    if (!Number.isFinite(percent) || percent < 0 || length <= 0) return null;
    const capped = Math.min(percent, MAX_ALLOWANCE);
    return Math.ceil((length * (100 + capped)) / 100);
}

/**
 * @param {number} sourceLength
 * @param {number} targetLength
 * @param {number} allowancePercent
 * @returns {{ kind: 'plain'|'empty'|'fit'|'over', count: number, budget: number|null, left: number|null, over: number|null }}
 */
export function characterFit(sourceLength, targetLength, allowancePercent) {
    const count = Math.max(0, Math.trunc(Number(targetLength) || 0));
    const budget = characterBudget(sourceLength, allowancePercent);
    if (budget == null) {
        return { kind: 'plain', count, budget: null, left: null, over: null };
    }
    if (count === 0) {
        return { kind: 'empty', count, budget, left: budget, over: null };
    }
    if (count > budget) {
        return { kind: 'over', count, budget, left: null, over: count - budget };
    }
    return { kind: 'fit', count, budget, left: budget - count, over: null };
}

/**
 * @param {string} value
 * @returns {number|null}
 */
export function parseAllowance(value) {
    if (value === '' || value == null) return null;
    const n = Number(value);
    if (!Number.isFinite(n)) return null;
    return Math.min(MAX_ALLOWANCE, Math.max(0, Math.round(n)));
}

/**
 * @param {string} search
 * @returns {boolean}
 */
export function hasCharactersParam(search) {
    const raw = String(search || '');
    const query = raw.startsWith('?') ? raw.slice(1) : raw;
    return new URLSearchParams(query).has('characters');
}

/**
 * @param {string} search
 * @param {boolean} on
 * @returns {string} Query string, including the leading ? when any param remains.
 */
export function searchWithCharacters(search, on) {
    const raw = String(search || '');
    const query = raw.startsWith('?') ? raw.slice(1) : raw;
    const params = new URLSearchParams(query);
    if (on) params.set('characters', '');
    else params.delete('characters');
    const parts = [];
    params.forEach((value, key) => {
        parts.push(value === '' ? encodeURIComponent(key) : `${encodeURIComponent(key)}=${encodeURIComponent(value)}`);
    });
    return parts.length ? `?${parts.join('&')}` : '';
}
