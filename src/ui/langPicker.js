// src/ui/langPicker.js
// Custom language listbox for narrow panels — compact closed label, full name on row hover.

import {
    isoLanguagesData,
    formatLanguageOptionLabel,
    formatLanguageFullLabel,
    getPinnedLocales,
    getOtherLocales
} from '../data/isoLanguages.js';
import { t } from '../core/i18n.js';
import { showTooltip, hideTooltip } from './tooltip.js';

/** @type {HTMLElement|null} */
let openPickerRoot = null;

const LIST_MAX_HEIGHT_PX = 240;

/**
 * @param {string} code
 * @returns {{ code: string, name: string }|undefined}
 */
function langByCode(code) {
    return isoLanguagesData.find((entry) => entry.code === code);
}

/**
 * @param {HTMLElement} root
 * @param {string} code
 */
function applyPickerValue(root, code) {
    const lang = langByCode(code);
    const labelEl = root.querySelector('.lang-picker-label');
    if (labelEl) {
        labelEl.textContent = lang ? formatLanguageOptionLabel(lang) : code;
    }
    root.dataset.value = code;
    root.querySelectorAll('.lang-picker-option').forEach((opt) => {
        const selected = opt.dataset.code === code;
        opt.classList.toggle('is-selected', selected);
        opt.setAttribute('aria-selected', selected ? 'true' : 'false');
    });
}

/**
 * @param {HTMLElement} root
 */
function resetListPosition(root) {
    const list = root.querySelector('.lang-picker-list');
    if (!list) return;
    list.style.position = '';
    list.style.top = '';
    list.style.bottom = '';
    list.style.left = '';
    list.style.right = '';
    list.style.minWidth = '';
    list.style.width = '';
    list.style.maxWidth = '';
    list.style.maxHeight = '';
}

/**
 * Floats the list over the UI so it does not expand .panel-content scroll height.
 * @param {HTMLElement} root
 */
function positionOpenList(root) {
    const trigger = root.querySelector('.lang-picker-trigger');
    const list = root.querySelector('.lang-picker-list');
    if (!trigger || !list) return;

    const rect = trigger.getBoundingClientRect();
    const spaceBelow = window.innerHeight - rect.bottom - 8;
    const spaceAbove = rect.top - 8;
    const openDown = spaceBelow >= spaceAbove;

    list.style.position = 'fixed';
    list.style.zIndex = '2000';
    const width = Math.min(Math.max(rect.width, 160), Math.min(280, window.innerWidth - 16));
    let left = rect.left;
    if (left + width > window.innerWidth - 8) {
        left = Math.max(8, window.innerWidth - width - 8);
    }
    if (left < 8) left = 8;
    list.style.left = `${left}px`;
    list.style.right = 'auto';
    list.style.minWidth = `${width}px`;
    list.style.width = `${width}px`;
    list.style.maxWidth = `${width}px`;

    if (openDown) {
        list.style.top = `${rect.bottom + 6}px`;
        list.style.bottom = 'auto';
        list.style.maxHeight = `${Math.min(LIST_MAX_HEIGHT_PX, Math.max(120, spaceBelow - 6))}px`;
    } else {
        list.style.top = 'auto';
        list.style.bottom = `${window.innerHeight - rect.top + 6}px`;
        list.style.maxHeight = `${Math.min(LIST_MAX_HEIGHT_PX, Math.max(120, spaceAbove - 6))}px`;
    }
}

/**
 * @param {HTMLElement} root
 */
function closePicker(root) {
    root.classList.remove('is-open');
    root.querySelector('.lang-picker-trigger')?.setAttribute('aria-expanded', 'false');
    resetListPosition(root);
    root.querySelector('.lang-picker-list')?.classList.add('is-hidden');
    if (openPickerRoot === root) openPickerRoot = null;
    hideTooltip();
}

/**
 * @param {HTMLElement} root
 */
function openPicker(root) {
    if (openPickerRoot && openPickerRoot !== root) {
        closePicker(openPickerRoot);
    }
    openPickerRoot = root;
    root.classList.add('is-open');
    root.querySelector('.lang-picker-trigger')?.setAttribute('aria-expanded', 'true');
    const list = root.querySelector('.lang-picker-list');
    list?.classList.remove('is-hidden');
    positionOpenList(root);
    root.querySelectorAll('.lang-picker-option').forEach((opt) => opt.classList.remove('is-active'));
    const selected = list?.querySelector('.lang-picker-option.is-selected');
    selected?.classList.add('is-active');
    selected?.scrollIntoView({ block: 'nearest' });
}

/**
 * @param {HTMLElement} root
 * @param {string} code
 */
function selectOption(root, code) {
    const prev = root.dataset.value;
    applyPickerValue(root, code);
    closePicker(root);
    if (prev !== code) {
        root.dispatchEvent(new Event('change', { bubbles: true }));
    }
}

/**
 * @param {HTMLElement} root
 * @param {{ code: string, name: string }} lang
 * @returns {HTMLLIElement}
 */
function createLangOption(root, lang) {
    const item = document.createElement('li');
    item.className = 'lang-picker-option';
    item.setAttribute('role', 'option');
    item.dataset.code = lang.code;
    item.textContent = formatLanguageOptionLabel(lang);

    item.addEventListener('mouseenter', () => {
        showTooltip(formatLanguageFullLabel(lang), item, { placement: 'left' });
    });
    item.addEventListener('mouseleave', () => hideTooltip());
    item.addEventListener('mousedown', (event) => event.preventDefault());
    item.addEventListener('click', () => selectOption(root, lang.code));

    return item;
}

/**
 * @param {HTMLElement} list
 * @param {HTMLElement} root
 */
function populateLangPickerList(list, root) {
    list.innerHTML = '';

    getPinnedLocales().forEach((lang) => {
        list.appendChild(createLangOption(root, lang));
    });

    const divider = document.createElement('li');
    divider.className = 'lang-picker-divider';
    divider.setAttribute('role', 'presentation');
    divider.setAttribute('aria-hidden', 'true');
    list.appendChild(divider);

    const groupLabel = document.createElement('li');
    groupLabel.className = 'lang-picker-group-label';
    groupLabel.setAttribute('role', 'presentation');
    groupLabel.setAttribute('aria-hidden', 'true');
    groupLabel.textContent = t('lang_picker_more_languages');
    list.appendChild(groupLabel);

    getOtherLocales().forEach((lang) => {
        list.appendChild(createLangOption(root, lang));
    });
}

/**
 * Replaces a native &lt;select&gt; (or upgrades an existing picker) with a custom language listbox.
 * The root keeps the same id and exposes `.value` for existing call sites.
 * @param {HTMLElement|null} host
 * @param {{ value?: string, ariaLabel?: string }} [options]
 * @returns {HTMLElement|null}
 */
export function mountLanguagePicker(host, { value, ariaLabel } = {}) {
    if (!host) return null;
    if (host.classList.contains('lang-picker')) {
        return host;
    }

    const id = host.id;
    const label = ariaLabel || host.getAttribute('aria-label') || '';
    const initialValue = value || host.value || isoLanguagesData[0]?.code || '';

    const root = document.createElement('div');
    root.className = 'lang-picker';
    if (id) root.id = id;

    const trigger = document.createElement('button');
    trigger.type = 'button';
    trigger.className = 'lang-picker-trigger';
    trigger.setAttribute('aria-haspopup', 'listbox');
    trigger.setAttribute('aria-expanded', 'false');
    if (label) trigger.setAttribute('aria-label', label);

    const labelSpan = document.createElement('span');
    labelSpan.className = 'lang-picker-label';
    trigger.appendChild(labelSpan);

    const list = document.createElement('ul');
    list.className = 'lang-picker-list is-hidden';
    list.setAttribute('role', 'listbox');
    if (label) list.setAttribute('aria-label', label);

    populateLangPickerList(list, root);

    root.appendChild(trigger);
    root.appendChild(list);

    Object.defineProperty(root, 'value', {
        configurable: true,
        get() {
            return root.dataset.value || '';
        },
        set(next) {
            applyPickerValue(root, next);
        }
    });

    trigger.addEventListener('click', () => {
        if (root.classList.contains('is-open')) closePicker(root);
        else openPicker(root);
    });

    trigger.addEventListener('mouseenter', () => {
        const code = root.dataset.value;
        const lang = langByCode(code);
        if (!lang) return;
        const labelEl = root.querySelector('.lang-picker-label');
        if (labelEl && labelEl.scrollWidth > labelEl.clientWidth) {
            showTooltip(formatLanguageFullLabel(lang), trigger, { placement: 'left' });
        }
    });
    trigger.addEventListener('mouseleave', () => hideTooltip());

    root.addEventListener('keydown', (event) => {
        if (!root.classList.contains('is-open')) {
            if (event.key === 'ArrowDown' || event.key === 'Enter' || event.key === ' ') {
                event.preventDefault();
                openPicker(root);
            }
            return;
        }

        const options = [...list.querySelectorAll('.lang-picker-option')];
        let activeIndex = options.findIndex((opt) => opt.classList.contains('is-active'));
        if (activeIndex < 0) activeIndex = options.findIndex((opt) => opt.classList.contains('is-selected'));

        if (event.key === 'Escape') {
            event.preventDefault();
            closePicker(root);
            trigger.focus();
        } else if (event.key === 'ArrowDown') {
            event.preventDefault();
            const nextIndex = Math.min(activeIndex + 1, options.length - 1);
            options.forEach((opt, i) => opt.classList.toggle('is-active', i === nextIndex));
            const next = options[nextIndex];
            const lang = langByCode(next?.dataset.code || '');
            if (lang && next) showTooltip(formatLanguageFullLabel(lang), next, { placement: 'left' });
        } else if (event.key === 'ArrowUp') {
            event.preventDefault();
            const prevIndex = Math.max(activeIndex - 1, 0);
            options.forEach((opt, i) => opt.classList.toggle('is-active', i === prevIndex));
            const prev = options[prevIndex];
            const lang = langByCode(prev?.dataset.code || '');
            if (lang && prev) showTooltip(formatLanguageFullLabel(lang), prev, { placement: 'left' });
        } else if (event.key === 'Enter') {
            event.preventDefault();
            const active = options.find((opt) => opt.classList.contains('is-active'))
                || options.find((opt) => opt.classList.contains('is-selected'));
            if (active?.dataset.code) selectOption(root, active.dataset.code);
        }
    });

    host.replaceWith(root);
    applyPickerValue(root, initialValue);

    if (!document.documentElement.dataset.langPickerBound) {
        document.documentElement.dataset.langPickerBound = 'true';
        document.addEventListener('click', (event) => {
            if (!openPickerRoot) return;
            if (event.target instanceof Node && openPickerRoot.contains(event.target)) return;
            closePicker(openPickerRoot);
        });
        document.addEventListener('keydown', (event) => {
            if (event.key === 'Escape' && openPickerRoot) {
                closePicker(openPickerRoot);
            }
        });
        window.addEventListener('resize', () => {
            if (openPickerRoot) closePicker(openPickerRoot);
        });
        document.addEventListener('scroll', (event) => {
            if (!openPickerRoot) return;
            const list = openPickerRoot.querySelector('.lang-picker-list');
            if (event.target instanceof Node && list?.contains(event.target)) return;
            closePicker(openPickerRoot);
        }, true);
    }

    return root;
}
