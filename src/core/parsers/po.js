// src/core/parsers/po.js
import { countWords } from '../utils/text.js';
import { joinSegmentTranslations, joinSegmentTranslationsForExport } from '../segmentation.js';
import { sourceRefFromPoComment } from '../utils/entryMeta.js';
import { stripBom } from '../utils/xml.js';

const PO_UNESCAPE_MAP = {
    n: '\n',
    t: '\t',
    r: '\r',
    '"': '"',
    '\\': '\\'
};

/**
 * Unescapes a string from PO format using a single pass so `\\n` stays literal `\n`.
 * Preserves HTML/game tags like `<br/>` verbatim (no silent conversion to `\n`).
 * @param {string} s - The PO string to unescape.
 * @returns {string} The clean, unescaped string.
 */
export function unescapePoString(s) {
    let raw = String(s ?? '');
    if (raw.startsWith('"') && raw.endsWith('"') && raw.length >= 2) {
        raw = raw.slice(1, -1);
    }
    return raw.replace(/\\([ntr"\\])/g, (_, ch) => PO_UNESCAPE_MAP[ch] ?? ch);
}

/**
 * Escapes a string back into PO format.
 * Adds start/end quotes and escapes special characters.
 * @param {string} s - The standard string to escape.
 * @returns {string} The escaped string ready for a PO file.
 */
export function escapePoString(s) {
    const escaped = String(s ?? '')
        .replace(/\\/g, '\\\\')
        .replace(/"/g, '\\"')
        .replace(/\r/g, '\\r')
        .replace(/\n/g, '\\n')
        .replace(/\t/g, '\\t');
    return `"${escaped}"`;
}

/**
 * Parses the raw content of a .po file and converts it into AlgoLoc's internal state array.
 * Supports multiline msgctxt, msgid, msgid_plural, msgstr, and plural msgstr[n] forms.
 * Each plural form becomes its own editable linked entry so translators can edit
 * msgstr[0], msgstr[1], msgstr[2], etc. independently; reconstructPo reassembles them.
 * @param {string} content - The full string content of the .po file.
 * @returns {Array<Object>}
 */
export function parsePoContent(content) {
    const rawEntries = [];
    const obsoleteBlocks = [];
    let currentEntry = null;
    let activeField = '';
    let activePluralIndex = -1;
    const lines = stripBom(content).replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');

    const flushEntry = () => {
        if (!currentEntry) return;
        if (currentEntry.msgid !== undefined || currentEntry.msgctxt !== undefined) {
            if (currentEntry.msgstr === undefined && !currentEntry.msgstrPlural) {
                currentEntry.msgstr = '';
            }
            rawEntries.push(currentEntry);
        } else if (Array.isArray(currentEntry.comments) && currentEntry.comments.some((c) => c.startsWith('#~'))) {
            obsoleteBlocks.push(currentEntry.comments.join('\n'));
        }
        currentEntry = null;
        activeField = '';
        activePluralIndex = -1;
    };

    for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        const trimmedLine = line.trim();

        if (trimmedLine.startsWith('#')) {
            if (currentEntry && (currentEntry.msgid !== undefined || currentEntry.msgstr !== undefined || currentEntry.msgstrPlural)) {
                flushEntry();
            }
            if (!currentEntry) {
                currentEntry = { comments: [] };
            }
            currentEntry.comments = currentEntry.comments || [];
            currentEntry.comments.push(trimmedLine);
            if (trimmedLine.includes('#, fuzzy')) {
                currentEntry.importFuzzy = true;
            }
            if (trimmedLine.startsWith('#:') && !currentEntry.sourceRef) {
                const ref = sourceRefFromPoComment(trimmedLine);
                if (ref) {
                    currentEntry.sourceRef = ref;
                }
            }
            continue;
        }

        if (trimmedLine.startsWith('msgctxt ')) {
            if (currentEntry && currentEntry.msgid !== undefined) {
                flushEntry();
            }
            if (!currentEntry) currentEntry = { comments: [] };
            currentEntry.msgctxt = unescapePoString(trimmedLine.substring(8).trim());
            activeField = 'msgctxt';
            activePluralIndex = -1;
        } else if (trimmedLine.startsWith('msgid_plural ')) {
            if (!currentEntry) currentEntry = { comments: [] };
            currentEntry.msgid_plural = unescapePoString(trimmedLine.substring(13).trim());
            activeField = 'msgid_plural';
            activePluralIndex = -1;
        } else if (trimmedLine.startsWith('msgid ')) {
            if (currentEntry && currentEntry.msgid !== undefined) {
                flushEntry();
            }
            if (!currentEntry) currentEntry = { comments: [] };
            currentEntry.msgid = unescapePoString(trimmedLine.substring(6).trim());
            activeField = 'msgid';
            activePluralIndex = -1;
        } else if (/^msgstr\[\d+\]\s+/.test(trimmedLine)) {
            const m = trimmedLine.match(/^msgstr\[(\d+)\]\s+(.*)$/);
            if (!currentEntry) currentEntry = { comments: [] };
            const idx = parseInt(m[1], 10);
            if (!Array.isArray(currentEntry.msgstrPlural)) {
                currentEntry.msgstrPlural = [];
            }
            currentEntry.msgstrPlural[idx] = unescapePoString(m[2].trim());
            if (idx === 0) currentEntry.msgstr = currentEntry.msgstrPlural[0];
            activeField = 'msgstr_plural';
            activePluralIndex = idx;
        } else if (trimmedLine.startsWith('msgstr ')) {
            if (!currentEntry) currentEntry = { comments: [] };
            currentEntry.msgstr = unescapePoString(trimmedLine.substring(7).trim());
            activeField = 'msgstr';
            activePluralIndex = -1;
        } else if (trimmedLine.startsWith('"') && trimmedLine.endsWith('"') && trimmedLine.length >= 2) {
            if (currentEntry) {
                const unescapedPart = unescapePoString(trimmedLine);
                if (activeField === 'msgctxt') {
                    currentEntry.msgctxt = (currentEntry.msgctxt || '') + unescapedPart;
                } else if (activeField === 'msgid_plural') {
                    currentEntry.msgid_plural = (currentEntry.msgid_plural || '') + unescapedPart;
                } else if (activeField === 'msgstr_plural' && activePluralIndex >= 0) {
                    currentEntry.msgstrPlural[activePluralIndex] = (currentEntry.msgstrPlural[activePluralIndex] || '') + unescapedPart;
                    if (activePluralIndex === 0) currentEntry.msgstr = currentEntry.msgstrPlural[0];
                } else if (activeField === 'msgstr') {
                    currentEntry.msgstr = (currentEntry.msgstr || '') + unescapedPart;
                } else {
                    currentEntry.msgid = (currentEntry.msgid || '') + unescapedPart;
                }
            }
        } else if (trimmedLine === '') {
            flushEntry();
        }
    }

    flushEntry();

    // Expand plural entries into editable linked rows (one per msgstr[k]).
    const entries = [];
    let unitIndex = 0;
    let pluralGroupSeq = 0;

    for (const entry of rawEntries) {
        if (entry.msgid === '' && entry.msgctxt === undefined) {
            entry.isHeader = true;
            const msgstr = entry.msgstr ?? '';
            entry.msgstr = msgstr;
            entry.sentenceSegments = [{
                original: entry.msgid,
                translation: msgstr,
                wordCountOriginal: countWords(entry.msgid),
                wordCountTranslation: countWords(msgstr),
                isTranslated: msgstr.trim() !== ''
            }];
            entries.push(entry);
            continue;
        }

        const isPlural = entry.msgid_plural !== undefined || Array.isArray(entry.msgstrPlural);
        if (!isPlural) {
            entry.isHeader = false;
            unitIndex += 1;
            entry.unitIndex = unitIndex;
            const originalText = entry.msgid || '';
            const translationText = entry.msgstr || '';
            entry.sentenceSegments = [{
                original: originalText,
                translation: translationText,
                wordCountOriginal: countWords(originalText),
                wordCountTranslation: countWords(translationText),
                isTranslated: translationText.trim() !== ''
            }];
            entries.push(entry);
            continue;
        }

        pluralGroupSeq += 1;
        const groupId = `po-plural-${pluralGroupSeq}`;
        const rawForms = Array.isArray(entry.msgstrPlural) ? entry.msgstrPlural : [entry.msgstr || ''];
        const count = Math.max(entry.msgid_plural !== undefined ? 2 : 1, rawForms.length);
        const baseCtx = entry.msgctxt;

        for (let k = 0; k < count; k++) {
            unitIndex += 1;
            const sourceText = k === 0 ? (entry.msgid || '') : (entry.msgid_plural || entry.msgid || '');
            const transText = rawForms[k] ?? '';
            const labelCtx = k === 0
                ? baseCtx
                : (baseCtx ? `${baseCtx} · plural[${k}]` : `plural[${k}]`);

            const row = {
                comments: k === 0 ? (entry.comments || []) : [],
                ...(k === 0 && entry.sourceRef ? { sourceRef: entry.sourceRef } : {}),
                ...(labelCtx !== undefined ? { msgctxt: labelCtx } : {}),
                msgid: sourceText,
                ...(k === 0 && entry.msgid_plural !== undefined ? { msgid_plural: entry.msgid_plural } : {}),
                msgstr: transText,
                isHeader: false,
                importFuzzy: Boolean(entry.importFuzzy),
                unitIndex,
                _poPluralGroup: groupId,
                _poPluralIndex: k,
                _poPluralCount: count,
                ...(baseCtx !== undefined ? { _poBaseMsgctxt: baseCtx } : {}),
                ...(k === 0 && entry.msgstrPlural ? { msgstrPlural: rawForms.slice() } : {}),
                sentenceSegments: [{
                    original: sourceText,
                    translation: transText,
                    wordCountOriginal: countWords(sourceText),
                    wordCountTranslation: countWords(transText),
                    isTranslated: transText.trim() !== '',
                    plural: true
                }]
            };
            entries.push(row);
        }
    }

    if (obsoleteBlocks.length > 0) {
        if (entries.length > 0) {
            entries[0]._poObsoleteBlocks = obsoleteBlocks;
        } else {
            entries.push({
                isHeader: true,
                _poObsoleteOnly: true,
                _poObsoleteBlocks: obsoleteBlocks,
                msgid: '',
                msgstr: '',
                sentenceSegments: []
            });
        }
    }

    return entries;
}

function getEffectiveEntryText(entry) {
    if (entry.sentenceSegments && entry.sentenceSegments.length > 0) {
        if (entry.isHeader) return entry.msgstr || '';
        if (entry.sentenceSegments.length > 1) return joinSegmentTranslationsForExport(entry.sentenceSegments);
        return joinSegmentTranslations(entry.sentenceSegments);
    }
    return entry.msgstr || '';
}

/**
 * Reconstructs the string content of a PO file from the internal state array.
 * Reassembles linked plural rows (`_poPluralGroup`) into single `msgid` +
 * `msgid_plural` + `msgstr[0..n]` blocks and drops `#, fuzzy` once translated.
 * @param {Array<Object>} entries
 * @returns {string}
 */
export function reconstructPo(entries) {
    let poContent = '';
    const emittedGroups = new Set();

    // Group plural rows by _poPluralGroup in advance.
    const pluralGroups = new Map();
    for (const entry of entries) {
        if (entry?._poPluralGroup) {
            if (!pluralGroups.has(entry._poPluralGroup)) {
                pluralGroups.set(entry._poPluralGroup, []);
            }
            pluralGroups.get(entry._poPluralGroup).push(entry);
        }
    }

    const obsoleteBlocks = [];
    entries.forEach(entry => {
        if (Array.isArray(entry?._poObsoleteBlocks) && entry._poObsoleteBlocks.length > 0) {
            obsoleteBlocks.push(...entry._poObsoleteBlocks);
        }
        if (entry?._poObsoleteOnly) return;

        if (entry?._poPluralGroup) {
            if (emittedGroups.has(entry._poPluralGroup)) return;
            emittedGroups.add(entry._poPluralGroup);

            const groupRows = pluralGroups.get(entry._poPluralGroup)
                .slice()
                .sort((a, b) => (a._poPluralIndex ?? 0) - (b._poPluralIndex ?? 0));
            const lead = groupRows[0];
            const forms = groupRows.map((row) => getEffectiveEntryText(row));
            const hasTranslation = forms.some((f) => String(f || '').trim() !== '');

            if (lead.comments && lead.comments.length > 0) {
                const commentsToKeep = lead.importFuzzy && hasTranslation
                    ? lead.comments.filter(c => !c.includes('#, fuzzy'))
                    : lead.comments;
                if (commentsToKeep.length > 0) {
                    poContent += commentsToKeep.join('\n') + '\n';
                }
            }
            if (lead._poBaseMsgctxt !== undefined) {
                poContent += `msgctxt ${escapePoString(lead._poBaseMsgctxt)}\n`;
            }
            poContent += `msgid ${escapePoString(lead.msgid ?? '')}\n`;
            poContent += `msgid_plural ${escapePoString(lead.msgid_plural ?? groupRows[1]?.msgid ?? '')}\n`;
            for (let idx = 0; idx < forms.length; idx++) {
                poContent += `msgstr[${idx}] ${escapePoString(forms[idx] ?? '')}\n`;
            }
            poContent += '\n';
            return;
        }

        const fullMsgstr = getEffectiveEntryText(entry);
        const isPlural = entry.msgid_plural !== undefined || Array.isArray(entry.msgstrPlural);
        const hasTranslation = isPlural
            ? (entry.msgstrPlural || []).some((p) => String(p || '').trim() !== '') || fullMsgstr.trim() !== ''
            : fullMsgstr.trim() !== '';

        if (entry.comments && entry.comments.length > 0) {
            const commentsToKeep = entry.importFuzzy && hasTranslation
                ? entry.comments.filter(c => !c.includes('#, fuzzy'))
                : entry.comments;
            if (commentsToKeep.length > 0) {
                poContent += commentsToKeep.join('\n') + '\n';
            }
        }

        if (entry.msgctxt !== undefined) {
            poContent += `msgctxt ${escapePoString(entry.msgctxt)}\n`;
        }

        if (entry.msgid !== undefined) {
            poContent += `msgid ${escapePoString(entry.msgid)}\n`;
        }

        if (isPlural) {
            poContent += `msgid_plural ${escapePoString(entry.msgid_plural || '')}\n`;
            const forms = Array.isArray(entry.msgstrPlural) ? entry.msgstrPlural.slice() : [''];
            if (forms.length === 0) forms.push('');
            if (fullMsgstr !== '' || forms[0] === '') forms[0] = fullMsgstr;
            for (let idx = 0; idx < forms.length; idx++) {
                poContent += `msgstr[${idx}] ${escapePoString(forms[idx] ?? '')}\n`;
            }
        } else if (fullMsgstr !== undefined) {
            poContent += `msgstr ${escapePoString(fullMsgstr)}\n`;
        }
        poContent += '\n';
    });

    for (const block of obsoleteBlocks) {
        poContent += block + '\n\n';
    }

    return poContent;
}
