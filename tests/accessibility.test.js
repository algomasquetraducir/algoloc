// tests/accessibility.test.js
// Accessibility contracts: inline tag/whitespace semantics, target editor ARIA,
// segment announcer, tablist/menu keyboard nav, focus CSS, and dictation hygiene.

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const indexHtml = readFileSync(join(root, 'index.html'), 'utf8');
const styleCss = readFileSync(join(root, 'src/style.css'), 'utf8');

const dom = new JSDOM('<!DOCTYPE html><html><body></body></html>', { url: 'https://algoloc.test/' });
global.window = dom.window;
global.document = dom.window.document;
global.Node = dom.window.Node;
global.Element = dom.window.Element;
global.Text = dom.window.Text;
global.HTMLElement = dom.window.HTMLElement;
global.Event = dom.window.Event;
global.CustomEvent = dom.window.CustomEvent;
global.KeyboardEvent = dom.window.KeyboardEvent;
global.MouseEvent = dom.window.MouseEvent;
global.InputEvent = dom.window.InputEvent;
global.FocusEvent = dom.window.FocusEvent;
global.localStorage = dom.window.localStorage;
global.getSelection = () => dom.window.getSelection();

localStorage.setItem('algoloc_show_spaces', 'true');

const { setState } = await import('../src/core/state.js');
const { t, tp } = await import('../src/core/i18n.js');
const { describeInlineToken } = await import('../src/core/tags/tagA11y.js');
const {
    PO_TAG_PROFILE,
    HTML_TAG_PROFILE,
    XLIFF_TAG_PROFILE,
    OFFICE_TAG_PROFILE
} = await import('../src/core/tags/tagProfiles.js');
const {
    renderInlineTokens,
    renderJoinSuffixRail,
    extractPlainTextFromElement,
    setCanonicalCaretOffset
} = await import('../src/core/inlineTokens.js');
const { renderSourceWithGlossaryHighlights } = await import('../src/core/glossaryMatch.js');
const { syncSegmentStatusA11y, resolveSegmentStatusText } = await import('../src/ui/segmentInsert.js');
const {
    buildMatchAnnouncement,
    scheduleSegmentAnnouncement,
    resetSegmentAnnouncer
} = await import('../src/ui/segmentAnnouncer.js');
const { bindEditorMenus, bindEditorTablist } = await import('../src/ui/editorNavA11y.js');
const {
    getSourceEditorRenderOptions,
    getTargetEditorRenderOptions,
    bindTagEditorEvents
} = await import('../src/ui/tagEditor.js');
const { bindEditorContainerEvents } = await import('../src/ui/editor.js');
const { seedSegmentUndoBaseline, recordSegmentEdit } = await import('../src/core/segmentUndo.js');

let passed = 0;
let failed = 0;

function assert(condition, message) {
    if (condition) {
        passed += 1;
        console.log(`  ✓ ${message}`);
    } else {
        failed += 1;
        console.error(`  ✗ ${message}`);
    }
}

function assertEqual(actual, expected, message) {
    assert(actual === expected, `${message} (expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)})`);
}

console.log('\n── accessibility.test.js ──\n');

console.log('1. describeInlineToken & chip ARIA (EN + ES)');
{
    setState({ currentLanguage: 'en' });
    assertEqual(
        describeInlineToken('{count}', PO_TAG_PROFILE.classify('{count}')),
        'Placeholder count',
        'PO variable EN'
    );
    assertEqual(
        describeInlineToken('<b>', OFFICE_TAG_PROFILE.classify('<b>')),
        'Start bold',
        'Office bold open EN'
    );
    assertEqual(
        describeInlineToken('</b>', OFFICE_TAG_PROFILE.classify('</b>')),
        'End bold',
        'Office bold close EN'
    );
    assertEqual(
        describeInlineToken('<br/>', HTML_TAG_PROFILE.classify('<br/>')),
        'Line break tag',
        'HTML line break EN'
    );
    assertEqual(
        describeInlineToken('<ph id="1"/>', XLIFF_TAG_PROFILE.classify('<ph id="1"/>')),
        'Tag ph 1',
        'XLIFF standalone ph EN'
    );
    assertEqual(
        describeInlineToken('<g id="2">', XLIFF_TAG_PROFILE.classify('<g id="2">')),
        'Opening tag g 2',
        'XLIFF opening g EN'
    );
    assertEqual(
        describeInlineToken('</g>', XLIFF_TAG_PROFILE.classify('</g>')),
        'Closing tag g',
        'XLIFF closing g EN'
    );

    setState({ currentLanguage: 'es' });
    assertEqual(
        describeInlineToken('{count}', PO_TAG_PROFILE.classify('{count}')),
        'Variable count',
        'PO variable ES'
    );
    assertEqual(
        describeInlineToken('<b>', OFFICE_TAG_PROFILE.classify('<b>')),
        'Inicio de negrita',
        'Office bold open ES'
    );
    assertEqual(
        describeInlineToken('<ph id="1"/>', XLIFF_TAG_PROFILE.classify('<ph id="1"/>')),
        'Etiqueta ph 1',
        'XLIFF standalone ph ES'
    );
    setState({ currentLanguage: 'en' });
}

console.log('\n2. Chips render role="img" and whitespace markers drop title="Space"');
{
    const targetOpts = getTargetEditorRenderOptions();
    const html = renderInlineTokens('Hello <b>world</b> {name}\u00A0!', HTML_TAG_PROFILE, {
        ...targetOpts,
        showSpaces: true
    });
    const box = document.createElement('div');
    box.innerHTML = html;

    const chips = [...box.querySelectorAll('.inline-tag, .inline-var')];
    assertEqual(chips.length, 3, 'renders 3 inline chips');
    assert(chips.every((chip) => chip.getAttribute('role') === 'img'), 'all chips carry role="img"');
    assertEqual(chips[0].getAttribute('aria-label'), 'Start bold', 'first chip speaks Start bold');
    assertEqual(chips[1].getAttribute('aria-label'), 'End bold', 'second chip speaks End bold');
    assertEqual(chips[2].getAttribute('aria-label'), 'Placeholder name', 'var chip speaks Placeholder name');

    const visSpaces = [...box.querySelectorAll('.vis-space, .vis-nbsp, .vis-tab')];
    assert(visSpaces.length >= 2, 'renders visible space/nbsp markers');
    assert(visSpaces.every((el) => !el.hasAttribute('title')), 'whitespace spans have no title attribute');
    assert(visSpaces.every((el) => !el.hasAttribute('aria-hidden')), 'editable whitespace spans stay visible to preserve word boundaries');
    assertEqual(extractPlainTextFromElement(box, HTML_TAG_PROFILE), 'Hello <b>world</b> {name}\u00A0!', 'canonical round-trip intact');

    const railHtml = renderJoinSuffixRail(' ', true);
    assert(!railHtml.includes('title="Space"'), 'join rail has no title="Space"');
    assert(railHtml.includes('aria-hidden="true"'), 'join rail remains aria-hidden');

    const srcOpts = getSourceEditorRenderOptions();
    const glossaryHtml = renderSourceWithGlossaryHighlights(
        'Save {file} now',
        [{ start: 0, end: 4, matchedText: 'Save', entry: { id: 1, term: 'Save', target: 'Guardar' } }],
        PO_TAG_PROFILE,
        {
            showSpaces: true,
            chipAriaLabel: srcOpts.chipAriaLabel,
            buildChipAriaLabel: srcOpts.buildChipAriaLabel
        }
    );
    assert(!glossaryHtml.includes('title="Space"'), 'glossary source highlight drops title="Space"');
    assert(glossaryHtml.includes('role="img"'), 'glossary source chip has role="img"');
    assert(glossaryHtml.includes('aria-label="Placeholder file"'), 'glossary source chip keeps token label');
}

console.log('\n3. CSS decorative alt-text and focus-visible rules');
{
    assert(styleCss.includes("content: '·' / '';"), 'CSS hides vis-space dot from accessibility tree');
    assert(styleCss.includes("content: 'NBSP' / '';"), 'CSS hides vis-nbsp label from accessibility tree');
    assert(styleCss.includes("content: '→' / '';"), 'CSS hides vis-tab arrow from accessibility tree');
    assert(styleCss.includes('.menu-btn:focus-visible'), 'CSS defines .menu-btn:focus-visible');
    assert(styleCss.includes('.btn-format:focus-visible'), 'CSS defines .btn-format:focus-visible');
    assert(styleCss.includes('.status-check-btn:focus-visible'), 'CSS defines .status-check-btn:focus-visible');
    assert(styleCss.includes('.status-propagate-btn:focus-visible'), 'CSS defines .status-propagate-btn:focus-visible');
    assert(styleCss.includes('.dropdown:hover:not(.is-hover-suppressed)'), 'CSS supports Escape hover suppression');
}

console.log('\n4. Target editor ARIA & syncSegmentStatusA11y');
{
    const row = document.createElement('div');
    row.className = 'segment-row';
    row.dataset.segmentId = '42';
    row.dataset.validated = 'false';
    row.dataset.targetPlain = '';
    row.innerHTML = `
      <div class="text-box source-readonly" id="seg-src-42">Save file</div>
      <div class="text-box target-editor" contenteditable="true" role="textbox" aria-multiline="true" aria-label="${t('editor_target_textbox_aria', { num: 3 })}" aria-describedby="seg-src-42 seg-status-42"></div>
      <span class="visually-hidden" id="seg-status-42" data-segment-status-sr>${resolveSegmentStatusText(false, '')}</span>
    `;
    const target = row.querySelector('.target-editor');
    assertEqual(target.getAttribute('role'), 'textbox', 'target has role="textbox"');
    assertEqual(target.getAttribute('aria-multiline'), 'true', 'target has aria-multiline="true"');
    assertEqual(target.getAttribute('aria-label'), 'Segment 3, target', 'target has localized aria-label');
    assertEqual(target.getAttribute('aria-describedby'), 'seg-src-42 seg-status-42', 'target links source + status via aria-describedby');
    assertEqual(row.querySelector('#seg-status-42').textContent, 'Empty', 'initial status is Empty');

    row.dataset.targetPlain = 'Guardar';
    syncSegmentStatusA11y(row);
    assertEqual(row.querySelector('#seg-status-42').textContent, 'Draft', 'status updates to Draft');

    row.dataset.validated = 'true';
    syncSegmentStatusA11y(row);
    assertEqual(row.querySelector('#seg-status-42').textContent, 'Validated', 'status updates to Validated');

    row.dataset.validated = 'false';
    syncSegmentStatusA11y(row);
    assertEqual(row.querySelector('#seg-status-42').textContent, 'Draft', 'unvalidating returns status to Draft');
}

console.log('\n5. Polite segment announcer (pluralization, deduplication, cancellation)');
{
    setState({ currentLanguage: 'en' });
    assertEqual(buildMatchAnnouncement([], []), '', 'silent when no TM or glossary hits');
    assertEqual(
        buildMatchAnnouncement([{ score: 94.6 }], [{ term: 'a' }]),
        '1 TM match, 95%. 1 glossary term.',
        'singular TM + glossary EN'
    );
    assertEqual(
        buildMatchAnnouncement([{ score: 78 }, { score: 100 }], [{ term: 'a' }, { term: 'b' }]),
        '2 TM matches, best 100%. 2 glossary terms.',
        'plural TM + glossary EN'
    );

    setState({ currentLanguage: 'es' });
    assertEqual(
        buildMatchAnnouncement([{ score: 95 }], [{ term: 'a' }, { term: 'b' }]),
        '1 coincidencia de memoria, 95 %. 2 términos del glosario.',
        'Spanish TM + glossary announcement with space before %'
    );
    setState({ currentLanguage: 'en' });

    const announcer = document.createElement('div');
    announcer.id = 'editor-segment-announcer';
    document.body.appendChild(announcer);
    resetSegmentAnnouncer();

    let activeKey = '0-0';
    let tmMatches = [{ score: 90 }];
    let glossaryMatches = [];

    let resolveSlow;
    const slowPromise = new Promise((res) => { resolveSlow = res; });

    // Rapid switch: 0-0 starts, then user moves to 0-1 before 0-0 settles.
    const first = scheduleSegmentAnnouncement('0-0', slowPromise, {
        getTmMatches: () => tmMatches,
        getGlossaryMatches: () => glossaryMatches,
        getActiveKey: () => activeKey,
        announcerEl: announcer
    });

    activeKey = '0-1';
    tmMatches = [{ score: 100 }, { score: 85 }];
    glossaryMatches = [{ term: 'file' }];

    const second = await scheduleSegmentAnnouncement('0-1', Promise.resolve(), {
        getTmMatches: () => tmMatches,
        getGlossaryMatches: () => glossaryMatches,
        getActiveKey: () => activeKey,
        announcerEl: announcer
    });

    assertEqual(second, true, 'latest segment announces');
    assertEqual(announcer.textContent, '2 TM matches, best 100%. 1 glossary term.', 'announcer shows latest segment summary');

    resolveSlow();
    const firstSettled = await first;
    assertEqual(firstSettled, false, 'stale segment announcement cancelled');
    assertEqual(announcer.textContent, '2 TM matches, best 100%. 1 glossary term.', 'stale promise did not overwrite announcer');

    const repeat = await scheduleSegmentAnnouncement('0-1', Promise.resolve(), {
        getTmMatches: () => tmMatches,
        getGlossaryMatches: () => glossaryMatches,
        getActiveKey: () => activeKey,
        announcerEl: announcer
    });
    assertEqual(repeat, false, 're-activating same segment does not chatter');
    announcer.remove();
}

console.log('\n6. index.html ARIA structure + tablist & menu keyboard navigation');
{
    const shellDom = new JSDOM(indexHtml, { url: 'https://algoloc.test/' });
    const shellDoc = shellDom.window.document;
    // Mount real shell fragments into global document for keyboard testing.
    const menuBar = document.importNode(shellDoc.querySelector('#editor-app .menu-bar'), true);
    const paneRight = document.importNode(shellDoc.querySelector('#pane-right'), true);
    document.body.appendChild(menuBar);
    document.body.appendChild(paneRight);

    assert(Boolean(shellDoc.getElementById('editor-segment-announcer')), 'index.html includes #editor-segment-announcer');
    assert(!shellDoc.getElementById('aiSetupWizardModal'), 'index.html removed legacy #aiSetupWizardModal');
    const lmModal = shellDoc.getElementById('lmStudioModal');
    assert(
        lmModal?.getAttribute('role') === 'dialog' &&
            lmModal?.getAttribute('aria-modal') === 'true' &&
            lmModal?.getAttribute('aria-labelledby') === 'lmStudioModalTitle',
        'index.html #lmStudioModal has dialog ARIA contract'
    );
    assert(Boolean(shellDoc.getElementById('settingsLocalStorageSection')), 'index.html includes #settingsLocalStorageSection');
    assert(
        Boolean(shellDoc.getElementById('settingsDeleteGemmaBtn')?.getAttribute('aria-label')) &&
            Boolean(shellDoc.getElementById('settingsDeleteWhisperBtn')?.getAttribute('aria-label')) &&
            shellDoc.getElementById('settingsDeleteGemmaBtn')?.getAttribute('aria-label') !==
                shellDoc.getElementById('settingsDeleteWhisperBtn')?.getAttribute('aria-label'),
        'settings Delete Gemma and Delete Whisper buttons have disambiguated aria-labels'
    );
    assertEqual(paneRight.querySelector('#tab-tm-glos')?.getAttribute('role'), 'tabpanel', '#tab-tm-glos has role="tabpanel"');
    assertEqual(paneRight.querySelector('#tab-btn-tm-glossary')?.getAttribute('aria-controls'), 'tab-tm-glos', 'TM tab controls #tab-tm-glos');
    assertEqual(paneRight.querySelector('#tab-qa')?.getAttribute('aria-labelledby'), 'tab-btn-qa', '#tab-qa labelledby tab button');

    const tabButtons = [...paneRight.querySelectorAll('[data-editor-tab]')];
    const activateTab = (tabId) => {
        tabButtons.forEach((btn) => {
            const active = btn.getAttribute('data-editor-tab') === tabId;
            btn.classList.toggle('active', active);
            btn.setAttribute('aria-selected', active ? 'true' : 'false');
            btn.setAttribute('tabindex', active ? '0' : '-1');
        });
    };
    bindEditorTablist(paneRight.querySelector('[role="tablist"]'), activateTab);

    const tmTab = paneRight.querySelector('#tab-btn-tm-glossary');
    const qaTab = paneRight.querySelector('#tab-btn-qa');
    const aiTab = paneRight.querySelector('#tab-btn-ai');
    tmTab.focus();
    // Review tab is hidden, so ArrowRight from TM/Glossary must skip Review and land on QA.
    tmTab.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    assertEqual(document.activeElement, qaTab, 'ArrowRight on tablist skips hidden Review tab and focuses QA');
    assertEqual(qaTab.getAttribute('aria-selected'), 'true', 'QA tab selected on ArrowRight');
    assertEqual(qaTab.getAttribute('tabindex'), '0', 'QA tab gets roving tabindex=0');
    assertEqual(tmTab.getAttribute('tabindex'), '-1', 'TM tab gets tabindex=-1');

    assertEqual(aiTab.hidden, false, 'Local AI tab is visible by default');
    qaTab.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true }));
    assertEqual(document.activeElement, aiTab, 'End focuses last visible tab (Local AI)');
    aiTab.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true }));
    assertEqual(document.activeElement, tmTab, 'Home focuses first visible tab (TM/Glossary)');

    // Dropdown menus
    bindEditorMenus(menuBar);
    const fileBtn = menuBar.querySelector('#editor-file-menu-btn');
    const fileDropdown = fileBtn.closest('.dropdown');
    const fileOpenItem = menuBar.querySelector('#editor-load-file-btn');
    const viewBtn = menuBar.querySelector('#editor-view-menu-btn');
    const viewMenu = menuBar.querySelector('#editor-view-menu');
    const viewPaneItem = menuBar.querySelector('#view-toggle-pane');
    const viewCharsItem = menuBar.querySelector('#editor-count-characters-btn');

    assertEqual(fileBtn.getAttribute('aria-haspopup'), 'menu', 'File trigger has aria-haspopup="menu"');
    assertEqual(fileBtn.getAttribute('aria-expanded'), 'false', 'File trigger starts aria-expanded="false"');
    assertEqual(viewMenu.getAttribute('role'), 'menu', 'View dropdown has role="menu"');
    assertEqual(viewPaneItem.getAttribute('role'), 'menuitemcheckbox', 'View check item has role="menuitemcheckbox"');
    assertEqual(menuBar.querySelector('#editor-export-file-btn')?.getAttribute('aria-disabled'), 'true', 'Disabled File item has aria-disabled="true"');

    fileBtn.focus();
    fileBtn.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    assertEqual(fileBtn.getAttribute('aria-expanded'), 'true', 'ArrowDown sets aria-expanded="true"');
    assert(fileDropdown.classList.contains('is-open'), 'ArrowDown opens File menu');
    assertEqual(document.activeElement, fileOpenItem, 'ArrowDown focuses first enabled File item');

    // Only one enabled item in File menu initially (disabled export/load-project/save-project are skipped).
    fileOpenItem.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    assertEqual(document.activeElement, fileOpenItem, 'ArrowDown skips disabled File items');

    fileOpenItem.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    assertEqual(viewBtn.getAttribute('aria-expanded'), 'true', 'ArrowRight switches to View menu');
    assertEqual(fileBtn.getAttribute('aria-expanded'), 'false', 'ArrowRight closes File menu');
    assertEqual(document.activeElement, viewPaneItem, 'ArrowRight focuses first View item');

    viewPaneItem.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true }));
    assertEqual(document.activeElement, viewCharsItem, 'End focuses last View item');

    viewCharsItem.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    assertEqual(viewBtn.getAttribute('aria-expanded'), 'false', 'Escape closes View menu');
    assert(viewBtn.closest('.dropdown').classList.contains('is-hover-suppressed'), 'Escape suppresses hover reopen');
    assertEqual(document.activeElement, viewBtn, 'Escape returns focus to View trigger');

    menuBar.remove();
    paneRight.remove();
}

console.log('\n7. Dictation hygiene: historyUndo/Redo beforeinput & non-drag selectstart');
{
    setState({ currentFileType: 'docx' });
    const container = document.createElement('div');
    container.id = 'editor-container';
    container.innerHTML = `
      <div class="segment-row state-active" data-block-id="0" data-sentence-index="0" data-validated="false" data-target-plain="hello">
        <div class="text-box source-readonly" id="seg-src-1">hello</div>
        <div class="text-box target-editor" contenteditable="true" role="textbox" aria-multiline="true">hello</div>
        <span class="visually-hidden" id="seg-status-1" data-segment-status-sr>Draft</span>
      </div>
    `;
    document.body.appendChild(container);
    bindEditorContainerEvents();
    bindTagEditorEvents(container);

    const row = container.querySelector('.segment-row');
    const targetBox = container.querySelector('.target-editor');
    seedSegmentUndoBaseline(targetBox, 'hello');
    targetBox.textContent = 'hello world';
    row.dataset.targetPlain = 'hello world';
    recordSegmentEdit(targetBox, 'hello world');
    setCanonicalCaretOffset(targetBox, 11, OFFICE_TAG_PROFILE);

    const undoEvt = new InputEvent('beforeinput', { inputType: 'historyUndo', bubbles: true, cancelable: true });
    targetBox.dispatchEvent(undoEvt);
    assert(undoEvt.defaultPrevented, 'historyUndo beforeinput is intercepted');
    await new Promise((r) => setTimeout(r, 0));
    assertEqual(extractPlainTextFromElement(targetBox, OFFICE_TAG_PROFILE), 'hello', 'historyUndo restores previous canonical text');

    const redoEvt = new InputEvent('beforeinput', { inputType: 'historyRedo', bubbles: true, cancelable: true });
    targetBox.dispatchEvent(redoEvt);
    assert(redoEvt.defaultPrevented, 'historyRedo beforeinput is intercepted');
    await new Promise((r) => setTimeout(r, 0));
    assertEqual(extractPlainTextFromElement(targetBox, OFFICE_TAG_PROFILE), 'hello world', 'historyRedo reapplies canonical text');

    const selectEvt = new Event('selectstart', { bubbles: true, cancelable: true });
    targetBox.dispatchEvent(selectEvt);
    assert(!selectEvt.defaultPrevented, 'programmatic/voice selectstart without pointer drag is not blocked');

    container.remove();
}

console.log(`\naccessibility: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
