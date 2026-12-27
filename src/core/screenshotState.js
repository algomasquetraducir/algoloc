// Pure state helpers for Screenshot Review (LQA).

/**
 * Finds the next unreviewed pair index after `currentIndex`, wrapping around once.
 * Returns -1 when every pair is either cleared or has at least one mark.
 *
 * @param {number} totalPairs
 * @param {Array<{ pair?: number }>} marks
 * @param {Set<number>|Iterable<number>} cleared
 * @param {number} currentIndex
 * @returns {number}
 */
export function nextUnreviewedPair(totalPairs, marks, cleared, currentIndex) {
    const total = Number(totalPairs) || 0;
    if (total <= 0) return -1;
    const reviewed = cleared instanceof Set ? new Set(cleared) : new Set(cleared || []);
    for (const mark of marks || []) {
        if (typeof mark?.pair === 'number') reviewed.add(mark.pair);
    }
    const start = Math.max(0, Math.min(total - 1, Number(currentIndex) || 0));
    for (let offset = 1; offset < total; offset += 1) {
        const idx = (start + offset) % total;
        if (!reviewed.has(idx)) return idx;
    }
    return reviewed.has(start) ? -1 : start;
}

/**
 * Determines the progressive Escape key action in the Screenshot Room.
 *
 * @param {{ view: string, activeId?: number|null, editing?: boolean, isBlank?: boolean, typing?: boolean, deleteArmed?: boolean, pinningMark?: boolean, singlePair?: boolean }} state
 * @returns {'delete-blank'|'blur-input'|'cancel-delete'|'commit-edit'|'cancel-pinning'|'deselect-mark'|'to-overview'|'close-room'|'noop'}
 */
export function resolveEscapeAction({
    view,
    activeId = null,
    editing = Boolean(activeId),
    isBlank = false,
    typing = false,
    deleteArmed = false,
    pinningMark = false,
    singlePair = false
}) {
    if (view === 'review' && editing && isBlank) return 'delete-blank';
    if (typing) return view === 'review' && editing ? 'blur-input' : 'noop';
    if (deleteArmed) return 'cancel-delete';
    if (view === 'review' && editing) return 'commit-edit';
    if (view === 'review' && pinningMark) return 'cancel-pinning';
    if (view === 'review' && activeId != null) return 'deselect-mark';
    if (view === 'review') return singlePair ? 'close-room' : 'to-overview';
    return 'close-room';
}

/**
 * Decides whether a wheel event over the review stage should zoom instead of scroll.
 * Downward scroll at 100% zoom passes through so tall screenshots and narrow layouts can scroll.
 *
 * @param {{ overFrame: boolean, scale: number, deltaY: number, ctrlOrMeta: boolean }} params
 * @returns {boolean}
 */
export function shouldInterceptWheel({ overFrame, scale, deltaY, ctrlOrMeta }) {
    if (!overFrame) return false;
    if (ctrlOrMeta) return true;
    if (scale <= 1 && deltaY > 0) return false;
    return true;
}

/**
 * Clamps pan offsets against the zoomed frame dimensions so the image cannot be dragged off-screen.
 *
 * @param {{ panX: number, panY: number, scale: number, frameWidth: number, frameHeight: number }} params
 * @returns {{ panX: number, panY: number }}
 */
export function clampPan({ panX, panY, scale, frameWidth, frameHeight }) {
    if (!(scale > 1) || !(frameWidth > 0) || !(frameHeight > 0)) {
        return { panX: 0, panY: 0 };
    }
    const maxX = (frameWidth * (scale - 1)) / 2;
    const maxY = (frameHeight * (scale - 1)) / 2;
    return {
        panX: Math.min(maxX, Math.max(-maxX, Number(panX) || 0)),
        panY: Math.min(maxY, Math.max(-maxY, Number(panY) || 0))
    };
}

/**
 * Formats the zoom button label with the active percentage when zoomed in.
 *
 * @param {number} scale
 * @param {(key: string, vars?: Record<string, string|number>) => string} t
 * @returns {string}
 */
export function formatZoomLabel(scale, t) {
    if (!(scale > 1.001)) return t('shot_zoom');
    const pct = Math.round(scale * 100);
    return t('shot_zoom_pct', { pct });
}

export const MIN_MARK_AREA_SIZE = 0.015;

function clamp01(value) {
    return Math.min(1, Math.max(0, Number(value) || 0));
}

/**
 * Repositions a pin or area box in normalized [0..1] image coordinates while keeping
 * area boxes completely inside the screenshot bounds.
 *
 * @param {{ kind?: string, x: number, y: number, w?: number, h?: number }} rect
 * @param {number} dx
 * @param {number} dy
 * @returns {{ x: number, y: number, w: number, h: number }}
 */
export function moveMarkRect(rect, dx, dy) {
    const startX = clamp01(rect?.x);
    const startY = clamp01(rect?.y);
    if (rect?.kind === 'area') {
        const w = Math.min(1, Math.max(MIN_MARK_AREA_SIZE, Number(rect.w) || 0));
        const h = Math.min(1, Math.max(MIN_MARK_AREA_SIZE, Number(rect.h) || 0));
        return {
            x: Math.min(Math.max(0, 1 - w), Math.max(0, startX + (Number(dx) || 0))),
            y: Math.min(Math.max(0, 1 - h), Math.max(0, startY + (Number(dy) || 0))),
            w,
            h
        };
    }
    return {
        x: clamp01(startX + (Number(dx) || 0)),
        y: clamp01(startY + (Number(dy) || 0)),
        w: 0,
        h: 0
    };
}

/**
 * Resizes an area box from a corner handle (`ne`, `sw`, `se`, or `nw`) in normalized
 * [0..1] image coordinates, respecting `minSize` and screenshot bounds.
 *
 * @param {{ x: number, y: number, w: number, h: number }} rect
 * @param {'ne'|'sw'|'se'|'nw'} handle
 * @param {{ x: number, y: number }} point
 * @param {number} [minSize]
 * @returns {{ x: number, y: number, w: number, h: number }}
 */
export function resizeMarkRect(rect, handle, point, minSize = MIN_MARK_AREA_SIZE) {
    const min = Math.max(0.001, Math.min(1, Number(minSize) || MIN_MARK_AREA_SIZE));
    const px = clamp01(point?.x);
    const py = clamp01(point?.y);
    let left = clamp01(rect?.x);
    let top = clamp01(rect?.y);
    let right = clamp01(left + Math.max(min, Number(rect?.w) || 0));
    let bottom = clamp01(top + Math.max(min, Number(rect?.h) || 0));

    if (handle === 'se') {
        right = Math.min(1, Math.max(left + min, px));
        bottom = Math.min(1, Math.max(top + min, py));
    } else if (handle === 'ne') {
        right = Math.min(1, Math.max(left + min, px));
        top = Math.max(0, Math.min(bottom - min, py));
    } else if (handle === 'sw') {
        left = Math.max(0, Math.min(right - min, px));
        bottom = Math.min(1, Math.max(top + min, py));
    } else if (handle === 'nw') {
        left = Math.max(0, Math.min(right - min, px));
        top = Math.max(0, Math.min(bottom - min, py));
    }

    return {
        x: left,
        y: top,
        w: Math.max(min, right - left),
        h: Math.max(min, bottom - top)
    };
}
