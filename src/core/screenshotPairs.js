// Groups dropped pictures into Source / Target pairs. A document is not a pair.

const IMAGE_EXT = new Set(['png', 'jpg', 'jpeg', 'webp', 'gif', 'svg']);
const PREFIX_NAME = /^(source|src|orig|original|target|tgt|trans|translated)[ _-]?(\d+)\.([a-z0-9]+)$/i;
const SUFFIX_NAME = /^(.+?)[ _-]+(source|src|orig|original|target|tgt|trans|translated)\.([a-z0-9]+)$/i;
const LANG_SUFFIX_NAME = /^(.+?)[ _-]+([a-z]{2}(?:-[a-z]{2})?)\.([a-z0-9]+)$/i;

const SOURCE_TOKENS = new Set(['source', 'src', 'orig', 'original']);
const LANG_CODES = new Set([
    'en', 'es', 'fr', 'de', 'it', 'pt', 'nl', 'pl', 'ru', 'ja', 'ko', 'zh',
    'ar', 'ca', 'eu', 'gl', 'sv', 'no', 'nb', 'da', 'fi', 'cs', 'tr', 'uk',
    'vi', 'th', 'id', 'hi', 'he', 'el', 'ro', 'hu', 'bg', 'hr', 'sk', 'sl',
    'sr', 'et', 'lv', 'lt'
]);

/**
 * Normalizes a side token to 'source' or 'target'.
 * @param {string} token
 * @returns {'source'|'target'}
 */
function normalizeSide(token) {
    return SOURCE_TOKENS.has(String(token).toLowerCase()) ? 'source' : 'target';
}

/**
 * Checks whether a language tag matches an option tag (full or 2-letter primary code).
 * @param {string} tag
 * @param {string} opt
 * @returns {boolean}
 */
function matchesLangOption(tag, opt) {
    if (!opt) return false;
    return tag === opt || tag.split('-')[0] === opt.split('-')[0];
}

/**
 * Picks which of two language tags represents the source screenshot.
 * @param {string} tagA
 * @param {string} tagB
 * @param {{ sourceLang?: string, targetLang?: string }} [options]
 * @returns {string}
 */
function resolveSourceLangTag(tagA, tagB, options = {}) {
    const srcOpt = String(options.sourceLang || '').trim().toLowerCase();
    const tgtOpt = String(options.targetLang || '').trim().toLowerCase();
    const aIsSrc = matchesLangOption(tagA, srcOpt);
    const bIsSrc = matchesLangOption(tagB, srcOpt);
    const aIsTgt = matchesLangOption(tagA, tgtOpt);
    const bIsTgt = matchesLangOption(tagB, tgtOpt);
    if ((aIsSrc && !bIsSrc) || (bIsTgt && !aIsTgt)) return tagA;
    if ((bIsSrc && !aIsSrc) || (aIsTgt && !bIsTgt)) return tagB;
    const aIsEn = tagA === 'en' || tagA.startsWith('en-');
    const bIsEn = tagB === 'en' || tagB.startsWith('en-');
    if (aIsEn && !bIsEn) return tagA;
    if (bIsEn && !aIsEn) return tagB;
    return tagA.localeCompare(tagB) <= 0 ? tagA : tagB;
}

/**
 * Pairs screenshot files by common naming conventions:
 * 1) Source_01 / Target_01 (including src/orig/tgt/trans prefixes)
 * 2) 01_source / 01_target or stem_src / stem_tgt
 * 3) stem_en / stem_es when exactly two ISO-639-1 language suffixes appear
 *
 * @param {Array<{ name: string }>} files
 * @param {{ sourceLang?: string, targetLang?: string }} [options]
 * @returns {{ pairs: Array<{ source: { name: string }, target: { name: string } }>, namedCount: number, incomplete: number }}
 */
export function pairScreenshotFiles(files, options = {}) {
    /** @type {Array<{ file: { name: string }, side: 'source'|'target', key: string }>} */
    const named = [];
    /** @type {Array<{ file: { name: string }, stem: string, tag: string }>} */
    const langCandidates = [];

    for (const file of files || []) {
        const name = String(file?.name || '');
        const prefixMatch = name.match(PREFIX_NAME);
        if (prefixMatch && IMAGE_EXT.has(prefixMatch[3].toLowerCase())) {
            named.push({
                file,
                side: normalizeSide(prefixMatch[1]),
                key: `0:${String(Number(prefixMatch[2])).padStart(2, '0')}`
            });
            continue;
        }
        const suffixMatch = name.match(SUFFIX_NAME);
        if (suffixMatch && IMAGE_EXT.has(suffixMatch[3].toLowerCase())) {
            const rawStem = suffixMatch[1].trim();
            const normalizedStem = /^\d+$/.test(rawStem)
                ? String(Number(rawStem)).padStart(2, '0')
                : rawStem.toLowerCase();
            named.push({
                file,
                side: normalizeSide(suffixMatch[2]),
                key: `1:${normalizedStem}`
            });
            continue;
        }
        const langMatch = name.match(LANG_SUFFIX_NAME);
        if (langMatch && IMAGE_EXT.has(langMatch[3].toLowerCase())) {
            const tag = langMatch[2].toLowerCase();
            const primary = tag.split('-')[0];
            if (LANG_CODES.has(primary)) {
                langCandidates.push({
                    file,
                    stem: langMatch[1].trim().toLowerCase(),
                    tag
                });
            }
        }
    }

    if (langCandidates.length > 0) {
        const distinctTags = [...new Set(langCandidates.map((item) => item.tag))];
        if (distinctTags.length === 2) {
            const sourceTag = resolveSourceLangTag(distinctTags[0], distinctTags[1], options);
            langCandidates.forEach((item) => {
                named.push({
                    file: item.file,
                    side: item.tag === sourceTag ? 'source' : 'target',
                    key: `2:${item.stem}`
                });
            });
        }
    }

    /** @type {Map<string, { source?: { name: string }, target?: { name: string } }>} */
    const groups = new Map();
    named.forEach((item) => {
        const group = groups.get(item.key) || {};
        group[item.side] = item.file;
        groups.set(item.key, group);
    });

    const pairs = [];
    let incomplete = 0;
    [...groups.entries()]
        .sort((a, b) => a[0].localeCompare(b[0], undefined, { numeric: true }))
        .forEach(([, group]) => {
            if (group.source && group.target) pairs.push({ source: group.source, target: group.target });
            else incomplete += 1;
        });

    return { pairs, namedCount: named.length, incomplete };
}

/**
 * @param {{ name?: string }|null|undefined} file
 * @returns {boolean}
 */
export function isImageFile(file) {
    const name = String(file?.name || '');
    const ext = name.includes('.') ? name.split('.').pop().toLowerCase() : '';
    return IMAGE_EXT.has(ext);
}

/**
 * Pictures open Screenshot LQA. Setup only when the names do not already pair.
 * @param {Array<{ name?: string }>} files
 * @param {{ sourceLang?: string, targetLang?: string }} [options]
 */
export function screenshotDropPlan(files, options = {}) {
    const images = (files || []).filter(isImageFile);
    const grouped = pairScreenshotFiles(images, options);
    const pairedCount = grouped.pairs.length * 2;
    const needsSetup = images.length > 0 && (grouped.incomplete > 0 || images.length !== pairedCount);
    return { images, ...grouped, needsSetup };
}
