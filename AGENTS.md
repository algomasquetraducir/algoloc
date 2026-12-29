# AGENTS.md

Technical guidelines for contributors and coding agents working in AlgoLoc.

## Stack

- **Vanilla JS + ESM** (no UI framework, no Tailwind, no runtime CSS-in-JS).
- **Vite** single-page app (`index.html`, `src/main.js`, `src/style.css`).
- **Storage & libs:** `dexie` (IndexedDB), `jszip`, `diff`. Self-hosted Figtree and Fraunces fonts in `src/assets/fonts/`.

## Commands

- `npm run dev` — Vite dev server on port `5183`.
- `npm test` — Runs all 65 Node/jsdom unit, parser, AI, preview, and i18n parity suites. Run after every code change.
- `npm run build` — Bundles an offline-capable single-file `dist/index.html` + static assets.

## Architecture

- `index.html` — App shell and modal markup. Keep semantic HTML, ARIA attributes, and `.btn-modal-close` (`×`) buttons intact.
- `src/core/parsers/` — Self-contained format parsers. Keep `reconstruct*` functions order-based, register new parsers in `src/core/fileManager.js`, and add round-trip tests under `tests/`.
- `src/core/ai/` — 100% local-first AI stack: WebGPU (`providers/webgpu.js` + `webgpuSupport.js`), LM Studio (`providers/lmstudio.js`), CSP builder (`cspPolicy.js`), and compact prompt/job pipeline.
- `public/litert/` — Self-hosted lazy `@litert-lm/core` WebGPU runtime (only `litert-lm.min.mjs`, `litertlm_wasm_internal.{js,wasm}`, `NOTICE.txt`). Before cutting a release, run `node scripts/vendor-litert.mjs --check` to check for newer `@litert-lm/core` drivers or Gemma `-gpu.litertlm` model commits (on upgrades, re-test `conv.clone()`, check whether `maxVisionTokensPerImage` supports > `280` such as `560+`, and re-evaluate auto-drawn Visual LQA bounding boxes on E4B/12B). Keep `.github/workflows/release.yml` uploading both `dist/voice/*` and `dist/litert/*`.
- `src/core/preview/` — Pure offline Live Preview sanitizer (`previewSanitize.js`) and format renderers (`previewFormatters.js`) covering all 28 formats without mutating export DOM trees.
- `src/locales/*.po` — Auto-discovered gettext catalogs (`en.po`, `es.po`).
- `src/ui/` — UI modules separated from business logic (`src/core/`) and styles (`src/style.css`, no inline styles). Includes `previewPanel.js` (docked bottom drawer + separate view-only window).

## Conventions

- Write all code, identifiers, and comments in English; never store secrets or API tokens in source or defaults.
- **LiteRT-LM WebGPU:** Always use explicit Hugging Face `-gpu.litertlm` URLs (never `hf://` shorthand, and `-gpu.litertlm` keeps Vision/Audio encoders dormant for Visual LQA without a second download). Visual LQA activates `visionBackend: Backend.GPU` on demand with `maxVisionTokensPerImage: 280` (current Gemma 4 `-gpu.litertlm` signature cap; auto-drawn bounding boxes were deferred after live E4B testing showed vertical drift at 280 tokens, so re-evaluate on future runtime/model upgrades). Always pass `samplerConfig: { k: 40, p: 0.95, temperature }`, `thinkingConfig: { enableThinking: false, thinkingTokenBudget: 0 }`, and create/close a fresh `Conversation` in `finally` (never call `conv.clone()`).
- **Prompts, validation & local AI:** Use `AI_TRANSLATION_PROTOCOL_PLAIN` / `AI_REWRITE_PROTOCOL_PLAIN` on tagless segments, `AI_TRANSLATION_PROTOCOL_LITERAL_TAGS` / `AI_REWRITE_PROTOCOL_LITERAL_TAGS` for pure zero-attribute Office tags (`<b>`, `<i>`, `<u>`, `<sup>`) and automatic retry fallbacks across Translate/Rewrite/Pre-translate, multiset equality in `exactInlineTokensMatch()` (paired with `validateTagIntegrity()` and `countEmptyPairedTags()`), `normalizePlaceholderTypos()` for valid indices only, reject stray `⟦LVTAG...⟧` unconditionally in `aiValidate.js`, mask inline tags inside `TM:` lines, emit `LOCALE:` rules for regional BCP-47 target codes, send `top_p: 0.95` + `reasoning_effort: 'none'` to LM Studio, and route voice post-edits through `src/core/ai/voiceEditGuards.js`. Scope `Notes for AI` preservation in `aiPanel.js` to the active `currentProjectId`.
- **Context-aware local AI & TM (v2.5.0):** `extractAiSegmentMeta()` (`src/core/contextLabel.js`) feeds capped `META:` lines into `buildContextPack()`, `buildTranslationPrompt()`, `buildRewritePrompt()`, and `buildBatchTranslationPrompt()` (listed in the untrusted-data boundary and `PROMPT_HEADER_LEAK_RE`, omitted on SalamandraTA). `Draft context brief` (`src/core/ai/contextBrief.js` + `src/ui/aiPanel.js`) samples up to 24 evenly spaced non-empty segments plus structural signals into an editable review card before saving to `Notes for AI`. `resolveTmContextKey()` / `evaluateTmContextMatch()` (`src/core/tmContext.js`) prefer `block.msgctxt` over PO `sourceRef`, round-trip `<prop type="x-context-key">` in TMX, drive the warm ochre-gold `Check context` cue (`tmPanel.js`, uniform hairline card border vs. crisp ink on `101%`), and filter mismatched `100%` TM rows out of AI prompts and Pre-translate consensus (`aiJobPlan.js`, `aiSegmentActions.js`, `aiJobRunner.js`).
- **UI & design tokens (see `DESIGN.md`):** Use `--text-size-meta` (`12px`), `--text-size-sm` (`13px`), `--text-size-base` (`14px`), and `--text-size-md` (`15px`). Match panel toolbar buttons and selects to `height: 28px`, `padding: 0 10px`, `font-size: var(--text-size-sm)`, `border: 1px solid var(--bg-tertiary)`, `border-radius: 6px`, with neutral/subtle accent hover (`rgba(var(--accent-rgb), 0.06)` + `--accent` border). Reserve Ciruela (`--accent`) for active/focus/meaning states. Visual document previews render on a light paper surface over a subtle desk in dark mode; text-first previews follow the app theme.
- **Bundles & UI:** Validate `.zip` project imports with `isValidAlgolocZipBytes()` (schema v3 `project.json`). On rounded scrollable `<textarea>` elements, set transparent `::-webkit-scrollbar-track` and `::-webkit-scrollbar-corner` so Chrome's custom track never clips rounded focus borders. Keep `syncTmGlossarySplit()` compacting a hint-only pane only when the opposite pane has real match cards.
- Never hardcode user-facing UI copy: add every new `msgctxt` key to both `src/locales/en.po` and `src/locales/es.po` with a `#.` translator context comment.
- Follow Spanish sentence case, real singular/plural forms (`msgid_plural`), space before `%` in Spanish (`{value} %`), and zero ampersands (`&`) or em dashes (`—`) across EN/ES `.po` strings and `CHANGELOG.md`. Keep `CHANGELOG.md` concise (3 to 5 short, translator-friendly bullets per release focused on user-visible value rather than implementation details or micro-tweaks). Run `node tests/i18nParity.test.js` to verify parity.
