# Changelog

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
