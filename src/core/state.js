// src/core/state.js

/**
 * The global state (Single Source of Truth) of AlgoLoc.
 * No file should modify these variables directly, always use setState().
 */
const state = {
    // 1. Current Project Data
    documentBlocks: [],
    currentProjectId: null,
    currentFileId: null,
    projectFiles: [],
    currentFileName: 'translations',
    currentFileType: null,
    currentRawHtml: '',
    htmlNodeMap: [],
    htmlDoc: null,
    epubXhtmlMap: [],
    epubFiles: [],
    docxNodeMap: [],
    docxOriginalXml: '',
    docxHeaderFooterData: {},
    xlsxOriginalXml: '',
    xlsxInlineData: {},
    odtOriginalXml: '',
    odsOriginalXml: '',
    odpOriginalXml: '',
    mdOriginalContent: '',
    idmlOriginalContent: '',
    ditaOriginalContent: '',
    txtOriginalContent: '',
    spreadsheetGrid: null,
    xliffSourceLang: '',
    xliffTargetLang: '',
    xliffOriginalXml: '',
    rawSourceContent: '',

    // 2. App Configuration
    currentLanguage: 'en',

    // 3. Glossary (Terminology)
    glossary: [],
    glossarySourceLanguage: '',
    glossaryTargetLanguage: '',

    // 4. Translation Memory (TM)
    translationMemory: [],
    tmSourceLanguage: '',
    tmTargetLanguage: '',

    // 5. Editor and AI Context
    lastFocusedSegment: null,
    termsFoundInActiveSegment: new Set(),
    currentGlossaryLatestResults: [],
    currentTMLatestSearchResults: [],

    // 5b. AI pre-translate job lock (Phase 0b scaffold; UI in Phase D)
    aiJobLock: null,

    // 6. Undo History Stack (document-wide; segment undo is separate)
    undoStack: []
};

/**
 * Gets the current value of a state variable.
 * @param {string} [key] - The specific key to retrieve. If omitted, returns the whole object.
 * @returns {*} The requested value or state object.
 */
export function getState(key) {
    if (key) return state[key];
    // Return a shallow copy to prevent accidental direct mutations
    return { ...state };
}

/**
 * Updates one or more variables in the global state.
 * @param {Object} updates - An object with the keys and new values (e.g., { currentLanguage: 'en' })
 */
export function setState(updates) {
    Object.assign(state, updates);
}

/**
 * Resets the project state to its default values (used when creating a new project).
 * Clears every format field, including live HTML/EPUB DOM maps that must never linger.
 */
export function resetProjectState() {
    setState({
        documentBlocks: [],
        currentProjectId: null,
        currentFileId: null,
        projectFiles: [],
        currentFileName: 'translations',
        currentFileType: null,
        currentRawHtml: '',
        htmlNodeMap: [],
        htmlDoc: null,
        epubXhtmlMap: [],
        epubFiles: [],
        docxNodeMap: [],
        docxOriginalXml: '',
        docxHeaderFooterData: {},
        xlsxOriginalXml: '',
        xlsxInlineData: {},
        odtOriginalXml: '',
        odsOriginalXml: '',
        odpOriginalXml: '',
        mdOriginalContent: '',
        idmlOriginalContent: '',
        ditaOriginalContent: '',
        txtOriginalContent: '',
        spreadsheetGrid: null,
        xliffSourceLang: '',
        xliffTargetLang: '',
        xliffOriginalXml: '',
        rawSourceContent: '',
        glossary: [],
        glossarySourceLanguage: '',
        glossaryTargetLanguage: '',
        translationMemory: [],
        tmSourceLanguage: '',
        tmTargetLanguage: '',
        lastFocusedSegment: null,
        termsFoundInActiveSegment: new Set(),
        currentGlossaryLatestResults: [],
        currentTMLatestSearchResults: [],
        aiJobLock: null,
        undoStack: []
    });
}

// --- UNDO LOGIC ---

/**
 * Saves a "snapshot" of the current translation entries state.
 */
export function pushToUndoStack() {
    const currentEntries = state.documentBlocks;
    // Deep clone to avoid carrying over references
    const snapshot = JSON.parse(JSON.stringify(currentEntries));
    state.undoStack.push(snapshot);

    // Keep a maximum of 15 steps to prevent excessive RAM usage
    if (state.undoStack.length > 15) {
        state.undoStack.shift();
    }
}

/**
 * Retrieves the last saved "snapshot" and applies it to the current state.
 * @returns {boolean} True if successful, false if the stack was empty.
 */
export function popFromUndoStack() {
    if (state.undoStack.length > 0) {
        const previousEntries = state.undoStack.pop();
        setState({ documentBlocks: previousEntries });
        return true;
    }
    return false;
}
