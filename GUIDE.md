# AlgoLoc Guide for Teachers and Students

A quick, practical guide to using AlgoLoc in translation and localization classes with zero installs, accounts, or server uploads.

## 1. Starting safely in class

- Open **[algoloc.algomasquetraducir.com](https://algoloc.algomasquetraducir.com)** in Chrome, Edge, or Firefox. Everything runs locally in the browser; files stay on each student's computer.
- If a classroom has unreliable internet, download the standalone single-file HTML (`algoloc-v*-offline.html`) from **[GitHub Releases](https://github.com/algomasquetraducir/algoloc/releases/latest)** and open it directly from disk. (Built-in browser AI and voice dictation require the hosted web version.)
- Set the **source and target languages** on the start screen before dropping files.

## 2. First translation (mini-tour and samples)

- Click **AlgoLoc mini-tour (HTML)** on the start screen to walk through confirming segments (`Ctrl+Enter`), translation memory reuse, glossary highlighting, inline tags, QA checks, Live Preview, Review mode, and local AI.
- Under **Supported files**, click any category chip (**Documents**, **Web, apps and code**, **CAT and bilingual**, **DTP**, **Memories**, **Glossaries**, **AlgoLoc project**) to open a ready-made sample file. **AlgoLoc project** opens a 2-file v4 tour (`algoloc-tour.html` and `ui-strings.po`) pre-loaded with translation memory (`101%` and `Check context`), glossary terms, character limits, editable plurals, and a sample Review note.
- Every confirmed segment saves automatically to the project's **Translation memory** and stays in **Recent projects** (up to 5 projects per browser).
- Click **AlgoLoc** in the top-left corner at any time to save and return to the start screen.

## 3. Working with multi-file projects

- Opening a single file keeps the editor minimal.
- To translate a batch together, drop **multiple files or a folder** on the start screen, or choose **File > Add files to project…** inside an open project.
- Use the top-bar file switcher (or `Alt+Shift+↑` / `Alt+Shift+↓`) to jump between files with live progress bars.
- **Search** shows **Also in** links for matching sibling files; **Replace** includes an optional **All files** preview; **QA** lets you switch between **Current file** and **All files**; **Project statistics** combines cross-file repetitions and lets you click any file to inspect it.
- Choose **File > Export all files (.zip)** to deliver all translated files together while preserving folder paths (`.po` files also compile sibling `.mo` binaries automatically).

## 4. Hand-in and return with `.algoloc` bundles

- **Students:** Choose **File > Save AlgoLoc project** to download a single `.algoloc` bundle containing the source file(s), translations, validation state, notes, translation memory, and glossary. Single-file projects write schema v3; multi-file projects write schema v4.
- **Teachers:** Open a student's `.algoloc` bundle straight from the start screen. Turn on **View > Review** to leave category- and severity-tagged comments (linguistic, terminology, meaning, fluency, consistency, internationalization, cultural adaptation, layout, or kudos) and mark edits cleanly.
- Export a standalone, printable report from the **Review** tab (**Download report**). Multi-file projects export one combined HTML report grouped by file. Return either the HTML report, the updated `.algoloc` bundle, or both.

## 5. Screenshot Review (LQA)

- Open the **Screenshot LQA** tab on the start screen and drop source and translated screenshots (or click **Sample screenshots** to try it).
- Naming folders (`en/` + `es/`, `source/` + `target/`) or filenames (`Source_01` + `Target_01`) pairs screens automatically.
- In Review view, click to drop a pin or drag to draw an area box, zoom with the scroll wheel, hold `Space` to drag when zoomed, press `H` to hide/show markers, and export a self-contained HTML report with **Download report**.

## 6. Optional 100% local AI (human-first)

- AI is inactive until someone enables it and can be hidden anytime from **View > Local AI** for strictly human-only coursework.
- Choose **built-in browser AI** (Google's Gemma 4 via WebGPU, no account or API key) or connect a local desktop app (**LM Studio**, **Jan**, or **Ollama**).
- If **Jan** asks for an API key, turn off Authentication in Jan's *Settings → API Server*. If **Ollama** blocks the hosted site, add `https://algoloc.algomasquetraducir.com` to `OLLAMA_ORIGINS`.
- AI-assisted drafts always remain **unvalidated** with a visible **AI** badge (and keep **AI untouched** vs. **AI edited** tracking inside projects and Constructive Review reports). Exporting a final file while unvalidated AI drafts remain always asks for confirmation first.

## 7. Useful extras for translation classes

- **Project statistics:** Click the word and progress counter in the top bar for segment, word, character, repetition, and translation memory leverage tables (`101%`, `100%`, fuzzy bands, repetitions, new words), plus **Copy summary** and **Export CSV**.
- **QA and pseudo-translation:** Use the **QA** tab to catch missing tags, numbers, glossary terms, spaces, length limits, and inconsistent translations. Use **Export pseudo-translation…** at the bottom of **QA** to preview layout expansion without altering the project.
- **Character counter:** Open **View > Count characters…** for a quick source-to-target expansion check.
- **Custom interface languages:** Translators and students can translate AlgoLoc itself using **Settings > Preferences > Download English template (.po)** and test it live with **Load custom language (.po)**.
