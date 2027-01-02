# Changelog

## v3.0.1 · Stabilization, accessibility, local AI reliability, and dark mode polish · January 2, 2027

- **Safer project bundles and background runs:** Fixed `.idml` files reloading cleanly from `.algoloc` bundles without corrupting exports, kept single-file project saves from double-prompting or modifying live Office files, stopped background pre-translate runs from crossing into newly opened projects or resurrecting cancelled jobs, and closed lock bypasses on file removal, export, and bulk replace.
- **More reliable local AI apps (LM Studio, Jan, and Ollama):** Normalized `/v1` server URLs automatically, added clear troubleshooting notices when Jan requests an API key or Ollama blocks the browser origin, honored token limits on local AI QA checks, added request timeouts, and fixed retry fallbacks for models that reject extra settings.
- **Crisper dark mode and readable UI:** Switched native dark-mode checkboxes away from bright white, deepened Ciruela fills on primary buttons so white text stays crisp and easy to read, darkened inline-tag contrast issues, turned the multi-file `QA` scope bar into a clean segmented control, raised small readable notices and labels to comfortable reading sizes, and stopped format and zoom tooltips from covering nearby links.
- **Balanced top bar and stronger keyboard support:** Centered the active filename and language pair on desktop screens (with compact two-row wrapping and About/Changelog links on mobile), fixed `Space` and `Enter` conflicts in Screenshot LQA, kept keyboard focus inside popovers and dialogs, blocked shortcuts behind newer modals, and expanded reduced-motion support.
- **Refreshed tour, classroom guide, and documentation:** Upgraded the guided `.algoloc` tour to a 2-file v4 bundle (`algoloc-tour.html` plus `ui-strings.po` showcasing multi-file switching, `101%` vs `Check context`, character limits, editable plurals, and a sample review note), kept the HTML mini-tour single-file with a pointer to it, added a concise teacher and student `GUIDE.md`, refreshed `llms.txt` and link preview metadata, and removed unused legacy code and translation keys.

## v3.0.0 · Multi-file projects and refined start screen · January 2, 2027

- **Zero-clutter multi-file projects:** Opening a single file looks and works exactly like before. Dropping multiple files or a folder (or using `File > Add files to project…`) turns the top-bar filename into a quiet file switcher with live progress, drag-free reordering, removal, and an end-of-file navigation bar.
- **Cross-file search, replace, QA, statistics, and review:** Search shows `Also in` jumps to matching sibling files, Replace adds an optional `All files` preview grouped by filename, deterministic `QA` adds a `Current file` and `All files` scope toggle, `Project statistics` combines cross-file repetition leverage with clickable per-file drill-downs, and Constructive Review exports one combined HTML report.
- **Unified `.algoloc` bundles and `.zip` deliverables:** Projects with two or more files save as `.algoloc` v4 (while older single-file v3 bundles keep opening seamlessly) and export together with `Export all files (.zip)`, preserving relative folders and compiling `.mo` binaries alongside `.po` files.
- **Refined start screen:** Added quiet `Translate files` and `Screenshot LQA` underline tabs, crisp recent project cards with live progress bars, side-by-side desktop layout when recents exist, and a compact mobile layout placing your two most recent projects first.

## v2.10.0 · Optional local AI QA, consistency check, and pseudo-translation · January 2, 2027

- **Instant inconsistent translations check:** Added an `Inconsistent translations` check inside `QA` that flags identical source segments translated differently across the same file, enabled by default and toggleable with the rest of your checks.
- **Optional local AI translation QA:** When `View > Local AI` is enabled and a local model is connected, the `QA` tab offers a conservative `Check translation with local AI` pass covering spelling, grammar, duplicated words, omissions, mistranslations, register or dialect slips, and glossary mismatches. Results render natively with `Stop` support, dismiss and clear actions, and optional tag-checked `Apply` suggestions.
- **Reliable virtualized Constructive Review and QA:** Fixed active-segment tracking, compose persistence, jump-to-segment, report export flushing, and QA segment numbering when working on segments scrolled off-screen in large files. Constructive Review stays human-only and independent of local AI.
- **Clearer pseudo-translation test export:** Added `Export pseudo-translation…` at the bottom of the `QA` tab, opening a compact dialog that shows your exact output filename and exports a tag-safe accented test copy (`Expand length (~30 %)` and `Wrap in [brackets]`) without modifying your project, segments, or translation memory.

## v2.9.0 · Smooth large files, smarter spreadsheets, and quiet column hiding · January 1, 2027

- **Smooth editing on large files:** The editor now virtualizes off-screen segments so multi-thousand-segment SDLXLIFF, MXLIFF, and spreadsheet files scroll, type, filter, propagate, and undo smoothly without freezing the browser tab, and clearing search keeps your place on the active segment.
- **Header-driven spreadsheet setup and 101% context matching:** Multi-column spreadsheets now open in a clean 8-row preview with one role dropdown per column header, smarter multilingual and `String ID` detection (driving 101% TM context matches), pre-translated and multi-sheet import counts, and automatic skipping of hidden Excel sheets unless opted in.
- **Quieter, stickier spreadsheet Live Preview:** Hover any non-mapped column header to hide it with an eye-off icon while keeping active source and target columns protected, restore hidden columns from a quiet eye icon in the preview toolbar (persisted per project), enjoy sticky column letters, click anywhere on a row to jump in the editor, and auto-hide unmapped columns on wide sheets over 10 columns.
- **Cancellable loading progress and legacy format hints:** Large files show a spinning loader with live step-by-step progress and a working `Cancel` button across chunked parsing and saving, and dropping `.xls`, `.doc`, `.sdltm`, `.ttx`, `.ppt`, or `.rtf` files explains how to convert or export them first.

## v2.8.2 · Faster XLIFF and spreadsheet exports and safer tag splitting · December 31, 2026

- **Reliable XLIFF 1.2 imports:** XLIFF 1.2 files carrying prefixed attributes such as `its:version="2.0"` or `m:version="2.3"` now open cleanly with all segments intact, and `<alt-trans>` suggestions no longer interfere with direct segment targets.
- **Much faster XLIFF, XLSX, and ODS exports:** Eliminated slow DOM rescans when parsing and writing large bilingual XLIFF, SDLXLIFF, MXLIFF, Excel, and Calc files, cutting export times by more than 10x on multi-thousand-segment projects.
- **Tag-safe sentence splitting:** Paired inline tags spanning multiple sentences (such as bold or XLIFF formatting tags) now stay balanced during sentence segmentation instead of triggering false tag-repair warnings on export.
- **Clearer spreadsheet preview and snappier typing:** The row-window note on large spreadsheets now appears right at the top above the grid while keeping smooth column resizing intact, and typing in long files skips redundant full-list filter passes.

## v2.8.1 · Editor polish, tag copy and paste, and spreadsheet preview · December 31, 2026

- **Reliable multiline editing and paste:** Pressing `Enter` or `Shift+Enter` at the end of a segment now opens the next line right away with `Show spaces` on or off, deleting lines never leaves phantom line breaks behind, and multiline paste preserves line breaks cleanly with `Ctrl+Z` undo.
- **Accurate tag insertion and copy/paste:** Double-clicking a source tag now inserts it at your cursor position instead of jumping to the start of the segment, and selecting and copying tagged text from either column keeps inline tags intact when pasted.
- **Spreadsheet placeholder chips and improved Live Preview:** `.xlsx` and `.ods` files now chip `{var}`, `{{var}}`, printf (`%s`, `%1$s`), and tag-shaped `<tag>` placeholders alongside formatting tags (keeping `[bracket]` notes editable), segment character counts exclude invisible formatting tags consistently across source and target, and spreadsheet Live Preview renders the full-width resizable worksheet grid with automatic row windowing on large sheets.
- **Calmer `Regex with AI` helper:** Notices now appear quietly below the helper row instead of shifting the search bar, distinguish patterns that matched without changing text from zero matches, and show a clearer instruction hint.

## v2.8.0 · Project statistics, TM analysis, and character limits · December 30, 2026

- **Project statistics and memory analysis:** Click the streamlined word and progress counter in the top bar (hover for words left and segment count) to open a full breakdown of segments, words, characters, repetitions, and translation memory leverage (`101%` context matches, `100%`, `95–99%`, `85–94%`, `75–84%`, repetitions, and new words), with locale-aware numbers, `Copy summary`, and `Export CSV`.
- **Character and line limits without false alarms:** Reads explicit limits from XLIFF `maxwidth` (`size-unit="char"`), developer comments, and collapsible optional spreadsheet columns (`Max chars`, `Max lines`, and `Context or notes`, supporting plain numbers, `40x2` notation, and comment-based notes), skipping pixel sizes and unrelated numbers.
- **Calm inline feedback and QA warnings:** Segments with limits show spaced readouts (turning warm amber when exceeded, without blocking typing or export) and trigger a toggleable `Length limit` warning when you run QA checks. Formatting tags are excluded from limit counts while placeholders stay counted.
- **Refreshed samples and tidier header:** Added a multi-column game localization spreadsheet (`sunstone-quest.xlsx`) under `Documents`, added `maxwidth` limits to the sample XLIFF, refreshed the Lantern Harbor `.po` sample with three comment-based limits, softened the top-bar filename and language pair, and fixed column A cell references in spreadsheet Live Preview.

## v2.7.0 · Ten new formats, safer exports, and faster files · December 29, 2026

- **Ten new formats (38 total):** Added XLIFF 2.0, Android strings.xml, Apple `.xcstrings` and `.strings`, YAML, INI/CFG, game `.lng`, TSV, TOML, and Mozilla Fluent `.ftl`, all with Live Preview and `.algoloc` project bundles.
- **Stronger round-trips and editable plurals:** Preserved original XML skeletons in place across XLIFF, SDLXLIFF, MXLIFF, MQXLIFF, and MQXLZ, added rich inline formatting in ODT and ODP, kept obsolete `#~` entries in PO exports, made PO and Qt `.ts` plural forms directly editable, and softened `Fuzzy` badges to a calm amber tone.
- **Smarter tag protection for Local AI:** Protected printf placeholders such as `%1$s`, `%d`, and `%(name)s` across PO and Android files, recognized attributed opening tags in PO and Fluent catalogs, and allowed unchanged literal CLI placeholders such as `<dir>` without false rejections.
- **Faster large files and tidier headers:** Deferred off-screen segment rendering, streamlined row setup, moved initial QA checks off the loading screen so big catalogs open smoothly, raised `Translation memory` and `Glossary` panel headings to match body text, and gave the autosave badge more breathing room.

## v2.6.0 · Safer bulk editing, regex, and batch AI rewrite · December 29, 2026

- **Regex and previewed replacements:** Added a `Regex` option to the search bar that filters and replaces text outside inline tags with capture groups and safety checks. Clicking `Replace…` now opens a Before to After checkbox preview so no bulk edit is blind, with one-step `Ctrl+Z` undo.
- **Optional AI pattern helper:** When `Regex` is checked and Local AI is connected, a quiet `Regex with AI` button lets you describe the change in plain language and preview the resulting pattern directly on your segments.
- **Batch AI rewrite for translated segments:** Once a file has translated segments, a quiet `Rewrite translated segments…` action appears in `Local AI` (staying hidden on fresh files) to adjust tone, register, or length segment by segment. Only changed, tag-safe edits appear in the checkbox preview, and accepted rewrites stay unvalidated with `AI` badges so nothing exports unreviewed.
- **Stronger context-key safeguards:** Automatic propagation no longer crosses between different non-empty context keys (while manual propagation stays available), and Main TM entries now let you edit or clear their context key inline under `Manage`.

## v2.5.0 · Context-aware local AI and translation memory · December 29, 2026

- **Context-aware local AI:** File keys, headings, titles, headers, footers, speaker notes, and developer comments already inside your files now guide both single-segment suggestions and Pre-translate, while generic numbering like `Paragraph 12` is ignored.
- **Optional `Draft context brief`:** Next to `Notes for AI` (when local AI is enabled), draft a short brief covering domain, tone, audience, and conventions from a sample of your file, then edit, append, replace, or discard it before saving.
- **Context check on 100% TM matches:** Exact matches saved under a different key or surrounding text now show a quiet `Check context` cue with a quick preview of where they came from, and won't blindly override context during local AI suggestions or Pre-translate, while `101%` in-context matches stay calm and clear.

## v2.4.0 · Smarter term extraction, AI edit comparison, and Preview polish · December 29, 2026

- **Better term extraction under Manage:** Find repeated and tagged terms right from the Glossary empty state with much cleaner ranking, English singular and plural grouping, sorting by relevance, order in file, or count, and an optional definition column. When `View > Local AI` is enabled, you can also draft target translations for the list or selected rows and review everything before adding.
- **Filter and compare AI-assisted edits:** The `Segments` menu now filters `AI untouched` and `AI edited` rows with live counts. Edited `AI ▾` badges open a quiet word-level comparison against the original suggestion, while untouched `AI` badges stay calm and non-clickable.
- **Stronger glossary and custom tag context for Local AI:** Matched glossary definitions and notes now help Local AI pick the right wording, and target-only custom tags requested in `Notes for AI` (such as game gender tags) are allowed safely without loosening checks on normal segments.
- **Cleaner Live Preview bar:** Reordered modes to `Source | Target | Both` (`Target` default) with compact icon buttons for separate window and hide, and a clearer `Preview` toggle handle.
- **Fixes and polish:** Clicking `AlgoLoc` from `Manage` now returns cleanly to the start screen, find and replace protects inline tags, concordance search handles tag words safely, multi-image previews preserve separate alt texts, the narrow-laptop header stays clear in Spanish, and the guided tour covers Preview, AI comparisons, and term extraction.

## v2.3.1 · Stronger local AI safeguards and SalamandraTA support · December 27, 2026

- **Stronger draft safeguards:** Local AI validation now catches stray placeholder half-brackets, echoed prompt labels (such as `LOCALE:` or `FIX:`), and runaway character repetition loops before a broken draft can reach your segment.
- **Better SalamandraTA compatibility:** When you load a SalamandraTA model in LM Studio, Jan, or Ollama, AlgoLoc now automatically uses its recommended empty-system prompt format and translates segment by segment so inline tags stay intact.
- **Model-neutral setup text and clearer 12B note:** Updated the local AI setup copy and README to stay model-neutral after real-world localization testing showed that built-in Gemma 4 currently handles inline tags, tone, and regional Spanish more reliably than several third-party local models. Also noted in the `Most capable` tooltip that Gemma 4 12B works on 16 GB Apple Silicon Macs for text translation.

## v2.3.0 · Human-first workflow and transparent AI · December 27, 2026

Building on v2.0.0's move to 100% local, zero-cloud AI, this update was inspired by the article by Ana Atienza, Hélène Barnoncel, and Andrew Steel in Asetrad's [La Linterna del Traductor, issue 32, December 2026](https://lalinternadeltraductor.org/pdf/lalinterna_n32.pdf). AlgoLoc is an independent, open-source project, and v2.3.0 focuses on keeping human translation first while making optional local AI transparent and firmly under your control.

- **Clearer Local AI controls:** The AI tab and menu option are now clearly labeled `Local AI`. AI stays inactive until you enable it, and turning off `View > Local AI` (or using the new `Local AI` toggle in Screenshot Review's top bar) hides AI across the editor, Voice, and Screenshot Review for a human-only workspace.
- **Honest AI badges and export check:** Confirming a segment with `Ctrl+Enter` now keeps a quiet `AI` badge (noting whether you edited the suggestion or left it as is) inside the project and in downloaded Constructive Review HTML reports. Clearing a segment or replacing it from your translation memory removes that badge. If you export a final file while unvalidated AI suggestions are still open, AlgoLoc asks before continuing.
- **LM Studio, Jan, and Ollama:** `Connect LM Studio, Jan, or Ollama` opens the updated `Connect a local AI app` modal, which detects LM Studio and open-source Jan and Ollama running on your computer. The guided LM Studio walkthrough stays upfront, with a collapsible guide for Jan, Ollama, and other local apps, and mentions models trained on public or licensed data such as Apertus and IBM Granite.
- **Clearer wording:** Built-in AI cards now name `Gemma 4 E2B`, `Gemma 4 E4B`, and `Gemma 4 12B` upfront under `Fast`, `Balanced`, and `Most capable` with clearer download notes. `Pre-translate empty segments` is now a calmer secondary button with a short note explaining that filled segments stay as unvalidated AI suggestions. Visual LQA reports `AI: Nothing flagged` instead of claiming no issues exist, the wording across AI dialogs is simpler and less robotic, and the About window and README explain AlgoLoc's human-first, local-first approach.
- **Move markers and resize area boxes:** In Screenshot Review, you can now drag placed markers or highlight boxes to reposition them and drag the corner handles of an area box to resize it. Pressing `Escape` mid-drag cancels the move, and clicking empty space while a marker is selected simply deselects it instead of adding a new one.

## v2.2.0 · Offline Live Preview · December 26, 2026

- **Live Preview for all 28 formats:** Opens in a collapsible bottom drawer (folded to a quiet `⌃ Preview` bar by default, with `View > Preview` and a customizable `Ctrl+Shift+P` shortcut). Documents, slides, spreadsheets, web pages, Markdown, DITA, EPUB, and plain text appear with formatting preserved, while software and CAT files open in a clean reading view.
- **Synced reading and separate window:** Switch between `Target`, `Source`, and side-by-side `Both` with synced scrolling, click any sentence to jump straight to its segment, follow chapters, slides, and sheets automatically, read right-to-left languages properly, see clear placeholders for missing images, pop Preview into a separate window, and keep documents on a light paper surface even in dark mode.
- **More reliable tags with local AI:** Inline formatting and tags (including dense multi-tag Word paragraphs) can move naturally with target-language word order, minor spacing or bracket slips on valid placeholders are repaired automatically, and plain Office tags like bold, italics, underline, and superscript stay intact.
- **Everyday fixes:** Fixed `Notes for AI` leaking between files when switching projects, matched Preview toolbar buttons to the rest of the workspace, removed duplicate menus from the start screen, and tightened the search bar and autosave indicator on narrow mobile screens.

## v2.1.0 · Local AI checks for screenshots · December 26, 2026

- **On-device visual checks:** Added private, on-device AI visual checks to Screenshot Review using your existing Gemma 4 browser models (with no extra download) or a vision-capable model in LM Studio.
- **Two-pass review:** Each screenshot pair is checked first for layout overflow, clipping, overlap, and untranslated text, then for meaning, spelling, glossary consistency, and regional language rules. You can check all screens from Overview or one screen in Review, follow progress, cancel anytime, and automatically retry at a lighter resolution if memory runs tight.
- **Integrated workflow:** Findings appear alongside your own notes with a slate-blue `AI` badge, quoted text, one-click `Place pin` anchoring, double-click editing, and a `Clear AI issues` button. Also added a Layout category, a resizable side panel, compact language pickers, and a third EN-ES sample screenshot pair.

## v2.0.1 · Gemma 4 12B and Spanish regional rules · December 26, 2026

- **Optional 12B model:** Added an optional `Most capable` tier for built-in local AI powered by Google's Gemma 4 12B (`6.4 GB` download, recommended for 24 GB+ RAM) alongside `Fast` (E2B) and `Balanced` (E4B).
- **Sharper Spanish guidance:** Refined European, Mexican, and Latin American Spanish rules so singular interface strings default naturally to `tú`, while plural `you` uses `vosotros` (Spain) or `ustedes` (Latin America).
- **One-click disconnect:** Removed the extra confirmation step when disconnecting LM Studio so switching or disconnecting takes one click.

## v2.0.0 · 100% local, zero-cloud AI · December 26, 2026

- **Zero-cloud AI:** Removed cloud AI providers so nothing you translate ever leaves your computer, with zero accounts and zero API keys (any saved keys from older versions are cleared automatically on upgrade).
- **Built-in browser AI:** Download a compact Google Gemma 4 model once, run it on your computer's graphics hardware with automatic memory cleanup when idle, and manage or delete downloaded files under `Settings > Preferences`. For larger or custom local models, LM Studio moved to a simpler single-screen setup.
- **Built for local translation:** Tuned prompts with surrounding-segment context, faster restarts from browser cache, regional language guidance (such as Spain vs. Latin America Spanish), stricter respect for project notes, better checks for tags and voice edits, and a cleaner single-card suggestion box with draft history.
- **Workspace polish:** Cleaned up the AI, TM/Glossary, and QA panels, slimmed down Preferences, added auto-sizing notes and a dismissible Voice tip, updated the Mini Tour, and let `.zip` AlgoLoc project bundles open directly without renaming.

## v1.2.0 · Local voice dictation and accessibility · December 19, 2026

- **Accessibility and screen readers:** Clearer segment labels and status descriptions, polite announcements for matches and terms, silent visual whitespace markers, spoken tag labels, full arrow-key navigation in tabs and menus, and cleaner undo/redo during OS dictation (inspired by [Alicia González](https://www.linkedin.com/in/alicia-gonzalez-spanish-translator/)).
- **Private voice dictation:** Click the microphone or press `Shift` twice to dictate directly or speak changes while keeping inline tags intact. Audio stays entirely on your computer, with smart defaults per segment and a note when using the offline HTML file.
- **Pre-translation and Gemini updates:** Added an optional slower processing toggle for batch pre-translation (keeping single-segment suggestions and voice edits fast), a tidier AI panel with a compact Voice card, and Gemini Helium (`gemini-helium`) as the default Gemini model.
- **Clearer OpenRouter errors:** Improved reliability and error messages for rate limits, billing, sign-in, and unavailable models.

## v1.1.3 · Quick term shortcut and cleaner headers · December 18, 2026

- **Faster term adding:** Added a customizable `Ctrl+Shift+E` shortcut and pre-filled selection for `+ Term` (from either Source or Target), with smart field focus, `Enter` or `Ctrl+Enter` to save, a quiet shortcut tip, and an updated tour hint (suggested by Pablo Pérez).
- **Cleaner segment frames:** Simplified segment context headers so only the translatable segments are framed on screen.

## v1.1.2 · 1:1 character count default · December 17, 2026

- Changed `View > Count characters…` default expansion allowance from 30% to 0% so target counts match the source length out of the box, stopped saving the untouched default on startup, and made the `−` and `+` buttons step by 5%.

## v1.1.1 · Quiet update indicator · December 17, 2026

- Added a quiet update dot on the start screen header for returning users (with a subtle version highlight and localized "What's new" tooltip that clears once Changelog is opened; hidden for first-time visitors).

## v1.1.0 · Redesigned Screenshot Review · December 17, 2026

- **Smoother Screenshot Review:** Dedicated screenshot drop card on the start screen, automatic subfolder and language-prefix pairing, direct Review view for single pairs, compact issue cards with Save/Cancel and inline delete, in-place `Mark as no issues` toggle, sticky bottom navigation with screen status picker, and reliable `Hide marks` and `Show marks` controls with download confirmation.
- **iPhone and iPad fixes:** Improved touch device detection so phones and tablets show generic shortcut hints, handheld-friendly AI notes, and tidy wrapping footer buttons (thanks to [Manuel Sánchez](https://www.linkedin.com/in/manusanchez2/) in #6).
- **Better sharing previews:** Added link preview cards and search metadata so AlgoLoc shares cleanly on LinkedIn and social media.

## v1.0.2 · Mobile layout and offline HTML link · December 16, 2026

- Fixed narrow laptop and tablet layout clipping in the glossary and translation memory headers, and stacked the side panel below the editor on small screens.
- Added a download link in About and the README for the standalone offline HTML file on GitHub Releases.
- Added friendly GitHub issue templates for bug reports and interface translations.

## v1.0.1 · AltGr typing and better tag handling · December 16, 2026

- **Keyboard and mobile fixes:** Fixed Windows/Linux AltGr typing (`@`, `#`, `€`), mobile shortcut layout, touch panel dividers, and shortcut validation (thanks to [Manuel Sánchez](https://www.linkedin.com/in/manusanchez2/) in #1), and hid Mac-only shortcut hints on touch-first phones and tablets.
- **Faster batch runs and tags:** Added faster batch pre-translation with single-segment fallback, improved AI tag preservation and retries, clearer rate-limit wait status, and automated checks for AI and tags.

## v1.0.0 · First public release · December 16, 2026

- **Local-first CAT workspace:** Browser tool with light and dark modes, 28 file formats, `.algoloc` project bundles, an interactive tour, and ready-to-try sample files on the start screen.
- **Core translation tools:** Integrated translation memory (TMX) and glossary (TBX/CSV) managers, term extraction, QA checks, character counter, and downloadable Constructive Review HTML reports.
- **Screenshot Review (LQA):** Compare original and translated screens side by side and export annotated HTML reports.
- **Optional AI:** Cloud AI (OpenRouter, Gemini, Anthropic, OpenAI, custom API) and local AI (LM Studio, Ollama).
- **Interface localization:** Extensible `.po` catalogs with English and Spanish included.
