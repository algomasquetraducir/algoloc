// src/core/voice/doubleShift.js
// Clean, layout-independent one-handed double-tap Shift detector.

export const DOUBLE_SHIFT_WINDOW_MS = 350;

/**
 * Detects two clean Shift press-and-release taps within `windowMs` with no intervening keys.
 * Works identically with Left or Right Shift across all OS keyboard layouts.
 * @param {{
 *   windowMs?: number,
 *   onTrigger?: (event: KeyboardEvent) => void,
 *   now?: () => number
 * }} [options]
 */
export function createDoubleShiftDetector(options = {}) {
    const windowMs = Number.isFinite(options.windowMs) && options.windowMs > 0
        ? options.windowMs
        : DOUBLE_SHIFT_WINDOW_MS;
    const onTrigger = typeof options.onTrigger === 'function' ? options.onTrigger : () => {};
    const now = typeof options.now === 'function' ? options.now : () => Date.now();

    let shiftDown = false;
    let contaminated = false;
    let lastTapReleaseMs = 0;

    function reset() {
        shiftDown = false;
        contaminated = false;
        lastTapReleaseMs = 0;
    }

    /**
     * @param {KeyboardEvent} event
     */
    function handleKeyDown(event) {
        if (!event) return;
        if (event.key === 'Shift') {
            if (event.repeat) return;
            if (event.ctrlKey || event.metaKey || event.altKey) {
                contaminated = true;
                lastTapReleaseMs = 0;
                return;
            }
            shiftDown = true;
            contaminated = false;
            return;
        }

        // Any other key pressed while holding Shift or between taps disqualifies the double-tap.
        contaminated = true;
        lastTapReleaseMs = 0;
    }

    /**
     * @param {KeyboardEvent} event
     * @returns {boolean} True when this release completed a double-tap and fired `onTrigger`.
     */
    function handleKeyUp(event) {
        if (!event) return false;
        if (event.key !== 'Shift') {
            return false;
        }

        if (!shiftDown) {
            contaminated = false;
            return false;
        }

        const wasClean = !contaminated && !event.ctrlKey && !event.metaKey && !event.altKey;
        shiftDown = false;
        contaminated = false;

        if (!wasClean) {
            lastTapReleaseMs = 0;
            return false;
        }

        const t = now();
        if (lastTapReleaseMs > 0 && (t - lastTapReleaseMs) <= windowMs) {
            lastTapReleaseMs = 0;
            onTrigger(event);
            return true;
        }

        lastTapReleaseMs = t;
        return false;
    }

    return {
        handleKeyDown,
        handleKeyUp,
        reset
    };
}
