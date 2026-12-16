// One glossary term. The file is never part of the request.

const POS = new Set(['noun', 'verb', 'adj', 'adv', '']);

/**
 * @param {{ term: string, target?: string, sourceLang?: string, targetLang?: string }} input
 * @returns {Array<{ role: 'system'|'user', content: string }>}
 */
export function buildTermSuggestMessages({ term, target = '', sourceLang = '', targetLang = '' }) {
    return [
        {
            role: 'system',
            content: 'You describe one glossary term. Reply with JSON only: {"pos":"noun"|"verb"|"adj"|"adv"|"","definition":"one short sentence"}. Leave pos as an empty string if you are not sure. Do not guess a part of speech from the shape of the word.'
        },
        {
            role: 'user',
            content: `Source language: ${sourceLang}\nTarget language: ${targetLang}\nTerm: ${term}\nTranslation: ${target}`
        }
    ];
}

/**
 * @param {string} text
 * @returns {{ pos: string, definition: string }|null}
 */
export function parseTermSuggestion(text) {
    const match = String(text || '').match(/\{[\s\S]*\}/);
    if (!match) return null;
    let data;
    try {
        data = JSON.parse(match[0]);
    } catch {
        return null;
    }
    const pos = POS.has(data?.pos) ? data.pos : '';
    const definition = String(data?.definition || '').replace(/\s+/g, ' ').trim().slice(0, 280);
    if (!pos && !definition) return null;
    return { pos, definition };
}

/**
 * @param {{ term: string, target?: string, sourceLang?: string, targetLang?: string, send: (messages: Array<{ role: string, content: string }>) => Promise<{ text?: string }> }} input
 * @returns {Promise<{ pos: string, definition: string }|null>}
 */
export async function suggestGlossaryTerm({ term, target, sourceLang, targetLang, send }) {
    const clean = String(term || '').trim();
    if (!clean) return null;
    const messages = buildTermSuggestMessages({
        term: clean,
        target: String(target || '').trim(),
        sourceLang,
        targetLang
    });
    const response = await send(messages);
    return parseTermSuggestion(response?.text || '');
}
