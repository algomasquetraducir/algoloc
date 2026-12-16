// Geometry + cache-key helpers for the inline AI suggestion box.

import { pathToFileURL } from 'url';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(__dirname, '..');

const {
    computeSuggestionBoxRect,
    buildSuggestionCacheKey,
    suggestShortenLimit,
    suggestionCharCountMeta,
    AI_SUGGESTION_MAX_WIDTH,
    AI_SUGGESTION_MIN_WIDTH,
    AI_SUGGESTION_COMPACT_MIN_WIDTH,
    AI_SUGGESTION_PLACEMENT_HEIGHT,
    AI_SUGGESTION_MAX_HEIGHT
} = await import(pathToFileURL(path.join(root, 'src/ui/aiSuggestionGeometry.js')).href);

function assert(cond, msg) {
    if (!cond) throw new Error(msg);
}

let passed = 0;
function check(cond, msg) {
    assert(cond, msg);
    passed += 1;
}

const viewport = { width: 1366, height: 768 };
const editorRect = { top: 80, bottom: 700, left: 40, right: 900, width: 860, height: 620 };

// Narrow target grows left to MIN_WIDTH; right edge stays on the char-count (TM pane stays clear).
{
    const targetColRect = { top: 200, bottom: 260, left: 450, right: 880, width: 430, height: 60 };
    const triggerRect = { top: 230, bottom: 254, left: 850, right: 874, width: 24, height: 24 };
    const countRect = { top: 232, bottom: 252, left: 878, right: 888, width: 10, height: 20 };
    const result = computeSuggestionBoxRect({
        anchorRect: { top: 200, bottom: 260, left: 100, right: 888, width: 788, height: 60 },
        editorRect,
        boxSize: { width: 200, height: 200 },
        viewport,
        targetColRect,
        triggerRect,
        countRect
    });
    check(result.width <= AI_SUGGESTION_MAX_WIDTH, 'width within soft max');
    check(Math.abs(result.width - AI_SUGGESTION_MIN_WIDTH) < 1, 'narrow target grows to min width');
    check(result.left < targetColRect.left - 1, 'grows left into the source column');
    check(Math.abs(result.left + result.width - countRect.right) < 1, 'right edge at row char count');
    check(result.left + result.width > triggerRect.right, 'wider than the sparkle');
    check(result.width < editorRect.right - editorRect.left - 16, 'narrower than full editor');
    check(result.left + result.width <= editorRect.right - 8 + 0.5, 'right edge inside editor');
    check(result.left >= editorRect.left + 8 - 0.5, 'left edge inside editor');
    check(result.caretOffset > 0 && result.caretOffset < result.width, 'caret inside box');
}

// Without a count rect, fall back to the sparkle.
{
    const targetColRect = { top: 200, bottom: 260, left: 450, right: 880, width: 430, height: 60 };
    const triggerRect = { top: 230, bottom: 254, left: 850, right: 874, width: 24, height: 24 };
    const result = computeSuggestionBoxRect({
        anchorRect: { top: 200, bottom: 260, left: 100, right: 880, width: 780, height: 60 },
        editorRect,
        boxSize: { width: 200, height: 200 },
        viewport,
        targetColRect,
        triggerRect
    });
    check(Math.abs(result.left + result.width - triggerRect.right) < 1, 'fallback right edge at sparkle');
    check(result.width >= AI_SUGGESTION_MIN_WIDTH - 0.5, 'fallback still meets min width');
    check(result.left < targetColRect.left - 1, 'fallback also grows left into source');
}

// Wide target still spans placeholder start to char-count, not a 560 cap.
{
    const triggerRect = { top: 230, bottom: 254, left: 820, right: 844, width: 24, height: 24 };
    const countRect = { top: 232, bottom: 252, left: 852, right: 880, width: 28, height: 20 };
    const targetColRect = { top: 200, bottom: 260, left: 100, right: 850, width: 750, height: 60 };
    const result = computeSuggestionBoxRect({
        anchorRect: { top: 200, bottom: 260, left: 50, right: 880, width: 830, height: 60 },
        editorRect,
        boxSize: { width: 400, height: 180 },
        viewport,
        targetColRect,
        triggerRect,
        countRect
    });
    check(Math.abs(result.left - targetColRect.left) < 1, 'wide target still starts at editor');
    check(Math.abs(result.left + result.width - countRect.right) < 1, 'wide target hugs row char count');
    check(result.width > 560, 'wider than the old 560 cap');
}

// Compact wait/error: 400px, right edge on the char-count, does not span a wide target.
{
    const triggerRect = { top: 230, bottom: 254, left: 820, right: 844, width: 24, height: 24 };
    const countRect = { top: 232, bottom: 252, left: 852, right: 880, width: 28, height: 20 };
    const targetColRect = { top: 200, bottom: 260, left: 100, right: 850, width: 750, height: 60 };
    const result = computeSuggestionBoxRect({
        anchorRect: { top: 200, bottom: 260, left: 50, right: 880, width: 830, height: 60 },
        editorRect,
        boxSize: { width: 400, height: 180 },
        viewport,
        targetColRect,
        triggerRect,
        countRect,
        compact: true,
        minWidth: AI_SUGGESTION_COMPACT_MIN_WIDTH
    });
    check(Math.abs(result.width - AI_SUGGESTION_COMPACT_MIN_WIDTH) < 1, 'compact uses 400 floor');
    check(Math.abs(result.left + result.width - countRect.right) < 1, 'compact still hugs char-count');
    check(result.left > targetColRect.left + 1, 'compact does not span the full target column');
    check(result.width < AI_SUGGESTION_MIN_WIDTH - 1, 'compact is narrower than the draft floor');
}

// Compact still grows left when the target is narrower than 480.
{
    const targetColRect = { top: 200, bottom: 260, left: 450, right: 880, width: 430, height: 60 };
    const triggerRect = { top: 230, bottom: 254, left: 850, right: 874, width: 24, height: 24 };
    const countRect = { top: 232, bottom: 252, left: 878, right: 888, width: 10, height: 20 };
    const result = computeSuggestionBoxRect({
        anchorRect: { top: 200, bottom: 260, left: 100, right: 888, width: 788, height: 60 },
        editorRect,
        boxSize: { width: 200, height: 200 },
        viewport,
        targetColRect,
        triggerRect,
        countRect,
        compact: true,
        minWidth: AI_SUGGESTION_COMPACT_MIN_WIDTH
    });
    check(Math.abs(result.width - AI_SUGGESTION_COMPACT_MIN_WIDTH) < 1, 'narrow target compact still meets 400');
    check(result.left >= targetColRect.left - 0.5, '400 compact fits inside a 430px target');
    check(Math.abs(result.left + result.width - countRect.right) < 1, 'narrow target compact hugs char-count');
}

// Floor shrinks to the editor when the left pane is narrower than MIN_WIDTH.
{
    const narrowEditor = { top: 80, bottom: 700, left: 40, right: 500, width: 460, height: 620 };
    const targetColRect = { top: 200, bottom: 260, left: 280, right: 480, width: 200, height: 60 };
    const countRect = { top: 232, bottom: 252, left: 470, right: 488, width: 18, height: 20 };
    const result = computeSuggestionBoxRect({
        anchorRect: { top: 200, bottom: 260, left: 50, right: 488, width: 438, height: 60 },
        editorRect: narrowEditor,
        boxSize: { width: 200, height: 180 },
        viewport,
        targetColRect,
        countRect
    });
    check(result.left >= narrowEditor.left + 8 - 0.5, 'cramped editor: stays inside left edge');
    check(result.left + result.width <= narrowEditor.right - 8 + 0.5, 'cramped editor: stays inside right edge');
    check(Math.abs(result.left + result.width - countRect.right) < 1, 'cramped editor: still hugs char-count');
}

// Prefer below when space is available.
{
    const result = computeSuggestionBoxRect({
        anchorRect: { top: 120, bottom: 180, left: 100, right: 800, width: 700, height: 60 },
        editorRect,
        boxSize: { width: 400, height: 180 },
        viewport
    });
    check(result.placement === 'below', 'prefers below when space exists');
    check(result.top >= 180, 'top is below anchor');
    check(result.maxHeight <= AI_SUGGESTION_MAX_HEIGHT, 'maxHeight respects cap');
    check(result.maxHeight <= Math.floor(viewport.height * 0.55), 'maxHeight respects 55vh');
}

// Flip above when near the bottom of a short viewport.
{
    const result = computeSuggestionBoxRect({
        anchorRect: { top: 620, bottom: 680, left: 100, right: 800, width: 700, height: 60 },
        editorRect,
        boxSize: { width: 400, height: 280 },
        viewport
    });
    check(result.placement === 'above', 'flips above when space below is short');
    check(result.top < 620, 'top is above anchor when flipped');
}

// Wait and draft (short vs tall) share left + width when compact is off.
{
    const targetColRect = { top: 200, bottom: 260, left: 450, right: 880, width: 430, height: 60 };
    const triggerRect = { top: 230, bottom: 254, left: 850, right: 874, width: 24, height: 24 };
    const countRect = { top: 232, bottom: 252, left: 878, right: 888, width: 10, height: 20 };
    const shared = {
        anchorRect: { top: 200, bottom: 260, left: 100, right: 888, width: 788, height: 60 },
        editorRect,
        viewport,
        targetColRect,
        triggerRect,
        countRect
    };
    const wait = computeSuggestionBoxRect({
        ...shared,
        boxSize: { width: 400, height: 180 }
    });
    const draft = computeSuggestionBoxRect({
        ...shared,
        boxSize: { width: 720, height: AI_SUGGESTION_PLACEMENT_HEIGHT }
    });
    check(Math.abs(wait.left - draft.left) < 1, 'wait and draft share left edge');
    check(Math.abs(wait.width - draft.width) < 1, 'wait and draft share width');
    check(wait.placement === draft.placement, 'wait and draft share placement when both fit');
}

// lockPlacement without followRow must not flip when the draft gets taller.
{
    const unlocked = computeSuggestionBoxRect({
        anchorRect: { top: 620, bottom: 680, left: 100, right: 800, width: 700, height: 60 },
        editorRect,
        boxSize: { width: 400, height: 280 },
        viewport
    });
    check(unlocked.placement === 'above', 'unlocked still flips near the bottom');
    const locked = computeSuggestionBoxRect({
        anchorRect: { top: 620, bottom: 680, left: 100, right: 800, width: 700, height: 60 },
        editorRect,
        boxSize: { width: 400, height: 280 },
        viewport,
        lockPlacement: 'below'
    });
    check(locked.placement === 'below', 'session lock keeps below even without followRow');
    check(locked.top > unlocked.top, 'locked below sits lower than the flipped-above top');
}

// First-open reserve can flip while the wait box still sits at its real height.
{
    const midLow = { top: 440, bottom: 500, left: 100, right: 800, width: 700, height: 60 };
    const waitOnly = computeSuggestionBoxRect({
        anchorRect: midLow,
        editorRect,
        boxSize: { width: 400, height: 180 },
        viewport
    });
    check(waitOnly.placement === 'below', 'short wait fits below without a reserve');
    const reserved = computeSuggestionBoxRect({
        anchorRect: midLow,
        editorRect,
        boxSize: { width: 400, height: 180 },
        viewport,
        placementHeight: AI_SUGGESTION_PLACEMENT_HEIGHT
    });
    check(reserved.placement === 'above', 'reserve height flips before the draft lands');
    check(Math.abs(reserved.top - (440 - 180 - 8)) < 1, 'flipped wait still hugs the row at real height');
}

// scrollDelta is numeric when tall content may overflow.
{
    const tallViewport = { width: 1366, height: 500 };
    const result = computeSuggestionBoxRect({
        anchorRect: { top: 200, bottom: 250, left: 100, right: 800, width: 700, height: 50 },
        editorRect: { top: 80, bottom: 480, left: 40, right: 900, width: 860, height: 400 },
        boxSize: { width: 400, height: 320 },
        viewport: tallViewport
    });
    check(typeof result.scrollDelta === 'number', 'scrollDelta is a number');
}

// followRow stays glued: no flip, no scrollDelta, no viewport clamp.
{
    const result = computeSuggestionBoxRect({
        anchorRect: { top: 700, bottom: 760, left: 100, right: 800, width: 700, height: 60 },
        editorRect,
        boxSize: { width: 400, height: 280 },
        viewport,
        followRow: true,
        lockPlacement: 'below'
    });
    check(result.placement === 'below', 'followRow keeps locked placement');
    check(result.scrollDelta === 0, 'followRow never asks to scroll the editor');
    check(Math.abs(result.top - 768) < 1, 'followRow stays below the row even if it overflows');
}

{
    const result = computeSuggestionBoxRect({
        anchorRect: { top: 20, bottom: 80, left: 100, right: 800, width: 700, height: 60 },
        editorRect,
        boxSize: { width: 400, height: 280 },
        viewport,
        followRow: true,
        lockPlacement: 'above'
    });
    check(result.placement === 'above', 'followRow can keep an above lock');
    check(result.scrollDelta === 0, 'followRow above also skips scrollDelta');
    check(result.top < 20, 'followRow above stays above the row');
}

// Offscreen when anchor is above the editor viewport.
{
    const result = computeSuggestionBoxRect({
        anchorRect: { top: -100, bottom: -40, left: 100, right: 800, width: 700, height: 60 },
        editorRect,
        boxSize: { width: 400, height: 180 },
        viewport
    });
    check(result.offscreen === true, 'offscreen when anchor above editor');
}

// Offscreen when anchor is below the editor viewport.
{
    const result = computeSuggestionBoxRect({
        anchorRect: { top: 800, bottom: 860, left: 100, right: 800, width: 700, height: 60 },
        editorRect,
        boxSize: { width: 400, height: 180 },
        viewport
    });
    check(result.offscreen === true, 'offscreen when anchor below editor');
}

// Cache key includes all four parts.
{
    const key = buildSuggestionCacheKey({
        blockId: 3,
        sentenceIndex: 1,
        instructionHash: 'abcd1234',
        sourceHash: 'efef5678'
    });
    check(key === '3:1:abcd1234:efef5678', 'cache key format');
    const other = buildSuggestionCacheKey({
        blockId: 3,
        sentenceIndex: 1,
        instructionHash: 'changed',
        sourceHash: 'efef5678'
    });
    check(key !== other, 'instruction hash change invalidates key');
}

// Shorten limit ~75%.
{
    check(suggestShortenLimit(100) === 75, '75% of 100');
    check(suggestShortenLimit(1) === 1, 'min 1');
    check(suggestShortenLimit(0) === 1, 'empty -> 1');
}

// Char count meta: full-string length, was/limit extras.
{
    const plain = suggestionCharCountMeta(72);
    check(plain.count === 72 && !plain.overLimit && plain.previous == null, 'plain count');
    const delta = suggestionCharCountMeta(72, { previous: 93, limit: 70 });
    check(delta.previous === 93, 'keeps previous when changed');
    check(delta.overLimit === true && delta.limit === 70, 'over limit flagged');
    const exact = suggestionCharCountMeta(70, { previous: 70, limit: 70 });
    check(exact.previous == null && !exact.overLimit, 'same as previous hides was');
    const under = suggestionCharCountMeta(60, { previous: 93, limit: 70 });
    check(under.previous === 93 && !under.overLimit && under.limit == null, 'under limit keeps was only');
}

console.log(`aiSuggestionGeometry: ${passed} passed, 0 failed`);
