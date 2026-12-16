// tests/i18nParity.test.js
// Auto-discovers src/locales/*.po and enforces strict parity, metadata, placeholders,
// translator comments, and zero em dashes against en.po.

import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { parsePoCatalog } from '../src/core/poCatalog.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const localesDir = join(root, 'src/locales');
const poFiles = readdirSync(localesDir).filter((f) => f.endsWith('.po')).sort();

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

function extractVars(str) {
    return [...new Set([...String(str).matchAll(/\{([a-zA-Z0-9_]+)\}/g)].map((m) => m[1]))].sort();
}

const catalogs = new Map();
for (const file of poFiles) {
    const stem = file.slice(0, -3);
    const raw = readFileSync(join(localesDir, file), 'utf8');
    catalogs.set(file, parsePoCatalog(raw, { fallbackCode: stem, stripComments: false }));
}

const en = catalogs.get('en.po');
const enMsgKeys = Object.keys(en.messages).sort();
const enPluralKeys = Object.keys(en.plurals).sort();

console.log(`\ni18nParity — auto-discovered ${poFiles.join(', ')}`);
assert(poFiles.includes('en.po') && poFiles.includes('es.po'), 'ships en.po and es.po');
assert(en.meta.rawEntryCount === enMsgKeys.length + enPluralKeys.length, `no duplicate/overlapping msgctxt in en.po (${en.meta.rawEntryCount})`);
assert(en.meta.fuzzyKeys.length === 0, 'no fuzzy entries in en.po');

const missingComments = [...enMsgKeys, ...enPluralKeys].filter(
    (k) => !en.meta.comments[k] || en.meta.comments[k].length === 0
);
assert(missingComments.length === 0, `every en.po entry has a #. context comment (missing: ${missingComments.length})`);

const enEmDashes = [
    ...enMsgKeys.filter((k) => en.messages[k].includes('—')),
    ...enPluralKeys.filter((k) => en.plurals[k].some((f) => f.includes('—')))
];
assert(enEmDashes.length === 0, `no em dashes in en.po (${enEmDashes.join(', ') || 'none'})`);

for (const file of poFiles) {
    const cat = catalogs.get(file);
    assert(Boolean(cat.meta.headers.Language), `${file} has Language header`);
    assert(Boolean(cat.meta.headers['X-AlgoLoc-Language-Name']), `${file} has X-AlgoLoc-Language-Name header`);
    assert(Boolean(cat.meta.headers['Plural-Forms']), `${file} has Plural-Forms header`);
    assert(cat.meta.fuzzyKeys.length === 0, `${file} has no fuzzy entries`);

    if (file === 'en.po') continue;

    const msgKeys = Object.keys(cat.messages).sort();
    const pluralKeys = Object.keys(cat.plurals).sort();

    assert(
        cat.meta.rawEntryCount === msgKeys.length + pluralKeys.length,
        `${file} has no duplicate/overlapping msgctxt or empty translations (${cat.meta.rawEntryCount} vs ${msgKeys.length + pluralKeys.length})`
    );

    const missingMsgs = enMsgKeys.filter((k) => !(k in cat.messages));
    const extraMsgs = msgKeys.filter((k) => !(k in en.messages));
    const missingPlurals = enPluralKeys.filter((k) => !(k in cat.plurals));
    const extraPlurals = pluralKeys.filter((k) => !(k in en.plurals));

    assert(missingMsgs.length === 0, `${file} missing singular keys: ${missingMsgs.slice(0, 5).join(', ') || 'none'}`);
    assert(extraMsgs.length === 0, `${file} extra singular keys: ${extraMsgs.slice(0, 5).join(', ') || 'none'}`);
    assert(missingPlurals.length === 0, `${file} missing plural keys: ${missingPlurals.slice(0, 5).join(', ') || 'none'}`);
    assert(extraPlurals.length === 0, `${file} extra plural keys: ${extraPlurals.slice(0, 5).join(', ') || 'none'}`);

    const emptyPlurals = pluralKeys.filter(
        (k) => cat.plurals[k].length < cat.nplurals || cat.plurals[k].some((f) => !f.trim())
    );
    assert(emptyPlurals.length === 0, `${file} all plural forms populated (${emptyPlurals.join(', ') || 'none'})`);

    const badVars = [];
    for (const k of enMsgKeys) {
        if (!(k in cat.messages)) continue;
        if (extractVars(en.messages[k]).join(',') !== extractVars(cat.messages[k]).join(',')) {
            badVars.push(k);
        }
    }
    for (const k of enPluralKeys) {
        if (!(k in cat.plurals)) continue;
        const enVars = extractVars(en.plurals[k].join(' ')).join(',');
        const trVars = extractVars(cat.plurals[k].join(' ')).join(',');
        if (enVars !== trVars) badVars.push(k);
    }
    assert(badVars.length === 0, `${file} placeholder parity matches en.po (${badVars.join(', ') || 'none'})`);

    const emDashes = [
        ...msgKeys.filter((k) => cat.messages[k].includes('—')),
        ...pluralKeys.filter((k) => cat.plurals[k].some((f) => f.includes('—')))
    ];
    assert(emDashes.length === 0, `${file} has zero em dashes (${emDashes.join(', ') || 'none'})`);
}

console.log(`\ni18nParity: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
