// src/ui/editorNavA11y.js
// Keyboard navigation and ARIA state management for editor menus and side-panel tabs.

/**
 * Returns visible, enabled menu items inside a dropdown.
 * @param {HTMLElement} dropdown
 * @returns {HTMLElement[]}
 */
export function getFocusableMenuItems(dropdown) {
    return [...dropdown.querySelectorAll('.dropdown-content [role="menuitem"], .dropdown-content [role="menuitemcheckbox"]')]
        .filter((el) =>
            el instanceof HTMLElement
            && !el.hidden
            && !el.classList.contains('menu-item-disabled')
            && el.getAttribute('aria-disabled') !== 'true'
        );
}

/**
 * Wires WAI-ARIA menu keyboard navigation (ArrowDown/Up, Home/End, Escape, Left/Right, Space)
 * and aria-expanded sync onto an editor menu bar while preserving hover-to-open.
 * @param {HTMLElement} menuBar
 * @returns {{ closeMenus: (options?: { suppressHoverOn?: HTMLElement | null }) => void }}
 */
export function bindEditorMenus(menuBar) {
    if (!menuBar) return { closeMenus: () => {} };

    const getDropdowns = () => [...menuBar.querySelectorAll('.dropdown')];

    const setDropdownOpen = (dropdown, isOpen) => {
        dropdown.classList.toggle('is-open', isOpen);
        if (isOpen) dropdown.classList.remove('is-hover-suppressed');
        dropdown.querySelector(':scope > .menu-btn')?.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
    };

    const closeMenus = ({ suppressHoverOn = null } = {}) => {
        getDropdowns().forEach((el) => setDropdownOpen(el, false));
        if (suppressHoverOn) {
            suppressHoverOn.classList.add('is-hover-suppressed');
        }
    };

    const openDropdownAndFocus = (dropdown, edge = 'first') => {
        if (!dropdown) return;
        getDropdowns().forEach((el) => {
            if (el !== dropdown) setDropdownOpen(el, false);
        });
        setDropdownOpen(dropdown, true);
        const items = getFocusableMenuItems(dropdown);
        if (!items.length) return;
        const target = edge === 'last' ? items[items.length - 1] : items[0];
        target.focus();
    };

    const moveMenuButton = (currentDropdown, delta, openTarget) => {
        const dropdowns = getDropdowns();
        const idx = dropdowns.indexOf(currentDropdown);
        if (idx < 0 || !dropdowns.length) return;
        const nextDropdown = dropdowns[(idx + delta + dropdowns.length) % dropdowns.length];
        if (openTarget) {
            openDropdownAndFocus(nextDropdown, 'first');
        } else {
            closeMenus();
            nextDropdown.querySelector(':scope > .menu-btn')?.focus();
        }
    };

    getDropdowns().forEach((dropdown) => {
        const trigger = dropdown.querySelector(':scope > .menu-btn');
        const content = dropdown.querySelector(':scope > .dropdown-content');

        dropdown.addEventListener('mouseleave', () => {
            dropdown.classList.remove('is-hover-suppressed');
        });

        dropdown.addEventListener('focusout', (event) => {
            const next = event.relatedTarget;
            if (!next || !(next instanceof Node) || !dropdown.contains(next)) {
                setDropdownOpen(dropdown, false);
            }
        });

        trigger?.addEventListener('click', (event) => {
            event.preventDefault();
            event.stopPropagation();
            const willOpen = !dropdown.classList.contains('is-open');
            closeMenus();
            if (willOpen) setDropdownOpen(dropdown, true);
        });

        trigger?.addEventListener('keydown', (event) => {
            const anyOpen = getDropdowns().some((el) => el.classList.contains('is-open'));
            if (event.key === 'ArrowDown' || event.key === 'Enter' || event.key === ' ') {
                event.preventDefault();
                event.stopPropagation();
                openDropdownAndFocus(dropdown, 'first');
                return;
            }
            if (event.key === 'ArrowUp') {
                event.preventDefault();
                event.stopPropagation();
                openDropdownAndFocus(dropdown, 'last');
                return;
            }
            if (event.key === 'Escape') {
                event.preventDefault();
                event.stopPropagation();
                closeMenus({ suppressHoverOn: dropdown });
                return;
            }
            if (event.key === 'ArrowRight') {
                event.preventDefault();
                event.stopPropagation();
                moveMenuButton(dropdown, 1, anyOpen);
                return;
            }
            if (event.key === 'ArrowLeft') {
                event.preventDefault();
                event.stopPropagation();
                moveMenuButton(dropdown, -1, anyOpen);
            }
        });

        content?.addEventListener('keydown', (event) => {
            const items = getFocusableMenuItems(dropdown);
            const activeIdx = items.indexOf(/** @type {HTMLElement} */ (document.activeElement));

            if (event.key === 'ArrowDown') {
                event.preventDefault();
                event.stopPropagation();
                if (!items.length) return;
                const next = items[(activeIdx + 1) % items.length];
                next.focus();
                return;
            }
            if (event.key === 'ArrowUp') {
                event.preventDefault();
                event.stopPropagation();
                if (!items.length) return;
                const next = activeIdx <= 0 ? items[items.length - 1] : items[activeIdx - 1];
                next.focus();
                return;
            }
            if (event.key === 'Home') {
                event.preventDefault();
                event.stopPropagation();
                items[0]?.focus();
                return;
            }
            if (event.key === 'End') {
                event.preventDefault();
                event.stopPropagation();
                items[items.length - 1]?.focus();
                return;
            }
            if (event.key === 'Escape') {
                event.preventDefault();
                event.stopPropagation();
                closeMenus({ suppressHoverOn: dropdown });
                trigger?.focus();
                return;
            }
            if (event.key === 'ArrowRight') {
                event.preventDefault();
                event.stopPropagation();
                moveMenuButton(dropdown, 1, true);
                return;
            }
            if (event.key === 'ArrowLeft') {
                event.preventDefault();
                event.stopPropagation();
                moveMenuButton(dropdown, -1, true);
                return;
            }
            if (event.key === ' ' && document.activeElement?.tagName === 'A') {
                event.preventDefault();
                event.stopPropagation();
                /** @type {HTMLElement} */ (document.activeElement).click();
                return;
            }
            if (event.key === 'Tab') {
                closeMenus();
            }
        });
    });

    document.addEventListener('click', (event) => {
        if (event.target instanceof Node && menuBar.contains(event.target)) return;
        closeMenus();
    });

    menuBar.querySelectorAll('.dropdown-content button.menu-item, .dropdown-content a:not(.menu-check-item)').forEach((item) => {
        item.addEventListener('click', (event) => {
            if (item.classList.contains('menu-item-disabled') || item.getAttribute('aria-disabled') === 'true') return;
            event.stopPropagation();
            closeMenus();
        });
    });

    return { closeMenus };
}

/**
 * Wires ArrowLeft/ArrowRight/Home/End keyboard navigation across visible tabs in a tablist.
 * @param {HTMLElement} tablist
 * @param {(tabId: string) => void} onActivate
 */
export function bindEditorTablist(tablist, onActivate) {
    if (!tablist) return;

    tablist.addEventListener('keydown', (event) => {
        if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;

        const visibleTabs = [...tablist.querySelectorAll('[role="tab"]')]
            .filter((btn) =>
                btn instanceof HTMLElement
                && !btn.hidden
                && !btn.classList.contains('is-mode-hidden')
            );
        if (!visibleTabs.length) return;

        let currentIndex = visibleTabs.indexOf(/** @type {HTMLElement} */ (document.activeElement));
        if (currentIndex < 0) {
            currentIndex = Math.max(0, visibleTabs.findIndex((btn) => btn.classList.contains('active')));
        }

        let nextIndex = currentIndex;
        if (event.key === 'ArrowRight') {
            nextIndex = (currentIndex + 1) % visibleTabs.length;
        } else if (event.key === 'ArrowLeft') {
            nextIndex = (currentIndex - 1 + visibleTabs.length) % visibleTabs.length;
        } else if (event.key === 'Home') {
            nextIndex = 0;
        } else if (event.key === 'End') {
            nextIndex = visibleTabs.length - 1;
        }

        event.preventDefault();
        const nextBtn = visibleTabs[nextIndex];
        const tabId = nextBtn?.getAttribute('data-editor-tab');
        if (tabId) onActivate(tabId);
        nextBtn?.focus();
    });
}
