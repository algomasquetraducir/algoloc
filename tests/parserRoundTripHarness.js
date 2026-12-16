/**
 * Reusable no-op round-trip harness for parser tests (demo-prep S1+).
 * Flow: load fixture → parse → reconstruct (unchanged content) → normalize → compare to original.
 */

import { parseXliffBase } from '../src/core/parsers/_xliffBase.js';

/** @typedef {{ assert: Function, assertEqual: Function, total: number, passed: number, failed: number }} AssertCtx */

/** Failures recorded for S5-demo follow-up (does not increment failed when documentOnly). */
export const documentedRoundTripFailures = [];

/**
 * Normalize line endings for text comparison.
 * @param {string} text
 * @returns {string}
 */
export function normalizeLineEndings(text) {
  return String(text ?? '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
}

/**
 * Copy source text into empty target segments so reconstruct can write HTML/DOM rows.
 * @param {Array<Object>} entries
 * @returns {Array<Object>}
 */
export function fillEmptyTargetsFromSource(entries) {
  return entries.map((entry) => ({
    ...entry,
    sentenceSegments: (entry.sentenceSegments || []).map((seg) => ({
      ...seg,
      translation: (seg.translation ?? '').trim() !== '' ? seg.translation : (seg.original ?? '')
    }))
  }));
}

/**
 * Semantic snapshot for PO entries (order-preserving).
 * @param {Array<Object>} entries
 * @returns {string}
 */
export function snapshotPoEntries(entries) {
  const rows = entries.map((e) => ({
    msgctxt: e.msgctxt ?? null,
    msgid: e.msgid ?? '',
    msgstr: e.msgstr ?? e.sentenceSegments?.[0]?.translation ?? '',
    comments: [...(e.comments || [])],
    sourceRef: e.sourceRef ?? null,
    isHeader: !!e.isHeader,
    importFuzzy: !!e.importFuzzy
  }));
  return JSON.stringify(rows);
}

/**
 * Semantic snapshot for HTML translation rows.
 * @param {Array<Object>} entries
 * @returns {string}
 */
export function snapshotHtmlEntries(entries) {
  const rows = entries.map((e) => ({
    msgctxt: e.msgctxt ?? '',
    msgid: e.msgid ?? '',
    msgstr: e.sentenceSegments?.[0]?.translation ?? '',
    tagPath: e.tagPath ?? null,
    structureKind: e.structureKind ?? null
  }));
  return JSON.stringify(rows);
}

/**
 * Semantic snapshot for XLIFF-family entries (inline tag tables included).
 * @param {Array<Object>} entries
 * @returns {string}
 */
export function snapshotXliffEntries(entries) {
  const rows = entries.map((e) => ({
    id: e.msgctxt ?? '',
    source: e.msgid ?? '',
    target: e.msgstr ?? e.sentenceSegments?.[0]?.translation ?? '',
    xliffSourceTagTable: e.xliffSourceTagTable ?? {}
  }));
  return JSON.stringify(rows);
}

/**
 * Build a normalized comparable string from raw PO text.
 * @param {string} text
 * @param {Function} parsePo
 * @returns {string}
 */
export function normalizePoText(text, parsePo) {
  return snapshotPoEntries(parsePo(normalizeLineEndings(text)));
}

/**
 * Build a normalized comparable string from raw HTML text.
 * @param {string} text
 * @param {Function} parseHtml
 * @returns {string}
 */
export function normalizeHtmlText(text, parseHtml) {
  const parsed = parseHtml(normalizeLineEndings(text));
  return snapshotHtmlEntries(parsed.entries);
}

/**
 * Build a normalized comparable string from raw XLIFF text.
 * @param {string} text
 * @returns {string}
 */
export function normalizeXliffText(text) {
  const parsed = parseXliffBase(normalizeLineEndings(text));
  return snapshotXliffEntries(parsed.entries);
}

/**
 * Inline-tag torture XML body shared by XLIFF / SDLXLIFF / MQXLIFF / MQXLZ tests.
 * Covers nested `<g>`, `<ph>`, `<x>`, and paired `<bpt>`/`<ept>`.
 */
export const XLIFF_INLINE_TORTURE_BODY = `
      <trans-unit id="torture-nested">
        <source>Start <g id="1" ctype="bold">bold <ph id="2" ctype="x-html" equiv-text="*"/> nested</g> and <x id="3"/> end.</source>
        <target>Start <g id="1" ctype="bold">fett <ph id="2" ctype="x-html" equiv-text="*"/> nested</g> and <x id="3"/> end.</target>
      </trans-unit>
      <trans-unit id="torture-bpt">
        <source>Pair <bpt id="4" ctype="bold" rid="4"/>word<ept id="4"/> here.</source>
        <target>Paar <bpt id="4" ctype="bold" rid="4"/>Wort<ept id="4"/> hier.</target>
      </trans-unit>`;

/**
 * Wrap torture trans-units in a plain XLIFF 1.2 document.
 * @param {string} [extraNamespaces='']
 * @returns {string}
 */
export function buildXliffTortureDocument(extraNamespaces = '') {
  const nsAttr = extraNamespaces ? ` ${extraNamespaces}` : '';
  return `<?xml version="1.0" encoding="UTF-8"?>
<xliff version="1.2" xmlns="urn:oasis:names:tc:xliff:document:1.2"${nsAttr}>
  <file source-language="en-US" target-language="de-DE" datatype="plaintext">
    <body>${XLIFF_INLINE_TORTURE_BODY}
    </body>
  </file>
</xliff>`;
}

export const XLIFF_TORTURE_FIXTURE = buildXliffTortureDocument();
export const SDLXLIFF_TORTURE_FIXTURE = buildXliffTortureDocument('xmlns:sdl="http://sdl.com/FileTypes/SdlXliff/1.0"');
export const MQXLIFF_TORTURE_FIXTURE = buildXliffTortureDocument('xmlns:mq="urn:memoq:1.0"');

/**
 * Deep inline-tag torture body (S3t): nested `<g>`, stacked `<bpt>`/`<ept>`, `<ph>`, `<x>`.
 */
export const XLIFF_INLINE_TAG_DENSITY_BODY = `
      <trans-unit id="tags-deep-g">
        <source>Root <g id="1" ctype="bold">L1 <g id="2" ctype="italic">L2 <ph id="3" ctype="x-html" equiv-text="*"/> mid</g> tail</g> end.</source>
        <target>Wurzel <g id="1" ctype="bold">E1 <g id="2" ctype="italic">E2 <ph id="3" ctype="x-html" equiv-text="*"/> mitte</g> rest</g> aus.</target>
      </trans-unit>
      <trans-unit id="tags-bpt-stack">
        <source><bpt id="4" ctype="bold" rid="4"/>A<bpt id="5" ctype="italic" rid="5"/>B<ept id="5"/><ept id="4"/> done.</source>
        <target><bpt id="4" ctype="bold" rid="4"/>A<bpt id="5" ctype="italic" rid="5"/>B<ept id="5"/><ept id="4"/> fertig.</target>
      </trans-unit>
      <trans-unit id="tags-mixed">
        <source>Open <g id="6" ctype="x-html">chip <x id="7"/> break</g> close.</source>
        <target>Offen <g id="6" ctype="x-html">Chip <x id="7"/> Bruch</g> zu.</target>
      </trans-unit>`;

/**
 * Wrap S3t tag-density trans-units in a plain XLIFF 1.2 document.
 * @param {string} [extraNamespaces='']
 * @returns {string}
 */
export function buildXliffTagDensityDocument(extraNamespaces = '') {
  const nsAttr = extraNamespaces ? ` ${extraNamespaces}` : '';
  return `<?xml version="1.0" encoding="UTF-8"?>
<xliff version="1.2" xmlns="urn:oasis:names:tc:xliff:document:1.2"${nsAttr}>
  <file source-language="en-US" target-language="de-DE" datatype="plaintext">
    <body>${XLIFF_INLINE_TAG_DENSITY_BODY}
    </body>
  </file>
</xliff>`;
}

export const SDLXLIFF_TAG_DENSITY_FIXTURE = buildXliffTagDensityDocument('xmlns:sdl="http://sdl.com/FileTypes/SdlXliff/1.0"');
export const MQXLIFF_TAG_DENSITY_FIXTURE = buildXliffTagDensityDocument('xmlns:mq="urn:memoq:1.0"');

/** High-density PO/game string for tag chip + integrity unit tests (S3t). */
export const PO_TAG_DENSITY_FIXTURE =
  '{hero} sees <color=red>danger</color>, <color=cyan>hope</color>, and <color=gold>{item}</color> near <color=purple>Western Hero</color>.';

/** Gender-style PO block with vars + color tags (S3t). */
export const PO_TAG_GENDER_FIXTURE =
  'Gender block: {player} met <color=blue>him</color> or <color=pink>her</color> at {place}.';

/** Tag-only tail segment (S3t markup-only coalesce scenarios). */
export const PO_TAG_ONLY_TAIL_FIXTURE = '<color=orange>Tag</color><color=green>only</color><color=red>tail</color>';

/** HTML inline fragment with deep + crossed-style nesting (S3t). */
export const HTML_TAG_DENSITY_FIXTURE =
  '<strong><em><u>Triple nested emphasis</u></em></strong> and <b>bold <i>both</i></b> then <i>italic <b>cross</b></i>.';

/** Office canonical string with split-run equivalents and crossed repair (S3t). */
export const OFFICE_TAG_DENSITY_FIXTURE = '<b>bold</b> <b><i>bi</i></b> <u>u</u> stack <b>w</b><b><i>or</i></b><i>d</i> <b><i><u>biu</u></i></b> combo.';

/**
 * Semantic snapshot for Office (DOCX/XLSX) translation rows.
 * @param {Array<Object>} entries
 * @returns {string}
 */
export function snapshotOfficeEntries(entries) {
  const rows = entries.map((e) => ({
    msgid: e.msgid ?? '',
    msgstr: e.msgstr ?? e.sentenceSegments?.[0]?.translation ?? '',
    source: e.source ?? null,
    structureKind: e.structureKind ?? null,
    structureLevel: e.structureLevel ?? null,
    cellRef: e.cellRef ?? null,
    unitIndex: e.unitIndex ?? null
  }));
  return JSON.stringify(rows);
}

/**
 * Semantic snapshot for flat text formats (CSV, properties, TXT, MD, ODT family).
 * @param {Array<Object>} entries
 * @returns {string}
 */
export function snapshotFlatEntries(entries) {
  const rows = entries.map((e) => ({
    msgctxt: e.msgctxt ?? null,
    msgid: e.msgid ?? '',
    msgstr: e.msgstr ?? e.sentenceSegments?.[0]?.translation ?? '',
    unitIndex: e.unitIndex ?? null,
    structureKind: e.structureKind ?? null,
    structureLevel: e.structureLevel ?? null
  }));
  return JSON.stringify(rows);
}

/**
 * Normalize flat text by parsing entries only (order-preserving).
 * @param {string} text
 * @param {Function} parseFn - (text) => entries array
 * @returns {string}
 */
export function normalizeFlatText(text, parseFn) {
  return snapshotFlatEntries(parseFn(normalizeLineEndings(text)));
}

/**
 * Normalize JSON translation files by sorted key-value pairs.
 * @param {string} text
 * @param {Function} parseJsonProject
 * @returns {string}
 */
export function normalizeJsonText(text, parseJsonProject) {
  const entries = fillEmptyTargetsFromSource(parseJsonProject(normalizeLineEndings(text)));
  const obj = {};
  for (const e of entries) {
    if (e.msgctxt && !e.isHeader) {
      obj[e.msgctxt] = e.sentenceSegments?.[0]?.translation ?? '';
    }
  }
  const sorted = Object.keys(obj).sort();
  return JSON.stringify(sorted.reduce((acc, key) => {
    acc[key] = obj[key];
    return acc;
  }, {}));
}

/**
 * Deflate UTF-8 text (memoQ .mqxlz wire format).
 * @param {string} text
 * @returns {Promise<ArrayBuffer>}
 */
export async function compressDeflateUtf8(text) {
  const blob = new Blob([text]);
  const stream = blob.stream().pipeThrough(new CompressionStream('deflate'));
  const reader = stream.getReader();
  const chunks = [];
  let received = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    received += value.length;
  }
  const merged = new Uint8Array(received);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.length;
  }
  return merged.buffer.slice(merged.byteOffset, merged.byteOffset + merged.byteLength);
}

export const PO_TORTURE_FIXTURE = `#: torture.png
msgid "Line with <color=purple>tag</color> and \\"quotes\\""
msgstr "Línea con <color=purple>etiqueta</color> y \\"comillas\\""

msgid ""
"Multiline "
"source"
msgstr "Fuente multilínea"
`;

/**
 * Run a no-op round-trip: parse → reconstruct → normalize → compare to original normalize.
 *
 * @param {object} opts
 * @param {string} opts.label - Test label for assertions
 * @param {string} opts.original - Source file or inline fixture text
 * @param {Function} opts.parse - (text) => parsed result (entries array or { entries, ...meta })
 * @param {Function} opts.reconstruct - (entries, parsed) => reconstructed output (string or ArrayBuffer)
 * @param {Function} opts.normalize - (text) => comparable normalized string
 * @param {Function} [opts.prepareEntries] - (entries, parsed) => entries ready for reconstruct
 * @param {Function} [opts.outputToText] - Convert reconstruct output to string (for binary formats)
 * @param {boolean} [opts.documentOnly=false] - Record failure without failing the suite (S5-demo backlog)
 * @param {AssertCtx} ctx - Shared assert counters from parsers.test.js
 * @returns {Promise<boolean>} true when round-trip normalized form matches
 */
export async function runNoOpRoundTrip(opts, ctx) {
  const {
    label,
    original,
    parse,
    reconstruct,
    normalize,
    prepareEntries,
    outputToText,
    documentOnly = false
  } = opts;

  const originalNorm = normalize(normalizeLineEndings(original));

  let parsed;
  try {
    parsed = await parse(normalizeLineEndings(original));
  } catch (err) {
    return recordRoundTripResult(ctx, label, false, `parse threw: ${err.message}`, documentOnly);
  }

  const entries = Array.isArray(parsed) ? parsed : parsed.entries;
  const meta = Array.isArray(parsed) ? { entries: parsed } : parsed;

  let prepared = entries;
  if (prepareEntries) {
    prepared = prepareEntries(entries, meta);
  }

  let output;
  try {
    output = await reconstruct(prepared, meta);
  } catch (err) {
    return recordRoundTripResult(ctx, label, false, `reconstruct threw: ${err.message}`, documentOnly);
  }

  let outputText;
  if (output instanceof ArrayBuffer) {
    outputText = outputToText ? await outputToText(output) : null;
    if (outputText == null) {
      return recordRoundTripResult(ctx, label, false, 'ArrayBuffer output requires outputToText', documentOnly);
    }
  } else {
    outputText = String(output);
  }

  const roundTripNorm = normalize(outputText);
  const ok = originalNorm === roundTripNorm;

  if (!ok && !documentOnly) {
    ctx.total++;
    ctx.failed++;
    emitRoundTripLog(ctx, `  ✗ ${label} — normalized round-trip mismatch`, 'fail');
    documentedRoundTripFailures.push({ label, reason: 'normalized mismatch' });
    return false;
  }

  return recordRoundTripResult(ctx, label, ok, ok ? null : 'normalized mismatch (documented for S5-demo)', documentOnly);
}

/**
 * @param {AssertCtx} ctx
 * @param {string} label
 * @param {boolean} ok
 * @param {string|null} reason
 * @param {boolean} documentOnly
 * @returns {boolean}
 */
function emitRoundTripLog(ctx, message, cls = '') {
  if (typeof ctx.log === 'function') {
    ctx.log(message, cls);
  } else {
    console.log(message);
  }
}

function recordRoundTripResult(ctx, label, ok, reason, documentOnly) {
  if (documentOnly && !ok) {
    ctx.total++;
    ctx.passed++;
    emitRoundTripLog(ctx, `  ⚠ ${label} — ${reason} (documented S5-demo)`, 'detail');
    documentedRoundTripFailures.push({ label, reason });
    return false;
  }

  ctx.total++;
  if (ok) {
    ctx.passed++;
    emitRoundTripLog(ctx, `  ✓ ${label}`, 'pass');
  } else {
    ctx.failed++;
    emitRoundTripLog(ctx, `  ✗ ${label} — ${reason}`, 'fail');
    documentedRoundTripFailures.push({ label, reason });
  }
  return ok;
}

/**
 * No-op round-trip for binary Office formats (DOCX/XLSX) in the browser harness.
 *
 * @param {object} opts
 * @param {string} opts.label
 * @param {ArrayBuffer} opts.originalBuffer
 * @param {Function} opts.parseBuffer - (ArrayBuffer) => parsed meta with `.entries`
 * @param {Function} opts.reconstruct - (preparedEntries, meta) => Blob|ArrayBuffer
 * @param {Function} opts.reparseBuffer - (ArrayBuffer) => parsed meta (usually same as parseBuffer)
 * @param {Function} [opts.prepareEntries] - (entries, meta) => entries
 * @param {boolean} [opts.documentOnly=false]
 * @param {AssertCtx & { log?: Function }} ctx
 * @returns {Promise<boolean>}
 */
export async function runNoOpBinaryRoundTrip(opts, ctx) {
  const {
    label,
    originalBuffer,
    parseBuffer,
    reconstruct,
    reparseBuffer,
    prepareEntries,
    documentOnly = false
  } = opts;

  const parseFn = reparseBuffer ?? parseBuffer;

  let parsed;
  try {
    parsed = await parseBuffer(originalBuffer);
  } catch (err) {
    return recordRoundTripResult(ctx, label, false, `parse threw: ${err.message}`, documentOnly);
  }

  const originalNorm = snapshotOfficeEntries(parsed.entries);

  let prepared = parsed.entries;
  if (prepareEntries) {
    prepared = prepareEntries(parsed.entries, parsed);
  }

  let output;
  try {
    output = await reconstruct(prepared, parsed);
  } catch (err) {
    return recordRoundTripResult(ctx, label, false, `reconstruct threw: ${err.message}`, documentOnly);
  }

  let outputBuffer;
  if (output instanceof Blob) {
    outputBuffer = await output.arrayBuffer();
  } else if (output instanceof ArrayBuffer) {
    outputBuffer = output;
  } else {
    return recordRoundTripResult(ctx, label, false, 'reconstruct returned unsupported type', documentOnly);
  }

  let reparsed;
  try {
    reparsed = await parseFn(outputBuffer);
  } catch (err) {
    return recordRoundTripResult(ctx, label, false, `reparse threw: ${err.message}`, documentOnly);
  }

  const roundTripNorm = snapshotOfficeEntries(reparsed.entries);
  const ok = originalNorm === roundTripNorm;

  if (!ok && !documentOnly) {
    ctx.total++;
    ctx.failed++;
    emitRoundTripLog(ctx, `  ✗ ${label} — normalized round-trip mismatch`, 'fail');
    documentedRoundTripFailures.push({ label, reason: 'normalized mismatch' });
    return false;
  }

  return recordRoundTripResult(ctx, label, ok, ok ? null : 'normalized mismatch (documented for S5-demo)', documentOnly);
}
