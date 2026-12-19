# Changelog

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
