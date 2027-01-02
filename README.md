# AlgoLoc

AlgoLoc is a free, open-source CAT tool that runs directly in your browser, with no installs and no account required.

Try it online at **[algoloc.algomasquetraducir.com](https://algoloc.algomasquetraducir.com)**, or download the standalone offline HTML build (`algoloc-v*-offline.html`, full core CAT tool without built-in browser AI or voice) from **[GitHub Releases](https://github.com/algomasquetraducir/algoloc/releases/latest)** to open and use AlgoLoc locally with no internet connection.

New to AlgoLoc or using it in class? Read the concise **[Teacher and student guide](GUIDE.md)**.

![AlgoLoc start screen](docs/screenshot-start.png)

## Why AlgoLoc

I built AlgoLoc mainly so translation teachers and students can learn how a CAT tool works in practice at no cost, and so any translator can handle small projects without licenses or clutter.

Guided by the idea that simplicity is the ultimate sophistication, its interface is deliberately minimal. Do not expect hundreds of menus like in Trados or memoQ: the goal is to let you focus on the translation instead of the tool. Just as a good translation feels invisible, AlgoLoc aims to be a CAT tool that stays invisible too.

Everything runs locally in your browser, including optional built-in AI and voice recognition. Your files, translation memories, and glossaries are never uploaded to a server, and AlgoLoc uses no cookies, analytics, or tracking.

## What it includes

- 38 file formats (Word, multi-column Excel, PowerPoint, OpenDocument, HTML, Markdown, `.txt`, `.po`/`.mo`, XLIFF 1.2/2.0, SDLXLIFF, MXLIFF, MQXLIFF/MQXLZ, JSON, CSV, TSV, `.properties`, `.resx`, `.wxl`, `.arb`, Qt `.ts`, Android `strings.xml`, Apple `.xcstrings`/`.strings`, YAML, INI/CFG, `.lng`, TOML, Fluent `.ftl`, DITA, IDML, EPUB) plus `.algoloc` v3/v4 project bundles.
- Zero-clutter multi-file projects: opening a single file stays minimal, while dropping multiple files or a folder (or using `File > Add files to project…`) enables a centered top-bar file switcher, cross-file search and replace, combined QA and statistics, and `Export all files (.zip)` (compiling `.mo` binaries alongside `.po` files).
- Ready-to-try sample files on the start screen, including a short interactive tour of AlgoLoc.
- Built-in translation memory (TMX) and glossary (TBX/CSV) managers, with concordance search, context-key safeguards (`101%` vs `Check context`), editable TM context keys, auto-propagation, and term extraction.
- Tag-safe regex search and previewed bulk replacements (Before to After checkbox table with one-step `Ctrl+Z` undo), plus an optional `Regex with AI` helper when Local AI is enabled.
- Deterministic QA checks (including `Inconsistent translations` and length limits), optional local AI translation QA, tag-safe pseudo-translation export, Review mode with downloadable HTML reports, a character counter (`View > Count characters...`), and customizable keyboard shortcuts.
- 100% local, offline Live Preview across all 38 formats (formatted view for documents, slides, spreadsheets, HTML, EPUB, Markdown, DITA, and TXT, plus a distraction-free Reading pass for software and CAT formats) with `Target`, `Source`, and synced `Both` modes, click-to-segment sync, and an optional separate window.
- Screenshot Review (LQA) to compare source and translated screens, mark visual issues, and export an annotated HTML report.
- Optional 100% local AI (inactive until you enable it, and hideable anytime under `View > Local AI`): built-in browser AI (Google's Gemma 4 via WebGPU, no account or API key) or any local model you choose via LM Studio, open-source Jan, or Ollama, with `Draft context brief`, Batch AI Rewrite for translated segments, local browser voice dictation, and optional AI voice editing.
- Light and dark modes, self-hosted fonts, and a single-file offline build (`dist/index.html`).

## Workspace previews

| Editor with Live Preview | Screenshot Review (LQA) |
| --- | --- |
| ![AlgoLoc editor with Live Preview](docs/screenshot-editor.png) | ![AlgoLoc Screenshot Review LQA](docs/screenshot-lqa.png) |

## Running locally (for developers)

If you just want to use AlgoLoc, you do not need to install anything: open [algoloc.algomasquetraducir.com](https://algoloc.algomasquetraducir.com) in your browser.

To run or modify the source code on your computer (requires [Node.js](https://nodejs.org)):

```bash
npm install
npm run dev    # start local server at http://localhost:5183
npm test       # run all 78 test suites
npm run build  # build the single-file offline version in dist/index.html
```

## Translating the interface

AlgoLoc ships with English and Spanish (`.po` catalogs in [`src/locales/`](src/locales)) and supports community translations:

1. Open **Settings > Preferences** in AlgoLoc and click **Download English template (.po)**.
2. Translate the file right inside AlgoLoc (or in any other CAT tool or `.po` editor, keeping `{placeholders}` intact).
3. Test your file live in the browser with **Load custom language (.po)**, then open an issue or pull request here on GitHub.

## Attribution and license

Developed by Pablo Muñoz Sánchez for [Algo más que traducir](https://algomasquetraducir.substack.com).

AlgoLoc continues and expands the work begun in Locversia (Traduversia Tools), with contributions from Rafael López Sánchez ([httrans.org](https://httrans.org)). See [`NOTICE`](NOTICE) for attribution and third-party library and font licenses.

Released under the **GNU General Public License v3.0** (`GPL-3.0`). See [`LICENSE`](LICENSE).
