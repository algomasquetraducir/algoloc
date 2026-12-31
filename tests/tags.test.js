// tests/tags.test.js
// Tag profile classification, format mapping, and extractTags ordering.

import {
    DEFAULT_TAG_PROFILE,
    PO_TAG_PROFILE,
    HTML_TAG_PROFILE,
    XLIFF_TAG_PROFILE,
    OFFICE_TAG_PROFILE,
    SPREADSHEET_TAG_PROFILE,
    getTagProfileForFormat,
    compileTokenPattern
} from '../src/core/tags/tagProfiles.js';
import { extractTags, containsInlineTokens, renderInlineTokens } from '../src/core/inlineTokens.js';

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

function assertEqual(actual, expected, message) {
    assert(actual === expected, `${message} (expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)})`);
}

console.log('\ngetTagProfileForFormat');
{
    assertEqual(getTagProfileForFormat('po').id, 'po', 'po format');
    assertEqual(getTagProfileForFormat('html').id, 'html', 'html format');
    assertEqual(getTagProfileForFormat('xliff').id, 'xliff', 'xliff format');
    assertEqual(getTagProfileForFormat('docx').id, 'office', 'docx → office');
    assertEqual(getTagProfileForFormat('unknown').id, 'po', 'unknown → default po');
    assertEqual(getTagProfileForFormat().id, 'po', 'missing → default po');
}

console.log('\nDEFAULT_TAG_PROFILE === PO_TAG_PROFILE');
{
    assert(DEFAULT_TAG_PROFILE === PO_TAG_PROFILE, 'default is PO profile');
    assertEqual(DEFAULT_TAG_PROFILE.supportsFormatting, false, 'PO does not support formatting toolbar');
}

console.log('\nextractTags — PO profile ordering');
{
    const text = 'The <color=purple>Western Hero</color> meets {player}.';
    const tags = extractTags(text, PO_TAG_PROFILE);

    assertEqual(tags.length, 3, 'three tokens');
    assertEqual(tags[0].token, '<color=purple>', 'first opener');
    assertEqual(tags[0].kind, 'tag-open', 'opener kind');
    assertEqual(tags[0].tagClass, 'structural', 'opener class');
    assertEqual(tags[0].tagId, 'color', 'opener id');
    assertEqual(tags[0].index, 4, 'opener index');

    assertEqual(tags[1].token, '</color>', 'closing tag');
    assertEqual(tags[1].kind, 'tag-close', 'closer kind');
    assertEqual(tags[1].tagId, 'color', 'closer id');

    assertEqual(tags[2].token, '{player}', 'variable');
    assertEqual(tags[2].kind, 'var', 'var kind');
    assertEqual(tags[2].tagId, 'player', 'var id');
}

console.log('\nextractTags — HTML profile');
{
    const text = 'Click <a href="https://example.com">here</a> for <b>bold</b> text.';
    const tags = extractTags(text, HTML_TAG_PROFILE);

    assertEqual(tags.length, 4, 'four tokens');
    assertEqual(tags[0].kind, 'tag-open', 'anchor open');
    assertEqual(tags[0].tagClass, 'structural', 'anchor structural');
    assertEqual(tags[1].kind, 'tag-close', 'anchor close');
    assertEqual(tags[2].kind, 'format-open', 'bold open');
    assertEqual(tags[2].tagClass, 'format', 'bold format class');
    assertEqual(tags[3].kind, 'format-close', 'bold close');
    assert(HTML_TAG_PROFILE.supportsFormatting, 'HTML supports formatting');
}

console.log('\nextractTags — HTML strong, em, br, span');
{
    const text = 'Hi <strong>x</strong><br><span class="a">y</span> and <em>z</em>.';
    const tags = extractTags(text, HTML_TAG_PROFILE);

    assertEqual(tags.length, 7, 'seven html tokens');
    assertEqual(tags[0].token, '<strong>', 'strong opener');
    assertEqual(tags[0].kind, 'format-open', 'strong format');
    assertEqual(tags[2].token.toLowerCase(), '<br>', 'br token');
    assertEqual(tags[2].kind, 'self-closing', 'br self-closing');
    assertEqual(tags[3].kind, 'tag-open', 'span open');
    assert(tags[3].token.startsWith('<span '), 'span attrs kept');
    assertEqual(tags[5].token, '<em>', 'em opener');
}

console.log('\nextractTags — HTML img self-closing');
{
    const text = 'See <img src="assets/diagram.png"> below.';
    const tags = extractTags(text, HTML_TAG_PROFILE);
    assertEqual(tags.length, 1, 'one img token');
    assertEqual(tags[0].kind, 'self-closing', 'img self-closing');
    assert(tags[0].token.includes('src="assets/diagram.png"'), 'img src preserved');
}

console.log('\nextractTags — HTML extended inline and embed tags');
{
    const text = [
        'Use <sub>2</sub> and <mark>note</mark>.',
        'Press <kbd>Enter</kbd> for <code>save()</code>.',
        'See <abbr title="API">API</abbr> at <time datetime="2026-06-28">June 28</time>.',
        'A <cite>Source</cite> said <q cite="https://example.com">hello</q>.',
        'Was <s>old</s> now <del>gone</del> and <ins>new</ins>.',
        'Break<hr>here<wbr>word.',
        '<video src="a.mp4"></video><audio src="a.mp3"></audio>',
        '<source src="a.webm" type="video/webm"><track kind="captions" src="en.vtt">',
        '<svg viewBox="0 0 10 10"><path d="M0 0"/></svg>',
        '<iframe src="https://example.com"></iframe><embed src="x.swf">',
        '<object data="x.pdf"></object><math><mi>x</mi></math>'
    ].join(' ');

    const tags = extractTags(text, HTML_TAG_PROFILE);
    const kinds = new Set(tags.map((t) => t.token.replace(/<\/?([a-z0-9]+).*/i, '$1').toLowerCase()));

    assert(tags.some((t) => t.token === '<sub>'), 'sub open');
    assert(tags.some((t) => t.token === '<mark>'), 'mark open');
    assert(tags.some((t) => t.token === '<kbd>'), 'kbd open');
    assert(tags.some((t) => t.token.startsWith('<abbr ')), 'abbr with attrs');
    assert(tags.some((t) => t.token.startsWith('<time ')), 'time with attrs');
    assert(tags.some((t) => t.token === '<cite>'), 'cite open');
    assert(tags.some((t) => t.token.startsWith('<q ')), 'q with attrs');
    assert(tags.some((t) => t.token === '<del>'), 'del open');
    assert(tags.some((t) => t.token.toLowerCase() === '<hr>'), 'hr self-closing');
    assert(tags.some((t) => t.token.toLowerCase() === '<wbr>'), 'wbr self-closing');
    assert(tags.some((t) => t.token.startsWith('<video ')), 'video open');
    assert(tags.some((t) => t.token.startsWith('<source ')), 'source self-closing');
    assert(tags.some((t) => t.token.startsWith('<track ')), 'track self-closing');
    assert(tags.some((t) => t.token.startsWith('<svg ')), 'svg open');
    assert(tags.some((t) => t.token === '</svg>'), 'svg close');
    assert(tags.some((t) => t.token.startsWith('<iframe ')), 'iframe open');
    assert(tags.some((t) => t.token.startsWith('<embed ')), 'embed self-closing');
    assert(tags.some((t) => t.token.startsWith('<object ')), 'object open');
    assert(tags.some((t) => t.token === '<math>'), 'math open');
    assert(!kinds.has('path'), 'svg inner path stays plain text (outer svg protected only)');
}

console.log('\ncontainsInlineTokens — HTML strong and span');
{
    assert(containsInlineTokens('A <strong>b</strong> c', HTML_TAG_PROFILE), 'strong recognized');
    assert(containsInlineTokens('A <span class="x">b</span>', HTML_TAG_PROFILE), 'span recognized');
    assert(!containsInlineTokens('<color=red>x</color>', HTML_TAG_PROFILE), 'html ignores PO color tags');
}

console.log('\nextractTags — XLIFF profile');
{
    const text = 'Word<ph id="1"/> and <g id="2">group</g> plus <x id="3"/> end.';
    const tags = extractTags(text, XLIFF_TAG_PROFILE);

    assertEqual(tags.length, 4, 'four xliff tokens');
    assertEqual(tags[0].kind, 'self-closing', 'ph self-closing');
    assertEqual(tags[0].tagId, '1', 'ph id preserved');
    assertEqual(tags[1].kind, 'tag-open', 'g open');
    assertEqual(tags[1].tagId, '2', 'g id preserved');
    assertEqual(tags[2].kind, 'tag-close', 'g close');
    assertEqual(tags[3].kind, 'self-closing', 'x self-closing');
    assertEqual(tags[3].tagName, 'x', 'x tag name');
}

console.log('\nextractTags — Office profile');
{
    const text = 'Mixed <b>bold</b> and <i>italic</i>.';
    const tags = extractTags(text, OFFICE_TAG_PROFILE);

    assertEqual(tags.length, 4, 'four office tokens');
    assertEqual(tags[0].tagClass, 'format', 'b is format');
    assertEqual(tags[1].tagClass, 'format', 'close b is format');
    assert(OFFICE_TAG_PROFILE.formattingTags.includes('b'), 'b in formattingTags');
}

console.log('\nextractTags — game PO without equals sign');
{
    const text = 'Use <red>danger</red> and line<break/> here.';
    const tags = extractTags(text, PO_TAG_PROFILE);

    assertEqual(tags.length, 3, 'three game tokens');
    assertEqual(tags[0].token, '<red>', 'red opener');
    assertEqual(tags[0].kind, 'tag-open', 'red open kind');
    assertEqual(tags[1].token, '</red>', 'red closer');
    assertEqual(tags[2].kind, 'self-closing', 'break self-closing');
}

console.log('\ncontainsInlineTokens — profile-specific');
{
    assert(containsInlineTokens('<color=red>text</color>', PO_TAG_PROFILE), 'PO color tag');
    assert(!containsInlineTokens('plain text', PO_TAG_PROFILE), 'PO plain text');
    assert(containsInlineTokens('<b>bold</b>', OFFICE_TAG_PROFILE), 'office bold');
    assert(!containsInlineTokens('<color=red>', OFFICE_TAG_PROFILE), 'office ignores PO tags');
}

console.log('\nrenderInlineTokens — chip metadata (PO default)');
{
    const html = renderInlineTokens('Hi {name} and <color=blue>x</color>.');
    assert(html.includes('data-tag-kind="var"'), 'var kind attr');
    assert(html.includes('data-tag-class="structural"'), 'structural class attr');
    assert(html.includes('data-tag-id="name"'), 'var id attr');
    assert(html.includes('data-tag-kind="tag-open"'), 'tag-open kind');
    assert(html.includes('data-tag-id="color"'), 'color tag id');
}

console.log('\nextractTags — Spreadsheet profile (XLSX / ODS)');
{
    assertEqual(getTagProfileForFormat('xlsx'), SPREADSHEET_TAG_PROFILE, 'xlsx resolves SPREADSHEET_TAG_PROFILE');
    assertEqual(getTagProfileForFormat('ods'), SPREADSHEET_TAG_PROFILE, 'ods resolves SPREADSHEET_TAG_PROFILE');
    assertEqual(getTagProfileForFormat('docx'), OFFICE_TAG_PROFILE, 'docx stays OFFICE_TAG_PROFILE');
    assertEqual(getTagProfileForFormat('pptx'), OFFICE_TAG_PROFILE, 'pptx stays OFFICE_TAG_PROFILE');
    assertEqual(getTagProfileForFormat('odt'), OFFICE_TAG_PROFILE, 'odt stays OFFICE_TAG_PROFILE');
    assertEqual(getTagProfileForFormat('odp'), OFFICE_TAG_PROFILE, 'odp stays OFFICE_TAG_PROFILE');

    const rich = 'Give {gold} and {{name}} (%1$s, %(count)d) in <b>Sun</b> <color=#ff0000>fire</color><br/>!';
    const tags = extractTags(rich, SPREADSHEET_TAG_PROFILE);
    assertEqual(
        JSON.stringify(tags.map((t) => t.token)),
        JSON.stringify(['{gold}', '{{name}}', '%1$s', '%(count)d', '<b>', '</b>', '<color=#ff0000>', '</color>', '<br/>']),
        'spreadsheet profile extracts braces, printf, Office format, and angle tags'
    );
    assertEqual(tags[0].kind, 'var', '{gold} is var');
    assertEqual(tags[0].tagId, 'gold', '{gold} tagId is gold');
    assertEqual(tags[1].kind, 'var', '{{name}} is var');
    assertEqual(tags[1].tagId, 'name', '{{name}} tagId is name');
    assertEqual(tags[2].kind, 'var', '%1$s is var');
    assertEqual(tags[3].kind, 'var', '%(count)d is var');
    assertEqual(tags[4].tagClass, 'format', '<b> stays format class');
    assertEqual(tags[5].tagClass, 'format', '</b> stays format class');
    assertEqual(tags[6].tagClass, 'structural', '<color=#ff0000> is structural');
    assertEqual(tags[6].kind, 'tag-open', '<color=#ff0000> is tag-open');
    assertEqual(tags[7].kind, 'tag-close', '</color> is tag-close');
    assertEqual(tags[8].kind, 'self-closing', '<br/> is self-closing');
    assert(SPREADSHEET_TAG_PROFILE.supportsFormatting, 'spreadsheet profile supports B/I/U/sup toolbar');
    assert(SPREADSHEET_TAG_PROFILE.formattingTags.includes('b'), 'b in spreadsheet formattingTags');

    // Ensure unsafe/translatable patterns are NOT chipped
    const nonChips = '[Optional] [laughs] 50% off, x < 10 and a < b > c, %sale, {unclosed\nline}';
    assertEqual(extractTags(nonChips, SPREADSHEET_TAG_PROFILE).length, 0, 'brackets, percentages, math, and multiline braces are NOT chipped');

    // Ensure single-capture-group split safety (no undefined entries)
    const parts = rich.split(compileTokenPattern(SPREADSHEET_TAG_PROFILE));
    assert(parts.every((p) => typeof p === 'string'), 'split emits strings only (no undefined inner capture groups)');
    assertEqual(parts.join(''), rich, 'split rejoins losslessly');
}

console.log('\ncompileTokenPattern — fresh instances');
{
    const patternA = compileTokenPattern(PO_TAG_PROFILE);
    const patternB = compileTokenPattern(PO_TAG_PROFILE);
    assert(patternA !== patternB, 'each call returns a new RegExp');
}

console.log(`\n${'─'.repeat(40)}`);
console.log(`Tag profile tests: ${passed}/${passed + failed} passed${failed ? `, ${failed} FAILED` : ''}`);

if (failed > 0) {
    process.exit(1);
}
