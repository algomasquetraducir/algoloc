/**
 * Shared date-and-time stamp for welcome recents, memory Updated, and glossary Updated.
 * Same shape everywhere: "28 Sep, 14:11" (24-hour). Empty when there is no timestamp.
 *
 * @param {number} stamp
 * @param {string} [lang] BCP 47 or 'en' / 'es'; falls back to document lang
 * @returns {string}
 */
export function formatStamp(stamp, lang) {
    const time = Number(stamp || 0);
    if (!time) return '';
    const raw = lang || (typeof document !== 'undefined' ? document.documentElement.lang : '') || 'en';
    const locale = String(raw).toLowerCase().startsWith('es') ? 'es' : 'en';
    return new Intl.DateTimeFormat(locale, {
        day: 'numeric',
        month: 'short',
        hour: 'numeric',
        minute: '2-digit',
        hourCycle: 'h23'
    }).format(new Date(time));
}
