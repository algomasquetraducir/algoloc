// Shows a stored part-of-speech code as a category name.
// The value stays noun / verb / adj / adv so imports and TBX do not change.

import { t } from '../core/i18n.js';

const POS_LABEL_KEYS = {
    noun: 'add_term_pos_noun',
    n: 'add_term_pos_noun',
    verb: 'add_term_pos_verb',
    v: 'add_term_pos_verb',
    adj: 'add_term_pos_adj',
    adjective: 'add_term_pos_adj',
    a: 'add_term_pos_adj',
    adv: 'add_term_pos_adv',
    adverb: 'add_term_pos_adv'
};

/**
 * @param {string} pos
 * @returns {string}
 */
export function formatPartOfSpeech(pos) {
    const raw = String(pos ?? '').trim();
    if (!raw) return '';
    const key = POS_LABEL_KEYS[raw.toLowerCase()];
    return key ? t(key) : raw;
}
