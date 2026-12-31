// Resolves translator-facing context labels from parser entry metadata.

const FALLBACK_LABELS = {
    editor_context_string: 'String {n}',
    editor_context_paragraph: 'Paragraph {n}',
    editor_context_heading: 'Heading {level}',
    editor_context_title: 'Title',
    editor_context_subtitle: 'Subtitle',
    editor_context_line: 'Line {n}',
    editor_context_docx_header: 'Header ({path})',
    editor_context_docx_footer: 'Footer ({path})',
    editor_context_pptx_slide: 'Slide {n}',
    editor_context_pptx_notes: 'Slide {n} · Notes',
    editor_context_html_tag: '{path}',
    editor_context_xliff_unit: 'File ({file}) · {id}',
    editor_context_epub_chapter: 'Chapter ({path})',
    editor_context_epub_tag: '{chapter} · {path}'
};

/**
 * @param {string} source - DOCX part path (e.g. word/header1.xml)
 * @param {(key: string) => string} getString
 * @returns {string|null}
 */
function resolveDocxPartLabel(source, getString) {
    if (!source || source === 'body') {
        return null;
    }

    const lower = source.toLowerCase();
    if (lower.includes('header')) {
        return applyTemplate(getLabelTemplate('editor_context_docx_header', getString), { path: source });
    }
    if (lower.includes('footer')) {
        return applyTemplate(getLabelTemplate('editor_context_docx_footer', getString), { path: source });
    }

    return String(source);
}

/**
 * Substitutes {key} placeholders in a template string.
 * @param {string} template
 * @param {Record<string, string | number>} vars
 * @returns {string}
 */
function applyTemplate(template, vars) {
    let result = template;
    for (const [key, value] of Object.entries(vars)) {
        result = result.replace(new RegExp(`\\{${key}\\}`, 'g'), String(value));
    }
    return result;
}

/**
 * @param {string} key
 * @param {(key: string) => string} getString
 * @returns {string}
 */
function getLabelTemplate(key, getString) {
    const translated = getString(key);
    if (translated && translated !== key) {
        return translated;
    }
    return FALLBACK_LABELS[key] || key;
}

/**
 * @param {object} block
 * @param {number} unitIndex - 1-based translatable unit order
 * @param {(key: string) => string} [getString]
 * @returns {string}
 */
export function resolveContextLabel(block, unitIndex, getString = (key) => FALLBACK_LABELS[key] || key) {
    if (!block) {
        return applyTemplate(getLabelTemplate('editor_context_string', getString), { n: unitIndex });
    }

    if (block.sourceRef) {
        const ref = String(block.sourceRef);
        const ctx = typeof block.sheetContext === 'string' ? block.sheetContext.trim() : '';
        return ctx ? `${ref} · ${ctx}` : ref;
    }

    if (block.cellRef) {
        return String(block.cellRef);
    }

    if (block.pptxSlide) {
        const key = block.pptxNotes ? 'editor_context_pptx_notes' : 'editor_context_pptx_slide';
        return applyTemplate(getLabelTemplate(key, getString), { n: block.pptxSlide });
    }

    const epubChapter = block.epubChapter || block._epubFile;
    if (epubChapter && block.tagPath) {
        return applyTemplate(getLabelTemplate('editor_context_epub_tag', getString), {
            chapter: epubChapter,
            path: block.tagPath
        });
    }

    if (epubChapter) {
        return applyTemplate(getLabelTemplate('editor_context_epub_chapter', getString), {
            path: epubChapter
        });
    }

    if (block.tagPath) {
        return applyTemplate(getLabelTemplate('editor_context_html_tag', getString), {
            path: block.tagPath
        });
    }

    if (block.xliffFile) {
        return applyTemplate(getLabelTemplate('editor_context_xliff_unit', getString), {
            file: block.xliffFile,
            id: block.msgctxt || String(unitIndex)
        });
    }

    if (block.msgctxt) {
        return String(block.msgctxt);
    }

    // DOCX header/footer parts carry structureKind from paragraph styles; prefer part label.
    if (block.isDocxAuxPart) {
        const docxPartLabel = resolveDocxPartLabel(block.source, getString);
        if (docxPartLabel) {
            return docxPartLabel;
        }
    }

    if (block.structureKind) {
        const n = block.unitIndex ?? unitIndex;
        switch (block.structureKind) {
            case 'title':
                return getLabelTemplate('editor_context_title', getString);
            case 'subtitle':
                return getLabelTemplate('editor_context_subtitle', getString);
            case 'heading':
                return applyTemplate(getLabelTemplate('editor_context_heading', getString), {
                    level: block.structureLevel ?? 1
                });
            case 'paragraph':
                return applyTemplate(getLabelTemplate('editor_context_paragraph', getString), { n });
            case 'line':
                return applyTemplate(getLabelTemplate('editor_context_line', getString), { n });
            default:
                break;
        }
    }

    const docxPartLabel = resolveDocxPartLabel(block.source, getString);
    if (docxPartLabel) {
        return docxPartLabel;
    }

    return applyTemplate(getLabelTemplate('editor_context_string', getString), { n: unitIndex });
}

/** @deprecated Use resolveContextLabel */
export function resolveBlockKey(block, blockIndex) {
    const unitIndex = block?.unitIndex ?? (typeof blockIndex === 'number' ? blockIndex : 1);
    return resolveContextLabel(block, unitIndex);
}

const GENERIC_LABEL_COUNTER_RE = /^(?:string|paragraph|line|slide|cadena|párrafo|línea|diapositiva)\s+\d+$/i;
const PURE_DIGITS_RE = /^\d+$/;
const CELL_REF_RE = /^[A-Z]{1,3}\d+$/;
const GENERIC_SYNTH_KEY_RE = /^(?:p|div|span|li|body)_\d+$/i;
const BARE_GENERIC_TAG_PATH_RE = /^(?:body\s*>\s*)?(?:p|div|span)$/i;
const HTML_SYNTH_MSGCTXT_RE = /^(?:[a-z0-9]+(?:_attr_[a-z-]+)?_\d+|title_tag)$/i;
const DITA_SYNTH_KEY_RE = /^([a-z][a-z0-9-]*)_\d+$/i;
const SEMANTIC_HTML_TAGS = new Set([
    'button', 'a', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'title', 'nav',
    'header', 'footer', 'label', 'th', 'caption', 'figcaption', 'legend',
    'option', 'summary', 'dt', 'dd', 'blockquote', 'li', 'input', 'textarea',
    'select', 'img', 'form', 'dialog', 'menu', 'aside'
]);

/**
 * Strips newlines, tabs, ASCII control chars, and stray placeholder half-brackets.
 * @param {unknown} value
 * @returns {string}
 */
function sanitizeMetaText(value) {
    return String(value ?? '')
        .replace(/[\r\n\t]+/g, ' ')
        .replace(/[\u0000-\u001F\u007F]/g, '')
        .replace(/[\u27E6\u27E7]/g, '')
        .replace(/\s+/g, ' ')
        .trim();
}

/**
 * Caps text cleanly to maxChars with an ellipsis when truncated.
 * @param {string} text
 * @param {number} maxChars
 * @returns {string}
 */
function capMetaText(text, maxChars) {
    if (maxChars <= 0) return '';
    if (text.length <= maxChars) return text;
    if (maxChars <= 1) return text.slice(0, maxChars);
    return `${text.slice(0, maxChars - 1).trim()}…`;
}

/**
 * Returns true when a context label is empty or index-only noise (e.g. `String 3`, `Paragraph 12`, `A1`).
 * @param {unknown} label
 * @returns {boolean}
 */
export function isGenericContextLabel(label) {
    const clean = sanitizeMetaText(label);
    if (!clean) return true;
    return (
        GENERIC_LABEL_COUNTER_RE.test(clean) ||
        PURE_DIGITS_RE.test(clean) ||
        CELL_REF_RE.test(clean) ||
        GENERIC_SYNTH_KEY_RE.test(clean) ||
        BARE_GENERIC_TAG_PATH_RE.test(clean)
    );
}

/**
 * Cleans developer comments from PO/ARB/Qt TS/XLIFF/RESX/IDML parsers for AI metadata.
 * Skips PO flags (#,), obsolete (#~), previous (#|), source refs (#:), and ARB @@locale markers.
 * @param {string[]|undefined} comments
 * @param {number} [maxItems=2]
 * @returns {string[]}
 */
export function cleanDeveloperComments(comments, maxItems = 2) {
    if (!Array.isArray(comments) || maxItems <= 0) return [];
    const seen = new Set();
    const out = [];

    for (const raw of comments) {
        const line = sanitizeMetaText(raw);
        if (!line) continue;
        if (/^#[,~|:]/.test(line)) continue;
        if (/^@@locale\s*:/i.test(line)) continue;

        const stripped = line
            .replace(/^#\.\s*/, '')
            .replace(/^#\s*/, '')
            .replace(/^(?:description|note)\s*:\s*/i, '')
            .trim();
        if (!stripped) continue;

        const key = stripped.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        out.push(stripped);
        if (out.length >= maxItems) break;
    }

    return out;
}

/**
 * Formats a concise HTML/EPUB tag path for AI META context, or returns '' if generic.
 * @param {unknown} tagPath
 * @returns {string}
 */
function formatSemanticTagPath(tagPath) {
    const clean = sanitizeMetaText(tagPath);
    if (!clean) return '';

    const rawParts = clean.split(/\s*>\s*/).map((p) => p.trim()).filter(Boolean);
    if (!rawParts.length) return '';

    const parts = rawParts.length > 1 && rawParts[0].toLowerCase() === 'body'
        ? rawParts.slice(1)
        : rawParts;
    const shortParts = parts.slice(-3);
    const hasAttr = shortParts.some((p) => p.includes('@'));
    const hasSemanticTag = shortParts.some((p) => {
        const tag = p.split(/\s+/)[0].toLowerCase();
        return SEMANTIC_HTML_TAGS.has(tag);
    });

    if (!hasAttr && !hasSemanticTag) return '';
    return shortParts.join(' > ');
}

/**
 * Extracts a single compact, capped `META:` line from parser entry metadata.
 * Skips noisy generic indices (`String 3`, `Paragraph 12`, `Line 4`, `A1`, etc.).
 * @param {object|null|undefined} block
 * @param {string} [contextLabel='']
 * @param {number} [maxChars=160]
 * @returns {string}
 */
export function extractAiSegmentMeta(block, contextLabel = '', maxChars = 160) {
    const limit = Math.max(0, Number(maxChars) || 160);
    if (limit === 0) return '';

    if (!block) {
        const fallback = sanitizeMetaText(contextLabel);
        if (!fallback || isGenericContextLabel(fallback)) return '';
        return capMetaText(fallback, limit);
    }

    /** @type {string[]} */
    const parts = [];
    /** @type {Set<string>} */
    const emittedValues = new Set();

    const addPart = (prefix, rawVal) => {
        const val = sanitizeMetaText(rawVal);
        if (!val) return;
        const norm = val.toLowerCase();
        if (emittedValues.has(norm)) return;
        emittedValues.add(norm);
        parts.push(`${prefix}: ${val}`);
    };

    // 1. Key / msgctxt
    if (block.msgctxt != null && String(block.msgctxt).trim()) {
        let keyVal = sanitizeMetaText(block.msgctxt);
        const isHtmlSynth = Boolean(block.tagPath) && HTML_SYNTH_MSGCTXT_RE.test(keyVal);
        if (!isHtmlSynth) {
            keyVal = keyVal.replace(/::\d+$/, '').trim();
            if (GENERIC_SYNTH_KEY_RE.test(keyVal)) {
                keyVal = '';
            } else {
                const ditaMatch = keyVal.match(DITA_SYNTH_KEY_RE);
                if (ditaMatch && !block.tagPath) {
                    const elem = ditaMatch[1].toLowerCase();
                    if (elem === 'p' || elem === 'div' || elem === 'span' || elem === 'body') {
                        keyVal = '';
                    } else {
                        keyVal = elem;
                    }
                }
            }
            if (keyVal && !isGenericContextLabel(keyVal)) {
                addPart('key', keyVal);
            }
        }
    }

    // 2. HTML / EPUB tagPath
    if (block.tagPath) {
        const semanticPath = formatSemanticTagPath(block.tagPath);
        if (semanticPath) {
            addPart('element', semanticPath);
        }
    }

    // 3. Structural role (PPTX notes, DOCX header/footer, title/subtitle/heading)
    if (block.pptxNotes) {
        addPart('role', 'speaker notes');
    } else if (block.isDocxAuxPart || (block.source && block.source !== 'body')) {
        const lowerSource = String(block.source || '').toLowerCase();
        if (lowerSource.includes('header')) {
            addPart('role', 'document header');
        } else if (lowerSource.includes('footer')) {
            addPart('role', 'document footer');
        }
    } else if (block.structureKind) {
        if (block.structureKind === 'title') {
            addPart('role', 'title');
        } else if (block.structureKind === 'subtitle') {
            addPart('role', 'subtitle');
        } else if (block.structureKind === 'heading') {
            const level = Number(block.structureLevel) || 1;
            addPart('role', `heading ${level}`);
        }
    }

    // 4. Developer comments (PO, ARB, Qt TS, RESX, XLIFF <note>, IDML story)
    const cleanedComments = cleanDeveloperComments(block.comments, 2)
        .filter((c) => !emittedValues.has(c.toLowerCase()));
    if (cleanedComments.length) {
        for (const c of cleanedComments) emittedValues.add(c.toLowerCase());
        parts.push(`note: ${cleanedComments.join('; ')}`);
    }

    // 5. PO source reference
    if (block.sourceRef) {
        addPart('ref', block.sourceRef);
    }

    // 6. XLIFF file label
    if (block.xliffFile) {
        addPart('file', block.xliffFile);
    }

    if (!parts.length) return '';
    return capMetaText(parts.join(' | '), limit);
}
