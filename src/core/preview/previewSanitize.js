// src/core/preview/previewSanitize.js
// Pure offline sanitization, safe inline rendering, and fallback document CSS
// for AlgoLoc's zero-script, zero-network Live Preview sandbox.

export const PREVIEW_IFRAME_CSP =
    "default-src 'none'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:;";

const RTL_PRIMARY_LANGS = new Set([
    'ar', 'arc', 'dv', 'fa', 'ha', 'he', 'iw', 'khw', 'ks', 'ku', 'ps', 'sd', 'ug', 'ur', 'yi'
]);

const STRIP_ELEMENT_TAGS = new Set([
    'SCRIPT', 'NOSCRIPT', 'IFRAME', 'FRAME', 'FRAMESET', 'OBJECT', 'EMBED', 'APPLET',
    'FORM', 'BASE', 'SVG'
]);

const URL_ATTRS = new Set(['href', 'src', 'xlink:href', 'action', 'formaction', 'poster', 'background']);

const SAFE_INLINE_HTML_TAGS = new Set([
    'B', 'I', 'U', 'S', 'DEL', 'INS', 'EM', 'STRONG', 'SMALL', 'MARK', 'SUB', 'SUP',
    'CODE', 'KBD', 'SAMP', 'VAR', 'Q', 'CITE', 'ABBR', 'SPAN', 'A', 'BR', 'WBR'
]);

const SAFE_OFFICE_TAGS = new Set(['B', 'I', 'U', 'SUP']);

const STRAY_LVTAG_RE = /\u27e6LVTAG[^\u27e7]*\u27e7/g;

/**
 * Minimal picture icon for offline / unbundled image placeholder frames.
 */
const MISSING_IMAGE_ICON_SVG =
    '<svg class="al-img-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
    '<rect x="3" y="4" width="18" height="16" rx="2"></rect>' +
    '<circle cx="9" cy="10" r="1.5"></circle>' +
    '<path d="M21 15l-5-5L5 20"></path>' +
    '</svg>';

/**
 * Low-specificity base document stylesheet injected BEFORE any sanitized author
 * `<style>` tags so pages whose external CSS is absent look crisp and readable
 * while author inline styles win cleanly.
 */
export const BASE_FALLBACK_CSS = `
:root { color-scheme: light; }
html { font-size: 14px; }
body {
  margin: 0;
  padding: 20px 24px 32px;
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Figtree, system-ui, sans-serif;
  line-height: 1.6;
  color: #1b1a17;
  background: #ece9e1;
  word-wrap: break-word;
  overflow-wrap: break-word;
}
body.al-surface-paper {
  background: #ece9e1;
}
body.al-surface-paper.al-theme-dark {
  background: #141210;
}
body.al-surface-theme {
  background: #f7f6f1;
  color: #161513;
}
body.al-surface-theme.al-theme-dark {
  background: #1f1d1a;
  color: #f4f1ea;
}
body.al-surface-paper > .al-doc-root,
body.al-surface-paper > main,
body.al-surface-paper > article,
body.al-surface-paper > .al-paper-sheet {
  background: #ffffff;
  color: #1b1a17;
}
.al-doc-sheet {
  max-width: 760px;
  margin: 0 auto;
  background: #ffffff;
  color: #1b1a17;
  border: 1px solid #dfdcd2;
  border-radius: 6px;
  padding: 28px 34px;
  box-shadow: 0 1px 4px rgba(22, 21, 19, 0.06);
}
.al-theme-dark .al-doc-sheet {
  border-color: #3a3630;
  box-shadow: 0 2px 10px rgba(0, 0, 0, 0.35);
}
.al-html-body {
  max-width: 820px;
  margin: 0 auto;
  background: #ffffff;
  color: #1b1a17;
  border: 1px solid #dfdcd2;
  border-radius: 6px;
  padding: 24px 28px;
  box-shadow: 0 1px 4px rgba(22, 21, 19, 0.06);
}
.al-theme-dark .al-html-body {
  border-color: #3a3630;
}
h1, h2, h3, h4, h5, h6 { line-height: 1.28; margin: 1.1em 0 0.45em; font-weight: 650; }
h1 { font-size: 1.65em; margin-top: 0; }
h2 { font-size: 1.3em; }
h3 { font-size: 1.12em; }
h4, h5, h6 { font-size: 1em; }
p { margin: 0.65em 0; }
ul, ol { margin: 0.6em 0; padding-left: 1.6em; }
li { margin: 0.25em 0; }
blockquote {
  margin: 0.8em 0;
  padding: 0.4em 0.9em;
  border-left: 3px solid #c8c4b8;
  color: #5c5a53;
}
.al-theme-dark.al-surface-theme blockquote {
  border-left-color: #524d44;
  color: #b5b0a6;
}
hr { border: 0; border-top: 1px solid #e2e0d6; margin: 1.2em 0; }
pre, code {
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 0.9em;
}
code {
  background: rgba(110, 74, 134, 0.07);
  padding: 0.1em 0.35em;
  border-radius: 4px;
}
pre {
  background: #f4f2ec;
  border: 1px solid #e2e0d6;
  border-radius: 6px;
  padding: 10px 14px;
  overflow-x: auto;
  white-space: pre-wrap;
}
.al-theme-dark.al-surface-theme pre {
  background: #161513;
  border-color: #302d28;
}
table {
  border-collapse: collapse;
  width: 100%;
  margin: 0.9em 0;
  font-size: 0.95em;
}
th, td {
  border: 1px solid #dfdcd2;
  padding: 6px 10px;
  text-align: left;
  vertical-align: top;
}
th {
  background: #f4f2ec;
  font-weight: 600;
}
.al-theme-dark.al-surface-theme th,
.al-theme-dark.al-surface-theme td {
  border-color: #3a3630;
}
.al-theme-dark.al-surface-theme th {
  background: #2c2926;
}
a { color: #6e4a86; text-decoration: underline; text-underline-offset: 2px; cursor: pointer; }
.al-theme-dark.al-surface-theme a { color: #bfa6d0; }
img { max-width: 100%; height: auto; }
.al-doc-hf {
  font-size: 0.85em;
  color: #66635b;
  padding-bottom: 10px;
  margin-bottom: 16px;
  border-bottom: 1px solid #e6e4dc;
}
.al-doc-hf-footer {
  padding-bottom: 0;
  padding-top: 10px;
  margin-bottom: 0;
  margin-top: 20px;
  border-bottom: 0;
  border-top: 1px solid #e6e4dc;
}
.al-doc-title { font-size: 1.9em; font-weight: 700; margin: 0 0 0.3em; }
.al-doc-subtitle { font-size: 1.15em; color: #5c5a53; margin: 0 0 1em; font-weight: 500; }
.al-slide-wrap { max-width: 780px; margin: 0 auto; }
.al-slide-card {
  background: #ffffff;
  color: #1b1a17;
  border: 1px solid #dfdcd2;
  border-radius: 8px;
  padding: 28px 34px;
  box-shadow: 0 2px 8px rgba(22, 21, 19, 0.08);
  display: flex;
  flex-direction: column;
  justify-content: center;
  gap: 12px;
  min-height: 280px;
}
.al-theme-dark .al-slide-card { border-color: #3a3630; }
.al-slide-kicker {
  font-size: 0.8em;
  font-weight: 600;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  color: #6e4a86;
}
.al-slide-title { font-size: 1.55em; font-weight: 700; margin: 0; line-height: 1.25; }
.al-slide-text { font-size: 1.05em; margin: 0; line-height: 1.45; }
.al-slide-media { display: flex; flex-wrap: wrap; gap: 10px; margin-top: 6px; }
.al-slide-media img { max-height: 240px; border-radius: 4px; border: 1px solid #e6e4dc; }
.al-slide-notes {
  margin-top: 10px;
  padding: 10px 14px;
  border-radius: 6px;
  border: 1px solid #dfdcd2;
  background: #f7f6f1;
  color: #4f4d46;
  font-size: 0.9em;
}
.al-theme-dark .al-slide-notes {
  border-color: #3a3630;
  background: #1f1d1a;
  color: #b5b0a6;
}
.al-slide-notes-label { font-weight: 600; margin-bottom: 4px; font-size: 0.85em; opacity: 0.85; }
body:has(.al-sheet-layout) {
  padding: 12px 16px 14px;
  height: 100vh;
  box-sizing: border-box;
  overflow: hidden;
  display: flex;
  flex-direction: column;
}
.al-sheet-layout {
  display: flex;
  flex-direction: column;
  flex: 1 1 auto;
  min-height: 0;
}
.al-sheet-wrap { max-width: 100%; margin: 0 auto; overflow-x: auto; }
.al-sheet-layout .al-sheet-wrap {
  flex: 1 1 auto;
  min-height: 0;
  width: 100%;
  overflow: auto;
}
.al-sheet-table {
  width: 100%;
  border-collapse: collapse;
  background: #ffffff;
  color: #1b1a17;
  margin: 0;
  font-size: 0.9em;
}
.al-sheet-table th,
.al-sheet-table td {
  box-sizing: border-box;
}
.al-sheet-table thead th {
  position: sticky;
  top: 0;
  z-index: 4;
  box-shadow: inset 0 -1px 0 #d5d1c6;
}
.al-sheet-table th.al-col-head {
  position: sticky;
  top: 0;
  z-index: 4;
  overflow: visible;
  background: #f4f2ec;
  color: #5c5a53;
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 0.82em;
  font-weight: 600;
  text-align: center;
  min-width: 68px;
  padding-left: 22px;
  padding-right: 22px;
}
.al-sheet-table th.al-col-head:hover {
  z-index: 12;
}
.al-sheet-table tbody tr:has([data-al-block]) {
  cursor: pointer;
}
.al-sheet-table th.al-col-head[data-al-protected="true"] {
  padding-left: 10px;
  padding-right: 10px;
}
.al-sheet-table th.al-col-head.al-col-text {
  min-width: 180px;
}
.al-col-hide-btn {
  position: absolute;
  top: 50%;
  right: 7px;
  left: auto;
  transform: translateY(-50%);
  width: 18px;
  height: 18px;
  padding: 0;
  border: 0;
  border-radius: 3px;
  background: transparent;
  color: #5c5a53;
  font-size: 13px;
  line-height: 1;
  cursor: pointer;
  opacity: 0;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  transition: opacity 0.12s ease, background-color 0.12s ease, color 0.12s ease;
  z-index: 2;
}
.al-col-hide-btn svg {
  display: block;
  pointer-events: none;
}
.al-col-hide-btn[data-al-tip]::after {
  content: attr(data-al-tip);
  position: absolute;
  top: calc(100% + 5px);
  right: 0;
  padding: 4px 8px;
  border-radius: 5px;
  background: #1b1a17;
  color: #f4f1ea;
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
  font-size: 11px;
  font-weight: 500;
  line-height: 1.25;
  white-space: nowrap;
  pointer-events: none;
  opacity: 0;
  box-shadow: 0 4px 12px rgba(0, 0, 0, 0.22);
  transition: opacity 0.12s ease;
  z-index: 30;
}
.al-sheet-table th.al-col-head[data-al-col="0"] .al-col-hide-btn[data-al-tip]::after {
  left: 0;
  right: auto;
}
.al-col-hide-btn[data-al-tip]:hover::after,
.al-col-hide-btn[data-al-tip]:focus-visible::after {
  opacity: 1;
}
.al-sheet-table th.al-col-head:hover .al-col-hide-btn,
.al-col-hide-btn:focus-visible {
  opacity: 1;
}
.al-col-hide-btn:hover {
  background: rgba(110, 74, 134, 0.12);
  color: #1b1a17;
}
.al-col-hide-btn:focus-visible {
  outline: 2px solid #6e4a86;
  outline-offset: 1px;
}
@media (hover: none) {
  .al-col-hide-btn {
    opacity: 0.72;
  }
}
.al-sheet-table th.is-col-hidden,
.al-sheet-table td.is-col-hidden {
  display: none;
}
.al-col-resizer {
  position: absolute;
  top: 0;
  right: -4px;
  width: 8px;
  height: 100%;
  cursor: col-resize;
  user-select: none;
  z-index: 2;
}
.al-col-resizer:hover,
.al-col-resizer.is-resizing {
  background: rgba(110, 74, 134, 0.45);
}
.al-sheet-table th.al-col-head:last-child .al-col-resizer {
  right: 0;
  width: 6px;
}
.al-sheet-table th.al-col-head.is-last-visible-col .al-col-resizer {
  right: 0;
  width: 6px;
}
.al-sheet-status-strip {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px 14px;
  margin: 0 0 8px;
  font-size: 0.82em;
  color: #5c5a53;
}
.al-sheet-status-strip.is-hidden {
  display: none;
}
.al-theme-dark .al-sheet-status-strip {
  color: #b5b0a6;
}
.al-sheet-window-note {
  margin: 0;
  font-size: 1em;
  color: inherit;
  text-align: left;
}
.al-theme-dark .al-sheet-window-note {
  color: #b5b0a6;
}
.al-sheet-table th.al-row-head {
  background: #f4f2ec;
  color: #5c5a53;
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 0.82em;
  font-weight: 500;
  text-align: center;
  width: 38px;
  min-width: 38px;
}
.al-dita-wrap, .al-md-wrap, .al-txt-wrap, .al-reading-wrap {
  max-width: 720px;
  margin: 0 auto;
}
.al-dita-note {
  margin: 0.8em 0;
  padding: 10px 14px;
  border-left: 3px solid #6e4a86;
  background: rgba(110, 74, 134, 0.06);
  border-radius: 0 6px 6px 0;
}
.al-theme-dark .al-dita-note {
  border-left-color: #977da8;
  background: rgba(151, 125, 168, 0.12);
}
.al-reading-header {
  font-size: 0.82em;
  color: #5c5a53;
  border-bottom: 1px solid #e2e0d6;
  padding-bottom: 8px;
  margin-bottom: 14px;
}
.al-theme-dark .al-reading-header {
  color: #b5b0a6;
  border-bottom-color: #302d28;
}
.al-reading-group {
  font-size: 0.78em;
  font-weight: 650;
  text-transform: uppercase;
  letter-spacing: 0.04em;
  color: #5c5a53;
  margin: 16px 0 6px;
}
.al-theme-dark .al-reading-group { color: #b5b0a6; }
.al-reading-line {
  padding: 4px 8px;
  margin: 2px -8px;
  border-radius: 5px;
  line-height: 1.55;
}
.al-txt-line { min-height: 1.4em; margin: 0.18em 0; white-space: pre-wrap; }
.al-txt-blank { height: 0.8em; }
.al-img-placeholder {
  display: inline-flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 6px;
  max-width: 100%;
  min-width: 140px;
  margin: 8px 0;
  padding: 16px 20px;
  border: 1.5px dashed #c8c4b8;
  border-radius: 8px;
  background: #f8f7f2;
  color: #5c5a53;
  text-align: center;
  font-size: 0.88em;
  line-height: 1.35;
  cursor: pointer;
  box-sizing: border-box;
}
.al-img-placeholder:hover {
  border-color: #6e4a86;
  background: rgba(110, 74, 134, 0.06);
}
.al-img-placeholder.is-active {
  border-color: #6e4a86;
  box-shadow: 0 0 0 2px rgba(110, 74, 134, 0.25);
}
.al-img-icon { width: 22px; height: 22px; opacity: 0.6; }
.al-img-alt { max-width: 380px; }
.al-seg {
  border-radius: 3px;
  cursor: pointer;
  transition: background-color 110ms ease, box-shadow 110ms ease;
}
.al-seg:hover {
  background: rgba(110, 74, 134, 0.11);
}
.al-seg.is-active {
  background: rgba(110, 74, 134, 0.16);
  box-shadow: 0 0 0 1.5px rgba(110, 74, 134, 0.55);
}
.al-theme-dark.al-surface-theme .al-seg:hover {
  background: rgba(151, 125, 168, 0.2);
}
.al-theme-dark.al-surface-theme .al-seg.is-active {
  background: rgba(151, 125, 168, 0.28);
  box-shadow: 0 0 0 1.5px rgba(151, 125, 168, 0.72);
}
.al-seg.is-untranslated {
  color: #6e6b63;
  font-style: italic;
  opacity: 0.78;
}
.al-theme-dark.al-surface-theme .al-seg.is-untranslated {
  color: #a6a095;
  opacity: 0.8;
}
.al-align-left { text-align: left; }
.al-align-center { text-align: center; }
.al-align-right { text-align: right; }
.al-align-justify { text-align: justify; }
.al-list-indent-0 { padding-left: 1.4em; }
.al-list-indent-1 { padding-left: 2.8em; }
.al-list-indent-2 { padding-left: 4.2em; }
`;

/**
 * @param {string} [langCode]
 * @returns {boolean}
 */
export function isRtlLanguage(langCode) {
    const raw = String(langCode || '').trim().toLowerCase();
    if (!raw) return false;
    const primary = raw.split(/[-_]/)[0];
    return RTL_PRIMARY_LANGS.has(primary);
}

/**
 * @param {string} [str]
 * @returns {string}
 */
export function escapeHtml(str) {
    return String(str ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

/**
 * Strips remote fetches, @import, expression(), behavior:, and javascript: URLs from CSS.
 * Keeps safe local / inline rules and `data:` / `blob:` URIs.
 * @param {string} css
 * @returns {string}
 */
export function sanitizeCssText(css) {
    let out = String(css ?? '');
    // Strip CSS comments that could obfuscate tokens
    out = out.replace(/\/\*[\s\S]*?\*\//g, '');
    // Strip @import rules completely
    out = out.replace(/@import\b[^;]*;?/gi, '');
    // Strip legacy IE expression() and behavior:
    out = out.replace(/expression\s*\([^)]*\)/gi, 'none');
    out = out.replace(/behavior\s*:[^;}]*/gi, '');
    // Neutralize javascript:/vbscript:/remote http(s)/protocol-relative url(...)
    out = out.replace(/url\(\s*(['"]?)([^)'"]+)\1\s*\)/gi, (_full, _q, rawUrl) => {
        const trimmed = String(rawUrl || '').trim();
        if (/^(?:data:image\/(?!svg\+xml)|blob:|#)/i.test(trimmed)) {
            return `url("${trimmed.replace(/"/g, '')}")`;
        }
        return 'none';
    });
    return out;
}

/**
 * True when an image src is safe to keep in the offline preview iframe.
 * @param {string} src
 * @returns {boolean}
 */
function isSafeLocalImageSrc(src) {
    const trimmed = String(src || '').trim();
    if (!trimmed) return false;
    if (/^blob:/i.test(trimmed)) return true;
    if (/^data:image\/(?:png|jpe?g|gif|webp|bmp|avif|x-icon);base64,/i.test(trimmed)) return true;
    if (/^data:image\/svg\+xml/i.test(trimmed)) {
        // Reject SVG data URIs containing script or event handlers
        const decoded = trimmed.toLowerCase();
        if (decoded.includes('<script') || decoded.includes('javascript:') || /on[a-z]+=/.test(decoded)) {
            return false;
        }
        return true;
    }
    return false;
}

/**
 * True when a URL attribute value uses a dangerous scheme.
 * @param {string} value
 * @returns {boolean}
 */
function isDangerousUrl(value) {
    const normalized = String(value || '').replace(/[\u0000-\u0020\u007f]+/g, '').toLowerCase();
    return (
        normalized.startsWith('javascript:') ||
        normalized.startsWith('vbscript:') ||
        normalized.startsWith('data:text/html')
    );
}

/**
 * Replaces an `<img>` element with a calm dashed placeholder displaying its alt text.
 * @param {Document} doc
 * @param {Element} img
 * @param {string} [missingImageFallback]
 */
function replaceImageWithPlaceholder(doc, img, missingImageFallback = 'Image unavailable offline') {
    const altAttr = (img.getAttribute('alt') || '').trim();
    const rawSrc = (img.getAttribute('src') || '').trim();
    const baseName = rawSrc && !/^data:/i.test(rawSrc)
        ? (rawSrc.split('?')[0].split('#')[0].split('/').pop() || '')
        : '';
    const caption = altAttr || baseName || missingImageFallback;
    const altBlock = img.getAttribute('data-al-alt-block');
    const altTranslated = img.getAttribute('data-al-alt-text');

    const holder = doc.createElement('span');
    holder.className = 'al-img-placeholder';
    holder.setAttribute('role', 'img');
    holder.setAttribute('aria-label', altTranslated || caption);
    if (altBlock != null && altBlock !== '') {
        holder.setAttribute('data-al-alt-block', altBlock);
        holder.setAttribute('data-al-block', altBlock);
        holder.setAttribute('data-al-seg', '0');
    }

    const iconWrap = doc.createElement('span');
    iconWrap.innerHTML = MISSING_IMAGE_ICON_SVG;
    if (iconWrap.firstChild) {
        holder.appendChild(iconWrap.firstChild);
    }

    const label = doc.createElement('span');
    label.className = 'al-img-alt';
    label.textContent = altTranslated || caption;
    holder.appendChild(label);

    img.replaceWith(holder);
}

/**
 * Sanitizes a parsed preview DOM in place (safe for both browser and jsdom).
 * Strips scripts, frames, forms, external stylesheets, dangerous URLs, and on* handlers;
 * converts blocked/unbundled `<img>` elements to calm alt-text placeholders.
 *
 * @param {Document} doc
 * @param {{
 *   resolveImageSrc?: (rawSrc: string) => string | null,
 *   missingImageLabel?: string,
 *   onMissingImage?: (rawSrc: string) => void
 * }} [options]
 */
export function sanitizePreviewDom(doc, options = {}) {
    if (!doc) return;
    const {
        resolveImageSrc = null,
        missingImageLabel = 'Image unavailable offline',
        onMissingImage = null
    } = options;

    // Remove forbidden elements completely.
    const allElements = Array.from(doc.querySelectorAll('*'));
    for (const el of allElements) {
        if (!el.isConnected) continue;
        const tag = el.tagName?.toUpperCase();
        if (STRIP_ELEMENT_TAGS.has(tag)) {
            el.remove();
            continue;
        }
        if (tag === 'LINK') {
            const rel = (el.getAttribute('rel') || '').toLowerCase();
            if (rel.includes('stylesheet') || rel.includes('preload') || rel.includes('modulepreload') || rel.includes('icon')) {
                el.remove();
                continue;
            }
        }
        if (tag === 'META') {
            const httpEquiv = (el.getAttribute('http-equiv') || '').toLowerCase();
            if (httpEquiv === 'refresh' || httpEquiv === 'content-security-policy') {
                el.remove();
                continue;
            }
        }
        if (tag === 'INPUT' || tag === 'BUTTON' || tag === 'SELECT' || tag === 'TEXTAREA') {
            // Keep visual element inert
            el.setAttribute('disabled', '');
        }
    }

    // Sanitize <style> tags.
    for (const styleEl of Array.from(doc.querySelectorAll('style'))) {
        styleEl.textContent = sanitizeCssText(styleEl.textContent || '');
    }

    // Handle images: keep safe data:/blob: or ZIP-resolved images, placeholder the rest.
    for (const img of Array.from(doc.querySelectorAll('img'))) {
        const rawSrc = (img.getAttribute('src') || '').trim();
        let resolved = null;
        if (isSafeLocalImageSrc(rawSrc)) {
            resolved = rawSrc;
        } else if (resolveImageSrc && rawSrc && !/^(?:https?:)?\/\//i.test(rawSrc)) {
            resolved = resolveImageSrc(rawSrc);
        }

        if (resolved && isSafeLocalImageSrc(resolved)) {
            img.setAttribute('src', resolved);
            img.removeAttribute('srcset');
            img.removeAttribute('crossorigin');
            img.removeAttribute('referrerpolicy');
        } else {
            if (onMissingImage) onMissingImage(rawSrc);
            replaceImageWithPlaceholder(doc, img, missingImageLabel);
        }
    }

    // Strip on* handlers, dangerous URLs, and neutralize anchor navigation.
    for (const el of Array.from(doc.querySelectorAll('*'))) {
        const attrs = Array.from(el.attributes || []);
        for (const attr of attrs) {
            const name = attr.name.toLowerCase();
            if (name.startsWith('on')) {
                el.removeAttribute(attr.name);
                continue;
            }
            if (name === 'style') {
                const safeStyle = sanitizeCssText(attr.value);
                if (safeStyle.trim()) el.setAttribute('style', safeStyle);
                else el.removeAttribute('style');
                continue;
            }
            if (name === 'srcset' || name === 'ping') {
                el.removeAttribute(attr.name);
                continue;
            }
            if (URL_ATTRS.has(name) && isDangerousUrl(attr.value)) {
                el.removeAttribute(attr.name);
                continue;
            }
        }

        if (el.tagName?.toUpperCase() === 'A') {
            if (el.hasAttribute('href')) {
                const href = el.getAttribute('href') || '';
                if (!isDangerousUrl(href)) {
                    el.setAttribute('data-al-href', href);
                }
                el.removeAttribute('href');
            }
            el.removeAttribute('target');
            el.removeAttribute('rel');
        }
    }
}

/**
 * Strips dangerous markup from a single inline segment while preserving safe inline tags.
 * @param {string} raw
 * @param {Set<string>} allowedTags
 * @returns {string}
 */
function sanitizeInlineFragment(raw, allowedTags) {
    const cleaned = String(raw ?? '').replace(STRAY_LVTAG_RE, '');
    if (!cleaned.includes('<')) {
        return escapeHtml(cleaned);
    }

    const parser = new DOMParser();
    const doc = parser.parseFromString(`<div>${cleaned}</div>`, 'text/html');
    const root = doc.body.firstElementChild;
    if (!root) return escapeHtml(cleaned);

    const serializeNode = (node) => {
        if (node.nodeType === 3) {
            return escapeHtml(node.textContent || '');
        }
        if (node.nodeType !== 1) return '';

        const tag = node.tagName.toUpperCase();
        if (STRIP_ELEMENT_TAGS.has(tag) || tag === 'STYLE') {
            return '';
        }

        if (tag === 'BR') return '<br>';
        if (tag === 'WBR') return '<wbr>';

        const inner = Array.from(node.childNodes).map(serializeNode).join('');
        if (!allowedTags.has(tag)) {
            return inner;
        }
        const lower = tag.toLowerCase();
        if (tag === 'A') {
            return `<a class="al-inline-link">${inner}</a>`;
        }
        return `<${lower}>${inner}</${lower}>`;
    };

    return Array.from(root.childNodes).map(serializeNode).join('');
}

/**
 * Renders safe inline markup for a segment span (used for both initial build and live patching).
 * @param {string} text
 * @param {{ allowHtml?: boolean, allowOfficeTags?: boolean }} [options]
 * @returns {string}
 */
export function renderSafeInlineSegment(text, options = {}) {
    const { allowHtml = false, allowOfficeTags = false } = options;
    const cleaned = String(text ?? '').replace(STRAY_LVTAG_RE, '');

    if (allowHtml) {
        return sanitizeInlineFragment(cleaned, SAFE_INLINE_HTML_TAGS);
    }
    if (allowOfficeTags) {
        return sanitizeInlineFragment(cleaned, SAFE_OFFICE_TAGS).replace(/\n/g, '<br>');
    }
    return escapeHtml(cleaned).replace(/\n/g, '<br>');
}

/**
 * Wraps sanitized preview HTML into a complete, self-contained `srcdoc` document
 * with the strict zero-script, zero-network CSP and base fallback stylesheet.
 *
 * @param {{
 *   headExtra?: string,
 *   bodyHtml: string,
 *   lang?: string,
 *   dir?: 'ltr' | 'rtl',
 *   paperSurface?: boolean,
 *   theme?: 'light' | 'dark',
 *   bodyClass?: string
 * }} params
 * @returns {string}
 */
export function wrapPreviewIframeDocument({
    headExtra = '',
    bodyHtml = '',
    lang = '',
    dir = 'ltr',
    paperSurface = true,
    theme = 'light',
    bodyClass = ''
}) {
    const classes = [
        paperSurface ? 'al-surface-paper' : 'al-surface-theme',
        theme === 'dark' ? 'al-theme-dark' : 'al-theme-light',
        bodyClass
    ].filter(Boolean).join(' ');

    const langAttr = lang ? ` lang="${escapeHtml(lang)}"` : '';
    const dirAttr = ` dir="${dir === 'rtl' ? 'rtl' : 'ltr'}"`;

    return [
        '<!DOCTYPE html>',
        `<html${langAttr}${dirAttr}>`,
        '<head>',
        '<meta charset="UTF-8">',
        `<meta http-equiv="Content-Security-Policy" content="${PREVIEW_IFRAME_CSP}">`,
        `<style data-al-base="1">${BASE_FALLBACK_CSS}</style>`,
        headExtra,
        '</head>',
        `<body class="${escapeHtml(classes)}"${langAttr}${dirAttr}>`,
        bodyHtml,
        '</body>',
        '</html>'
    ].join('\n');
}
