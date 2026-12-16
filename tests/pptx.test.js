// PowerPoint: slide text in slide order, speaker notes as their own segments.
// Bold, italic, underline, and superscript go back into the same DrawingML runs.
// Masters, layouts, and charts stay out of the editor.

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { JSDOM } from 'jsdom';
import JSZip from 'jszip';
import { parsePptxContent, reconstructPptx } from '../src/core/parsers/pptx.js';
import { resolveContextLabel } from '../src/core/contextLabel.js';
import { applySentenceSegmentation } from '../src/core/segmentation.js';

const dom = new JSDOM();
global.DOMParser = dom.window.DOMParser;
global.XMLSerializer = dom.window.XMLSerializer;

const here = path.dirname(fileURLToPath(import.meta.url));
const samplePath = path.join(here, '../samples/sample.pptx');
const FIXED_DATE = new Date('2026-01-01T00:00:00Z');

const A = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"';
const P = 'xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"';
const R = 'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';

let passed = 0;
let failed = 0;

function assert(condition, name) {
    if (condition) passed += 1;
    else {
        failed += 1;
        console.log(`  ✗ ${name}`);
    }
}

function assertEqual(actual, expected, name) {
    const ok = actual === expected;
    assert(ok, name);
    if (!ok) console.log(`    expected ${JSON.stringify(expected)}\n    got      ${JSON.stringify(actual)}`);
}

function run(text, attrs = '') {
    const extra = attrs ? ` ${attrs}` : '';
    return `<a:r><a:rPr${extra} sz="2400"/><a:t>${text}</a:t></a:r>`;
}

function paragraph(...inner) {
    return `<a:p>${inner.join('')}<a:endParaRPr/></a:p>`;
}

function part(tag, inner) {
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<${tag} ${A} ${P}>
  <p:cSld><p:spTree><p:sp><p:txBody>
    ${inner}
  </p:txBody></p:sp></p:spTree></p:cSld>
</${tag}>`;
}

/**
 * @param {{ reverse?: boolean }} [options]
 * @returns {Promise<ArrayBuffer>}
 */
export async function buildSamplePptxBuffer(options = {}) {
    const slide1 = part('p:sld', [
        paragraph(run('AlgoLoc', 'b="1"')),
        paragraph(run('Translate the '), run('deck', 'b="1"'), run(', not the template.')),
        paragraph(run('Line one'), '<a:br/>', run('Line two')),
        paragraph(),
        '<a:p><a:fld type="slidenum"><a:t>1</a:t></a:fld><a:endParaRPr/></a:p>'
    ].join(''));

    const slide2 = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sld ${A} ${P}>
  <p:cSld><p:spTree>
    <p:sp><p:txBody>
      ${paragraph(run('Notes', 'i="1"'), run(' stay with the slide.'))}
      ${paragraph(run('H'), run('2', 'baseline="30000"'))}
    </p:txBody></p:sp>
    <p:graphicFrame><a:graphic><a:graphicData>
      <a:tbl><a:tr><a:tc><a:txBody>
        ${paragraph(run('OK', 'u="sng"'))}
      </a:txBody></a:tc></a:tr></a:tbl>
    </a:graphicData></a:graphic></p:graphicFrame>
    <p:grpSp><p:sp><p:txBody>
      ${paragraph(run('Inside the group.'))}
    </p:txBody></p:sp></p:grpSp>
  </p:spTree></p:cSld>
</p:sld>`;

    const notes = part('p:notes', [
        paragraph(run('Mention that files stay on this computer.', 'i="1"')),
        '<a:p><a:fld type="slidenum"><a:t>1</a:t></a:fld><a:endParaRPr/></a:p>'
    ].join(''));
    const master = part('p:sldMaster', paragraph(run('Click to add title.')));
    const layout = part('p:sldLayout', paragraph(run('Click to add subtitle.')));
    const chart = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<c:chart xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart">
  <c:title><c:tx><c:rich><a:p ${A}><a:r><a:t>Do not import this chart.</a:t></a:r></a:p></c:rich></c:tx></c:title>
</c:chart>`;

    const first = options.reverse ? 'rId3' : 'rId2';
    const second = options.reverse ? 'rId2' : 'rId3';
    const presentation = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:presentation ${P} ${R}>
  <p:sldIdLst>
    <p:sldId id="256" r:id="${first}"/>
    <p:sldId id="257" r:id="${second}"/>
  </p:sldIdLst>
</p:presentation>`;
    const presRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideMaster" Target="slideMasters/slideMaster1.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide1.xml"/>
  <Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide2.xml"/>
</Relationships>`;
    const slide1Rels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/notesSlide" Target="../notesSlides/notesSlide1.xml"/>
  <Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout1.xml"/>
</Relationships>`;

    const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/>
  <Override PartName="/ppt/slides/slide1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>
  <Override PartName="/ppt/slides/slide2.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>
  <Override PartName="/ppt/notesSlides/notesSlide1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.notesSlide+xml"/>
  <Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml"/>
  <Override PartName="/ppt/slideLayouts/slideLayout1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml"/>
</Types>`;
    const rootRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="ppt/presentation.xml"/>
</Relationships>`;

    const zip = new JSZip();
    const files = {
        '[Content_Types].xml': contentTypes,
        '_rels/.rels': rootRels,
        'ppt/presentation.xml': presentation,
        'ppt/_rels/presentation.xml.rels': presRels,
        'ppt/slides/slide1.xml': slide1,
        'ppt/slides/_rels/slide1.xml.rels': slide1Rels,
        'ppt/slides/slide2.xml': slide2,
        'ppt/notesSlides/notesSlide1.xml': notes,
        'ppt/slideMasters/slideMaster1.xml': master,
        'ppt/slideLayouts/slideLayout1.xml': layout,
        'ppt/charts/chart1.xml': chart
    };
    for (const [name, xml] of Object.entries(files)) {
        zip.file(name, xml, { date: FIXED_DATE });
    }
    return zip.generateAsync({ type: 'arraybuffer' });
}

const EXPECTED = [
    { text: '<b>AlgoLoc</b>', slide: 1, notes: false },
    { text: 'Translate the <b>deck</b>, not the template.', slide: 1, notes: false },
    { text: 'Line one\nLine two', slide: 1, notes: false },
    { text: '<i>Mention that files stay on this computer.</i>', slide: 1, notes: true },
    { text: '<i>Notes</i> stay with the slide.', slide: 2, notes: false },
    { text: 'H<sup>2</sup>', slide: 2, notes: false },
    { text: '<u>OK</u>', slide: 2, notes: false },
    { text: 'Inside the group.', slide: 2, notes: false }
];

function assertEntries(entries, name) {
    assertEqual(entries.length, EXPECTED.length, `${name}: segment count`);
    EXPECTED.forEach((expected, index) => {
        const entry = entries[index];
        assertEqual(entry?.msgid, expected.text, `${name}: text ${index + 1}`);
        assertEqual(entry?.pptxSlide, expected.slide, `${name}: slide ${index + 1}`);
        assertEqual(Boolean(entry?.pptxNotes), expected.notes, `${name}: notes flag ${index + 1}`);
        const label = resolveContextLabel(entry, index + 1);
        const expectedLabel = expected.notes ? `Slide ${expected.slide} · Notes` : `Slide ${expected.slide}`;
        assertEqual(label, expectedLabel, `${name}: context ${index + 1}`);
    });
    const blob = entries.map((entry) => entry.msgid).join('\n');
    assert(!blob.includes('Click to add title'), `${name}: skips the slide master`);
    assert(!blob.includes('Click to add subtitle'), `${name}: skips the slide layout`);
    assert(!blob.includes('Do not import this chart'), `${name}: skips chart sheets`);
}

console.log('\n── pptx.test.js ──\n');

const sampleBuffer = await buildSamplePptxBuffer();
const parsed = await parsePptxContent(sampleBuffer);
assertEntries(parsed.entries, 'sample');

const segmented = applySentenceSegmentation(parsed.entries.map((entry) => ({ ...entry })));
assertEqual(segmented[1].sentenceSegments[0].original, EXPECTED[1].text, 'segmentation keeps bold in the source');
assertEqual(segmented[1].sentenceSegments[0].isTranslated, false, 'empty target stays unvalidated');

parsed.entries[1].sentenceSegments[0].translation = 'Traduce el <b>mazo</b>, no la plantilla.';
parsed.entries[2].sentenceSegments[0].translation = 'Línea uno\nLínea dos';
const outBlob = await reconstructPptx(parsed.entries, parsed.zip);
const outBuffer = await outBlob.arrayBuffer();
const roundTrip = await parsePptxContent(outBuffer);
assertEqual(roundTrip.entries[0].msgid, '<b>AlgoLoc</b>', 'unedited title stays bold');
assertEqual(roundTrip.entries[1].msgid, 'Traduce el <b>mazo</b>, no la plantilla.', 'bold survives the translation');
assertEqual(roundTrip.entries[2].msgid, 'Línea uno\nLínea dos', 'a line break survives the translation');
assertEqual(roundTrip.entries[3].msgid, EXPECTED[3].text, 'notes stay italic');
assertEqual(roundTrip.entries[5].msgid, 'H<sup>2</sup>', 'superscript survives');
assertEqual(roundTrip.entries[6].msgid, '<u>OK</u>', 'underline survives');

const outZip = await JSZip.loadAsync(outBuffer);
const masterXml = await outZip.file('ppt/slideMasters/slideMaster1.xml').async('string');
const chartXml = await outZip.file('ppt/charts/chart1.xml').async('string');
assert(masterXml.includes('Click to add title.'), 'master text is untouched');
assert(chartXml.includes('Do not import this chart.'), 'chart text is untouched');

const slideXml = await outZip.file('ppt/slides/slide1.xml').async('string');
assert(slideXml.includes('sz="2400"'), 'font size stays on the rewritten runs');
assert(/<a:br\b/.test(slideXml), 'the rewritten paragraph still has a line break');
assert(slideXml.includes('<a:rPr b="1" sz="2400"/>'), 'an unedited title run is not rewritten');
assert(!roundTrip.entries.some((entry) => entry.msgid === '1' && entry.pptxNotes), 'a notes slide-number field is not a segment');

const reversed = await parsePptxContent(await buildSamplePptxBuffer({ reverse: true }));
assertEqual(reversed.entries[0].msgid, '<i>Notes</i> stay with the slide.', 'presentation order, not file name order');
assertEqual(reversed.entries[0].pptxSlide, 1, 'first listed slide is slide 1');
assert(reversed.entries.some((entry) => entry.pptxNotes && entry.pptxSlide === 2), 'notes follow the slide they belong to');

const empty = await parsePptxContent(await new JSZip().generateAsync({ type: 'arraybuffer' }));
assertEqual(empty.entries.length, 0, 'a package with no slides imports nothing');

if (process.env.WRITE_PPTX_SAMPLE === '1') {
    fs.writeFileSync(samplePath, Buffer.from(sampleBuffer));
    console.log(`  wrote ${samplePath}`);
}

if (fs.existsSync(samplePath)) {
    const onDisk = await parsePptxContent(fs.readFileSync(samplePath));
    assertEntries(onDisk.entries, 'samples/sample.pptx');
} else {
    assert(false, 'samples/sample.pptx exists');
}

console.log(`\n${passed} passed, ${failed} failed\n`);
if (failed > 0) process.exit(1);
