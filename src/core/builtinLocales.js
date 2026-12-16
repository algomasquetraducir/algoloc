// src/core/builtinLocales.js
// Node.js fallback for tests: auto-discovers and compiles src/locales/*.po.
// During Vite dev/build, the algolocPoLocales() plugin in vite.config.js replaces
// this module with a precompiled ESM virtual module so browsers never touch node:fs.

import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parsePoCatalog } from './poCatalog.js';

const localesDir = join(dirname(fileURLToPath(import.meta.url)), '../locales');

const poFiles = readdirSync(localesDir)
    .filter((file) => file.endsWith('.po'))
    .sort((a, b) => {
        if (a === 'en.po') return -1;
        if (b === 'en.po') return 1;
        return a.localeCompare(b);
    });

/**
 * Built-in UI translation catalogs discovered from src/locales/*.po.
 * @type {Array<{ code: string, name: string, pluralExpr: string, nplurals: number, messages: Record<string, string>, plurals: Record<string, string[]> }>}
 */
export const BUILTIN_LOCALES = poFiles.map((file) => {
    const stem = file.slice(0, -3);
    const raw = readFileSync(join(localesDir, file), 'utf8');
    return parsePoCatalog(raw, { fallbackCode: stem, stripComments: true });
});

/** @type {Record<string, (typeof BUILTIN_LOCALES)[number]>} */
export const BUILTIN_LOCALE_MAP = Object.fromEntries(
    BUILTIN_LOCALES.map((catalog) => [catalog.code, catalog])
);
