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
