// src/ui/listPicker.js
// Branded custom listbox (same interaction model as langPicker) for short option lists.

import { hideTooltip } from './tooltip.js';

/** @type {HTMLElement|null} */
let openListPickerRoot = null;

/** Open menus moved to document.body so a scrolling dialog cannot clip them. */
const portaledLists = new WeakMap();

const LIST_MAX_HEIGHT_PX = 280;
const DIALOG_LIST_MAX_HEIGHT_PX = 360;
let documentListenersBound = false;

/**
 * @typedef {{ value: string, label?: string, labelKey?: string }} ListPickerOption
 */

/** @type {WeakMap<HTMLElement, { options: ListPickerOption[], onChange?: (value: string) => void }>} */
const pickerState = new WeakMap();

/**
 * @param {HTMLElement|null|undefined} el
 * @returns {HTMLElement|null}
 */
export function getListPickerRoot(el) {
    if (!el) return null;
    if (el.classList.contains('list-picker')) return el;
    return el.closest('.list-picker');
}

/**
 * @param {ListPickerOption} opt
 * @returns {string}
 */
function optionLabel(opt) {
    if (opt.label) return opt.label;
    if (opt.labelKey) return opt.labelKey;
    return String(opt.value ?? '');
}

/**
 * @param {unknown} options
 * @returns {ListPickerOption[]}
 */
function normalizeOptions(options) {
    if (!Array.isArray(options)) return [];
    return options.filter((o) => o && o.value != null);
}

/**
 * @param {HTMLElement} root
 * @param {string} value
 * @param {ListPickerOption[]} options
 */
function applyPickerValue(root, value, options) {
    const match = options.find((o) => o.value === value) || options[0];
    const next = match?.value || '';
    const labelEl = root.querySelector('.list-picker-label');
    if (labelEl) labelEl.textContent = match ? optionLabel(match) : next;
    root.dataset.value = next;
    root.querySelectorAll('.list-picker-option').forEach((opt) => {
        const selected = opt.dataset.value === next;
        opt.classList.toggle('is-selected', selected);
        opt.setAttribute('aria-selected', selected ? 'true' : 'false');
    });
}

/**
 * @param {HTMLElement} root
 */
function resetListPosition(root) {
    const list = root.querySelector('.list-picker-list');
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
    list.style.zIndex = '';
    list.style.overscrollBehavior = '';
}

/**
 * @param {HTMLElement} root
 * @returns {HTMLElement|null}
 */
function listEl(root) {
    return portaledLists.get(root) || root.querySelector('.list-picker-list');
}

/**
 * The connect dialog scrolls, and that scrollport clips a menu that stays inside it.
 * A wizard list is moved to the document so it can hang over the dialog.
 * @param {HTMLElement} root
 * @returns {boolean}
 */
function menuFloatsOverDialog(root) {
    return root.classList.contains('list-picker--wizard')
        || root.classList.contains('list-picker--shot')
        || Boolean(root.closest('.modal'));
}

/**
 * @param {HTMLElement} root
 * @param {HTMLElement} list
 */
function portalList(root, list) {
    if (list.parentElement === document.body) return;
    portaledLists.set(root, list);
    list.classList.add('is-portaled');
    document.body.appendChild(list);
}

/**
 * @param {HTMLElement} root
 * @param {HTMLElement|null} list
 */
function restoreList(root, list) {
    if (!list || portaledLists.get(root) !== list) return;
    portaledLists.delete(root);
    list.classList.remove('is-portaled');
    root.appendChild(list);
}

/**
 * Scrolls the menu only. scrollIntoView also scrolls the dialog and closes the menu.
 * @param {HTMLElement|null} list
 * @param {HTMLElement|null|undefined} option
 */
function revealOption(list, option) {
    if (!list || !option) return;
    const top = option.offsetTop;
    const bottom = top + option.offsetHeight;
    if (top < list.scrollTop) list.scrollTop = top;
    else if (bottom > list.scrollTop + list.clientHeight) list.scrollTop = bottom - list.clientHeight;
}

/**
 * Opens below the trigger. Flip above only when there is not enough room below.
 * Dialog menus use viewport coordinates from document.body; a fixed menu that
 * stays inside the dialog is positioned against the dialog, not the window.
 * @param {HTMLElement} root
 */
function positionOpenList(root) {
    const trigger = root.querySelector('.list-picker-trigger');
    const list = listEl(root);
    if (!trigger || !list) return;

    if (menuFloatsOverDialog(root)) portalList(root, list);

    const rect = trigger.getBoundingClientRect();
    const spaceBelow = window.innerHeight - rect.bottom - 8;
    const needed = Math.min(LIST_MAX_HEIGHT_PX, Math.max(list.scrollHeight, 80));
    const openDown = spaceBelow >= Math.min(needed, 96);

    list.style.position = 'absolute';
    list.style.left = '0';
    list.style.right = '0';
    list.style.width = '100%';
    list.style.minWidth = '100%';
    list.style.maxWidth = 'none';
    list.style.zIndex = '30';

    if (root.classList.contains('list-picker--sort')) {
        // The closed control stays compact ("Term"); the open list must fit the longest label.
        list.style.right = 'auto';
        list.style.width = 'max-content';
        list.style.minWidth = `${rect.width}px`;
        list.style.zIndex = '1200';
        const contentW = Math.ceil(list.scrollWidth);
        const width = Math.max(rect.width, contentW);
        list.style.width = `${width}px`;
        list.style.minWidth = `${width}px`;
        if (rect.left + width > window.innerWidth - 8) {
            list.style.left = 'auto';
            list.style.right = '0';
        }
        if (openDown) {
            list.style.top = 'calc(100% + 6px)';
            list.style.bottom = 'auto';
            list.style.maxHeight = `${Math.min(LIST_MAX_HEIGHT_PX, Math.max(80, spaceBelow))}px`;
        } else {
            list.style.top = 'auto';
            list.style.bottom = 'calc(100% + 6px)';
            list.style.maxHeight = `${Math.min(LIST_MAX_HEIGHT_PX, Math.max(80, rect.top - 8))}px`;
        }
        return;
    }

    if (menuFloatsOverDialog(root)) {
        if (root.classList.contains('list-picker--col-role')) {
            list.style.position = 'fixed';
            list.style.right = 'auto';
            list.style.width = 'max-content';
            list.style.minWidth = `${rect.width}px`;
            list.style.maxWidth = `${Math.max(200, window.innerWidth - 16)}px`;
            list.style.zIndex = '6100';
            list.style.overscrollBehavior = 'contain';
            const contentW = Math.ceil(list.scrollWidth);
            const width = Math.min(Math.max(rect.width, contentW + 2), window.innerWidth - 16);
            const left = Math.max(8, Math.min(rect.left, window.innerWidth - width - 8));
            list.style.left = `${left}px`;
            list.style.width = `${width}px`;
            list.style.minWidth = `${width}px`;
            if (openDown) {
                list.style.top = `${rect.bottom + 6}px`;
                list.style.bottom = 'auto';
                list.style.maxHeight = `${Math.min(DIALOG_LIST_MAX_HEIGHT_PX, Math.max(160, spaceBelow))}px`;
            } else {
                list.style.top = 'auto';
                list.style.bottom = `${window.innerHeight - rect.top + 6}px`;
                list.style.maxHeight = `${Math.min(DIALOG_LIST_MAX_HEIGHT_PX, Math.max(160, rect.top - 8))}px`;
            }
            return;
        }
        const width = rect.width;
        list.style.position = 'fixed';
        list.style.left = `${rect.left}px`;
        list.style.right = 'auto';
        list.style.width = `${width}px`;
        list.style.minWidth = `${width}px`;
        list.style.maxWidth = 'none';
        list.style.zIndex = '6100';
        list.style.overscrollBehavior = 'contain';
        if (openDown) {
            list.style.top = `${rect.bottom + 6}px`;
            list.style.bottom = 'auto';
            list.style.maxHeight = `${Math.min(DIALOG_LIST_MAX_HEIGHT_PX, Math.max(160, spaceBelow))}px`;
        } else {
            list.style.top = 'auto';
            list.style.bottom = `${window.innerHeight - rect.top + 6}px`;
            list.style.maxHeight = `${Math.min(DIALOG_LIST_MAX_HEIGHT_PX, Math.max(160, rect.top - 8))}px`;
        }
        return;
    }

    if (root.classList.contains('list-picker--cell')) {
        // The manager table scrolls, so an absolute menu is clipped. Pin it to the viewport.
        const width = Math.max(rect.width, 160);
        list.style.position = 'fixed';
        list.style.left = `${rect.left}px`;
        list.style.right = 'auto';
        list.style.width = `${width}px`;
        list.style.minWidth = `${width}px`;
        list.style.maxWidth = 'none';
        list.style.zIndex = '1200';
        if (openDown) {
            list.style.top = `${rect.bottom + 6}px`;
            list.style.bottom = 'auto';
            list.style.maxHeight = `${Math.min(LIST_MAX_HEIGHT_PX, Math.max(80, spaceBelow))}px`;
        } else {
            list.style.top = 'auto';
            list.style.bottom = `${window.innerHeight - rect.top + 6}px`;
            list.style.maxHeight = `${Math.min(LIST_MAX_HEIGHT_PX, Math.max(80, rect.top - 8))}px`;
        }
        return;
    }

    if (openDown) {
        list.style.top = 'calc(100% + 6px)';
        list.style.bottom = 'auto';
        list.style.maxHeight = `${Math.min(LIST_MAX_HEIGHT_PX, Math.max(80, spaceBelow))}px`;
    } else {
        list.style.top = 'auto';
        list.style.bottom = 'calc(100% + 6px)';
        list.style.maxHeight = `${Math.min(LIST_MAX_HEIGHT_PX, Math.max(80, rect.top - 8))}px`;
    }
}

/**
 * @param {HTMLElement} root
 */
function closePicker(root) {
    root.classList.remove('is-open');
    root.querySelector('.list-picker-trigger')?.setAttribute('aria-expanded', 'false');
    const list = listEl(root);
    restoreList(root, list);
    resetListPosition(root);
    list?.classList.add('is-hidden');
    if (openListPickerRoot === root) openListPickerRoot = null;
}

/**
 * Safely closes a listPicker root (restoring any portaled list) before DOM removal.
 * @param {HTMLElement|null|undefined} root
 */
export function closeListPicker(root) {
    if (!root) return;
    closePicker(root);
}

/**
 * @param {HTMLElement} root
 */
function openPicker(root) {
    if (openListPickerRoot && openListPickerRoot !== root) {
        closePicker(openListPickerRoot);
    }
    hideTooltip();
    openListPickerRoot = root;
    root.classList.add('is-open');
    root.querySelector('.list-picker-trigger')?.setAttribute('aria-expanded', 'true');
    const list = listEl(root);
    list?.classList.remove('is-hidden');
    positionOpenList(root);
    const openList = listEl(root);
    openList?.querySelectorAll('.list-picker-option').forEach((opt) => opt.classList.remove('is-active'));
    const selected = openList?.querySelector('.list-picker-option.is-selected');
    selected?.classList.add('is-active');
    revealOption(openList, selected);
}

/**
 * @param {HTMLElement} root
 * @param {string} value
 */
function selectOption(root, value) {
    const state = pickerState.get(root);
    if (!state) return;
    const prev = root.dataset.value;
    applyPickerValue(root, value, state.options);
    closePicker(root);
    if (prev !== value) {
        state.onChange?.(value);
        // Dispatch on the trigger (the labeled id host) so getElementById listeners fire;
        // the event bubbles to the root and document.
        const trigger = root.querySelector('.list-picker-trigger');
        (trigger || root).dispatchEvent(new Event('change', { bubbles: true }));
    }
}

/**
 * @param {HTMLElement} root
 * @param {{ options: ListPickerOption[], onChange?: (value: string) => void }} state
 */
function renderOptions(root, state) {
    const list = root.querySelector('.list-picker-list');
    if (!list) return;
    list.replaceChildren();
    for (const opt of state.options) {
        const item = document.createElement('li');
        item.className = 'list-picker-option';
        item.setAttribute('role', 'option');
        item.dataset.value = opt.value;
        if (opt.labelKey) item.dataset.i18n = opt.labelKey;
        item.textContent = optionLabel(opt);
        item.addEventListener('mousedown', (event) => event.preventDefault());
        item.addEventListener('click', () => selectOption(root, opt.value));
        list.appendChild(item);
    }
}

/**
 * Exposes `.value` on the picker root and on the trigger (the element that keeps `id`
 * so `label[for]` and `getElementById` keep working).
 * @param {HTMLElement} root
 * @param {HTMLElement} trigger
 */
function bindValueAccessors(root, trigger) {
    const descriptor = {
        configurable: true,
        enumerable: true,
        get() {
            return root.dataset.value || '';
        },
        set(next) {
            const state = pickerState.get(root);
            applyPickerValue(root, String(next || ''), state?.options || []);
        }
    };
    Object.defineProperty(root, 'value', descriptor);
    Object.defineProperty(trigger, 'value', descriptor);
}

function ensureDocumentListeners() {
    if (documentListenersBound) return;
    documentListenersBound = true;
    document.addEventListener('click', (event) => {
        if (!openListPickerRoot) return;
        const list = listEl(openListPickerRoot);
        if (
            event.target instanceof Node &&
            (openListPickerRoot.contains(event.target) || list?.contains(event.target))
        ) {
            return;
        }
        closePicker(openListPickerRoot);
    });
    document.addEventListener('keydown', (event) => {
        if (event.key === 'Escape' && openListPickerRoot) {
            closePicker(openListPickerRoot);
        }
    });
    window.addEventListener('resize', () => {
        if (openListPickerRoot) closePicker(openListPickerRoot);
    });
    document.addEventListener(
        'scroll',
        (event) => {
            if (!openListPickerRoot) return;
            const list = listEl(openListPickerRoot);
            if (event.target instanceof Node && list?.contains(event.target)) return;
            closePicker(openListPickerRoot);
        },
        true
    );
}

/**
 * Rebuilds the option list on an existing picker (e.g. View filter extras).
 * Keeps the current value when it is still present; otherwise selects the first option.
 * Does not fire `change` (callers decide whether to re-apply filters).
 * @param {HTMLElement|null|undefined} rootOrEl
 * @param {ListPickerOption[]} options
 * @returns {HTMLElement|null}
 */
export function setListPickerOptions(rootOrEl, options) {
    const root = getListPickerRoot(rootOrEl);
    const state = root && pickerState.get(root);
    if (!root || !state) return root || null;

    if (root.classList.contains('is-open')) closePicker(root);

    const prev = root.dataset.value || '';
    state.options = normalizeOptions(options);
    renderOptions(root, state);
    const keep = state.options.some((o) => o.value === prev)
        ? prev
        : (state.options[0]?.value || '');
    applyPickerValue(root, keep, state.options);
    return root;
}

/**
 * Builds a branded listbox (closed trigger + floating dark list).
 * `id` is placed on the trigger so `label[for]` still focuses the control.
 * `.value` is defined on both the root and the trigger.
 * @param {{
 *   id?: string,
 *   value?: string,
 *   options: ListPickerOption[],
 *   ariaLabel?: string,
 *   onChange?: (value: string) => void,
 *   className?: string
 * }} opts
 * @returns {HTMLElement}
 */
export function createListPicker({
    id,
    value,
    options,
    ariaLabel,
    onChange,
    className = ''
}) {
    const opts = normalizeOptions(options);
    const root = document.createElement('div');
    root.className = `list-picker${className ? ` ${className}` : ''}`;

    const trigger = document.createElement('button');
    trigger.type = 'button';
    trigger.className = 'list-picker-trigger';
    if (id) trigger.id = id;
    trigger.setAttribute('aria-haspopup', 'listbox');
    trigger.setAttribute('aria-expanded', 'false');
    if (ariaLabel) trigger.setAttribute('aria-label', ariaLabel);

    const labelSpan = document.createElement('span');
    labelSpan.className = 'list-picker-label';
    trigger.appendChild(labelSpan);

    const list = document.createElement('ul');
    list.className = 'list-picker-list is-hidden';
    if (className.split(/\s+/).includes('list-picker--col-role')) {
        list.classList.add('list-picker-list--col-role');
    }
    list.setAttribute('role', 'listbox');
    if (ariaLabel) list.setAttribute('aria-label', ariaLabel);

    root.appendChild(trigger);
    root.appendChild(list);

    const state = { options: opts, onChange };
    pickerState.set(root, state);
    renderOptions(root, state);
    bindValueAccessors(root, trigger);

    trigger.addEventListener('click', () => {
        if (root.classList.contains('is-open')) closePicker(root);
        else openPicker(root);
    });

    root.addEventListener('keydown', (event) => {
        if (!root.classList.contains('is-open')) {
            if (event.key === 'ArrowDown' || event.key === 'Enter' || event.key === ' ') {
                event.preventDefault();
                openPicker(root);
            }
            return;
        }

        const items = [...list.querySelectorAll('.list-picker-option')];
        let activeIndex = items.findIndex((opt) => opt.classList.contains('is-active'));
        if (activeIndex < 0) activeIndex = items.findIndex((opt) => opt.classList.contains('is-selected'));

        if (event.key === 'Escape') {
            event.preventDefault();
            event.stopPropagation();
            closePicker(root);
            trigger.focus();
        } else if (event.key === 'ArrowDown') {
            event.preventDefault();
            const nextIndex = Math.min(activeIndex + 1, items.length - 1);
            items.forEach((opt, i) => opt.classList.toggle('is-active', i === nextIndex));
            revealOption(list, items[nextIndex]);
        } else if (event.key === 'ArrowUp') {
            event.preventDefault();
            const prevIndex = Math.max(activeIndex - 1, 0);
            items.forEach((opt, i) => opt.classList.toggle('is-active', i === prevIndex));
            revealOption(list, items[prevIndex]);
        } else if (event.key === 'Enter') {
            event.preventDefault();
            const active =
                items.find((opt) => opt.classList.contains('is-active')) ||
                items.find((opt) => opt.classList.contains('is-selected'));
            if (active?.dataset.value) selectOption(root, active.dataset.value);
        }
    });

    ensureDocumentListeners();
    applyPickerValue(root, value || opts[0]?.value || '', opts);
    return root;
}

const COPIED_SELECT_ATTRS = [
    'data-i18n-aria-label',
    'data-i18n-tooltip',
    'data-tooltip',
    'aria-label'
];

/**
 * Replaces a native &lt;select&gt; with a branded list picker.
 * Keeps the same `id` on the trigger and exposes `.value` for existing call sites.
 * @param {HTMLElement|null} host
 * @param {{ className?: string, onChange?: (value: string) => void, ariaLabel?: string }} [opts]
 * @returns {HTMLElement|null}
 */
export function replaceSelectWithListPicker(host, { className = '', onChange, ariaLabel } = {}) {
    if (!host) return null;
    const existing = getListPickerRoot(host);
    if (existing) return existing;
    if (host.tagName !== 'SELECT') return host;

    const options = [...host.options].map((opt) => ({
        value: opt.value,
        label: opt.textContent || opt.value,
        labelKey: opt.dataset.i18n || undefined
    }));

    const picker = createListPicker({
        id: host.id,
        value: host.value,
        options,
        ariaLabel: ariaLabel || host.getAttribute('aria-label') || '',
        onChange,
        className
    });

    const trigger = picker.querySelector('.list-picker-trigger');
    if (trigger) {
        for (const attr of host.attributes) {
            if (attr.name.startsWith('data-') && !trigger.hasAttribute(attr.name)) {
                trigger.setAttribute(attr.name, attr.value);
            }
        }
    }
    for (const attr of COPIED_SELECT_ATTRS) {
        const value = host.getAttribute(attr);
        if (value && trigger && !trigger.getAttribute(attr)) {
            trigger.setAttribute(attr, value);
        }
    }

    host.replaceWith(picker);
    return picker;
}
