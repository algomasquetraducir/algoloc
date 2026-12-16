// Shared Office run model for DOCX and XLSX rich text.
// Canonical storage uses <b>/<i>/<u>/<sup> tags (Office tag profile).
// Runs are flat format flags per text segment; canonical may nest tags, then flattens on export.

const FORMAT_ORDER = ['b', 'i', 'u', 'sup'];
const CANONICAL_SPLIT_RE = /(<\/?(?:b|i|u|sup)>)/g;

/**
 * @typedef {Object} OfficeRun
 * @property {string} text
 * @property {boolean} [bold]
 * @property {boolean} [italic]
 * @property {boolean} [underline]
 * @property {boolean} [superscript]
 */

/**
 * Reads OOXML run properties (w:rPr or x:rPr).
 * @param {Element|null} rPr
 * @param {string} ns
 * @returns {{ bold: boolean, italic: boolean, underline: boolean, superscript: boolean }}
 */
export function readRunProperties(rPr, ns) {
  const formats = { bold: false, italic: false, underline: false, superscript: false };
  if (!rPr) return formats;

  const boldEl = rPr.getElementsByTagNameNS(ns, 'b')[0];
  if (boldEl) {
    const val = boldEl.getAttributeNS(ns, 'val') || boldEl.getAttribute('w:val') || boldEl.getAttribute('val');
    formats.bold = val !== 'false' && val !== '0';
  }

  const italicEl = rPr.getElementsByTagNameNS(ns, 'i')[0];
  if (italicEl) {
    const val = italicEl.getAttributeNS(ns, 'val') || italicEl.getAttribute('w:val') || italicEl.getAttribute('val');
    formats.italic = val !== 'false' && val !== '0';
  }

  const underlineEl = rPr.getElementsByTagNameNS(ns, 'u')[0];
  if (underlineEl) {
    const val = underlineEl.getAttributeNS(ns, 'val') || underlineEl.getAttribute('w:val') || underlineEl.getAttribute('val');
    formats.underline = Boolean(val && val !== 'none');
  }

  const vertAlignEl = rPr.getElementsByTagNameNS(ns, 'vertAlign')[0];
  if (vertAlignEl) {
    const val = vertAlignEl.getAttributeNS(ns, 'val') || vertAlignEl.getAttribute('w:val') || vertAlignEl.getAttribute('val');
    formats.superscript = val === 'superscript';
  }

  return formats;
}

/**
 * @param {OfficeRun} run
 * @returns {string[]}
 */
function activeFormatTags(run) {
  /** @type {string[]} */
  const tags = [];
  if (run.bold) tags.push('b');
  if (run.italic) tags.push('i');
  if (run.underline) tags.push('u');
  if (run.superscript) tags.push('sup');
  return tags;
}

/**
 * @param {string[]} tags
 * @returns {Pick<OfficeRun, 'bold' | 'italic' | 'underline' | 'superscript'>}
 */
function formatsFromTags(tags) {
  return {
    bold: tags.includes('b'),
    italic: tags.includes('i'),
    underline: tags.includes('u'),
    superscript: tags.includes('sup')
  };
}

/**
 * @param {OfficeRun[]} runs
 * @returns {OfficeRun[]}
 */
export function mergeAdjacentRuns(runs) {
  if (!runs.length) return [];

  /** @type {OfficeRun[]} */
  const merged = [];
  for (const run of runs) {
    const prev = merged[merged.length - 1];
    const tags = activeFormatTags(run);
    const prevTags = prev ? activeFormatTags(prev) : [];
    const same = prev
      && tags.length === prevTags.length
      && tags.every((tag, idx) => tag === prevTags[idx]);
    if (same && prev) {
      prev.text += run.text;
    } else {
      merged.push({ ...run });
    }
  }
  return merged;
}

/**
 * Converts flat Office runs to canonical inline markup.
 * @param {OfficeRun[]} runs
 * @returns {string}
 */
export function runsToCanonical(runs) {
  let result = '';
  /** @type {string[]} */
  let active = [];

  for (const run of runs) {
    const desired = activeFormatTags(run);

    for (let i = active.length - 1; i >= 0; i--) {
      if (!desired.includes(active[i])) {
        result += `</${active[i]}>`;
        active.splice(i, 1);
      }
    }

    for (const tag of FORMAT_ORDER) {
      if (desired.includes(tag) && !active.includes(tag)) {
        result += `<${tag}>`;
        active.push(tag);
      }
    }

    result += run.text;
  }

  while (active.length) {
    result += `</${active.pop()}>`;
  }

  return result;
}

/**
 * Repairs malformed canonical nesting (e.g. `<b><i>x</b></i>`) via stack auto-close.
 * @param {string} text
 * @returns {string}
 */
export function repairCanonicalNesting(text) {
  const parts = String(text ?? '').split(CANONICAL_SPLIT_RE).filter((part) => part !== '');
  /** @type {string[]} */
  const stack = [];
  let result = '';

  for (const part of parts) {
    const openMatch = part.match(/^<(b|i|u|sup)>$/);
    const closeMatch = part.match(/^<\/(b|i|u|sup)>$/);

    if (openMatch) {
      stack.push(openMatch[1]);
      result += part;
      continue;
    }

    if (closeMatch) {
      const tag = closeMatch[1];
      while (stack.length > 0 && stack[stack.length - 1] !== tag) {
        const orphan = stack.pop();
        result += `</${orphan}>`;
      }
      if (stack.length > 0 && stack[stack.length - 1] === tag) {
        stack.pop();
        result += part;
      }
      continue;
    }

    result += part;
  }

  while (stack.length) {
    result += `</${stack.pop()}>`;
  }

  return result;
}

/**
 * Parses canonical inline markup into flat Office runs.
 * @param {string} canonical
 * @returns {OfficeRun[]}
 */
export function canonicalToRuns(canonical) {
  const repaired = repairCanonicalNesting(canonical);
  if (!/<\/?(?:b|i|u|sup)>/.test(repaired)) {
    return repaired ? [{ text: repaired }] : [];
  }

  const parts = repaired.split(CANONICAL_SPLIT_RE).filter((part) => part !== '');
  /** @type {string[]} */
  const active = [];
  /** @type {OfficeRun[]} */
  const runs = [];

  for (const part of parts) {
    const openMatch = part.match(/^<(b|i|u|sup)>$/);
    const closeMatch = part.match(/^<\/(b|i|u|sup)>$/);

    if (openMatch) {
      active.push(openMatch[1]);
      continue;
    }

    if (closeMatch) {
      const idx = active.lastIndexOf(closeMatch[1]);
      if (idx !== -1) active.splice(idx, 1);
      continue;
    }

    runs.push({ text: part, ...formatsFromTags([...active]) });
  }

  return mergeAdjacentRuns(runs);
}

/**
 * @param {OfficeRun} run
 * @returns {boolean}
 */
function runHasFormatting(run) {
  return Boolean(run.bold || run.italic || run.underline || run.superscript);
}

/**
 * @param {Document} doc
 * @param {string} text
 * @param {OfficeRun} run
 * @param {string} ns
 * @param {'r' | 'w:r'} runTag
 * @returns {Element}
 */
function createOoxmlRun(doc, text, run, ns, runTag = 'w:r') {
  const localName = runTag.includes(':') ? runTag.split(':')[1] : runTag;
  const r = doc.createElementNS(ns, runTag);

  if (runHasFormatting(run)) {
    const rPr = doc.createElementNS(ns, runTag.startsWith('w:') ? 'w:rPr' : 'rPr');
    if (run.bold) rPr.appendChild(doc.createElementNS(ns, runTag.startsWith('w:') ? 'w:b' : 'b'));
    if (run.italic) rPr.appendChild(doc.createElementNS(ns, runTag.startsWith('w:') ? 'w:i' : 'i'));
    if (run.underline) {
      const u = doc.createElementNS(ns, runTag.startsWith('w:') ? 'w:u' : 'u');
      u.setAttributeNS(ns, runTag.startsWith('w:') ? 'w:val' : 'val', 'single');
      rPr.appendChild(u);
    }
    if (run.superscript) {
      const vertAlign = doc.createElementNS(ns, runTag.startsWith('w:') ? 'w:vertAlign' : 'vertAlign');
      vertAlign.setAttributeNS(ns, runTag.startsWith('w:') ? 'w:val' : 'val', 'superscript');
      rPr.appendChild(vertAlign);
    }
    r.appendChild(rPr);
  }

  const t = doc.createElementNS(ns, runTag.startsWith('w:') ? 'w:t' : 't');
  if (/^\s|\s$|\s{2,}/.test(text)) {
    t.setAttributeNS('http://www.w3.org/XML/1998/namespace', 'xml:space', 'preserve');
  }
  t.textContent = text;
  r.appendChild(t);
  return r;
}

/**
 * Extracts direct w:r runs from a DOCX paragraph.
 * @param {Element} paragraph
 * @param {string} wordNs
 * @returns {OfficeRun[]}
 */
export function extractDocxRunsFromParagraph(paragraph, wordNs) {
  /** @type {OfficeRun[]} */
  const runs = [];

  for (let i = 0; i < paragraph.childNodes.length; i++) {
    const child = paragraph.childNodes[i];
    if (child.nodeType !== 1) continue;
    if (child.namespaceURI !== wordNs || child.localName !== 'r') continue;

    const rPrList = child.getElementsByTagNameNS(wordNs, 'rPr');
    const formats = readRunProperties(rPrList[0] || null, wordNs);

    const tNodes = child.getElementsByTagNameNS(wordNs, 't');
    let text = '';
    for (let j = 0; j < tNodes.length; j++) {
      text += tNodes[j].textContent;
    }

    if (text) {
      runs.push({ text, ...formats });
    }
  }

  return runs;
}

/**
 * Replaces paragraph runs with runs generated from canonical text.
 * @param {Element} paragraph
 * @param {string} canonical
 * @param {string} wordNs
 * @param {Document} doc
 */
export function applyCanonicalToDocxParagraph(paragraph, canonical, wordNs, doc) {
  const children = Array.from(paragraph.childNodes);
  for (const child of children) {
    if (child.nodeType === 1 && child.namespaceURI === wordNs && child.localName === 'r') {
      paragraph.removeChild(child);
    }
  }

  const flatRuns = canonicalToRuns(canonical);
  if (!flatRuns.length) return;

  for (const run of flatRuns) {
    paragraph.appendChild(createOoxmlRun(doc, run.text, run, wordNs, 'w:r'));
  }
}

/**
 * Extracts runs from an XLSX shared-string or inline <is> item.
 * @param {Element} container — <si> or <is>
 * @param {string} ssNs
 * @returns {OfficeRun[]}
 */
export function extractXlsxRunsFromContainer(container, ssNs) {
  const rNodes = container.getElementsByTagNameNS(ssNs, 'r');
  if (rNodes.length > 0) {
    /** @type {OfficeRun[]} */
    const runs = [];
    for (let i = 0; i < rNodes.length; i++) {
      const rNode = rNodes[i];
      const rPrList = rNode.getElementsByTagNameNS(ssNs, 'rPr');
      const formats = readRunProperties(rPrList[0] || null, ssNs);
      const tNodes = rNode.getElementsByTagNameNS(ssNs, 't');
      let text = '';
      for (let j = 0; j < tNodes.length; j++) {
        text += tNodes[j].textContent;
      }
      if (text) runs.push({ text, ...formats });
    }
    return runs;
  }

  const tNodes = container.getElementsByTagNameNS(ssNs, 't');
  let text = '';
  for (let i = 0; i < tNodes.length; i++) {
    text += tNodes[i].textContent;
  }
  return text ? [{ text }] : [];
}

/**
 * Replaces shared-string / inline container content from canonical text.
 * @param {Element} container — <si> or <is>
 * @param {string} canonical
 * @param {string} ssNs
 * @param {Document} doc
 */
export function applyCanonicalToXlsxContainer(container, canonical, ssNs, doc) {
  while (container.firstChild) {
    container.removeChild(container.firstChild);
  }

  const flatRuns = canonicalToRuns(canonical);
  if (!flatRuns.length) return;

  const allPlain = flatRuns.every((run) => !runHasFormatting(run));
  if (allPlain && flatRuns.length === 1) {
    const t = doc.createElementNS(ssNs, 't');
    const text = flatRuns[0].text;
    if (/^\s|\s$|\s{2,}/.test(text)) {
      t.setAttributeNS('http://www.w3.org/XML/1998/namespace', 'xml:space', 'preserve');
    }
    t.textContent = text;
    container.appendChild(t);
    return;
  }

  for (const run of flatRuns) {
    container.appendChild(createOoxmlRun(doc, run.text, run, ssNs, 'r'));
  }
}

/**
 * @param {Element} paragraph
 * @param {string} wordNs
 * @returns {string}
 */
export function paragraphToCanonical(paragraph, wordNs) {
  return runsToCanonical(extractDocxRunsFromParagraph(paragraph, wordNs));
}

/**
 * @param {Element} container
 * @param {string} ssNs
 * @returns {string}
 */
export function xlsxContainerToCanonical(container, ssNs) {
  return runsToCanonical(extractXlsxRunsFromContainer(container, ssNs));
}
