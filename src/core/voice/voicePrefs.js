// src/core/voice/voicePrefs.js
// Opt-in local voice preferences, Whisper language mapping, and origin capability check.

export const VOICE_ENABLED_KEY = 'algoloc_voice_enabled';
export const VOICE_MODEL_READY_KEY = 'algoloc_voice_model_ready';
export const VOICE_LANG_KEY = 'algoloc_voice_lang';
export const VOICE_MODE_KEY = 'algoloc_voice_mode';
export const VOICE_PREFS_CHANGED_EVENT = 'algoloc-voice-prefs-changed';

/**
 * Curated spoken languages supported by the local speech model.
 * Uses native language endonyms for clarity across UI locales.
 * @type {ReadonlyArray<{ value: string, label: string }>}
 */
export const WHISPER_LANGUAGES = Object.freeze([
    { value: 'catalan', label: 'Català' },
    { value: 'czech', label: 'Čeština' },
    { value: 'danish', label: 'Dansk' },
    { value: 'german', label: 'Deutsch' },
    { value: 'english', label: 'English' },
    { value: 'spanish', label: 'Español' },
    { value: 'basque', label: 'Euskara' },
    { value: 'french', label: 'Français' },
    { value: 'galician', label: 'Galego' },
    { value: 'italian', label: 'Italiano' },
    { value: 'hungarian', label: 'Magyar' },
    { value: 'dutch', label: 'Nederlands' },
    { value: 'norwegian', label: 'Norsk' },
    { value: 'polish', label: 'Polski' },
    { value: 'portuguese', label: 'Português' },
    { value: 'romanian', label: 'Română' },
    { value: 'finnish', label: 'Suomi' },
    { value: 'swedish', label: 'Svenska' },
    { value: 'turkish', label: 'Türkçe' },
    { value: 'greek', label: 'Ελληνικά' },
    { value: 'russian', label: 'Русский' },
    { value: 'ukrainian', label: 'Українська' },
    { value: 'hebrew', label: 'עברית' },
    { value: 'arabic', label: 'العربية' },
    { value: 'hindi', label: 'हिन्दी' },
    { value: 'japanese', label: '日本語' },
    { value: 'chinese', label: '中文' },
    { value: 'korean', label: '한국어' }
]);

/** Primary BCP-47 language subtags mapped to Whisper language names. */
const BCP47_TO_WHISPER = Object.freeze({
    ar: 'arabic',
    ca: 'catalan',
    cs: 'czech',
    da: 'danish',
    de: 'german',
    el: 'greek',
    en: 'english',
    es: 'spanish',
    eu: 'basque',
    fi: 'finnish',
    fr: 'french',
    gl: 'galician',
    he: 'hebrew',
    hi: 'hindi',
    hu: 'hungarian',
    it: 'italian',
    iw: 'hebrew',
    ja: 'japanese',
    ko: 'korean',
    nb: 'norwegian',
    nl: 'dutch',
    nn: 'norwegian',
    no: 'norwegian',
    pl: 'polish',
    pt: 'portuguese',
    ro: 'romanian',
    ru: 'russian',
    sv: 'swedish',
    tr: 'turkish',
    uk: 'ukrainian',
    zh: 'chinese'
});

const KNOWN_WHISPER_LANGS = new Set(WHISPER_LANGUAGES.map((entry) => entry.value));

function getStorage() {
    return typeof localStorage !== 'undefined' ? localStorage : null;
}

function dispatchPrefsChanged() {
    if (typeof document === 'undefined' || typeof CustomEvent !== 'function') return;
    document.dispatchEvent(new CustomEvent(VOICE_PREFS_CHANGED_EVENT));
}

/**
 * Voice input is visible by default so translators can discover the mic icon,
 * and stays completely inert until the user confirms the one-time local download.
 * @returns {boolean}
 */
export function isVoiceEnabled() {
    return getStorage()?.getItem(VOICE_ENABLED_KEY) !== '0';
}

/**
 * Returns true after the local speech model has been downloaded or confirmed cached once.
 * @returns {boolean}
 */
export function hasVoiceBeenSetUp() {
    return getStorage()?.getItem(VOICE_MODEL_READY_KEY) === '1';
}

/**
 * Marks local voice setup as complete so keyboard double-tap Shift is armed.
 */
export function markVoiceSetUp() {
    const storage = getStorage();
    if (storage) {
        storage.setItem(VOICE_MODEL_READY_KEY, '1');
    }
}

/**
 * Clears the local voice setup marker after deleting cached Whisper weights.
 */
export function clearVoiceSetUp() {
    const storage = getStorage();
    if (storage) {
        storage.removeItem(VOICE_MODEL_READY_KEY);
    }
}

/**
 * @param {boolean} enabled
 */
export function setVoiceEnabled(enabled) {
    const storage = getStorage();
    const next = Boolean(enabled);
    if (storage) {
        storage.setItem(VOICE_ENABLED_KEY, next ? '1' : '0');
    }
    applyVoiceEnabledBodyClass();
    dispatchPrefsChanged();
}

/**
 * Applies `body.voice-input-on` according to saved opt-in state and origin support.
 */
export function applyVoiceEnabledBodyClass() {
    if (typeof document === 'undefined' || !document.body) return;
    document.body.classList.toggle('voice-input-on', isVoiceEnabled() && isVoiceSupportedOrigin());
}

/**
 * Returns `'target'` (default) or an explicit Whisper language name.
 * @returns {string}
 */
export function getVoiceLangPref() {
    const raw = String(getStorage()?.getItem(VOICE_LANG_KEY) || '').trim().toLowerCase();
    if (raw && KNOWN_WHISPER_LANGS.has(raw)) return raw;
    return 'target';
}

/**
 * @param {string} lang
 */
export function setVoiceLangPref(lang) {
    const normalized = String(lang || '').trim().toLowerCase();
    const next = KNOWN_WHISPER_LANGS.has(normalized) ? normalized : 'target';
    const storage = getStorage();
    if (storage) {
        storage.setItem(VOICE_LANG_KEY, next);
    }
    dispatchPrefsChanged();
}

/**
 * Chooses the default voice mode for a segment session:
 * empty targets start in fast Dictate; targets with existing text start in Edit with AI.
 * @param {string} currentTargetPlain
 * @returns {'ai_edit'|'dictate'}
 */
export function resolveDefaultVoiceModeForTarget(currentTargetPlain) {
    return String(currentTargetPlain || '').trim() ? 'ai_edit' : 'dictate';
}

/**
 * @returns {'ai_edit'|'dictate'}
 */
export function getVoiceModePref() {
    return getStorage()?.getItem(VOICE_MODE_KEY) === 'dictate' ? 'dictate' : 'ai_edit';
}

/**
 * @param {'ai_edit'|'dictate'} mode
 */
export function setVoiceModePref(mode) {
    const next = mode === 'dictate' ? 'dictate' : 'ai_edit';
    const storage = getStorage();
    if (storage) {
        storage.setItem(VOICE_MODE_KEY, next);
    }
    dispatchPrefsChanged();
}

/**
 * Resolves the explicit Whisper transcription language name.
 * Never returns `'auto'` or empty string so Transformers.js stays anchored to the spoken language.
 * @param {string} prefLang
 * @param {string} projectTargetLang
 * @returns {string}
 */
export function resolveWhisperLanguage(prefLang, projectTargetLang) {
    const pref = String(prefLang || '').trim().toLowerCase();
    if (pref && pref !== 'target' && KNOWN_WHISPER_LANGS.has(pref)) {
        return pref;
    }

    const rawTarget = String(projectTargetLang || '').trim().toLowerCase();
    if (rawTarget) {
        const primary = rawTarget.split(/[-_]/)[0];
        if (primary && BCP47_TO_WHISPER[primary]) {
            return BCP47_TO_WHISPER[primary];
        }
        if (KNOWN_WHISPER_LANGS.has(rawTarget)) {
            return rawTarget;
        }
    }

    return 'english';
}

/**
 * Browser Voice requires a non-`file:` origin and `navigator.mediaDevices.getUserMedia`.
 * @param {Pick<Window, 'location'> | undefined} [win]
 * @param {Pick<Navigator, 'mediaDevices'> | undefined} [nav]
 * @returns {boolean}
 */
export function isVoiceSupportedOrigin(
    win = typeof window !== 'undefined' ? window : undefined,
    nav = typeof navigator !== 'undefined' ? navigator : undefined
) {
    if (!win || win.location?.protocol === 'file:') return false;
    return typeof nav?.mediaDevices?.getUserMedia === 'function';
}
