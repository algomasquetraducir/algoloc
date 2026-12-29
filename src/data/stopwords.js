// Common stopwords for term extraction. Other languages use frequency only.

/** @type {Record<string, string[]>} */
const LISTS = {
    en: [
        'a', 'an', 'the', 'and', 'or', 'but', 'if', 'then', 'else', 'when', 'at', 'by', 'for',
        'with', 'about', 'against', 'between', 'into', 'through', 'during', 'before', 'after',
        'above', 'below', 'to', 'from', 'up', 'down', 'in', 'out', 'on', 'off', 'over', 'under',
        'again', 'further', 'once', 'here', 'there', 'all', 'any', 'both', 'each', 'few', 'more',
        'most', 'other', 'some', 'such', 'no', 'nor', 'not', 'only', 'own', 'same', 'so', 'than',
        'too', 'very', 'can', 'will', 'just', 'don', 'should', 'now', 'is', 'are', 'was', 'were',
        'be', 'been', 'being', 'have', 'has', 'had', 'having', 'do', 'does', 'did', 'doing',
        'would', 'could', 'might', 'must', 'shall', 'of', 'as', 'that', 'this', 'these', 'those',
        'it', 'its', 'you', 'your', 'yours', 'he', 'him', 'his', 'she', 'her', 'hers', 'we', 'us',
        'our', 'ours', 'they', 'them', 'their', 'theirs', 'what', 'which', 'who', 'whom', 'whose',
        'where', 'why', 'how', 'also', 'into', 'onto', 'like', 'whenever', 'wherever', 'whatever',
        'whoever', 'anytime', 'anywhere', 'anything', 'anyone', 'anybody', 'everything', 'everyone',
        'everywhere', 'nothing', 'nobody', 'nowhere', 'something', 'someone', 'somewhere',
        'automatically', 'manually', 'still', 'even', 'ever', 'never', 'always', 'often',
        'usually', 'already', 'yet', 'without', 'within', 'across', 'around', 'along', 'since',
        'until', 'while', 'whether', 'though', 'although', 'because', 'instead', 'another',
        'every', 'either', 'neither', 'much', 'many', 'enough', 'however', 'therefore',
        'otherwise', 'besides', 'almost', 'really', 'actually', 'simply', 'easily', 'quickly',
        'directly', 'keep', 'keeps', 'kept', 'stay', 'stays', 'stayed', 'click', 'clicks',
        'clicking', 'press', 'presses', 'pressing', 'ctrl', 'cmd'
    ],
    es: [
        'el', 'la', 'los', 'las', 'un', 'una', 'unos', 'unas', 'y', 'o', 'pero', 'si', 'no', 'ni',
        'de', 'del', 'al', 'a', 'en', 'con', 'por', 'para', 'sin', 'sobre', 'entre', 'hasta',
        'desde', 'hacia', 'según', 'durante', 'mediante', 'como', 'que', 'qué', 'cual', 'cuál',
        'quien', 'quién', 'donde', 'dónde', 'cuando', 'cuándo', 'como', 'cómo', 'este', 'esta',
        'estos', 'estas', 'ese', 'esa', 'esos', 'esas', 'aquel', 'aquella', 'aquellos', 'aquellas',
        'esto', 'eso', 'aquello', 'yo', 'tú', 'el', 'ella', 'nosotros', 'vosotros', 'ellos', 'ellas',
        'me', 'te', 'se', 'nos', 'os', 'le', 'les', 'lo', 'mi', 'tu', 'su', 'nuestro', 'vuestro',
        'sus', 'mis', 'tus', 'es', 'son', 'era', 'eran', 'fue', 'fueron', 'ser', 'estar', 'está',
        'están', 'estaba', 'estaban', 'hay', 'haber', 'ha', 'han', 'había', 'más', 'menos', 'muy',
        'también', 'ya', 'aún', 'aun', 'solo', 'sólo', 'todo', 'toda', 'todos', 'todas', 'otro',
        'otra', 'otros', 'otras', 'mismo', 'misma', 'cada', 'alguno', 'alguna', 'algunos', 'algunas',
        'siempre', 'nunca', 'casi', 'todavía', 'luego', 'después', 'antes', 'mientras', 'aunque',
        'porque', 'además', 'entonces', 'ahora', 'aquí', 'allí', 'ahí', 'algo', 'nada', 'nadie',
        'alguien', 'cualquier', 'cualquiera', 'automáticamente', 'pulsa', 'pulsar', 'haz', 'clic',
        'ctrl', 'cmd'
    ],
    fr: [
        'le', 'la', 'les', 'un', 'une', 'des', 'du', 'de', 'et', 'ou', 'mais', 'si', 'ne', 'pas',
        'plus', 'moins', 'très', 'aussi', 'avec', 'sans', 'pour', 'par', 'sur', 'sous', 'dans',
        'en', 'au', 'aux', 'à', 'ce', 'cet', 'cette', 'ces', 'qui', 'que', 'quoi', 'dont', 'où',
        'quand', 'comment', 'pourquoi', 'je', 'tu', 'il', 'elle', 'nous', 'vous', 'ils', 'elles',
        'me', 'te', 'se', 'lui', 'leur', 'mon', 'ton', 'son', 'ma', 'ta', 'sa', 'mes', 'tes', 'ses',
        'notre', 'votre', 'leurs', 'est', 'sont', 'était', 'étaient', 'être', 'avoir', 'a', 'ont',
        'avait', 'avaient', 'fait', 'faire', 'tout', 'toute', 'tous', 'toutes', 'autre', 'autres',
        'même', 'mêmes', 'chaque', 'quelque', 'quelques', 'beaucoup', 'peu', 'ici', 'là'
    ],
    de: [
        'der', 'die', 'das', 'den', 'dem', 'des', 'ein', 'eine', 'einer', 'einem', 'einen', 'eines',
        'und', 'oder', 'aber', 'wenn', 'weil', 'als', 'auch', 'nur', 'noch', 'schon', 'nicht',
        'kein', 'keine', 'mit', 'ohne', 'für', 'von', 'zu', 'zum', 'zur', 'auf', 'in', 'im', 'an',
        'am', 'bei', 'nach', 'vor', 'über', 'unter', 'durch', 'gegen', 'um', 'aus', 'bei', 'ist',
        'sind', 'war', 'waren', 'sein', 'haben', 'hat', 'hatte', 'hatten', 'wird', 'werden', 'wurde',
        'wurden', 'kann', 'können', 'muss', 'müssen', 'soll', 'sollen', 'darf', 'dürfen', 'ich',
        'du', 'er', 'sie', 'es', 'wir', 'ihr', 'mich', 'dich', 'ihm', 'ihn', 'uns', 'euch', 'ihnen',
        'mein', 'dein', 'sein', 'unser', 'euer', 'ihr', 'dieser', 'diese', 'dieses', 'jener', 'jene',
        'welcher', 'welche', 'welches', 'was', 'wer', 'wo', 'wann', 'wie', 'warum', 'alle', 'alles',
        'andere', 'anderen', 'etwas', 'nichts', 'viel', 'mehr', 'weniger'
    ],
    it: [
        'il', 'lo', 'la', 'i', 'gli', 'le', 'un', 'uno', 'una', 'e', 'o', 'ma', 'se', 'non', 'di',
        'del', 'della', 'dei', 'delle', 'a', 'al', 'alla', 'ai', 'alle', 'da', 'dal', 'dalla', 'in',
        'nel', 'nella', 'nei', 'nelle', 'su', 'sul', 'sulla', 'per', 'con', 'senza', 'tra', 'fra',
        'come', 'che', 'chi', 'cui', 'dove', 'quando', 'perché', 'questo', 'questa', 'questi',
        'queste', 'quello', 'quella', 'quelli', 'quelle', 'io', 'tu', 'lui', 'lei', 'noi', 'voi',
        'loro', 'mi', 'ti', 'si', 'ci', 'vi', 'lo', 'la', 'li', 'le', 'mio', 'tuo', 'suo', 'nostro',
        'vostro', 'è', 'sono', 'era', 'erano', 'essere', 'avere', 'ha', 'hanno', 'aveva', 'avevano',
        'fare', 'fatto', 'più', 'meno', 'molto', 'poco', 'anche', 'già', 'ancora', 'solo', 'tutti',
        'tutto', 'altra', 'altro', 'altri', 'ogni', 'qualche', 'qui', 'là'
    ],
    pt: [
        'o', 'a', 'os', 'as', 'um', 'uma', 'uns', 'umas', 'e', 'ou', 'mas', 'se', 'não', 'de', 'do',
        'da', 'dos', 'das', 'em', 'no', 'na', 'nos', 'nas', 'por', 'para', 'com', 'sem', 'sobre',
        'entre', 'até', 'desde', 'como', 'que', 'quem', 'onde', 'quando', 'porque', 'este', 'esta',
        'estes', 'estas', 'esse', 'essa', 'esses', 'essas', 'aquele', 'aquela', 'aqueles', 'aquelas',
        'isto', 'isso', 'aquilo', 'eu', 'tu', 'ele', 'ela', 'nós', 'vós', 'eles', 'elas', 'me', 'te',
        'se', 'lhe', 'nos', 'vos', 'lhes', 'meu', 'teu', 'seu', 'nosso', 'vosso', 'minha', 'tua',
        'sua', 'é', 'são', 'era', 'eram', 'ser', 'estar', 'está', 'estão', 'estava', 'estavam',
        'haver', 'há', 'tem', 'têm', 'tendo', 'mais', 'menos', 'muito', 'pouco', 'também', 'já',
        'ainda', 'só', 'todo', 'toda', 'todos', 'todas', 'outro', 'outra', 'outros', 'outras',
        'mesmo', 'mesma', 'cada', 'algum', 'alguma', 'alguns', 'algumas'
    ]
};

/** @type {Map<string, Set<string>>} */
const CACHE = new Map();

/**
 * Stopwords for a language code (en, es-ES, fr_FR, …). Empty set when unknown.
 * @param {string} [lang]
 * @returns {Set<string>}
 */
export function stopwordsFor(lang) {
    const code = String(lang || '')
        .trim()
        .toLowerCase()
        .replace('_', '-')
        .split('-')[0];
    if (!code) return new Set();
    if (CACHE.has(code)) return CACHE.get(code);
    const list = LISTS[code];
    const set = new Set(list || []);
    CACHE.set(code, set);
    return set;
}
