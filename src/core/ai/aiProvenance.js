// src/core/ai/aiProvenance.js
// Safe segment AI provenance helpers for Dexie + .algoloc v2.

import { looksLikeSecret } from './aiDiagnostics.js';

/**
 * @typedef {object} AiMeta
 * @property {string} [runId]
 * @property {string} [origin]
 * @property {string} [provider]
 * @property {string} [model]
 * @property {'cloud'|'local'|string} [providerClass]
 * @property {number} [generatedAt]
 * @property {string} [sourceHash]
 * @property {string} [instructionHash]
 * @property {string[]} [warnings]
 * @property {boolean} [userEdited]
 * @property {string} [generatedTarget] Target text produced by this AI write (for conditional revert).
 * @property {string} [priorTarget] Target before the AI write (restore destination on revert).
 */

/**
 * Project-level AI preferences persisted in .algoloc (never credentials).
 * @typedef {object} AiProjectPreferences
 * @property {string} [provider]
 * @property {string} [model]
 * @property {string} [stylePreset]
 * @property {string} [projectInstructions]
 * @property {boolean} [requireGlossaryTerms]
 * @property {string} [customBaseUrl]
 */

const SAFE_AI_META_KEYS = Object.freeze([
    'runId',
    'origin',
    'provider',
    'model',
    'providerClass',
    'generatedAt',
    'sourceHash',
    'instructionHash',
    'warnings',
    'userEdited',
    'generatedTarget',
    'priorTarget'
]);

/** Short metadata strings (ids, model names). */
const META_LABEL_MAX = 200;

/** Full target snapshots for conditional revert (bounded). */
const META_TARGET_MAX = 200000;

/**
 * @param {unknown} value
 * @returns {AiMeta|null}
 */
export function normalizeAiMeta(value) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return null;

    /** @type {AiMeta} */
    const out = {};
    for (const key of SAFE_AI_META_KEYS) {
        if (!(key in value)) continue;
        const raw = /** @type {Record<string, unknown>} */ (value)[key];
        if (key === 'warnings') {
            out.warnings = Array.isArray(raw)
                ? raw.map((w) => String(w).slice(0, 200)).slice(0, 20)
                : [];
        } else if (key === 'userEdited') {
            out.userEdited = Boolean(raw);
        } else if (key === 'generatedAt') {
            const n = Number(raw);
            if (Number.isFinite(n)) out.generatedAt = n;
        } else if (key === 'generatedTarget' || key === 'priorTarget') {
            if (raw == null) continue;
            out[key] = String(raw).slice(0, META_TARGET_MAX);
        } else if (typeof raw === 'string') {
            out[key] = raw.slice(0, META_LABEL_MAX);
        } else if (raw != null) {
            out[key] = String(raw).slice(0, META_LABEL_MAX);
        }
    }

    return Object.keys(out).length ? out : null;
}

/**
 * @param {unknown} value
 * @returns {AiProjectPreferences}
 */
export function normalizeAiProjectPreferences(value) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return {};

    const src = /** @type {Record<string, unknown>} */ (value);
    /** @type {AiProjectPreferences} */
    const out = {};

    if (typeof src.provider === 'string') out.provider = src.provider.slice(0, 64);
    if (typeof src.model === 'string') out.model = src.model.slice(0, 128);
    if (typeof src.stylePreset === 'string') out.stylePreset = src.stylePreset.slice(0, 64);
    if (typeof src.projectInstructions === 'string') {
        out.projectInstructions = src.projectInstructions.slice(0, 4000);
    }
    if (src.requireGlossaryTerms !== undefined) {
        out.requireGlossaryTerms = Boolean(src.requireGlossaryTerms);
    }
    if (typeof src.customBaseUrl === 'string') {
        // Persist URL only — never query secrets.
        try {
            const url = new URL(src.customBaseUrl.trim());
            if (url.protocol === 'http:' || url.protocol === 'https:') {
                out.customBaseUrl = url.origin + url.pathname.replace(/\/$/, '');
            }
        } catch {
            // ignore invalid
        }
    }

    // Explicitly drop credential-like fields if present on a tainted object.
    return out;
}

/**
 * Maps a Dexie/snapshot segment into export-safe fields (includes provenance).
 * @param {object} segment
 * @returns {object}
 */
export function segmentFieldsForAlgolocExport(segment) {
    const {
        id: _id,
        projectId: _projectId,
        aiDraft,
        aiMeta,
        ...rest
    } = segment || {};

    return {
        ...rest,
        aiDraft: Boolean(aiDraft),
        aiMeta: normalizeAiMeta(aiMeta)
    };
}

/**
 * True when the segment target is still exactly the AI-generated value for this run
 * and has not been validated by the translator.
 * @param {{ target?: string, validated?: boolean, aiDraft?: boolean, aiMeta?: AiMeta|null }} segment
 * @returns {boolean}
 */
export function canRevertAiDraft(segment) {
    if (!segment?.aiDraft) return false;
    if (segment.validated) return false;
    const meta = normalizeAiMeta(segment.aiMeta);
    if (!meta || meta.generatedTarget === undefined) return false;
    return String(segment.target ?? '') === String(meta.generatedTarget);
}

/**
 * True when an AI draft target has diverged from the generated value (human edited).
 * @param {{ target?: string, aiDraft?: boolean, aiMeta?: AiMeta|null }} segment
 * @returns {boolean}
 */
export function isAiDraftUserEdited(segment) {
    if (!segment?.aiDraft) return false;
    const meta = normalizeAiMeta(segment.aiMeta);
    if (!meta) return false;
    if (meta.generatedTarget === undefined) return Boolean(meta.userEdited);
    return String(segment.target ?? '') !== String(meta.generatedTarget);
}

/**
 * Builds Dexie field updates that restore priorTarget when safe; null when skipped.
 * Never overwrites a target that no longer equals generatedTarget.
 * @param {{ target?: string, aiDraft?: boolean, aiMeta?: AiMeta|null }} segment
 * @returns {{ target: string, validated: false, aiDraft: false, aiMeta: null } | null}
 */
export function buildConditionalRevertUpdates(segment) {
    if (!canRevertAiDraft(segment)) return null;
    const meta = normalizeAiMeta(segment.aiMeta);
    return {
        target: String(meta?.priorTarget ?? ''),
        validated: false,
        aiDraft: false,
        aiMeta: null
    };
}

/**
 * Patches aiMeta.userEdited from the current target vs generatedTarget.
 * @param {AiMeta|null|undefined} aiMeta
 * @param {string} currentTarget
 * @returns {AiMeta|null}
 */
export function syncAiMetaUserEdited(aiMeta, currentTarget) {
    const meta = normalizeAiMeta(aiMeta);
    if (!meta || meta.generatedTarget === undefined) return meta;
    const userEdited = String(currentTarget ?? '') !== String(meta.generatedTarget);
    if (Boolean(meta.userEdited) === userEdited) return meta;
    return normalizeAiMeta({ ...meta, userEdited });
}

/**
 * Fail-closed scan so credentials / live jobs never ship inside project.json.
 * @param {object} snapshot
 * @throws {Error}
 */
export function assertAlgolocSnapshotHasNoSecrets(snapshot) {
    if (!snapshot || typeof snapshot !== 'object') {
        throw new Error('Refusing to export project: invalid snapshot.');
    }
    const json = JSON.stringify(snapshot);
    if (looksLikeSecret(json)) {
        throw new Error('Refusing to export project: snapshot appears to contain a secret.');
    }
    if (/"apiKey"|"api_key"|"authorization"|algoloc_ai_api_key/i.test(json)) {
        throw new Error('Refusing to export project: credential field detected in snapshot.');
    }
    if (snapshot.aiJobs || snapshot.aiJobItems || snapshot.apiKey) {
        throw new Error('Refusing to export project: AI jobs/credentials must not be bundled.');
    }
    if (snapshot.project && typeof snapshot.project === 'object') {
        const prefs = /** @type {Record<string, unknown>} */ (snapshot.project).aiPreferences;
        if (prefs && typeof prefs === 'object' && !Array.isArray(prefs)) {
            const keys = Object.keys(/** @type {object} */ (prefs));
            if (keys.some((k) => /apiKey|api_key|authorization|password|secret|token/i.test(k))) {
                throw new Error('Refusing to export project: credential field in aiPreferences.');
            }
        }
    }
}
