// src/core/editorVirtualList.js
// Pure virtual-layout engine for the segment editor (zero DOM dependencies).

export const DEFAULT_HEADER_HEIGHT = 32;
export const DEFAULT_SEGMENT_HEIGHT = 108;
export const DEFAULT_OVERSCAN = 12;
export const UNMEASURED_FALLBACK_CAP = 80;

/**
 * Creates a mutable virtual list layout tracker backed by Float32/Float64 prefix sums.
 * Handles variable measured row heights, O(log N) visible-range lookup, and scroll anchoring.
 */
export function createEditorVirtualList() {
    /** @type {Array<{ type: 'header'|'segment', key: string, blockId: number, label?: string, segmentId?: number, displayId?: number, sentenceIndex?: number, isLastInBlock?: boolean }>} */
    let items = [];
    /** @type {Float32Array} */
    let heights = new Float32Array(0);
    /** @type {Float64Array} */
    let offsets = new Float64Array(1);
    /** @type {Map<string, number>} */
    let knownHeightsByKey = new Map();
    /** @type {Map<string, number>} */
    let indexByKey = new Map();
    /** @type {Map<number, number>} */
    let indexBySegmentId = new Map();
    /** @type {Map<string, number>} */
    let indexByBlockSentence = new Map();
    let offsetsDirty = false;

    function defaultHeightFor(item) {
        return item?.type === 'header' ? DEFAULT_HEADER_HEIGHT : DEFAULT_SEGMENT_HEIGHT;
    }

    function ensureOffsets() {
        if (!offsetsDirty) return;
        const n = items.length;
        if (offsets.length !== n + 1) {
            offsets = new Float64Array(n + 1);
        }
        let acc = 0;
        offsets[0] = 0;
        for (let i = 0; i < n; i++) {
            acc += heights[i];
            offsets[i + 1] = acc;
        }
        offsetsDirty = false;
    }

    /**
     * Binary search for the first item index whose bottom edge is > targetOffset.
     * @param {number} targetOffset
     * @returns {number}
     */
    function findIndexAtOffset(targetOffset) {
        const n = items.length;
        if (n === 0) return 0;
        ensureOffsets();
        if (targetOffset <= 0) return 0;
        if (targetOffset >= offsets[n]) return n - 1;
        let lo = 0;
        let hi = n - 1;
        while (lo < hi) {
            const mid = (lo + hi) >>> 1;
            if (offsets[mid + 1] <= targetOffset) {
                lo = mid + 1;
            } else {
                hi = mid;
            }
        }
        return lo;
    }

    /**
     * Replaces the flat item list (preserving cached measured heights by item key).
     * @param {Array<object>} nextItems
     */
    function setItems(nextItems) {
        items = Array.isArray(nextItems) ? nextItems : [];
        const n = items.length;
        heights = new Float32Array(n);
        offsets = new Float64Array(n + 1);
        indexByKey = new Map();
        indexBySegmentId = new Map();
        indexByBlockSentence = new Map();

        let acc = 0;
        offsets[0] = 0;
        for (let i = 0; i < n; i++) {
            const item = items[i];
            const cached = knownHeightsByKey.get(item.key);
            const h = Number.isFinite(cached) && cached > 0 ? cached : defaultHeightFor(item);
            heights[i] = h;
            acc += h;
            offsets[i + 1] = acc;
            indexByKey.set(item.key, i);
            if (item.type === 'segment' && Number.isFinite(item.segmentId)) {
                indexBySegmentId.set(item.segmentId, i);
                indexByBlockSentence.set(`${item.blockId}-${item.sentenceIndex}`, i);
            }
        }
        offsetsDirty = false;
    }

    /**
     * Clears cached measurements (e.g. on project switch or large text mode toggle).
     */
    function clearMeasuredHeights() {
        knownHeightsByKey.clear();
        const n = items.length;
        for (let i = 0; i < n; i++) {
            heights[i] = defaultHeightFor(items[i]);
        }
        offsetsDirty = true;
    }

    /**
     * Invalidates cached height for a single item key (without removing other rows).
     * @param {string} key
     */
    function resetHeightForKey(key) {
        knownHeightsByKey.delete(key);
        const idx = indexByKey.get(key);
        if (idx !== undefined) {
            heights[idx] = defaultHeightFor(items[idx]);
            offsetsDirty = true;
        }
    }

    /**
     * Returns the visible slice with overscan and top/bottom spacer heights.
     * When `viewportHeight <= 0` (e.g. jsdom without layout) and the list is small
     * (<= `fallbackCap`), mounts all items with 0px spacers.
     * @param {{ scrollTop?: number, viewportHeight?: number, overscan?: number, fallbackCap?: number }} [params]
     * @returns {{ startIndex: number, endIndex: number, topSpacerPx: number, bottomSpacerPx: number, totalHeight: number, viewportTopItemIndex: number }}
     */
    function computeVisibleRange({
        scrollTop = 0,
        viewportHeight = 0,
        overscan = DEFAULT_OVERSCAN,
        fallbackCap = UNMEASURED_FALLBACK_CAP
    } = {}) {
        const n = items.length;
        if (n === 0) {
            return {
                startIndex: 0,
                endIndex: -1,
                topSpacerPx: 0,
                bottomSpacerPx: 0,
                totalHeight: 0,
                viewportTopItemIndex: 0
            };
        }
        ensureOffsets();
        const totalHeight = offsets[n];

        if (viewportHeight <= 0 && n <= fallbackCap) {
            return {
                startIndex: 0,
                endIndex: n - 1,
                topSpacerPx: 0,
                bottomSpacerPx: 0,
                totalHeight,
                viewportTopItemIndex: 0
            };
        }

        const effectiveViewport = viewportHeight > 0 ? viewportHeight : 900;
        const safeScrollTop = Math.max(0, Math.min(scrollTop, totalHeight));
        const firstVisible = findIndexAtOffset(safeScrollTop);
        const lastVisible = findIndexAtOffset(safeScrollTop + effectiveViewport);

        const startIndex = Math.max(0, firstVisible - overscan);
        const endIndex = Math.min(n - 1, lastVisible + overscan);
        const topSpacerPx = offsets[startIndex];
        const bottomSpacerPx = Math.max(0, totalHeight - offsets[endIndex + 1]);

        return {
            startIndex,
            endIndex,
            topSpacerPx,
            bottomSpacerPx,
            totalHeight,
            viewportTopItemIndex: firstVisible
        };
    }

    /**
     * Records a measured height for `index`. Returns the scrollTop adjustment needed
     * to anchor visible content when an item strictly above the viewport changes height.
     * @param {number} index
     * @param {number} measuredHeight
     * @param {{ viewportTopItemIndex?: number, suppressAnchor?: boolean }} [options]
     * @returns {number} scrollDelta (add to scrollTop; 0 when no anchor shift is needed)
     */
    function updateMeasuredHeight(index, measuredHeight, { viewportTopItemIndex = 0, suppressAnchor = false } = {}) {
        if (index < 0 || index >= items.length) return 0;
        const next = Number(measuredHeight);
        if (!Number.isFinite(next) || next <= 0) return 0;
        const old = heights[index];
        const delta = next - old;
        if (Math.abs(delta) < 0.5) return 0;

        heights[index] = next;
        knownHeightsByKey.set(items[index].key, next);
        offsetsDirty = true;

        if (!suppressAnchor && index < viewportTopItemIndex) {
            return delta;
        }
        return 0;
    }

    /**
     * Records a measured height by item key.
     * @param {string} key
     * @param {number} measuredHeight
     * @param {{ viewportTopItemIndex?: number, suppressAnchor?: boolean }} [options]
     * @returns {number}
     */
    function updateMeasuredHeightByKey(key, measuredHeight, options = {}) {
        const idx = indexByKey.get(key);
        if (idx === undefined) return 0;
        return updateMeasuredHeight(idx, measuredHeight, options);
    }

    /**
     * @param {number} index
     * @returns {number}
     */
    function getItemTop(index) {
        if (index <= 0 || items.length === 0) return 0;
        ensureOffsets();
        if (index >= items.length) return offsets[items.length];
        return offsets[index];
    }

    /**
     * @param {number} index
     * @returns {number}
     */
    function getItemHeight(index) {
        if (index < 0 || index >= items.length) return 0;
        return heights[index];
    }

    /**
     * @param {number} index
     * @param {number} viewportHeight
     * @param {'start'|'center'|'nearest'} [align='center']
     * @param {number} [currentScrollTop=0]
     * @returns {number}
     */
    function getItemScrollOffset(index, viewportHeight, align = 'center', currentScrollTop = 0) {
        if (index < 0 || index >= items.length) return 0;
        ensureOffsets();
        const top = offsets[index];
        const height = heights[index];
        const total = offsets[items.length];
        const vh = viewportHeight > 0 ? viewportHeight : 900;
        const maxScroll = Math.max(0, total - vh);

        let next = top;
        if (align === 'center') {
            next = top - Math.max(0, (vh - height) / 2);
        } else if (align === 'nearest') {
            if (top < currentScrollTop) next = top;
            else if (top + height > currentScrollTop + vh) next = top + height - vh;
            else next = currentScrollTop;
        }
        return Math.max(0, Math.min(next, maxScroll));
    }

    return {
        get length() {
            return items.length;
        },
        getItems() {
            return items;
        },
        getItem(index) {
            return items[index] || null;
        },
        getTotalHeight() {
            ensureOffsets();
            return offsets[items.length] || 0;
        },
        setItems,
        clearMeasuredHeights,
        resetHeightForKey,
        computeVisibleRange,
        updateMeasuredHeight,
        updateMeasuredHeightByKey,
        findItemIndexByKey(key) {
            const idx = indexByKey.get(key);
            return idx === undefined ? -1 : idx;
        },
        findItemIndexBySegmentId(segmentId) {
            const idx = indexBySegmentId.get(Number(segmentId));
            return idx === undefined ? -1 : idx;
        },
        findItemIndexByBlockSentence(blockId, sentenceIndex) {
            const idx = indexByBlockSentence.get(`${blockId}-${sentenceIndex}`);
            return idx === undefined ? -1 : idx;
        },
        findIndexAtOffset,
        getItemTop,
        getItemHeight,
        getItemScrollOffset
    };
}
