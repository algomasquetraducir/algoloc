// vite.config.js
import { defineConfig } from 'vite';
import crypto from 'node:crypto';
import dns from 'node:dns';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildProductionCsp } from './src/core/ai/cspPolicy.js';
import { parsePoCatalog } from './src/core/poCatalog.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BUILTIN_LOCALES_PATH = path.resolve(__dirname, 'src/core/builtinLocales.js');
const LOCALES_DIR = path.resolve(__dirname, 'src/locales');
const VIRTUAL_LOCALES_ID = '\0algoloc-builtin-locales';

/**
 * Compiles all src/locales/*.po files at build/serve time and watches them in dev
 * so both hosted builds and the single-file offline dist/index.html auto-discover
 * new languages without bundling node:fs or translator #. comments.
 * @returns {import('vite').Plugin}
 */
function algolocPoLocales() {
  const readBuiltins = (addWatchFile) => {
    const files = fs.readdirSync(LOCALES_DIR)
      .filter((file) => file.endsWith('.po'))
      .sort((a, b) => {
        if (a === 'en.po') return -1;
        if (b === 'en.po') return 1;
        return a.localeCompare(b);
      });
    return files.map((file) => {
      const fullPath = path.join(LOCALES_DIR, file);
      if (typeof addWatchFile === 'function') addWatchFile(fullPath);
      const stem = file.slice(0, -3);
      const raw = fs.readFileSync(fullPath, 'utf8');
      return parsePoCatalog(raw, { fallbackCode: stem, stripComments: true });
    });
  };

  return {
    name: 'algoloc-po-locales',
    enforce: 'pre',
    resolveId(source, importer) {
      if (source === VIRTUAL_LOCALES_ID) return VIRTUAL_LOCALES_ID;
      if (!source.includes('builtinLocales')) return null;
      const baseDir = importer ? path.dirname(importer.split('?')[0]) : __dirname;
      const resolved = path.resolve(baseDir, source);
      if (resolved === BUILTIN_LOCALES_PATH || resolved === `${BUILTIN_LOCALES_PATH}.js`) {
        return VIRTUAL_LOCALES_ID;
      }
      return null;
    },
    load(id) {
      if (id !== VIRTUAL_LOCALES_ID) return null;
      const catalogs = readBuiltins((filePath) => this.addWatchFile(filePath));
      const serialized = JSON.stringify(catalogs).replace(/<\/script/gi, '<\\/script');
      return [
        `export const BUILTIN_LOCALES = ${serialized};`,
        `export const BUILTIN_LOCALE_MAP = Object.fromEntries(BUILTIN_LOCALES.map((c) => [c.code, c]));`
      ].join('\n');
    },
    configureServer(server) {
      server.watcher.add(LOCALES_DIR);
      const invalidateAndReload = (changedPath) => {
        if (!changedPath || !changedPath.endsWith('.po')) return;
        const normalized = path.resolve(changedPath);
        if (!normalized.startsWith(LOCALES_DIR)) return;
        const mod = server.moduleGraph.getModuleById(VIRTUAL_LOCALES_ID);
        if (mod) server.moduleGraph.invalidateModule(mod);
        server.ws.send({ type: 'full-reload' });
      };
      server.watcher.on('add', invalidateAndReload);
      server.watcher.on('unlink', invalidateAndReload);
      server.watcher.on('change', invalidateAndReload);
    }
  };
}

/**
 * Puts the production JS and CSS inside index.html and allows that script
 * with a CSP hash. A folder opened from disk can then run without a server.
 * @returns {import('vite').Plugin}
 */
function inlineBuildForOffline() {
  return {
    name: 'algoloc-inline-build',
    apply: 'build',
    enforce: 'post',
    // writeBundle runs after Vite rewrites dynamic-import preload markers.
    // Doing this in generateBundle deletes the chunk first, so the page boots
    // with ReferenceError: __VITE_PRELOAD__ is not defined and stays blank.
    writeBundle(options, bundle) {
      const htmlName = Object.keys(bundle).find((name) => name.endsWith('.html'));
      const htmlAsset = htmlName ? bundle[htmlName] : null;
      if (!htmlAsset || htmlAsset.type !== 'asset') return;

      let html = String(htmlAsset.source);
      /** @type {string[]} */
      const hashes = [];
      /** @type {string[]} */
      const drop = [];

      for (const item of Object.values(bundle)) {
        if (item.type !== 'chunk' || !item.isEntry) continue;
        const base = item.fileName.split('/').pop() || item.fileName;
        const pattern = new RegExp(
          `<script\\b[^>]*\\bsrc=["'][^"']*${escapeRegExp(base)}["'][^>]*>\\s*</script>`,
          'i'
        );
        if (!pattern.test(html)) continue;
        if (item.code.includes('__VITE_PRELOAD__')) {
          this.error('Production bundle still references __VITE_PRELOAD__');
        }
        const code = item.code.replace(/<\/script/gi, '<\\/script');
        hashes.push(crypto.createHash('sha256').update(code).digest('base64'));
        html = html.replace(pattern, () => `<script type="module">${code}</script>`);
        drop.push(item.fileName);
      }

      for (const item of Object.values(bundle)) {
        if (item.type !== 'asset' || !String(item.fileName).endsWith('.css')) continue;
        const base = String(item.fileName).split('/').pop() || String(item.fileName);
        const pattern = new RegExp(
          `<link\\b[^>]*\\bhref=["'][^"']*${escapeRegExp(base)}["'][^>]*>`,
          'i'
        );
        if (!pattern.test(html)) continue;
        const css = String(item.source).replace(/<\/style/gi, '<\\/style');
        html = html.replace(pattern, () => `<style>${css}</style>`);
        drop.push(item.fileName);
      }

      html = html.replace(/<link\b[^>]*\brel=["']modulepreload["'][^>]*>\s*/gi, '');
      if (hashes.length) {
        const sources = hashes.map((hash) => `'sha256-${hash}'`).join(' ');
        html = html.replace("script-src 'self'", `script-src 'self' ${sources}`);
      }

      htmlAsset.source = html;
      const outDir = options.dir || path.resolve(__dirname, 'dist');
      fs.writeFileSync(path.join(outDir, htmlName), html);
      for (const fileName of drop) {
        delete bundle[fileName];
        fs.rmSync(path.join(outDir, fileName), { force: true });
      }
    }
  };
}

/**
 * @param {string} value
 * @returns {string}
 */
function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// Prefer IPv4 for "localhost" so the browser and Vite agree on the address (Node 17+).
dns.setDefaultResultOrder('ipv4first');

/**
 * Universal Vite configuration.
 *
 * Setting base to an empty string ensures that all generated resource paths
 * are strictly relative (./assets/...), making the build folder fully portable
 * to any server subdirectory without changing configs.
 *
 * The JS and CSS are inlined into index.html so a double-clicked file works
 * offline. Browsers will not load a separate module script from a file:// page,
 * and the production CSP would block it. The inline script is allowed by its hash.
 *
 * Port assignments (do not conflict with Subversia, our sibling project):
 *   dev     -> 5183   (Vite's default is 5173, but Subversia picks nearby)
 *   preview -> 8785   (Vite's default is 4173; we use 8785 to stay clear of
 *                       Subversia's dev=8775)
 *   Browser parser harness: /tests/test-parsers.html via the Vite dev server
 *
 * Production builds inject a restrictive CSP meta tag (Phase 0b). Dev stays
 * permissive so Vite HMR continues to work.
 *
 * Override with: `npm run dev -- --port 9999`
 *                `npm run preview -- --port 9999`
 */
export default defineConfig(({ command }) => {
  const pkg = JSON.parse(fs.readFileSync(path.resolve(__dirname, 'package.json'), 'utf8'));
  const appVersion = String(pkg.version || '').trim();
  const buildId =
    command === 'build'
      ? `al-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
      : 'dev';

  return {
    base: '',
    define: {
      __ALGOLOC_BUILD_ID__: JSON.stringify(buildId),
      __ALGOLOC_APP_VERSION__: JSON.stringify(appVersion)
    },
    server: {
      host: '127.0.0.1',
      port: 5183,
      strictPort: true
    },
    preview: {
      host: '127.0.0.1',
      port: 8785,
      strictPort: true
    },
    build: {
      cssCodeSplit: false,
      modulePreload: false,
      assetsInlineLimit: (filePath) => (filePath.endsWith('.woff2') ? true : undefined),
      rollupOptions: {
        output: {
          inlineDynamicImports: true
        }
      }
    },
    plugins: [
      algolocPoLocales(),
      inlineBuildForOffline(),
      {
        name: 'algoloc-production-csp',
        transformIndexHtml: {
          order: 'post',
          handler(html, ctx) {
            // Only production / preview builds — never the Vite dev server.
            if (ctx.server) return html;
            const csp = buildProductionCsp();
            const tag = `<meta http-equiv="Content-Security-Policy" content="${csp}">`;
            if (html.includes('http-equiv="Content-Security-Policy"')) return html;
            return html.replace(/<head>/i, `<head>\n    ${tag}`);
          }
        }
      },
      {
        name: 'algoloc-write-version-json',
        closeBundle() {
          if (command !== 'build') return;
          const outDir = path.resolve(__dirname, 'dist');
          fs.mkdirSync(outDir, { recursive: true });
          fs.writeFileSync(
            path.join(outDir, 'version.json'),
            `${JSON.stringify({ buildId }, null, 2)}\n`,
            'utf8'
          );
        }
      }
    ]
  };
});
