// src/ui/brandCharacters.js
// Shared Pablo/Rafa empty-state helpers — mount only while idle; unmount when working.

import { t } from '../core/i18n.js';

/** @typedef {'pablo_explicando'|'pablo_explicando2'|'rafa_explicando'|'rafa_explicando2'|'pablo'|'rafa'} BrandPose */

/**
 * Decorative character image (screen readers skip illustration).
 * @param {BrandPose} pose
 * @param {{ className?: string, width?: number, height?: number }} [opts]
 * @returns {HTMLImageElement}
 */
export function createDecorativeCharacterImg(_pose, opts = {}) {
    const img = document.createElement('img');
    img.alt = '';
    img.hidden = true;
    img.setAttribute('aria-hidden', 'true');
    img.className = opts.className || 'brand-character-img';
    return img;
}

/**
 * Single tip character + short bubble for narrow panels (AI / QA / Review / TM / Glossary).
 * Caller must only append while idle; omit entirely when hasData.
 * @param {{
 *   bubbleKey: string,
 *   pose?: BrandPose,
 *   className?: string,
 *   layout?: 'vertical'|'horizontal',
 *   characterSide?: 'start'|'end',
 *   faceEnd?: boolean
 * }} options
 * @returns {HTMLElement}
 */
export function buildTipCharacterBlock({
    bubbleKey,
    pose,
    className = 'brand-tip-block',
    layout = 'vertical',
    characterSide = 'start',
    faceEnd = false
}) {
    const wrap = document.createElement('div');
    wrap.className = className;

    const group = document.createElement('div');
    if (layout === 'horizontal') {
        group.className =
            characterSide === 'end'
                ? 'brand-tip-group brand-tip-group--horizontal brand-tip-group--horizontal-end'
                : 'brand-tip-group brand-tip-group--horizontal';
    } else {
        group.className = 'brand-tip-group';
    }

    const bubble = document.createElement('div');
    bubble.className = 'brand-tip-bubble';
    const body = document.createElement('span');
    body.className = 'brand-tip-bubble-body';
    body.setAttribute('data-i18n', bubbleKey);
    body.textContent = t(bubbleKey);
    bubble.appendChild(body);

    // The tip is the sentence. There is no character illustration.
    void pose;
    void faceEnd;
    void characterSide;
    void layout;
    group.appendChild(bubble);
    wrap.appendChild(group);
    return wrap;
}

/**
 * Working-empty TM / glossary card: dashed drop target with a compact vertical tip.
 * Click or drop imports. Caller must only use this while the resource has zero units/terms.
 * @param {{
 *   bubbleKey: string,
 *   pose: BrandPose,
 *   faceEnd?: boolean Flip art toward the editor. Pablo stays unflipped; Rafa needs true.
 * }} options
 * @returns {HTMLElement}
 */
export function buildResourceEmptyState({
    bubbleKey,
    pose,
    faceEnd = false
}) {
    const wrap = document.createElement('div');
    wrap.className = 'resource-empty';

    const card = document.createElement('div');
    card.className = 'resource-empty-drop';

    const tip = buildTipCharacterBlock({
        bubbleKey,
        pose,
        className: 'brand-tip-block resource-empty-tip',
        layout: 'vertical',
        faceEnd
    });

    // Spoken copy lives in the bubble. At 700px the figure hides; the bubble stays.
    card.append(tip);
    wrap.append(card);
    return wrap;
}

/**
 * Mounts a tip block into an empty mount node once (TM / glossary empties).
 * @param {string} mountSelector
 * @param {Parameters<typeof buildTipCharacterBlock>[0]} options
 */
export function mountTipCharacterOnce(mountSelector, options) {
    const mount = document.querySelector(mountSelector);
    if (!mount || mount.querySelector('.brand-tip-block')) return;
    mount.appendChild(buildTipCharacterBlock(options));
}

/**
 * Clears idle landing tips (Pablo + Rafa duo).
 */
export function clearDropZoneLandingTips() {
    document.getElementById('drop-pablo-mount')?.replaceChildren();
    document.getElementById('drop-rafa-mount')?.replaceChildren();
    const dropZone = document.getElementById('main-drop-zone');
    dropZone?.classList.remove('has-drop-characters');
    dropZone?.querySelector('.drop-zone-hero-fallback')?.removeAttribute('aria-hidden');
}

/**
 * Idle landing: Pablo + Rafa energetic duo inside the dashed drop card.
 * Languages stay above the card (utility strip, not a mascot scene).
 */
export function mountDropZoneLandingTips() {
    const pabloMount = document.getElementById('drop-pablo-mount');
    const rafaMount = document.getElementById('drop-rafa-mount');
    const dropZone = document.getElementById('main-drop-zone');
    if (!pabloMount || !rafaMount || !dropZone) return;

    if (!pabloMount.querySelector('.brand-tip-block')) {
        pabloMount.appendChild(
            buildTipCharacterBlock({
                bubbleKey: 'editor_drop_bubble_action',
                pose: 'pablo_explicando2',
                className: 'brand-tip-block drop-landing-tip drop-landing-tip--pablo',
                layout: 'horizontal',
                characterSide: 'start',
                faceEnd: true
            })
        );
        const pabloBody = pabloMount.querySelector('.brand-tip-bubble-body');
        if (pabloBody) pabloBody.id = 'drop-pablo-bubble-body';
    }

    if (!rafaMount.querySelector('.brand-tip-block')) {
        rafaMount.appendChild(
            buildTipCharacterBlock({
                bubbleKey: 'editor_drop_bubble_privacy',
                pose: 'rafa_explicando2',
                className: 'brand-tip-block drop-landing-tip drop-landing-tip--rafa',
                layout: 'horizontal',
                // Bubble left, Rafa right — unflipped art faces the bubble.
                characterSide: 'end',
                faceEnd: false
            })
        );
        const rafaBody = rafaMount.querySelector('.brand-tip-bubble-body');
        if (rafaBody) rafaBody.id = 'drop-rafa-bubble-body';
    }
    dropZone.classList.add('has-drop-characters');
    dropZone.querySelector('.drop-zone-hero-fallback')?.setAttribute('aria-hidden', 'true');
}

/**
 * Fisher–Yates shuffle (mutates copy).
 * @template T
 * @param {T[]} items
 * @returns {T[]}
 */
export function shuffleCopy(items) {
    const arr = items.slice();
    for (let i = arr.length - 1; i > 0; i -= 1) {
        const j = Math.floor(Math.random() * (i + 1));
        const tmp = arr[i];
        arr[i] = arr[j];
        arr[j] = tmp;
    }
    return arr;
}

/**
 * Session-stable rotating index (no immediate repeat when advancing).
 * @param {string} storageKey
 * @param {number} length
 * @returns {number} next index to use
 */
export function nextSessionIndex(storageKey, length) {
    if (length <= 0) return 0;
    let idx = 0;
    try {
        idx = Number(sessionStorage.getItem(storageKey) || '0') || 0;
    } catch {
        idx = 0;
    }
    const current = ((idx % length) + length) % length;
    try {
        sessionStorage.setItem(storageKey, String((current + 1) % length));
    } catch {
        /* ignore */
    }
    return current;
}
