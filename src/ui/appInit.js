// src/ui/appInit.js
import { populateIsoLanguagesDatalist } from '../data/isoLanguages.js';
import { initShortcutsUI } from './shortcuts.js';
import { initEditorShell } from './editorShell.js';
import { initAddTermModal } from './addTermModal.js';
import { initResourceWindows } from './resourceWindow.js';
import { initScreenshotRoom } from './screenshotRoom.js';
import { initCharCountDialog } from './charCountDialog.js';
import { initProjectStatsModal } from './statsModal.js';
import { initToast } from './toast.js';
import { initTooltip } from './tooltip.js';
import { initGlossaryTooltip } from './glossaryTooltip.js';
import { initModalFocusTrap } from './modalFocus.js';
import { initVoiceInput } from './voiceInput.js';
import { refreshShortcutDisplays } from './shortcutTooltips.js';
import { makeModalDraggable } from './interface.js';
import { initWorkspaceLandingUI } from './workspaceLanding.js';
import { t } from '../core/i18n.js';
import { hideTooltip } from './tooltip.js';
import { APP_VERSION, resolveUpdateNoticeState, markVersionSeen } from '../core/updateNotice.js';
import changelogText from '../../CHANGELOG.md?raw';

let updatePending = false;

function applyUpdateNoticeUI() {
    const changelogBtn = document.getElementById('workspace-changelog-btn');
    const versionBtn = document.getElementById('workspace-version-btn');
    const tip = updatePending && APP_VERSION
        ? t('workspace_updated_tooltip', { version: `v${APP_VERSION}` })
        : t('workspace_changelog_tooltip');

    [changelogBtn, versionBtn].forEach((btn) => {
        if (!btn) return;
        btn.classList.toggle('has-update', updatePending);
        btn.setAttribute('data-tooltip', tip);
        if (btn === versionBtn) btn.setAttribute('aria-label', tip);
    });
}

/** Reapplies localized update-notice tooltip after UI language changes. */
export function refreshUpdateNoticeLanguage() {
    applyUpdateNoticeUI();
}

function appendInlineCodeRuns(parent, text) {
    const tokenRegex = /(`[^`]+`|\*\*[^*]+\*\*|\[[^\]]+\]\(https:\/\/[^)\s]+\))/g;
    const parts = String(text || '').split(tokenRegex);
    for (const part of parts) {
        if (!part) continue;
        if (part.length >= 2 && part.startsWith('`') && part.endsWith('`')) {
            const code = document.createElement('code');
            code.className = 'changelog-code';
            code.textContent = part.slice(1, -1);
            parent.appendChild(code);
            continue;
        }
        if (part.length > 4 && part.startsWith('**') && part.endsWith('**')) {
            const strong = document.createElement('strong');
            strong.textContent = part.slice(2, -2);
            parent.appendChild(strong);
            continue;
        }
        const linkMatch = part.match(/^\[([^\]]+)\]\((https:\/\/[^)\s]+)\)$/);
        if (linkMatch) {
            const link = document.createElement('a');
            link.className = 'about-link';
            link.href = linkMatch[2];
            link.target = '_blank';
            link.rel = 'noopener noreferrer';
            link.textContent = linkMatch[1];
            parent.appendChild(link);
            continue;
        }
        parent.appendChild(document.createTextNode(part));
    }
}

function renderChangelogMarkdown(container, markdown) {
    container.replaceChildren();
    const lines = String(markdown || '').split(/\r?\n/);
    let currentSection = null;
    let currentList = null;

    const ensureSection = () => {
        if (!currentSection) {
            currentSection = document.createElement('section');
            currentSection.className = 'changelog-release';
            container.appendChild(currentSection);
        }
        return currentSection;
    };

    for (const rawLine of lines) {
        const line = rawLine.trim();
        if (!line) {
            currentList = null;
            continue;
        }
        if (line.startsWith('# ')) {
            continue;
        }
        if (line.startsWith('## ')) {
            currentList = null;
            const section = document.createElement('section');
            section.className = 'changelog-release';
            const headingText = line.slice(3).trim();
            const heading = document.createElement('h3');
            heading.className = 'changelog-release-header';
            const headingParts = headingText.split('·').map((part) => part.trim()).filter(Boolean);
            if (headingParts.length >= 3) {
                const versionSpan = document.createElement('span');
                versionSpan.className = 'changelog-release-version';
                versionSpan.textContent = headingParts[0];
                const titleSpan = document.createElement('span');
                titleSpan.className = 'changelog-release-title';
                titleSpan.textContent = headingParts.slice(1, -1).join(' · ');
                const dateSpan = document.createElement('span');
                dateSpan.className = 'changelog-release-date';
                dateSpan.textContent = headingParts[headingParts.length - 1];
                heading.append(versionSpan, titleSpan, dateSpan);
            } else if (headingParts.length === 2) {
                const versionSpan = document.createElement('span');
                versionSpan.className = 'changelog-release-version';
                versionSpan.textContent = headingParts[0];
                const dateSpan = document.createElement('span');
                dateSpan.className = 'changelog-release-date';
                dateSpan.textContent = headingParts[1];
                heading.append(versionSpan, dateSpan);
            } else {
                const versionSpan = document.createElement('span');
                versionSpan.className = 'changelog-release-version';
                versionSpan.textContent = headingText;
                heading.appendChild(versionSpan);
            }
            section.appendChild(heading);
            container.appendChild(section);
            currentSection = section;
            continue;
        }
        if (line.startsWith('- ')) {
            const section = ensureSection();
            if (!currentList) {
                currentList = document.createElement('ul');
                currentList.className = 'changelog-list';
                section.appendChild(currentList);
            }
            const li = document.createElement('li');
            appendInlineCodeRuns(li, line.slice(2).trim());
            currentList.appendChild(li);
            continue;
        }
        currentList = null;
        const p = document.createElement('p');
        p.className = 'changelog-para';
        appendInlineCodeRuns(p, line);
        ensureSection().appendChild(p);
    }
}

function initChangelogUI() {
    const changelogModal = document.getElementById('changelogModal');
    const changelogContent = document.getElementById('changelogContent');

    updatePending = resolveUpdateNoticeState(APP_VERSION).hasUpdate;
    applyUpdateNoticeUI();

    const closeChangelog = () => changelogModal?.classList.add('hidden');

    const openChangelog = () => {
        if (changelogContent && changelogContent.childElementCount === 0) {
            renderChangelogMarkdown(changelogContent, changelogText);
        }
        changelogModal?.classList.remove('hidden');
        if (updatePending) {
            markVersionSeen(APP_VERSION);
            updatePending = false;
            applyUpdateNoticeUI();
            hideTooltip();
        }
    };

    document.getElementById('workspace-changelog-btn')?.addEventListener('click', openChangelog);
    document.getElementById('workspace-version-btn')?.addEventListener('click', openChangelog);
    document.getElementById('editor-changelog-btn')?.addEventListener('click', (event) => {
        event.preventDefault();
        openChangelog();
    });

    document.getElementById('changelogCloseBtn')?.addEventListener('click', closeChangelog);

    document.addEventListener('keydown', (event) => {
        if (event.key !== 'Escape') return;
        if (!changelogModal || changelogModal.classList.contains('hidden')) return;
        event.preventDefault();
        closeChangelog();
    });
}

/** Initializes all secondary UI modules after core bootstrapping. */
export async function initAppUI() {
    populateIsoLanguagesDatalist();
    initEditorShell();
    initShortcutsUI();
    document.addEventListener('algoloc-shortcuts-changed', () => {
        refreshShortcutDisplays();
    });
    refreshShortcutDisplays();
    initChangelogUI();
    initWorkspaceLandingUI();
    initToast();
    initTooltip();
    initGlossaryTooltip();
    initModalFocusTrap();
    initVoiceInput();

    makeModalDraggable(document.getElementById('changelogModal'));
    makeModalDraggable(document.getElementById('shortcutsModal'));
    makeModalDraggable(document.getElementById('settingsModal'));
    makeModalDraggable(document.getElementById('addTermModal'));
    makeModalDraggable(document.getElementById('lmStudioModal'));
    initResourceWindows();
    initScreenshotRoom();
    initCharCountDialog();
    initProjectStatsModal();
}
