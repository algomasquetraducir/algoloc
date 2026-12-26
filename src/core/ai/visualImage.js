// src/core/ai/visualImage.js
// Normalizes screenshots (PNG, JPEG, WebP, GIF, SVG) into bounded raster payloads
// suitable for both @litert-lm/core (Uint8Array) and LM Studio (image_url data URL).

export const VISUAL_LQA_MAX_EDGE = 1024;
export const VISUAL_LQA_RETRY_EDGE = 768;
export const VISUAL_LQA_PNG_MAX_BYTES = 1_200_000;
const FALLBACK_WIDTH = 640;
const FALLBACK_HEIGHT = 400;
const BASE64_CHUNK_SIZE = 0x8000;

/**
 * Scales width and height proportionally so the longest edge stays <= `maxLongEdge`.
 * Never upscales images that already fit, and never returns dimensions below 1.
 * @param {number} width
 * @param {number} height
 * @param {number} [maxLongEdge]
 * @returns {{ width: number, height: number }}
 */
export function computeScaledDimensions(width, height, maxLongEdge = VISUAL_LQA_MAX_EDGE) {
    const rawW = Number(width);
    const rawH = Number(height);
    const w = Number.isFinite(rawW) && rawW > 0 ? rawW : FALLBACK_WIDTH;
    const h = Number.isFinite(rawH) && rawH > 0 ? rawH : FALLBACK_HEIGHT;
    const limit = Number.isFinite(Number(maxLongEdge)) && Number(maxLongEdge) > 0
        ? Math.floor(Number(maxLongEdge))
        : VISUAL_LQA_MAX_EDGE;
    const longEdge = Math.max(w, h);
    if (longEdge <= limit) {
        return {
            width: Math.max(1, Math.round(w)),
            height: Math.max(1, Math.round(h))
        };
    }
    const ratio = limit / longEdge;
    return {
        width: Math.max(1, Math.round(w * ratio)),
        height: Math.max(1, Math.round(h * ratio))
    };
}

/**
 * Chunked Uint8Array -> base64 encoder (avoids call-stack overflow on large buffers).
 * @param {Uint8Array} bytes
 * @returns {string}
 */
export function uint8ToBase64(bytes) {
    const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || 0);
    if (!view.length) return '';
    if (typeof Buffer !== 'undefined' && typeof Buffer.from === 'function') {
        return Buffer.from(view.buffer, view.byteOffset, view.byteLength).toString('base64');
    }
    let binary = '';
    for (let i = 0; i < view.length; i += BASE64_CHUNK_SIZE) {
        const chunk = view.subarray(i, i + BASE64_CHUNK_SIZE);
        binary += String.fromCharCode(...chunk);
    }
    return btoa(binary);
}

/**
 * Parses viewBox / width / height attributes from SVG text when natural dimensions are missing.
 * @param {string} svgText
 * @returns {{ width: number, height: number }|null}
 */
export function parseSvgDimensions(svgText) {
    const text = String(svgText || '');
    const viewBox = text.match(/\bviewBox\s*=\s*["']\s*[-+\d.]+\s+[-+\d.]+\s+([\d.]+)\s+([\d.]+)\s*["']/i);
    if (viewBox) {
        const w = Number(viewBox[1]);
        const h = Number(viewBox[2]);
        if (Number.isFinite(w) && w > 0 && Number.isFinite(h) && h > 0) {
            return { width: w, height: h };
        }
    }
    const widthMatch = text.match(/\bwidth\s*=\s*["']\s*([\d.]+)(?:px)?\s*["']/i);
    const heightMatch = text.match(/\bheight\s*=\s*["']\s*([\d.]+)(?:px)?\s*["']/i);
    if (widthMatch && heightMatch) {
        const w = Number(widthMatch[1]);
        const h = Number(heightMatch[1]);
        if (Number.isFinite(w) && w > 0 && Number.isFinite(h) && h > 0) {
            return { width: w, height: h };
        }
    }
    return null;
}

/**
 * Resolves a Blob/File or URL string into a Blob.
 * @param {Blob|File|string} source
 * @returns {Promise<Blob>}
 */
async function resolveSourceBlob(source) {
    if (source instanceof Blob) return source;
    if (typeof source === 'string' && source) {
        const response = await fetch(source);
        if (!response.ok) {
            throw new Error(`Could not read screenshot (${response.status}).`);
        }
        return response.blob();
    }
    throw new Error('Unsupported screenshot source.');
}

/**
 * Converts a canvas to a Blob (supports both OffscreenCanvas and HTMLCanvasElement).
 * @param {HTMLCanvasElement|OffscreenCanvas} canvas
 * @param {string} mimeType
 * @param {number} [quality]
 * @returns {Promise<Blob>}
 */
async function canvasToBlob(canvas, mimeType, quality) {
    if ('convertToBlob' in canvas && typeof canvas.convertToBlob === 'function') {
        return canvas.convertToBlob(quality !== undefined ? { type: mimeType, quality } : { type: mimeType });
    }
    return new Promise((resolve, reject) => {
        if (!('toBlob' in canvas) || typeof canvas.toBlob !== 'function') {
            reject(new Error('Canvas export is unavailable in this browser.'));
            return;
        }
        canvas.toBlob(
            (blob) => (blob ? resolve(blob) : reject(new Error('Could not encode screenshot.'))),
            mimeType,
            quality
        );
    });
}

/**
 * Loads an HTMLImageElement from an object URL.
 * @param {string} url
 * @returns {Promise<HTMLImageElement>}
 */
function loadImageElement(url) {
    return new Promise((resolve, reject) => {
        const img = new Image();
        img.decoding = 'async';
        img.onload = () => resolve(img);
        img.onerror = () => reject(new Error('Could not decode screenshot image.'));
        img.src = url;
    });
}

/**
 * Default browser canvas rasterizer and downscaler.
 * Keeps PNG for crisp UI text; falls back to JPEG q=0.90 on white if PNG exceeds 1.2 MB.
 * @param {Blob} blob
 * @param {number} maxLongEdge
 * @returns {Promise<{ bytes: Uint8Array, mimeType: string, width: number, height: number }>}
 */
async function rasterizeWithCanvas(blob, maxLongEdge) {
    const isSvg = blob.type.includes('svg');
    let svgFallbackDims = null;
    if (isSvg) {
        try {
            svgFallbackDims = parseSvgDimensions(await blob.text());
        } catch {
            svgFallbackDims = null;
        }
    }

    const objectUrl = URL.createObjectURL(blob);
    try {
        const img = await loadImageElement(objectUrl);
        let srcW = img.naturalWidth || 0;
        let srcH = img.naturalHeight || 0;
        if (isSvg && svgFallbackDims && (srcW < 1 || srcH < 1 || (srcW <= 300 && srcH <= 150))) {
            srcW = svgFallbackDims.width;
            srcH = svgFallbackDims.height;
        }
        const { width, height } = computeScaledDimensions(srcW, srcH, maxLongEdge);

        const canvas = typeof document !== 'undefined'
            ? document.createElement('canvas')
            : new OffscreenCanvas(width, height);
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) throw new Error('Canvas 2D context is unavailable.');

        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, width, height);
        ctx.drawImage(img, 0, 0, width, height);

        let mimeType = 'image/png';
        let outBlob = await canvasToBlob(canvas, mimeType);
        if (outBlob.size > VISUAL_LQA_PNG_MAX_BYTES) {
            mimeType = 'image/jpeg';
            outBlob = await canvasToBlob(canvas, mimeType, 0.9);
        }

        const bytes = new Uint8Array(await outBlob.arrayBuffer());
        return { bytes, mimeType, width, height };
    } finally {
        URL.revokeObjectURL(objectUrl);
    }
}

/**
 * Prepares any screenshot (`Blob`, `File`, or object URL) for multimodal LQA inference.
 * @param {Blob|File|string} source
 * @param {{
 *   maxLongEdge?: number,
 *   rasterizer?: (blob: Blob, maxLongEdge: number) => Promise<{ bytes: Uint8Array, mimeType: string, width: number, height: number }>
 * }} [options]
 * @returns {Promise<{ bytes: Uint8Array, mimeType: string, dataUrl: string, width: number, height: number }>}
 */
export async function prepareVisualLqaImage(source, options = {}) {
    const maxLongEdge = Number.isFinite(Number(options.maxLongEdge)) && Number(options.maxLongEdge) > 0
        ? Math.floor(Number(options.maxLongEdge))
        : VISUAL_LQA_MAX_EDGE;
    const blob = await resolveSourceBlob(source);
    const run = typeof options.rasterizer === 'function' ? options.rasterizer : rasterizeWithCanvas;
    const { bytes, mimeType, width, height } = await run(blob, maxLongEdge);
    const safeBytes = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || 0);
    const safeMime = mimeType || 'image/png';
    return {
        bytes: safeBytes,
        mimeType: safeMime,
        dataUrl: `data:${safeMime};base64,${uint8ToBase64(safeBytes)}`,
        width,
        height
    };
}
