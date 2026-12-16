// Parse Explain answers into Meaning / Tone / Tags.

import { pathToFileURL } from 'url';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(__dirname, '..');

const { parseExplainSections, shouldShowTagsSection } = await import(
    pathToFileURL(path.join(root, 'src/ui/aiExplainFormat.js')).href
);

function assert(cond, msg) {
    if (!cond) throw new Error(msg);
}

let passed = 0;
function check(cond, msg) {
    assert(cond, msg);
    passed += 1;
}

const parsed = parseExplainSections(
    'Meaning: A cowboy joke.\nTone: folksy.\nTags:\n<color=red> tints Demon red.\n<color=cyan> tints scroll cyan.'
);
check(parsed.length === 3, 'parses three sections');
check(parsed[0].id === 'meaning' && parsed[0].body === 'A cowboy joke.', 'meaning body');
check(parsed[1].id === 'tone' && parsed[1].body === 'folksy.', 'tone body');
check(parsed[2].id === 'tags' && parsed[2].body.includes('<color=red>'), 'tags keep following lines');

const es = parseExplainSections('Significado: Una broma.\nTono: informal.\nEtiquetas: ninguna');
check(es[0].id === 'meaning' && es[2].id === 'tags', 'accepts Spanish labels');

const unlabeled = parseExplainSections('Just a free paragraph.');
check(unlabeled.length === 1 && unlabeled[0].id === 'body', 'unlabeled fallback');

check(shouldShowTagsSection(parsed[2], true) === true, 'shows tags when source has markup');
check(shouldShowTagsSection(parsed[2], false) === false, 'hides tags when source has none');
check(
    shouldShowTagsSection({ id: 'tags', body: 'none' }, true) === false,
    'hides empty none-tags line'
);
check(
    shouldShowTagsSection({ id: 'tags', body: '' }, true) === false,
    'hides blank tags body'
);
check(parseExplainSections('').length === 0, 'empty input');

console.log(`aiExplainFormat: ${passed} checks passed`);
