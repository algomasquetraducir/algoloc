# Real / public sample corpus

Licensed fixtures for maturity smoke tests. Prefer **semantic** parse → reconstruct → reparse (entry snapshots). Never compare rebuilt ZIP/file byte hashes.

## Files

| File | License / origin | Notes |
| --- | --- | --- |
| `article-public.html` | CC0 (AlgoLoc test fixture) | Multi-paragraph article with headings/links |
| `ui-strings.json` | CC0 (AlgoLoc test fixture) | Flat UI string map (AlgoLoc JSON is key→string only) |
| `ui-strings.xliff` | CC0 (AlgoLoc test fixture) | XLIFF 1.2 bilingual units |
| `readme-style.md` | CC0 (AlgoLoc test fixture) | Markdown with headings/lists/inline code |
| `gettext-demo.po` | CC0 (AlgoLoc test fixture) | Small gettext catalog with header + plurals-friendly entries |
| `mini-public.epub` | CC0 (AlgoLoc test fixture) | Minimal EPUB 2 package |

Also exercised from repo root (not copied here):

| File | Notes |
| --- | --- |
| `samples/ponencia.docx` | Near-real Word doc (manual + optional Node smoke) |
| `samples/mision02_es.po` | Game/localization PO with color tags |

## Known limits

- **Real IDML ZIP packages** — not shipped; `samples/sample.idml` is synthetic XML only. Drop a customer IDML locally for manual smoke.
- **Studio / memoQ desktop exports** — rely on existing CAT torture fixtures + manual drop; do not commit proprietary dumps.
- If a public file fails with a non-trivial parser issue during maturity work: document here and skip soft-assert rather than rewriting the parser mid-pass.
- **JSON shape:** AlgoLoc JSON import expects a flat `key → string` map (not nested objects).

## Customer files

Drop private documents under `tmp/` (gitignored patterns) or keep them outside the repo. Do not commit copyrighted customer files.
