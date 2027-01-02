// src/core/projectFileUtils.js
// Pure helpers for multi-file project paths, naming, deduplication, and progress math.

import { countWords } from './utils/text.js';

/**
 * Normalizes a file's relative path to POSIX `/` separators, stripping leading `./` or `/`
 * and removing unsafe `..` traversal segments.
 * @param {string|null|undefined} rawPath
 * @param {string} [fallbackName='untitled']
 * @returns {string}
 */
export function normalizeRelativePath(rawPath, fallbackName = 'untitled') {
    const raw = String(rawPath || fallbackName || 'untitled').replace(/\\/g, '/').trim();
    const parts = raw
        .split('/')
        .map((seg) => seg.trim())
        .filter((seg) => seg && seg !== '.' && seg !== '..');
    return parts.length > 0 ? parts.join('/') : String(fallbackName || 'untitled').trim() || 'untitled';
}

/**
 * Splits a normalized relative path into directory prefix (with trailing `/`) and basename.
 * @param {string} relativePath
 * @returns {{ dir: string, base: string }}
 */
export function splitFilePath(relativePath) {
    const clean = normalizeRelativePath(relativePath, '');
    const idx = clean.lastIndexOf('/');
    if (idx === -1) return { dir: '', base: clean };
    return { dir: clean.slice(0, idx + 1), base: clean.slice(idx + 1) };
}

/**
 * Splits a filename into stem and extension (including leading dot).
 * @param {string} fileName
 * @returns {{ stem: string, ext: string }}
 */
function splitExt(fileName) {
    const dot = fileName.lastIndexOf('.');
    if (dot <= 0) return { stem: fileName, ext: '' };
    return { stem: fileName.slice(0, dot), ext: fileName.slice(dot) };
}

/**
 * Resolves a unique relativePath against a lowercase used-path Set.
 * Preserves distinct paths; disambiguates collisions as `name (2).ext`, `name (3).ext`, etc.
 * @param {string} candidate
 * @param {Set<string>} usedLower
 * @returns {string}
 */
function uniquePath(candidate, usedLower) {
    const normalized = normalizeRelativePath(candidate);
    if (!usedLower.has(normalized.toLowerCase())) {
        usedLower.add(normalized.toLowerCase());
        return normalized;
    }

    const { dir, base } = splitFilePath(normalized);
    const { stem, ext } = splitExt(base);
    let n = 2;
    while (n < 10000) {
        const next = `${dir}${stem} (${n})${ext}`;
        if (!usedLower.has(next.toLowerCase())) {
            usedLower.add(next.toLowerCase());
            return next;
        }
        n += 1;
    }
    const fallback = `${dir}${stem} (${Date.now()})${ext}`;
    usedLower.add(fallback.toLowerCase());
    return fallback;
}

/**
 * Disambiguates incoming file descriptors against existing project relativePaths.
 * Accepts any array of objects carrying `relativePath` and/or `fileName`.
 * @template T
 * @param {Array<T & { relativePath?: string, fileName?: string, name?: string }>} incomingFiles
 * @param {string[]} [existingPaths]
 * @returns {Array<T & { relativePath: string, fileName: string }>}
 */
export function disambiguateFileNames(incomingFiles, existingPaths = []) {
    const usedLower = new Set(
        (existingPaths || [])
            .filter(Boolean)
            .map((p) => normalizeRelativePath(p).toLowerCase())
    );

    return (incomingFiles || []).map((item) => {
        const rawBase = item?.fileName || item?.name || 'untitled';
        const rawRel = item?.relativePath || rawBase;
        const resolvedRel = uniquePath(rawRel, usedLower);
        const { base } = splitFilePath(resolvedRel);
        return {
            ...item,
            relativePath: resolvedRel,
            fileName: base
        };
    });
}

/**
 * Derives a calm, readable project name for Recents and bundle defaults:
 * - 1 file: its basename
 * - 2+ files sharing a single root folder: that root folder name
 * - otherwise: `<firstBaseName> (+N)`
 * @param {Array<{ relativePath?: string, fileName?: string }>} files
 * @returns {string}
 */
export function deriveMultiFileProjectName(files) {
    const list = Array.isArray(files) ? files.filter(Boolean) : [];
    if (list.length === 0) return 'Untitled';
    const firstPath = normalizeRelativePath(list[0].relativePath || list[0].fileName || 'Untitled');
    const firstBase = splitFilePath(firstPath).base || 'Untitled';
    if (list.length === 1) return firstBase;

    const roots = new Set();
    let allNested = true;
    for (const file of list) {
        const rel = normalizeRelativePath(file.relativePath || file.fileName || '');
        const slash = rel.indexOf('/');
        if (slash === -1) {
            allNested = false;
            break;
        }
        roots.add(rel.slice(0, slash));
    }

    if (allNested && roots.size === 1) {
        const [rootName] = roots;
        if (rootName) return rootName;
    }

    return firstBase;
}

/**
 * Computes progress statistics from a list of Dexie segment rows.
 * @param {Array<{ source?: string, validated?: boolean }>} segments
 * @returns {{ totalSegments: number, validatedSegments: number, totalWords: number, validatedWords: number, remainingWords: number, percentage: number }}
 */
export function computeSegmentStats(segments) {
    const list = Array.isArray(segments) ? segments : [];
    let totalSegments = 0;
    let validatedSegments = 0;
    let totalWords = 0;
    let validatedWords = 0;

    for (const seg of list) {
        if (!seg) continue;
        totalSegments += 1;
        const words = countWords(seg.source || '');
        totalWords += words;
        if (seg.validated) {
            validatedSegments += 1;
            validatedWords += words;
        }
    }

    const percentage = totalSegments > 0 ? Math.round((validatedSegments / totalSegments) * 100) : 0;
    return {
        totalSegments,
        validatedSegments,
        totalWords,
        validatedWords,
        remainingWords: Math.max(0, totalWords - validatedWords),
        percentage
    };
}

/**
 * Sums per-file progress summaries into combined project progress.
 * @param {Array<{ totalSegments?: number, validatedSegments?: number, totalWords?: number, validatedWords?: number }>} summaries
 * @returns {{ totalSegments: number, validatedSegments: number, totalWords: number, validatedWords: number, remainingWords: number, percentage: number }}
 */
export function combineFileSummaries(summaries) {
    let totalSegments = 0;
    let validatedSegments = 0;
    let totalWords = 0;
    let validatedWords = 0;

    for (const item of summaries || []) {
        if (!item) continue;
        totalSegments += Number(item.totalSegments || 0);
        validatedSegments += Number(item.validatedSegments || 0);
        totalWords += Number(item.totalWords || 0);
        validatedWords += Number(item.validatedWords || 0);
    }

    const percentage = totalSegments > 0 ? Math.round((validatedSegments / totalSegments) * 100) : 0;
    return {
        totalSegments,
        validatedSegments,
        totalWords,
        validatedWords,
        remainingWords: Math.max(0, totalWords - validatedWords),
        percentage
    };
}

/**
 * Checks whether a path is a safe single-segment or relative path for ZIP export.
 * @param {string} relativePath
 * @returns {string}
 */
export function safeZipRelativePath(relativePath, fallback = 'file') {
    return normalizeRelativePath(relativePath, fallback);
}

/**
 * Replaces the file extension with a new one (e.g. `.po` -> `.mo`).
 * @param {string} path
 * @param {string} newExt
 * @returns {string}
 */
export function replaceFileExtension(path, newExt) {
    const cleanExt = newExt.startsWith('.') ? newExt : `.${newExt}`;
    const dot = String(path || '').lastIndexOf('.');
    const slash = String(path || '').lastIndexOf('/');
    if (dot > slash && dot > 0) {
        return path.slice(0, dot) + cleanExt;
    }
    return `${path}${cleanExt}`;
}

/**
 * Reads the best available relative path from a dropped or picked File object.
 * @param {File|{ name?: string, webkitRelativePath?: string, _relativePath?: string }} file
 * @returns {string}
 */
export function getFileRelativePath(file) {
    if (!file) return 'untitled';
    const raw = file._relativePath || file.webkitRelativePath || file.name || 'untitled';
    return normalizeRelativePath(raw, file.name || 'untitled');
}
