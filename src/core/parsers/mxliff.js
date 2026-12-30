// src/core/parsers/mxliff.js
// Phrase (formerly Memsource) bilingual file (XLIFF 1.2 + m: namespace).
import { parseXliffBase, reconstructXliffBase } from './_xliffBase.js';

const M_NS = 'urn:memsource:1.0';

export function parseMxliffContent(content) {
  return parseXliffBase(content);
}

export function reconstructMxliff(entries, sourceLang, targetLang, originalXml = '') {
  return reconstructXliffBase(
    entries,
    sourceLang,
    targetLang,
    `xmlns:m="${M_NS}"`,
    originalXml
  );
}
