// Style presets for AI prompts. Protocol rules stay immutable; presets only
// configure tested behavior. Users edit separate project instructions.

/**
 * @typedef {{ id: string, labelKey: string, instructionKey: string }} AiInstructionPreset
 */

export const DEFAULT_INSTRUCTION_PRESET_ID = 'general';

/** Legacy ids written before the content-type picker shipped. */
const PRESET_ALIASES = Object.freeze({
    neutral: 'general'
});

/** @type {readonly AiInstructionPreset[]} */
export const AI_INSTRUCTION_PRESETS = Object.freeze([
    {
        id: 'general',
        labelKey: 'ai_preset_general_label',
        instructionKey: 'ai_preset_general_instruction'
    },
    {
        id: 'ui_software',
        labelKey: 'ai_preset_ui_software_label',
        instructionKey: 'ai_preset_ui_software_instruction'
    },
    {
        id: 'game_dialogue',
        labelKey: 'ai_preset_game_dialogue_label',
        instructionKey: 'ai_preset_game_dialogue_instruction'
    },
    {
        id: 'marketing',
        labelKey: 'ai_preset_marketing_label',
        instructionKey: 'ai_preset_marketing_instruction'
    },
    {
        id: 'technical_docs',
        labelKey: 'ai_preset_technical_docs_label',
        instructionKey: 'ai_preset_technical_docs_instruction'
    },
    {
        id: 'legal',
        labelKey: 'ai_preset_legal_label',
        instructionKey: 'ai_preset_legal_instruction'
    }
]);

/**
 * Maps a stored or empty preset id onto a known content type.
 * @param {string} [presetId]
 * @returns {string}
 */
export function resolveInstructionPresetId(presetId) {
    const raw = String(presetId || '').trim();
    const aliased = PRESET_ALIASES[raw] || raw;
    if (AI_INSTRUCTION_PRESETS.some((p) => p.id === aliased)) return aliased;
    return DEFAULT_INSTRUCTION_PRESET_ID;
}

/**
 * @param {string} [presetId]
 * @returns {AiInstructionPreset}
 */
export function getInstructionPreset(presetId) {
    const id = resolveInstructionPresetId(presetId);
    return (
        AI_INSTRUCTION_PRESETS.find((p) => p.id === id) ||
        AI_INSTRUCTION_PRESETS[0]
    );
}
