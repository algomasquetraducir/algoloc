# Changelog

## v2.2.0 · December 26, 2026

- Added 100% local, offline Live Preview across all 28 formats inside a collapsible bottom drawer (starts folded to a quiet `⌃ Preview` handle with `View > Preview` and customizable `Ctrl+Shift+P` shortcut, keeping top menus and the right pane uncluttered): sandboxed zero-script, zero-network rendering for HTML, EPUB (with chapter picker and inlined CSS), DOCX, ODT, PPTX, ODP (with slide picker and speaker notes), XLSX, ODS, CSV (with sheet switcher), Markdown (including GFM tables), DITA, and TXT, plus a clean distraction-free Reading pass for software and CAT formats (with safe inline formatting rendered cleanly)
- Preview supports `Target`, `Source`, and side-by-side `Both` modes with synced scrolling, sentence-level click-to-segment navigation, live debounced in-place updates without flicker, automatic chapter/slide/sheet following, calm offline `alt`-text placeholders for blocked or unbundled images, readable fallback CSS when external stylesheets are absent, RTL direction support, true light paper surfaces over a warm-dark desk in dark mode, `Open in a separate window` with `Dock in editor`, percentage-based resizers with double-click reset, and a 2-pane mobile layout
- Improved Local AI inline-tag reliability across all formats (including dense multi-tag segments such as 6-tag DOCX paragraphs): sends pure zero-attribute Office tags (`<b>`, `<i>`, `<u>`, `<sup>`) literally on Attempt 1, accepts valid target-language reordering via exact multiset token matching while preserving balanced nesting and non-empty pair checks, normalizes minor bracket/spacing/casing typos on valid placeholder indices only, automatically falls back to literal tags on retry in Translate, Rewrite, and Pre-translate, and maps EPUB and MQXLZ to their proper tag profiles
- Fixed per-project isolation for `Notes for AI` when switching files, matched Preview toolbar controls to AlgoLoc's standard `28px / 13px` panel button scale, hid duplicate editor menus on the start screen, and improved narrow mobile layout with an unwrapped 2-row search bar and a compact circular autosave status dot
- Added a concise `DESIGN.md` visual guide and summarized core UI token invariants in `AGENTS.md`

## v2.1.0 · December 26, 2026

- Added 100% private, on-device AI Visual LQA to Screenshot Review, reusing built-in Gemma 4 models (Higher quality / E4B recommended, plus Fast and Highest quality) with no extra download, alongside optional LM Studio vision model support
- Automatic two-pass inspection checks every screenshot pair for layout overflow, clipping, overlap, and untranslated UI text first, then meaning, spelling, terminology (reusing any loaded workspace glossary), and regional locale rules, with batch Check all screenshots with AI in Overview, per-screen Check screenshot with AI in Review, live progress and cancel controls, automatic lower-resolution GPU retry, and clean memory release on exit
- AI findings appear directly as regular issues with a slate-blue `AI` badge, quoted UI text, one-click Place pin anchoring, double-click card editing, Clear AI issues, a dedicated Layout category in Screenshot Review, a resizable side panel, compact language pickers, and a third EN-ES sample screenshot pair

## v2.0.1 · December 26, 2026

- Added an opt-in Highest quality tier for Built-in Local AI powered by Google's Gemma 4 12B (`6.4 GB` download, recommended for 24 GB+ RAM) alongside Fast (E2B) and Higher quality (E4B), keeping multimodal encoders ready on disk for upcoming Visual LQA
- Refined European, Mexican, and Latin American Spanish regional prompt rules so singular UI strings default naturally to `tú` while plural `you` still uses `vosotros` (Spain) or `ustedes` (Latin America)
- Removed the confirmation prompt when disconnecting LM Studio so switching or disconnecting takes one click

## v2.0.0 · December 26, 2026

- 100% private, local-only AI: AlgoLoc 2.0 removes cloud AI providers so nothing you translate ever leaves your computer, with zero accounts and zero API keys (any legacy keys saved in earlier versions are wiped automatically on upgrade)
- Built-in local AI powered by Google's Gemma 4 and LiteRT-LM: download Fast (E2B) or Higher quality (E4B) once and translate directly on your computer's graphics hardware, with automatic memory cleanup when idle and simple storage controls under Settings > Preferences. For larger or custom local models, LM Studio now offers a redesigned single-screen setup under Advanced (replacing Ollama to keep local setup simpler)
- Faster and built specifically for local translation: compact prompts with surrounding-segment context, roughly 2-second warm reloads from browser cache, automatic regional language enforcement (such as European Spanish vs. Latin American Spanish) with stricter project notes handling, automatic checks against empty paired tags and broken voice edits, and a cleaner single-card AI suggestion box with draft history
- Workspace polishes, project imports, and fixes: cleaner AI, TM/Glossary, and QA panels, a slimmer Preferences dialog, auto-sizing AI notes, a dismissable Voice editing tip card, an updated Mini Tour, and automatic `.zip` import for AlgoLoc project bundles (so if you ever translate a non-confidential `.algoloc` bundle in an external web AI chat like Gemini or ChatGPT and it hands back a `.zip`, you can drop it straight into AlgoLoc without renaming)

## v1.2.0 · December 19, 2026

- Screen-reader, keyboard, and OS dictation accessibility pass: proper textbox/multiline ARIA semantics and source/validation descriptions on every segment editor, polite live segment announcer, screen-reader-silent whitespace markers, spoken inline tag/placeholder labels, full arrow-key navigation on tabs and dropdown menus, and clean OS dictation undo/redo hygiene (inspired by Alicia González)
- Local in-browser Voice dictation and AI voice post-editing: click the segment mic or press Shift twice to dictate directly or speak post-edits while preserving inline tags, with all speech recognition running privately in your browser (WebGPU quantized ~285 MB / WASM ~238 MB fallback, zero cloud audio, smart Dictate vs. Edit-with-AI defaults per segment, updated Mini Tour, and clean offline `file://` handling)
- Optional deeper reasoning toggle for batch pre-translation (keeps single-segment suggestions and voice edits fast), a cleaner AI sidebar with a compact Voice editing card, and Gemini Helium (`gemini-helium`) as the default Gemini model
- OpenRouter setup and reliability fixes: remembers API keys by default (wiped on Disconnect), prevents local LM Studio model IDs from leaking into OpenRouter, ensures fresh OpenRouter sign-ins start on `Free models: automatic (recommended)`, retries free-router parameter rejections (HTTP 400/404/422/empty completion), and surfaces clear billing, rate-limit, auth, and model errors

## v1.1.3 · December 18, 2026

- Added a customizable `Ctrl+Shift+E` shortcut and active-selection prefill for `+ Term` (from either Source or Target) with smart field focus, `Enter` / `Ctrl+Enter` to save, a quiet shortcut tip inside the modal, live `+ Term` tooltip, and an updated Tour hint (suggested by Pablo Pérez)
- Simplified segment context headers by removing the `<>` icon and outer box border so only translatable segments are framed on the canvas

## v1.1.2 · December 17, 2026

- Changed `View > Count characters…` default expansion allowance from 30% to 0% so target counts match the source length 1:1 out of the box, stopped auto-saving the untouched default on startup, and updated the `−` / `+` buttons to step by 5%

## v1.1.1 · December 17, 2026

- Added a quiet update indicator on the start screen header for returning users (a small ciruela dot on Changelog, accented clickable version badge, and localized "What's new" hover tooltip that clears once Changelog is opened; hidden for first-time visitors)

## v1.1.0 · December 17, 2026

- Redesigned Screenshot Review (LQA) onboarding and review flow: quiet mode switcher to a dedicated LQA drop card on the start screen, subfolder (`en/` + `es/`, `source/` + `target/`) and language-prefix auto-pairing, single-pair direct Review view, compact Review-style issue cards with explicit Save/Cancel and inline card delete, in-place `Mark as no issues` toggle, sticky bottom screen navigation with status picker, and reliable `Hide marks` / `Show marks` + download confirmation toast
- Fixed iPhone and iPad `MacIntel` platform detection so touch devices show generic shortcut hints, handheld-specific local AI notes, and wrapping wizard footer buttons (thanks to @manuelsanchez2 in #6)
- Added Open Graph preview card (`og-card.png`), Twitter Card tags, Schema.org `SoftwareApplication` JSON-LD metadata, `<noscript>` overview, `robots.txt`, `sitemap.xml`, and `llms.txt` for clean LinkedIn/social link previews and search/AI discoverability

## v1.0.2 · December 16, 2026

- Fixed narrow laptop and tablet layout clipping in the glossary and TM panel headers, and stacked the side panel below the editor on viewports under 780 px
- Added a standalone offline HTML download link in About and the README pointing to GitHub Releases
- Added friendly GitHub issue templates for bug reports and UI translation contributions

## v1.0.1 · December 16, 2026

- Fixed Windows/Linux AltGr typing (`@`, `#`, `€`), mobile shortcut layout, touch panel dividers, and shortcut validation resilience (thanks to @manuelsanchez2 in #1)
- Hidden Mac-only shortcut hint on touch-first phones and tablets
- Disabled hidden reasoning on OpenRouter (with automatic fallback) and added batch pre-translation (up to 6 segments per request with automatic single-segment fallback)
- Improved AI tag preservation with self-correcting tag retries, fence cleanup, faster failure caps, and clearer "Free use rate limited" wait status
- Added GitHub Actions CI and an automated AI + tags test matrix

## v1.0.0 · December 16, 2026

- Local-first browser CAT tool with light and dark modes (28 file formats and .algoloc project bundles)
- Built-in interactive tour and ready-to-try sample files on the start screen
- Integrated translation memory (TMX) and glossary (TBX/CSV) managers, term extraction, QA checks, character counter, and Constructive Review HTML reports
- Screenshot Review (LQA) for comparing source and translated screens with annotated HTML reports
- Optional Cloud AI (OpenRouter, Gemini, Anthropic, OpenAI, custom API) and fast Local AI (LM Studio, Ollama)
- Extensible UI localization via .po catalogs (English and Spanish included)
