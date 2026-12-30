// src/core/parsers/sdlxliff.js
// SDL Trados Studio working bilingual file (XLIFF 1.2 + sdl: namespace).
// https://docs.rws.com/
import { parseXliffBase, reconstructXliffBase } from './_xliffBase.js';

const SDL_NS = 'http://sdl.com/FileTypes/SdlXliff/1.0';

export function parseSdlXliffContent(content) {
  return parseXliffBase(content);
}

export function reconstructSdlXliff(entries, sourceLang, targetLang, originalXml = '') {
  return reconstructXliffBase(
    entries,
    sourceLang,
    targetLang,
    `xmlns:sdl="${SDL_NS}"`,
    originalXml
  );
}
