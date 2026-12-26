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

console.log('\npreview — shortcut registry');
{
    assert(Boolean(defaultShortcutConfig.togglePreview), 'togglePreview exists in defaultShortcutConfig');
    assert(shortcutRegistry.togglePreview?.labelKey === 'shortcut_toggle_preview', 'togglePreview registered with locale labelKey');
    const conflicts = detectShortcutConflicts(defaultShortcutConfig);
    assert(conflicts.length === 0, 'default shortcuts including togglePreview have zero conflicts');
}

console.log(`\n${passed} passed, ${failed} failed\n`);
if (failed > 0) process.exit(1);
