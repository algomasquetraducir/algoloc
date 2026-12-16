// Parse Explain answers into Meaning / Tone / Tags blocks.

/**
 * @typedef {{ id: 'meaning'|'tone'|'tags'|'body', body: string }} ExplainSection
 */

const LABEL_IDS = [
    { id: 'meaning', keys: ['meaning', 'significado', 'sentido'] },
    { id: 'tone', keys: ['tone', 'tono'] },
    { id: 'tags', keys: ['tags', 'etiquetas'] }
];

const EMPTY_TAGS_RE = /^(none|n\/a|no tags?|sin etiquetas|ningun[ao]s?)\.?$/i;

/**
 * @param {string} label
 * @returns {'meaning'|'tone'|'tags'|null}
 */
function matchSectionId(label) {
    const key = String(label || '')
        .trim()
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '');
    for (const row of LABEL_IDS) {
        if (row.keys.includes(key)) return row.id;
    }
    return null;
}

/**
 * Splits a model Explain answer into labeled sections.
 * Unlabeled text becomes a single `body` section.
 * @param {string} text
 * @returns {ExplainSection[]}
 */
export function parseExplainSections(text) {
    const raw = String(text || '').trim();
    if (!raw) return [];

    const lines = raw.split(/\r?\n/);
    /** @type {ExplainSection[]} */
    const sections = [];
    /** @type {ExplainSection|null} */
    let current = null;

    for (const line of lines) {
        const match = line.match(/^([A-Za-zÁÉÍÓÚÜÑáéíóúüñ]+)\s*:\s*(.*)$/);
        const id = match ? matchSectionId(match[1]) : null;
        if (id) {
            current = { id, body: String(match[2] || '').trim() };
            sections.push(current);
            continue;
        }
        if (current) {
            const extra = line.trimEnd();
            current.body = current.body ? `${current.body}\n${extra}` : extra.trim();
        }
    }

    if (!sections.length) {
        return [{ id: 'body', body: raw }];
    }
    return sections.map((section) => ({
        ...section,
        body: String(section.body || '').trim()
    }));
}

/**
 * Tags stay hidden when the source has no markup, or the model said there are none.
 * @param {ExplainSection|undefined} section
 * @param {boolean} hasSourceTags
 * @returns {boolean}
 */
export function shouldShowTagsSection(section, hasSourceTags) {
    if (!hasSourceTags || !section || section.id !== 'tags') return false;
    const body = String(section.body || '').trim();
    if (!body) return false;
    return !EMPTY_TAGS_RE.test(body);
}
