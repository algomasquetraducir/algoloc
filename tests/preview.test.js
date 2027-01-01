// tests/preview.test.js
// Security, non-mutation, format coverage, RTL, and shortcut tests for Live Preview.

import { JSDOM } from 'jsdom';
import JSZip from 'jszip';

const dom = new JSDOM('<!DOCTYPE html><html><body></body></html>');
globalThis.window = dom.window;
globalThis.document = dom.window.document;
globalThis.DOMParser = dom.window.DOMParser;
globalThis.XMLSerializer = dom.window.XMLSerializer;
globalThis.Node = dom.window.Node;
globalThis.Element = dom.window.Element;
globalThis.HTMLElement = dom.window.HTMLElement;
globalThis.localStorage = {
    _m: new Map(),
    getItem(k) { return this._m.get(k) ?? null; },
    setItem(k, v) { this._m.set(k, String(v)); },
    removeItem(k) { this._m.delete(k); }
};

const {
    PREVIEW_IFRAME_CSP,
    isRtlLanguage,
    sanitizeCssText,
    sanitizePreviewDom,
    renderSafeInlineSegment,
    wrapPreviewIframeDocument
} = await import('../src/core/preview/previewSanitize.js');
const {
    buildPreviewDocument,
    renderSegmentSpanHtml,
    getSegmentDisplayData
} = await import('../src/core/preview/previewFormatters.js');
const { parseHtmlProject, reconstructHtml } = await import('../src/core/parsers/html.js');
const { parseMdContent } = await import('../src/core/parsers/md.js');
const { parseDocxContent } = await import('../src/core/parsers/docx.js');
const { parsePptxContent } = await import('../src/core/parsers/pptx.js');
const { parseEpubContent } = await import('../src/core/parsers/epub.js');
const { parsePoContent } = await import('../src/core/parsers/po.js');
const { buildTutorialXlsxBytes } = await import('../src/core/startSampleContent.js');
const { readXlsxColumnGrid, entriesFromXlsxColumns, reconstructXlsx } = await import('../src/core/parsers/xlsx.js');
const { readOdsColumnGrid, entriesFromOdsColumns } = await import('../src/core/parsers/ods.js');
const { guessColumnRoles } = await import('../src/core/spreadsheetColumns.js');
const { parseDitaContent } = await import('../src/core/parsers/dita.js');
const { parseTxtContent } = await import('../src/core/parsers/txt.js');
const {
    defaultShortcutConfig,
    shortcutRegistry,
    detectShortcutConflicts
} = await import('../src/core/shortcutRegistry.js');

let passed = 0;
let failed = 0;

function assert(condition, message) {
    if (condition) {
        passed += 1;
        console.log(`  ✓ ${message}`);
    } else {
        failed += 1;
        console.log(`  ✗ ${message}`);
    }
}

console.log('\npreview — sanitizer & CSP security');
{
    assert(PREVIEW_IFRAME_CSP.includes("default-src 'none'"), 'iframe CSP uses default-src none');
    assert(!PREVIEW_IFRAME_CSP.includes('script-src'), 'iframe CSP does not allow scripts');

    const cleanedCss = sanitizeCssText(
        '@import url("https://evil.example/a.css"); body { color: #111; background: url(https://tracker.example/x.png); } .ok { background: url(data:image/png;base64,AAAA); }'
    );
    assert(!cleanedCss.includes('@import'), 'strips @import from CSS');
    assert(!cleanedCss.includes('https://'), 'strips remote url() from CSS');
    assert(cleanedCss.includes('color: #111'), 'keeps safe CSS rules');
    assert(cleanedCss.includes('data:image/png;base64,AAAA'), 'keeps safe data:image URL in CSS');

    const parser = new DOMParser();
    const doc = parser.parseFromString(`
        <html>
          <head>
            <link rel="stylesheet" href="https://evil.example/style.css">
            <meta http-equiv="refresh" content="0;url=https://evil.example">
            <script>window.__xss = 1;</script>
          </head>
          <body onload="alert(1)">
            <h1 onclick="evil()">Title</h1>
            <a href="javascript:alert(2)" target="_blank">Bad Link</a>
            <a href="https://example.org/docs">Safe Link</a>
            <iframe src="https://evil.example"></iframe>
            <form action="https://evil.example"><input name="pw"></form>
            <img src="https://tracker.example/pixel.png" alt="Hero diagram">
            <img src="images/local.png" alt="Local photo">
            <img src="data:image/png;base64,iVBORw0KGgo=" alt="Embedded">
          </body>
        </html>
    `, 'text/html');

    sanitizePreviewDom(doc);
    assert(doc.querySelectorAll('script, iframe, form, link[rel="stylesheet"], meta[http-equiv="refresh"]').length === 0, 'strips script, iframe, form, external stylesheet, meta refresh');
    assert(!doc.body.hasAttribute('onload'), 'strips body onload');
    assert(!doc.querySelector('h1').hasAttribute('onclick'), 'strips element onclick');
    assert(!doc.querySelector('a').hasAttribute('href'), 'neutralizes anchor href navigation');
    assert(!doc.body.innerHTML.includes('javascript:'), 'removes javascript: scheme');
    assert(doc.querySelectorAll('img').length === 1, 'keeps only safe embedded data:image img');
    const placeholders = doc.querySelectorAll('.al-img-placeholder');
    assert(placeholders.length === 2, 'replaces blocked remote and missing relative images with placeholders');
    assert(placeholders[0].textContent.includes('Hero diagram'), 'placeholder shows alt text for blocked image');
    assert(placeholders[1].textContent.includes('Local photo'), 'placeholder shows alt text for missing local image');

    const inlineOut = renderSafeInlineSegment('Hello <b>world</b> <script>bad()</script> \u27e6LVTAG:1\u27e7', { allowHtml: true });
    assert(inlineOut.includes('<b>world</b>'), 'preserves safe inline bold tag');
    assert(!inlineOut.includes('<script') && !inlineOut.includes('bad()'), 'strips script tag from inline segment');
    assert(!inlineOut.includes('LVTAG'), 'strips stray internal LVTAG marker');

    const wrapped = wrapPreviewIframeDocument({ bodyHtml: '<p>Hi</p>', lang: 'ar', dir: 'rtl', paperSurface: true, theme: 'dark' });
    assert(wrapped.includes(`content="${PREVIEW_IFRAME_CSP}"`), 'wrapped doc embeds strict CSP meta');
    assert(wrapped.includes('dir="rtl"') && wrapped.includes('lang="ar"'), 'wrapped doc sets rtl dir and lang');
    assert(wrapped.includes('al-surface-paper') && wrapped.includes('al-theme-dark'), 'wrapped doc applies paper surface and dark desk classes');
    assert(isRtlLanguage('ar-SA') && isRtlLanguage('he') && isRtlLanguage('fa') && !isRtlLanguage('es-ES'), 'RTL language detection');
}

console.log('\npreview — HTML non-mutation, alt linking, and untranslated fallback');
{
    const rawHtml = `<!DOCTYPE html>
<html>
<head><title>Tour</title><style>.hero { color: #6e4a86; }</style></head>
<body>
  <h1 class="hero">Welcome</h1>
  <p>First sentence. Second sentence.</p>
  <img src="missing-shot.png" alt="Editor screenshot">
</body>
</html>`;
    const parsed = parseHtmlProject(rawHtml);
    const originalDocOuter = parsed.doc.documentElement.outerHTML;

    // Translate heading + alt, leave paragraph untranslated.
    parsed.entries[0].sentenceSegments[0].translation = 'Bienvenido';
    const altEntry = parsed.entries.find((e) => e.msgid === 'Editor screenshot');
    assert(Boolean(altEntry), 'parsed HTML includes img @alt entry');
    altEntry.sentenceSegments[0].translation = 'Captura del editor';

    const preview = await buildPreviewDocument({
        fileType: 'html',
        documentBlocks: parsed.entries,
        state: { currentRawHtml: rawHtml, htmlDoc: parsed.doc, htmlNodeMap: parsed.htmlNodeMap },
        mode: 'target',
        theme: 'light',
        sourceLang: 'en',
        targetLang: 'es'
    });

    assert(preview.html.includes('Bienvenido'), 'HTML preview shows translated heading');
    assert(preview.html.includes('data-al-block="0" data-al-seg="0"'), 'HTML preview wraps anchored sentence span');
    assert(preview.html.includes('is-untranslated'), 'HTML preview dims untranslated fallback text');
    assert(preview.html.includes('Captura del editor') && preview.html.includes('data-al-alt-block='), 'HTML preview links translated img @alt placeholder');
    assert(preview.html.includes('.hero { color: #6e4a86; }'), 'HTML preview preserves sanitized inline CSS');
    assert(parsed.doc.documentElement.outerHTML === originalDocOuter, 'HTML preview NEVER mutates live export htmlDoc');

    // Confirm export reconstruction still works cleanly from untouched htmlDoc.
    const exported = reconstructHtml(parsed.entries, parsed.htmlNodeMap, parsed.doc);
    assert(exported && exported.includes('Bienvenido') && exported.includes('Captura del editor'), 'export reconstructHtml works after preview');
}

console.log('\npreview — Markdown GFM preview');
{
    const mdRaw = '# Guide\n\nHello **world** and `code`.\n\n- One\n- Two\n\n| A | B |\n| --- | --- |\n| 1 | 2 |\n';
    const entries = parseMdContent(mdRaw);
    entries[0].sentenceSegments[0].translation = 'Guía';

    const preview = await buildPreviewDocument({
        fileType: 'md',
        documentBlocks: entries,
        state: { mdOriginalContent: mdRaw },
        mode: 'target',
        theme: 'dark'
    });
    assert(preview.html.includes('<h1>') && preview.html.includes('Guía'), 'MD preview renders heading with translation');
    assert(preview.html.includes('<ul>') && preview.html.includes('<li>'), 'MD preview renders list items');
    assert(preview.html.includes('<table>') && preview.html.includes('<th>'), 'MD preview renders GFM table');
    assert(preview.html.includes('<code>code</code>'), 'MD preview preserves inline code');
    assert(!preview.paperSurface, 'MD preview uses theme-aware surface');
}

console.log('\npreview — DOCX ZIP preview (headings, inline tags, tables)');
{
    const zip = new JSZip();
    const docXml = `<?xml version="1.0" encoding="UTF-8"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    <w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Brief</w:t></w:r></w:p>
    <w:p><w:r><w:rPr><w:b/></w:rPr><w:t>Important</w:t></w:r><w:r><w:t xml:space="preserve"> note</w:t></w:r></w:p>
    <w:tbl><w:tr><w:tc><w:p><w:r><w:t>Cell text</w:t></w:r></w:p></w:tc></w:tr></w:tbl>
  </w:body>
</w:document>`;
    zip.file('word/document.xml', docXml);
    const ab = await zip.generateAsync({ type: 'arraybuffer' });
    const parsed = await parseDocxContent(ab);
    parsed.entries[0].sentenceSegments[0].translation = 'Resumen';

    const preview = await buildPreviewDocument({
        fileType: 'docx',
        documentBlocks: parsed.entries,
        state: { docxOriginalXml: parsed.originalXml, docxHeaderFooterData: {} },
        binaryZip: parsed.zip,
        mode: 'target'
    });
    assert(preview.paperSurface === true, 'DOCX preview uses light paper surface');
    assert(preview.html.includes('<h1>') && preview.html.includes('Resumen'), 'DOCX preview renders Heading1 translation');
    assert(preview.html.includes('<b>Important</b>'), 'DOCX preview renders inline bold tag');
    assert(preview.html.includes('<table>') && preview.html.includes('Cell text'), 'DOCX preview renders table cells');
}

console.log('\npreview — PPTX multi-slide + speaker notes');
{
    const zip = new JSZip();
    zip.file('ppt/presentation.xml', `<?xml version="1.0" encoding="UTF-8"?>
<p:presentation xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <p:sldIdLst>
    <p:sldId id="256" r:id="rId1"/>
    <p:sldId id="257" r:id="rId2"/>
  </p:sldIdLst>
</p:presentation>`);
    zip.file('ppt/_rels/presentation.xml.rels', `<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide1.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide2.xml"/>
</Relationships>`);
    zip.file('ppt/slides/slide1.xml', `<?xml version="1.0" encoding="UTF-8"?>
<p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">
  <p:cSld><p:spTree><p:sp><p:txBody><a:p><a:r><a:t>Slide One Title</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld>
</p:sld>`);
    zip.file('ppt/slides/_rels/slide1.xml.rels', `<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rIdN" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/notesSlide" Target="../notesSlides/notesSlide1.xml"/>
</Relationships>`);
    zip.file('ppt/notesSlides/notesSlide1.xml', `<?xml version="1.0" encoding="UTF-8"?>
<p:notes xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">
  <p:cSld><p:spTree><p:sp><p:txBody><a:p><a:r><a:t>Presenter reminder</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld>
</p:notes>`);
    zip.file('ppt/slides/slide2.xml', `<?xml version="1.0" encoding="UTF-8"?>
<p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">
  <p:cSld><p:spTree><p:sp><p:txBody><a:p><a:r><a:t>Slide Two Body</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld>
</p:sld>`);
    const ab = await zip.generateAsync({ type: 'arraybuffer' });
    const parsed = await parsePptxContent(ab);
    parsed.entries[0].sentenceSegments[0].translation = 'Título Uno';

    const preview1 = await buildPreviewDocument({
        fileType: 'pptx',
        documentBlocks: parsed.entries,
        state: {},
        binaryZip: parsed.zip,
        mode: 'target',
        sectionId: 'slide-1'
    });
    assert(preview1.sections.length === 2, 'PPTX preview exposes 2 slide sections');
    assert(preview1.html.includes('Título Uno'), 'PPTX slide 1 renders translated title');
    assert(preview1.html.includes('Presenter reminder'), 'PPTX slide 1 renders speaker notes');

    const preview2 = await buildPreviewDocument({
        fileType: 'pptx',
        documentBlocks: parsed.entries,
        state: {},
        binaryZip: parsed.zip,
        mode: 'target',
        sectionId: 'slide-2'
    });
    assert(preview2.html.includes('Slide Two Body') && !preview2.html.includes('Título Uno'), 'PPTX slide 2 isolates its own content');
}

console.log('\npreview — EPUB multi-chapter + inlined CSS');
{
    const zip = new JSZip();
    zip.file('OEBPS/style.css', 'p.lead { font-size: 18px; }');
    zip.file('OEBPS/ch1.xhtml', '<html><head><link rel="stylesheet" href="style.css"></head><body><p class="lead">Chapter one text.</p></body></html>');
    zip.file('OEBPS/ch2.xhtml', '<html><body><p>Chapter two text.</p></body></html>');
    const ab = await zip.generateAsync({ type: 'arraybuffer' });
    const parsed = await parseEpubContent(ab);
    parsed.entries[0].sentenceSegments[0].translation = 'Texto del capítulo uno.';

    const preview = await buildPreviewDocument({
        fileType: 'epub',
        documentBlocks: parsed.entries,
        state: { epubFiles: parsed.files, epubXhtmlMap: parsed.xhtmlMap },
        binaryZip: parsed.zip,
        mode: 'target',
        sectionId: 'OEBPS/ch1.xhtml'
    });
    assert(preview.sections.length === 2, 'EPUB preview exposes 2 chapters');
    assert(preview.html.includes('Texto del capítulo uno.'), 'EPUB chapter 1 shows translation');
    assert(preview.html.includes('font-size: 18px'), 'EPUB preview inlines sanitized chapter CSS');
}

console.log('\npreview — CSV grid, DITA, TXT, and PO Reading pass');
{
    const csvState = {
        spreadsheetGrid: {
            rows: [['Key', 'Source', 'Target'], ['k1', 'Hello', '']],
            sourceCol: 1,
            targetCol: 2,
            headerRow: true
        }
    };
    const csvEntries = [{ msgid: 'Hello', sentenceSegments: [{ original: 'Hello', translation: 'Hola' }] }];
    const csvPreview = await buildPreviewDocument({
        fileType: 'csv',
        documentBlocks: csvEntries,
        state: csvState,
        mode: 'target'
    });
    assert(csvPreview.html.includes('al-sheet-table') && csvPreview.html.includes('Hola'), 'CSV grid preview renders translated target cell');

    const ditaEntries = parseDitaContent('<topic><title>Setup</title><note>Offline only.</note><p>Ready.</p></topic>');
    const ditaPreview = await buildPreviewDocument({ fileType: 'dita', documentBlocks: ditaEntries, state: {}, mode: 'source' });
    assert(ditaPreview.html.includes('<h1>') && ditaPreview.html.includes('al-dita-note'), 'DITA preview renders title and note blocks');

    const txtRaw = 'Line one\n\nLine two';
    const txtEntries = parseTxtContent(txtRaw);
    const txtPreview = await buildPreviewDocument({ fileType: 'txt', documentBlocks: txtEntries, state: { txtOriginalContent: txtRaw }, mode: 'source' });
    assert(txtPreview.html.includes('al-txt-blank') && txtPreview.html.includes('Line two'), 'TXT preview preserves blank line spacing');

    const poEntries = parsePoContent('#: app.js:1\nmsgid "Save"\nmsgstr "Guardar"\n\n#: app.js:2\nmsgid "Hello <b>{name}</b><script>x()</script>"\nmsgstr ""\n');
    const poPreview = await buildPreviewDocument({ fileType: 'po', documentBlocks: poEntries, state: { currentFileName: 'ui.po' }, mode: 'target' });
    assert(poPreview.html.includes('al-reading-wrap') && poPreview.html.includes('Guardar'), 'PO Reading pass renders clean flowing text');
    assert(poPreview.html.includes('<b>{name}</b>') && !poPreview.html.includes('<script'), 'PO Reading pass renders safe bold tags and strips scripts');
    assert(poPreview.html.includes('is-untranslated'), 'PO Reading pass shows untranslated string dimmed');

    const disp = getSegmentDisplayData({ sentenceSegments: [{ original: 'Source', translation: '' }] }, 0, 'target');
    assert(disp.text === 'Source' && disp.untranslated === true, 'getSegmentDisplayData falls back to source when empty');

    const span = renderSegmentSpanHtml({
        sentenceSegments: [
            { original: 'First.', translation: 'Primero.' },
            { original: 'Hi', translation: 'Hola' }
        ]
    }, 2, 1, 'target', 'html');
    assert(span.includes('data-al-block="2" data-al-seg="1"') && span.includes('Hola'), 'renderSegmentSpanHtml emits exact block/seg anchors');
}

console.log('\npreview — column-mode XLSX real worksheet grid + fallback + round-trip');
{
    const bytes = await buildTutorialXlsxBytes();
    const grid = await readXlsxColumnGrid(bytes);
    const roles = guessColumnRoles(grid.previewRows);
    const entries = entriesFromXlsxColumns(grid.sheets, roles);
    entries[0].sentenceSegments[0].translation = 'Iniciar misión';
    entries[2].sentenceSegments[0].translation = 'Tráeme {gold} de oro, {hero}.';
    entries[3].sentenceSegments[0].translation = 'Esta <b>Espada Solar</b> brilla.';

    const targetPrev = await buildPreviewDocument({
        fileType: 'xlsx',
        documentBlocks: entries,
        state: { xlsxOriginalXml: grid.originalXml },
        binaryZip: grid.zip,
        mode: 'target',
        theme: 'light'
    });
    assert(targetPrev.html.includes('String ID') && targetPrev.html.includes('Line limit'), 'XLSX column-mode preview shows real worksheet headers');
    assert(targetPrev.html.includes('>A<span') && targetPrev.html.includes('>I<span'), 'XLSX column-mode preview renders real columns A-I');
    assert(!targetPrev.html.includes('GameUI!C2'), 'XLSX column-mode preview does not show synthetic GameUI!C2 cells');
    assert(targetPrev.html.includes('Iniciar misión'), 'XLSX column-mode preview renders live target translation');
    assert(targetPrev.html.includes('<b>Sun Sword</b>') || targetPrev.html.includes('<b>Espada Solar</b>'), 'XLSX column-mode preview renders bold Office tag');
    assert(targetPrev.html.includes('{gold}') && targetPrev.html.includes('{hero}'), 'XLSX column-mode preview preserves placeholder text');

    const parsedTarget = new DOMParser().parseFromString(targetPrev.html, 'text/html');
    const row2Cells = parsedTarget.querySelectorAll('tbody tr:nth-child(2) td');
    assert(row2Cells.length >= 7, 'XLSX target row 2 has >= 7 real columns');
    assert(row2Cells[6]?.querySelector('[data-al-block="0"][data-al-seg="0"]') !== null, 'XLSX target mode anchors live span in column G');

    const sourcePrev = await buildPreviewDocument({
        fileType: 'xlsx',
        documentBlocks: entries,
        state: { xlsxOriginalXml: grid.originalXml },
        binaryZip: grid.zip,
        mode: 'source',
        theme: 'light'
    });
    const parsedSource = new DOMParser().parseFromString(sourcePrev.html, 'text/html');
    const srcRow2Cells = parsedSource.querySelectorAll('tbody tr:nth-child(2) td');
    assert(srcRow2Cells[2]?.querySelector('[data-al-block="0"][data-al-seg="0"]') !== null, 'XLSX source mode anchors live span in column C');

    // Fallback without binaryZip uses clean semantic headers + bare C2 (no fake A/B or GameUI! prefix)
    const fallbackPrev = await buildPreviewDocument({
        fileType: 'xlsx',
        documentBlocks: entries,
        state: {},
        binaryZip: null,
        mode: 'target',
        labels: { cell: 'Cell', source: 'Source', target: 'Target' }
    });
    assert(fallbackPrev.html.includes('>Cell<span') && fallbackPrev.html.includes('>Target<span'), 'XLSX fallback uses semantic Cell/Target headers');
    assert(!fallbackPrev.html.includes('<th class="al-row-head">'), 'XLSX fallback omits fake Excel row numbers');
    assert(!fallbackPrev.html.includes('GameUI!C2') && fallbackPrev.html.includes('>C2</td>'), 'XLSX fallback strips GameUI! prefix to bare C2');

    assert(parsedTarget.querySelectorAll('thead th.al-col-text').length === 2, 'XLSX preview marks Source and Target columns as wide text columns');
    assert(parsedTarget.querySelectorAll('thead th [data-al-resize-col]').length === 9, 'XLSX preview renders column resize handles');

    // Large CSV windowing (> 200 rows) keeps header pinned and centers around activeBlockIndex
    const bigCsvRows = [['ID', 'Source', 'Target']];
    const bigCsvBlocks = [];
    for (let r = 1; r <= 260; r++) {
        bigCsvRows.push([`k${r}`, `Source ${r}`, '']);
        bigCsvBlocks.push({
            msgid: `Source ${r}`,
            msgstr: r === 230 ? 'Objetivo 230' : '',
            isHeader: false,
            sentenceSegments: [{ original: `Source ${r}`, translation: r === 230 ? 'Objetivo 230' : '', isTranslated: r === 230 }]
        });
    }
    const bigCsvPrev = await buildPreviewDocument({
        fileType: 'csv',
        documentBlocks: bigCsvBlocks,
        state: { spreadsheetGrid: { rows: bigCsvRows, headerRow: true, sourceCol: 1, targetCol: 2, contextCol: -1, maxCharsCol: -1, maxLinesCol: -1 } },
        mode: 'target',
        activeBlockIndex: 229
    });
    const parsedBigCsv = new DOMParser().parseFromString(bigCsvPrev.html, 'text/html');
    assert(parsedBigCsv.querySelectorAll('tbody tr').length === 200, 'Large CSV preview caps rendered rows to 200');
    assert(parsedBigCsv.querySelector('tbody tr:first-child td:first-of-type')?.textContent === 'ID', 'Large CSV preview pins header row');
    assert(parsedBigCsv.querySelector('[data-al-block="229"]') !== null, 'Large CSV preview windows around active block 229 (row 230)');
    const bigCsvNote = parsedBigCsv.querySelector('.al-sheet-window-note');
    const bigCsvWrap = parsedBigCsv.querySelector('.al-sheet-wrap');
    assert(bigCsvNote !== null, 'Large CSV preview displays window note');
    assert(
        Boolean(bigCsvNote && bigCsvWrap && (bigCsvNote.compareDocumentPosition(bigCsvWrap) & Node.DOCUMENT_POSITION_FOLLOWING)),
        'Large CSV window note renders above table wrapper'
    );

    // Large column-mode XLSX windowing (> 200 rows)
    const bigXZip = new JSZip();
    const bigShared = ['Key', 'Source', 'Target'];
    const bigRowsXml = [`<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="s"><v>2</v></c></row>`];
    for (let r = 2; r <= 250; r++) {
        bigShared.push(`k_${r}`, `Text ${r}`);
        const kIdx = bigShared.length - 2;
        const sIdx = bigShared.length - 1;
        bigRowsXml.push(`<row r="${r}"><c r="A${r}" t="s"><v>${kIdx}</v></c><c r="B${r}" t="s"><v>${sIdx}</v></c></row>`);
    }
    bigXZip.file('xl/workbook.xml', `<?xml version="1.0" encoding="UTF-8"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Big" sheetId="1" r:id="rId1"/></sheets></workbook>`);
    bigXZip.file('xl/_rels/workbook.xml.rels', `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`);
    bigXZip.file('xl/sharedStrings.xml', `<?xml version="1.0" encoding="UTF-8"?><sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">${bigShared.map((t) => `<si><t>${t}</t></si>`).join('')}</sst>`);
    bigXZip.file('xl/worksheets/sheet1.xml', `<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${bigRowsXml.join('')}</sheetData></worksheet>`);
    const bigXGrid = await readXlsxColumnGrid(await bigXZip.generateAsync({ type: 'arraybuffer' }));
    const bigXEntries = entriesFromXlsxColumns(bigXGrid.sheets, guessColumnRoles(bigXGrid.previewRows));
    const bigXPrev = await buildPreviewDocument({
        fileType: 'xlsx',
        documentBlocks: bigXEntries,
        state: { xlsxOriginalXml: bigXGrid.originalXml },
        binaryZip: bigXGrid.zip,
        mode: 'target',
        activeBlockIndex: 230
    });
    const parsedBigX = new DOMParser().parseFromString(bigXPrev.html, 'text/html');
    assert(parsedBigX.querySelectorAll('tbody tr').length === 200, 'Large XLSX preview caps rendered rows to 200');
    assert(parsedBigX.querySelector('tbody tr:first-child td:first-of-type')?.textContent === 'Key', 'Large XLSX preview pins header row');
    assert(parsedBigX.querySelector('[data-al-block="230"]') !== null, 'Large XLSX preview windows around active block 230');
    const bigXNote = parsedBigX.querySelector('.al-sheet-window-note');
    const bigXWrap = parsedBigX.querySelector('.al-sheet-wrap');
    assert(bigXNote !== null, 'Large XLSX preview displays window note');
    assert(
        Boolean(bigXNote && bigXWrap && (bigXNote.compareDocumentPosition(bigXWrap) & Node.DOCUMENT_POSITION_FOLLOWING)),
        'Large XLSX window note renders above table wrapper'
    );
    assert(parsedBigX.querySelectorAll('.al-col-resizer').length > 0, 'Large XLSX preview keeps column resizer handles');
    assert(
        /\.al-sheet-table\s+th\.al-col-head:last-child\s+\.al-col-resizer\s*\{[^}]*right:\s*0;/.test(bigXPrev.html),
        'Last column resizer sits flush inside table edge to avoid phantom scrollbar'
    );

    // Round-trip export preserves {gold}, <color=#ff0000>, and <b>Espada Solar</b>
    entries[2].sentenceSegments[0].translation = 'Tráeme {gold} <color=#ff0000>oro</color>, {hero}.';
    const exportedBlob = await reconstructXlsx(entries, grid.originalXml, grid.zip);
    const reRead = await readXlsxColumnGrid(await exportedBlob.arrayBuffer());
    const reEntries = entriesFromXlsxColumns(reRead.sheets, guessColumnRoles(reRead.previewRows));
    assert(reEntries[2].msgstr === 'Tráeme {gold} <color=#ff0000>oro</color>, {hero}.', 'reconstructXlsx round-trips {gold}, <color=...>, and {hero}');
    assert(reEntries[3].msgstr === 'Esta <b>Espada Solar</b> brilla.', 'reconstructXlsx round-trips <b> Office formatting tag');
}

console.log('\npreview — column-mode ODS real worksheet grid (skips 1024 repeated blank cols)');
{
    const odsZip = new JSZip();
    const odsXml = `<?xml version="1.0" encoding="UTF-8"?>
<office:document-content xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0">
  <office:body><office:spreadsheet>
    <table:table table:name="Dialogue">
      <table:table-row>
        <table:table-cell office:value-type="string"><text:p>Key</text:p></table:table-cell>
        <table:table-cell office:value-type="string"><text:p>Source</text:p></table:table-cell>
        <table:table-cell office:value-type="string"><text:p>Target</text:p></table:table-cell>
        <table:table-cell table:number-columns-repeated="1024"/>
      </table:table-row>
      <table:table-row>
        <table:table-cell office:value-type="string"><text:p>greet</text:p></table:table-cell>
        <table:table-cell office:value-type="string"><text:p>Hello &lt;b&gt;{hero}&lt;/b&gt;</text:p></table:table-cell>
        <table:table-cell office:value-type="string"/>
        <table:table-cell table:number-columns-repeated="1024"/>
      </table:table-row>
    </table:table>
  </office:spreadsheet></office:body>
</office:document-content>`;
    odsZip.file('content.xml', odsXml);
    const odsGrid = await readOdsColumnGrid(await odsZip.generateAsync({ type: 'arraybuffer' }));
    const odsEntries = entriesFromOdsColumns(odsGrid.sheets, guessColumnRoles(odsGrid.previewRows));
    odsEntries[0].sentenceSegments[0].translation = 'Hola <b>{hero}</b>';
    const odsPrev = await buildPreviewDocument({
        fileType: 'ods',
        documentBlocks: odsEntries,
        state: { odsOriginalXml: odsGrid.originalXml },
        binaryZip: odsGrid.zip,
        mode: 'target'
    });
    const parsedOds = new DOMParser().parseFromString(odsPrev.html, 'text/html');
    assert(parsedOds.querySelectorAll('thead th.al-col-head').length === 3, 'ODS preview caps trailing repeated blank cells to 3 real columns');
    assert(odsPrev.html.includes('<b>{hero}</b>'), 'ODS preview renders bold formatting with {hero}');
    assert(parsedOds.querySelector('tbody tr:nth-child(2) td:nth-child(4) [data-al-block="0"]') !== null, 'ODS target mode anchors live span in column C');
}

console.log('\npreview — v2.9.0 quiet wide-spreadsheet column hiding & hidden sheets');
{
    const fs = await import('node:fs');
    const sanitizeSrc = fs.readFileSync(new URL('../src/core/preview/previewSanitize.js', import.meta.url), 'utf8');
    assert(sanitizeSrc.includes('@media (hover: none)'), 'previewSanitize.js keeps column hide buttons accessible on touchscreens');
    assert(sanitizeSrc.includes('.is-last-visible-col .al-col-resizer'), 'previewSanitize.js preserves flush 6px resizer on last visible column');

    const xlsxZip = new JSZip();
    xlsxZip.file('xl/workbook.xml', `<?xml version="1.0" encoding="UTF-8"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets>
    <sheet name="Main" sheetId="1" r:id="rId1"/>
    <sheet name="Scratch" sheetId="2" state="hidden" r:id="rId2"/>
  </sheets>
</workbook>`);
    xlsxZip.file('xl/_rels/workbook.xml.rels', `<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet2.xml"/>
</Relationships>`);
    xlsxZip.file('xl/worksheets/sheet1.xml', `<?xml version="1.0" encoding="UTF-8"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <cols><col min="4" max="4" hidden="1"/></cols>
  <sheetData>
    <row r="1">
      <c r="A1" t="inlineStr"><is><t>Key</t></is></c>
      <c r="B1" t="inlineStr"><is><t>Source</t></is></c>
      <c r="C1" t="inlineStr"><is><t>Target</t></is></c>
      <c r="D1" t="inlineStr"><is><t>Notes</t></is></c>
    </row>
    <row r="2">
      <c r="A2" t="inlineStr"><is><t>k1</t></is></c>
      <c r="B2" t="inlineStr"><is><t>Play</t></is></c>
      <c r="C2" t="inlineStr"><is><t>Jugar</t></is></c>
      <c r="D2" t="inlineStr"><is><t>Hidden col</t></is></c>
    </row>
  </sheetData>
</worksheet>`);
    xlsxZip.file('xl/worksheets/sheet2.xml', `<?xml version="1.0" encoding="UTF-8"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <sheetData>
    <row r="1"><c r="B1" t="inlineStr"><is><t>Source</t></is></c><c r="C1" t="inlineStr"><is><t>Target</t></is></c></row>
    <row r="2"><c r="B2" t="inlineStr"><is><t>Old</t></is></c><c r="C2" t="inlineStr"><is><t>Viejo</t></is></c></row>
  </sheetData>
</worksheet>`);

    const wideGrid = await readXlsxColumnGrid(await xlsxZip.generateAsync({ type: 'arraybuffer' }));
    const wideEntries = entriesFromXlsxColumns(wideGrid.sheets, {
        sourceCol: 1,
        targetCol: 2,
        headerRow: true,
        includeHiddenSheets: true
    });
    const prevSeeded = await buildPreviewDocument({
        fileType: 'xlsx',
        documentBlocks: wideEntries,
        state: { xlsxOriginalXml: '' },
        binaryZip: wideGrid.zip,
        mode: 'target',
        labels: { hiddenSheet: 'hidden', showAllCols: 'Show all columns' }
    });
    const docSeeded = new DOMParser().parseFromString(prevSeeded.html, 'text/html');
    assert(prevSeeded.sections[1]?.label === 'Scratch (hidden)', 'hidden sheet gets subtle (hidden) label in Preview section picker');
    const keyHideBtn = docSeeded.querySelector('th[data-al-col="0"] .al-col-hide-btn');
    assert(keyHideBtn !== null, 'non-protected Key column has hide button');
    assert(keyHideBtn?.querySelector('svg') !== null && Boolean(keyHideBtn?.getAttribute('data-al-tip')), 'hide button renders eye-off SVG icon with data-al-tip tooltip');
    assert(!keyHideBtn?.textContent?.includes('×'), 'hide button no longer uses × glyph');
    assert(docSeeded.querySelector('th[data-al-col="1"] .al-col-hide-btn') === null, 'protected Source column has no hide button');
    assert(docSeeded.querySelector('th[data-al-col="2"] .al-col-hide-btn') === null, 'protected Target column has no hide button');
    assert(docSeeded.querySelector('th[data-al-col="3"]')?.classList.contains('is-col-hidden') === true, 'XLSX XML hidden column auto-hides at render time');
    assert(docSeeded.querySelector('th[data-al-col="2"]')?.classList.contains('is-last-visible-col') === true, 'last visible column gets .is-last-visible-col when trailing col is hidden');
    assert(docSeeded.querySelector('[data-al-show-all-cols]') === null, 'restore button moved out of iframe into preview toolbar');
    assert(docSeeded.querySelector('[data-al-sheet-strip]')?.classList.contains('is-hidden') === true, 'status strip stays hidden without window note');

    // Attempt to hide protected Target col 2 via hiddenCols: must remain visible
    const prevClean = await buildPreviewDocument({
        fileType: 'xlsx',
        documentBlocks: wideEntries,
        state: { xlsxOriginalXml: '' },
        binaryZip: wideGrid.zip,
        mode: 'target',
        hiddenCols: new Set([2]),
        hiddenColsTouched: true,
        labels: { hiddenSheet: 'hidden', showAllCols: 'Show all columns' }
    });
    const docClean = new DOMParser().parseFromString(prevClean.html, 'text/html');
    assert(!docClean.querySelector('th[data-al-col="2"]')?.classList.contains('is-col-hidden'), 'protected Target column cannot be hidden');
    assert(docClean.querySelector('[data-al-sheet-strip]')?.classList.contains('is-hidden') === true, 'status strip hidden when neither window note nor hidden columns exist');

    // Sticky column headers CSS and wide-sheet (> 10 cols) auto-hiding of unmapped columns
    assert(sanitizeSrc.includes('.al-sheet-layout') && sanitizeSrc.includes('position: sticky'), 'previewSanitize.js pins spreadsheet headers inside .al-sheet-layout');
    const col14Zip = new JSZip();
    col14Zip.file('xl/workbook.xml', `<?xml version="1.0" encoding="UTF-8"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets><sheet name="Wide" sheetId="1" r:id="rId1"/></sheets>
</workbook>`);
    col14Zip.file('xl/_rels/workbook.xml.rels', `<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
</Relationships>`);
    const colLetter = (n) => String.fromCharCode(65 + n);
    const hdr14 = Array.from({ length: 14 }, (_, i) => {
        const names = { 0: 'ID', 2: 'English', 6: 'Spanish', 9: 'Notes', 10: 'Max chars' };
        return `<c r="${colLetter(i)}1" t="inlineStr"><is><t>${names[i] || `Unused${i}`}</t></is></c>`;
    }).join('');
    const row14 = Array.from({ length: 14 }, (_, i) => {
        const vals = { 0: 'k1', 2: 'Start', 6: 'Empezar', 9: 'Btn', 10: '16' };
        return `<c r="${colLetter(i)}2" t="inlineStr"><is><t>${vals[i] || `x${i}`}</t></is></c>`;
    }).join('');
    col14Zip.file('xl/worksheets/sheet1.xml', `<?xml version="1.0" encoding="UTF-8"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="1">${hdr14}</row><row r="2">${row14}</row></sheetData></worksheet>`);

    const wide14Grid = await readXlsxColumnGrid(await col14Zip.generateAsync({ type: 'arraybuffer' }));
    const wide14Entries = entriesFromXlsxColumns(wide14Grid.sheets, {
        keyCol: 0, sourceCol: 2, targetCol: 6, contextCol: 9, maxCharsCol: 10, headerRow: true
    });
    const wide14Auto = await buildPreviewDocument({
        fileType: 'xlsx',
        documentBlocks: wide14Entries,
        state: { xlsxOriginalXml: '' },
        binaryZip: wide14Grid.zip,
        mode: 'target'
    });
    const docWide14 = new DOMParser().parseFromString(wide14Auto.html, 'text/html');
    for (const kept of [0, 2, 6, 9, 10]) {
        assert(!docWide14.querySelector(`th[data-al-col="${kept}"]`)?.classList.contains('is-col-hidden'), `wide 14-col sheet keeps mapped col ${kept} visible`);
    }
    assert(docWide14.querySelector('th[data-al-col="1"]')?.classList.contains('is-col-hidden') === true, 'wide 14-col sheet auto-hides unmapped col 1');
    assert(docWide14.querySelector('th[data-al-col="13"]')?.classList.contains('is-col-hidden') === true, 'wide 14-col sheet auto-hides unmapped col 13');
    assert(docWide14.querySelectorAll('thead th.al-col-head.is-col-hidden').length === 9, 'wide 14-col sheet auto-hides all 9 unmapped columns');

    const wide14Shown = await buildPreviewDocument({
        fileType: 'xlsx',
        documentBlocks: wide14Entries,
        state: { xlsxOriginalXml: '' },
        binaryZip: wide14Grid.zip,
        mode: 'target',
        hiddenCols: new Set(),
        hiddenColsTouched: true
    });
    const docWide14Shown = new DOMParser().parseFromString(wide14Shown.html, 'text/html');
    assert(docWide14Shown.querySelectorAll('thead th.al-col-head.is-col-hidden').length === 0, 'Show all columns reveals all 14 columns when touched');
}

console.log('\npreview — shortcut registry');
{
    assert(Boolean(defaultShortcutConfig.togglePreview), 'togglePreview exists in defaultShortcutConfig');
    assert(shortcutRegistry.togglePreview?.labelKey === 'shortcut_toggle_preview', 'togglePreview registered with locale labelKey');
    const conflicts = detectShortcutConflicts(defaultShortcutConfig);
    assert(conflicts.length === 0, 'default shortcuts including togglePreview have zero conflicts');
}

console.log(`\n${passed} passed, ${failed} failed\n`);
if (failed > 0) process.exit(1);
