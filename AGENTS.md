# AGENTS.md

Technical guidelines for contributors and coding agents working in AlgoLoc.

## Stack

- **Vanilla JS + ESM** (no UI framework, no Tailwind, no runtime CSS-in-JS).
- **Vite** single-page app (`index.html`, `src/main.js`, `src/style.css`).
- **Storage & libs:** `dexie` (IndexedDB), `jszip`, `diff`. Self-hosted Figtree and Fraunces fonts in `src/assets/fonts/`.

## Commands

- `npm run dev` — Vite dev server on port `5183`.
- `npm test` — Runs all 54 Node/jsdom unit, parser, AI, and i18n parity suites. Run after every code change.
- `npm run build` — Bundles an offline-capable single-file `dist/index.html` + static assets.

## Architecture

- `index.html` — App shell and modal markup. Keep semantic HTML, ARIA attributes, and `.btn-modal-close` (`×`) buttons intact.
- `src/core/parsers/` — Self-contained format parsers. Keep `reconstruct*` functions order-based, register new parsers in `src/core/fileManager.js`, and add round-trip tests under `tests/`.
- `src/core/ai/` — Provider adapters (`openrouter.js`, `gemini.js`, `anthropic.js`, `openai.js`, `lmstudio.js`, `ollama.js`), CSP builder (`cspPolicy.js`), and prompt/job pipeline.
- `src/locales/*.po` — Auto-discovered gettext catalogs (`en.po`, `es.po`).
- `src/ui/` — UI modules separated from business logic (`src/core/`) and styles (`src/style.css`, no inline styles).

## Conventions

- Write all code, identifiers, and comments in English; never store secrets or API tokens in source or defaults.
- Never hardcode user-facing UI copy: add every new `msgctxt` key to both `src/locales/en.po` and `src/locales/es.po` with a `#.` translator context comment.
- Follow Spanish sentence case, real singular/plural forms (`msgid_plural`), space before `%` in Spanish (`{value} %`), and zero em dashes (`—`) across EN/ES `.po` strings. Run `node tests/i18nParity.test.js` to verify parity.
