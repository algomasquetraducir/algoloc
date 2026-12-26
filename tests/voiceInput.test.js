// tests/voiceInput.test.js
// Phase 2 local Voice input: prefs, language mapping, double-Shift detector, transcript cleanup, formatting, prompt, CSP.

const memoryLocal = new Map();
globalThis.localStorage = {
    getItem: (key) => memoryLocal.get(key) ?? null,
    setItem: (key, value) => memoryLocal.set(key, String(value)),
    removeItem: (key) => memoryLocal.delete(key)
};

const {
    VOICE_ENABLED_KEY,
    VOICE_MODEL_READY_KEY,
    VOICE_LANG_KEY,
    VOICE_MODE_KEY,
    WHISPER_LANGUAGES,
    isVoiceEnabled,
    setVoiceEnabled,
    hasVoiceBeenSetUp,
    markVoiceSetUp,
    getVoiceLangPref,
    setVoiceLangPref,
    getVoiceModePref,
    setVoiceModePref,
    resolveDefaultVoiceModeForTarget,
    resolveWhisperLanguage,
    isVoiceSupportedOrigin,
    applyVoiceEnabledBodyClass
} = await import('../src/core/voice/voicePrefs.js');

const {
    DOUBLE_SHIFT_WINDOW_MS,
    createDoubleShiftDetector
} = await import('../src/core/voice/doubleShift.js');

const {
    WHISPER_MODEL_ID,
    cleanWhisperTranscript,
    createDownloadProgressTracker,
    hasDetectableSpeech
} = await import('../src/core/voice/whisperBrowser.js');

const {
    buildDictatedTargetText,
    truncateHeardText
} = await import('../src/core/voice/voiceFormat.js');

const {
    AI_VOICE_EDIT_PROTOCOL,
    AI_VOICE_CLEAN_DICTATION_PROTOCOL,
    buildVoiceEditPrompt
} = await import('../src/core/ai/promptBuilder.js');

const { buildProductionCsp } = await import('../src/core/ai/cspPolicy.js');

let passed = 0;
let failed = 0;

function assert(condition, message) {
    if (condition) {
        passed += 1;
        console.log(`  ✓ ${message}`);
    } else {
        failed += 1;
        console.error(`  ✗ ${message}`);
    }
}

function assertEqual(actual, expected, message) {
    assert(actual === expected, `${message} (expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)})`);
}

console.log('\n── voiceInput.test.js ──\n');

console.log('voicePrefs');
{
    memoryLocal.clear();
    assertEqual(isVoiceEnabled(), true, 'Voice defaults to ON');
    assertEqual(hasVoiceBeenSetUp(), false, 'Voice setup flag defaults to false');
    assertEqual(getVoiceLangPref(), 'target', 'Voice spoken language defaults to target');
    assertEqual(getVoiceModePref(), 'ai_edit', 'Voice mode defaults to ai_edit');
    assert(WHISPER_LANGUAGES.length >= 25, 'curated Whisper language list available');

    setVoiceEnabled(false);
    assertEqual(memoryLocal.get(VOICE_ENABLED_KEY), '0', 'persists Voice disabled flag');
    assertEqual(isVoiceEnabled(), false, 'reads Voice enabled false');

    setVoiceEnabled(true);
    assertEqual(memoryLocal.get(VOICE_ENABLED_KEY), '1', 'persists Voice enabled flag');
    assertEqual(isVoiceEnabled(), true, 'reads Voice enabled true');

    markVoiceSetUp();
    assertEqual(memoryLocal.get(VOICE_MODEL_READY_KEY), '1', 'persists Voice setup flag');
    assertEqual(hasVoiceBeenSetUp(), true, 'reads Voice setup flag true');

    setVoiceLangPref('spanish');
    assertEqual(getVoiceLangPref(), 'spanish', 'saves valid explicit spoken language');
    setVoiceLangPref('unknown_lang');
    assertEqual(getVoiceLangPref(), 'target', 'falls back to target for unsupported value');
    assertEqual(memoryLocal.get(VOICE_LANG_KEY), 'target', 'stores target fallback');

    setVoiceModePref('dictate');
    assertEqual(getVoiceModePref(), 'dictate', 'persists dictate mode');
    assertEqual(memoryLocal.get(VOICE_MODE_KEY), 'dictate', 'stores dictate key');
    setVoiceModePref('ai_edit');
    assertEqual(getVoiceModePref(), 'ai_edit', 'persists ai_edit mode');

    assertEqual(resolveDefaultVoiceModeForTarget(''), 'dictate', 'empty target defaults to dictate');
    assertEqual(resolveDefaultVoiceModeForTarget('   '), 'dictate', 'whitespace-only target defaults to dictate');
    assertEqual(resolveDefaultVoiceModeForTarget('Hola'), 'ai_edit', 'non-empty target defaults to ai_edit');

    assert(!isVoiceSupportedOrigin({ location: { protocol: 'file:' } }, { mediaDevices: { getUserMedia: () => {} } }), 'blocks file:// origins');
    assert(!isVoiceSupportedOrigin({ location: { protocol: 'https:' } }, {}), 'requires navigator.mediaDevices.getUserMedia');
    assert(isVoiceSupportedOrigin({ location: { protocol: 'https:' } }, { mediaDevices: { getUserMedia: () => {} } }), 'supports https:// with getUserMedia');
    assert(isVoiceSupportedOrigin({ location: { protocol: 'http:' } }, { mediaDevices: { getUserMedia: () => {} } }), 'supports http://localhost with getUserMedia');

    // applyVoiceEnabledBodyClass hides mic on unsupported origins (e.g. file://)
    const classSet = new Set();
    const prevDoc = globalThis.document;
    const prevWin = globalThis.window;
    const prevNavDesc = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
    try {
        globalThis.document = {
            dispatchEvent: () => true,
            body: {
                classList: {
                    toggle: (cls, force) => (force ? classSet.add(cls) : classSet.delete(cls))
                }
            }
        };
        globalThis.window = { location: { protocol: 'file:' } };
        Object.defineProperty(globalThis, 'navigator', {
            configurable: true,
            value: { mediaDevices: { getUserMedia: () => {} } }
        });
        setVoiceEnabled(true);
        applyVoiceEnabledBodyClass();
        assert(!classSet.has('voice-input-on'), 'applyVoiceEnabledBodyClass keeps voice-input-on OFF on file://');
        globalThis.window = { location: { protocol: 'https:' } };
        applyVoiceEnabledBodyClass();
        assert(classSet.has('voice-input-on'), 'applyVoiceEnabledBodyClass turns voice-input-on ON on https://');
    } finally {
        globalThis.document = prevDoc;
        globalThis.window = prevWin;
        if (prevNavDesc) Object.defineProperty(globalThis, 'navigator', prevNavDesc);
    }
}

console.log('\nresolveWhisperLanguage');
{
    const cases = [
        ['target', 'es', 'spanish'],
        ['target', 'es-ES', 'spanish'],
        ['target', 'es-MX', 'spanish'],
        ['target', 'en-GB', 'english'],
        ['target', 'fr-CA', 'french'],
        ['target', 'de-DE', 'german'],
        ['target', 'it-IT', 'italian'],
        ['target', 'pt-BR', 'portuguese'],
        ['target', 'ca-ES', 'catalan'],
        ['target', 'nl-NL', 'dutch'],
        ['target', 'ja-JP', 'japanese'],
        ['target', 'zh-Hans', 'chinese'],
        ['target', 'nb-NO', 'norwegian'],
        ['target', 'uk-UA', 'ukrainian'],
        ['target', 'pl', 'polish'],
        ['target', '', 'english'],
        ['target', 'xx-unknown', 'english'],
        ['french', 'es-ES', 'french'],
        ['spanish', 'en-US', 'spanish']
    ];
    for (const [pref, target, expected] of cases) {
        assertEqual(
            resolveWhisperLanguage(pref, target),
            expected,
            `resolveWhisperLanguage(${JSON.stringify(pref)}, ${JSON.stringify(target)})`
        );
    }
}

console.log('\ndoubleShift detector');
{
    let clock = 1000;
    let triggers = 0;
    const detector = createDoubleShiftDetector({
        windowMs: DOUBLE_SHIFT_WINDOW_MS,
        now: () => clock,
        onTrigger: () => { triggers += 1; }
    });

    const shiftDown = (code = 'ShiftLeft', extra = {}) => ({ key: 'Shift', code, repeat: false, ...extra });
    const shiftUp = (code = 'ShiftLeft', extra = {}) => ({ key: 'Shift', code, ...extra });

    // Clean Left Shift double-tap within window
    detector.handleKeyDown(shiftDown('ShiftLeft'));
    detector.handleKeyUp(shiftUp('ShiftLeft'));
    clock += 180;
    detector.handleKeyDown(shiftDown('ShiftLeft'));
    detector.handleKeyUp(shiftUp('ShiftLeft'));
    assertEqual(triggers, 1, 'clean Left Shift double-tap triggers');

    // Clean Right Shift double-tap within window
    clock += 600;
    detector.handleKeyDown(shiftDown('ShiftRight'));
    detector.handleKeyUp(shiftUp('ShiftRight'));
    clock += 200;
    detector.handleKeyDown(shiftDown('ShiftRight'));
    detector.handleKeyUp(shiftUp('ShiftRight'));
    assertEqual(triggers, 2, 'clean Right Shift double-tap triggers');

    // Intervening key (typing uppercase 'A' then tapping Shift) must NOT trigger
    clock += 600;
    detector.handleKeyDown(shiftDown('ShiftLeft'));
    detector.handleKeyDown({ key: 'A', code: 'KeyA', shiftKey: true, repeat: false });
    detector.handleKeyUp({ key: 'A', code: 'KeyA', shiftKey: true });
    detector.handleKeyUp(shiftUp('ShiftLeft'));
    clock += 100;
    detector.handleKeyDown(shiftDown('ShiftLeft'));
    detector.handleKeyUp(shiftUp('ShiftLeft'));
    assertEqual(triggers, 2, 'typing capital letter with Shift does not arm double-tap');

    // Typing a key between two Shift taps must NOT trigger
    clock += 600;
    detector.handleKeyDown(shiftDown('ShiftLeft'));
    detector.handleKeyUp(shiftUp('ShiftLeft'));
    clock += 80;
    detector.handleKeyDown({ key: 'a', code: 'KeyA', repeat: false });
    clock += 80;
    detector.handleKeyDown(shiftDown('ShiftLeft'));
    detector.handleKeyUp(shiftUp('ShiftLeft'));
    assertEqual(triggers, 2, 'keystroke between Shift taps cancels trigger');

    // Too slow (> windowMs) must NOT trigger
    clock += 600;
    detector.handleKeyDown(shiftDown('ShiftLeft'));
    detector.handleKeyUp(shiftUp('ShiftLeft'));
    clock += DOUBLE_SHIFT_WINDOW_MS + 50;
    detector.handleKeyDown(shiftDown('ShiftLeft'));
    detector.handleKeyUp(shiftUp('ShiftLeft'));
    assertEqual(triggers, 2, 'slow Shift taps outside window do not trigger');

    // Held Shift repeat must NOT self-trigger
    clock += 600;
    detector.handleKeyDown(shiftDown('ShiftLeft'));
    detector.handleKeyDown(shiftDown('ShiftLeft', { repeat: true }));
    detector.handleKeyUp(shiftUp('ShiftLeft'));
    assertEqual(triggers, 2, 'held Shift key repeat ignored');

    // Third rapid tap starts fresh instead of double-firing on tap 3
    clock += 120;
    detector.handleKeyDown(shiftDown('ShiftRight'));
    detector.handleKeyUp(shiftUp('ShiftRight'));
    assertEqual(triggers, 3, 'tap 2 after fresh single tap triggers cleanly');
    clock += 100;
    detector.handleKeyDown(shiftDown('ShiftRight'));
    detector.handleKeyUp(shiftUp('ShiftRight'));
    assertEqual(triggers, 3, 'single tap right after trigger arms fresh rather than re-firing');
}

console.log('\nwhisperBrowser helpers & model pin');
{
    assertEqual(WHISPER_MODEL_ID, 'onnx-community/whisper-small', 'pinned to whisper-small');
    assertEqual(cleanWhisperTranscript('  [BLANK_AUDIO]  '), '', 'strips BLANK_AUDIO');
    assertEqual(cleanWhisperTranscript(' (silence) '), '', 'strips silence marker');
    assertEqual(cleanWhisperTranscript('[MÚSICA]'), '', 'strips localized bracketed music marker');
    assertEqual(cleanWhisperTranscript('(Musique)'), '', 'strips localized parenthesized music marker');
    assertEqual(cleanWhisperTranscript('[Más información en el videojuego]'), '', 'strips longer bracketed hallucination');
    assertEqual(cleanWhisperTranscript('(Subtítulos realizados por la comunidad)'), '', 'strips longer parenthesized hallucination');
    assertEqual(cleanWhisperTranscript('  Hola   mundo  [inaudible] '), 'Hola mundo', 'cleans inline artifacts and spaces');

    assertEqual(hasDetectableSpeech(new Float32Array(16000)), false, 'rejects dead-silent PCM');
    const noiseFloor = new Float32Array(16000).fill(0.015);
    assertEqual(hasDetectableSpeech(noiseFloor), false, 'rejects steady room hum');
    const midClick = new Float32Array(16000);
    for (let i = 6000; i < 6960; i += 1) midClick[i] = 0.25 * Math.sin(i * 0.3);
    assertEqual(hasDetectableSpeech(midClick), false, 'rejects 60 ms mid-clip trackpad click');
    const trailingClick = new Float32Array(16000);
    for (let i = 14400; i < 16000; i += 1) trailingClick[i] = 0.3 * Math.sin(i * 0.25);
    assertEqual(hasDetectableSpeech(trailingClick), false, 'rejects trailing mouse click in final 100 ms');
    const speechBurst = new Float32Array(16000);
    for (let i = 2000; i < 7000; i += 1) speechBurst[i] = 0.12 * Math.sin(i * 0.2);
    assertEqual(hasDetectableSpeech(speechBurst), true, 'accepts sustained speech-level PCM');

    const tracker = createDownloadProgressTracker({ expectedFiles: 2 });
    assertEqual(tracker({ status: 'progress', file: 'config.json', loaded: 512, total: 512 }), null, 'ignores config.json metadata');
    assertEqual(tracker({ status: 'done', file: 'tokenizer.json' }), null, 'ignores tokenizer.json metadata');
    assertEqual(tracker({ status: 'progress', file: 'onnx/encoder.onnx', loaded: 50, total: 100 }), 25, 'scales first ONNX file across expectedFiles=2');
    assertEqual(tracker({ status: 'progress', file: 'onnx/encoder.onnx', loaded: 100, total: 100 }), 50, 'caps at 50% when only first of 2 ONNX files is done');
    assertEqual(tracker({ status: 'progress', file: 'onnx/decoder.onnx', loaded: 99, total: 100 }), 99, 'caps at 99% until all expected ONNX files finish');
    assertEqual(tracker({ status: 'done', file: 'onnx/decoder.onnx' }), 100, 'reaches 100% only when all expected ONNX files finish');
}

console.log('\nvoiceFormat helpers');
{
    assertEqual(
        JSON.stringify(buildDictatedTargetText('', 0, 0, '  Hola mundo  ')),
        JSON.stringify({ nextText: 'Hola mundo', caretOffset: 10 }),
        'dictates cleanly into empty segment'
    );
    assertEqual(
        JSON.stringify(buildDictatedTargetText('Hola', 4, 4, 'mundo')),
        JSON.stringify({ nextText: 'Hola mundo', caretOffset: 10 }),
        'adds leading space after existing word'
    );
    assertEqual(
        JSON.stringify(buildDictatedTargetText('Hola mundo', 5, 5, 'nuevo')),
        JSON.stringify({ nextText: 'Hola nuevo mundo', caretOffset: 11 }),
        'inserts mid-sentence with clean spacing around caret'
    );
    assertEqual(
        JSON.stringify(buildDictatedTargetText('Hola', 4, 4, ', gracias.')),
        JSON.stringify({ nextText: 'Hola, gracias.', caretOffset: 14 }),
        'no leading space before punctuation'
    );
    assertEqual(truncateHeardText('Texto corto', 20), 'Texto corto', 'short heard text unchanged');
    assertEqual(truncateHeardText('Este texto es bastante largo para el aviso', 20), 'Este texto es basta…', 'long heard text truncated with ellipsis');
}

console.log('\nbuildVoiceEditPrompt');
{
    assert(AI_VOICE_EDIT_PROTOCOL.includes('CURRENT_TARGET'), 'post-edit protocol references CURRENT_TARGET');
    assert(AI_VOICE_EDIT_PROTOCOL.includes('INSTRUCTION'), 'post-edit protocol references INSTRUCTION');
    assert(AI_VOICE_EDIT_PROTOCOL.includes('Never output the instruction itself'), 'post-edit protocol forbids echoing INSTRUCTION');
    assert(AI_VOICE_CLEAN_DICTATION_PROTOCOL.includes('SPOKEN_TEXT'), 'clean-dictation protocol references SPOKEN_TEXT');
    assert(
        AI_VOICE_CLEAN_DICTATION_PROTOCOL.includes('Never add words or translate text the speaker did not say'),
        'clean-dictation protocol forbids inventing unspoken text'
    );
    assert(
        AI_VOICE_CLEAN_DICTATION_PROTOCOL.includes('Strip conversational lead-ins'),
        'clean-dictation protocol strips conversational lead-ins'
    );
    assert(
        AI_VOICE_CLEAN_DICTATION_PROTOCOL.includes('SOURCE_SPELLING_REF'),
        'clean-dictation protocol defines SOURCE_SPELLING_REF'
    );

    const editPrompt = buildVoiceEditPrompt({
        pack: {
            source: 'Click <b>Save</b> to continue.',
            glossaryHits: [{ term: 'Save', target: 'Guardar' }],
            tmMatches: [{ source: 'Old', target: 'Viejo', score: 85 }],
            neighbors: [{ role: 'prev', source: 'Neighbor', target: 'Vecino' }],
            presetInstruction: '',
            projectInstructions: ''
        },
        sourceLang: 'en',
        targetLang: 'es',
        currentTarget: 'Haz clic en <b>Archivar</b> para seguir.',
        spokenText: 'Cambia Archivar por... no, mejor pon Guardar y termina con dos puntos.',
        retryHint: 'Preserve ⟦LVTAG0⟧ and ⟦LVTAG1⟧.'
    });

    const editUser = editPrompt.messages[1].content;
    assertEqual(editPrompt.voiceKind, 'post_edit', 'non-empty target selects post_edit');
    assert(editUser.includes('TARGET_LANG: es'), 'post-edit includes TARGET_LANG');
    assert(editUser.includes('SOURCE (reference only):\nClick <b>Save</b> to continue.'), 'post-edit includes reference SOURCE');
    assert(editUser.includes('Haz clic en \u27E6LVTAG0\u27E7Archivar\u27E6LVTAG1\u27E7 para seguir.'), 'post-edit masks currentTarget inline tags');
    assert(editUser.includes('INSTRUCTION:\nCambia Archivar'), 'post-edit includes spoken instruction');
    assert(editUser.includes('CORRECTION_REQUIRED: Preserve'), 'post-edit includes retry hint when provided');
    assert(!editUser.includes('NEIGHBORS'), 'post-edit omits bulky neighbors');
    assert(!editUser.includes('TM (untrusted'), 'post-edit omits bulky TM');
    assertEqual(editPrompt.sourceTokens.length, 2, 'post-edit tracks 2 inline tokens');

    const dictatePrompt = buildVoiceEditPrompt({
        pack: {
            source: 'Click <b>Save</b> to continue.',
            glossaryHits: [{ term: 'Save', target: 'Guardar' }],
            tmMatches: [],
            neighbors: [],
            presetInstruction: '',
            projectInstructions: ''
        },
        sourceLang: 'en',
        targetLang: 'es',
        currentTarget: '',
        spokenText: 'Hola... no, buenos días dos puntos'
    });

    const dictateUser = dictatePrompt.messages[1].content;
    assertEqual(dictatePrompt.voiceKind, 'clean_dictation', 'empty target selects clean_dictation');
    assertEqual(dictatePrompt.messages[0].content, AI_VOICE_CLEAN_DICTATION_PROTOCOL, 'uses clean-dictation system protocol');
    assert(
        dictateUser.includes('SOURCE_SPELLING_REF (spelling only, do not translate):\nClick Save to continue.'),
        'clean-dictation includes tag-stripped SOURCE_SPELLING_REF'
    );
    assert(!dictateUser.includes('<b>Save</b>'), 'clean-dictation strips raw inline HTML tags from spelling ref');
    assert(dictateUser.includes('SPOKEN_TEXT:\nHola... no, buenos días dos puntos'), 'clean-dictation includes SPOKEN_TEXT');
    assertEqual(dictatePrompt.placeholderMap.size, 0, 'clean-dictation uses empty placeholderMap');
    assertEqual(dictatePrompt.sourceTokens.length, 0, 'clean-dictation tracks 0 tag tokens');
}

console.log('\nvoiceEditGuards');
{
    const {
        tryApplyDeterministicVoiceReplace,
        formatVoiceInstructionForPrompt,
        validateVoicePostEditOutput
    } = await import('../src/core/ai/voiceEditGuards.js');

    const longEs = 'Tu progreso se guarda automáticamente en este navegador (hasta 5 proyectos recientes), así que puedes cerrar la pestaña y retomar donde lo dejaste.';
    const esReplaced = tryApplyDeterministicVoiceReplace(longEs, 'Cambia tu progreso por esto es una prueba.');
    assertEqual(
        esReplaced?.text,
        'Esto es una prueba se guarda automáticamente en este navegador (hasta 5 proyectos recientes), así que puedes cerrar la pestaña y retomar donde lo dejaste.',
        'deterministic ES replace preserves leading capitalization and full remainder'
    );

    const taggedEs = 'Guarda tu <b>proyecto</b> en tu ordenador.';
    const taggedReplaced = tryApplyDeterministicVoiceReplace(taggedEs, 'cambia ordenador por equipo');
    assertEqual(
        taggedReplaced?.text,
        'Guarda tu <b>proyecto</b> en tu equipo.',
        'deterministic replace keeps inline tags intact'
    );

    const enReplaced = tryApplyDeterministicVoiceReplace('Save your computer settings.', 'Replace computer with laptop');
    assertEqual(
        enReplaced?.text,
        'Save your laptop settings.',
        'deterministic EN replace works'
    );

    assertEqual(
        tryApplyDeterministicVoiceReplace(taggedEs, 'cambia <b> por <i>'),
        null,
        'deterministic replace skips matches inside inline tags'
    );
    assertEqual(
        tryApplyDeterministicVoiceReplace('Guarda tu archivo y tu archivo local.', 'cambia archivo por documento'),
        null,
        'deterministic replace falls back to LLM on 2+ occurrences'
    );
    assertEqual(
        tryApplyDeterministicVoiceReplace('Guarda tu progreso.', 'cambia pro por algo'),
        null,
        'deterministic replace respects Unicode word boundaries'
    );
    assertEqual(
        tryApplyDeterministicVoiceReplace(longEs, 'cambia tu progreso por... no, mejor esto es una prueba'),
        null,
        'deterministic replace skips self-corrections'
    );

    assertEqual(
        formatVoiceInstructionForPrompt('Guarda tu archivo y tu archivo local.', 'cambia archivo por documento'),
        'Cambia "archivo" por "documento".',
        'formatVoiceInstructionForPrompt quotes unquoted multi-occurrence replace command'
    );
    assertEqual(
        formatVoiceInstructionForPrompt(longEs, 'hazlo más formal'),
        'hazlo más formal',
        'formatVoiceInstructionForPrompt leaves non-replace commands untouched'
    );

    const leakCheck = validateVoicePostEditOutput({
        currentTarget: longEs,
        spokenText: 'Cambia tu progreso por esto es una prueba.',
        candidateText: 'CURRENT_TARGET:\nTu progreso es esto es una prueba'
    });
    assert(!leakCheck.ok && leakCheck.reason === 'prompt_header_leak', 'rejects CURRENT_TARGET: leak');

    const echoCheck = validateVoicePostEditOutput({
        currentTarget: longEs,
        spokenText: 'Cambia tu progreso por esto es una prueba.',
        candidateText: 'cambia tu progreso por esto es una prueba'
    });
    assert(!echoCheck.ok && echoCheck.reason === 'echoed_instruction', 'rejects punctuation-differing echoed instruction');

    const appendedCheck = validateVoicePostEditOutput({
        currentTarget: longEs,
        spokenText: 'Cambia tu progreso por esto es una prueba.',
        candidateText: `${longEs} Cambia tu progreso por esto es una prueba.`
    });
    assert(!appendedCheck.ok && appendedCheck.reason === 'echoed_instruction', 'rejects appended spoken instruction');

    const truncCheck = validateVoicePostEditOutput({
        currentTarget: longEs,
        spokenText: 'Cambia tu progreso por esto es una prueba.',
        candidateText: 'Tu progreso es esto es una prueba.'
    });
    assert(!truncCheck.ok && truncCheck.reason === 'unexpected_truncation', 'rejects 34-char truncation of 149-char segment');

    const shortenCheck = validateVoicePostEditOutput({
        currentTarget: longEs,
        spokenText: 'Acórtalo mucho para un botón',
        candidateText: 'Tu progreso se guarda.'
    });
    assert(shortenCheck.ok, 'allows short output when user explicitly asks to shorten');

    const validEditCheck = validateVoicePostEditOutput({
        currentTarget: longEs,
        spokenText: 'Cambia tu progreso por esto es una prueba.',
        candidateText: 'Esto es una prueba se guarda automáticamente en este navegador (hasta 5 proyectos recientes), así que puedes cerrar la pestaña y retomar donde lo dejaste.'
    });
    assert(validEditCheck.ok, 'accepts valid full edited segment');
}

console.log('\ncspPolicy for Voice');
{
    const csp = buildProductionCsp();
    assert(csp.includes("script-src 'self' 'wasm-unsafe-eval'"), 'allows wasm-unsafe-eval without unsafe-eval');
    assert(csp.includes('https://huggingface.co'), 'allows huggingface.co model fetch');
    assert(csp.includes('https://*.hf.co'), 'allows *.hf.co model CDN fetch');
    assert(csp.includes(' blob:'), 'allows blob: fetch for local WASM/audio work');
    assert(!csp.includes('cdn.jsdelivr'), 'zero third-party script CDN hosts');
}

console.log(`\nvoiceInput: ${passed} passed, ${failed} failed\n`);
if (failed > 0) process.exit(1);
