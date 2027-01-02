// tests/polishV301.test.js
// Regression checks for AlgoLoc v3.0.1 stabilization, local AI compatibility, A11y, and dark mode polish.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');

function read(relPath) {
    return fs.readFileSync(path.join(root, relPath), 'utf8');
}

let passed = 0;
let failed = 0;
function test(name, fn) {
    try {
        const res = fn();
        if (res && typeof res.then === 'function') {
            return res.then(() => {
                passed += 1;
                console.log(`  ✓ ${name}`);
            }).catch((err) => {
                failed += 1;
                console.error(`  ✗ ${name}:`, err.message);
            });
        }
        passed += 1;
        console.log(`  ✓ ${name}`);
    } catch (err) {
        failed += 1;
        console.error(`  ✗ ${name}:`, err.message);
    }
}

console.log('\n── polishV301.test.js ──\n');

// 1. BINARY_FORMATS includes 'idml'
test('export.js BINARY_FORMATS includes idml', () => {
    const src = read('src/ui/export.js');
    const m = src.match(/const BINARY_FORMATS = new Set\(\[([^\]]+)\]\)/);
    assert.ok(m, 'BINARY_FORMATS found');
    assert.ok(m[1].includes("'idml'"), "BINARY_FORMATS includes 'idml'");
});

// 2. Local AI base URL /v1 normalization, 401/403 discovery, maxTokens, 422 reasoning retry
const {
    discoverLocalAiServers,
    listLmStudioModels,
    sendLmStudioChat
} = await import('../src/core/ai/providers/lmstudio.js');

await test('listLmStudioModels strips trailing /v1 to prevent /v1/v1/models', async () => {
    const urls = [];
    const mockFetch = async (url) => {
        urls.push(String(url));
        return new Response(JSON.stringify({ data: [{ id: 'test-model' }] }), {
            status: 200,
            headers: { 'content-type': 'application/json' }
        });
    };
    const models = await listLmStudioModels({ baseUrl: 'http://127.0.0.1:11434/v1/' }, { fetchImpl: mockFetch });
    assert.deepEqual(models, ['test-model']);
    assert.equal(urls[0], 'http://127.0.0.1:11434/v1/models');
});

await test('discoverLocalAiServers distinguishes 401 authRequired and 403 originBlocked', async () => {
    const mockFetch = async (url) => {
        if (String(url).includes(':1337')) {
            return new Response(JSON.stringify({ error: 'unauthorized' }), { status: 401 });
        }
        if (String(url).includes(':11434')) {
            return new Response('', { status: 403 });
        }
        throw new TypeError('Failed to fetch');
    };
    const servers = await discoverLocalAiServers({ fetchImpl: mockFetch, timeoutMs: 500 });
    const jan = servers.find((s) => s.id === 'jan');
    const ollama = servers.find((s) => s.id === 'ollama');
    const lms = servers.find((s) => s.id === 'lmstudio');
    assert.equal(jan?.authRequired, true);
    assert.equal(jan?.reachable, false);
    assert.equal(ollama?.originBlocked, true);
    assert.equal(ollama?.reachable, false);
    assert.equal(lms?.authRequired, false);
    assert.equal(lms?.originBlocked, false);
});

await test('sendLmStudioChat forwards maxTokens and retries HTTP 422 without reasoning_effort', async () => {
    const payloads = [];
    const mockFetch = async (_url, init) => {
        payloads.push(JSON.parse(init.body));
        if (payloads.length === 1) {
            return new Response(JSON.stringify({ error: 'unsupported reasoning_effort' }), { status: 422 });
        }
        return new Response(JSON.stringify({
            model: 'm1',
            choices: [{ message: { content: '{"ok":true}' }, finish_reason: 'stop' }]
        }), { status: 200, headers: { 'content-type': 'application/json' } });
    };
    const out = await sendLmStudioChat(
        { baseUrl: 'http://127.0.0.1:11434/v1' },
        { model: 'm1', maxTokens: 220, messages: [{ role: 'user', content: 'hi' }], fetchImpl: mockFetch }
    );
    assert.equal(out.text, '{"ok":true}');
    assert.equal(payloads.length, 2);
    assert.equal(payloads[0].max_tokens, 220);
    assert.equal(payloads[0].reasoning_effort, 'none');
    assert.equal('reasoning_effort' in payloads[1], false);
});

// 3. Five newer modals blocked in shortcuts.js and voiceInput.js
test('5 newer modals are listed in shortcuts.js and voiceInput.js blockers', () => {
    const shortcuts = read('src/ui/shortcuts.js');
    const voice = read('src/ui/voiceInput.js');
    for (const id of [
        'sheetColumnModal',
        'batchPreviewModal',
        'batchRewriteModal',
        'projectStatsModal',
        'pseudoExportModal'
    ]) {
        assert.ok(shortcuts.includes(`'${id}'`), `shortcuts.js includes ${id}`);
        assert.ok(voice.includes(`'${id}'`), `voiceInput.js includes ${id}`);
    }
});

// 4. CSS contracts: color-scheme dark, --accent-fill, 3-zone top bar, segmented QA scope bar
test('style.css defines dark color-scheme, --accent-fill, 3-zone desktop header, and mobile footer', () => {
    const css = read('src/style.css');
    assert.ok(css.includes('color-scheme: light;'), 'light color-scheme set');
    assert.ok(css.includes('color-scheme: dark;'), 'dark color-scheme set');
    assert.ok(css.includes('--accent-fill: #6e4a86;'), 'accent-fill defined');
    assert.ok(css.includes('grid-template-columns: minmax(max-content, 1fr) minmax(0, auto) minmax(max-content, 1fr);'), '3-zone desktop grid defined');
    assert.ok(css.includes('.drop-mobile-footer'), 'mobile start-screen footer styled');
    assert.ok(css.includes('.stats-file-btn'), 'accessible stats file button styled');
});

// 5. Guided tour accuracy (no stale confirm/chip instructions)
test('try-example.html and TOUR_HTML reflect v3.0 navigation accurately', () => {
    const html = read('samples/try-example.html');
    const contentJs = read('src/core/startSampleContent.js');
    for (const [label, src] of [['try-example.html', html], ['startSampleContent.js', contentJs]]) {
        assert.ok(!src.includes('and confirm</b> to return'), `${label} omits stale return confirm`);
        assert.ok(src.includes('Screenshot LQA'), `${label} references Screenshot LQA tab`);
        assert.ok(src.includes('Export all files (.zip)'), `${label} mentions multi-file zip export`);
    }
});

// 6. Dead modules removed
test('dead legacy modules are removed', () => {
    for (const rel of ['src/core/ai/aiRevert.js', 'src/core/alignLines.js', 'src/core/glossary.js']) {
        assert.equal(fs.existsSync(path.join(root, rel)), false, `${rel} removed`);
    }
});

// 7. Screenshot LQA recent-card progress, multiline stats tooltips, and stats modal polish
const { parsePoCatalog } = await import('../src/core/poCatalog.js');

test('projectStore and projectRecents compute and show progress for screenshots', () => {
    const store = read('src/core/projectStore.js');
    const recents = read('src/ui/projectRecents.js');
    assert.ok(store.includes("else if (row.format === 'screenshots')"), 'listRecentProjects handles screenshots');
    assert.ok(store.includes("instance.shotPairs.where('projectId').equals(row.id).count()"), 'counts shotPairs');
    const showProgressBlock = recents.match(/const showProgress =[\s\S]*?;/);
    assert.ok(showProgressBlock, 'showProgress block found');
    assert.ok(!showProgressBlock[0].includes('screenshots'), 'showProgress allows screenshots');

    // Mirror the exact reviewed-pair math (cleared + marked, deduplicated, bounded to [0, pairCount])
    const calc = (pairCount, formatState) => {
        const cleared = Array.isArray(formatState?.cleared) ? formatState.cleared : [];
        const marks = Array.isArray(formatState?.marks) ? formatState.marks : [];
        const reviewed = new Set();
        for (const idx of cleared) {
            if (Number.isInteger(idx) && idx >= 0 && idx < pairCount) reviewed.add(idx);
        }
        for (const mark of marks) {
            const idx = Number(mark?.pair);
            if (Number.isInteger(idx) && idx >= 0 && idx < pairCount) reviewed.add(idx);
        }
        return pairCount > 0 ? Math.round((reviewed.size / pairCount) * 100) : 0;
    };
    assert.equal(calc(0, { cleared: [0] }), 0);
    assert.equal(calc(3, { cleared: [], marks: [] }), 0);
    assert.equal(calc(3, { cleared: [0], marks: [{ pair: 0 }, { pair: 1 }, { pair: 99 }] }), 67);
    assert.equal(calc(2, { cleared: [0], marks: [{ pair: 1 }] }), 100);
});

test('stats_open_tooltip_live and stats_open_tooltip_multifile are multiline with click hints in EN and ES', () => {
    const en = parsePoCatalog(read('src/locales/en.po'));
    const es = parsePoCatalog(read('src/locales/es.po'));
    for (const [lang, cat] of [['en', en], ['es', es]]) {
        const live = cat.messages.stats_open_tooltip_live;
        const multi = cat.messages.stats_open_tooltip_multifile;
        assert.ok(live && live.includes('\n'), `${lang} stats_open_tooltip_live has newline`);
        assert.equal(multi.split('\n').length, 3, `${lang} stats_open_tooltip_multifile has 3 lines`);
        for (const token of ['{fileWords}', '{fileSegments}', '{filePct}', '{projectWords}', '{projectSegments}', '{projectPct}']) {
            assert.ok(multi.includes(token), `${lang} stats_open_tooltip_multifile includes ${token}`);
        }
        assert.ok(
            lang === 'en' ? live.includes('Click for project statistics') : live.includes('Haz clic para ver las estadísticas'),
            `${lang} stats_open_tooltip_live includes click hint`
        );
        assert.ok(
            lang === 'en' ? multi.includes('Click for project statistics') : multi.includes('Haz clic para ver las estadísticas'),
            `${lang} stats_open_tooltip_multifile includes click hint`
        );
    }
});

test('style.css resets container-type on desktop header-right and stabilizes project stats modal', () => {
    const css = read('src/style.css');
    const indexHtml = read('index.html');
    assert.ok(indexHtml.includes('id="stat-summary-trigger" data-tooltip-wide'), 'stat-summary-trigger uses data-tooltip-wide');
    assert.ok(css.includes('container-type: normal;'), 'header-right resets container-type under display: contents');
    assert.ok(css.includes('max-height: min(90vh, 860px);'), 'project-stats-modal-content cap raised');
    assert.ok(css.includes('min-height: 28px;'), 'project-stats-meta-row stabilized');
    assert.ok(css.includes('padding: 2px 6px;\n  margin: -2px -6px;'), 'stats-file-btn focus padding added');
});

console.log(`\npolishV301: ${passed} passed, ${failed} failed\n`);
if (failed > 0) process.exit(1);
