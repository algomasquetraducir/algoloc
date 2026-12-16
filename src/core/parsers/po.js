// src/core/parsers/po.js
import { countWords } from '../utils/text.js';
import { joinSegmentTranslations, joinSegmentTranslationsForExport } from '../segmentation.js';
import { sourceRefFromPoComment } from '../utils/entryMeta.js';

/**
 * Unescapes a string from PO format.
 * Removes start/end quotes and handles escaped characters like \n, \t, \", \\.
 * * @param {string} s - The PO string to unescape.
 * @returns {string} The clean, unescaped string.
 */
export function unescapePoString(s) {
    if (s.startsWith('"') && s.endsWith('"')) {
        s = s.substring(1, s.length - 1);
    }
    s = s.replace(/\\n/g, '\n')
         .replace(/\\t/g, '\t')
         .replace(/\\"/g, '"')
         .replace(/\\\\/g, '\\');
         
    // Convert <br> tags to standard newlines for UI display
    s = s.replace(/&lt;br&gt;/gi, '\n');
    s = s.replace(/<br\s*\/?>/gi, '\n');

    return s;
}

/**
 * Escapes a string back into PO format.
 * Adds start/end quotes and escapes special characters.
 * * @param {string} s - The standard string to escape.
 * @returns {string} The escaped string ready for a PO file.
 */
export function escapePoString(s) {
    let escaped = s.replace(/\\/g, '\\\\')
                     .replace(/"/g, '\\"')
                     .replace(/\n/g, '\\n')
                     .replace(/\t/g, '\\t');
    return `"${escaped}"`;
}

/**
 * Parses the raw content of a .po file and converts it into AlgoLoc's internal state array.
 * * @param {string} content - The full string content of the .po file.
 * @returns {Array<Object>} An array of translation entries (msgid, msgstr, context, segments).
 */
export function parsePoContent(content) {
    const entries = [];
    let currentEntry = null;
    const lines = content.split('\n');

    for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        const trimmedLine = line.trim();

        // 1. Handle Comments and Fuzzy flags
        if (trimmedLine.startsWith('#')) {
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

        // 2. Handle Context (msgctxt)
        if (trimmedLine.startsWith('msgctxt ')) {
            if (currentEntry && currentEntry.msgid !== undefined) {
                entries.push(currentEntry);
                currentEntry = { comments: [] };
            } else if (!currentEntry) { 
                currentEntry = { comments: [] };
            }
            currentEntry.msgctxt = unescapePoString(trimmedLine.substring(8));
        } 
        // 3. Handle Original Text (msgid)
        else if (trimmedLine.startsWith('msgid ')) {
            if (currentEntry && currentEntry.msgid !== undefined) {
                entries.push(currentEntry);
                currentEntry = { comments: [] };
            } else if (!currentEntry) { 
                currentEntry = { comments: [] };
            }
            currentEntry.msgid = unescapePoString(trimmedLine.substring(6));
        } 
        // 4. Handle Translation (msgstr)
        else if (trimmedLine.startsWith('msgstr ')) {
            if (!currentEntry) {
                currentEntry = { comments: [] };
            }
            currentEntry.msgstr = unescapePoString(trimmedLine.substring(7));
            // Do not push yet — gettext allows continuation quoted lines after msgstr.
        } 
        // 5. Handle Multi-line strings
        else if (trimmedLine.startsWith('"') && trimmedLine.endsWith('"')) {
            if (currentEntry) {
                const unescapedPart = unescapePoString(trimmedLine);
                if (currentEntry.msgstr === undefined) {
                    currentEntry.msgid = (currentEntry.msgid || '') + unescapedPart;
                } else {
                    currentEntry.msgstr = (currentEntry.msgstr || '') + unescapedPart;
                }
            }
        } 
        // 6. Handle Empty lines (Entry separators)
        else if (trimmedLine === '') {
            if (currentEntry && currentEntry.msgid !== undefined && currentEntry.msgstr !== undefined) {
                entries.push(currentEntry);
                currentEntry = null;
            } 
            else if (currentEntry && currentEntry.msgid !== undefined && currentEntry.msgstr === undefined) { 
                 entries.push(currentEntry);
                 currentEntry = null;
            }
            if (!currentEntry && lines[i+1] && !lines[i+1].startsWith('#')) { 
                 currentEntry = { comments: [] };
            }
        }
    }
    
    // Push the very last entry if file didn't end with a blank line
    if (currentEntry && (currentEntry.msgid !== undefined || currentEntry.msgctxt !== undefined)) {
        if (currentEntry.msgstr === undefined) { 
            currentEntry.msgstr = '';
        }
        entries.push(currentEntry);
    }

    // Post-processing: Generate standard UI segments and word counts
    let unitIndex = 0;
    entries.forEach(entry => {
        if (entry.msgid === '' && entry.msgctxt === undefined) {
            entry.isHeader = true;
            entry.sentenceSegments = [{
                original: entry.msgid,
                translation: entry.msgstr,
                wordCountOriginal: countWords(entry.msgid),
                wordCountTranslation: countWords(entry.msgstr),
                isTranslated: entry.msgstr.trim() !== ''
            }];
        } else {
            entry.isHeader = false;
            unitIndex += 1;
            entry.unitIndex = unitIndex;
            const originalSegments = [entry.msgid || ''];
            const translatedSegments = [entry.msgstr || ''];

            entry.sentenceSegments = [];
            const maxLength = Math.max(originalSegments.length, translatedSegments.length);
            
            for (let j = 0; j < maxLength; j++) {
                const originalText = originalSegments[j] || '';
                const translationText = translatedSegments[j] || '';
                entry.sentenceSegments.push({
                    original: originalText,
                    translation: translationText,
                    wordCountOriginal: countWords(originalText),
                    wordCountTranslation: countWords(translationText),
                    isTranslated: translationText.trim() !== ''
                });
            }
        }
    });
    return entries;
}

/**
 * Reconstructs the string content of a PO file from the internal state array.
 * * @param {Array<Object>} entries - The array of translation objects.
 * @returns {string} The fully reconstructed PO file content ready to be downloaded.
 */
export function reconstructPo(entries) {
    let poContent = '';
    
    entries.forEach(entry => {
        // Restore comments, dropping the fuzzy flag if the segment is now translated
        if (entry.comments && entry.comments.length > 0) {
            const commentsToKeep = entry.importFuzzy && entry.msgstr && entry.msgstr.trim() !== '' 
                 ? entry.comments.filter(c => !c.includes('#, fuzzy')) 
                 : entry.comments;
                 
            if(commentsToKeep.length > 0) {
                poContent += commentsToKeep.join('\n') + '\n';
            }
        }
        
        // Restore context
        if (entry.msgctxt !== undefined) {
            poContent += `msgctxt ${escapePoString(entry.msgctxt)}\n`;
        }
        
        // Restore original string
        if (entry.msgid !== undefined) {
            poContent += `msgid ${escapePoString(entry.msgid)}\n`;
        }

        // Restore translation from UI segments
        let fullMsgstr = '';
        if (entry.sentenceSegments && entry.sentenceSegments.length > 0) {
            if (entry.isHeader) {
                fullMsgstr = entry.msgstr || '';
            } else if ((entry.sentenceSegments || []).length > 1) {
                fullMsgstr = joinSegmentTranslationsForExport(entry.sentenceSegments);
            } else {
                fullMsgstr = joinSegmentTranslations(entry.sentenceSegments);
            }
        } else {
            fullMsgstr = entry.msgstr || ''; 
        }

        if (fullMsgstr !== undefined) {
            poContent += `msgstr ${escapePoString(fullMsgstr)}\n`;
        }
        poContent += '\n'; // Blank line between entries
    });
    
    return poContent;
}