// tests/formatsV270.test.js
// Covers remaining audit fixes (calm Fuzzy badge, PO <br/>, editable PO/Qt plurals,
// in-place SDLXLIFF skeleton preservation, ODT/ODP rich inline runs) plus all 9 new
// v2.7.0 non-subtitle formats (xliff2, android_xml, xcstrings, strings, yaml, ini,
// lng, tsv, toml, ftl).

import { readFileSync, existsSync } from 'fs';
import { JSDOM } from 'jsdom';
import JSZip from 'jszip';

const dom = new JSDOM('<!DOCTYPE html><html><body></body></html>');
global.window = dom.window;
global.document = dom.window.document;
global.Node = dom.window.Node;
global.DOMParser = dom.window.DOMParser;
global.XMLSerializer = dom.window.XMLSerializer;

import { parsePoContent, reconstructPo } from '../src/core/parsers/po.js';
import { parseQtTsContent, reconstructQtTs } from '../src/core/parsers/qtts.js';
import { parseSdlXliffContent, reconstructSdlXliff } from '../src/core/parsers/sdlxliff.js';
import { parseOdtContent, reconstructOdt } from '../src/core/parsers/odt.js';
import { parseOdpContent, reconstructOdp } from '../src/core/parsers/odp.js';
import { isXliff2Content, parseXliff2Content, reconstructXliff2 } from '../src/core/parsers/xliff2.js';
import { isAndroidResourcesXml, parseAndroidXmlContent, reconstructAndroidXml } from '../src/core/parsers/androidXml.js';
import { parseXcstringsContent, reconstructXcstrings } from '../src/core/parsers/xcstrings.js';
import { parseAppleStringsContent, reconstructAppleStrings } from '../src/core/parsers/appleStrings.js';
import { parseYamlContent, reconstructYaml } from '../src/core/parsers/yaml.js';
import { parseIniContent, reconstructIni } from '../src/core/parsers/ini.js';
import { parseLngContent, reconstructLng } from '../src/core/parsers/lng.js';
import { parseTsvContent, parseTsvGrid, reconstructTsv } from '../src/core/parsers/tsv.js';
import { parseTomlContent, reconstructToml } from '../src/core/parsers/toml.js';
import { parseFtlContent, reconstructFtl } from '../src/core/parsers/ftl.js';

import { buildColumnEntries } from '../src/core/spreadsheetColumns.js';
import { buildPreviewDocument } from '../src/core/preview/previewFormatters.js';
import { getTagProfileForFormat } from '../src/core/tags/tagProfiles.js';
import { renderInlineTokens } from '../src/core/inlineTokens.js';
import { maskInlineTokens, restoreInlineTokens } from '../src/core/ai/placeholders.js';
import { validateAiCandidate } from '../src/core/ai/aiValidate.js';
import { extractAiSegmentMeta, resolveContextLabel } from '../src/core/contextLabel.js';
import { ALGOLOC_VERSION, isValidAlgolocZipBytes } from '../src/core/algolocSchema.js';

let passed = 0;
let failed = 0;

function check(cond, msg) {
  if (cond) {
    passed += 1;
    console.log(`  ✓ ${msg}`);
  } else {
    failed += 1;
    console.error(`  ✗ ${msg}`);
  }
}

function setTrans(entry, text) {
  entry.sentenceSegments[0].translation = text;
  entry.sentenceSegments[0].isTranslated = text.trim() !== '';
}

function hasXmlError(xml) {
  return new DOMParser().parseFromString(xml, 'application/xml').getElementsByTagName('parsererror').length > 0;
}

async function checkAlgoloc(format, fileName, blocks) {
  const zip = new JSZip();
  zip.file('project.json', JSON.stringify({
    version: ALGOLOC_VERSION,
    project: { name: fileName, format, fileName, sourceLang: 'en', targetLang: 'es' },
    segments: [],
    documentBlocks: blocks
  }));
  check(await isValidAlgolocZipBytes(await zip.generateAsync({ type: 'arraybuffer' })), `${format}: valid .algoloc v3 bundle`);
}

console.log('\n═══ Part A: Remaining Audit Fixes & Calm Fuzzy Badge ═══');
{
  // A1: Fuzzy badge CSS uses calm caution tokens, not hardcoded #000 on --match-75
  const css = readFileSync('src/style.css', 'utf-8');
  const fuzzyBlock = css.match(/\.import-fuzzy-75\s*\{[^}]*\}/)?.[0] || '';
  check(fuzzyBlock.includes('--tm-caution-bg') && fuzzyBlock.includes('--tm-caution'), 'css: .import-fuzzy-75 uses calm --tm-caution tokens');
  check(!fuzzyBlock.includes('#000'), 'css: .import-fuzzy-75 removes harsh hardcoded #000');
  const fuzzy95 = css.match(/\.import-fuzzy-95\s*\{[^}]*\}/)?.[0] || '';
  check(!fuzzy95.includes('#000'), 'css: .import-fuzzy-95 removes low-contrast #000');

  // A2: PO <br/> preserved verbatim
  const poBr = 'msgid "Line one<br/>Line two"\nmsgstr "Línea uno<br/>Línea dos"\n';
  const brEntries = parsePoContent(poBr);
  check(brEntries[0]?.msgid === 'Line one<br/>Line two', 'po: <br/> preserved verbatim (no newline corruption)');
  check(reconstructPo(brEntries).includes('msgid "Line one<br/>Line two"'), 'po: <br/> round-trips cleanly');

  // A3: PO editable plurals (both forms editable and merged into 1 block)
  const poPlural = [
    '#, fuzzy',
    'msgctxt "cart"',
    'msgid "%d item"',
    'msgid_plural "%d items"',
    'msgstr[0] "%d artículo viejo"',
    'msgstr[1] "%d artículos viejos"',
    ''
  ].join('\n');
  const pEntries = parsePoContent(poPlural);
  check(pEntries.length === 2, `po plural: expanded into 2 editable rows (got ${pEntries.length})`);
  check(pEntries[0]._poPluralIndex === 0 && pEntries[1]._poPluralIndex === 1, 'po plural: indexed 0 and 1');
  setTrans(pEntries[0], '%d cosa');
  setTrans(pEntries[1], '%d cosas');
  const pOut = reconstructPo(pEntries);
  check((pOut.match(/msgid_plural/g) || []).length === 1, 'po plural: merged back into 1 msgid_plural block');
  check(pOut.includes('msgstr[0] "%d cosa"') && pOut.includes('msgstr[1] "%d cosas"'), 'po plural: both edited forms exported');
  check(!pOut.includes('#, fuzzy'), 'po plural: fuzzy flag removed after translation');

  // A3: Qt .ts editable <numerusform>
  const tsPlural = `<?xml version="1.0" encoding="utf-8"?>
<!DOCTYPE TS>
<TS version="2.1" language="es_ES">
  <context>
    <name>Files</name>
    <message numerus="yes">
      <source>%n file(s)</source>
      <translation type="unfinished">
        <numerusform>%n archivo</numerusform>
        <numerusform>%n archivos</numerusform>
      </translation>
    </message>
  </context>
</TS>`;
  const tsEntries = parseQtTsContent(tsPlural);
  check(tsEntries.length === 2, `ts plural: expanded into 2 editable rows (got ${tsEntries.length})`);
  setTrans(tsEntries[0], '%n fichero');
  setTrans(tsEntries[1], '%n ficheros');
  const tsOut = reconstructQtTs(tsEntries);
  check(!hasXmlError(tsOut), 'ts plural: reconstructed XML well-formed');
  check(tsOut.includes('numerus="yes"') && tsOut.includes('<numerusform>%n fichero</numerusform>') && tsOut.includes('<numerusform>%n ficheros</numerusform>'), 'ts plural: both edited numerusforms merged cleanly');

  // A4: In-place SDLXLIFF skeleton preservation (<sdl:seg-defs>, <seg-source>, <mrk mtype="seg">)
  const sdlSkeleton = `<?xml version="1.0" encoding="utf-8"?>
<xliff xmlns="urn:oasis:names:tc:xliff:document:1.2" xmlns:sdl="http://sdl.com/FileTypes/SdlXliff/1.0" version="1.2">
  <file original="guide.docx" datatype="x-sdlfilterframework2" source-language="en-US" target-language="es-ES">
    <header><sdl:filetype-info><sdl:filetype-id>WordprocessingML</sdl:filetype-id></sdl:filetype-info></header>
    <body>
      <trans-unit id="tu-skel">
        <source>First. Second.</source>
        <seg-source><mrk mtype="seg" mid="1">First.</mrk> <mrk mtype="seg" mid="2">Second.</mrk></seg-source>
        <target state="needs-review-translation"><mrk mtype="seg" mid="1">Primero.</mrk> <mrk mtype="seg" mid="2">Segundo.</mrk></target>
        <sdl:seg-defs>
          <sdl:seg id="1" conf="Draft" origin="tm" percent="85"/>
          <sdl:seg id="2" conf="Translated" origin="interactive"/>
        </sdl:seg-defs>
      </trans-unit>
    </body>
  </file>
</xliff>`;
  const sdlParsed = parseSdlXliffContent(sdlSkeleton);
  check(sdlParsed.entries.length === 2, `sdlxliff skeleton: split into 2 <mrk mtype="seg"> entries (got ${sdlParsed.entries.length})`);
  check(sdlParsed.entries[0].importFuzzy === true, 'sdlxliff skeleton: detects needs-review-translation fuzzy');
  setTrans(sdlParsed.entries[0], 'Primera.');
  const sdlOut = reconstructSdlXliff(sdlParsed.entries, sdlParsed.sourceLang, sdlParsed.targetLang, sdlParsed.originalXml);
  check(!hasXmlError(sdlOut), 'sdlxliff skeleton: well-formed XML');
  check(sdlOut.includes('sdl:filetype-info') && sdlOut.includes('sdl:seg-defs') && sdlOut.includes('percent="85"'), 'sdlxliff skeleton: preserves header + sdl:seg-defs verbatim');
  check(sdlOut.includes('<mrk mtype="seg" mid="1">Primera.</mrk>') && sdlOut.includes('<mrk mtype="seg" mid="2">Segundo.</mrk>'), 'sdlxliff skeleton: patched mid="1" in place leaving mid="2" intact');

  // A5: ODT rich inline formatting round-trip
  const odtZip = new JSZip();
  odtZip.file('mimetype', 'application/vnd.oasis.opendocument.text', { compression: 'STORE' });
  odtZip.file('content.xml', `<?xml version="1.0" encoding="UTF-8"?>
<office:document-content
  xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0"
  xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0"
  xmlns:style="urn:oasis:names:tc:opendocument:xmlns:style:1.0"
  xmlns:fo="urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0">
  <office:automatic-styles>
    <style:style style:name="T1" style:family="text"><style:text-properties fo:font-weight="bold"/></style:style>
    <style:style style:name="T2" style:family="text"><style:text-properties fo:font-style="italic"/></style:style>
  </office:automatic-styles>
  <office:body><office:text>
    <text:p>Mix <text:span text:style-name="T1">bold</text:span> and <text:span text:style-name="T2">italic</text:span>.</text:p>
  </office:text></office:body>
</office:document-content>`);
  const odtParsed = await parseOdtContent(await odtZip.generateAsync({ type: 'arraybuffer' }));
  check(odtParsed.entries[0]?.msgid === 'Mix <b>bold</b> and <i>italic</i>.', `odt rich: extracted canonical inline tags (got ${JSON.stringify(odtParsed.entries[0]?.msgid)})`);
  setTrans(odtParsed.entries[0], 'Mezcla <b>negrita</b> y <i>cursiva</i>.');
  const odtOut = await reconstructOdt(odtParsed.entries, odtParsed.originalXml, odtParsed.zip);
  const odtRe = await parseOdtContent(await odtOut.arrayBuffer());
  check(odtRe.entries[0]?.msgid === 'Mezcla <b>negrita</b> y <i>cursiva</i>.', 'odt rich: round-trips <b> and <i> cleanly');
  const odtPrev = await buildPreviewDocument({ fileType: 'odt', documentBlocks: odtParsed.entries, state: { odtOriginalXml: odtParsed.originalXml }, binaryZip: odtParsed.zip, mode: 'target', theme: 'light' });
  check(odtPrev.html.includes('<b>negrita</b>') && odtPrev.html.includes('<i>cursiva</i>'), 'odt rich: Live Preview renders inline bold/italic');

  // A5: ODP rich inline formatting round-trip
  const odpZip = new JSZip();
  odpZip.file('mimetype', 'application/vnd.oasis.opendocument.presentation', { compression: 'STORE' });
  odpZip.file('content.xml', `<?xml version="1.0" encoding="UTF-8"?>
<office:document-content
  xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0"
  xmlns:draw="urn:oasis:names:tc:opendocument:xmlns:drawing:1.0"
  xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0"
  xmlns:style="urn:oasis:names:tc:opendocument:xmlns:style:1.0"
  xmlns:fo="urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0">
  <office:automatic-styles>
    <style:style style:name="T1" style:family="text"><style:text-properties fo:font-weight="bold"/></style:style>
  </office:automatic-styles>
  <office:body><office:presentation><draw:page><draw:frame><draw:text-box>
    <text:p>Slide <text:span text:style-name="T1">title</text:span></text:p>
  </draw:text-box></draw:frame></draw:page></office:presentation></office:body>
</office:document-content>`);
  const odpParsed = await parseOdpContent(await odpZip.generateAsync({ type: 'arraybuffer' }));
  check(odpParsed.entries[0]?.msgid === 'Slide <b>title</b>', 'odp rich: extracted canonical <b>');
  setTrans(odpParsed.entries[0], 'Diapositiva <b>título</b>');
  const odpOut = await reconstructOdp(odpParsed.entries, odpParsed.originalXml, odpParsed.zip);
  const odpRe = await parseOdpContent(await odpOut.arrayBuffer());
  check(odpRe.entries[0]?.msgid === 'Diapositiva <b>título</b>', 'odp rich: round-trips <b> cleanly');
}

console.log('\n═══ Part B: 9 New v2.7.0 Non-Subtitle Formats ═══');
{
  // 1. XLIFF 2.0
  const x2Xml = `\uFEFF<?xml version="1.0" encoding="UTF-8"?>
<xliff xmlns="urn:oasis:names:tc:xliff:document:2.0" version="2.0" srcLang="en" trgLang="es">
  <file id="f1" original="app.html">
    <unit id="u1">
      <notes><note>Primary action</note></notes>
      <originalData><data id="d1">&lt;b&gt;</data><data id="d2">&lt;/b&gt;</data></originalData>
      <segment state="initial">
        <source>Save <pc id="1" dataRefStart="d1" dataRefEnd="d2">now</pc> <ph id="2"/></source>
        <target>Guardar ahora</target>
      </segment>
    </unit>
    <unit id="u2">
      <segment><source>Save</source></segment>
    </unit>
    <unit id="u3">
      <segment><source>Save</source></segment>
    </unit>
  </file>
</xliff>`;
  check(isXliff2Content(x2Xml), 'xliff2: auto-detected');
  // Prefixed version attrs (e.g. ITS / Memsource) on XLIFF 1.2 must not trigger XLIFF 2.0 detection.
  check(
    !isXliff2Content(`<?xml version="1.0" encoding="utf-8"?><xliff xmlns="urn:oasis:names:tc:xliff:document:1.2" xmlns:its="http://www.w3.org/2005/11/its" version="1.2" its:version="2.0"><file original="a" source-language="en" target-language="es"><body><trans-unit id="1"><source>Hi</source></trans-unit></body></file></xliff>`),
    'xliff2: rejects XLIFF 1.2 with its:version="2.0"'
  );
  check(
    !isXliff2Content(`<?xml version="1.0" encoding="utf-8"?><xliff xmlns:m="http://www.memsource.com/mxlf/2.0" xmlns="urn:oasis:names:tc:xliff:document:1.2" version="1.2" m:version="2.3"><file original="a" source-language="en" target-language="es"><body><trans-unit id="1"><source>Hi</source></trans-unit></body></file></xliff>`),
    'xliff2: rejects XLIFF 1.2 with m:version="2.3"'
  );
  // Direct-child target/source resolution must not read or overwrite <alt-trans><target>.
  const altTransXml = `<?xml version="1.0" encoding="utf-8"?>
<xliff xmlns="urn:oasis:names:tc:xliff:document:1.2" version="1.2">
  <file original="f.txt" source-language="en" target-language="es" datatype="plaintext">
    <body>
      <trans-unit id="u1">
        <source>Open</source>
        <alt-trans origin="tm"><source>Open old</source><target>Abrir viejo</target></alt-trans>
      </trans-unit>
    </body>
  </file>
</xliff>`;
  const altParsed = parseSdlXliffContent(altTransXml);
  check(altParsed.entries.length === 1 && altParsed.entries[0].msgstr === '', 'xliff12: ignores <alt-trans><target> when direct <target> is absent');
  setTrans(altParsed.entries[0], 'Abrir');
  const altExported = reconstructSdlXliff(altParsed.entries, 'en', 'es', altParsed.originalXml);
  check(
    !hasXmlError(altExported) && altExported.includes('<target>Abrir</target>') && altExported.includes('<target>Abrir viejo</target>'),
    'xliff12: writes direct <target> without overwriting <alt-trans><target>'
  );
  const x2 = parseXliff2Content(x2Xml);
  check(x2.entries.length === 3 && x2.entries[0].importFuzzy === true, 'xliff2: parsed 3 units and flagged initial+target as fuzzy');
  check(renderInlineTokens(x2.entries[0].msgid, getTagProfileForFormat('xliff2'), { showSpaces: true }).includes('data-token='), 'xliff2: renders <pc> and <ph> chips without crash');
  const m2 = maskInlineTokens(x2.entries[0].msgid, getTagProfileForFormat('xliff2'));
  check(restoreInlineTokens(m2.masked, m2.map).ok, 'xliff2: AI mask/restore succeeds');
  setTrans(x2.entries[1], 'Guardar');
  setTrans(x2.entries[2], 'Ahorrar');
  const x2Out = reconstructXliff2(x2.entries, x2.sourceLang, x2.targetLang, x2.originalXml);
  check(!hasXmlError(x2Out) && x2Out.includes('<originalData>'), 'xliff2: well-formed export preserves <originalData>');
  const x2Re = parseXliff2Content(x2Out);
  check(x2Re.entries[1].msgstr === 'Guardar' && x2Re.entries[2].msgstr === 'Ahorrar', 'xliff2: order-based distinct targets preserved');
  await checkAlgoloc('xliff2', 'sample.xlf', x2.entries);

  // 2. Android strings.xml
  const andXml = `\uFEFF<?xml version="1.0" encoding="utf-8"?>
<resources xmlns:xliff="urn:oasis:names:tc:xliff:document:1.2">
  <!-- Main button label -->
  <string name="save_btn">Save</string>
  <string name="energy_btn">Save</string>
  <string name="internal_id" translatable="false">DO_NOT_TRANSLATE</string>
  <string-array name="days">
    <item>Monday</item>
    <item>Tuesday</item>
  </string-array>
  <plurals name="items">
    <item quantity="one">%d item</item>
    <item quantity="other">%d items</item>
  </plurals>
</resources>`;
  check(isAndroidResourcesXml(andXml), 'android_xml: auto-detected');
  const andEntries = parseAndroidXmlContent(andXml);
  check(!andEntries.some((e) => e.msgctxt === 'internal_id'), 'android_xml: skips translatable="false"');
  check(andEntries.length === 6, `android_xml: parsed 6 entries (got ${andEntries.length})`);
  check(extractAiSegmentMeta(andEntries[0], resolveContextLabel(andEntries[0], 1)).includes('Main button label'), 'android_xml: preceding comment feeds META:');
  setTrans(andEntries[0], 'Guardar');
  setTrans(andEntries[1], 'Ahorrar');
  setTrans(andEntries[5], '%d elementos');
  const andOut = reconstructAndroidXml(andEntries, andXml);
  check(!hasXmlError(andOut) && andOut.includes('DO_NOT_TRANSLATE'), 'android_xml: preserves non-translatable entry verbatim');
  const andRe = parseAndroidXmlContent(andOut);
  check(andRe[0].msgid === 'Guardar' && andRe[1].msgid === 'Ahorrar' && andRe[5].msgid === '%d elementos', 'android_xml: repeated Save and plural export cleanly');
  await checkAlgoloc('android_xml', 'strings.xml', andEntries);

  // 3. Apple .xcstrings
  const xcsRaw = '\uFEFF' + JSON.stringify({
    sourceLanguage: 'en',
    version: '1.0',
    strings: {
      save_menu: { comment: 'File menu', localizations: { es: { stringUnit: { state: 'needs_review', value: 'Guardar viejo' } } } },
      save_power: { shouldTranslate: false, localizations: { en: { stringUnit: { state: 'translated', value: 'SKIP' } } } },
      files_count: {
        localizations: {
          en: { variations: { plural: { one: { stringUnit: { state: 'translated', value: '%lld file' } }, other: { stringUnit: { state: 'translated', value: '%lld files' } } } } },
          es: { variations: { plural: { one: { stringUnit: { state: 'translated', value: '%lld archivo' } }, other: { stringUnit: { state: 'translated', value: '%lld archivos' } } } } }
        }
      }
    }
  }, null, 2);
  const xcsEntries = parseXcstringsContent(xcsRaw);
  check(!xcsEntries.some((e) => e.msgctxt === 'save_power'), 'xcstrings: skips shouldTranslate=false');
  check(xcsEntries.some((e) => e.importFuzzy === true), 'xcstrings: flags needs_review as fuzzy');
  const menuEntry = xcsEntries.find((e) => e.msgctxt === 'save_menu');
  setTrans(menuEntry, 'Guardar');
  const xcsOut = reconstructXcstrings(xcsEntries, xcsRaw, 'es');
  const xcsObj = JSON.parse(xcsOut);
  check(xcsObj.strings.save_menu.localizations.es.stringUnit.value === 'Guardar' && xcsObj.strings.save_power.shouldTranslate === false, 'xcstrings: preserves catalog structure & untouched keys');
  await checkAlgoloc('xcstrings', 'Localizable.xcstrings', xcsEntries);

  // 4. Apple legacy .strings
  const strRaw = '\uFEFF/* Save action */\r\n"save.a" = "Save";\r\n"save.b" = "Save";\r\n"keep" = "Untouched \\n 中文";\r\n';
  const strEntries = parseAppleStringsContent(strRaw);
  check(strEntries.length === 3 && strEntries[0].comments[0] === 'Save action', 'strings: parses comments and pairs');
  setTrans(strEntries[0], 'Guardar');
  setTrans(strEntries[1], 'Ahorrar');
  const strOut = reconstructAppleStrings(strEntries, strRaw);
  check(strOut.includes('"save.a" = "Guardar";') && strOut.includes('"save.b" = "Ahorrar";') && strOut.includes('/* Save action */') && strOut.includes('Untouched \\n 中文'), 'strings: in-place export preserves comments and untouched keys');
  await checkAlgoloc('strings', 'Localizable.strings', strEntries);

  // 5. YAML i18n
  const ymlRaw = '\uFEFFen:\r\n  # Toolbar button\r\n  save: Save\r\n  energy:\r\n    save: "Save"\r\n  enabled: true\r\n  desc: |\r\n    Line one\r\n    Line two\r\n';
  const ymlEntries = parseYamlContent(ymlRaw);
  check(ymlEntries.length === 3, `yaml: parsed 3 string entries skipping bool (got ${ymlEntries.length})`);
  setTrans(ymlEntries[0], 'Guardar: ahora');
  setTrans(ymlEntries[1], 'Ahorrar');
  const ymlOut = reconstructYaml(ymlEntries, ymlRaw);
  check(ymlOut.includes('# Toolbar button') && ymlOut.includes('enabled: true') && ymlOut.includes('"Guardar: ahora"') && ymlOut.includes('save: "Ahorrar"'), 'yaml: preserves comments, bools, and safely quotes colon values');
  await checkAlgoloc('yaml', 'en.yml', ymlEntries);

  // 6. INI / CFG
  const iniRaw = '\uFEFF[Menu]\r\n; File menu\r\nsave = Save\r\n[Power]\r\nsave = "Save"\r\nuntouched = Keep me\r\n';
  const iniEntries = parseIniContent(iniRaw);
  check(iniEntries.length === 3 && iniEntries[0].msgctxt === 'Menu.save' && iniEntries[1].msgctxt === 'Power.save', 'ini: prefixes keys with [Section]');
  setTrans(iniEntries[0], 'Guardar');
  setTrans(iniEntries[1], 'Ahorrar');
  const iniOut = reconstructIni(iniEntries, iniRaw);
  check(iniOut.includes('save = Guardar') && iniOut.includes('save = "Ahorrar"') && iniOut.includes('; File menu') && iniOut.includes('untouched = Keep me'), 'ini: preserves sections, comments, quoting, and untouched keys');
  await checkAlgoloc('ini', 'settings.ini', iniEntries);

  // 7. Game .lng (Open Sonic quoted style + real english.lng if present)
  const lngRaw = '// Main menu\r\nMENU_SAVE               "Save"\r\nPOWER_SAVE              "Save"\r\nSTAGESELECT_MSG         "Press <color=ffff00>$INPUT_FIRE4</color> to cancel"\r\nCOLOR_P1                "0077ff"\r\n';
  const lngEntries = parseLngContent(lngRaw);
  check(lngEntries.length === 4, 'lng: parsed quoted Open Surge style');
  const lngTag = lngEntries[2].msgid;
  const lngMask = maskInlineTokens(lngTag, getTagProfileForFormat('lng'));
  check(lngMask.tokens.length === 2 && validateAiCandidate({ source: lngTag, candidate: lngMask.masked, placeholderMap: lngMask.map, profile: getTagProfileForFormat('lng') }).ok, 'lng: <color=ffff00> tags protected by PO_TAG_PROFILE');
  setTrans(lngEntries[0], 'Guardar');
  setTrans(lngEntries[1], 'Ahorrar');
  const lngOut = reconstructLng(lngEntries, lngRaw);
  check(lngOut.includes('MENU_SAVE               "Guardar"') && lngOut.includes('POWER_SAVE              "Ahorrar"') && lngOut.includes('COLOR_P1                "0077ff"'), 'lng: preserves exact column alignment and untouched lines');
  const realLngPath = '/Users/pmstrad/Downloads/01. Open Sonic/languages/english.lng';
  if (existsSync(realLngPath)) {
    const realLng = readFileSync(realLngPath, 'utf-8');
    const realEntries = parseLngContent(realLng);
    check(realEntries.length > 50, `lng(real english.lng): parsed ${realEntries.length} entries`);
    check(reconstructLng(realEntries, realLng) === realLng, 'lng(real english.lng): untouched round-trip is byte-identical');
  }
  const lngIniOut = parseLngContent('[UI]\nsave=Save\n');
  check(lngIniOut.length === 1 && lngIniOut[0]._lngMode === 'ini', 'lng(ini): auto-detects key=value style');
  await checkAlgoloc('lng', 'english.lng', lngEntries);

  // 8. TSV
  const tsvRaw = '\uFEFFkey\tsource\ttarget\nk1\tSave\t\nk2\tSave\t\nk3\t"Line 1\nLine 2"\t\n';
  const tsvEntries = parseTsvContent(tsvRaw);
  check(tsvEntries.length === 3 && tsvEntries[2].msgid.includes('Line 2'), 'tsv: handles quoted multiline cell');
  setTrans(tsvEntries[0], 'Guardar');
  setTrans(tsvEntries[1], 'Ahorrar');
  const tsvOut = reconstructTsv(tsvEntries);
  const tsvRe = parseTsvContent(tsvOut);
  check(tsvRe[0].msgstr === 'Guardar' && tsvRe[1].msgstr === 'Ahorrar', 'tsv: repeated Save translated in order');
  const tsvGrid = parseTsvGrid(tsvRaw);
  check(buildColumnEntries(tsvGrid.rows, { sourceCol: 1, targetCol: 2, headerRow: true }).length === 3, 'tsv: column-setup grid matches');
  const tsvPrev = await buildPreviewDocument({ fileType: 'tsv', documentBlocks: tsvEntries, state: {}, mode: 'target', theme: 'light' });
  check(tsvPrev.html.includes('Guardar'), 'tsv: Live Preview renders spreadsheet grid');
  await checkAlgoloc('tsv', 'strings.tsv', tsvEntries);

  // 9. TOML
  const tomlRaw = '\uFEFF[ui]\r\n# Main button\r\nsave = "Save"\r\nliteral = \'Save\'\r\ncount = 42\r\nmulti = """\r\nLine 1\r\nLine 2\r\n"""\r\n';
  const tomlEntries = parseTomlContent(tomlRaw);
  check(tomlEntries.length === 3, `toml: parsed 3 strings skipping integer count=42 (got ${tomlEntries.length})`);
  setTrans(tomlEntries[0], 'Guardar');
  setTrans(tomlEntries[1], 'Ahorrar');
  const tomlOut = reconstructToml(tomlEntries, tomlRaw);
  check(tomlOut.includes('save = "Guardar"') && tomlOut.includes("literal = 'Ahorrar'") && tomlOut.includes('count = 42') && tomlOut.includes('# Main button'), 'toml: preserves non-strings, comments, and literal quotes');
  await checkAlgoloc('toml', 'i18n.toml', tomlEntries);

  // 10. Mozilla Fluent .ftl
  const ftlRaw = '\uFEFF-brand = AlgoLoc\r\n# Welcome message\r\nwelcome = Hello { $user }!\r\n    .aria-label = Save\r\nenergy = Save\r\n';
  const ftlEntries = parseFtlContent(ftlRaw);
  check(ftlEntries.length === 3 && !ftlEntries.some((e) => e.msgctxt === '-brand'), 'ftl: skips -term and parses .aria-label attribute');
  setTrans(ftlEntries[1], 'Guardar');
  setTrans(ftlEntries[2], 'Ahorrar');
  const ftlOut = reconstructFtl(ftlEntries, ftlRaw);
  check(ftlOut.includes('-brand = AlgoLoc') && ftlOut.includes('.aria-label = Guardar') && ftlOut.includes('energy = Ahorrar') && ftlOut.includes('Hello { $user }!'), 'ftl: preserves -terms, attributes, placeables, and untouched messages');
  await checkAlgoloc('ftl', 'app.ftl', ftlEntries);

  // Real-world corpus regressions: attributed tags in PO/FTL and source-inherent CLI <dir> pseudo-tags
  const wesnothSrc = "See <ref dst='..terrain_sand'>sand</ref> and <italic>lava</italic>.";
  const wesnothMask = maskInlineTokens(wesnothSrc, getTagProfileForFormat('po'));
  check(
    wesnothMask.tokens.length === 4 &&
    wesnothMask.tokens[0] === "<ref dst='..terrain_sand'>" &&
    validateAiCandidate({ source: wesnothSrc, candidate: wesnothMask.masked.replace('See ', 'Ver '), placeholderMap: wesnothMask.map, profile: getTagProfileForFormat('po') }).ok,
    'po: attributed <ref dst=...> opening tag masks and validates cleanly (Wesnoth)'
  );
  const ftlAttrSrc = 'Read { -brand-short-name } <a data-l10n-name="data-collection">policy</a>.';
  const ftlAttrMask = maskInlineTokens(ftlAttrSrc, getTagProfileForFormat('ftl'));
  check(
    ftlAttrMask.tokens.length === 3 &&
    ftlAttrMask.tokens[1] === '<a data-l10n-name="data-collection">' &&
    validateAiCandidate({ source: ftlAttrSrc, candidate: ftlAttrMask.masked.replace('Read ', 'Lee '), placeholderMap: ftlAttrMask.map, profile: getTagProfileForFormat('ftl') }).ok,
    'ftl: attributed <a data-l10n-name=...> opening tag masks and validates cleanly (Firefox)'
  );
  const cliSrc = 'Store configuration files in <dir>';
  const cliMask = maskInlineTokens(cliSrc, getTagProfileForFormat('qtts'));
  check(
    validateAiCandidate({ source: cliSrc, candidate: cliMask.masked.replace('Store configuration files in', 'Guardar archivos en'), placeholderMap: cliMask.map, profile: getTagProfileForFormat('qtts') }).ok,
    'aiValidate: source-inherent unclosed <dir> pseudo-tag is allowed when unchanged (qBittorrent)'
  );

  // Printf placeholder masking in PO_TAG_PROFILE (Android / PO)
  const printfProfile = getTagProfileForFormat('android_xml');
  const printfSrc = 'Pay %1$s %.2f for %02d %(item)s by %s (%@)';
  const printfMask = maskInlineTokens(printfSrc, printfProfile);
  check(
    printfMask.tokens.join('|') === '%1$s|%.2f|%02d|%(item)s|%s|%@' &&
    validateAiCandidate({ source: printfSrc, candidate: printfMask.masked.replace('Pay ', 'Paga '), placeholderMap: printfMask.map, profile: printfProfile }).ok,
    'po/android: printf placeholders mask and validate cleanly'
  );
  const nonPrintfSrc = 'Save 50%, 100 %, 50%off, 100%% or https://example.com/a%20b%2Fc';
  const nonPrintfMask = maskInlineTokens(nonPrintfSrc, printfProfile);
  check(nonPrintfMask.tokens.length === 0, `po/android: ignores literal percentages and URL hex escapes (got ${JSON.stringify(nonPrintfMask.tokens)})`);

  // PO #~ obsolete entry preservation on round-trip
  const obsPo = [
    'msgid "Active"',
    'msgstr "Activo"',
    '',
    '#~ msgid "Old"',
    '#~ msgstr "Viejo"',
    ''
  ].join('\n');
  const obsEntries = parsePoContent(obsPo);
  const obsOut = reconstructPo(obsEntries);
  check(
    obsEntries.length === 1 &&
    obsOut.includes('msgid "Active"') &&
    obsOut.includes('#~ msgid "Old"\n#~ msgstr "Viejo"'),
    'po: preserves #~ obsolete entries without adding visible segment rows'
  );
}

console.log(`\n${'─'.repeat(50)}`);
console.log(`v2.7.0 formats & audit fixes tests: ${passed}/${passed + failed} passed${failed ? `, ${failed} FAILED` : ''}`);
if (failed > 0) process.exit(1);
