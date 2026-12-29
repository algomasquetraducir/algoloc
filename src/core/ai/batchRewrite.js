// src/core/ai/batchRewrite.js
// Pure selection, instruction wrapping, and cancellable queue runner for Batch AI Rewrite.

/** @type {readonly { id: string, labelKey: string, promptKey: string }[]} */
export const BATCH_REWRITE_IDEAS = Object.freeze([
    {
        id: 'formal',
        labelKey: 'ai_batch_rewrite_idea_formal',
        promptKey: 'ai_batch_rewrite_idea_formal_prompt'
    },
    {
        id: 'informal',
        labelKey: 'ai_batch_rewrite_idea_informal',
        promptKey: 'ai_batch_rewrite_idea_informal_prompt'
    },
    {
        id: 'shorter',
        labelKey: 'ai_batch_rewrite_idea_shorter',
        promptKey: 'ai_batch_rewrite_idea_shorter_prompt'
    },
    {
        id: 'natural',
        labelKey: 'ai_batch_rewrite_idea_natural',
        promptKey: 'ai_batch_rewrite_idea_natural_prompt'
    }
]);

/**
 * Selects translated segments eligible for Batch AI Rewrite.
 * - Ignores empty source or empty target rows.
 * - When `scopeMode === 'visible'` and `visibleSegmentIds` is provided, restricts to visible rows.
 * - Excludes validated rows by default unless `includeValidated` is true.
 * - When the scope contains ONLY validated rows (0 drafts), selects them automatically
 *   with `allValidated: true` so translators never hit a dead-end 0-segment state.
 * @param {Array<{ id: number, source?: string, target?: string, validated?: boolean, blockId?: number, sentenceIndex?: number, displayId?: string|number, contextLabel?: string }>} segments
 * @param {{ visibleSegmentIds?: Set<number>|null, scopeMode?: 'visible'|'all', includeValidated?: boolean }} [options]
 */
export function selectBatchRewriteTargets(
    segments,
    { visibleSegmentIds = null, scopeMode = 'all', includeValidated = false } = {}
) {
    const allTranslated = (segments || []).filter(
        (seg) => String(seg?.source ?? '').trim().length > 0 && String(seg?.target ?? '').trim().length > 0
    );
    const hasVisibleSet = visibleSegmentIds instanceof Set;
    const visibleTranslated = hasVisibleSet
        ? allTranslated.filter((seg) => visibleSegmentIds.has(Number(seg.id)))
        : allTranslated;

    const scoped = scopeMode === 'visible' && hasVisibleSet ? visibleTranslated : allTranslated;
    const drafts = scoped.filter((seg) => !seg.validated);
    const validated = scoped.filter((seg) => Boolean(seg.validated));
    const allValidated = drafts.length === 0 && validated.length > 0;

    const targets = allValidated || includeValidated ? scoped : drafts;

    return {
        targets,
        allTranslatedCount: allTranslated.length,
        visibleTranslatedCount: visibleTranslated.length,
        draftCount: drafts.length,
        validatedCount: validated.length,
        allValidated
    };
}

/**
 * Wraps the user's plain-language rewrite request with an explicit no-op rule so
 * segments that already match are returned unchanged and omitted from the preview.
 * @param {string} instruction
 * @returns {string}
 */
export function buildBatchRewriteUserInstruction(instruction) {
    const clean = String(instruction ?? '').trim();
    if (!clean) return '';
    return `${clean}\nIf the current translation already fits this request and needs no edit, return CURRENT_TARGET verbatim unchanged.`;
}

/**
 * Runs Batch AI Rewrite sequentially over `targets`.
 * Preserves all proposals collected so far if `signal` is aborted ("Stop & review").
 * @param {{
 *   targets: Array<{ id: number, displayId?: string|number, blockId: number, sentenceIndex: number, source: string, target: string, validated?: boolean, contextLabel?: string }>,
 *   instruction: string,
 *   signal?: AbortSignal,
 *   rewriteSegment: (seg: object, wrappedInstruction: string, signal?: AbortSignal) => Promise<{ ok: boolean, text?: string, aiMeta?: object|null, errorKey?: string }>,
 *   onProgress?: (stats: { processed: number, total: number, changed: number, unchanged: number, skipped: number }) => void
 * }} options
 */
export async function runBatchRewriteQueue({
    targets,
    instruction,
    signal,
    rewriteSegment,
    onProgress
}) {
    const list = Array.isArray(targets) ? targets : [];
    const total = list.length;
    const wrapped = buildBatchRewriteUserInstruction(instruction);

    /** @type {Array<{ segmentId: number, displayId: string, blockId: number, sentenceIndex: number, before: string, after: string, validated: boolean, contextLabel: string, aiMeta: object|null }>} */
    const proposals = [];
    /** @type {Array<{ segmentId: number, errorKey: string }>} */
    const skippedItems = [];
    let processed = 0;
    let changed = 0;
    let unchanged = 0;
    let skipped = 0;
    let stopped = false;

    const emit = () => {
        try {
            onProgress?.({ processed, total, changed, unchanged, skipped });
        } catch {
            /* UI callback must not abort queue */
        }
    };

    for (const seg of list) {
        if (signal?.aborted) {
            stopped = true;
            break;
        }

        let res;
        try {
            res = await rewriteSegment(seg, wrapped, signal);
        } catch {
            if (signal?.aborted) {
                stopped = true;
                break;
            }
            res = { ok: false, errorKey: 'ai_error_provider_failed' };
        }

        if (signal?.aborted || res?.errorKey === 'ai_error_aborted') {
            stopped = true;
            break;
        }

        processed += 1;

        const nextText = String(res?.text ?? '');
        if (!res?.ok || !nextText.trim()) {
            skipped += 1;
            skippedItems.push({
                segmentId: Number(seg.id),
                errorKey: res?.errorKey || 'ai_error_validation_failed'
            });
            emit();
            continue;
        }

        if (nextText.trim() === String(seg.target ?? '').trim()) {
            unchanged += 1;
            emit();
            continue;
        }

        changed += 1;
        proposals.push({
            segmentId: Number(seg.id),
            displayId: String(seg.displayId ?? seg.id),
            blockId: Number(seg.blockId),
            sentenceIndex: Number(seg.sentenceIndex),
            before: String(seg.target ?? ''),
            after: nextText,
            validated: Boolean(seg.validated),
            contextLabel: String(seg.contextLabel ?? ''),
            aiMeta: res.aiMeta || null
        });
        emit();
    }

    return {
        proposals,
        skippedItems,
        processed,
        total,
        changed,
        unchanged,
        skipped,
        stopped
    };
}
