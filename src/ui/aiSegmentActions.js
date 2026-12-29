// src/ui/aiSegmentActions.js
// Per-segment local AI actions: Translate, Another version, Shorten/Refine (plain-text stream),
// and Voice AI-Edit.

import { t } from '../core/i18n.js';
import { getState } from '../core/state.js';
import { getDb } from '../core/db.js';
import { getDefaultLangPair } from '../core/langDefaults.js';
import {
    getAiCredentials,
    getAiModel,
    getAiProvider,
    isAiReady
} from '../core/aiSettings.js';
import { sendChat, getProvider, resolveProviderClass } from '../core/ai/providers/registry.js';
import { buildContextPack } from '../core/ai/contextPack.js';
import {
    buildTranslationPrompt,
    buildRewritePrompt,
    buildVoiceEditPrompt
} from '../core/ai/promptBuilder.js';
import {
    tryApplyDeterministicVoiceReplace,
    formatVoiceInstructionForPrompt,
    validateVoicePostEditOutput
} from '../core/ai/voiceEditGuards.js';
import {
    validateAiCandidate,
    isRetryableAiValidationIssues,
    buildValidationRetryHint
} from '../core/ai/aiValidate.js';
import { formatStreamingPreview } from '../core/ai/streamingPreview.js';
import { getInstructionPreset } from '../core/ai/instructionPresets.js';
import {
    createAiRunId,
    hashForAiMeta,
    summarizeContextPack
} from '../core/ai/segmentTranslate.js';
import { isCurrentAiJobLocked } from '../core/ai/aiJobLockStore.js';
import { getEditorTagProfile } from '../core/inlineTokens.js';
import { extractAiSegmentMeta } from '../core/contextLabel.js';
import { fetchAllTmEntries, rankTmMatches } from '../core/tmStore.js';
import { buildSegmentNeighbors, buildAiNeighborContext, evaluateTmContextMatch } from '../core/tmContext.js';
import {
    fetchAllGlossaryEntries,
    findTermsInSource,
    filterGlossaryEntriesByLangPair
} from '../core/glossaryStore.js';
import {
    fetchProjectSegments,
    getEntryIndexForBlockId,
    getProjectAiPreferences,
    updateSegmentTarget,
    writeTargetToDocumentBlocks
} from '../core/projectStore.js';
import { insertIntoActiveSegment, getActiveSegmentTarget } from './segmentInsert.js';
import { showAiInlineError } from './inlineNotice.js';

/** Initial attempt + soft retries when tags/placeholders fail validation. */
const MAX_TRANSLATE_ATTEMPTS = 3;
const SOFT_RETRY_BASE_MS = 600;
const SOFT_RETRY_MAX_MS = 2000;

/**
 * @typedef {object} AiCandidateCard
 * @property {string} text
 * @property {boolean} ok
 * @property {import('../core/ai/aiValidate.js').AiValidateIssue[]} issues
 */

/**
 * @typedef {object} SegmentAiRunResult
 * @property {boolean} ok
 * @property {string} [errorKey]
 * @property {string} [errorDetail]
 * @property {AiCandidateCard[]} candidates
 * @property {import('../core/ai/contextPack.js').ContextPack|null} pack
 * @property {ReturnType<typeof summarizeContextPack>|null} summary
 * @property {object|null} aiMeta
 */

/**
 * Loads TM / glossary / neighbor context and builds a compact pack for the segment.
 * @param {{ source: string, blockId: number, sentenceIndex: number, prefs?: import('../core/ai/aiProvenance.js').AiProjectPreferences }} input
 */
export async function gatherSegmentAiContext(input) {
    const projectId = getState('currentProjectId');
    const project = projectId ? await getDb().projects.get(projectId) : null;
    const defaults = getDefaultLangPair();
    const sourceLang = project?.sourceLang || defaults.sourceLang;
    const targetLang = project?.targetLang || defaults.targetLang;
    const prefs = input.prefs || (await getProjectAiPreferences(projectId));
    const profile = getEditorTagProfile();
    const source = String(input.source ?? '');

    const [tmEntries, glossaryEntries, segments] = await Promise.all([
        fetchAllTmEntries(),
        fetchAllGlossaryEntries(),
        projectId ? fetchProjectSegments(projectId) : Promise.resolve([])
    ]);

    const liveBlocks = getState('documentBlocks');
    const blocks = Array.isArray(liveBlocks) && liveBlocks.length
        ? liveBlocks
        : project?.documentBlocks;

    const neighborsCtx = buildSegmentNeighbors(segments, input.blockId, input.sentenceIndex, blocks);
    const neighbors = buildAiNeighborContext(segments, input.blockId, input.sentenceIndex, 2);

    const tmMatches = rankTmMatches(
        tmEntries,
        source,
        { sourceLang, targetLang },
        { tagProfile: profile, context: neighborsCtx }
    )
        .filter((m) => !evaluateTmContextMatch(m, neighborsCtx, m.score).caution)
        .slice(0, 2)
        .map((m) => ({
            id: m.id,
            source: m.source,
            target: m.target,
            score: m.score
        }));

    const glossaryFiltered = filterGlossaryEntriesByLangPair(glossaryEntries, {
        sourceLang,
        targetLang
    });
    const { found } = findTermsInSource(glossaryFiltered, source, { sourceLang });
    const glossaryHits = found.map((entry) => ({
        term: entry.term,
        target: entry.target || '',
        definition: entry.definition || '',
        notes: entry.notes || ''
    }));

    const preset = getInstructionPreset(prefs.stylePreset);
    const presetInstruction = preset ? t(preset.instructionKey) : '';
    const liveNotes = readLiveProjectNotes();
    const projectInstructions = liveNotes != null ? liveNotes : prefs.projectInstructions || '';

    const entryIndex = Array.isArray(blocks) ? getEntryIndexForBlockId(blocks, input.blockId) : -1;
    const block = entryIndex >= 0 ? blocks[entryIndex] : null;
    const seg = segments.find(
        (s) => s.blockId === input.blockId && s.sentenceIndex === input.sentenceIndex
    );
    const segmentMeta = extractAiSegmentMeta(block, seg?.contextLabel || '');

    const pack = buildContextPack({
        source,
        segmentId: `${input.blockId}:${input.sentenceIndex}`,
        segmentMeta,
        neighbors,
        tmMatches,
        glossaryHits,
        projectInstructions,
        presetInstruction
    });

    return {
        pack,
        summary: summarizeContextPack(pack),
        sourceLang,
        targetLang,
        prefs: { ...prefs, projectInstructions },
        profile
    };
}

function readLiveProjectNotes() {
    if (typeof document === 'undefined') return null;
    const field = document.getElementById('ai-project-instructions');
    return field instanceof HTMLTextAreaElement ? field.value : null;
}

/**
 * Strips accidental outer code fences or wrapping quotes from plain-text completions.
 * @param {string} text
 * @returns {string}
 */
function stripOuterWrapper(text) {
    return String(text || '')
        .trim()
        .replace(/^```[\w-]*\s*\n?([\s\S]*?)\n?```$/u, '$1')
        .replace(/^["“«]([\s\S]*?)["”»]$/u, '$1')
        .trim();
}

/**
 * Runs single-segment Translate or "Another version" with live streaming preview
 * and soft-retries when tags/placeholders fail validation.
 * @param {{
 *   source: string,
 *   blockId: number,
 *   sentenceIndex: number,
 *   variantOf?: string,
 *   avoidDrafts?: string[],
 *   temperature?: number,
 *   signal?: AbortSignal,
 *   onStreamPreview?: (displayText: string) => void,
 *   onSoftRetry?: (info: { attempt: number, maxAttempts: number }) => void
 * }} options
 * @returns {Promise<SegmentAiRunResult>}
 */
export async function runSegmentAi(options) {
    if (!isAiReady()) {
        return failResult('ai_error_not_connected');
    }
    if (isCurrentAiJobLocked()) {
        return failResult('ai_error_job_locked');
    }

    const source = String(options.source ?? '').trim();
    if (!source) {
        return failResult('ai_error_no_segment');
    }

    const gathered = await gatherSegmentAiContext({
        source,
        blockId: options.blockId,
        sentenceIndex: options.sentenceIndex
    });

    const variantOf = String(options.variantOf || '').trim();
    const normDraft = (s) => String(s || '').trim().replace(/\s+/g, ' ').toLowerCase();
    const priorNorms = new Set(
        [variantOf, ...(Array.isArray(options.avoidDrafts) ? options.avoidDrafts : [])]
            .map(normDraft)
            .filter(Boolean)
    );
    const providerId = getAiProvider();
    const provider = getProvider(providerId);
    const creds = getAiCredentials(providerId);
    const runId = createAiRunId();
    const instructionHash = hashForAiMeta(
        `${gathered.prefs.stylePreset || ''}\n${gathered.prefs.projectInstructions || ''}`
    );

    const aiMetaBase = {
        runId,
        origin: variantOf ? 'variant' : 'translate',
        provider: providerId,
        model: getAiModel(providerId) || provider?.defaultModel || '',
        providerClass: resolveProviderClass(providerId),
        generatedAt: Date.now(),
        sourceHash: hashForAiMeta(source),
        instructionHash
    };

    const temperature = Number.isFinite(options.temperature)
        ? Number(options.temperature)
        : (variantOf ? 0.5 : 0.2);

    /** @type {AiCandidateCard[]} */
    let candidates = [];
    let lastRetryHint = '';
    /** @type {'auto'|'literal'} */
    let attemptTagStyle = 'auto';

    for (let attempt = 1; attempt <= MAX_TRANSLATE_ATTEMPTS; attempt++) {
        const promptForAttempt = buildTranslationPrompt({
            pack: gathered.pack,
            sourceLang: gathered.sourceLang,
            targetLang: gathered.targetLang,
            model: creds.model,
            profile: gathered.profile,
            variantOf: variantOf || undefined,
            avoidDrafts: Array.isArray(options.avoidDrafts) ? options.avoidDrafts : undefined,
            retryHint: lastRetryHint,
            tagStyle: attemptTagStyle
        });

        let responseText = '';
        const attemptTemp = attempt === 1 ? temperature : Math.min(0.65, temperature + (attempt - 1) * 0.1);
        try {
            const response = await sendChat(providerId, creds, {
                messages: promptForAttempt.messages,
                model: creds.model,
                temperature: attemptTemp,
                signal: options.signal,
                onChunk: typeof options.onStreamPreview === 'function'
                    ? (_delta, accumulated) => {
                          options.onStreamPreview(
                              formatStreamingPreview(accumulated, promptForAttempt.placeholderMap)
                          );
                      }
                    : undefined
            });
            responseText = String(response?.text ?? '');
        } catch (err) {
            return chatFailureResult(err, options.signal, gathered);
        }

        const validated = validateAiCandidate({
            source,
            candidate: responseText,
            placeholderMap: promptForAttempt.placeholderMap,
            profile: gathered.profile,
            projectInstructions: gathered.pack.projectInstructions
        });
        candidates = [
            {
                text: validated.text,
                ok: validated.ok,
                issues: validated.issues
            }
        ];

        if (validated.ok) {
            const isRepeat = priorNorms.size > 0 && priorNorms.has(normDraft(validated.text));
            if (isRepeat && attempt < MAX_TRANSLATE_ATTEMPTS) {
                lastRetryHint = 'Your previous reply repeated an earlier draft verbatim. Write a genuinely different phrasing in TARGET_LANG.';
                try {
                    options.onSoftRetry?.({ attempt, maxAttempts: MAX_TRANSLATE_ATTEMPTS });
                } catch {
                    /* UI callback must not break the run */
                }
                const waitMs = Math.min(SOFT_RETRY_BASE_MS * attempt, SOFT_RETRY_MAX_MS);
                try {
                    await sleepMs(waitMs, options.signal);
                } catch {
                    return {
                        ...failResult('ai_error_aborted'),
                        pack: gathered.pack,
                        summary: gathered.summary
                    };
                }
                continue;
            }
            break;
        }
        if (!isRetryableAiValidationIssues(validated.issues)) break;
        if (attempt >= MAX_TRANSLATE_ATTEMPTS) break;

        const errorCodes = validated.issues.filter((i) => i.severity === 'error').map((i) => i.code);
        console.debug('[AlgoLoc AI] draft rejected', {
            attempt,
            tagStyle: promptForAttempt.tagStyle,
            codes: errorCodes
        });
        const hasTagFailure = errorCodes.some((c) =>
            ['placeholder', 'exact_tokens', 'tag_integrity', 'empty_tag_pair'].includes(c)
        );
        if (hasTagFailure && promptForAttempt.sourceTokens.length > 0) {
            attemptTagStyle = 'literal';
        }
        lastRetryHint = buildValidationRetryHint(
            attemptTagStyle === 'literal' ? null : promptForAttempt.placeholderMap,
            validated.issues,
            {
                sourceTokens: promptForAttempt.sourceTokens,
                tagStyle: attemptTagStyle === 'literal' ? 'literal' : promptForAttempt.tagStyle
            }
        );

        try {
            options.onSoftRetry?.({ attempt, maxAttempts: MAX_TRANSLATE_ATTEMPTS });
        } catch {
            /* UI callback must not break the run */
        }
        const waitMs = Math.min(SOFT_RETRY_BASE_MS * attempt, SOFT_RETRY_MAX_MS);
        try {
            await sleepMs(waitMs, options.signal);
        } catch {
            return {
                ...failResult('ai_error_aborted'),
                pack: gathered.pack,
                summary: gathered.summary
            };
        }
    }

    const anyOk = candidates.some((c) => c.ok);
    const warnings = candidates
        .flatMap((c) => c.issues)
        .filter((i) => i.severity === 'warning')
        .map((i) => i.code);

    return {
        ok: anyOk,
        errorKey: anyOk ? undefined : 'ai_error_validation_failed',
        candidates,
        pack: gathered.pack,
        summary: gathered.summary,
        aiMeta: {
            ...aiMetaBase,
            warnings: [...new Set(warnings)].slice(0, 10)
        }
    };
}

/**
 * Plain-text streaming rewrite for Shorten / Refine (no JSON wrapper).
 * Validates tags/placeholders with `aiValidate.js`.
 * @param {{
 *   source: string,
 *   blockId: number,
 *   sentenceIndex: number,
 *   currentTarget: string,
 *   userMessage: string,
 *   signal?: AbortSignal,
 *   onStreamPreview?: (displayText: string) => void
 * }} options
 */
export async function runSegmentRewrite(options) {
    if (!isAiReady()) return { ok: false, errorKey: 'ai_error_not_connected', text: '', issues: [], aiMeta: null };
    if (isCurrentAiJobLocked()) return { ok: false, errorKey: 'ai_error_job_locked', text: '', issues: [], aiMeta: null };

    const source = String(options.source ?? '').trim();
    const userMessage = String(options.userMessage ?? '').trim();
    if (!source) return { ok: false, errorKey: 'ai_error_no_segment', text: '', issues: [], aiMeta: null };
    if (!userMessage) return { ok: false, errorKey: 'ai_assist_empty_request', text: '', issues: [], aiMeta: null };

    const gathered = await gatherSegmentAiContext({
        source,
        blockId: options.blockId,
        sentenceIndex: options.sentenceIndex
    });

    const currentTarget = String(options.currentTarget ?? '');
    const providerId = getAiProvider();
    const provider = getProvider(providerId);
    const creds = getAiCredentials(providerId);
    const runId = createAiRunId();
    const aiMeta = {
        runId,
        origin: 'rewrite',
        provider: providerId,
        model: getAiModel(providerId) || provider?.defaultModel || '',
        providerClass: resolveProviderClass(providerId),
        generatedAt: Date.now(),
        sourceHash: hashForAiMeta(source),
        instructionHash: hashForAiMeta(userMessage)
    };

    /** @type {'auto'|'literal'} */
    let rewriteTagStyle = 'auto';
    let rewriteRetryHint = '';
    let lastValidated = { ok: false, text: '', issues: [] };

    for (let attempt = 1; attempt <= 2; attempt++) {
        const built = buildRewritePrompt({
            pack: gathered.pack,
            sourceLang: gathered.sourceLang,
            targetLang: gathered.targetLang,
            model: creds.model,
            currentTarget,
            userMessage,
            profile: gathered.profile,
            retryHint: rewriteRetryHint,
            tagStyle: rewriteTagStyle
        });

        let responseText = '';
        try {
            const response = await sendChat(providerId, creds, {
                messages: built.messages,
                model: creds.model,
                temperature: attempt === 1 ? 0.25 : 0.4,
                signal: options.signal,
                onChunk: typeof options.onStreamPreview === 'function'
                    ? (_delta, accumulated) => {
                          options.onStreamPreview(
                              formatStreamingPreview(accumulated, built.placeholderMap)
                          );
                      }
                    : undefined
            });
            responseText = String(response?.text ?? '').trim();
        } catch (err) {
            if (isAbortLike(err, options.signal)) {
                return { ok: false, errorKey: 'ai_error_aborted', text: '', issues: [], aiMeta };
            }
            return { ok: false, errorKey: mapChatErrorKey(err), text: '', issues: [], aiMeta };
        }

        if (!responseText) {
            return { ok: false, errorKey: 'ai_assist_empty_reply', text: '', issues: [], aiMeta };
        }

        const validated = validatePlainOrMasked(
            source,
            responseText,
            built.placeholderMap,
            gathered.profile,
            gathered.pack.projectInstructions
        );
        lastValidated = validated;
        if (validated.ok) {
            return {
                ok: true,
                text: validated.text,
                issues: validated.issues,
                summary: gathered.summary,
                aiMeta
            };
        }

        const errorCodes = validated.issues.filter((i) => i.severity === 'error').map((i) => i.code);
        console.debug('[AlgoLoc AI] rewrite rejected', {
            attempt,
            tagStyle: built.tagStyle,
            codes: errorCodes
        });
        if (attempt >= 2 || !isRetryableAiValidationIssues(validated.issues)) break;
        const hasTagFailure = errorCodes.some((c) =>
            ['placeholder', 'exact_tokens', 'tag_integrity', 'empty_tag_pair'].includes(c)
        );
        if (hasTagFailure && built.sourceTokens.length > 0) {
            rewriteTagStyle = 'literal';
        }
        rewriteRetryHint = buildValidationRetryHint(
            rewriteTagStyle === 'literal' ? null : built.placeholderMap,
            validated.issues,
            {
                sourceTokens: built.sourceTokens,
                tagStyle: rewriteTagStyle === 'literal' ? 'literal' : built.tagStyle
            }
        );
    }

    return {
        ok: false,
        errorKey: 'ai_error_validation_failed',
        text: lastValidated.text,
        issues: lastValidated.issues,
        aiMeta
    };
}

/**
 * Applies spoken post-edits or dictation cleanup to one segment using the connected local AI.
 * @param {{
 *   source: string,
 *   blockId: number,
 *   sentenceIndex: number,
 *   currentTarget?: string,
 *   spokenText: string,
 *   signal?: AbortSignal
 * }} options
 */
export async function runSegmentVoiceEdit(options) {
    const emptyFail = (errorKey) => ({ ok: false, text: '', issues: [], errorKey, aiMeta: null });

    if (!isAiReady()) return emptyFail('ai_error_not_connected');
    if (isCurrentAiJobLocked()) return emptyFail('ai_error_job_locked');

    const source = String(options.source ?? '').trim();
    const spokenText = String(options.spokenText ?? '').trim();
    if (!source) return emptyFail('ai_error_no_segment');
    if (!spokenText) return emptyFail('voice_toast_nothing_heard');

    const gathered = await gatherSegmentAiContext({
        source,
        blockId: options.blockId,
        sentenceIndex: options.sentenceIndex
    });

    const currentTarget =
        options.currentTarget != null
            ? String(options.currentTarget)
            : getActiveSegmentTarget()?.row?.dataset?.targetPlain || '';

    const providerId = getAiProvider();
    const provider = getProvider(providerId);
    const creds = getAiCredentials(providerId);
    const runId = createAiRunId();
    const instructionHash = hashForAiMeta(
        `${gathered.prefs.stylePreset || ''}\n${gathered.prefs.projectInstructions || ''}\n${spokenText}`
    );

    const aiMeta = {
        runId,
        origin: 'voice_edit',
        provider: providerId,
        model: getAiModel(providerId) || provider?.defaultModel || '',
        providerClass: resolveProviderClass(providerId),
        generatedAt: Date.now(),
        sourceHash: hashForAiMeta(source),
        instructionHash
    };

    const maxAttempts = 2;
    const VOICE_EDIT_TEMPERATURES = [0.1, 0.35];
    let lastRetryHint = '';
    /** @type {{ text: string, ok: boolean, issues: import('../core/ai/aiValidate.js').AiValidateIssue[] }} */
    let lastValidated = { text: '', ok: false, issues: [] };

    if (currentTarget.trim()) {
        const deterministic = tryApplyDeterministicVoiceReplace(
            currentTarget,
            spokenText,
            gathered.profile
        );
        if (deterministic?.text?.trim()) {
            return {
                ok: true,
                text: deterministic.text,
                issues: [],
                aiMeta,
                voiceKind: 'post_edit'
            };
        }
    }

    const promptSpokenText = currentTarget.trim()
        ? formatVoiceInstructionForPrompt(currentTarget, spokenText)
        : spokenText;

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        const built = buildVoiceEditPrompt({
            pack: gathered.pack,
            sourceLang: gathered.sourceLang,
            targetLang: gathered.targetLang,
            model: creds.model,
            currentTarget,
            spokenText: promptSpokenText,
            profile: gathered.profile,
            retryHint: lastRetryHint
        });

        const temperature = VOICE_EDIT_TEMPERATURES[Math.min(attempt - 1, VOICE_EDIT_TEMPERATURES.length - 1)];

        let responseText = '';
        try {
            const response = await sendChatWithRetry(providerId, creds, {
                messages: built.messages,
                model: creds.model,
                temperature,
                signal: options.signal
            });
            responseText = String(response?.text ?? '').trim();
        } catch (err) {
            if (isAbortLike(err, options.signal)) {
                return { ok: false, text: '', issues: [], errorKey: 'ai_error_aborted', aiMeta, voiceKind: built.voiceKind };
            }
            return { ok: false, text: '', issues: [], errorKey: mapChatErrorKey(err), aiMeta, voiceKind: built.voiceKind };
        }

        if (!responseText) {
            return { ok: false, text: '', issues: [], errorKey: 'voice_toast_nothing_heard', aiMeta, voiceKind: built.voiceKind };
        }

        if (built.voiceKind === 'clean_dictation') {
            const cleaned = stripOuterWrapper(responseText);
            if (!cleaned) {
                return { ok: false, text: '', issues: [], errorKey: 'voice_toast_nothing_heard', aiMeta, voiceKind: 'clean_dictation' };
            }
            return { ok: true, text: cleaned, issues: [], aiMeta, voiceKind: 'clean_dictation' };
        }

        const validated = validatePlainOrMasked(
            currentTarget,
            responseText,
            built.placeholderMap,
            gathered.profile,
            gathered.pack.projectInstructions
        );
        lastValidated = validated;

        const guard = validateVoicePostEditOutput({
            currentTarget,
            spokenText,
            candidateText: validated.text
        });

        if (!guard.ok) {
            if (attempt >= maxAttempts) {
                return { ok: false, text: '', issues: [], errorKey: 'voice_error_ai_failed', aiMeta, voiceKind: 'post_edit' };
            }
            lastRetryHint = guard.retryHint;
            continue;
        }

        if (validated.ok && validated.text.trim()) {
            return { ok: true, text: validated.text, issues: validated.issues, aiMeta, voiceKind: 'post_edit' };
        }

        if (!isRetryableAiValidationIssues(validated.issues) || attempt >= maxAttempts) {
            break;
        }
        lastRetryHint = buildValidationRetryHint(built.placeholderMap, validated.issues);
    }

    return {
        ok: false,
        text: lastValidated.text,
        issues: lastValidated.issues,
        errorKey: lastValidated.issues.length ? 'ai_error_validation_failed' : 'voice_error_ai_failed',
        aiMeta,
        voiceKind: currentTarget.trim() ? 'post_edit' : 'clean_dictation'
    };
}

async function sendChatWithRetry(providerId, creds, request) {
    try {
        return await sendChat(providerId, creds, request);
    } catch (err) {
        if (isAbortLike(err, request.signal) || !isRetryableReachabilityError(err)) {
            throw err;
        }
        await sleepMs(400, request.signal);
        return sendChat(providerId, creds, request);
    }
}

function isAbortLike(err, signal) {
    if (signal?.aborted) return true;
    if (err && typeof err === 'object' && 'name' in err && err.name === 'AbortError') return true;
    return false;
}

function isRetryableReachabilityError(err) {
    const code = err && typeof err === 'object' && 'code' in err ? String(err.code) : '';
    return code === 'cors' || code === 'network' || code === 'server';
}

function mapChatErrorKey(err) {
    const code = err && typeof err === 'object' && 'code' in err ? String(err.code) : '';
    if (code === 'quota') return 'ai_webgpu_error_quota';
    if (code === 'device_lost') return 'ai_webgpu_error_device_lost';
    if (code === 'cors' || code === 'network') return 'ai_error_unreachable';
    if (code === 'model') return 'ai_error_model';
    return 'ai_error_provider_failed';
}

function chatFailureResult(err, signal, gathered) {
    if (isAbortLike(err, signal)) {
        return {
            ...failResult('ai_error_aborted'),
            pack: gathered.pack,
            summary: gathered.summary
        };
    }
    return {
        ...failResult(mapChatErrorKey(err)),
        pack: gathered.pack,
        summary: gathered.summary
    };
}

function sleepMs(ms, signal) {
    return new Promise((resolve, reject) => {
        if (signal?.aborted) {
            reject(new DOMException('Aborted', 'AbortError'));
            return;
        }
        const timer = setTimeout(() => {
            signal?.removeEventListener('abort', onAbort);
            resolve();
        }, ms);
        const onAbort = () => {
            clearTimeout(timer);
            reject(new DOMException('Aborted', 'AbortError'));
        };
        signal?.addEventListener('abort', onAbort, { once: true });
    });
}

/**
 * Applies a validated AI draft into the active segment as an unvalidated draft.
 * @param {string} text
 * @param {object|null} [aiMeta]
 * @returns {Promise<boolean>}
 */
export async function applyAiCandidateToActiveSegment(text, aiMeta = null) {
    if (!text || isCurrentAiJobLocked()) return false;

    const active = getActiveSegmentTarget();
    if (!active) {
        showAiInlineError(t('ai_error_no_segment'));
        return false;
    }

    const priorTarget = active.row.dataset.targetPlain || '';
    const metaWithTargets = {
        ...(aiMeta || {}),
        generatedTarget: text,
        priorTarget,
        userEdited: false
    };

    return insertIntoActiveSegment(text, {
        mode: 'replace',
        aiDraft: true,
        aiMeta: metaWithTargets,
        forceUnvalidated: true
    });
}

function failResult(errorKey, errorDetail) {
    return {
        ok: false,
        errorKey,
        errorDetail,
        candidates: [],
        pack: null,
        summary: null,
        aiMeta: null
    };
}

function validatePlainOrMasked(source, candidate, placeholderMap, profile, projectInstructions = '') {
    if (placeholderMap?.size && /\u27E6LVTAG\d+\u27E7/.test(candidate)) {
        return validateAiCandidate({ source, candidate, placeholderMap, profile, projectInstructions });
    }
    return validateAiCandidate({ source, candidate, profile, projectInstructions });
}

export { updateSegmentTarget, writeTargetToDocumentBlocks };
