// src/core/parsers/_odfRuns.js
// Shared ODF (ODT / ODP) inline text-style extraction & canonical <b>/<i>/<u>/<sup> round-trip.
import { canonicalToRuns, mergeAdjacentRuns, runsToCanonical } from './_officeRuns.js';
import { stripIllegalXmlChars } from '../utils/xml.js';

export const ODF_OFFICE_NS = 'urn:oasis:names:tc:opendocument:xmlns:office:1.0';
export const ODF_TEXT_NS = 'urn:oasis:names:tc:opendocument:xmlns:text:1.0';
export const ODF_STYLE_NS = 'urn:oasis:names:tc:opendocument:xmlns:style:1.0';
export const ODF_FO_NS = 'urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0';

const DEFAULT_FMT = { bold: false, italic: false, underline: false, superscript: false };

function hasAnyFormat(fmt) {
  return Boolean(fmt?.bold || fmt?.italic || fmt?.underline || fmt?.superscript);
}

/**
 * Reads `<office:automatic-styles>` `<style:style style:family="text">` definitions
 * into a Map from `style:name` to `{ bold, italic, underline, superscript }`.
 * @param {Document} xmlDoc
 * @returns {Map<string, { bold: boolean, italic: boolean, underline: boolean, superscript: boolean }>}
 */
export function buildOdfTextStyleMap(xmlDoc) {
  const map = new Map();
  if (!xmlDoc) return map;
  const styles = xmlDoc.getElementsByTagNameNS(ODF_STYLE_NS, 'style');
  for (let i = 0; i < styles.length; i++) {
    const st = styles[i];
    const family = st.getAttributeNS(ODF_STYLE_NS, 'family') || st.getAttribute('style:family');
    if (family !== 'text') continue;
    const name = st.getAttributeNS(ODF_STYLE_NS, 'name') || st.getAttribute('style:name');
    if (!name) continue;
    const props = st.getElementsByTagNameNS(ODF_STYLE_NS, 'text-properties')[0];
    if (!props) continue;

    const weight = props.getAttributeNS(ODF_FO_NS, 'font-weight') || props.getAttribute('fo:font-weight') || '';
    const fontStyle = props.getAttributeNS(ODF_FO_NS, 'font-style') || props.getAttribute('fo:font-style') || '';
    const underline = props.getAttributeNS(ODF_STYLE_NS, 'text-underline-style') || props.getAttribute('style:text-underline-style') || '';
    const position = props.getAttributeNS(ODF_STYLE_NS, 'text-position') || props.getAttribute('style:text-position') || '';

    const fmt = {
      bold: weight === 'bold' || Number(weight) >= 600,
      italic: fontStyle === 'italic' || fontStyle === 'oblique',
      underline: Boolean(underline && underline !== 'none'),
      superscript: /^super\b|^\+?[1-9]\d*%/i.test(position.trim()) && !position.trim().startsWith('-')
    };
    if (hasAnyFormat(fmt)) map.set(name, fmt);
  }
  return map;
}

/**
 * Extracts canonical inline text (`<b>`, `<i>`, `<u>`, `<sup>`) from an ODF `<text:p>` or `<text:h>`.
 * Skips embedded `<text:note>` subtrees so footnotes stay separate entries.
 * @param {Element} element
 * @param {Map<string, { bold: boolean, italic: boolean, underline: boolean, superscript: boolean }>} styleMap
 * @returns {string}
 */
export function odfElementToCanonical(element, styleMap) {
  const runs = [];
  const walk = (node, activeFmt) => {
    for (let i = 0; i < node.childNodes.length; i++) {
      const child = node.childNodes[i];
      if (child.nodeType === Node.TEXT_NODE) {
        const text = child.textContent || '';
        if (text) runs.push({ text, ...activeFmt });
        continue;
      }
      if (child.nodeType !== Node.ELEMENT_NODE) continue;
      const ns = child.namespaceURI || '';
      if (ns === ODF_TEXT_NS && child.localName === 'note') continue;
      if (ns === ODF_TEXT_NS && child.localName === 's') {
        const count = parseInt(child.getAttributeNS(ODF_TEXT_NS, 'c') || child.getAttribute('text:c') || '1', 10) || 1;
        runs.push({ text: ' '.repeat(count), ...activeFmt });
        continue;
      }
      if (ns === ODF_TEXT_NS && child.localName === 'tab') {
        runs.push({ text: '\t', ...activeFmt });
        continue;
      }
      if (ns === ODF_TEXT_NS && child.localName === 'span') {
        const styleName = child.getAttributeNS(ODF_TEXT_NS, 'style-name') || child.getAttribute('text:style-name') || '';
        const spanFmt = styleMap?.get(styleName);
        const merged = spanFmt
          ? {
              bold: activeFmt.bold || spanFmt.bold,
              italic: activeFmt.italic || spanFmt.italic,
              underline: activeFmt.underline || spanFmt.underline,
              superscript: activeFmt.superscript || spanFmt.superscript
            }
          : activeFmt;
        walk(child, merged);
        continue;
      }
      walk(child, activeFmt);
    }
  };
  walk(element, DEFAULT_FMT);
  return runsToCanonical(mergeAdjacentRuns(runs));
}

function getOrCreateAutoStyleName(xmlDoc, fmt) {
  const key = [
    fmt.bold ? 'B' : '',
    fmt.italic ? 'I' : '',
    fmt.underline ? 'U' : '',
    fmt.superscript ? 'S' : ''
  ].join('');
  const styleName = `AlgoLoc_${key}`;

  let autoStyles = xmlDoc.documentElement.getElementsByTagNameNS(ODF_OFFICE_NS, 'automatic-styles')[0];
  if (!autoStyles) {
    autoStyles = xmlDoc.createElementNS(ODF_OFFICE_NS, 'office:automatic-styles');
    if (xmlDoc.documentElement.firstChild) {
      xmlDoc.documentElement.insertBefore(autoStyles, xmlDoc.documentElement.firstChild);
    } else {
      xmlDoc.documentElement.appendChild(autoStyles);
    }
  }

  const existing = autoStyles.getElementsByTagNameNS(ODF_STYLE_NS, 'style');
  for (let i = 0; i < existing.length; i++) {
    const nm = existing[i].getAttributeNS(ODF_STYLE_NS, 'name') || existing[i].getAttribute('style:name');
    if (nm === styleName) return styleName;
  }

  const st = xmlDoc.createElementNS(ODF_STYLE_NS, 'style:style');
  st.setAttributeNS(ODF_STYLE_NS, 'style:name', styleName);
  st.setAttributeNS(ODF_STYLE_NS, 'style:family', 'text');
  const props = xmlDoc.createElementNS(ODF_STYLE_NS, 'style:text-properties');
  if (fmt.bold) props.setAttributeNS(ODF_FO_NS, 'fo:font-weight', 'bold');
  if (fmt.italic) props.setAttributeNS(ODF_FO_NS, 'fo:font-style', 'italic');
  if (fmt.underline) props.setAttributeNS(ODF_STYLE_NS, 'style:text-underline-style', 'solid');
  if (fmt.superscript) props.setAttributeNS(ODF_STYLE_NS, 'style:text-position', 'super 58%');
  st.appendChild(props);
  autoStyles.appendChild(st);

  // Ensure style/fo namespaces are declared on the root element for well-formed serialization.
  if (!xmlDoc.documentElement.getAttribute('xmlns:style')) {
    xmlDoc.documentElement.setAttribute('xmlns:style', ODF_STYLE_NS);
  }
  if ((fmt.bold || fmt.italic) && !xmlDoc.documentElement.getAttribute('xmlns:fo')) {
    xmlDoc.documentElement.setAttribute('xmlns:fo', ODF_FO_NS);
  }
  return styleName;
}

/**
 * Replaces text in an ODF `<text:p>`/`<text:h>` element from canonical text.
 * Preserves embedded `<text:note>` children intact; creates `<text:span>` runs
 * with `<office:automatic-styles>` definitions when `<b>`/`<i>`/`<u>`/`<sup>` are present.
 * @param {Element} element
 * @param {string} canonicalText
 * @param {Document} xmlDoc
 */
export function applyCanonicalToOdfElement(element, canonicalText, xmlDoc) {
  const safe = stripIllegalXmlChars(canonicalText);
  if (/<\/?(?:b|i|u|sup)>/.test(safe)) {
    const savedNotes = [];
    for (const child of Array.from(element.childNodes)) {
      if (child.nodeType === 1 && child.namespaceURI === ODF_TEXT_NS && child.localName === 'note') {
        savedNotes.push(child);
      }
      element.removeChild(child);
    }

    const runs = canonicalToRuns(safe);
    for (const run of runs) {
      if (!run.text) continue;
      if (hasAnyFormat(run)) {
        const span = xmlDoc.createElementNS(ODF_TEXT_NS, 'text:span');
        span.setAttributeNS(ODF_TEXT_NS, 'text:style-name', getOrCreateAutoStyleName(xmlDoc, run));
        span.textContent = run.text;
        element.appendChild(span);
      } else {
        element.appendChild(xmlDoc.createTextNode(run.text));
      }
    }
    for (const note of savedNotes) element.appendChild(note);
    return;
  }

  // Plain-text path: replace first text node and clear the rest (skipping <text:note>).
  let replaced = false;
  const walk = (node) => {
    for (let i = 0; i < node.childNodes.length; i++) {
      const child = node.childNodes[i];
      if (child.nodeType === Node.TEXT_NODE) {
        if (!replaced) {
          child.textContent = safe;
          replaced = true;
        } else {
          child.textContent = '';
        }
      } else if (child.nodeType === Node.ELEMENT_NODE) {
        if (child.namespaceURI === ODF_TEXT_NS && child.localName === 'note') continue;
        walk(child);
      }
    }
  };
  walk(element);
  if (!replaced) element.appendChild(xmlDoc.createTextNode(safe));
}
