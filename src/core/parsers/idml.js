// src/core/parsers/idml.js
// Adobe InDesign Markup Language (.idml) - translation-only parser.
//
// IDML is a single XML document where translatable text lives inside
// <Content> elements, nested in <CharacterStyleRange> within <Story>
// blocks. We do a translation-only pass: every <Content> text is
// extracted as one entry, and on save the text is substituted back
// into the matching <Content> element, leaving every other element
// (spreads, styles, swatches, links, etc.) byte-identical.
//
// Note: this is a "translation-only" workflow. A full round-trip that
// preserves the document's visual layout fidelity is a much larger
// undertaking. The user is informed via a UI disclaimer.
import { countWords } from '../utils/text.js';

const IDMAP_NS = 'http://ns.adobe.com/AdobeInDesign/idml/1.0/';

/**
 * Parses the content of a .idml file and converts it into AlgoLoc's
 * internal state array. Each <Content> element becomes one entry.
 *
 * @param {string} content - The full string content of the .idml file.
 * @returns {Array<Object>} An array of translation entries.
 */
export function parseIdmlContent(content) {
  const parser = new DOMParser();
  const xmlDoc = parser.parseFromString(content, 'application/xml');
  const contentElements = xmlDoc.getElementsByTagName('Content');
  const entries = [];

  for (let i = 0; i < contentElements.length; i++) {
    const el = contentElements[i];
    const text = (el.textContent || '').trim();
    if (!text) continue;

    // Walk up the parent chain to find the enclosing <Story> and its Self ID.
    const storyId = findEnclosingStoryId(el);

    // Find the position of this <Content> within its Story (for round-trip).
    const storyIndex = storyId ? findContentIndexInStory(contentElements, i, storyId, el) : 0;

    // Build a disambiguated msgctxt.
    const msgctxt = storyId ? `${storyId}::${storyIndex}` : String(i);

    entries.push({
      msgid: text,
      msgstr: '',
      msgctxt,
      isHeader: false,
      importFuzzy: false,
      comments: storyId ? [`story: ${storyId}`] : [],
      _idmlStoryId: storyId,
      _idmlStoryIndex: storyIndex,
      sentenceSegments: [{
        original: text,
        translation: '',
        wordCountOriginal: countWords(text),
        wordCountTranslation: 0,
        isTranslated: false
      }]
    });
  }

  return entries;
}

function findEnclosingStoryId(el) {
  let parent = el.parentNode;
  while (parent) {
    if (parent.nodeType === 1 && parent.tagName === 'Story') {
      return parent.getAttribute('Self') || '';
    }
    parent = parent.parentNode;
  }
  return '';
}

function findContentIndexInStory(allContentElements, currentIdx, storyId, currentEl) {
  let count = 0;
  for (let j = 0; j < allContentElements.length; j++) {
    if (allContentElements[j] === currentEl) return count;
    if (findEnclosingStoryId(allContentElements[j]) === storyId) count++;
  }
  return count;
}

/**
 * Reconstructs the string content of a .idml file from the internal
 * state array. Substitutes translations back into the matching <Content>
 * elements (matched by Story ID + index). Elements without a
 * translation are left byte-identical.
 *
 * The reconstructor walks the XML string and replaces the inner text
 * of each <Content>...</Content> element. To keep the rest of the
 * document byte-identical, it works on the original string and
 * computes the new positions carefully (descending order to avoid
 * offset shifts).
 *
 * @param {Array<Object>} entries - The array of translation objects.
 * @param {string} originalContent - The full original .idml content.
 * @returns {string} The fully reconstructed .idml file content.
 */
export function reconstructIdml(entries, originalContent) {
  if (!originalContent) return originalContent || '';
  if (entries.length === 0) return originalContent;

  // Build a map of (storyId|index) -> translation.
  const translationByKey = new Map();
  for (const e of entries) {
    if (e.isHeader) continue;
    const key = e._idmlStoryId ? `${e._idmlStoryId}|${e._idmlStoryIndex}` : `||${e._idmlStoryIndex}`;
    const translation = (e.sentenceSegments || []).map(s => s.translation || '').join('').trim();
    if (translation) translationByKey.set(key, translation);
  }

  // Walk the original XML and find every <Content>...</Content> element
  // in order, building a key for each based on its enclosing Story.
  // Then substitute in descending position order to avoid offset shifts.
  const substitutions = [];
  const contentRegex = /<Content(?:\s[^>]*)?>([\s\S]*?)<\/Content>/g;
  let match;
  let storyIndexCounters = new Map();
  while ((match = contentRegex.exec(originalContent)) !== null) {
    const fullMatch = match[0];
    const innerText = match[1];
    const start = match.index;
    const end = start + fullMatch.length;
    const storyId = findStoryAtPosition(originalContent, start);

    const trimmedInner = innerText.trim();
    if (!trimmedInner) continue;

    const counter = (storyIndexCounters.get(storyId) || 0);
    storyIndexCounters.set(storyId, counter + 1);

    const key = storyId ? `${storyId}|${counter}` : `||${counter}`;
    const translation = translationByKey.get(key);
    if (translation && translation !== trimmedInner) {
      // Compute the replacement: same start/end tags, new inner text.
      // We need to keep the whitespace/structure around the inner text intact.
      const openTagEnd = fullMatch.indexOf('>') + 1;
      const closeTagStart = fullMatch.lastIndexOf('<');
      const leading = fullMatch.substring(0, openTagEnd);
      const trailing = fullMatch.substring(closeTagStart);
      const newFull = leading + escapeXmlText(translation) + trailing;
      substitutions.push({ start, end, newFull });
    }
  }

  // Sort descending and apply.
  substitutions.sort((a, b) => b.start - a.start);
  let result = originalContent;
  for (const sub of substitutions) {
    result = result.substring(0, sub.start) + sub.newFull + result.substring(sub.end);
  }
  return result;
}

/**
 * Finds the Self attribute of the enclosing <Story> for a given
 * position in the XML string. Walks backwards from the position
 * counting open/close tags to find the matching Story open tag.
 */
function findStoryAtPosition(xml, pos) {
  // Find the most recent '<Story' before pos and verify it's still open
  // (i.e. we haven't hit a '</Story>' between it and pos).
  const storyOpenRegex = /<Story(?:\s[^>]*?)?\s+Self="([^"]*)"/g;
  let lastOpen = null;
  let match;
  while ((match = storyOpenRegex.exec(xml)) !== null) {
    if (match.index >= pos) break;
    lastOpen = match;
  }
  if (!lastOpen) return '';

  // Check that no </Story> sits between lastOpen.index and pos.
  const afterOpen = xml.substring(lastOpen.index, pos);
  if (afterOpen.includes('</Story>')) return '';
  return lastOpen[1] || '';
}

function escapeXmlText(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}
