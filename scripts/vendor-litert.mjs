#!/usr/bin/env node
// scripts/vendor-litert.mjs
// Vendors the minimal self-hosted @litert-lm/core browser runtime into public/litert/
// without adding it to package.json or bloating dist/index.html.
//
// Usage:
//   node scripts/vendor-litert.mjs           # Build public/litert/ for the pinned version
//   node scripts/vendor-litert.mjs --check   # Check npm + Hugging Face for newer releases

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import esbuild from 'esbuild';

export const LITERT_PACKAGE = '@litert-lm/core';
export const LITERT_VERSION = '0.21.0';

const MODEL_REPOS = [
    {
        id: 'gemma-4-e2b',
        repo: 'litert-community/gemma-4-E2B-it-litert-lm',
        file: 'gemma-4-E2B-it-gpu.litertlm'
    },
    {
        id: 'gemma-4-e4b',
        repo: 'litert-community/gemma-4-E4B-it-litert-lm',
        file: 'gemma-4-E4B-it-gpu.litertlm'
    },
    {
        id: 'gemma-4-12b',
        repo: 'litert-community/gemma-4-12B-it-litert-lm',
        file: 'gemma-4-12B-it-gpu.litertlm'
    }
];

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');
const OUT_DIR = path.join(REPO_ROOT, 'public', 'litert');

const WASM_FILES = [
    'litertlm_wasm_internal.js',
    'litertlm_wasm_internal.wasm'
];

async function runCheck() {
    console.log(`Pinned ${LITERT_PACKAGE}: ${LITERT_VERSION}`);
    try {
        const res = await fetch(`https://registry.npmjs.org/${encodeURIComponent(LITERT_PACKAGE)}/latest`);
        if (res.ok) {
            const data = await res.json();
            const latest = String(data?.version || 'unknown');
            const status = latest === LITERT_VERSION ? 'up to date' : 'UPDATE AVAILABLE (re-test conv.clone() before adopting)';
            console.log(`npm latest: ${latest} — ${status}`);
        } else {
            console.log(`npm check failed: HTTP ${res.status}`);
        }
    } catch (err) {
        console.log(`npm check failed: ${err?.message || err}`);
    }

    for (const model of MODEL_REPOS) {
        try {
            const apiUrl = `https://huggingface.co/api/models/${model.repo}`;
            const res = await fetch(apiUrl);
            if (!res.ok) {
                console.log(`${model.id}: HF check failed (HTTP ${res.status})`);
                continue;
            }
            const info = await res.json();
            const sha = String(info?.sha || '').slice(0, 12);
            const updated = info?.lastModified || 'unknown';
            const sibling = Array.isArray(info?.siblings)
                ? info.siblings.find((s) => s?.rfilename === model.file)
                : null;
            const sizeLabel = sibling?.size ? `${(sibling.size / 1e9).toFixed(2)} GB` : 'size n/a';
            console.log(`${model.id}: ${model.file} — sha ${sha}, modified ${updated}, ${sibling ? sizeLabel : 'FILE MISSING'}`);
        } catch (err) {
            console.log(`${model.id}: HF check failed (${err?.message || err})`);
        }
    }
}

async function runVendor() {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'algoloc-litert-vendor-'));
    try {
        fs.writeFileSync(
            path.join(tmpDir, 'package.json'),
            JSON.stringify({ name: 'algoloc-litert-vendor-tmp', private: true, type: 'module' }, null, 2)
        );

        console.log(`Installing ${LITERT_PACKAGE}@${LITERT_VERSION} in temporary directory…`);
        execFileSync('npm', ['install', '--no-audit', '--no-fund', '--silent', `${LITERT_PACKAGE}@${LITERT_VERSION}`], {
            cwd: tmpDir,
            stdio: 'inherit'
        });

        const pkgDir = path.join(tmpDir, 'node_modules', '@litert-lm', 'core');
        const entryPath = path.join(tmpDir, 'entry.mjs');
        fs.writeFileSync(
            entryPath,
            [
                `export {`,
                `  Backend,`,
                `  Engine,`,
                `  Conversation,`,
                `  LiteRtLm,`,
                `  LiteRtLmError,`,
                `  StatusCode,`,
                `  WebGpuDeviceLostError,`,
                `  loadLiteRtLm,`,
                `  unloadLiteRtLm,`,
                `  setupDefaultWebGpuDevice`,
                `} from '${LITERT_PACKAGE}';`,
                `export { getDefaultModelCache, createCacheApiModelCache } from '${LITERT_PACKAGE}/model-cache';`,
                ''
            ].join('\n')
        );

        fs.mkdirSync(OUT_DIR, { recursive: true });
        for (const existing of fs.readdirSync(OUT_DIR)) {
            fs.rmSync(path.join(OUT_DIR, existing), { recursive: true, force: true });
        }

        const outBundle = path.join(OUT_DIR, 'litert-lm.min.mjs');
        console.log('Bundling self-hosted ESM wrapper with esbuild…');
        await esbuild.build({
            entryPoints: [entryPath],
            outfile: outBundle,
            bundle: true,
            format: 'esm',
            platform: 'browser',
            target: ['es2022'],
            minify: true,
            sourcemap: false,
            legalComments: 'none',
            define: {
                'process.env.NODE_ENV': '"production"'
            }
        });

        for (const fileName of WASM_FILES) {
            const src = path.join(pkgDir, 'wasm', fileName);
            const dest = path.join(OUT_DIR, fileName);
            fs.copyFileSync(src, dest);
        }

        const notice = [
            'AlgoLoc self-hosted browser WebGPU LLM runtime',
            '',
            `Files in this directory are pinned from ${LITERT_PACKAGE} v${LITERT_VERSION} (Apache License 2.0):`,
            '- litert-lm.min.mjs — Bundled ESM wrapper (@litert-lm/core + /model-cache + @litertjs/utils)',
            '- litertlm_wasm_internal.js — LiteRT-LM WASM loader (single-threaded, relaxed SIMD + JSPI)',
            '- litertlm_wasm_internal.wasm — LiteRT-LM WASM runtime binary',
            '',
            'Loaded lazily in the browser only when the user enables Built-in Browser AI (WebGPU).',
            'Re-generate or check for newer drivers/models with:',
            '  node scripts/vendor-litert.mjs',
            '  node scripts/vendor-litert.mjs --check',
            ''
        ].join('\n');
        fs.writeFileSync(path.join(OUT_DIR, 'NOTICE.txt'), notice, 'utf8');

        let totalBytes = 0;
        for (const name of fs.readdirSync(OUT_DIR).sort()) {
            const size = fs.statSync(path.join(OUT_DIR, name)).size;
            totalBytes += size;
            console.log(`  ${name} (${(size / (1024 * 1024)).toFixed(2)} MB)`);
        }
        console.log(`Done. Total public/litert/: ${(totalBytes / (1024 * 1024)).toFixed(2)} MB`);
    } finally {
        fs.rmSync(tmpDir, { recursive: true, force: true });
    }
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
    if (process.argv.includes('--check')) {
        await runCheck();
    } else {
        await runVendor();
    }
}
