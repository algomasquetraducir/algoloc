// src/core/tm.js
// Translation memory algorithms (fuzzy matching). UI lives in tmPanel.js + tmStore.js.

import { getState } from './state.js';

/**
 * Calculates the Levenshtein distance between two strings.
 * @param {string} a - First string.
 * @param {string} b - Second string.
 * @returns {number} The distance score.
 */
function levenshteinDistance(a, b) {
    const an = a.length;
    const bn = b.length;
    if (an === 0) return bn;
    if (bn === 0) return an;

    const matrix = [];
    for (let i = 0; i <= bn; i++) {
        matrix[i] = [i];
    }
    for (let j = 0; j <= an; j++) {
        matrix[0][j] = j;
    }
    for (let i = 1; i <= bn; i++) {
        for (let j = 1; j <= an; j++) {
            const cost = (a[j - 1] === b[i - 1]) ? 0 : 1;
            matrix[i][j] = Math.min(
                matrix[i - 1][j] + 1,
                matrix[i][j - 1] + 1,
                matrix[i - 1][j - 1] + cost
            );
        }
    }
    return matrix[bn][an];
}

/**
 * Calculates a percentage similarity score between two strings.
 * @param {string} s1 - First string.
 * @param {string} s2 - Second string.
 * @returns {number} Percentage of similarity (0-100).
 */
export function calculateSimilarity(s1, s2) {
    if (!s1 || !s2) return 0;
    const longerLength = Math.max(s1.length, s2.length);
    if (longerLength === 0) return 100;
    const distance = levenshteinDistance(s1, s2);
    return ((longerLength - distance) / longerLength) * 100;
}

/**
 * Scans in-memory translation memory state for the best matching segment.
 * @param {string} sourceSegmentText - The text to match against the TM.
 * @returns {Object|null} The best match object with its score, or null if below threshold.
 */
export function findBestTMMatch(sourceSegmentText) {
    const { translationMemory, tmSourceLanguage, tmTargetLanguage } = getState();

    if (translationMemory.length === 0 || !sourceSegmentText.trim() || !tmSourceLanguage || !tmTargetLanguage) {
        return null;
    }

    let bestMatch = null;
    let highestScore = 0;
    const MIN_FUZZY_THRESHOLD = 70;

    translationMemory.forEach((entry) => {
        if (entry.srcLang === tmSourceLanguage && entry.tgtLang === tmTargetLanguage && entry.srcText.trim()) {
            const score = calculateSimilarity(sourceSegmentText, entry.srcText);
            if (score >= MIN_FUZZY_THRESHOLD && score > highestScore) {
                highestScore = score;
                bestMatch = { ...entry, score: score.toFixed(0) };
            }
        }
    });

    return bestMatch;
}
