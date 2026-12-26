// src/core/ai/streamingPreview.js
// Formats progressive model output for live inline tag chip rendering without
// flickering partial placeholder prefixes (e.g. "⟦LVT" or "⟦LVTAG1").

const COMPLETE_PLACEHOLDER_RE = /\u27E6LVTAG(\d+)\u27E7/g;
const TRAILING_OPEN_RE = /\u27E6(?:L(?:V(?:T(?:A(?:G(?:\d*)?)?)?)?)?)?$/;

/**
 * Strips any incomplete trailing `⟦LVTAG...` prefix and swaps completed placeholders
 * for their real inline tag literals so `renderInlineTokens()` draws real chips live.
 * @param {string} accumulatedRaw
 * @param {Map<string, string>|null|undefined} placeholderMap
 * @returns {string}
 */
export function formatStreamingPreview(accumulatedRaw, placeholderMap) {
    let text = String(accumulatedRaw ?? '');
    if (!text) return '';

    // Hide partial trailing placeholder token while more characters are still streaming in.
    text = text.replace(TRAILING_OPEN_RE, '');

    if (placeholderMap && placeholderMap.size > 0) {
        text = text.replace(COMPLETE_PLACEHOLDER_RE, (match) => {
            const literal = placeholderMap.get(match);
            return literal !== undefined ? literal : match;
        });
    }

    return text;
}
