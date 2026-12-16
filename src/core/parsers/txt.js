export function parseTxtContent(content) {
    const entries = [];
    const lines = content.split('\n');
    let unitIndex = 0;
    for (let i = 0; i < lines.length; i++) {
        const text = lines[i].trim();
        if (!text) continue;
        unitIndex += 1;
        entries.push({
            msgid: text,
            msgctxt: '',
            unitIndex,
            structureKind: 'line',
            sentenceSegments: [{ original: text, translation: '' }],
            positions: [entries.length],
            _lineIndex: i
        });
    }
    return entries;
}

export function reconstructTxt(entries, originalContent) {
    const lines = originalContent.split('\n');
    const usedIndices = new Set();
    const entryMap = {};
    for (let i = 0; i < entries.length; i++) {
        const e = entries[i];
        const idx = e._lineIndex !== undefined ? e._lineIndex : i;
        usedIndices.add(idx);
        entryMap[idx] = e;
    }
    const result = [];
    for (let i = 0; i < lines.length; i++) {
        const trimmed = lines[i].trim();
        if (!trimmed) {
            result.push(lines[i]);
        } else if (entryMap[i] !== undefined) {
            const e = entryMap[i];
            const translation = e.sentenceSegments?.[0]?.translation;
            if (translation) {
                result.push(lines[i].replace(trimmed, translation));
            } else {
                result.push(lines[i]);
            }
        } else {
            result.push(lines[i]);
        }
    }
    return result.join('\n');
}
