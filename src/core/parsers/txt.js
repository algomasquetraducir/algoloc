import { countWords } from '../utils/text.js';
import { joinSegmentTranslationsForExport } from '../segmentation.js';
import { stripBom } from '../utils/xml.js';

export function parseTxtContent(content) {
    const entries = [];
    const lines = stripBom(content).split('\n');
    let unitIndex = 0;
    for (let i = 0; i < lines.length; i++) {
        const text = lines[i].replace(/\r$/, '').trim();
        if (!text) continue;
        unitIndex += 1;
        entries.push({
            msgid: text,
            msgstr: '',
            msgctxt: '',
            isHeader: false,
            importFuzzy: false,
            comments: [],
            unitIndex,
            structureKind: 'line',
            sentenceSegments: [{
                original: text,
                translation: '',
                wordCountOriginal: countWords(text),
                wordCountTranslation: 0,
                isTranslated: false
            }],
            positions: [entries.length],
            _lineIndex: i
        });
    }
    return entries;
}

export function reconstructTxt(entries, originalContent) {
    const hasBom = originalContent.charCodeAt(0) === 0xFEFF;
    const lines = stripBom(originalContent).split('\n');
    const entryMap = {};
    for (let i = 0; i < entries.length; i++) {
        const e = entries[i];
        const idx = e._lineIndex !== undefined ? e._lineIndex : i;
        entryMap[idx] = e;
    }
    const result = [];
    for (let i = 0; i < lines.length; i++) {
        const rawLine = lines[i];
        const trimmed = rawLine.replace(/\r$/, '').trim();
        if (!trimmed) {
            result.push(rawLine);
        } else if (entryMap[i] !== undefined) {
            const e = entryMap[i];
            const segs = e.sentenceSegments || [];
            const hasTranslation = segs.some((s) => String(s.translation || '').trim() !== '');
            if (hasTranslation) {
                const translation = joinSegmentTranslationsForExport(segs);
                // Function replacement avoids JS special tokens ($100, $&, $')
                result.push(rawLine.replace(trimmed, () => translation));
            } else {
                result.push(rawLine);
            }
        } else {
            result.push(rawLine);
        }
    }
    const joined = result.join('\n');
    return hasBom ? '\uFEFF' + joined : joined;
}
