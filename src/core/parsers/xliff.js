// src/core/parsers/xliff.js
// XLIFF 1.2 (OASIS standard) bilingual exchange format.
import { parseXliffBase, reconstructXliffBase } from './_xliffBase.js';

export function parseXliffContent(xliffContent) {
  return parseXliffBase(xliffContent);
}

export function reconstructXliff(entries, sourceLang, targetLang, originalXml = '') {
  return reconstructXliffBase(entries, sourceLang, targetLang, '', originalXml);
}
