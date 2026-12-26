// Groups dropped pictures into Source / Target pairs. A document is not a pair.

const IMAGE_EXT = new Set(['png', 'jpg', 'jpeg', 'webp', 'gif', 'svg']);
const PREFIX_NAME = /^(source|src|orig|original|origen|target|tgt|trans|translated|destino)[ _-]?(\d+)\.([a-z0-9]+)$/i;
const SUFFIX_NAME = /^(.+?)[ _-]+(source|src|orig|original|origen|target|tgt|trans|translated|destino)\.([a-z0-9]+)$/i;
const LANG_SUFFIX_NAME = /^(.+?)[ _-]+([a-z]{2}(?:-[a-z]{2})?)\.([a-z0-9]+)$/i;
const LANG_PREFIX_NAME = /^([a-z]{2}(?:-[a-z]{2})?)[ _-]+(.+?)\.([a-z0-9]+)$/i;

const SOURCE_TOKENS = new Set(['source', 'src', 'orig', 'original', 'origen']);
const SIDE_TOKENS = new Set(['source', 'src', 'orig', 'original', 'origen', 'target', 'tgt', 'trans', 'translated', 'destino']);
const LANG_DIR_SEGMENT = /^[a-z]{2}(?:-[a-z]{2})?$/i;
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
 * Normalizes a BCP-47 tag to canonical casing (e.g. `es-es` -> `es-ES`, `zh-hans` -> `zh-Hans`, `es-419` -> `es-419`).
 * @param {string} tag
 * @returns {string}
 */
function normalizeBcp47Tag(tag) {
    const raw = String(tag || '').trim();
    if (!raw) return '';
    return raw
        .split('-')
        .map((sub, idx) => {
            if (idx === 0) return sub.toLowerCase();
            if (/^[a-z]{2}$/i.test(sub)) return sub.toUpperCase();
            if (/^[a-z]{4}$/i.test(sub)) return sub[0].toUpperCase() + sub.slice(1).toLowerCase();
            return sub;
        })
        .join('-');
}

/**
 * Resolves language-tagged screenshot candidates when exactly two distinct language tags appear.
 * @param {Array<{ file: { name: string }, stem: string, tag: string }>} candidates
 * @param {string} keyPrefix
 * @param {{ sourceLang?: string, targetLang?: string }} options
 * @param {Array<{ file: { name: string }, side: 'source'|'target', key: string }>} named
 * @returns {{ sourceTag: string, targetTag: string }|null}
 */
function appendLangPairs(candidates, keyPrefix, options, named) {
    if (!candidates.length) return null;
    const distinctTags = [...new Set(candidates.map((item) => item.tag))];
    if (distinctTags.length !== 2) return null;
    const sourceTag = resolveSourceLangTag(distinctTags[0], distinctTags[1], options);
    const targetTag = distinctTags.find((tag) => tag !== sourceTag) || '';
    candidates.forEach((item) => {
        named.push({
            file: item.file,
            side: item.tag === sourceTag ? 'source' : 'target',
            key: `${keyPrefix}:${item.stem}`
        });
    });
    return {
        sourceTag: normalizeBcp47Tag(sourceTag),
        targetTag: normalizeBcp47Tag(targetTag)
    };
}

/**
 * Normalizes a relative leaf stem (stripping extension and zero-padding pure integers).
 * @param {string[]} relParts
 * @returns {string}
 */
function normalizeSubfolderStem(relParts) {
    if (!relParts.length) return '';
    const last = relParts[relParts.length - 1];
    const dot = last.lastIndexOf('.');
    const base = dot > 0 ? last.slice(0, dot) : last;
    const normalizedLeaf = /^\d+$/.test(base)
        ? String(Number(base)).padStart(2, '0')
        : base.toLowerCase();
    return [...relParts.slice(0, -1).map((seg) => seg.toLowerCase()), normalizedLeaf].join('/');
}

/**
 * Extracts pairing info from folder structure (e.g. `en/home.png`, `source/01.png`,
 * `LQA/en/onboarding/step1.png`) when filename rules did not match.
 * @param {{ name?: string, webkitRelativePath?: string, _relativePath?: string, relativePath?: string }} file
 * @returns {{ type: 'side', side: 'source'|'target', stem: string } | { type: 'lang', tag: string, stem: string } | null}
 */
function extractSubfolderPairing(file) {
    const rawPath = String(file?.webkitRelativePath || file?._relativePath || file?.relativePath || '').trim();
    if (!rawPath) return null;
    const parts = rawPath.split(/[/\\]+/).filter(Boolean);
    if (parts.length < 2) return null;
    const leaf = parts[parts.length - 1];
    const ext = leaf.includes('.') ? leaf.split('.').pop().toLowerCase() : '';
    if (!IMAGE_EXT.has(ext)) return null;

    for (let i = parts.length - 2; i >= 0; i--) {
        const seg = parts[i].trim();
        const lower = seg.toLowerCase();
        const relStem = normalizeSubfolderStem(parts.slice(i + 1));
        if (!relStem) continue;
        if (SIDE_TOKENS.has(lower)) {
            return { type: 'side', side: normalizeSide(lower), stem: relStem };
        }
        if (LANG_DIR_SEGMENT.test(lower)) {
            const primary = lower.split('-')[0];
            if (LANG_CODES.has(primary)) {
                return { type: 'lang', tag: lower, stem: relStem };
            }
        }
    }
    return null;
}

/**
 * Pairs screenshot files by common naming conventions:
 * 1) Source_01 / Target_01 (including src/orig/origen/tgt/trans/destino prefixes)
 * 2) 01_source / 01_target or stem_src / stem_tgt
 * 3) stem_en / stem_es or en_stem / es_stem when exactly two ISO-639-1 language tags appear
 * 4) Subfolders like source/home.png + target/home.png or en/home.png + es/home.png
 *
 * @param {Array<{ name: string, webkitRelativePath?: string, _relativePath?: string, relativePath?: string }>} files
 * @param {{ sourceLang?: string, targetLang?: string }} [options]
 * @returns {{ pairs: Array<{ source: { name: string }, target: { name: string } }>, namedCount: number, incomplete: number, detectedSourceLang: string, detectedTargetLang: string }}
 */
export function pairScreenshotFiles(files, options = {}) {
    /** @type {Array<{ file: { name: string }, side: 'source'|'target', key: string }>} */
    const named = [];
    /** @type {Array<{ file: { name: string }, stem: string, tag: string }>} */
    const langSuffixCandidates = [];
    /** @type {Array<{ file: { name: string }, stem: string, tag: string }>} */
    const langPrefixCandidates = [];
    /** @type {Array<{ file: { name: string }, stem: string, tag: string }>} */
    const langFolderCandidates = [];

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
                langSuffixCandidates.push({
                    file,
                    stem: langMatch[1].trim().toLowerCase(),
                    tag
                });
                continue;
            }
        }
        const langPrefixMatch = name.match(LANG_PREFIX_NAME);
        if (langPrefixMatch && IMAGE_EXT.has(langPrefixMatch[3].toLowerCase())) {
            const tag = langPrefixMatch[1].toLowerCase();
            const primary = tag.split('-')[0];
            const rawStem = langPrefixMatch[2].trim();
            if (LANG_CODES.has(primary) && rawStem) {
                const normalizedStem = /^\d+$/.test(rawStem)
                    ? String(Number(rawStem)).padStart(2, '0')
                    : rawStem.toLowerCase();
                langPrefixCandidates.push({
                    file,
                    stem: normalizedStem,
                    tag
                });
                continue;
            }
        }
        const folderMatch = extractSubfolderPairing(file);
        if (folderMatch) {
            if (folderMatch.type === 'side') {
                named.push({
                    file,
                    side: folderMatch.side,
                    key: `4:${folderMatch.stem}`
                });
            } else {
                langFolderCandidates.push({
                    file,
                    stem: folderMatch.stem,
                    tag: folderMatch.tag
                });
            }
        }
    }

    const suffixLang = appendLangPairs(langSuffixCandidates, '2', options, named);
    const prefixLang = appendLangPairs(langPrefixCandidates, '3', options, named);
    const folderLang = appendLangPairs(langFolderCandidates, '5', options, named);
    const detected = suffixLang || prefixLang || folderLang;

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

    return {
        pairs,
        namedCount: named.length,
        incomplete,
        detectedSourceLang: detected?.sourceTag || '',
        detectedTargetLang: detected?.targetTag || ''
    };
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
    const pairedSet = new Set();
    grouped.pairs.forEach((pair) => {
        pairedSet.add(pair.source);
        pairedSet.add(pair.target);
    });
    const unmatched = images.filter((file) => !pairedSet.has(file));
    const pairedCount = grouped.pairs.length * 2;
    const needsSetup = images.length > 0 && (grouped.incomplete > 0 || images.length !== pairedCount);
    return { images, ...grouped, unmatched, needsSetup };
}
