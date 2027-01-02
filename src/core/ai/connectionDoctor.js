// src/core/ai/connectionDoctor.js
// Plain-language environment checks for local AI providers (LM Studio + WebGPU).

/**
 * Detects Safari (hosted HTTPS + local AI servers is a known CORS footgun).
 * @param {string} [ua]
 * @returns {boolean}
 */
export function isSafariBrowser(ua = typeof navigator !== 'undefined' ? navigator.userAgent : '') {
    const s = String(ua || '');
    return /safari/i.test(s) && !/chrome|chromium|android|crios|fxios|edg/i.test(s);
}

/**
 * @param {string} [href]
 * @returns {boolean}
 */
export function isSecureHostedContext(href = typeof location !== 'undefined' ? location.href : '') {
    try {
        const url = new URL(href);
        if (url.protocol !== 'https:') return false;
        return url.hostname !== 'localhost' && url.hostname !== '127.0.0.1';
    } catch {
        return false;
    }
}
