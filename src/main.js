// src/main.js
import './fonts.css';
import './style.css';
import { applyTextSize } from './core/displayPrefs.js';
import { applyTheme, bindThemeToggle } from './core/themePrefs.js';
import { applyVoiceEnabledBodyClass } from './core/voice/voicePrefs.js';
import { getState } from './core/state.js';
import { registerCustomLocale } from './core/i18n.js';
import { getSavedUiLanguage, loadSavedCustomLocale } from './core/localePrefs.js';

applyTextSize();
applyTheme();
import { setLanguage, syncLanguagePickers } from './ui/interface.js';
import { openProject } from './core/fileManager.js';
import { openStartFiles } from './ui/openStartFiles.js';
import { openDatabase } from './core/db.js';
import { initAppUI } from './ui/appInit.js';
import { initAppRouter, markAppReady } from './ui/app.js';
import { handleOpenRouterOAuthReturn } from './ui/aiPanel.js';
import { relayOpenRouterOAuthPopupIfNeeded } from './core/ai/openrouterAuth.js';
import { installGlobalErrorHandlers, runSafe, ErrorContext } from './core/errorBoundary.js';
import { getListPickerRoot, replaceSelectWithListPicker } from './ui/listPicker.js';
import { checkDeployedBuildVersion } from './core/buildVersion.js';

document.addEventListener('DOMContentLoaded', () => {
    if (relayOpenRouterOAuthPopupIfNeeded()) return;
    installGlobalErrorHandlers();
    void checkDeployedBuildVersion();

    void runSafe(async () => {
        try {
            const savedCustom = loadSavedCustomLocale();
            if (savedCustom) {
                registerCustomLocale(savedCustom, savedCustom.fileName || '');
            }

            replaceSelectWithListPicker(document.getElementById('ui-language-selector'), {
                className: 'list-picker--header'
            });
            syncLanguagePickers();

            const lang = getSavedUiLanguage() || getState('currentLanguage') || 'en';
            setLanguage(lang);
            applyTheme();
            applyVoiceEnabledBodyClass();
            bindThemeToggle();

            initAppRouter();

            document.getElementById('ui-language-selector')?.addEventListener('change', (event) => {
                const picker = getListPickerRoot(event.currentTarget) || event.currentTarget;
                setLanguage(picker.value);
            });

            await openDatabase();
            await initAppUI();
            await handleOpenRouterOAuthReturn();

            document.getElementById('sourceFile')?.addEventListener('change', async (event) => {
                const files = event.target.files;
                if (files?.length) {
                    await openStartFiles(files);
                    event.target.value = '';
                }
            });

            document.getElementById('projectFile')?.addEventListener('change', async (event) => {
                const file = event.target.files?.[0];
                if (file) {
                    await openProject(file);
                    event.target.value = '';
                }
            });
        } finally {
            // Always leave the boot splash, even if a later init step fails.
            markAppReady();
        }
    }, ErrorContext.INIT);
});
