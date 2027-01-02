# DESIGN.md

Compact visual and interaction guide for AlgoLoc. Key invariants are also summarized in `AGENTS.md` so contributors and coding agents keep every panel consistent.

## 1. Calm philosophy

- The interface stays quiet so translators focus on text, not chrome.
- **Ciruela** (`--accent`: `#6e4a86` light, `#977da8` dark) is reserved for active states, focus rings, progress, and meaning. Neutral hovers stay subtle (`--chip`, `--hover`, or `6%` accent tint).
- No inline styles in HTML or JS; keep all visual rules in `src/style.css`.

## 2. Color and surface tokens

| Token | Light | Dark | Purpose |
| --- | --- | --- | --- |
| `--bg-main` | `#f7f6f1` | `#1f1d1a` | Warm-paper app shell and panel canvas |
| `--bg-secondary` | `#ffffff` | `#161513` | Inputs, cards, buttons, segment boxes |
| `--bg-tertiary` | `#e2e0d6` | `#302d28` | Standard hairline borders and dividers |
| `--line` | `#e2e0d6` | `#302d28` | Layout separators |
| `--chip` | `#eceae4` | `#2c2926` | Quiet hover/pill fills |
| `--text-primary` | `#161513` | `#ffffff` | Primary reading ink |
| `--text-secondary` | `#5c5a53` | `#b5b0a6` | Meta labels, hints, collapsed handles |
| `--accent` | `#6e4a86` | `#977da8` | Active tabs, focus rings, validated/primary actions |

- **Document preview paper rule:** Visual client documents (`HTML`, `EPUB`, `DOCX`, `ODT`, `PPTX`, `ODP`, `XLSX`, `ODS`, `CSV`) render on a true light paper surface (`#ffffff` / `#1b1a17`) over a subtle desk (`#ece9e1` light, `#141210` dark) so author colors never become unreadable in dark mode. Text-first views (`Markdown`, `DITA`, `TXT`, and the Reading pass) adapt to AlgoLoc's theme.

## 3. Typography scale

- UI font: `Figtree` (self-hosted in `src/assets/fonts/`).
- Wordmark/display font: `Fraunces` (self-hosted in `src/assets/fonts/`).
- Monospace: system `ui-monospace` stack.

| Token | Default | Large text mode | Typical use |
| --- | --- | --- | --- |
| `--text-size-meta` | `12px` | `13px` | Tiny structural labels only (segment indices, context paths, collapsed handles) |
| `--text-size-sm` | `13px` | `14px` | Panel toolbar buttons, selects, secondary controls |
| `--text-size-base` | `14px` | `16px` | Body copy, panel messages, notices, QA findings, tabs, links, primary controls |
| `--text-size-md` | `15px` | `17px` | Segment editors and longer reading blocks |

- **Readable minimum rule:** All readable prose, panel messages, status/error notices, QA findings, headings, buttons, and clickable action links MUST use `--text-size-base` (`14px`) (or `--text-size-sm` `13px` only for compact panel toolbar controls matching `.btn-panel-action`). Never use `--text-size-meta` (`12px`) or hardcoded sizes below `13px` for readable prose, notices, findings, headings, or action links.

## 4. Controls and button hierarchy

- **Standard panel toolbar button** (`+ Reference`, `Manage`, Preview bar buttons, section `<select>`): `height: 28px`, `padding: 0 10px`, `font-size: var(--text-size-sm)`, `font-weight: 500`, `border: 1px solid var(--bg-tertiary)`, `border-radius: 6px`, `background: var(--bg-secondary)`, `white-space: nowrap`. Hover shifts border to `var(--accent)` with `rgba(var(--accent-rgb), 0.06)` fill.
- **Quiet inline action links:** Reuse `.ai-quiet-link` (`font-size: var(--text-size-base)`, underline, `color: var(--accent)` hover) across panels so links stay legible and hover behavior stays consistent.
- **Modal actions:** Primary commit button uses `.btn-modal-primary` (Ciruela); secondary/cancel uses `.btn-modal-neutral`; close uses `.btn-modal-close` (`×`).
- **Split resizers:** Stored and clamped as percentages (`#resizer-v`: `22%` to `50%`, double-click reset `30%`; `#resizer-preview-h`: `24%` to `62%`, double-click reset `42%`). Suppress iframe pointer events during drag.
- **Loading and spinners:** Async inline operations use the shared `.inline-spinner` (`14px` circle, `2px` border at `rgba(var(--accent-rgb), 0.25)` with `var(--accent)` top arc, `0.8s linear infinite` using `@keyframes spin`, static under `prefers-reduced-motion: reduce`), paired with an `aria-live="polite"` status label and a `Cancel` action when cancellable.

## 5. Layout and mobile rules

- Start screen (`#top-stats-area.is-hidden`) hides `.header-logo-divider` and `.menu-bar` so editor menus never duplicate landing controls.
- At `<= 780px`, `.workspace` stacks vertically. When Live Preview is open on mobile, `.pane-right` hides temporarily so the screen shows two generous halves (`Segments` + `Preview`) rather than three cramped panes, and `Open in a separate window` hides.
- At `<= 600px`, `.search-replace-widget` wraps options onto row 2 so `Search...` stays readable.
- At `<= 560px`, `.autosave-badge` collapses to a centered dot/spinner pill while preserving screen-reader text via `aria-live="polite"`.

## 6. Copy and localization

- Plain, translator-first wording with zero technical jargon.
- Capitalize `Local AI` only as a standalone UI label, menu item, or tab name (`View > Local AI`, `Local AI` tab). Always write lowercase `local AI` inside sentences, button phrases, headings, and `CHANGELOG.md`.
- Pair directional controls consistently (`Open in a separate window ↗` / `↙ Dock in editor`, `⌃ Preview` / `⌄ Hide preview`).
- Spanish follows sentence case, uses `Origen` / `Destino`, puts a space before `%` (`{value} %`), and avoids ampersands (`&`) and em dashes (`—`) across `.po` files and `CHANGELOG.md`.
