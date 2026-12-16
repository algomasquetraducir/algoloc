// Shared DOM helpers for the AI panel and suggestion box.

/**
 * Accent spinner matching the autosave badge pattern.
 * @returns {SVGSVGElement}
 */
export function createAiBusySpinner() {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('class', 'ai-busy-spinner');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', 'M21 12a9 9 0 1 1-6.219-8.56');
    svg.appendChild(path);
    return svg;
}

/**
 * @param {string} text
 * @param {number} max
 * @returns {string}
 */
export function truncate(text, max) {
    const s = String(text || '');
    if (s.length <= max) return s;
    return `${s.slice(0, max - 1)}…`;
}

/**
 * @param {string} tag
 * @param {string} [className]
 * @param {string} [text]
 * @returns {HTMLElement}
 */
export function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
}

const INFO_ICON_SVG =
    '<svg class="icon-info" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="10"></circle><line x1="12" y1="16" x2="12" y2="12"></line><line x1="12" y1="8" x2="12.01" y2="8"></line></svg>';

/**
 * Compact (i) next to a picker. Tooltip is the current value's definition.
 * @param {string} text
 * @returns {HTMLButtonElement}
 */
export function createInfoHintButton(text) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'ai-hint-btn';
    btn.setAttribute('data-tooltip', text);
    btn.setAttribute('aria-label', text);
    btn.innerHTML = INFO_ICON_SVG;
    btn.addEventListener('click', (event) => {
        event.preventDefault();
        event.stopPropagation();
    });
    return btn;
}
