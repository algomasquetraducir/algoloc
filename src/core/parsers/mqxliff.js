// src/core/parsers/mqxliff.js
// memoQ bilingual file (XLIFF 1.2 + mq: namespace), uncompressed.
import { parseXliffBase, reconstructXliffBase } from './_xliffBase.js';

const MQ_NS = 'urn:memoq:1.0';

export function parseMqxlfContent(content) {
  return parseXliffBase(content);
}

export function reconstructMqxlf(entries, sourceLang, targetLang, originalXml = '') {
  return reconstructXliffBase(
    entries,
    sourceLang,
    targetLang,
    `xmlns:mq="${MQ_NS}"`,
    originalXml
  );
}
