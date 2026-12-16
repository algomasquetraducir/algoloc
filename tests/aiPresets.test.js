// Content-type presets for AI prompts.

import { pathToFileURL } from 'url';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(__dirname, '..');

const {
    AI_INSTRUCTION_PRESETS,
    DEFAULT_INSTRUCTION_PRESET_ID,
    getInstructionPreset,
    resolveInstructionPresetId
} = await import(pathToFileURL(path.join(root, 'src/core/ai/instructionPresets.js')).href);

function assert(cond, msg) {
    if (!cond) throw new Error(msg);
}

let passed = 0;
function check(cond, msg) {
    assert(cond, msg);
    passed += 1;
}

const ids = AI_INSTRUCTION_PRESETS.map((p) => p.id);
check(ids.join(',') === 'general,ui_software,game_dialogue,marketing,technical_docs,legal', 'six content types');
check(DEFAULT_INSTRUCTION_PRESET_ID === 'general', 'default is general');
check(resolveInstructionPresetId('neutral') === 'general', 'neutral aliases to general');
check(resolveInstructionPresetId('') === 'general', 'empty falls back to general');
check(resolveInstructionPresetId('formal') === 'general', 'unknown falls back to general');
check(getInstructionPreset('game_dialogue').id === 'game_dialogue', 'known id lookup');
check(getInstructionPreset('neutral').id === 'general', 'alias lookup');
check(getInstructionPreset(null).id === 'general', 'null lookup');

console.log(`aiPresets: ${passed} passed, 0 failed`);
