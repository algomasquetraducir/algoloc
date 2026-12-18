// src/core/editorSelection.js
// Extracts a clean selected term from a single source or target segment cell.

/**
 * @param {Node | null | undefined} node
 * @returns {Element | null}
 */
function toElement(node) {
    if (!node) return null;
    return node.nodeType === 1 ? /** @type {Element} */ (node) : node.parentElement || null;
}

/**
 * Reads the currently selected plain text inside one source or target segment cell.
 * @param {Selection | null} [selection]
 * @returns {{ side: 'source' | 'target' | null, text: string }}
 */
export function readSelectedTermFromEditor(
    selection = typeof window !== 'undefined' ? window.getSelection() : null
) {
    if (!selection || selection.isCollapsed || selection.rangeCount === 0) {
        return { side: null, text: '' };
    }

    const range = selection.getRangeAt(0);
    const startEl = toElement(range.startContainer);
    const endEl = toElement(range.endContainer);
    if (!startEl || !endEl) {
        return { side: null, text: '' };
    }

    /** @type {'source' | 'target' | null} */
    let side = null;
    const sourceBox = startEl.closest('.text-box.source-readonly');
    const targetBox = startEl.closest('.text-box.target-editor');

    if (sourceBox && endEl.closest('.text-box.source-readonly') === sourceBox) {
        side = 'source';
    } else if (targetBox && endEl.closest('.text-box.target-editor') === targetBox) {
        side = 'target';
    } else {
        return { side: null, text: '' };
    }

    const doc = startEl.ownerDocument || (typeof document !== 'undefined' ? document : null);
    if (!doc) {
        return { side: null, text: '' };
    }

    const temp = doc.createElement('div');
    temp.appendChild(range.cloneContents());
    temp.querySelectorAll('.inline-tag, .inline-var').forEach((chip) => chip.remove());

    const text = (temp.textContent || '')
        .replace(/\u200B/g, '')
        .replace(/\u00A0/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();

    if (!text) {
        return { side: null, text: '' };
    }

    return { side, text };
}
