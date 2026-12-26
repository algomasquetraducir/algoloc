// src/ui/settings.js
// Settings panel — interface language, custom .po/.json loader, default language pair,
// display preferences, Voice, and unified Downloaded AI & Voice models storage manager.

import {
    t,
    registerCustomLocale,
    clearCustomLocale,
    getCustomLocaleMeta,
    getEnglishCatalog
} from '../core/i18n.js';
import {
    parsePoCatalog,
    parseJsonCatalog,
    serializePoTemplate
} from '../core/poCatalog.js';
import {
    CUSTOM_LOCALE_ID,
    saveCustomLocale,
    removeSavedCustomLocale
} from '../core/localePrefs.js';
import { getState } from '../core/state.js';
import { showMessage, downloadBlob, confirmAsync } from '../core/fileManager.js';
import { showToast } from './toast.js';
import { setLanguage, syncLanguagePickers } from './interface.js';
import { getDefaultLangPair, setDefaultLangPair, normalizeLangCode } from '../core/langDefaults.js';
import { getTextSize, setTextSize } from '../core/displayPrefs.js';
import { getShowSpaces, setShowSpaces } from '../core/tagDisplayPrefs.js';
import { rerenderAllSegmentTags } from './tagEditor.js';
import { refreshActiveSegmentGlossaryHighlights } from './glossaryHighlight.js';
import { mountLanguagePicker } from './langPicker.js';
import { getListPickerRoot, replaceSelectWithListPicker, setListPickerOptions } from './listPicker.js';
import {
    WHISPER_LANGUAGES,
    isVoiceEnabled,
    setVoiceEnabled,
    getVoiceLangPref,
    setVoiceLangPref,
    isVoiceSupportedOrigin
} from '../core/voice/voicePrefs.js';
import {
    inspectLocalModelStorage,
    deleteGemmaModelStorage,
    deleteWhisperModelStorage,
    deleteAllLocalModelStorage,
    formatStorageBytes,
    LOCAL_STORAGE_CHANGED_EVENT
} from '../core/localModelStorage.js';

export { getDefaultLangPair, setDefaultLangPair } from '../core/langDefaults.js';

/** Language active when Preferences opened, for reverting on Cancel. @type {string|null} */
let initialLanguage = null;
/** Clear revert when a custom locale was explicitly loaded or removed. */
let customLocaleChangedInSession = false;

function buildVoiceLangOptions() {
    return [
        { value: 'target', label: t('voice_lang_match_target') },
        ...WHISPER_LANGUAGES.map((entry) => ({ value: entry.value, label: entry.label }))
    ];
}

/** Refreshes mounted picker labels and aria attributes inside Preferences after a UI language switch. */
export function refreshSettingsModalLanguage() {
    document.getElementById('settingsDefaultSourceLang')?.setAttribute('aria-label', t('settings_default_source_label'));
    document.getElementById('settingsDefaultTargetLang')?.setAttribute('aria-label', t('settings_default_target_label'));
    const uiLangPicker = getListPickerRoot(document.getElementById('settingsUiLanguage'));
    uiLangPicker?.querySelector('.list-picker-trigger')?.setAttribute('aria-label', t('settings_ui_language_label'));
    const textSizePicker = getListPickerRoot(document.getElementById('settingsTextSize'));
    if (textSizePicker) {
        textSizePicker.querySelector('.list-picker-trigger')?.setAttribute('aria-label', t('settings_text_size_label'));
        setListPickerOptions(textSizePicker, [
            { value: 'normal', labelKey: 'settings_text_size_normal', label: t('settings_text_size_normal') },
            { value: 'large', labelKey: 'settings_text_size_large', label: t('settings_text_size_large') }
        ]);
    }
    const voiceLangPicker = getListPickerRoot(document.getElementById('settingsVoiceLang'));
    if (voiceLangPicker) {
        const currentValue = voiceLangPicker.value || getVoiceLangPref();
        voiceLangPicker.querySelector('.list-picker-trigger')?.setAttribute('aria-label', t('settings_voice_lang_label'));
        setListPickerOptions(voiceLangPicker, buildVoiceLangOptions());
        voiceLangPicker.value = currentValue;
    }
    void refreshSettingsLocalStorageUi();
}

/**
 * Updates the custom language status strip inside Settings.
 */
export function refreshSettingsCustomLocaleStatus() {
    const statusWrap = document.getElementById('settingsCustomLocaleStatus');
    const statusText = document.getElementById('settingsCustomLocaleStatusText');
    if (!statusWrap || !statusText) return;

    const meta = getCustomLocaleMeta();
    if (!meta) {
        statusWrap.classList.add('is-hidden');
        statusText.textContent = '';
        return;
    }

    const lang = document.documentElement.lang || 'en';
    statusText.textContent = t('settings_custom_locale_active', {
        name: meta.name,
        file: meta.fileName || `${meta.code}.po`,
        translated: meta.translatedCount.toLocaleString(lang),
        total: meta.totalCount.toLocaleString(lang)
    });
    statusWrap.classList.remove('is-hidden');
}

function syncVoiceLangFieldState(enabled) {
    const voiceLangField = document.getElementById('settingsVoiceLangField');
    if (!voiceLangField) return;
    voiceLangField.classList.toggle('is-disabled', !enabled);
    voiceLangField.classList.remove('is-hidden');
    const trigger = voiceLangField.querySelector('.list-picker-trigger');
    if (trigger instanceof HTMLButtonElement) {
        trigger.disabled = !enabled;
        trigger.setAttribute('aria-disabled', enabled ? 'false' : 'true');
    }
    const select = voiceLangField.querySelector('select');
    if (select instanceof HTMLSelectElement) {
        select.disabled = !enabled;
    }
}

/**
 * Refreshes the unified Downloaded AI & Voice models section inside Preferences.
 */
export async function refreshSettingsLocalStorageUi() {
    const sectionEl = document.getElementById('settingsLocalStorageSection');
    const emptyEl = document.getElementById('settingsStorageEmpty');
    const rowsEl = document.getElementById('settingsStorageRows');
    const footerEl = document.getElementById('settingsStorageFooter');
    const gemmaSizeEl = document.getElementById('settingsStorageGemmaSize');
    const whisperSizeEl = document.getElementById('settingsStorageWhisperSize');
    const totalEl = document.getElementById('settingsStorageTotal');
    const deleteGemmaBtn = document.getElementById('settingsDeleteGemmaBtn');
    const deleteWhisperBtn = document.getElementById('settingsDeleteWhisperBtn');
    const deleteAllBtn = document.getElementById('settingsDeleteAllModelsBtn');
    if (!gemmaSizeEl || !whisperSizeEl || !totalEl) return;

    const lang = document.documentElement.lang || 'en';
    const report = await inspectLocalModelStorage();
    const hasGemma = report.gemma.totalBytes > 0;
    const hasWhisper = Boolean(report.whisper.cached) || report.whisper.totalBytes > 0;
    const hasAny = hasGemma || hasWhisper;

    if (emptyEl) emptyEl.hidden = hasAny;
    if (rowsEl) rowsEl.hidden = !hasAny;
    if (footerEl) footerEl.hidden = !hasAny;
    sectionEl?.classList.toggle('is-empty', !hasAny);

    if (hasGemma) {
        const names = report.gemma.models.map((m) => m.displayName).join(', ');
        gemmaSizeEl.textContent = `${formatStorageBytes(report.gemma.totalBytes, lang)}${names ? ` · ${names}` : ''}`;
    } else {
        gemmaSizeEl.textContent = t('settings_storage_not_downloaded');
    }

    if (hasWhisper) {
        whisperSizeEl.textContent = report.whisper.totalBytes > 0
            ? formatStorageBytes(report.whisper.totalBytes, lang)
            : t('settings_storage_downloaded');
    } else {
        whisperSizeEl.textContent = t('settings_storage_not_downloaded');
    }

    totalEl.textContent = t('settings_storage_total', {
        size: formatStorageBytes(report.totalBytes, lang)
    });

    if (deleteGemmaBtn instanceof HTMLButtonElement) {
        deleteGemmaBtn.disabled = !hasGemma;
    }
    if (deleteWhisperBtn instanceof HTMLButtonElement) {
        deleteWhisperBtn.disabled = !hasWhisper;
    }
    if (deleteAllBtn instanceof HTMLButtonElement) {
        deleteAllBtn.disabled = !hasAny;
    }
}

/**
 * Opens the Settings modal with current values.
 */
export function openSettingsModal() {
    const modal = document.getElementById('settingsModal');
    const sourceSelect = document.getElementById('settingsDefaultSourceLang');
    const targetSelect = document.getElementById('settingsDefaultTargetLang');
    const textSizeSelect = document.getElementById('settingsTextSize');
    const showSpacesInput = document.getElementById('settingsShowSpaces');
    const voiceEnabledInput = document.getElementById('settingsVoiceEnabled');
    const voiceLangSelect = document.getElementById('settingsVoiceLang');
    if (!modal) return;

    initialLanguage = getState('currentLanguage') || 'en';
    customLocaleChangedInSession = false;

    syncLanguagePickers();
    refreshSettingsCustomLocaleStatus();

    const { sourceLang, targetLang } = getDefaultLangPair();
    mountLanguagePicker(sourceSelect, { ariaLabel: t('settings_default_source_label') });
    mountLanguagePicker(targetSelect, { ariaLabel: t('settings_default_target_label') });
    const srcPicker = document.getElementById('settingsDefaultSourceLang');
    const tgtPicker = document.getElementById('settingsDefaultTargetLang');
    if (srcPicker) srcPicker.value = sourceLang;
    if (tgtPicker) tgtPicker.value = targetLang;
    refreshSettingsModalLanguage();

    if (textSizeSelect) {
        textSizeSelect.value = getTextSize();
    }

    if (showSpacesInput) {
        showSpacesInput.checked = getShowSpaces();
    }

    if (voiceEnabledInput instanceof HTMLInputElement) {
        const supported = isVoiceSupportedOrigin();
        const toggleCol = document.getElementById('settingsVoiceToggleCol');
        const offlineNote = document.getElementById('settingsVoiceOfflineNote');
        const voiceHelp = document.getElementById('settingsVoiceHelp');
        const enabled = supported && isVoiceEnabled();
        voiceEnabledInput.disabled = !supported;
        voiceEnabledInput.checked = enabled;
        toggleCol?.classList.toggle('is-disabled', !supported);
        offlineNote?.classList.toggle('is-hidden', supported);
        voiceHelp?.classList.toggle('is-hidden', !supported);
        syncVoiceLangFieldState(enabled);
    }

    const voiceLangPicker = getListPickerRoot(voiceLangSelect) || voiceLangSelect;
    if (voiceLangPicker) {
        voiceLangPicker.value = getVoiceLangPref();
    }

    void refreshSettingsLocalStorageUi();
    modal.classList.remove('hidden');
}

/**
 * Handles loading a custom .po or .json UI catalog file from Settings.
 * @param {File} file
 */
async function handleCustomLocaleFile(file) {
    const fileName = String(file?.name || 'custom.po');
    const lower = fileName.toLowerCase();
    const stem = fileName.replace(/\.(po|json)$/i, '') || 'custom';

    let catalog;
    try {
        const text = await file.text();
        catalog = lower.endsWith('.json')
            ? parseJsonCatalog(text, { fallbackCode: stem, fallbackName: stem })
            : parsePoCatalog(text, { fallbackCode: stem, fallbackName: stem, stripComments: true });
    } catch {
        showMessage(t('settings_custom_locale_error_invalid'), {
            title: t('settings_custom_locale_error_title')
        });
        return;
    }

    const result = registerCustomLocale(catalog, fileName);
    if (!result.ok) {
        showMessage(t('settings_custom_locale_error_invalid'), {
            title: t('settings_custom_locale_error_title')
        });
        return;
    }

    const persisted = saveCustomLocale(result.meta);
    customLocaleChangedInSession = true;
    syncLanguagePickers(CUSTOM_LOCALE_ID);
    setLanguage(CUSTOM_LOCALE_ID);
    refreshSettingsCustomLocaleStatus();

    if (persisted) {
        showToast(t('settings_custom_locale_loaded_toast', { name: result.meta.name }));
    } else {
        showToast(t('settings_custom_locale_storage_warn'));
    }
}

/** Wires Settings menu button, custom UI language loader, local model storage buttons, and modal actions. */
export function initSettingsUI() {
    const uiLangHost = document.getElementById('settingsUiLanguage');
    if (uiLangHost) {
        replaceSelectWithListPicker(uiLangHost, {
            ariaLabel: t('settings_ui_language_label')
        });
        syncLanguagePickers();
        document.getElementById('settingsUiLanguage')?.addEventListener('change', (event) => {
            const picker = getListPickerRoot(event.currentTarget) || event.currentTarget;
            if (picker?.value) setLanguage(picker.value);
        });
    }

    replaceSelectWithListPicker(document.getElementById('settingsTextSize'), {
        ariaLabel: t('settings_text_size_label')
    });

    const voiceLangHost = document.getElementById('settingsVoiceLang');
    if (voiceLangHost) {
        const voiceLangPicker = replaceSelectWithListPicker(voiceLangHost, {
            ariaLabel: t('settings_voice_lang_label')
        });
        if (voiceLangPicker) {
            setListPickerOptions(voiceLangPicker, buildVoiceLangOptions());
            voiceLangPicker.value = getVoiceLangPref();
        }
        syncVoiceLangFieldState(isVoiceSupportedOrigin() && isVoiceEnabled());
    }

    document.getElementById('settingsVoiceEnabled')?.addEventListener('change', (event) => {
        const checked = event.target instanceof HTMLInputElement ? event.target.checked : false;
        syncVoiceLangFieldState(checked);
    });

    document.getElementById('settingsDeleteGemmaBtn')?.addEventListener('click', async () => {
        const ok = await confirmAsync(t('settings_storage_delete_gemma_confirm'), {
            primaryLabel: t('settings_storage_delete_btn'),
            secondaryLabel: t('cancel_button')
        });
        if (!ok) return;
        await deleteGemmaModelStorage(undefined);
        document.dispatchEvent(new CustomEvent('algoloc:ai-connected-change'));
        showToast(t('settings_storage_deleted_toast'), { durationMs: 3200 });
        await refreshSettingsLocalStorageUi();
    });

    document.getElementById('settingsDeleteWhisperBtn')?.addEventListener('click', async () => {
        const ok = await confirmAsync(t('settings_storage_delete_whisper_confirm'), {
            primaryLabel: t('settings_storage_delete_btn'),
            secondaryLabel: t('cancel_button')
        });
        if (!ok) return;
        await deleteWhisperModelStorage();
        showToast(t('settings_storage_deleted_toast'), { durationMs: 3200 });
        await refreshSettingsLocalStorageUi();
    });

    document.getElementById('settingsDeleteAllModelsBtn')?.addEventListener('click', async () => {
        const ok = await confirmAsync(t('settings_storage_delete_all_confirm'), {
            primaryLabel: t('settings_storage_delete_all_btn'),
            secondaryLabel: t('cancel_button')
        });
        if (!ok) return;
        await deleteAllLocalModelStorage();
        document.dispatchEvent(new CustomEvent('algoloc:ai-connected-change'));
        showToast(t('settings_storage_deleted_toast'), { durationMs: 3200 });
        await refreshSettingsLocalStorageUi();
    });

    document.addEventListener(LOCAL_STORAGE_CHANGED_EVENT, () => {
        const modal = document.getElementById('settingsModal');
        if (modal && !modal.classList.contains('hidden')) {
            void refreshSettingsLocalStorageUi();
        }
    });

    const closeModal = () => {
        document.getElementById('settingsModal')?.classList.add('hidden');
        initialLanguage = null;
        customLocaleChangedInSession = false;
    };

    const cancelModal = () => {
        const current = getState('currentLanguage');
        if (initialLanguage && !customLocaleChangedInSession && current && current !== initialLanguage) {
            const revertTo = initialLanguage;
            initialLanguage = null;
            setLanguage(revertTo);
            syncLanguagePickers(revertTo);
        }
        closeModal();
    };

    document.getElementById('editor-open-settings-btn')?.addEventListener('click', (event) => {
        event.preventDefault();
        openSettingsModal();
    });

    document.getElementById('settingsCloseBtn')?.addEventListener('click', cancelModal);
    document.getElementById('settingsCancelBtn')?.addEventListener('click', cancelModal);

    document.addEventListener('keydown', (event) => {
        if (event.key !== 'Escape') return;
        const modal = document.getElementById('settingsModal');
        if (!modal || modal.classList.contains('hidden')) return;
        if (document.querySelector('.list-picker.is-open, .lang-picker.is-open')) return;
        event.preventDefault();
        cancelModal();
    });

    document.getElementById('settingsLoadCustomLocaleBtn')?.addEventListener('click', () => {
        document.getElementById('settingsCustomLocaleInput')?.click();
    });

    document.getElementById('settingsCustomLocaleInput')?.addEventListener('change', async (event) => {
        const input = event.target;
        const file = input?.files?.[0];
        if (file) {
            await handleCustomLocaleFile(file);
            input.value = '';
        }
    });

    document.getElementById('settingsDownloadPoTemplateBtn')?.addEventListener('click', () => {
        const poText = serializePoTemplate(getEnglishCatalog());
        const blob = new Blob([poText], { type: 'text/x-gettext-translation;charset=utf-8' });
        downloadBlob(blob, 'algoloc-en-template.po');
    });

    document.getElementById('settingsRemoveCustomLocaleBtn')?.addEventListener('click', () => {
        clearCustomLocale();
        removeSavedCustomLocale();
        customLocaleChangedInSession = true;
        const wasCustom = getState('currentLanguage') === CUSTOM_LOCALE_ID;
        syncLanguagePickers(wasCustom ? 'en' : getState('currentLanguage'));
        if (wasCustom) {
            setLanguage('en');
        }
        refreshSettingsCustomLocaleStatus();
        showToast(t('settings_custom_locale_removed_toast'));
    });

    document.getElementById('settingsSaveBtn')?.addEventListener('click', () => {
        const sourceSelect = document.getElementById('settingsDefaultSourceLang');
        const targetSelect = document.getElementById('settingsDefaultTargetLang');
        const textSizeSelect = document.getElementById('settingsTextSize');
        const showSpacesInput = document.getElementById('settingsShowSpaces');
        const voiceEnabledInput = document.getElementById('settingsVoiceEnabled');
        const voiceLangPicker = getListPickerRoot(document.getElementById('settingsVoiceLang'))
            || document.getElementById('settingsVoiceLang');
        const defaults = getDefaultLangPair();

        setDefaultLangPair({
            sourceLang: normalizeLangCode(sourceSelect?.value, defaults.sourceLang),
            targetLang: normalizeLangCode(targetSelect?.value, defaults.targetLang)
        });
        setTextSize(textSizeSelect?.value === 'large' ? 'large' : 'normal');
        setShowSpaces(showSpacesInput?.checked !== false);
        if (isVoiceSupportedOrigin()) {
            setVoiceEnabled(voiceEnabledInput instanceof HTMLInputElement ? voiceEnabledInput.checked : false);
            if (voiceLangPicker && 'value' in voiceLangPicker) {
                setVoiceLangPref(String(voiceLangPicker.value || 'target'));
            }
        }
        rerenderAllSegmentTags();
        void refreshActiveSegmentGlossaryHighlights();

        void import('./projectLangPairUi.js').then(async (mod) => {
            if (!getState('currentProjectId')) {
                const { setPendingLoadLangPair } = await import('../core/pendingLoadLangs.js');
                setPendingLoadLangPair({
                    sourceLang: normalizeLangCode(sourceSelect?.value, defaults.sourceLang),
                    targetLang: normalizeLangCode(targetSelect?.value, defaults.targetLang)
                });
                mod.initDropZoneLangPreflight();
            }
        });

        closeModal();
    });
}
