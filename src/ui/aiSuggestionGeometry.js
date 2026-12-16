// Viewport-aware geometry for the inline AI suggestion box (pure, Node-testable).

/** Soft safety cap (px). Real width never covers the TM pane. */
export const AI_SUGGESTION_MAX_WIDTH = 960;

/** Floor so laptop target columns still fit Explain + Shorten + Refine. Grows left into source. */
export const AI_SUGGESTION_MIN_WIDTH = 720;

/** Floor for wait / error (no draft toolbar). Right edge still on the sparkle. */
export const AI_SUGGESTION_COMPACT_MIN_WIDTH = 400;

/** Height used to pick below vs above on first open (typical single-draft box). */
export const AI_SUGGESTION_PLACEMENT_HEIGHT = 320;

/** Hard cap on box height before internal scroll (px). */
export const AI_SUGGESTION_MAX_HEIGHT = 480;

/** Gap between the anchor row and the box (px). */
export const AI_SUGGESTION_GAP = 8;

/** Viewport / editor edge margin (px). */
export const AI_SUGGESTION_MARGIN = 8;

/** Caret size used to convert a trigger-center X into a CSS left offset. */
const CARET_SIZE = 12;

/**
 * @typedef {{ top: number, bottom: number, left: number, right: number, width: number, height: number }} RectLike
 */

/**
 * @typedef {object} SuggestionGeometryInput
 * @property {RectLike} anchorRect
 * @property {RectLike} editorRect
 * @property {{ width: number, height: number }} boxSize Measured or estimated box size
 * @property {{ width: number, height: number }} viewport
 * @property {RectLike} [targetColRect] Target column; width hint + fallback right edge
 * @property {RectLike} [triggerRect] Sparkle icon; caret aligns to this
 * @property {RectLike} [countRect] Segment char-count; box right-aligns to this when present
 * @property {number} [gap]
 * @property {number} [margin]
 * @property {number} [maxWidth]
 * @property {number} [minWidth]
 * @property {boolean} [compact] Wait/error: use minWidth as the width; do not span the target column
 * @property {number} [maxHeightCap]
 * @property {boolean} [followRow] Glue to the row: no flip, no viewport clamp, no scrollDelta
 * @property {'below'|'above'} [lockPlacement] Keep this side even when not following (open session)
 * @property {number} [placementHeight] Height used only to pick below vs above (first-open reserve)
 */

/**
 * @typedef {object} SuggestionGeometryResult
 * @property {number} top
 * @property {number} left
 * @property {number} width
 * @property {number} maxHeight
 * @property {'below'|'above'} placement
 * @property {number} scrollDelta Delta to apply to the editor scrollTop (positive = scroll down)
 * @property {boolean} offscreen True when the anchor row is outside the editor viewport
 * @property {number} caretOffset CSS left for the 12px caret, aligned to the sparkle
 */

/**
 * Computes a fixed-position rect for the suggestion box.
 * Prefers below the row; flips above when space below is insufficient.
 * Width is at least the target column, growing left to MIN_WIDTH when that column is
 * narrow (laptop source|target split). Right edge stays on the row char-count.
 * Compact wait/error uses COMPACT_MIN_WIDTH and does not span the target column.
 * Draft cards share the 720px footprint (compact: false).
 * Never covers the TM pane. lockPlacement sticks for the open session (no flip when the draft lands).
 * @param {SuggestionGeometryInput} input
 * @returns {SuggestionGeometryResult}
 */
export function computeSuggestionBoxRect(input) {
    const gap = Number.isFinite(input.gap) ? input.gap : AI_SUGGESTION_GAP;
    const margin = Number.isFinite(input.margin) ? input.margin : AI_SUGGESTION_MARGIN;
    const maxWidth = Number.isFinite(input.maxWidth) ? input.maxWidth : AI_SUGGESTION_MAX_WIDTH;
    const minWidth = Number.isFinite(input.minWidth) ? input.minWidth : AI_SUGGESTION_MIN_WIDTH;
    const compact = Boolean(input.compact);
    const maxHeightCap = Number.isFinite(input.maxHeightCap)
        ? input.maxHeightCap
        : AI_SUGGESTION_MAX_HEIGHT;

    const anchor = input.anchorRect;
    const editor = input.editorRect;
    const viewport = input.viewport;
    const boxSize = input.boxSize || { width: 480, height: 180 };
    const targetCol = input.targetColRect;
    const trigger = input.triggerRect;
    const count = input.countRect;

    const maxHeight = Math.max(
        140,
        Math.min(maxHeightCap, Math.floor(viewport.height * 0.55))
    );

    const editorInnerLeft = editor.left + margin;
    const editorInnerRight = editor.right - margin;
    const editorInnerWidth = Math.max(0, editorInnerRight - editorInnerLeft);

    const alignLeft =
        targetCol && Number.isFinite(targetCol.left)
            ? Math.max(targetCol.left, editorInnerLeft)
            : editorInnerLeft;
    const alignRight =
        (count && Number.isFinite(count.right) ? count.right : null) ??
        (trigger && Number.isFinite(trigger.right) ? trigger.right : null) ??
        (targetCol && Number.isFinite(targetCol.right) ? targetCol.right : null) ??
        anchor.right;
    const clampedRight = Math.min(alignRight, editorInnerRight);

    const floor = Math.min(minWidth, editorInnerWidth);
    let width = compact
        ? Math.min(floor, maxWidth, editorInnerWidth)
        : Math.max(0, clampedRight - alignLeft);
    if (!compact && width < floor) width = floor;
    if (!compact) width = Math.min(width, maxWidth, editorInnerWidth);

    let left = clampedRight - width;
    if (!compact && left < alignLeft && clampedRight - alignLeft >= floor) {
        left = alignLeft;
        width = Math.min(clampedRight - left, maxWidth, editorInnerWidth);
    }
    if (left < editorInnerLeft) {
        left = editorInnerLeft;
        width = Math.max(0, clampedRight - left);
    }
    if (left + width > editorInnerRight) {
        width = Math.max(0, editorInnerRight - left);
    }

    const neededHeight = Math.min(Math.max(boxSize.height || 180, 140), maxHeight);
    const neededForPlacement = Number.isFinite(input.placementHeight)
        ? Math.min(Math.max(input.placementHeight, 140), maxHeight)
        : neededHeight;
    const spaceBelow = viewport.height - margin - (anchor.bottom + gap);
    const spaceAbove = anchor.top - gap - margin;
    const followRow = Boolean(input.followRow);
    const locked = input.lockPlacement === 'above' || input.lockPlacement === 'below'
        ? input.lockPlacement
        : null;

    /** @type {'below'|'above'} */
    let placement = locked || 'below';
    if (!locked && !followRow && spaceBelow < neededForPlacement && spaceAbove > spaceBelow) {
        placement = 'above';
    }

    let top =
        placement === 'below' ? anchor.bottom + gap : anchor.top - neededHeight - gap;

    let scrollDelta = 0;
    if (!followRow) {
        if (placement === 'below') {
            const overflowBottom = top + neededHeight - (viewport.height - margin);
            if (overflowBottom > 0) {
                scrollDelta = Math.ceil(overflowBottom);
                top -= scrollDelta;
            }
            if (top < margin) {
                const lift = margin - top;
                scrollDelta -= lift;
                top = margin;
            }
        } else {
            if (top < margin) {
                const deficit = margin - top;
                scrollDelta = -Math.ceil(deficit);
                top = margin;
            }
            const overflowBottom = top + neededHeight - (viewport.height - margin);
            if (overflowBottom > 0) {
                scrollDelta += Math.ceil(overflowBottom);
                top -= overflowBottom;
            }
        }

        top = Math.max(margin, Math.min(top, viewport.height - neededHeight - margin));
    }

    const triggerCenter = trigger
        ? trigger.left + trigger.width / 2
        : alignRight - 10;
    const caretMin = 10;
    const caretMax = Math.max(caretMin, width - CARET_SIZE - 10);
    const caretOffset = Math.max(
        caretMin,
        Math.min(triggerCenter - left - CARET_SIZE / 2, caretMax)
    );

    const offscreen =
        anchor.bottom < editor.top + margin || anchor.top > editor.bottom - margin;

    return {
        top,
        left,
        width,
        maxHeight,
        placement,
        scrollDelta,
        offscreen,
        caretOffset
    };
}

/**
 * Builds a session cache key for a suggestion result.
 * @param {{
 *   blockId: number,
 *   sentenceIndex: number,
 *   instructionHash: string,
 *   sourceHash: string
 * }} parts
 * @returns {string}
 */
export function buildSuggestionCacheKey(parts) {
    return `${parts.blockId}:${parts.sentenceIndex}:${parts.instructionHash}:${parts.sourceHash}`;
}

/**
 * Default Shorten max length (~75% of suggestion), minimum 1.
 * @param {number} suggestionLen
 * @returns {number}
 */
export function suggestShortenLimit(suggestionLen) {
    const len = Math.max(0, Number(suggestionLen) || 0);
    if (len <= 1) return 1;
    return Math.max(1, Math.round(len * 0.75));
}

/**
 * Char-count extras for the suggestion box (full string, including markup).
 * @param {number} count
 * @param {{ previous?: number|null, limit?: number|null }} [opts]
 * @returns {{ count: number, previous: number|null, limit: number|null, overLimit: boolean }}
 */
export function suggestionCharCountMeta(count, opts = {}) {
    const n = Math.max(0, Math.floor(Number(count) || 0));
    const previousRaw = Number(opts.previous);
    const limitRaw = Number(opts.limit);
    const previous = Number.isFinite(previousRaw) ? Math.floor(previousRaw) : null;
    const limit = Number.isFinite(limitRaw) && limitRaw > 0 ? Math.floor(limitRaw) : null;
    const overLimit = limit != null && n > limit;
    return {
        count: n,
        previous: previous != null && previous !== n ? previous : null,
        limit: overLimit ? limit : null,
        overLimit
    };
}
