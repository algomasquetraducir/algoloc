// src/core/utils/xml.js
// Shared UTF-8 BOM and XML 1.0 character-hygiene helpers for parsers and reconstructors.

const ILLEGAL_XML_CHARS_RE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g;

/**
 * Strips a leading UTF-8 BOM (\uFEFF) when present.
 * @param {string} text
 * @returns {string}
 */
export function stripBom(text) {
  const s = String(text ?? '');
  return s.charCodeAt(0) === 0xFEFF ? s.slice(1) : s;
}

/**
 * Removes XML 1.0 illegal control characters and noncharacters.
 * @param {string} text
 * @returns {string}
 */
export function stripIllegalXmlChars(text) {
  return String(text ?? '').replace(ILLEGAL_XML_CHARS_RE, '');
}

/**
 * Escapes text content for safe insertion inside an XML element.
 * Strips XML-illegal control characters first so exported XML stays well-formed.
 * @param {unknown} text
 * @returns {string}
 */
export function escapeXmlText(text) {
  return stripIllegalXmlChars(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

/**
 * Escapes text content for safe insertion inside a double-quoted XML attribute.
 * Strips XML-illegal control characters first.
 * @param {unknown} text
 * @returns {string}
 */
export function escapeXmlAttr(text) {
  return escapeXmlText(text).replace(/"/g, '&quot;');
}
