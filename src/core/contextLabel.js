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
        return String(block.sourceRef);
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
