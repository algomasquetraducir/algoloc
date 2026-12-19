// Per-segment AI Translate / Alternatives — gather context, call provider, validate.

import { t } from '../core/i18n.js';
import { getState } from '../core/state.js';
import { getDb } from '../core/db.js';
import { getDefaultLangPair } from '../core/langDefaults.js';
import {
    getAiCredentials,
    getAiModel,
    getAiProvider,
    getAiBaseUrl,
    isAiReady
} from '../core/aiSettings.js';
import { sendChat, getProvider, resolveProviderClass } from '../core/ai/providers/registry.js';
import { buildContextPack } from '../core/ai/contextPack.js';
import { buildTranslationPrompt, buildAssistPrompt, buildVoiceEditPrompt } from '../core/ai/promptBuilder.js';
import { validateAiCandidate, isRetryableAiValidationIssues, buildValidationRetryHint } from '../core/ai/aiValidate.js';
import { restoreInlineTokensLoose } from '../core/ai/placeholders.js';
import { getInstructionPreset } from '../core/ai/instructionPresets.js';
import {
    createAiRunId,
    hashForAiMeta,
    parseModelAlternatives,
    parseAssistResponse,
    summarizeContextPack
} from '../core/ai/segmentTranslate.js';
import { isCurrentAiJobLocked } from '../core/ai/aiJobLockStore.js';
import { getEditorTagProfile } from '../core/inlineTokens.js';
import { fetchAllTmEntries, rankTmMatches } from '../core/tmStore.js';
import { buildSegmentNeighbors } from '../core/tmContext.js';
import {
    fetchAllGlossaryEntries,
    findTermsInSource,
    filterGlossaryEntriesByLangPair
} from '../core/glossaryStore.js';
import {
    fetchProjectSegments,
    getProjectAiPreferences,
    updateSegmentTarget,
    writeTargetToDocumentBlocks
} from '../core/projectStore.js';
import { insertIntoActiveSegment, getActiveSegmentTarget } from './segmentInsert.js';
import { showAiInlineError } from './inlineNotice.js';

/** Initial attempt + soft retries when tags/placeholders fail validation. */
const MAX_TRANSLATE_ATTEMPTS = 3;
const SOFT_RETRY_BASE_MS = 800;
const SOFT_RETRY_MAX_MS = 2500;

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
 * Loads TM / glossary / neighbor context and builds a budgeted pack for the segment.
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

    const neighborsCtx = buildSegmentNeighbors(segments, input.blockId, input.sentenceIndex);
    /** @type {import('../core/ai/contextPack.js').ContextNeighbor[]} */
    const neighbors = [];
    if (neighborsCtx.prevSource) {
        neighbors.push({ role: 'prev', source: neighborsCtx.prevSource });
    }
    if (neighborsCtx.nextSource) {
        neighbors.push({ role: 'next', source: neighborsCtx.nextSource });
    }

    const tmMatches = rankTmMatches(
        tmEntries,
        source,
        { sourceLang, targetLang },
        {
            tagProfile: profile,
            context: neighborsCtx
        }
    )
        .slice(0, 5)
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
        target: entry.target || ''
    }));

    const preset = getInstructionPreset(prefs.stylePreset);
    const presetInstruction = preset ? t(preset.instructionKey) : '';
    const liveNotes = readLiveProjectNotes();
    const projectInstructions = liveNotes != null ? liveNotes : prefs.projectInstructions || '';

    const pack = buildContextPack({
        source,
        segmentId: `${input.blockId}:${input.sentenceIndex}`,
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
        profile,
        requireGlossaryTerms: Boolean(prefs.requireGlossaryTerms)
    };
}

/**
 * Unsaved notes in the AI panel beat the last Dexie write (focusout may not have fired).
 * @returns {string|null}
 */
function readLiveProjectNotes() {
    if (typeof document === 'undefined') return null;
    const field = document.getElementById('ai-project-instructions');
    return field instanceof HTMLTextAreaElement ? field.value : null;
}

/**
 * Runs Translate or Alternatives for one segment. Does not write the target.
 * Translate mode soft-retries when validation fails on retryable tag/quality issues.
 * @param {{
 *   mode: 'translate'|'alternatives',
 *   source: string,
 *   blockId: number,
 *   sentenceIndex: number,
 *   signal?: AbortSignal,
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

    const mode = options.mode === 'alternatives' ? 'alternatives' : 'translate';
    const built = buildTranslationPrompt({
        pack: gathered.pack,
        sourceLang: gathered.sourceLang,
        targetLang: gathered.targetLang,
        mode,
        alternativesCount: 3,
        profile: gathered.profile,
        requireGlossaryTerms: gathered.requireGlossaryTerms
    });

    const providerId = getAiProvider();
    const provider = getProvider(providerId);
    const creds = getAiCredentials(providerId);
    const runId = createAiRunId();
    const instructionHash = hashForAiMeta(
        `${gathered.prefs.stylePreset || ''}\n${gathered.prefs.projectInstructions || ''}`
    );

    /** @type {object} */
    const aiMetaBase = {
        runId,
        origin: mode,
        provider: providerId,
        model: getAiModel() || provider?.defaultModel || '',
        providerClass: resolveProviderClass(providerId, getAiBaseUrl()),
        generatedAt: Date.now(),
        sourceHash: hashForAiMeta(source),
        instructionHash
    };

    /** @type {AiCandidateCard[]} */
    let candidates = [];

    if (mode === 'alternatives') {
        let responseText = '';
        try {
            const response = await sendChat(providerId, creds, {
                messages: built.messages,
                model: creds.model,
                temperature: 0.7,
                signal: options.signal
            });
            responseText = String(response?.text ?? '');
        } catch (err) {
            return chatFailureResult(err, options.signal, gathered);
        }

        const alts = parseModelAlternatives(responseText, 3);
        if (!alts.length) {
            return {
                ...failResult('ai_error_bad_alternatives'),
                pack: gathered.pack,
                summary: gathered.summary,
                aiMeta: aiMetaBase
            };
        }
        for (const alt of alts) {
            const validated = validatePlainOrMasked(source, alt, built.placeholderMap, gathered.profile);
            candidates.push({
                text: validated.text,
                ok: validated.ok,
                issues: validated.issues
            });
        }
    } else {
        let lastRetryHint = '';
        for (let attempt = 1; attempt <= MAX_TRANSLATE_ATTEMPTS; attempt++) {
            const promptForAttempt =
                attempt === 1 || !lastRetryHint
                    ? built
                    : buildTranslationPrompt({
                          pack: gathered.pack,
                          sourceLang: gathered.sourceLang,
                          targetLang: gathered.targetLang,
                          mode,
                          alternativesCount: 3,
                          profile: gathered.profile,
                          requireGlossaryTerms: gathered.requireGlossaryTerms,
                          retryHint: lastRetryHint
                      });
            let responseText = '';
            try {
                const response = await sendChat(providerId, creds, {
                    messages: promptForAttempt.messages,
                    model: creds.model,
                    temperature: 0.2,
                    signal: options.signal
                });
                responseText = String(response?.text ?? '');
            } catch (err) {
                return chatFailureResult(err, options.signal, gathered);
            }

            const validated = validateAiCandidate({
                source,
                candidate: responseText,
                placeholderMap: promptForAttempt.placeholderMap,
                profile: gathered.profile
            });
            candidates = [
                {
                    text: validated.text,
                    ok: validated.ok,
                    issues: validated.issues
                }
            ];

            if (validated.ok) break;
            if (!isRetryableAiValidationIssues(validated.issues)) break;
            if (attempt >= MAX_TRANSLATE_ATTEMPTS) break;

            lastRetryHint = buildValidationRetryHint(promptForAttempt.placeholderMap, validated.issues);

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
 * @typedef {object} AssistReply
 * @property {'answer'|'rewrite'} kind
 * @property {string} text
 * @property {boolean} [ok]
 * @property {import('../core/ai/aiValidate.js').AiValidateIssue[]} [issues]
 */

/**
 * @typedef {object} SegmentAssistResult
 * @property {boolean} ok
 * @property {string} [errorKey]
 * @property {string} [errorDetail]
 * @property {AssistReply|null} reply
 * @property {import('../core/ai/contextPack.js').ContextPack|null} pack
 * @property {ReturnType<typeof summarizeContextPack>|null} summary
 * @property {object|null} aiMeta
 */

/**
 * Runs one Assist turn for the focused segment (question or rewrite).
 * Does not write the target; Apply does for rewrites.
 * @param {{
 *   source: string,
 *   blockId: number,
 *   sentenceIndex: number,
 *   userMessage: string,
 *   currentTarget?: string,
 *   history?: Array<{ role: 'user'|'assistant', content: string }>,
 *   signal?: AbortSignal,
 *   expectRewrite?: boolean
 * }} options
 * @returns {Promise<SegmentAssistResult>}
 */
export async function runSegmentAssist(options) {
    if (!isAiReady()) {
        return assistFail('ai_error_not_connected');
    }
    if (isCurrentAiJobLocked()) {
        return assistFail('ai_error_job_locked');
    }

    const source = String(options.source ?? '').trim();
    const userMessage = String(options.userMessage ?? '').trim();
    if (!source) return assistFail('ai_error_no_segment');
    if (!userMessage) return assistFail('ai_assist_empty_request');

    const gathered = await gatherSegmentAiContext({
        source,
        blockId: options.blockId,
        sentenceIndex: options.sentenceIndex
    });

    const currentTarget =
        options.currentTarget != null
            ? String(options.currentTarget)
            : getActiveSegmentTarget()?.row?.dataset?.targetPlain || '';

    const built = buildAssistPrompt({
        pack: gathered.pack,
        sourceLang: gathered.sourceLang,
        targetLang: gathered.targetLang,
        currentTarget,
        userMessage,
        history: options.history || [],
        profile: gathered.profile
    });

    const providerId = getAiProvider();
    const provider = getProvider(providerId);
    const creds = getAiCredentials(providerId);
    const runId = createAiRunId();
    const instructionHash = hashForAiMeta(
        `${gathered.prefs.stylePreset || ''}\n${gathered.prefs.projectInstructions || ''}\n${userMessage}`
    );

    /** @type {object} */
    const aiMetaBase = {
        runId,
        origin: 'assist',
        provider: providerId,
        model: getAiModel() || provider?.defaultModel || '',
        providerClass: resolveProviderClass(providerId, getAiBaseUrl()),
        generatedAt: Date.now(),
        sourceHash: hashForAiMeta(source),
        instructionHash
    };

    let responseText = '';
    try {
        const response = await sendChatWithRetry(providerId, creds, {
            messages: built.messages,
            model: creds.model,
            temperature: 0.3,
            signal: options.signal
        });
        responseText = String(response?.text ?? '');
    } catch (err) {
        return {
            ...assistChatFailure(err, options.signal),
            pack: gathered.pack,
            summary: gathered.summary
        };
    }

    const parsed = parseAssistResponse(responseText);
    if (!parsed.text) {
        return {
            ...assistFail('ai_assist_empty_reply'),
            pack: gathered.pack,
            summary: gathered.summary,
            aiMeta: aiMetaBase
        };
    }

    /** @type {AssistReply} */
    let reply = { kind: parsed.kind, text: parsed.text, ok: true, issues: [] };
    if (options.expectRewrite && reply.kind !== 'rewrite') {
        reply = { ...reply, kind: 'rewrite' };
    }

    if (reply.kind !== 'rewrite' && built.placeholderMap?.size) {
        reply = {
            ...reply,
            text: restoreInlineTokensLoose(reply.text, built.placeholderMap)
        };
    }

    if (reply.kind === 'rewrite') {
        const validated = validatePlainOrMasked(
            source,
            parsed.text,
            built.placeholderMap,
            gathered.profile
        );
        reply = {
            kind: 'rewrite',
            text: validated.text,
            ok: validated.ok,
            issues: validated.issues
        };
        if (!validated.ok) {
            return {
                ok: false,
                errorKey: 'ai_error_validation_failed',
                reply,
                pack: gathered.pack,
                summary: gathered.summary,
                aiMeta: aiMetaBase
            };
        }
    }

    return {
        ok: true,
        reply,
        pack: gathered.pack,
        summary: gathered.summary,
        aiMeta: aiMetaBase
    };
}

/**
 * Applies spoken post-edits or dictation cleanup to one segment using the connected AI.
 * Does not write the target to the DOM; caller inserts the returned validated text.
 * @param {{
 *   source: string,
 *   blockId: number,
 *   sentenceIndex: number,
 *   currentTarget?: string,
 *   spokenText: string,
 *   signal?: AbortSignal
 * }} options
 * @returns {Promise<{
 *   ok: boolean,
 *   text: string,
 *   issues: import('../core/ai/aiValidate.js').AiValidateIssue[],
 *   errorKey?: string,
 *   aiMeta: object|null,
 *   voiceKind?: 'post_edit'|'clean_dictation'
 * }>}
 */
export async function runSegmentVoiceEdit(options) {
    const emptyFail = (errorKey) => ({ ok: false, text: '', issues: [], errorKey, aiMeta: null });

    if (!isAiReady()) {
        return emptyFail('ai_error_not_connected');
    }
    if (isCurrentAiJobLocked()) {
        return emptyFail('ai_error_job_locked');
    }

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
        model: getAiModel() || provider?.defaultModel || '',
        providerClass: resolveProviderClass(providerId, getAiBaseUrl()),
        generatedAt: Date.now(),
        sourceHash: hashForAiMeta(source),
        instructionHash
    };

    const maxAttempts = 2;
    let lastRetryHint = '';
    /** @type {{ text: string, ok: boolean, issues: import('../core/ai/aiValidate.js').AiValidateIssue[] }} */
    let lastValidated = { text: '', ok: false, issues: [] };

    const normalizeEcho = (text) => String(text || '')
        .trim()
        .toLowerCase()
        .replace(/[.!?。！？]+$/u, '')
        .replace(/\s+/g, ' ');

    const stripOuterWrapper = (text) => String(text || '')
        .trim()
        .replace(/^```[\w-]*\s*\n?([\s\S]*?)\n?```$/u, '$1')
        .replace(/^["“«]([\s\S]*?)["”»]$/u, '$1')
        .trim();

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        const built = buildVoiceEditPrompt({
            pack: gathered.pack,
            sourceLang: gathered.sourceLang,
            targetLang: gathered.targetLang,
            currentTarget,
            spokenText,
            profile: gathered.profile,
            retryHint: lastRetryHint
        });

        let responseText = '';
        try {
            const response = await sendChatWithRetry(providerId, creds, {
                messages: built.messages,
                model: creds.model,
                temperature: 0.1,
                signal: options.signal
            });
            responseText = String(response?.text ?? '').trim();
        } catch (err) {
            const failure = assistChatFailure(err, options.signal);
            return {
                ok: false,
                text: '',
                issues: [],
                errorKey: failure.errorKey || 'voice_error_ai_failed',
                aiMeta,
                voiceKind: built.voiceKind
            };
        }

        if (!responseText) {
            return {
                ok: false,
                text: '',
                issues: [],
                errorKey: 'voice_toast_nothing_heard',
                aiMeta,
                voiceKind: built.voiceKind
            };
        }

        if (built.voiceKind === 'clean_dictation') {
            const cleaned = stripOuterWrapper(responseText);
            if (!cleaned) {
                return {
                    ok: false,
                    text: '',
                    issues: [],
                    errorKey: 'voice_toast_nothing_heard',
                    aiMeta,
                    voiceKind: 'clean_dictation'
                };
            }
            return {
                ok: true,
                text: cleaned,
                issues: [],
                aiMeta,
                voiceKind: 'clean_dictation'
            };
        }

        const validated = validatePlainOrMasked(
            currentTarget,
            responseText,
            built.placeholderMap,
            gathered.profile
        );
        lastValidated = validated;

        const echoedInstruction = currentTarget.trim().length >= 20
            && normalizeEcho(validated.text) === normalizeEcho(spokenText);

        if (echoedInstruction) {
            if (attempt >= maxAttempts) {
                return {
                    ok: false,
                    text: '',
                    issues: [],
                    errorKey: 'voice_error_ai_failed',
                    aiMeta,
                    voiceKind: 'post_edit'
                };
            }
            lastRetryHint = 'You echoed INSTRUCTION verbatim instead of editing CURRENT_TARGET. Return the full updated CURRENT_TARGET with the edit applied.';
            continue;
        }

        if (validated.ok && validated.text.trim()) {
            return {
                ok: true,
                text: validated.text,
                issues: validated.issues,
                aiMeta,
                voiceKind: 'post_edit'
            };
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

/**
 * @param {string} errorKey
 * @param {string} [errorDetail]
 * @returns {SegmentAssistResult}
 */
function assistFail(errorKey, errorDetail) {
    return {
        ok: false,
        errorKey,
        errorDetail,
        reply: null,
        pack: null,
        summary: null,
        aiMeta: null
    };
}

/**
 * One retry on flaky browser/network failures (CORS-masked 4xx, dropped loopback).
 * @param {string} providerId
 * @param {import('../core/ai/providers/types.js').AiCredentials} creds
 * @param {import('../core/ai/providers/types.js').AiChatRequest} request
 */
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

/**
 * @param {unknown} err
 * @param {AbortSignal|undefined} signal
 */
function isAbortLike(err, signal) {
    if (signal?.aborted) return true;
    if (err && typeof err === 'object' && 'name' in err && err.name === 'AbortError') return true;
    return false;
}

/**
 * @param {unknown} err
 */
function isRetryableReachabilityError(err) {
    const code = err && typeof err === 'object' && 'code' in err ? String(err.code) : '';
    return code === 'cors' || code === 'network' || code === 'server';
}

/**
 * Maps normalized AiError codes to clear, localized user-facing error keys.
 * @param {unknown} err
 * @returns {string}
 */
function mapChatErrorKey(err) {
    const code = err && typeof err === 'object' && 'code' in err ? String(err.code) : '';
    if (code === 'cors' || code === 'network') return 'ai_error_unreachable';
    if (code === 'billing') return 'ai_error_billing';
    if (code === 'rate_limit') return 'ai_error_rate_limit';
    if (code === 'auth') return 'ai_error_auth';
    if (code === 'model') return 'ai_error_model';
    return 'ai_error_provider_failed';
}

/**
 * @param {unknown} err
 * @param {AbortSignal|undefined} signal
 */
function assistChatFailure(err, signal) {
    if (isAbortLike(err, signal)) {
        return assistFail('ai_error_aborted');
    }
    return assistFail(mapChatErrorKey(err));
}

/**
 * @param {unknown} err
 * @param {AbortSignal|undefined} signal
 * @param {{ pack: *, summary: * }} gathered
 * @returns {SegmentAiRunResult}
 */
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

/**
 * @param {number} ms
 * @param {AbortSignal} [signal]
 * @returns {Promise<void>}
 */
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
 * Applies a validated AI candidate into the active segment as an unvalidated draft.
 * Overwrites a validated target without a confirm dialog (Apply is an explicit action).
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

    const applied = await insertIntoActiveSegment(text, {
        mode: 'replace',
        aiDraft: true,
        aiMeta: metaWithTargets,
        forceUnvalidated: true
    });

    return applied;
}

/**
 * @param {string} errorKey
 * @param {string} [errorDetail]
 * @returns {SegmentAiRunResult}
 */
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

/**
 * Validates model output that may still contain placeholders or already-restored literals.
 * @param {string} source
 * @param {string} candidate
 * @param {Map<string, string>} placeholderMap
 * @param {import('../core/tags/tagProfiles.js').TagProfile} profile
 */
function validatePlainOrMasked(source, candidate, placeholderMap, profile) {
    if (placeholderMap?.size && /\u27E6LVTAG\d+\u27E7/.test(candidate)) {
        return validateAiCandidate({
            source,
            candidate,
            placeholderMap,
            profile
        });
    }
    return validateAiCandidate({ source, candidate, profile });
}

// Re-export for callers that update Dexie without insert helper
export { updateSegmentTarget, writeTargetToDocumentBlocks };
