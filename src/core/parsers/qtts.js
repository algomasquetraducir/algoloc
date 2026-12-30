// src/core/parsers/qtts.js
import { countWords } from '../utils/text.js';
import { joinSegmentTranslationsForExport } from '../segmentation.js';
import { escapeXmlAttr, escapeXmlText, stripBom } from '../utils/xml.js';

/**
 * Detects whether a string with a .ts extension looks like a Qt Linguist
 * translation source file rather than a TypeScript source file.
 * @param {string} content
 * @returns {boolean}
 */
export function isQtTranslationSource(content) {
  if (typeof content !== 'string') return false;
  const head = stripBom(content).slice(0, 2000);
  if (!/<\?xml/i.test(head)) return false;
  if (!/<TS[\s>]/i.test(head)) return false;
  return true;
}

/**
 * Parses a Qt Linguist `.ts` file, including `<message numerus="yes">` with
 * multiple `<numerusform>` rows that stay independently editable and merge back
 * cleanly on export.
 * @param {string} content
 * @returns {Array<Object>}
 */
export function parseQtTsContent(content) {
  const parser = new DOMParser();
  const xmlDoc = parser.parseFromString(stripBom(content), 'application/xml');
  const tsLang = xmlDoc.documentElement?.getAttribute('language') || 'en_US';
  const messageElements = xmlDoc.getElementsByTagName('message');
  const entries = [];

  for (let i = 0; i < messageElements.length; i++) {
    const msg = messageElements[i];
    const sourceEl = msg.getElementsByTagName('source')[0];
    if (!sourceEl) continue;
    const sourceText = (sourceEl.textContent || '').trim();
    if (!sourceText) continue;

    let contextName = '';
    let parent = msg.parentNode;
    while (parent) {
      if (parent.nodeType === 1 && parent.tagName === 'context') {
        const nameEl = parent.getElementsByTagName('name')[0];
        if (nameEl) contextName = (nameEl.textContent || '').trim();
        break;
      }
      parent = parent.parentNode;
    }

    const commentEls = msg.getElementsByTagName('comment');
    const comments = [];
    for (let c = 0; c < commentEls.length; c++) {
      const t = (commentEls[c].textContent || '').trim();
      if (t) comments.push(t);
    }
    if (contextName) comments.unshift(`context: ${contextName}`);

    const translationEl = msg.getElementsByTagName('translation')[0];
    const isUnfinished = translationEl?.getAttribute('type') === 'unfinished';
    const isNumerus = msg.getAttribute('numerus') === 'yes';
    const numerusForms = translationEl ? Array.from(translationEl.getElementsByTagName('numerusform')) : [];

    if (isNumerus && numerusForms.length > 0) {
      const groupId = `ts-plural-${i}`;
      for (let k = 0; k < numerusForms.length; k++) {
        const formText = (numerusForms[k].textContent || '').trim();
        const importFuzzy = Boolean(isUnfinished && formText !== '');
        const baseCtx = contextName ? `${contextName}::${i}` : String(i);
        entries.push({
          msgid: sourceText,
          msgstr: formText,
          msgctxt: `${baseCtx}::plural[${k}]`,
          isHeader: false,
          importFuzzy,
          comments: k === 0 ? comments : [],
          _tsLang: tsLang,
          _tsContext: contextName,
          _tsNumerus: true,
          _tsPluralGroup: groupId,
          _tsPluralIndex: k,
          sentenceSegments: [{
            original: sourceText,
            translation: formText,
            wordCountOriginal: countWords(sourceText),
            wordCountTranslation: countWords(formText),
            isTranslated: formText !== '',
            plural: true
          }]
        });
      }
      continue;
    }

    const translationText = translationEl ? (translationEl.textContent || '').trim() : '';
    const importFuzzy = Boolean(isUnfinished && translationText !== '');

    entries.push({
      msgid: sourceText,
      msgstr: translationText,
      msgctxt: contextName ? `${contextName}::${i}` : String(i),
      isHeader: false,
      importFuzzy,
      comments,
      _tsLang: tsLang,
      _tsContext: contextName,
      sentenceSegments: [{
        original: sourceText,
        translation: translationText,
        wordCountOriginal: countWords(sourceText),
        wordCountTranslation: countWords(translationText),
        isTranslated: translationText !== ''
      }]
    });
  }

  return entries;
}

/**
 * Reconstructs a Qt Linguist `.ts` file preserving `<TS language>`, `<context>`,
 * `<comment>`, and `numerus="yes"` `<numerusform>` plural blocks.
 * @param {Array<Object>} entries
 * @returns {string}
 */
export function reconstructQtTs(entries) {
  const byContext = new Map();
  let tsLang = 'en_US';
  const pluralGroups = new Map();
  const emittedGroups = new Set();

  for (const entry of entries) {
    if (entry.isHeader) continue;
    if (entry._tsLang) tsLang = entry._tsLang;
    if (entry._tsPluralGroup) {
      if (!pluralGroups.has(entry._tsPluralGroup)) pluralGroups.set(entry._tsPluralGroup, []);
      pluralGroups.get(entry._tsPluralGroup).push(entry);
    }
    const ct = entry._tsContext !== undefined ? entry._tsContext : ((entry.msgctxt || '').split('::')[0] || '');
    if (!byContext.has(ct)) byContext.set(ct, []);
    byContext.get(ct).push(entry);
  }

  let xml = `<?xml version="1.0" encoding="utf-8"?>\n`;
  xml += `<!DOCTYPE TS>\n`;
  xml += `<TS version="2.1" language="${escapeXmlAttr(tsLang)}">\n`;

  for (const [ctxName, list] of byContext) {
    xml += `  <context>\n`;
    if (ctxName) xml += `    <name>${escapeXmlText(ctxName)}</name>\n`;
    for (const entry of list) {
      if (entry._tsPluralGroup) {
        if (emittedGroups.has(entry._tsPluralGroup)) continue;
        emittedGroups.add(entry._tsPluralGroup);
        const rows = pluralGroups.get(entry._tsPluralGroup)
          .slice()
          .sort((a, b) => (a._tsPluralIndex ?? 0) - (b._tsPluralIndex ?? 0));
        const lead = rows[0];
        const forms = rows.map((r) => {
          const segs = r.sentenceSegments || [];
          return segs.some(s => String(s.translation || '').trim() !== '')
            ? joinSegmentTranslationsForExport(segs).trim()
            : '';
        });
        const allEmpty = forms.every(f => !f);
        xml += `    <message numerus="yes">\n`;
        xml += `      <location/>\n`;
        xml += `      <source>${escapeXmlText(lead.msgid || '')}</source>\n`;
        if (Array.isArray(lead.comments)) {
          for (const c of lead.comments) {
            if (typeof c === 'string' && c.trim() && !c.startsWith('context: ')) {
              xml += `      <comment>${escapeXmlText(c.trim())}</comment>\n`;
            }
          }
        }
        xml += `      <translation${allEmpty ? ' type="unfinished"' : ''}>\n`;
        for (const f of forms) {
          xml += `        <numerusform>${escapeXmlText(f)}</numerusform>\n`;
        }
        xml += `      </translation>\n`;
        xml += `    </message>\n`;
        continue;
      }

      const source = entry.msgid || '';
      const segs = entry.sentenceSegments || [];
      const hasTranslation = segs.some(s => String(s.translation || '').trim() !== '');
      const translation = hasTranslation ? joinSegmentTranslationsForExport(segs).trim() : '';
      const typeAttr = translation ? '' : ' type="unfinished"';
      xml += `    <message>\n`;
      xml += `      <location/>\n`;
      xml += `      <source>${escapeXmlText(source)}</source>\n`;
      if (Array.isArray(entry.comments)) {
        for (const c of entry.comments) {
          if (typeof c === 'string' && c.trim() && !c.startsWith('context: ')) {
            xml += `      <comment>${escapeXmlText(c.trim())}</comment>\n`;
          }
        }
      }
      xml += `      <translation${typeAttr}>${escapeXmlText(translation)}</translation>\n`;
      xml += `    </message>\n`;
    }
    xml += `  </context>\n`;
  }

  xml += `</TS>\n`;
  return xml;
}
