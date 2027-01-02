// Pure tutorial sample builders for Start samples (browser + Node tests).
// Zero UI or Vite-raw imports so unit tests can parse and verify every sample directly.

import JSZip from 'jszip';
import { ALGOLOC_VERSION_MULTI } from './algolocSchema.js';
import { parseHtmlProject } from './parsers/html.js';
import { parsePoContent } from './parsers/po.js';
import { flattenBlocksToSegments } from './projectStore.js';

const DOCX_ROOT_RELS = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`;

const DOCX_DOCUMENT_RELS = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`;

const DOCX_TYPES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
  <Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>
</Types>`;

const DOCX_STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:docDefaults>
    <w:rPrDefault>
      <w:rPr>
        <w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:cs="Calibri"/>
        <w:color w:val="161513"/>
        <w:sz w:val="22"/>
        <w:szCs w:val="22"/>
      </w:rPr>
    </w:rPrDefault>
    <w:pPrDefault>
      <w:pPr>
        <w:spacing w:after="160" w:line="300" w:lineRule="auto"/>
      </w:pPr>
    </w:pPrDefault>
  </w:docDefaults>
  <w:style w:type="paragraph" w:default="1" w:styleId="Normal">
    <w:name w:val="Normal"/>
    <w:qFormat/>
  </w:style>
  <w:style w:type="paragraph" w:styleId="Heading1">
    <w:name w:val="heading 1"/>
    <w:basedOn w:val="Normal"/>
    <w:next w:val="Normal"/>
    <w:qFormat/>
    <w:pPr>
      <w:keepNext/>
      <w:spacing w:before="120" w:after="240"/>
      <w:pBdr>
        <w:bottom w:val="single" w:sz="8" w:space="6" w:color="6E4A86"/>
      </w:pBdr>
    </w:pPr>
    <w:rPr>
      <w:b/>
      <w:color w:val="6E4A86"/>
      <w:sz w:val="36"/>
      <w:szCs w:val="36"/>
    </w:rPr>
  </w:style>
</w:styles>`;

/** Canonical 21-segment AlgoLoc tour HTML (shared by example.html and algoloc-tour.algoloc). */
export const TOUR_HTML = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <style>
    :root { color-scheme: light; }
    body {
      margin: 0;
      padding: 40px 20px;
      background: #f7f6f1;
      color: #161513;
      font-family: Figtree, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      font-size: 16px;
      line-height: 1.65;
    }
    .tour-card {
      position: relative;
      max-width: 720px;
      margin: 0 auto;
      padding: 34px 40px 36px;
      background: #ffffff;
      border: 1px solid #e2e0d6;
      border-top: 5px solid #6e4a86;
      border-radius: 14px;
      box-shadow: 0 12px 32px rgba(22, 21, 19, 0.06);
      box-sizing: border-box;
    }
    .tour-card::before {
      content: "AlgoLoc · Mission log";
      display: inline-block;
      margin-bottom: 14px;
      padding: 3px 10px;
      border-radius: 999px;
      background: rgba(110, 74, 134, 0.11);
      color: #5b3c70;
      font-size: 12px;
      font-weight: 700;
      letter-spacing: 0.04em;
      text-transform: uppercase;
    }
    h1 {
      margin: 0 0 22px;
      font-size: 24px;
      line-height: 1.35;
      color: #5b3c70;
    }
    p {
      margin: 0 0 14px;
    }
    b {
      color: #5b3c70;
      background: rgba(110, 74, 134, 0.08);
      padding: 1px 5px;
      border-radius: 4px;
    }
    a {
      color: #6e4a86;
      font-weight: 600;
      text-decoration: underline;
      text-underline-offset: 3px;
    }
    a:hover {
      color: #4f3362;
    }
    .tour-footer {
      margin: 24px 0 0;
      padding: 14px 18px;
      background: #f7f6f1;
      border: 1px solid #e2e0d6;
      border-left: 4px solid #6e4a86;
      border-radius: 8px;
      font-size: 15px;
    }
  </style>
</head>
<body>
  <main class="tour-card">
    <h1>Welcome to AlgoLoc, where your first mission is to translate this text in the right column of row 1 and press <b>Ctrl+Enter</b> to confirm it and move on!</h1>
    <p>Everything you open here stays on your computer, because AlgoLoc runs right in your browser with no account, no cookies or tracking, and no server storing your files.</p>
    <p>Your progress saves automatically in this browser (up to 5 recent projects), so you can close the tab and pick up where you left off.</p>
    <p>Every time you confirm a segment with <b>Ctrl+Enter</b>, AlgoLoc saves the pair in your translation memory on the right so you can reuse it later or adapt it whenever the context calls for a different phrasing.</p>
    <p>When a new segment matches or resembles a past translation, AlgoLoc shows the match percentage in the translation memory panel so you can insert it and adapt what changed.</p>
    <p>Tags like <b>bold</b> and <i>italics</i> keep your formatting intact, and you can click a source tag or use the <b>B</b>, <b>I</b>, and <b>U</b> buttons at the bottom of your box to wrap, add, or remove styling whenever your language needs it.</p>
    <p>To work with tags like a pro, click a source tag or press <b>Ctrl+Alt+T</b> (<b>Cmd+Option+T</b> on Mac) to insert the next tag, drag tags in your target box to reorder them, and double-click or right-click a tag if you ever need to edit its code or link attributes.</p>
    <p>Notice the tiny dots between words that make spaces, non-breaking spaces, and tabs easy to spot. Turn off <b>Show spaces</b> under <b>Settings</b> and <b>Preferences</b> anytime if you prefer a plain view.</p>
    <p>To keep key terms consistent, select a word and press <b>Ctrl+Shift+E</b> (or click <b>+ Term</b> in the Glossary panel on the right, or drop a TBX or CSV file there) to save a term, and copy the other side first if you want to paste it in and press <b>Enter</b>.</p>
    <p>Whenever a saved glossary term appears in the source text, AlgoLoc highlights it automatically so you can check the suggested translation and decide whether it fits the context.</p>
    <p>A placeholder like {shortcut} represents text or numbers that a game, software, or website adds automatically (for example, a player name), so leave the tag as it is and move it where it sounds natural in your language.</p>
    <p>Keyboard shortcuts speed up everyday work (from confirming segments to inserting translation memory matches and glossary terms), and you can view or customize them under <b>Settings</b> and <b>Keyboard shortcuts</b>.</p>
    <p>Open <b>Preview</b> at the bottom to check your layout live, click the word counter in the top bar for project statistics and memory analysis, and run checks in the <b>QA</b> tab before exporting to catch missing tags, extra spaces, mismatched numbers, skipped glossary terms, or character and line limits from spreadsheets, XLIFF files, and developer notes.</p>
    <p>Turn on <b>Review</b> in the <b>View</b> menu when proofreading to track edits, leave feedback by category and severity, and export a clean HTML review report.</p>
    <p>Open the <b>Local AI</b> tab whenever you want optional AI suggestions, rewrites, or pre-translation under your review, click any <b>AI</b> badge to compare your edits with the original suggestion, or hide Local AI anytime from the <b>View</b> menu.</p>
    <p>Everything stays 100% on your computer with no account or API key, whether you use built-in browser AI (Google's Gemma 4) or connect a local AI app such as LM Studio, Jan, or Ollama.</p>
    <p>Click the microphone icon (or press <b>Shift</b> twice) to dictate straight into a segment, or speak post-editing changes when AI is connected, with all speech recognition running locally and privately in your browser.</p>
    <p>Export your finished file anytime from the <b>File</b> menu using <b>Export final file</b>, or choose <b>Save AlgoLoc project</b> in the same menu to keep an <b>.algoloc</b> bundle with your file, translation memory, and glossary.</p>
    <p>When a project spans several files, drop them together (or a folder) or use <b>Add files to project</b> under <b>File</b>: switch files from the top bar, search or replace across every file, run combined <b>QA</b> (including inconsistent translations and optional local AI checks), export a pseudo-translation test copy, and download everything together with <b>Export all files (.zip)</b>.</p>
    <p>To reuse your translation memory or glossary outside AlgoLoc, click <b>Manage</b> in the Translation memory or Glossary panel on the right to edit entries, extract repeated terms, or export standalone <b>TMX</b> and <b>TBX</b> files for other projects or CAT tools.</p>
    <p>When you are ready to explore more, click <b>AlgoLoc</b> in the top-left corner to save automatically and return to the start screen (your tour stays in Recent projects), try the other chips under <b>Supported files</b> (including <b>AlgoLoc project</b>, which opens a ready-made 2-file project with pre-loaded memory, glossary, and review notes), or open the <b>Screenshot LQA</b> tab for visual review.</p>
    <p class="tour-footer">Well, mission complete! If you enjoyed this quest, discover more localization tips, guides, and tools at <a href="https://algomasquetraducir.substack.com" target="_blank" rel="noopener noreferrer">Algo más que traducir</a>.</p>
  </main>
</body>
</html>
`;

/**
 * Escapes XML special characters for text and attribute bodies.
 * @param {string} value
 * @returns {string}
 */
function escapeXml(value) {
    return String(value ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}

/**
 * Builds one WordprocessingML run with optional bold, italic, or underline styling.
 * @param {string} text
 * @param {string} [formats]
 * @returns {string}
 */
function docxRun(text, formats = '') {
    const props = [
        formats.includes('b') ? '<w:b/>' : '',
        formats.includes('i') ? '<w:i/>' : '',
        formats.includes('u') ? '<w:u w:val="single"/>' : ''
    ].join('');
    const rPr = props ? `<w:rPr>${props}</w:rPr>` : '';
    return `<w:r>${rPr}<w:t xml:space="preserve">${escapeXml(text)}</w:t></w:r>`;
}

/**
 * Wraps paragraph entries into a styled WordprocessingML document with clean page margins.
 * @param {Array<{ runs: string, style?: string }>} paragraphs
 * @returns {string}
 */
function docxDocument(paragraphs) {
    const body = paragraphs
        .map(({ runs, style }) => {
            const pPr = style ? `<w:pPr><w:pStyle w:val="${escapeXml(style)}"/></w:pPr>` : '';
            return `<w:p>${pPr}${runs}</w:p>`;
        })
        .join('');
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>${body}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440"/></w:sectPr></w:body>
</w:document>`;
}

/**
 * Builds the 8-segment styled Word localization guide .docx bytes.
 * @returns {Promise<Uint8Array>}
 */
export async function buildTutorialDocxBytes() {
    const zip = new JSZip();
    zip.file('[Content_Types].xml', DOCX_TYPES);
    zip.file('_rels/.rels', DOCX_ROOT_RELS);
    zip.file('word/_rels/document.xml.rels', DOCX_DOCUMENT_RELS);
    zip.file('word/styles.xml', DOCX_STYLES);
    zip.file('word/document.xml', docxDocument([
        {
            style: 'Heading1',
            runs: docxRun('Quick guide to localizing a document')
        },
        {
            runs: docxRun('Before you start translating, read the whole piece once so you understand the ') + docxRun('tone', 'i') + docxRun(', the audience, and any recurring terms.')
        },
        {
            runs: docxRun('Formatting carries meaning in Word files, so pay attention to ') + docxRun('bold', 'b') + docxRun(', ') + docxRun('italic', 'i') + docxRun(', and ') + docxRun('underlined', 'u') + docxRun(' words as you shape each sentence.')
        },
        {
            runs: docxRun('You do not need to copy every style blindly, and you can add ') + docxRun('italics', 'i') + docxRun(' for a foreign word or remove heavy emphasis whenever your language reads better without it.')
        },
        {
            runs: docxRun('If a client sends a ') + docxRun('TMX', 'b') + docxRun(' translation memory or a ') + docxRun('TBX', 'b') + docxRun(' glossary, drop it into the right panel so approved terms and past matches appear automatically.')
        },
        {
            runs: docxRun('Check numbers, dates, and measurements with care, because a small slip like ') + docxRun('10.5', 'b') + docxRun(' instead of ') + docxRun('10,5', 'b') + docxRun(' can mislead readers.')
        },
        {
            runs: docxRun('Open the ') + docxRun('QA', 'b') + docxRun(' tab before exporting your final ') + docxRun('.docx', 'b') + docxRun(' file to catch missing tags, double spaces, or skipped terms.')
        },
        {
            runs: docxRun('When you export from the ') + docxRun('File', 'b') + docxRun(' menu, AlgoLoc keeps the original Word layout, headings, and paragraph styles intact.')
        }
    ]));
    return zip.generateAsync({ type: 'uint8array' });
}

/**
 * Builds the 8-segment SaaS Help Center XLIFF 1.2 XML string.
 * @returns {string}
 */
export function buildTutorialXliff() {
    return `<?xml version="1.0" encoding="UTF-8"?>
<xliff version="1.2" xmlns="urn:oasis:names:tc:xliff:document:1.2">
  <file source-language="en-US" target-language="es-ES" datatype="plaintext" original="help-article">
    <body>
      <trans-unit id="title" maxwidth="40" size-unit="char">
        <source>Sharing a project with your team</source>
        <target></target>
      </trans-unit>
      <trans-unit id="invite">
        <source>Open your workspace and click <ph id="1"/> to invite a teammate by email.</source>
        <target></target>
      </trans-unit>
      <trans-unit id="roles">
        <source>Choose <g id="1">Editor</g> when a teammate needs to edit text, or <g id="2">Reviewer</g> when they only leave comments.</source>
        <target></target>
      </trans-unit>
      <trans-unit id="sync">
        <source>Every change updates automatically, so your whole team sees the latest version <x id="1"/> without sending files back and forth.</source>
        <target></target>
      </trans-unit>
      <trans-unit id="backup">
        <source>Export a backup copy from the <g id="1">File</g> menu anytime you want an offline archive.</source>
        <target></target>
      </trans-unit>
      <trans-unit id="permissions">
        <source>If an invite link stops working, check that the <g id="1">project permissions</g> have not expired.</source>
        <target></target>
      </trans-unit>
      <trans-unit id="consistency">
        <source>Use your <g id="1">glossary</g> and <g id="2">translation memory</g> to keep product labels consistent across help articles.</source>
        <target></target>
      </trans-unit>
      <trans-unit id="support" maxwidth="90" size-unit="char">
        <source>Contact <g id="1">support</g> if a teammate still cannot open a shared folder.</source>
        <target></target>
      </trans-unit>
    </body>
  </file>
</xliff>`;
}

/**
 * Builds the 10-segment Lantern Harbor indie game UI GNU gettext .po string.
 * @returns {string}
 */
export function buildTutorialPo() {
    return `msgid ""
msgstr ""
"Project-Id-Version: lantern-harbor-ui\\n"
"Language: es\\n"
"MIME-Version: 1.0\\n"
"Content-Type: text/plain; charset=UTF-8\\n"
"Content-Transfer-Encoding: 8bit\\n"
"Plural-Forms: nplurals=2; plural=(n != 1);\\n"

#. Main title shown on the game start screen
#: ui/title_screen.gd:8
msgid "Lantern Harbor"
msgstr ""

#. Primary button on the title screen (max 20 characters)
#: ui/title_screen.gd:19
msgid "Start adventure"
msgstr ""

#. Friendly greeting when a saved game loads
#: ui/title_screen.gd:34
msgid "Welcome back, <b>{player}</b>!"
msgstr ""

#. Autosave banner (singular, shown when exactly 1 lantern is lit)
#: ui/hud_banner.gd:14
msgid "1 lantern is glowing along the pier."
msgstr ""

#. Autosave banner (plural, shown when 0 or 2+ lanterns are lit)
#: ui/hud_banner.gd:18
msgid "{count} lanterns are glowing along the pier."
msgstr ""

#. Map progress indicator in the pause menu
#: ui/world_map.gd:42
msgid "Map explored ({percent}%)"
msgstr ""

#. Shop message when the player needs more gold
#: ui/shop_dialog.gd:61
msgid "You need <b>{coins}</b> more coins to buy {item}."
msgstr ""

#. Warning box before overwriting a save file (max 38 chars/line, 2 lines)
#: ui/save_menu.gd:77
msgid "Overwrite save file {number}?"
msgstr ""

#. Audio setting label in the Options menu (max 24 chars)
#: ui/options_menu.gd:23
msgid "Harbor music volume"
msgstr ""

#. Short footer credit on the About screen
#: ui/credits.gd:12
msgid "Localized with AlgoLoc."
msgstr ""
`;
}

/**
 * Builds an 8-row Sunstone Quest game localization .xlsx sample showcasing the
 * multi-column picker, Context/notes column, numeric Max chars / Max lines cells,
 * 40x2 notation, comment-based limit extraction, and a repetition row.
 * All target cells start empty so translators translate from scratch.
 * @returns {Promise<Uint8Array>}
 */
export async function buildTutorialXlsxBytes() {
    const zip = new JSZip();
    /** @type {string[]} */
    const shared = [];
    const addShared = (text) => {
        const str = String(text);
        const existing = shared.indexOf(str);
        if (existing >= 0) return existing;
        shared.push(str);
        return shared.length - 1;
    };

    const strCell = (ref, text) => `<c r="${ref}" t="s"><v>${addShared(text)}</v></c>`;
    const numCell = (ref, num) => `<c r="${ref}"><v>${num}</v></c>`;

    const rows = [
        // Row 1: headers (FIGS multilingual game sheet)
        `<row r="1">${strCell('A1', 'String ID')}${strCell('B1', 'Developer notes')}${strCell('C1', 'English')}${strCell('D1', 'French')}${strCell('E1', 'Italian')}${strCell('F1', 'German')}${strCell('G1', 'Spanish')}${strCell('H1', 'Char limit')}${strCell('I1', 'Line limit')}</row>`,
        // Row 2: title screen button with numeric char limit
        `<row r="2">${strCell('A2', 'btn_start')}${strCell('B2', 'Title screen button (short, 1-2 words)')}${strCell('C2', 'Start quest')}${strCell('D2', '')}${strCell('E2', '')}${strCell('F2', '')}${strCell('G2', '')}${numCell('H2', 16)}</row>`,
        // Row 3: boss cutscene with 40x2 chars x lines notation
        `<row r="3">${strCell('A3', 'boss_intro')}${strCell('B3', 'Final boss cutscene, calm warning')}${strCell('C3', 'The golden gate opens only for the brave.')}${strCell('D3', '')}${strCell('E3', '')}${strCell('F3', '')}${strCell('G3', '')}${strCell('H3', '40x2')}</row>`,
        // Row 4: blacksmith greeting (single sentence) with placeholders + numeric Char limit and Line limit
        `<row r="4">${strCell('A4', 'npc_smith')}${strCell('B4', 'Friendly blacksmith at the village forge')}${strCell('C4', 'Bring me {gold} gold and I will forge your sword, {hero}.')}${strCell('D4', '')}${strCell('E4', '')}${strCell('F4', '')}${strCell('G4', '')}${numCell('H4', 60)}${numCell('I4', 2)}</row>`,
        // Row 5: magic sword with bold formatting tag + char limit
        `<row r="5">${strCell('A5', 'item_sword')}${strCell('B5', 'Inventory description for a magic sword')}${strCell('C5', 'This <b>Sun Sword</b> glows bright in dark caves.')}${strCell('D5', '')}${strCell('E5', '')}${strCell('F5', '')}${strCell('G5', '')}${numCell('H5', 52)}</row>`,
        // Row 6: pause menu button (first occurrence of repeated string)
        `<row r="6">${strCell('A6', 'hud_camp')}${strCell('B6', 'Pause menu button')}${strCell('C6', 'Rest at camp')}${strCell('D6', '')}${strCell('E6', '')}${strCell('F6', '')}${strCell('G6', '')}${numCell('H6', 16)}</row>`,
        // Row 7: comment-based limit parsed directly from Developer notes column
        `<row r="7">${strCell('A7', 'tip_shield')}${strCell('B7', 'Tutorial banner (max 48 chars)')}${strCell('C7', 'Raise your shield before the runes turn red.')}${strCell('D7', '')}${strCell('E7', '')}${strCell('F7', '')}${strCell('G7', '')}</row>`,
        // Row 8: repeated source string (demonstrates Repetitions in Project statistics)
        `<row r="8">${strCell('A8', 'campfire_prompt')}${strCell('B8', 'Campfire interaction prompt')}${strCell('C8', 'Rest at camp')}${strCell('D8', '')}${strCell('E8', '')}${strCell('F8', '')}${strCell('G8', '')}${numCell('H8', 16)}</row>`,
        // Row 9: unlimited end credits thank-you message
        `<row r="9">${strCell('A9', 'credits_note')}${strCell('B9', 'End credits thank-you message')}${strCell('C9', 'Thank you for playing Sunstone Quest!')}${strCell('D9', '')}${strCell('E9', '')}${strCell('F9', '')}${strCell('G9', '')}</row>`
    ];

    const sstItems = shared
        .map((s) => `<si><t xml:space="preserve">${escapeXml(s)}</t></si>`)
        .join('');

    zip.file('[Content_Types].xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
  <Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/>
</Types>`);

    zip.file('_rels/.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`);

    zip.file('xl/_rels/workbook.xml.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings" Target="sharedStrings.xml"/>
</Relationships>`);

    zip.file('xl/workbook.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets>
    <sheet name="GameUI" sheetId="1" r:id="rId1"/>
  </sheets>
</workbook>`);

    zip.file('xl/worksheets/sheet1.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <sheetData>
    ${rows.join('\n    ')}
  </sheetData>
</worksheet>`);

    zip.file('xl/sharedStrings.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="${shared.length}" uniqueCount="${shared.length}">
  ${sstItems}
</sst>`);

    return zip.generateAsync({ type: 'uint8array' });
}

/**
 * Builds the 8-segment InDesign IDML event flyer XML string.
 * @returns {string}
 */
export function buildTutorialIdml() {
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Document xmlns="http://ns.adobe.com/AdobeInDesign/idml/1.0/" DOMVersion="16.0">
  <Story Self="story-event-flyer">
    <ParagraphStyleRange>
      <CharacterStyleRange>
        <Content>Autumn Indie Book and Game Fair</Content>
      </CharacterStyleRange>
    </ParagraphStyleRange>
    <ParagraphStyleRange>
      <CharacterStyleRange>
        <Content>Three days of live talks, playable demos, and local creators in the city center.</Content>
      </CharacterStyleRange>
    </ParagraphStyleRange>
    <ParagraphStyleRange>
      <CharacterStyleRange>
        <Content>Free entry with your badge</Content>
      </CharacterStyleRange>
    </ParagraphStyleRange>
    <ParagraphStyleRange>
      <CharacterStyleRange>
        <Content>Doors open at &lt;b&gt;{time}&lt;/b&gt; every morning at the Old Station Hall.</Content>
      </CharacterStyleRange>
    </ParagraphStyleRange>
    <ParagraphStyleRange>
      <CharacterStyleRange>
        <Content>Hands-on workshops cover writing, art, audio, and localization for small teams.</Content>
      </CharacterStyleRange>
    </ParagraphStyleRange>
    <ParagraphStyleRange>
      <CharacterStyleRange>
        <Content>Seats are limited, so arrive 15 minutes early for front-row talks.</Content>
      </CharacterStyleRange>
    </ParagraphStyleRange>
    <ParagraphStyleRange>
      <CharacterStyleRange>
        <Content>Scan the code on the back to view the full schedule and room map.</Content>
      </CharacterStyleRange>
    </ParagraphStyleRange>
    <ParagraphStyleRange>
      <CharacterStyleRange>
        <Content>See you at Stand &lt;b&gt;{stand}&lt;/b&gt;!</Content>
      </CharacterStyleRange>
    </ParagraphStyleRange>
  </Story>
</Document>`;
}

/** @type {Array<{ source: string, target: string }>} */
const TUTORIAL_TMX_UNITS = [
    {
        source: 'Welcome to AlgoLoc, where your first mission is to translate this text in the right column of row 1 and press <b>Ctrl+Enter</b> to confirm it and move on!',
        target: '¡Te damos la bienvenida a AlgoLoc, donde tu primera misión es traducir este texto en la columna derecha de la fila 1 y pulsar <b>Ctrl+Enter</b> para confirmarlo y avanzar!'
    },
    {
        source: 'Everything you open here stays on your computer, because AlgoLoc runs right in your browser with no account, no cookies or tracking, and no server storing your files.',
        target: 'Todo lo que abres aquí se queda en tu ordenador, porque AlgoLoc funciona directamente en tu navegador, sin cuentas, sin cookies ni seguimiento, y sin servidores que guarden tus archivos.'
    },
    {
        source: 'Your progress saves automatically in this browser (up to 5 recent projects), so you can close the tab and pick up where you left off.',
        target: 'Tu progreso se guarda automáticamente en este navegador (hasta 5 proyectos recientes), así que puedes cerrar la pestaña y retomar donde lo dejaste.'
    },
    {
        source: 'Every time you confirm a segment with <b>Ctrl+Enter</b>, AlgoLoc saves the pair in your translation memory on the right so you can reuse it later or adapt it whenever the context calls for a different phrasing.',
        target: 'Cada vez que confirmas un segmento con <b>Ctrl+Enter</b>, AlgoLoc guarda el par en tu memoria de traducción a la derecha para que puedas reutilizarlo más adelante o adaptarlo cuando el contexto pida otra redacción.'
    },
    {
        source: 'When a new segment matches or resembles a past translation, AlgoLoc shows the match percentage in the side panel so you can insert it and edit what changed.',
        target: 'Cuando un segmento nuevo coincide o se parece a una traducción anterior, AlgoLoc muestra el porcentaje en el panel lateral para que puedas insertarla y editar lo que cambió.'
    },
    {
        source: 'Export your finished file anytime from the <b>File</b> menu using <b>Export final file</b>, or choose <b>Save AlgoLoc project</b> in the same menu to keep an <b>.algoloc</b> bundle with your file, translation memory, and glossary.',
        target: 'Exporta el archivo terminado cuando quieras desde el menú <b>Archivo</b> con <b>Exportar archivo final</b>, o elige <b>Guardar proyecto AlgoLoc</b> en el mismo menú para conservar un paquete <b>.algoloc</b> con tu archivo, tu memoria de traducción y tu glosario.'
    },
    {
        source: 'To reuse your translation memory or glossary outside AlgoLoc, click <b>Manage</b> in the Translation memory or Glossary panel on the right to edit entries, extract repeated terms, or export standalone <b>TMX</b> and <b>TBX</b> files for other projects or CAT tools.',
        target: 'Para reutilizar tu memoria de traducción o glosario fuera de AlgoLoc, haz clic en <b>Gestionar</b> en el panel Memoria de traducción o Glosario a la derecha para editar entradas, extraer términos repetidos o exportar archivos <b>TMX</b> y <b>TBX</b> independientes para otros proyectos o herramientas TAO.'
    },
    {
        source: 'Quick guide to localizing a document',
        target: 'Guía rápida para localizar un documento'
    },
    {
        source: '1 lantern is glowing along the pier.',
        target: '1 farol brilla en el muelle.'
    },
    {
        source: '{count} lanterns are glowing along the pier.',
        target: '{count} faroles brillan en el muelle.'
    },
    {
        source: 'Sharing a project with your team',
        target: 'Compartir un proyecto con tu equipo'
    },
    {
        source: 'Autumn Indie Book and Game Fair',
        target: 'Feria de Otoño del Libro y Videojuego Independiente'
    },
    {
        source: 'Open',
        target: 'Abrir',
        contextKey: 'menu.file.open',
        prevSource: 'Glossary',
        nextSource: 'Open'
    }
];

/** Companion 6-entry .po file bundled in the guided v4 .algoloc tour. */
const TOUR_UI_PO = `msgid ""
msgstr ""
"Project-Id-Version: AlgoLoc Tour\\n"
"Language: es\\n"
"MIME-Version: 1.0\\n"
"Content-Type: text/plain; charset=UTF-8\\n"
"Content-Transfer-Encoding: 8bit\\n"
"Plural-Forms: nplurals=2; plural=(n != 1);\\n"

#. Sidebar navigation heading
msgctxt "nav.glossary"
msgid "Glossary"
msgstr "Glosario"

#. File menu action (matches the bundled TM entry in context: 101%)
msgctxt "menu.file.open"
msgid "Open"
msgstr ""

#. Mission status badge (same word under a different context: triggers Check context)
msgctxt "status.mission.open"
msgid "Open"
msgstr ""

#. Max 20 chars
msgctxt "btn.save_bundle"
msgid "Save project bundle"
msgstr ""

#. Status counter with editable plural forms and protected placeholder
msgctxt "status.files_ready"
msgid "{count} file ready"
msgid_plural "{count} files ready"
msgstr[0] ""
msgstr[1] ""

#. Short helper shown next to the editor
msgctxt "hint.tm_reuse"
msgid "Matches from your translation memory appear on the right."
msgstr ""
`;

/**
 * Builds the 13-unit populated EN-US -> ES-ES TMX memory matching exact, fuzzy,
 * and context-keyed (101% vs Check context) tutorial rows.
 * @returns {string}
 */
export function buildTutorialTmx() {
    const units = TUTORIAL_TMX_UNITS.map(({ source, target, contextKey, prevSource, nextSource }) => {
        const props = [];
        if (prevSource) props.push(`      <prop type="x-context-pre">${escapeXml(prevSource)}</prop>`);
        if (nextSource) props.push(`      <prop type="x-context-post">${escapeXml(nextSource)}</prop>`);
        if (contextKey) props.push(`      <prop type="x-context-key">${escapeXml(contextKey)}</prop>`);
        const propBlock = props.length ? `\n${props.join('\n')}` : '';
        return `    <tu>${propBlock}
      <tuv xml:lang="en-US"><seg>${escapeXml(source)}</seg></tuv>
      <tuv xml:lang="es-ES"><seg>${escapeXml(target)}</seg></tuv>
    </tu>`;
    }).join('\n');

    return `<?xml version="1.0" encoding="UTF-8"?>
<tmx version="1.4">
  <header creationtool="AlgoLoc" creationtoolversion="1.0" datatype="plaintext" segtype="sentence" adminlang="en-US" srclang="en-US" o-tmf="AlgoLoc"></header>
  <body>
${units}
  </body>
</tmx>`;
}

/** @type {Array<{ source: string, target: string, pos: string, definition: string, note?: string }>} */
const TUTORIAL_TBX_ENTRIES = [
    {
        source: 'translation memory',
        target: 'memoria de traducción',
        pos: 'noun',
        definition: 'Saved collection of previously translated pairs reused across documents.'
    },
    {
        source: 'glossary',
        target: 'glosario',
        pos: 'noun',
        definition: 'Approved list of key terms highlighted directly inside source segments.'
    },
    {
        source: 'segment',
        target: 'segmento',
        pos: 'noun',
        definition: 'Individual sentence or unit displayed in the editor for translation.'
    },
    {
        source: 'tag',
        target: 'etiqueta',
        pos: 'noun',
        definition: 'Formatting or code marker kept from the source file, such as bold or link tags.'
    },
    {
        source: 'placeholder',
        target: 'marcador de posición',
        pos: 'noun',
        definition: 'Represents text or numbers added automatically by a game, software, or website.',
        note: 'Keep token names such as {shortcut} or {count} unchanged.'
    },
    {
        source: 'source text',
        target: 'texto de origen',
        pos: 'noun',
        definition: 'Original text shown on the left side of the editor.'
    },
    {
        source: 'localization',
        target: 'localización',
        pos: 'noun',
        definition: 'Adapting text, dates, formatting, and cultural references for a target audience.'
    },
    {
        source: 'local model',
        target: 'modelo local',
        pos: 'noun',
        definition: 'AI model running offline on your own hardware without cloud uploads.',
        note: 'Runs directly in your browser or on your own computer through LM Studio, Jan, or Ollama.'
    }
];

/**
 * Builds the 8-entry populated EN-US -> ES-ES TBX-Basic glossary matching tutorial source terms.
 * @returns {string}
 */
export function buildTutorialTbx() {
    const concepts = TUTORIAL_TBX_ENTRIES.map((entry) => {
        const noteXml = entry.note
            ? `\n            <descrip type="note">${escapeXml(entry.note)}</descrip>`
            : '';
        return `      <conceptEntry>
        <langSec xml:lang="en-US">
          <termSec>
            <term>${escapeXml(entry.source)}</term>
            <termNote type="partOfSpeech">${escapeXml(entry.pos)}</termNote>
            <descrip type="definition">${escapeXml(entry.definition)}</descrip>${noteXml}
          </termSec>
        </langSec>
        <langSec xml:lang="es-ES">
          <termSec><term>${escapeXml(entry.target)}</term></termSec>
        </langSec>
      </conceptEntry>`;
    }).join('\n');

    return `<?xml version="1.0" encoding="UTF-8"?>
<tbx xmlns="urn:iso:std:iso:30042:ed-1" type="TBX-Basic" style="dca">
  <tbxHeader>
    <fileDesc>
      <sourceDesc><p>AlgoLoc tutorial glossary</p></sourceDesc>
    </fileDesc>
  </tbxHeader>
  <text>
    <body>
${concepts}
    </body>
  </text>
</tbx>`;
}

/**
 * Builds the 2-file v4 guided .algoloc bundle:
 * - File 0: algoloc-tour.html (23 segments, segment 0 pre-validated, 1 sample Kudos review note)
 * - File 1: ui-strings.po (6 entries: pre-validated Glossary, 101% vs Check context Open,
 *   Max 20 chars limit, editable plural forms, shared TM/glossary terms)
 * Plus bundled memory.tmx (13 units) and glossary.tbx (8 concepts).
 * @returns {Promise<Uint8Array>}
 */
export async function buildAlgolocTourBytes() {
    const now = Date.now();
    const { entries } = parseHtmlProject(TOUR_HTML);
    const firstTranslation =
        '¡Te damos la bienvenida a AlgoLoc, donde tu primera misión es traducir este texto en la columna derecha de la fila 1 y pulsar <b>Ctrl+Enter</b> para confirmarlo y avanzar!';

    const htmlDocumentBlocks = entries.map((entry, index) => {
        const translation = index === 0 ? firstTranslation : '';
        const wordCountTranslation = translation ? translation.split(/\s+/).filter(Boolean).length : 0;
        const source = entry.sentenceSegments?.[0]?.original ?? entry.msgid;
        const wordCountOriginal = entry.sentenceSegments?.[0]?.wordCountOriginal
            ?? source.split(/\s+/).filter(Boolean).length;

        return {
            ...entry,
            msgstr: translation,
            sentenceSegments: [{
                original: source,
                translation,
                wordCountOriginal,
                wordCountTranslation,
                isTranslated: Boolean(translation)
            }]
        };
    });

    const htmlSegments = htmlDocumentBlocks.map((entry, index) => ({
        blockId: index,
        contextLabel: entry.tagPath || '',
        sentenceIndex: 0,
        source: entry.sentenceSegments[0].original,
        target: entry.sentenceSegments[0].translation,
        joinSuffix: '',
        state: 'normal',
        importFuzzy: false,
        validated: index === 0,
        propagatedFrom: '',
        propagationLocked: false,
        note: '',
        aiDraft: false,
        aiMeta: null,
        reviewPreviousTarget: null
    }));

    const poDocumentBlocks = parsePoContent(TOUR_UI_PO);
    const poSegments = flattenBlocksToSegments(poDocumentBlocks, (key) => key).map((seg) => {
        const isGlossaryNav = seg.source === 'Glossary' && seg.target === 'Glosario';
        return {
            ...seg,
            validated: isGlossaryNav
        };
    });

    const snapshot = {
        version: ALGOLOC_VERSION_MULTI,
        project: {
            name: 'algoloc-tour',
            sourceLang: 'en-US',
            targetLang: 'es-ES',
            createdAt: now,
            aiPreferences: {}
        },
        activeFileIndex: 0,
        files: [
            {
                order: 0,
                fileName: 'algoloc-tour.html',
                relativePath: 'algoloc-tour.html',
                format: 'html',
                sourceEntryPath: 'sources/0-algoloc-tour.html',
                documentBlocks: htmlDocumentBlocks,
                formatState: { currentRawHtml: TOUR_HTML },
                segments: htmlSegments,
                feedback: [
                    {
                        blockId: 0,
                        sentenceIndex: 0,
                        category: 'kudos',
                        severity: 'preferential',
                        comment: 'Clear, natural Spanish phrasing with the bold tag around Ctrl+Enter intact.',
                        createdAt: now,
                        updatedAt: now
                    }
                ]
            },
            {
                order: 1,
                fileName: 'ui-strings.po',
                relativePath: 'ui-strings.po',
                format: 'po',
                sourceEntryPath: 'sources/1-ui-strings.po',
                documentBlocks: poDocumentBlocks,
                formatState: {},
                segments: poSegments,
                feedback: []
            }
        ]
    };

    const zip = new JSZip();
    zip.file('project.json', JSON.stringify(snapshot, null, 2));
    zip.file('sources/0-algoloc-tour.html', TOUR_HTML);
    zip.file('sources/1-ui-strings.po', TOUR_UI_PO);
    zip.file('memory.tmx', buildTutorialTmx());
    zip.file('glossary.tbx', buildTutorialTbx());
    return zip.generateAsync({ type: 'uint8array' });
}
