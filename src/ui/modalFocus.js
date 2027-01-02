// src/ui/modalFocus.js
// Keeps Tab inside the open overlay and parks the page behind it.

const FOCUSABLE_SELECTOR = [
    'a[href]',
    'button:not([disabled])',
    'input:not([disabled])',
    'select:not([disabled])',
    'textarea:not([disabled])',
    '[tabindex]:not([tabindex="-1"])'
].join(', ');

const BACKGROUND_IDS = ['workspace-selection', 'editor-app', 'app-boot'];

/** @type {HTMLElement|null} */
let lastOutsideFocus = null;
let trapBound = false;

/**
 * @returns {HTMLElement|null}
 */
function getOpenModal() {
    const open = [...document.querySelectorAll('.modal')].filter(
        (el) => !el.classList.contains('hidden')
    );
    return open.at(-1) || null;
}

/**
 * @param {Element} el
 * @returns {boolean}
 */
function isDisplayedFocusable(el) {
    if (!(el instanceof HTMLElement)) return false;
    if (el.closest('.hidden, [hidden], .is-hidden, [inert]')) return false;
    if (el.getAttribute('aria-hidden') === 'true') return false;
    const style = window.getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden') return false;
    return true;
}

/**
 * @param {HTMLElement} modal
 * @returns {HTMLElement[]}
 */
function focusableInModal(modal) {
    const root = modal.querySelector('.modal-content') || modal;
    return [...root.querySelectorAll(FOCUSABLE_SELECTOR)].filter(isDisplayedFocusable);
}

/**
 * @param {boolean} inert
 */
function setBackgroundInert(inert) {
    BACKGROUND_IDS.forEach((id) => {
        const el = document.getElementById(id);
        if (!el) return;
        if (inert) el.setAttribute('inert', '');
        else el.removeAttribute('inert');
    });
}

/**
 * @param {KeyboardEvent} event
 */
function onTrapKeydown(event) {
    if (event.key !== 'Tab') return;
    const modal = getOpenModal();
    if (!modal) return;

    const nodes = focusableInModal(modal);
    if (nodes.length === 0) {
        event.preventDefault();
        (modal.querySelector('.modal-content') || modal).focus();
        return;
    }

    const first = nodes[0];
    const last = nodes[nodes.length - 1];
    const active = document.activeElement;

    if (!modal.contains(active)) {
        event.preventDefault();
        first.focus();
        return;
    }

    if (event.shiftKey && active === first) {
        event.preventDefault();
        last.focus();
    } else if (!event.shiftKey && active === last) {
        event.preventDefault();
        first.focus();
    }
}

function syncOpenModal() {
    const modal = getOpenModal();
    if (modal) {
        setBackgroundInert(true);
        modal.setAttribute('aria-modal', 'true');
        if (!modal.hasAttribute('role')) modal.setAttribute('role', 'dialog');
        if (!modal.contains(document.activeElement)) {
            const preferred = modal.querySelector('[data-initial-focus]');
            const first =
                preferred instanceof HTMLElement && isDisplayedFocusable(preferred)
                    ? preferred
                    : focusableInModal(modal)[0];
            first?.focus();
        }
        return;
    }

    setBackgroundInert(false);
    const restore = lastOutsideFocus;
    if (restore && typeof restore.focus === 'function' && document.contains(restore)) {
        queueMicrotask(() => {
            if (isDisplayedFocusable(restore)) {
                restore.focus();
                return;
            }
            const dropdownBtn = restore.closest('.dropdown')?.querySelector('.menu-btn');
            if (dropdownBtn instanceof HTMLElement && isDisplayedFocusable(dropdownBtn)) {
                dropdownBtn.focus();
            }
        });
    }
}

/**
 * Wires Tab trapping for every `.modal` overlay.
 */
export function initModalFocusTrap() {
    if (trapBound) return;
    trapBound = true;

    document.addEventListener(
        'focusin',
        (event) => {
            const target = event.target;
            if (!(target instanceof HTMLElement)) return;
            const open = getOpenModal();
            if (open && open.contains(target)) return;
            lastOutsideFocus = target;
        },
        true
    );

    document.addEventListener('keydown', onTrapKeydown, true);

    const observer = new MutationObserver(() => syncOpenModal());
    document.querySelectorAll('.modal').forEach((modal) => {
        observer.observe(modal, { attributes: true, attributeFilter: ['class'] });
    });
    syncOpenModal();
}
