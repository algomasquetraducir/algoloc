// Comprehensive 28-format parser, preview, AI-plumbing, .algoloc v3, and performance torture suite.
// Excludes subtitle formats (.srt, .vtt, .ass).

import { JSDOM } from 'jsdom';
import JSZip from 'jszip';

const dom = new JSDOM('<!DOCTYPE html><html><body></body></html>');
global.window = dom.window;
global.document = dom.window.document;
global.Node = dom.window.Node;
global.DOMParser = dom.window.DOMParser;
global.XMLSerializer = dom.window.XMLSerializer;

import { parsePoContent, reconstructPo } from '../src/core/parsers/po.js';
import { parseMoContent } from '../src/core/parsers/mo.js';
import { parseHtmlProject, reconstructHtml } from '../src/core/parsers/html.js';
import { parseEpubContent, reconstructEpub } from '../src/core/parsers/epub.js';
import { parseXliffContent, reconstructXliff } from '../src/core/parsers/xliff.js';
import { parseSdlXliffContent, reconstructSdlXliff } from '../src/core/parsers/sdlxliff.js';
import { parseMxliffContent, reconstructMxliff } from '../src/core/parsers/mxliff.js';
import { parseMqxlfContent, reconstructMqxlf } from '../src/core/parsers/mqxliff.js';
import { parseMqxlfzContent, reconstructMqxlfz } from '../src/core/parsers/mqxlz.js';
import { parseDocxContent, reconstructDocx } from '../src/core/parsers/docx.js';
import { parseOdtContent, reconstructOdt } from '../src/core/parsers/odt.js';
import { parseXlsxContent, reconstructXlsx, readXlsxColumnGrid, entriesFromXlsxColumns } from '../src/core/parsers/xlsx.js';
import { parseOdsContent, reconstructOds, readOdsColumnGrid, entriesFromOdsColumns } from '../src/core/parsers/ods.js';
import { parseCsvContent, reconstructCsv } from '../src/core/parsers/csv.js';
import { parseCsvGrid, buildColumnEntries } from '../src/core/spreadsheetColumns.js';
import { parsePptxContent, reconstructPptx } from '../src/core/parsers/pptx.js';
import { parseOdpContent, reconstructOdp } from '../src/core/parsers/odp.js';
import { parseIdmlContent, reconstructIdml } from '../src/core/parsers/idml.js';
import { parseDitaContent, parseDitamapContent, reconstructDita } from '../src/core/parsers/dita.js';
import { parseMdContent, reconstructMd } from '../src/core/parsers/md.js';
import { parseJsonProject, reconstructJson } from '../src/core/parsers/json.js';
import { parseArbContent, reconstructArb } from '../src/core/parsers/arb.js';
import { parsePropertiesContent, reconstructProperties } from '../src/core/parsers/properties.js';
import { parseResxContent, reconstructResx } from '../src/core/parsers/resx.js';
import { parseWxlContent, reconstructWxl } from '../src/core/parsers/wxl.js';
import { parseQtTsContent, reconstructQtTs } from '../src/core/parsers/qtts.js';
import { parseTxtContent, reconstructTxt } from '../src/core/parsers/txt.js';

import { applySentenceSegmentation } from '../src/core/segmentation.js';
import { auditDocumentTagIntegrity } from '../src/core/tags/tagIntegrity.js';
import { getTagProfileForFormat } from '../src/core/tags/tagProfiles.js';
import { buildPreviewDocument } from '../src/core/preview/previewFormatters.js';
import { sanitizePreviewDom } from '../src/core/preview/previewSanitize.js';
import { extractAiSegmentMeta, resolveContextLabel } from '../src/core/contextLabel.js';
import { renderInlineTokens } from '../src/core/inlineTokens.js';
import { resolveTmContextKey } from '../src/core/tmContext.js';
import { maskInlineTokens, restoreInlineTokens } from '../src/core/ai/placeholders.js';
import { validateAiCandidate } from '../src/core/ai/aiValidate.js';
import { ALGOLOC_VERSION, isValidAlgolocZipBytes } from '../src/core/algolocSchema.js';
import { collectFormatState, applyFormatState } from '../src/core/formatState.js';
import { setState } from '../src/core/state.js';

import {
  buildBinaryMo,
  deflateUtf8,
  buildPoTorture,
  buildHtmlTorture,
  buildEpubTorture,
  buildXliffTorture,
  buildMqxlzZipTorture,
  buildDocxTorture,
  buildOdtTorture,
  buildXlsxTorture,
  buildOdsTorture,
  buildCsvTorture,
  buildPptxTorture,
  buildOdpTorture,
  buildIdmlXmlTorture,
  buildIdmlZipTorture,
  buildDitaTorture,
  buildDitamapTorture,
  buildMdTorture,
  buildJsonTorture,
  buildArbTorture,
  buildPropertiesTorture,
  buildResxTorture,
  buildWxlTorture,
  buildQtTsTorture,
  buildTxtTorture,
  buildLargePo,
  buildLargeXliff,
  buildLargeDocx
} from './tortureFixtures28.js';

let passed = 0;
let failed = 0;
const failures = [];

function check(cond, msg) {
  if (cond) {
    passed += 1;
    console.log(`  ✓ ${msg}`);
  } else {
    failed += 1;
    failures.push(msg);
    console.error(`  ✗ ${msg}`);
  }
}

function hasXmlParseError(xml) {
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  return doc.getElementsByTagName('parsererror').length > 0;
}

function setSegTranslation(entry, text, segIdx = 0) {
  if (entry?.sentenceSegments?.[segIdx]) {
    entry.sentenceSegments[segIdx].translation = text;
    entry.sentenceSegments[segIdx].isTranslated = text.trim() !== '';
  }
}

function getTargetText(entry) {
  return (entry?.sentenceSegments || []).map((s) => s.translation || '').join('');
}

function verifyNoXss(html, label) {
  const lower = String(html || '').toLowerCase();
  check(!lower.includes('<script'), `${label}: preview strips <script`);
  check(!/\bonerror\s*=/.test(lower), `${label}: preview strips onerror=`);
  check(!/\bonload\s*=/.test(lower), `${label}: preview strips onload=`);
  check(!/\bonclick\s*=/.test(lower), `${label}: preview strips onclick=`);
  check(!lower.includes('javascript:'), `${label}: preview strips javascript:`);
}

async function checkAlgolocBundle(format, fileName, blocks, formatStatePatch = {}) {
  setState({
    documentBlocks: blocks,
    currentFileType: format,
    currentFileName: fileName,
    ...formatStatePatch
  });
  const collected = collectFormatState();
  const snapshot = {
    version: ALGOLOC_VERSION,
    project: { name: fileName, sourceLang: 'en', targetLang: 'es', format, fileName },
    segments: blocks.filter((b) => !b.isHeader).map((b, i) => ({
      blockId: i,
      sentenceIndex: 0,
      source: b.msgid || '',
      target: getTargetText(b)
    })),
    documentBlocks: JSON.parse(JSON.stringify(blocks)),
    formatState: collected
  };
  const zip = new JSZip();
  zip.file('project.json', JSON.stringify(snapshot));
  const bytes = await zip.generateAsync({ type: 'arraybuffer' });
  const ok = await isValidAlgolocZipBytes(bytes);
  check(ok, `${format}: valid .algoloc v3 bundle`);
  applyFormatState(collected);
}

async function checkAiAndMeta(format, entries, sampleTaggedText) {
  const profile = getTagProfileForFormat(format);
  // 1. Generic labels produce empty META & TM context key
  check(extractAiSegmentMeta({ structureKind: 'paragraph', unitIndex: 1 }, 'Paragraph 1') === '', `${format}: generic Paragraph 1 yields empty META`);
  check(resolveTmContextKey({ blockId: 0, contextLabel: 'String 1' }, []) === '', `${format}: generic String 1 yields empty TM key`);

  // 2. Non-generic block yields meaningful META
  const rich = entries.find((e) => !e.isHeader && (e.msgctxt || e.comments?.length || e.tagPath || e.pptxNotes || e.xliffFile));
  if (rich) {
    const meta = extractAiSegmentMeta(rich, resolveContextLabel(rich, 1));
    check(meta.length > 0, `${format}: meaningful META extracted (${meta.slice(0, 48)})`);
  }

  // 3. Inline tag masking -> restore -> validateAiCandidate
  if (sampleTaggedText) {
    const masked = maskInlineTokens(sampleTaggedText, profile);
    if (masked.tokens.length > 0) {
      const candidate = masked.masked.replace(/^/, 'TR ');
      const restored = restoreInlineTokens(candidate, masked.map);
      check(restored.ok, `${format}: restoreInlineTokens succeeds on ${masked.tokens.length} tags`);
      const validated = validateAiCandidate({
        source: sampleTaggedText,
        candidate,
        placeholderMap: masked.map,
        profile
      });
      check(validated.ok, `${format}: validateAiCandidate passes round-trip`);

      const dropped = candidate.replace(/\u27E6LVTAG0\u27E7/, '');
      const bad = validateAiCandidate({
        source: sampleTaggedText,
        candidate: dropped,
        placeholderMap: masked.map,
        profile
      });
      check(!bad.ok, `${format}: validateAiCandidate rejects dropped tag`);
    }
  }
}

console.log('\n═══ 1. PO & MO ═══');
{
  const raw = buildPoTorture();
  const entries = parsePoContent(raw);
  applySentenceSegmentation(entries, { sourceLang: 'en', targetLang: 'es' });
  const saves = entries.filter((e) => e.msgid === 'Save');
  check(saves.length === 2, `po: found 2 identical Save entries (got ${saves.length})`);
  if (saves.length === 2) {
    setSegTranslation(saves[0], 'Guardar');
    setSegTranslation(saves[1], 'Ahorrar');
  }
  const ctxEntry = entries.find((e) => e.msgctxt === 'dialog.confirm');
  check(Boolean(ctxEntry), 'po: multiline msgctxt parsed into dialog.confirm');
  const pluralEntry = entries.find((e) => e.msgid_plural);
  check(Boolean(pluralEntry), 'po: msgid_plural parsed');
  const escEntry = entries.find((e) => e.msgid?.includes('C:\\new'));
  check(Boolean(escEntry), 'po: \\\\n preserved as literal backslash-n');
  check(!raw.includes('Save') || entries.filter((e) => !e.isHeader).every((e) => e.comments !== undefined), 'po: comments attached');

  const preview = await buildPreviewDocument({ fileType: 'po', documentBlocks: entries, state: {}, mode: 'target', theme: 'light' });
  check(preview.html.includes('Guardar'), 'po: preview renders target translation');
  await checkAlgolocBundle('po', 'torture.po', entries);
  await checkAiAndMeta('po', entries, 'Hi {user} <color=red>Save</color> %1$s');

  const out = reconstructPo(entries);
  const reparsed = parsePoContent(out);
  const rSaves = reparsed.filter((e) => e.msgid === 'Save');
  check(rSaves.length === 2 && rSaves[0].msgstr === 'Guardar' && rSaves[1].msgstr === 'Ahorrar', 'po: identical sources translated differently round-trip in order');
  check(out.includes('msgid_plural "%d files for %(name)s"'), 'po: reconstruct keeps msgid_plural');
  check(out.includes('msgstr[0] "%d archivo para %(name)s"') && out.includes('msgstr[1] "%d archivos para %(name)s"'), 'po: reconstruct keeps msgstr[0..1]');

  // MO binary LE & BE with plurals & msgctxt
  const moMessages = [
    { msgid: '', msgstr: ['Content-Type: text/plain; charset=UTF-8\n'] },
    { msgctxt: 'menu', msgid: 'Save', msgstr: ['Guardar'] },
    { msgctxt: 'energy', msgid: 'Save', msgstr: ['Ahorrar'] },
    { msgid: '%d item', msgid_plural: '%d items', msgstr: ['%d elemento', '%d elementos'] }
  ];
  for (const littleEndian of [true, false]) {
    const label = littleEndian ? 'LE' : 'BE';
    const moBuf = buildBinaryMo(moMessages, { littleEndian });
    const moEntries = parseMoContent(moBuf);
    check(moEntries.length === 3, `mo(${label}): parsed 3 entries (got ${moEntries.length})`);
    const moPlural = moEntries.find((e) => e.msgid.includes('\u0000'));
    check(Boolean(moPlural) && moPlural.msgid === '%d item\u0000%d items', `mo(${label}): plural msgid preserved across NUL`);
    check(Boolean(moPlural) && moPlural.msgstr === '%d elemento\u0000%d elementos', `mo(${label}): plural msgstr preserved across NUL`);
  }
  const moPreview = await buildPreviewDocument({ fileType: 'mo', documentBlocks: parseMoContent(buildBinaryMo(moMessages)), state: {}, mode: 'target', theme: 'dark' });
  check(moPreview.html.includes('Guardar'), 'mo: dark preview renders');
}

console.log('\n═══ 2. HTML & EPUB ═══');
{
  const raw = buildHtmlTorture();
  const parsed = parseHtmlProject(raw);
  applySentenceSegmentation(parsed.entries, { sourceLang: 'en', targetLang: 'es' });
  const saves = parsed.entries.filter((e) => e.msgid === 'Save');
  check(saves.length === 1, 'html: h1 Save parsed');
  setSegTranslation(saves[0], 'Guardar');

  // Multiple anchors & images inside one <p>
  const linkATitle = parsed.entries.find((e) => e.msgid === 'First link');
  const linkBTitle = parsed.entries.find((e) => e.msgid === 'Second link');
  const imgAAlt = parsed.entries.find((e) => e.msgid === 'First image');
  const imgBAlt = parsed.entries.find((e) => e.msgid === 'Second image');
  check(Boolean(linkATitle) && Boolean(linkBTitle), 'html: both <a> title attrs extracted');
  if (linkATitle) setSegTranslation(linkATitle, 'Primer enlace');
  if (linkBTitle) setSegTranslation(linkBTitle, 'Segundo enlace');
  if (imgAAlt) setSegTranslation(imgAAlt, 'Primera imagen');
  if (imgBAlt) setSegTranslation(imgBAlt, 'Segunda imagen');

  // XSS check in Live Preview
  const prevLight = await buildPreviewDocument({ fileType: 'html', documentBlocks: parsed.entries, state: { currentRawHtml: raw }, mode: 'target', theme: 'light' });
  const prevDark = await buildPreviewDocument({ fileType: 'html', documentBlocks: parsed.entries, state: { currentRawHtml: raw }, mode: 'target', theme: 'dark' });
  verifyNoXss(prevLight.html, 'html(light)');
  verifyNoXss(prevDark.html, 'html(dark)');
  check(prevDark.html.includes('al-html-body') || prevDark.html.includes('al-doc-sheet'), 'html(dark): keeps light paper wrapper even when author <style> is present');
  await checkAlgolocBundle('html', 'torture.html', parsed.entries, { currentRawHtml: raw });
  await checkAiAndMeta('html', parsed.entries, 'Press <strong class="warn" data-x="1">Save</strong> or <a href="https://example.com">here</a>.');

  const htmlOut = reconstructHtml(parsed.entries, parsed.htmlNodeMap, parsed.doc);
  check(htmlOut.includes('title="Primer enlace"') && htmlOut.includes('title="Segundo enlace"'), 'html: distinct titles on multiple <a> in same <p> preserved');
  check(htmlOut.includes('alt="Primera imagen"') && htmlOut.includes('alt="Segunda imagen"'), 'html: distinct alts on multiple <img> in same <p> preserved');
  check(htmlOut.includes('Untouched paragraph with <b>bold</b>'), 'html: untouched paragraph HTML preserved verbatim');

  // EPUB
  const epubBuf = await buildEpubTorture();
  const epub = await parseEpubContent(epubBuf);
  applySentenceSegmentation(epub.entries, { sourceLang: 'en', targetLang: 'es' });
  check(epub.files[0] === 'OEBPS/chapter1.xhtml' && epub.files[1] === 'OEBPS/chapter2.xhtml', `epub: respects OPF spine order (${epub.files.join(', ')})`);
  const epubSaves = epub.entries.filter((e) => e.msgid === 'Save');
  check(epubSaves.length === 2, 'epub: found 2 identical Save headings');
  setSegTranslation(epubSaves[0], 'Guardar 1');
  setSegTranslation(epubSaves[1], 'Guardar 2');

  const epubPrev = await buildPreviewDocument({
    fileType: 'epub',
    documentBlocks: epub.entries,
    state: { epubFiles: epub.files, epubXhtmlMap: epub.xhtmlMap },
    binaryZip: epub.zip,
    mode: 'target',
    theme: 'dark'
  });
  verifyNoXss(epubPrev.html, 'epub');
  await checkAlgolocBundle('epub', 'torture.epub', epub.entries, { epubFiles: epub.files });
  await checkAiAndMeta('epub', epub.entries, 'Read <strong class="lead">carefully</strong> now.');

  const epubOutBlob = await reconstructEpub(epub.entries, epub.xhtmlMap, epub.zip, epub.files);
  const outZip = await JSZip.loadAsync(await epubOutBlob.arrayBuffer());
  const firstEntryName = Object.keys(outZip.files)[0];
  check(firstEntryName === 'mimetype', `epub: mimetype written first (got ${firstEntryName})`);
  const ch1Out = await outZip.file('OEBPS/chapter1.xhtml').async('string');
  check(!hasXmlParseError(ch1Out), 'epub: exported chapter1.xhtml is well-formed XML (zero parsererror)');
  const reEpub = await parseEpubContent(await epubOutBlob.arrayBuffer());
  check(reEpub.entries.some((e) => e.msgid === 'Guardar 1') && reEpub.entries.some((e) => e.msgid === 'Guardar 2'), 'epub: repeated Save translated differently in order');
}

console.log('\n═══ 3. CAT / XLIFF Family ═══');
{
  const xliffSpecs = [
    { fmt: 'xliff', ns: '', parse: parseXliffContent, recon: reconstructXliff },
    { fmt: 'sdlxliff', ns: 'xmlns:sdl="http://sdl.com/FileTypes/SdlXliff/1.0"', parse: parseSdlXliffContent, recon: reconstructSdlXliff },
    { fmt: 'mxliff', ns: 'xmlns:m="urn:memsource:1.0"', parse: parseMxliffContent, recon: reconstructMxliff },
    { fmt: 'mqxliff', ns: 'xmlns:mq="urn:memoq:1.0"', parse: parseMqxlfContent, recon: reconstructMqxlf }
  ];

  for (const spec of xliffSpecs) {
    const raw = buildXliffTorture(spec.ns);
    const parsed = spec.parse(raw);
    applySentenceSegmentation(parsed.entries, { sourceLang: parsed.sourceLang, targetLang: parsed.targetLang });
    const saves = parsed.entries.filter((e) => e.msgid === 'Save');
    check(saves.length === 2, `${spec.fmt}: 2 Save entries`);
    check(saves[1]?.importFuzzy === true, `${spec.fmt}: detects needs-review-translation as fuzzy`);
    const phEntry = parsed.entries.find((e) => e.msgid.includes('<ph id="2"'));
    check(Boolean(phEntry?.msgid.includes('{0}')), `${spec.fmt}: preserves non-empty <ph> inner text {0}`);
    const bptEntry = parsed.entries.find((e) => e.msgid.includes('<bpt id="5"'));
    check(Boolean(bptEntry?.msgid.includes('&lt;b&gt;')), `${spec.fmt}: preserves <bpt> inner code`);

    // Change the two identical Save units differently
    setSegTranslation(saves[0], 'Guardar');
    setSegTranslation(saves[1], 'Ahorrar');

    const audit = auditDocumentTagIntegrity(parsed.entries, spec.fmt);
    check(audit.issueCount === 0, `${spec.fmt}: zero tag integrity issues (got ${audit.issueCount})`);

    const prev = await buildPreviewDocument({ fileType: spec.fmt, documentBlocks: parsed.entries, state: {}, mode: 'target', theme: 'light' });
    check(prev.html.includes('Guardar'), `${spec.fmt}: preview renders target`);
    const xliffRender = renderInlineTokens(phEntry?.msgid || '', getTagProfileForFormat(spec.fmt), { showSpaces: true });
    check(xliffRender.includes('data-token='), `${spec.fmt}: renderInlineTokens(showSpaces=true) renders chips with zero split/undefined crash`);
    await checkAlgolocBundle(spec.fmt, `torture.${spec.fmt}`, parsed.entries, { xliffSourceLang: parsed.sourceLang, xliffTargetLang: parsed.targetLang });
    if (spec.fmt === 'xliff') {
      await checkAiAndMeta(spec.fmt, parsed.entries, 'Click <g id="1">here</g> with <ph id="2">{0}</ph> and <bpt id="5">&lt;b&gt;</bpt>bold<ept id="5">&lt;/b&gt;</ept>.');
    }

    const out = spec.recon(parsed.entries, parsed.sourceLang, parsed.targetLang);
    check(!hasXmlParseError(out), `${spec.fmt}: reconstructed XML has zero parsererror`);
    const reparsed = spec.parse(out);
    const rSaves = reparsed.entries.filter((e) => e.msgid === 'Save');
    check(rSaves[0]?.msgstr === 'Guardar' && rSaves[1]?.msgstr === 'Ahorrar', `${spec.fmt}: order-based distinct targets preserved`);
    check(reparsed.entries[0]?.xliffFile === 'ui/main.strings' && reparsed.entries[reparsed.entries.length - 1]?.xliffFile === 'ui/settings.strings', `${spec.fmt}: multi-<file> original labels preserved`);
    check((reparsed.entries[0]?.comments || []).includes('Toolbar button'), `${spec.fmt}: <note> preserved across round-trip`);
  }

  // MQXLZ: both raw deflate AND ZIP-wrapped
  const rawXml = buildXliffTorture('xmlns:mq="urn:memoq:1.0"', { includeBom: false });
  const deflated = await deflateUtf8(rawXml);
  const mz1 = await parseMqxlfzContent(deflated);
  check(mz1.entries.length >= 5, 'mqxlz(deflate): parsed entries');
  const mz1Out = await reconstructMqxlfz(mz1.entries, mz1.sourceLang, mz1.targetLang);
  const mz1Re = await parseMqxlfzContent(mz1Out);
  check(mz1Re.entries.length === mz1.entries.length, 'mqxlz(deflate): round-trip count matches');

  const zipped = await buildMqxlzZipTorture();
  let zipOk = false;
  try {
    const mz2 = await parseMqxlfzContent(zipped);
    zipOk = mz2.entries.length >= 5;
  } catch {
    zipOk = false;
  }
  check(zipOk, 'mqxlz(zip): parses ZIP-wrapped .mqxlz');
}

console.log('\n═══ 4. Office & ODF ═══');
{
  // DOCX
  const docxBuf = await buildDocxTorture();
  const docx = await parseDocxContent(docxBuf);
  applySentenceSegmentation(docx.entries, { sourceLang: 'en', targetLang: 'es' });
  const dSaves = docx.entries.filter((e) => e.msgid === 'Save');
  check(dSaves.length === 2, 'docx: 2 identical Save paragraphs');
  setSegTranslation(dSaves[0], 'Guardar 1');
  setSegTranslation(dSaves[1], 'Guardar 2');
  const richDocx = docx.entries.find((e) => e.msgid.includes('<u>underlined</u>'));
  check(Boolean(richDocx), 'docx: bare <w:u/> without val treated as underline');
  check(Boolean(docx.entries.find((e) => e.msgid.includes('link'))), 'docx: <w:hyperlink> run extracted');
  check(Boolean(docx.entries.find((e) => e.msgid === 'Footnote text')), 'docx: footnotes.xml extracted');
  check(Boolean(docx.entries.find((e) => e.msgid === 'Reviewer comment')), 'docx: comments.xml extracted');

  const docxPrev = await buildPreviewDocument({
    fileType: 'docx',
    documentBlocks: docx.entries,
    state: { docxOriginalXml: docx.originalXml, docxHeaderFooterData: docx.headerFooterData },
    binaryZip: docx.zip,
    mode: 'target',
    theme: 'dark'
  });
  check(docxPrev.html.includes('Guardar 1') && docxPrev.paperSurface === true, 'docx: dark paper preview renders target');
  await checkAlgolocBundle('docx', 'torture.docx', docx.entries, { docxOriginalXml: docx.originalXml, docxHeaderFooterData: docx.headerFooterData });
  await checkAiAndMeta('docx', docx.entries, '<b>Bold</b> and <i>italic</i> and <u>underlined</u>.');

  const docxOut = await reconstructDocx(docx.entries, docx.nodeMap, docx.originalXml, docx.zip, docx.headerFooterData);
  const docxReZip = await JSZip.loadAsync(await docxOut.arrayBuffer());
  const docxXmlOut = await docxReZip.file('word/document.xml').async('string');
  check(!hasXmlParseError(docxXmlOut), 'docx: reconstructed document.xml well-formed');
  const docxRe = await parseDocxContent(await docxOut.arrayBuffer());
  const rdSaves = docxRe.entries.filter((e) => e.msgid === 'Guardar 1' || e.msgid === 'Guardar 2');
  check(rdSaves.length === 2, 'docx: repeated Save translated differently');

  // ODT
  const odtBuf = await buildOdtTorture();
  const odt = await parseOdtContent(odtBuf);
  applySentenceSegmentation(odt.entries, { sourceLang: 'en', targetLang: 'es' });
  check(Boolean(odt.entries.find((e) => e.msgid === 'List item one')), 'odt: extracts list item paragraphs');
  check(Boolean(odt.entries.find((e) => e.msgid === 'ODT Cell 1')), 'odt: extracts table cell paragraphs');
  const oSaves = odt.entries.filter((e) => e.msgid === 'Save');
  check(oSaves.length === 2, 'odt: 2 identical Save entries');
  setSegTranslation(oSaves[0], 'Guardar 1');
  setSegTranslation(oSaves[1], 'Guardar 2');
  const oCell = odt.entries.find((e) => e.msgid === 'ODT Cell 1');
  if (oCell) setSegTranslation(oCell, 'Celda ODT 1');
  const odtPrev = await buildPreviewDocument({
    fileType: 'odt',
    documentBlocks: odt.entries,
    state: { odtOriginalXml: odt.originalXml },
    binaryZip: odt.zip,
    mode: 'target',
    theme: 'light'
  });
  check(odtPrev.html.includes('Celda ODT 1'), 'odt: preview renders translated table cell');
  await checkAlgolocBundle('odt', 'torture.odt', odt.entries, { odtOriginalXml: odt.originalXml });
  const odtOut = await reconstructOdt(odt.entries, odt.originalXml, odt.zip);
  const odtRe = await parseOdtContent(await odtOut.arrayBuffer());
  check(odtRe.entries.some((e) => e.msgid === 'Guardar 1') && odtRe.entries.some((e) => e.msgid === 'Guardar 2'), 'odt: repeated Save translated differently');

  // XLSX
  const xlsxBuf = await buildXlsxTorture();
  const xlsx = await parseXlsxContent(xlsxBuf);
  applySentenceSegmentation(xlsx.entries, { sourceLang: 'en', targetLang: 'es' });
  check(Boolean(xlsx.entries.find((e) => e.msgid.includes('<u> under</u>'))), 'xlsx: bare <u/> run recognized as underline');
  const xSaves = xlsx.entries.filter((e) => e.msgid === 'Save');
  check(xSaves.length === 2, 'xlsx: 2 identical Save sharedStrings');
  setSegTranslation(xSaves[0], 'Guardar 1');
  setSegTranslation(xSaves[1], 'Guardar 2');
  const xlsxOut = await reconstructXlsx(xlsx.entries, xlsx.originalXml, xlsx.zip, xlsx.inlineData);
  const xlsxReZip = await JSZip.loadAsync(await xlsxOut.arrayBuffer());
  const sheet1Xml = await xlsxReZip.file('xl/worksheets/sheet1.xml').async('string');
  check(sheet1Xml.includes('<f>SUM(C1:C2)</f>'), 'xlsx: formula cell preserved untouched');
  const xlsxRe = await parseXlsxContent(await xlsxOut.arrayBuffer());
  check(xlsxRe.entries[0]?.msgid === 'Guardar 1' && xlsxRe.entries[1]?.msgid === 'Guardar 2', 'xlsx: repeated Save translated differently');
  const xGrid = await readXlsxColumnGrid(await buildXlsxTorture());
  check(xGrid.sheets[0].path === 'xl/worksheets/sheet1.xml' && xGrid.sheets[1].path === 'xl/worksheets/sheet10.xml', 'xlsx: numeric sheet ordering (sheet1 before sheet10)');
  const xColEntries = entriesFromXlsxColumns(xGrid.sheets, { sourceCol: 0, targetCol: 1, headerRow: false });
  check(xColEntries.length > 0, 'xlsx: multi-column entries generated');
  const xlsxPrev = await buildPreviewDocument({ fileType: 'xlsx', documentBlocks: xlsx.entries, state: { xlsxOriginalXml: xlsx.originalXml }, binaryZip: xlsx.zip, mode: 'target', theme: 'light' });
  check(xlsxPrev.html.includes('Guardar 1'), 'xlsx: preview renders target');
  await checkAlgolocBundle('xlsx', 'torture.xlsx', xlsx.entries, { xlsxOriginalXml: xlsx.originalXml, xlsxInlineData: xlsx.inlineData });

  // ODS
  const odsBuf = await buildOdsTorture();
  const ods = await parseOdsContent(odsBuf);
  check(!ods.entries.some((e) => e.msgid === '5'), 'ods: skips formula cell value');
  check(ods.entries.some((e) => e.cellRef === 'AA2'), `ods: column ref >26 uses AA2 (got ${ods.entries.map((e) => e.cellRef).join(',')})`);
  const odSaves = ods.entries.filter((e) => e.msgid === 'Save');
  setSegTranslation(odSaves[0], 'Guardar 1');
  setSegTranslation(odSaves[1], 'Guardar 2');
  const odsOut = await reconstructOds(ods.entries, ods.originalXml, ods.zip);
  const odsRe = await parseOdsContent(await odsOut.arrayBuffer());
  check(odsRe.entries[0]?.msgid === 'Guardar 1' && odsRe.entries[1]?.msgid === 'Guardar 2', 'ods: repeated Save translated differently');
  const odsPrev = await buildPreviewDocument({ fileType: 'ods', documentBlocks: ods.entries, state: { odsOriginalXml: ods.originalXml }, binaryZip: ods.zip, mode: 'target', theme: 'dark' });
  check(odsPrev.html.includes('Guardar 1'), 'ods: preview renders');
  const odsGrid = await readOdsColumnGrid(await buildOdsTorture());
  const odsColEntries = entriesFromOdsColumns(odsGrid.sheets, { sourceCol: 0, targetCol: 1, headerRow: false });
  check(odsColEntries.length > 0, 'ods: multi-column entries generated');
  await checkAlgolocBundle('ods', 'torture.ods', ods.entries, { odsOriginalXml: ods.originalXml });

  // CSV
  const csvRaw = buildCsvTorture();
  const csvEntries = parseCsvContent(csvRaw);
  check(csvEntries.length === 4, `csv: quoted multiline row parsed as 1 entry (got ${csvEntries.length})`);
  check(Boolean(csvEntries[2]?.msgid.includes('Line 2 here')), 'csv: quoted embedded newline content preserved (no data loss)');
  const cSaves = csvEntries.filter((e) => e.msgid === 'Save');
  setSegTranslation(cSaves[0], 'Guardar 1');
  setSegTranslation(cSaves[1], 'Guardar 2');
  const csvOut = reconstructCsv(csvEntries);
  const csvRe = parseCsvContent(csvOut);
  check(csvRe[0]?.msgstr === 'Guardar 1' && csvRe[1]?.msgstr === 'Guardar 2', 'csv: repeated Save translated differently');
  const csvGrid = parseCsvGrid(csvRaw);
  check(csvGrid.rows.length === 5, `csv grid: quoted multiline row stays 1 row (got ${csvGrid.rows.length})`);
  const csvColEntries = buildColumnEntries(csvGrid.rows, { sourceCol: 1, targetCol: 2, headerRow: true });
  check(csvColEntries.length === 4, 'csv grid: column entries match');
  const csvPrev = await buildPreviewDocument({ fileType: 'csv', documentBlocks: csvEntries, state: {}, mode: 'target', theme: 'light' });
  check(csvPrev.html.includes('Guardar 1'), 'csv: preview renders');
  await checkAlgolocBundle('csv', 'torture.csv', csvEntries);

  // PPTX
  const pptxBuf = await buildPptxTorture();
  const pptx = await parsePptxContent(pptxBuf);
  applySentenceSegmentation(pptx.entries, { sourceLang: 'en', targetLang: 'es' });
  check(pptx.entries.some((e) => e.msgid === 'Table cell'), 'pptx: table cell extracted');
  check(pptx.entries.some((e) => e.pptxNotes === true), 'pptx: speaker notes extracted');
  const pSaves = pptx.entries.filter((e) => e.msgid === 'Save');
  check(pSaves.length === 2, 'pptx: grouped shape Save extracted');
  setSegTranslation(pSaves[0], 'Guardar 1');
  setSegTranslation(pSaves[1], 'Guardar 2');
  const pGrouped = pptx.entries.find((e) => e.sentenceSegments.length > 1);
  if (pGrouped) setSegTranslation(pGrouped, '<i>Cursiva agrupada.</i>', 0);
  const pptxOut = await reconstructPptx(pptx.entries, pptx.zip);
  const pptxRe = await parsePptxContent(await pptxOut.arrayBuffer());
  check(pptxRe.entries[0]?.msgid === 'Guardar 1' && pptxRe.entries[1]?.msgid === 'Guardar 2', 'pptx: repeated Save translated differently');
  const pptxPrev = await buildPreviewDocument({ fileType: 'pptx', documentBlocks: pptx.entries, state: {}, binaryZip: pptx.zip, mode: 'target', theme: 'dark' });
  check(pptxPrev.html.includes('Speaker note here'), 'pptx: preview renders notes');
  await checkAlgolocBundle('pptx', 'torture.pptx', pptx.entries);

  // ODP
  const odpBuf = await buildOdpTorture();
  const odp = await parseOdpContent(odpBuf);
  applySentenceSegmentation(odp.entries, { sourceLang: 'en', targetLang: 'es' });
  const opSaves = odp.entries.filter((e) => e.msgid === 'Save');
  setSegTranslation(opSaves[0], 'Guardar 1');
  setSegTranslation(opSaves[1], 'Guardar 2');
  const opSpan = odp.entries.find((e) => e.msgid.includes('First span'));
  if (opSpan) setSegTranslation(opSpan, 'Unico texto', 0);
  const odpOut = await reconstructOdp(odp.entries, odp.originalXml, odp.zip);
  const odpRe = await parseOdpContent(await odpOut.arrayBuffer());
  check(odpRe.entries[0]?.msgid === 'Guardar 1' && odpRe.entries[1]?.msgid === 'Guardar 2', 'odp: repeated Save translated differently');
  const spanCount = (odpRe.entries[2]?.msgid.match(/Unico texto/g) || []).length;
  check(spanCount === 1, `odp: multi-span text replaced exactly once (got ${spanCount})`);
  check(odpRe.entries[2]?.msgid.includes('Second sentence.'), 'odp: partial multi-sentence keeps untouched sentence 2');
  const odpPrev = await buildPreviewDocument({ fileType: 'odp', documentBlocks: odp.entries, state: { odpOriginalXml: odp.originalXml }, binaryZip: odp.zip, mode: 'target', theme: 'light' });
  check(odpPrev.html.includes('Guardar 1'), 'odp: preview renders');
  await checkAlgolocBundle('odp', 'torture.odp', odp.entries, { odpOriginalXml: odp.originalXml });
}

console.log('\n═══ 5. DTP, Docs & Software ═══');
{
  // IDML (XML)
  const idmlXml = buildIdmlXmlTorture();
  const idmlEntries = parseIdmlContent(idmlXml);
  const iSaves = idmlEntries.filter((e) => e.msgid === 'Save');
  check(iSaves.length === 2, 'idml(xml): 2 Save entries');
  setSegTranslation(iSaves[0], 'Guardar 1');
  setSegTranslation(iSaves[1], 'Guardar 2');
  const idmlOut = reconstructIdml(idmlEntries, idmlXml);
  check(!hasXmlParseError(idmlOut), 'idml(xml): reconstructed XML well-formed');
  const idmlRe = parseIdmlContent(idmlOut);
  check(idmlRe[0]?.msgid === 'Guardar 1' && idmlRe[1]?.msgid === 'Guardar 2', 'idml(xml): empty <Content> does not drift order');
  const idmlPrev = await buildPreviewDocument({ fileType: 'idml', documentBlocks: idmlEntries, state: { idmlOriginalContent: idmlXml }, mode: 'target', theme: 'light' });
  check(idmlPrev.html.includes('Guardar 1'), 'idml: preview renders');
  await checkAlgolocBundle('idml', 'torture.idml', idmlEntries, { idmlOriginalContent: idmlXml });

  // IDML (ZIP package)
  const idmlZipBuf = await buildIdmlZipTorture();
  let idmlZipOk = false;
  try {
    const zEntries = await parseIdmlContent(idmlZipBuf);
    idmlZipOk = Array.isArray(zEntries) && zEntries.some((e) => e.msgid === 'Save');
  } catch {
    idmlZipOk = false;
  }
  check(idmlZipOk, 'idml(zip): parses real ZIP-packaged .idml');

  // DITA
  const ditaRaw = buildDitaTorture();
  const ditaEntries = parseDitaContent(ditaRaw);
  check(!ditaEntries.some((e) => e._ditaLocalName === 'section'), 'dita: skips container <section> when children are translatable');
  const dtSaves = ditaEntries.filter((e) => e.msgid === 'Save');
  check(dtSaves.length === 2, 'dita: 2 identical Save entries');
  setSegTranslation(dtSaves[0], 'Guardar 1');
  setSegTranslation(dtSaves[1], 'Guardar 2');
  const alt2 = ditaEntries.find((e) => e.msgid === 'Second alt');
  if (alt2) setSegTranslation(alt2, 'Segundo "alt"');
  const ditaOut = reconstructDita(ditaEntries, ditaRaw);
  check(!hasXmlParseError(ditaOut), 'dita: reconstructed XML well-formed (quotes in attr escaped)');
  const ditaRe = parseDitaContent(ditaOut);
  check(ditaRe.some((e) => e.msgid === 'Guardar 1') && ditaRe.some((e) => e.msgid === 'Guardar 2'), 'dita: repeated Save translated differently');
  check(ditaRe.some((e) => e.msgid === 'Segundo "alt"'), 'dita: second <image alt> translated cleanly');
  const ditaPrev = await buildPreviewDocument({ fileType: 'dita', documentBlocks: ditaEntries, state: { ditaOriginalContent: ditaRaw }, mode: 'target', theme: 'light' });
  check(ditaPrev.html.includes('Guardar 1'), 'dita: preview renders');
  await checkAlgolocBundle('dita', 'torture.dita', ditaEntries, { ditaOriginalContent: ditaRaw });

  // DITAMAP
  const dmRaw = buildDitamapTorture();
  const dmEntries = parseDitamapContent(dmRaw);
  const dmSaves = dmEntries.filter((e) => e.msgid === 'Save');
  check(dmSaves.length === 2, 'ditamap: 2 identical navtitle="Save"');
  setSegTranslation(dmSaves[0], 'Guardar 1');
  setSegTranslation(dmSaves[1], 'Guardar 2');
  const dmOut = reconstructDita(dmEntries, dmRaw);
  check(!hasXmlParseError(dmOut), 'ditamap: reconstructed XML well-formed');
  const dmRe = parseDitamapContent(dmOut);
  check(dmRe[1]?.msgid === 'Guardar 1' && dmRe[2]?.msgid === 'Guardar 2', 'ditamap: duplicate navtitle translated in order');
  await checkAlgolocBundle('ditamap', 'torture.ditamap', dmEntries, { ditaOriginalContent: dmRaw });

  // Markdown
  const mdRaw = buildMdTorture();
  const mdEntries = parseMdContent(mdRaw);
  check(!mdEntries.some((e) => e.msgid.trim() === '---'), 'md: skips horizontal rule ---');
  check(!mdEntries.some((e) => /^\s*\|?\s*:?-{2,}/.test(e.msgid)), 'md: skips GFM table separator');
  check(!mdEntries.some((e) => e.msgid.includes('\r')), 'md: strips CR from CRLF spans');
  const mSaves = mdEntries.filter((e) => e.msgid.trim() === 'Save');
  check(mSaves.length === 2, 'md: 2 Save entries');
  setSegTranslation(mSaves[0], 'Guardar 1');
  setSegTranslation(mSaves[1], 'Guardar 2');
  const mdOut = reconstructMd(mdEntries, mdRaw);
  check(mdOut.includes('# Guardar 1') && mdOut.includes('\r\nGuardar 2\r\n'), 'md: repeated Save translated in order preserving CRLF');
  check(mdOut.includes('const keep = "untouched";'), 'md: fenced code block preserved untouched');
  const mdPrev = await buildPreviewDocument({ fileType: 'md', documentBlocks: mdEntries, state: { mdOriginalContent: mdRaw }, mode: 'target', theme: 'dark' });
  check(mdPrev.html.includes('Guardar 1') && mdPrev.html.includes('<table'), 'md: dark preview renders GFM table');
  await checkAlgolocBundle('md', 'torture.md', mdEntries, { mdOriginalContent: mdRaw });

  // JSON (nested + ICU + BOM)
  const jsonRaw = buildJsonTorture();
  const jsonEntries = parseJsonProject(jsonRaw);
  check(jsonEntries.length === 5, `json: flattened nested keys into 5 entries (got ${jsonEntries.length})`);
  const jSaves = jsonEntries.filter((e) => e.msgid === 'Save');
  check(jSaves.length === 2, 'json: nested identical Save entries');
  if (jSaves.length === 2) {
    setSegTranslation(jSaves[0], 'Guardar');
    setSegTranslation(jSaves[1], 'Ahorrar');
  }
  const jsonOut = reconstructJson(jsonEntries);
  const jsonObj = JSON.parse(jsonOut);
  check(jsonObj?.nav?.save === 'Guardar' && jsonObj?.toolbar?.save === 'Ahorrar', 'json: preserves nested object structure on export');
  check(jsonObj?.untouched === 'Keep 中文 🎉', 'json: untouched key preserves source text');
  const jsonPrev = await buildPreviewDocument({ fileType: 'json', documentBlocks: jsonEntries, state: {}, mode: 'target', theme: 'light' });
  check(jsonPrev.html.includes('Guardar'), 'json: preview renders');
  await checkAlgolocBundle('json', 'torture.json', jsonEntries);
  await checkAiAndMeta('json', jsonEntries, 'Hello {user}!');

  // ARB (full @key metadata preservation + BOM)
  const arbRaw = buildArbTorture();
  const arbEntries = parseArbContent(arbRaw);
  const aSaves = arbEntries.filter((e) => e.msgid === 'Save');
  setSegTranslation(aSaves[0], 'Guardar');
  setSegTranslation(aSaves[1], 'Ahorrar');
  const arbOut = reconstructArb(arbEntries);
  const arbObj = JSON.parse(arbOut);
  check(arbObj['@@locale'] === 'en', 'arb: @@locale preserved');
  check(arbObj['@welcomeUser']?.placeholders?.user?.example === 'Ada', 'arb: @key placeholders preserved');
  check(arbObj.saveBtn === 'Guardar' && arbObj.saveEnergy === 'Ahorrar', 'arb: repeated Save translated differently');
  await checkAlgolocBundle('arb', 'torture.arb', arbEntries);
  await checkAiAndMeta('arb', arbEntries, 'Hello {user}!');

  // .properties (BOM, CRLF, escaped backslashes, line continuations)
  const propRaw = buildPropertiesTorture();
  const propEntries = parsePropertiesContent(propRaw);
  check(Boolean(propEntries.find((e) => e.msgctxt === 'next.line')), 'properties: even trailing \\\\ does NOT eat next line');
  const pathEntry = propEntries.find((e) => e.msgctxt === 'path.example');
  check(pathEntry?.msgid === 'C:\\new\\dir', `properties: \\\\n unescapes to literal \\n (got ${JSON.stringify(pathEntry?.msgid)})`);
  const prSaves = propEntries.filter((e) => e.msgid === 'Save');
  setSegTranslation(prSaves[0], 'Guardar');
  setSegTranslation(prSaves[1], 'Ahorrar');
  const propOut = reconstructProperties(propEntries);
  const propRe = parsePropertiesContent(propOut);
  check(propRe.find((e) => e.msgctxt === 'path.example')?.msgid === 'C:\\new\\dir', 'properties: C:\\new\\dir round-trips cleanly');
  check(propRe.find((e) => e.msgctxt === 'btn.save')?.msgid === 'Guardar' && propRe.find((e) => e.msgctxt === 'energy.save')?.msgid === 'Ahorrar', 'properties: repeated Save translated differently');
  await checkAlgolocBundle('properties', 'torture.properties', propEntries);

  // RESX
  const resxRaw = buildResxTorture();
  const resxEntries = parseResxContent(resxRaw);
  check(resxEntries.length === 3, 'resx: skips binary data entry');
  const rxSaves = resxEntries.filter((e) => e.msgid === 'Save');
  setSegTranslation(rxSaves[0], 'Guardar');
  setSegTranslation(rxSaves[1], 'Ahorrar');
  const resxOut = reconstructResx(resxEntries);
  check(!hasXmlParseError(resxOut), 'resx: reconstructed XML well-formed');
  const resxRe = parseResxContent(resxOut);
  check(resxRe[0]?.msgid === 'Guardar' && resxRe[1]?.msgid === 'Ahorrar', 'resx: repeated Save translated differently');
  check(resxRe[2]?.msgid === 'A & B < C', 'resx: XML entities not double-escaped');
  await checkAlgolocBundle('resx', 'torture.resx', resxEntries);

  // WXL (v3 and v4)
  const wxlV3 = buildWxlTorture('http://schemas.microsoft.com/wix/2006/localization', 'fr-FR');
  const wxlEntries = parseWxlContent(wxlV3);
  const wSaves = wxlEntries.filter((e) => e.msgid === 'Save');
  setSegTranslation(wSaves[0], 'Guardar');
  setSegTranslation(wSaves[1], 'Ahorrar');
  const wxlOut = reconstructWxl(wxlEntries);
  check(!hasXmlParseError(wxlOut) && wxlOut.includes('Culture="fr-FR"'), 'wxl(v3): preserves Culture attribute');
  const wxlV4 = buildWxlTorture('http://wixtoolset.org/schemas/v4/wxl', 'de-DE');
  check(parseWxlContent(wxlV4).length === 3, 'wxl(v4): parses WiX v4 namespace');
  await checkAlgolocBundle('wxl', 'torture.wxl', wxlEntries);

  // Qt .ts
  const tsRaw = buildQtTsTorture();
  const tsEntries = parseQtTsContent(tsRaw);
  check(tsEntries[0]?.importFuzzy === true, 'ts: unfinished with draft text sets importFuzzy');
  const tSaves = tsEntries.filter((e) => e.msgid === 'Save');
  setSegTranslation(tSaves[0], 'Guardar');
  setSegTranslation(tSaves[1], 'Ahorrar');
  const tsOut = reconstructQtTs(tsEntries);
  check(!hasXmlParseError(tsOut) && tsOut.includes('language="es_ES"'), 'ts: preserves TS language attribute');
  check(tsOut.includes('<comment>Menu item</comment>'), 'ts: preserves <comment>');
  const tsRe = parseQtTsContent(tsOut);
  check(tsRe[0]?.msgstr === 'Guardar' && tsRe[1]?.msgstr === 'Ahorrar', 'ts: repeated Save translated differently');
  await checkAlgolocBundle('ts', 'torture.ts', tsEntries);

  // TXT
  const txtRaw = buildTxtTorture();
  const txtEntries = parseTxtContent(txtRaw);
  applySentenceSegmentation(txtEntries, { sourceLang: 'en', targetLang: 'es' });
  const txSaves = txtEntries.filter((e) => e.msgid === 'Save');
  setSegTranslation(txSaves[0], 'Guardar');
  setSegTranslation(txSaves[1], 'Ahorrar');
  const multiTxt = txtEntries.find((e) => e.sentenceSegments.length > 1);
  if (multiTxt) setSegTranslation(multiTxt, 'Primera frase.', 0);
  const priceTxt = txtEntries.find((e) => e.msgid.includes('$100'));
  if (priceTxt) setSegTranslation(priceTxt, 'Precio: $100 $&');
  const txtOut = reconstructTxt(txtEntries, txtRaw);
  check(txtOut.includes('  Guardar') && txtOut.includes('\r\nAhorrar\r\n'), 'txt: repeated Save translated in order keeping indentation');
  check(txtOut.includes('Primera frase. Second sentence.'), 'txt: partial multi-sentence preserved');
  check(txtOut.includes('Precio: $100 $&'), 'txt: literal $100 and $& preserved without JS replace corruption');
  const txtPrev = await buildPreviewDocument({ fileType: 'txt', documentBlocks: txtEntries, state: { txtOriginalContent: txtRaw }, mode: 'target', theme: 'light' });
  check(txtPrev.html.includes('Guardar'), 'txt: preview renders');
  await checkAlgolocBundle('txt', 'torture.txt', txtEntries, { txtOriginalContent: txtRaw });
}

console.log('\n═══ 6. Encoding, Empty, 1-Segment & Control Chars ═══');
{
  const ctrlXliff = `<?xml version="1.0" encoding="UTF-8"?><xliff version="1.2" xmlns="urn:oasis:names:tc:xliff:document:1.2"><file source-language="en" target-language="es" datatype="plaintext"><body><trans-unit id="1"><source>Hi</source><target/></trans-unit></body></file></xliff>`;
  const parsed = parseXliffContent(ctrlXliff);
  setSegTranslation(parsed.entries[0], 'Hola\u0000\u0007\u000B\u001F mundo');
  const out = reconstructXliff(parsed.entries, 'en', 'es');
  check(!hasXmlParseError(out), 'xml control chars: stripped so reconstructed XLIFF has zero parsererror');

  // Empty files do not crash
  check(parsePoContent('').length === 0, 'empty po returns []');
  check(parseTxtContent('').length === 0, 'empty txt returns []');
  check(parseCsvContent('').length === 0, 'empty csv returns []');
  check(parseMdContent('').length === 0, 'empty md returns []');
  check(parsePropertiesContent('').length === 0, 'empty properties returns []');
  check(parseXliffContent('<xliff xmlns="urn:oasis:names:tc:xliff:document:1.2"/>').entries.length === 0, 'empty xliff returns []');

  // 1-segment files
  const onePo = parsePoContent('msgid "One"\nmsgstr ""\n');
  check(onePo.length === 1 && reconstructPo(onePo).includes('msgid "One"'), '1-segment po round-trip');
  const oneJson = parseJsonProject('{"one":"One"}');
  check(oneJson.length === 1 && JSON.parse(reconstructJson(oneJson)).one === 'One', '1-segment json round-trip keeps source when untranslated');
}

console.log('\n═══ 7. Performance Sanity (500 segments) ═══');
{
  const t0 = performance.now();
  const po500 = parsePoContent(buildLargePo(500));
  applySentenceSegmentation(po500, { sourceLang: 'en', targetLang: 'es' });
  await buildPreviewDocument({ fileType: 'po', documentBlocks: po500, state: {}, mode: 'target', theme: 'light' });
  reconstructPo(po500);
  const poMs = Math.round(performance.now() - t0);
  check(poMs < 2000, `perf: 500-seg PO completed in ${poMs}ms (< 2000ms)`);

  const t1 = performance.now();
  const xl500 = parseXliffContent(buildLargeXliff(500));
  applySentenceSegmentation(xl500.entries, { sourceLang: 'en', targetLang: 'es' });
  await buildPreviewDocument({ fileType: 'xliff', documentBlocks: xl500.entries, state: {}, mode: 'target', theme: 'light' });
  reconstructXliff(xl500.entries, 'en', 'es');
  const xlMs = Math.round(performance.now() - t1);
  check(xlMs < 2000, `perf: 500-seg XLIFF completed in ${xlMs}ms (< 2000ms)`);

  const t2 = performance.now();
  const dx500 = await parseDocxContent(await buildLargeDocx(500));
  applySentenceSegmentation(dx500.entries, { sourceLang: 'en', targetLang: 'es' });
  await buildPreviewDocument({ fileType: 'docx', documentBlocks: dx500.entries, state: { docxOriginalXml: dx500.originalXml }, binaryZip: dx500.zip, mode: 'target', theme: 'light' });
  await reconstructDocx(dx500.entries, dx500.nodeMap, dx500.originalXml, dx500.zip, dx500.headerFooterData);
  const dxMs = Math.round(performance.now() - t2);
  check(dxMs < 2000, `perf: 500-seg DOCX completed in ${dxMs}ms (< 2000ms)`);
}

console.log(`\n${'─'.repeat(50)}`);
console.log(`28-format torture tests: ${passed}/${passed + failed} passed${failed ? `, ${failed} FAILED` : ''}`);
if (failed > 0) {
  process.exit(1);
}
