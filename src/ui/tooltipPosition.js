// src/ui/tooltipPosition.js
// Shared viewport-aware positioning for floating tooltips.

/**
 * Picks a fixed position that keeps the tooltip inside the viewport.
 * @param {DOMRect} rect
 * @param {{ width: number, height: number }} size
 * @param {'left' | 'above' | 'below' | 'right' | 'auto'} placement
 * @returns {{ top: number, left: number }}
 */
export function computeTooltipPosition(rect, size, placement) {
    const gap = 8;
    const margin = 8;
    let top = 0;
    let left = 0;

    if (placement === 'auto') {
        const spaceAbove = rect.top - margin;
        const spaceBelow = window.innerHeight - rect.bottom - margin;
        const preferBelow = spaceAbove < size.height + gap && spaceBelow >= spaceAbove;

        if (preferBelow) {
            top = rect.bottom + gap;
        } else {
            top = rect.top - size.height - gap;
        }

        left = rect.left + rect.width / 2 - size.width / 2;

        if (left < margin) left = margin;
        if (left + size.width > window.innerWidth - margin) {
            left = window.innerWidth - size.width - margin;
        }

        if (top < margin) top = rect.bottom + gap;
        if (top + size.height > window.innerHeight - margin) {
            top = rect.top - size.height - gap;
        }

        top = Math.max(margin, Math.min(top, window.innerHeight - size.height - margin));
        return { top, left };
    }

    if (placement === 'left') {
        top = rect.top + rect.height / 2 - size.height / 2;
        left = rect.left - size.width - gap;
        if (left < margin) {
            left = rect.right + gap;
        }
    } else if (placement === 'right') {
        top = rect.top + rect.height / 2 - size.height / 2;
        left = rect.right + gap;
        if (left + size.width > window.innerWidth - margin) {
            left = rect.left - size.width - gap;
        }
    } else if (placement === 'below') {
        top = rect.bottom + gap;
        left = rect.left + rect.width / 2 - size.width / 2;
    } else {
        top = rect.top - size.height - gap;
        left = rect.left + rect.width / 2 - size.width / 2;
        if (top < margin) {
            top = rect.bottom + gap;
        }
    }

    left = Math.max(margin, Math.min(left, window.innerWidth - size.width - margin));
    top = Math.max(margin, Math.min(top, window.innerHeight - size.height - margin));
    return { top, left };
}
