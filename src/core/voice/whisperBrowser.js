// src/core/voice/whisperBrowser.js
// Self-hosted lazy Whisper speech recognition + in-browser microphone capture.
// Loads runtime from ./voice/ only on demand so main bundle stays small and offline-ready.

import { clearVoiceSetUp } from './voicePrefs.js';

export const WHISPER_MODEL_ID = 'onnx-community/whisper-small';
export const WHISPER_MAX_RECORDING_MS = 45000;

const TARGET_SAMPLE_RATE = 16000;
const HALLUCINATION_LINE_RE = /^\s*(?:\[[^\]]{1,120}\]|\([^)]{1,120}\)|\*+\s*)\s*$/;
const INLINE_ARTIFACT_RE = /\[(?:BLANK_AUDIO|INAUDIBLE|MUSIC|SILENCE|MÚSICA|SILENCIO|MUSIK|MUSIQUE)\]|\((?:blank audio|silence|inaudible|música|musik|musique)\)/gi;

/** @type {Promise<any> | null} */
let pipelinePromise = null;
/** @type {any} */
let loadedPipeline = null;

/**
 * Strips known Whisper silence/artifact markers and normalizes spacing.
 * @param {string} raw
 * @returns {string}
 */
export function cleanWhisperTranscript(raw) {
    const text = String(raw ?? '').trim();
    if (!text) return '';
    if (HALLUCINATION_LINE_RE.test(text)) return '';
    return text
        .replace(INLINE_ARTIFACT_RE, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}

/**
 * Computes monotonic 0..100 integer progress across multi-file Hugging Face ONNX downloads.
 * Ignores non-ONNX metadata files so tiny JSON configs cannot lock progress at 100%.
 * @param {{ expectedFiles?: number }} [options]
 * @returns {(info: { status?: string, file?: string, loaded?: number, total?: number, progress?: number }) => number | null}
 */
export function createDownloadProgressTracker(options = {}) {
    const expectedFiles = Math.max(1, Number(options?.expectedFiles) || 1);
    /** @type {Map<string, { loaded: number, total: number, done: boolean }>} */
    const files = new Map();
    let maxPct = 0;

    return (info) => {
        if (!info || typeof info !== 'object') return null;
        const key = String(info.file || '');
        if (!key.toLowerCase().endsWith('.onnx')) {
            return null;
        }

        if (info.status === 'done') {
            const prev = files.get(key);
            if (prev && prev.total > 0) {
                files.set(key, { loaded: prev.total, total: prev.total, done: true });
            } else {
                files.set(key, { loaded: 100, total: 100, done: true });
            }
        } else if (typeof info.loaded === 'number' && typeof info.total === 'number' && info.total > 0) {
            const loaded = Math.min(info.loaded, info.total);
            files.set(key, { loaded, total: info.total, done: loaded >= info.total });
        } else if (typeof info.progress === 'number' && info.progress >= 0) {
            const approxTotal = 100;
            const loaded = Math.min(approxTotal, info.progress);
            files.set(key, { loaded, total: approxTotal, done: loaded >= approxTotal });
        } else {
            return null;
        }

        let loadedSum = 0;
        let totalSum = 0;
        let allDone = true;
        for (const entry of files.values()) {
            loadedSum += entry.loaded;
            totalSum += entry.total;
            if (!entry.done) allDone = false;
        }
        if (totalSum <= 0) return null;

        const missingFiles = files.size < expectedFiles;
        const effectiveTotal = missingFiles
            ? (totalSum * expectedFiles) / files.size
            : totalSum;

        let pct = Math.min(100, Math.max(0, Math.round((loadedSum / effectiveTotal) * 100)));
        if (missingFiles || !allDone) {
            pct = Math.min(99, pct);
        }
        if (pct > maxPct) maxPct = pct;
        return maxPct;
    };
}

/**
 * Best-effort cleanup of older Whisper model weights in CacheStorage when the model pin updates.
 * Never throws; ignores environments without Cache API.
 * @param {string} [activeModelId]
 */
export async function pruneOldWhisperCaches(activeModelId = WHISPER_MODEL_ID) {
    if (typeof caches === 'undefined' || typeof caches.open !== 'function') return;
    try {
        const cache = await caches.open('transformers-cache');
        const requests = await cache.keys();
        const deletions = [];
        for (const req of requests) {
            const url = String(req?.url || '');
            if (url.includes('whisper-') && !url.includes(activeModelId)) {
                deletions.push(cache.delete(req));
            }
        }
        if (deletions.length) {
            await Promise.all(deletions);
        }
    } catch {
        /* Ignore storage quota / private-browsing cache restrictions. */
    }
}

async function detectWebGpuAvailable() {
    if (typeof navigator === 'undefined' || !navigator.gpu?.requestAdapter) return false;
    try {
        const adapter = await navigator.gpu.requestAdapter();
        return Boolean(adapter);
    } catch {
        return false;
    }
}

async function importSelfHostedTransformers() {
    const runtimeUrl = new URL('./voice/transformers.min.js', window.location.href).href;
    // Runtime string URL + @vite-ignore keeps Rollup inlineDynamicImports from bundling Transformers.js.
    return import(/* @vite-ignore */ runtimeUrl);
}

/**
 * Returns true once the local Whisper pipeline has finished loading in memory.
 * @returns {boolean}
 */
export function isWhisperPipelineReady() {
    return Boolean(loadedPipeline);
}

/**
 * Checks whether the Whisper ONNX weights are already stored in the browser CacheStorage.
 * @param {string} [modelId]
 * @returns {Promise<boolean>}
 */
export async function hasCachedWhisperModel(modelId = WHISPER_MODEL_ID) {
    if (loadedPipeline) return true;
    if (typeof caches === 'undefined' || typeof caches.open !== 'function') return false;
    try {
        const cache = await caches.open('transformers-cache');
        const requests = await cache.keys();
        let onnxFiles = 0;
        for (const req of requests) {
            const url = String(req?.url || '');
            if (url.includes(modelId) && url.includes('.onnx')) {
                onnxFiles += 1;
            }
        }
        return onnxFiles >= 2;
    } catch {
        return false;
    }
}

/**
 * Returns exact disk usage for the Whisper CacheStorage bucket (`transformers-cache`).
 * Sums Content-Length headers and falls back to blob.size when absent.
 * @param {{ cacheStorage?: CacheStorage }} [env]
 * @returns {Promise<{ cached: boolean, totalBytes: number, fileCount: number }>}
 */
export async function getWhisperCacheUsage(env = {}) {
    const store = env.cacheStorage ?? (typeof caches !== 'undefined' ? caches : undefined);
    if (!store || typeof store.open !== 'function') {
        return { cached: false, totalBytes: 0, fileCount: 0 };
    }
    try {
        const cache = await store.open('transformers-cache');
        const requests = await cache.keys();
        let totalBytes = 0;
        let fileCount = 0;
        let onnxCount = 0;
        for (const req of requests) {
            const url = String(req?.url || '');
            if (!url) continue;
            fileCount += 1;
            if (url.includes('.onnx')) onnxCount += 1;
            const resp = await cache.match(req);
            if (!resp) continue;
            const contentLength = Number(resp.headers?.get?.('content-length'));
            if (Number.isFinite(contentLength) && contentLength > 0) {
                totalBytes += contentLength;
            } else if (typeof resp.clone === 'function') {
                try {
                    const blob = await resp.clone().blob();
                    totalBytes += Number(blob?.size) || 0;
                } catch {
                    /* ignore unreadable cache response */
                }
            }
        }
        return {
            cached: onnxCount >= 2 || (fileCount > 0 && totalBytes > 0),
            totalBytes,
            fileCount
        };
    } catch {
        return { cached: false, totalBytes: 0, fileCount: 0 };
    }
}

/**
 * Deletes cached Whisper model weights and disposes any in-memory pipeline.
 * @param {{ cacheStorage?: CacheStorage }} [env]
 * @returns {Promise<{ deletedBytes: number, deletedFiles: number }>}
 */
export async function clearWhisperCache(env = {}) {
    const usageBefore = await getWhisperCacheUsage(env);
    const pipelineToDispose = loadedPipeline;
    loadedPipeline = null;
    pipelinePromise = null;
    if (pipelineToDispose && typeof pipelineToDispose.dispose === 'function') {
        try {
            await pipelineToDispose.dispose();
        } catch {
            /* ignore dispose errors */
        }
    }

    const store = env.cacheStorage ?? (typeof caches !== 'undefined' ? caches : undefined);
    if (store && typeof store.delete === 'function') {
        try {
            await store.delete('transformers-cache');
        } catch {
            /* fall back to per-entry deletion if cache.delete is restricted */
            try {
                const cache = await store.open('transformers-cache');
                const keys = await cache.keys();
                await Promise.all(keys.map((req) => cache.delete(req)));
            } catch {
                /* ignore */
            }
        }
    }

    clearVoiceSetUp();
    return {
        deletedBytes: usageBefore.totalBytes,
        deletedFiles: usageBefore.fileCount
    };
}

/**
 * Loads (and caches in-memory) the local ASR pipeline using self-hosted ONNX/WASM runtime.
 * Clears its singleton promise on failure so the user can retry cleanly.
 * @param {{ onProgress?: (update: { pct: number | null, cached: boolean }) => void }} [options]
 */
export async function ensureWhisperPipeline(options = {}) {
    if (loadedPipeline) {
        options.onProgress?.({ pct: 100, cached: true, downloading: false });
        return loadedPipeline;
    }
    if (pipelinePromise) {
        options.onProgress?.({ pct: 100, cached: true, downloading: false });
        return pipelinePromise;
    }

    const onProgress = typeof options.onProgress === 'function' ? options.onProgress : () => {};

    pipelinePromise = (async () => {
        const mod = await importSelfHostedTransformers();
        const { pipeline, env } = mod;

        env.allowLocalModels = false;
        env.allowRemoteModels = true;
        if (env.backends?.onnx?.wasm) {
            env.backends.onnx.wasm.wasmPaths = new URL('./voice/', window.location.href).href;
        }

        const trackProgress = createDownloadProgressTracker({ expectedFiles: 2 });
        let sawDownload = false;
        const progress_callback = (info) => {
            const fileKey = String(info?.file || '').toLowerCase();
            if (fileKey.endsWith('.onnx')) {
                const isPartialProgress = info?.status === 'progress' && (
                    (typeof info?.loaded === 'number' && typeof info?.total === 'number' && info.loaded < info.total) ||
                    (typeof info?.progress === 'number' && info.progress < 100)
                );
                if (info?.status === 'download' || isPartialProgress) {
                    sawDownload = true;
                }
            }
            const pct = trackProgress(info);
            if (pct !== null) {
                onProgress({ pct, cached: !sawDownload && pct >= 100, downloading: sawDownload });
            }
        };

        const hasWebGpu = await detectWebGpuAvailable();
        let asr;
        if (hasWebGpu) {
            try {
                asr = await pipeline('automatic-speech-recognition', WHISPER_MODEL_ID, {
                    device: 'webgpu',
                    dtype: {
                        encoder_model: 'q4',
                        decoder_model_merged: 'q4'
                    },
                    progress_callback
                });
            } catch {
                asr = null;
            }
        }

        if (!asr) {
            asr = await pipeline('automatic-speech-recognition', WHISPER_MODEL_ID, {
                device: 'wasm',
                dtype: 'q8',
                progress_callback
            });
        }

        void pruneOldWhisperCaches(WHISPER_MODEL_ID);
        loadedPipeline = asr;
        onProgress({ pct: 100, cached: !sawDownload, downloading: sawDownload });
        return asr;
    })();

    try {
        return await pipelinePromise;
    } catch (err) {
        pipelinePromise = null;
        loadedPipeline = null;
        throw err;
    }
}

/**
 * Decodes a recorded audio Blob into 16 kHz mono Float32 PCM expected by Whisper.
 * @param {Blob} blob
 * @returns {Promise<Float32Array>}
 */
export async function decodeBlobTo16kMono(blob) {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    const OfflineCtx = window.OfflineAudioContext || window.webkitOfflineAudioContext;
    if (!AudioCtx || !OfflineCtx) {
        throw new Error('web_audio_unavailable');
    }

    const arrayBuffer = await blob.arrayBuffer();
    const audioCtx = new AudioCtx();
    let decoded;
    try {
        decoded = await audioCtx.decodeAudioData(arrayBuffer);
    } finally {
        await audioCtx.close().catch(() => {});
    }

    const frameCount = Math.max(1, Math.ceil(decoded.duration * TARGET_SAMPLE_RATE));
    const offline = new OfflineCtx(1, frameCount, TARGET_SAMPLE_RATE);
    const source = offline.createBufferSource();
    source.buffer = decoded;
    source.connect(offline.destination);
    source.start(0);
    const rendered = await offline.startRendering();
    return rendered.getChannelData(0);
}

/**
 * Returns true if the 16 kHz mono PCM buffer contains enough vocal energy above ambient noise
 * to merit running Whisper. Trims keystroke/click edges and rejects brief transients or steady hum.
 * @param {Float32Array} float32Audio
 * @param {number} [sampleRate]
 * @returns {boolean}
 */
export function hasDetectableSpeech(float32Audio, sampleRate = TARGET_SAMPLE_RATE) {
    if (!float32Audio || float32Audio.length === 0) return false;
    const trimEdges = float32Audio.length > sampleRate * 0.5;
    const sliceStart = trimEdges ? Math.min(float32Audio.length, Math.floor(sampleRate * 0.08)) : 0;
    const sliceEnd = trimEdges ? Math.max(sliceStart, float32Audio.length - Math.floor(sampleRate * 0.15)) : float32Audio.length;

    const frameSize = Math.max(1, Math.floor(sampleRate * 0.02));
    /** @type {number[]} */
    const frameRms = [];
    let peak = 0;

    for (let offset = sliceStart; offset + frameSize <= sliceEnd; offset += frameSize) {
        let sumSq = 0;
        for (let i = 0; i < frameSize; i += 1) {
            const sample = float32Audio[offset + i];
            const abs = sample < 0 ? -sample : sample;
            if (abs > peak) peak = abs;
            sumSq += sample * sample;
        }
        frameRms.push(Math.sqrt(sumSq / frameSize));
    }

    if (frameRms.length === 0 || peak < 0.035) return false;

    const sorted = [...frameRms].sort((a, b) => a - b);
    const p20 = sorted[Math.floor(sorted.length * 0.2)] || 0;
    const effectiveFloor = Math.min(p20, 0.025);
    const threshold = Math.max(0.015, effectiveFloor * 2.2);

    let activeFrames = 0;
    for (const rms of frameRms) {
        if (rms > threshold) {
            activeFrames += 1;
        }
    }
    return activeFrames >= 8;
}

/**
 * Creates a single-use microphone recorder with immediate track cleanup, optional live level metering,
 * and a safety duration cap.
 * @param {{ maxDurationMs?: number, onMaxDuration?: () => void, onLevel?: (level: number) => void }} [options]
 */
export function createMicRecorder(options = {}) {
    const maxDurationMs = Number.isFinite(options.maxDurationMs) && options.maxDurationMs > 0
        ? options.maxDurationMs
        : WHISPER_MAX_RECORDING_MS;
    const onMaxDuration = typeof options.onMaxDuration === 'function' ? options.onMaxDuration : () => {};
    const onLevel = typeof options.onLevel === 'function' ? options.onLevel : null;

    /** @type {MediaStream | null} */
    let stream = null;
    /** @type {MediaRecorder | null} */
    let recorder = null;
    /** @type {BlobPart[]} */
    let chunks = [];
    let maxTimer = null;
    let cancelled = false;
    let mimeType = '';
    /** @type {AudioContext | null} */
    let meterCtx = null;
    /** @type {MediaStreamAudioSourceNode | null} */
    let meterSource = null;
    /** @type {AnalyserNode | null} */
    let meterAnalyser = null;
    /** @type {number | null} */
    let meterRaf = null;

    function stopMeter() {
        if (meterRaf !== null && typeof cancelAnimationFrame === 'function') {
            cancelAnimationFrame(meterRaf);
            meterRaf = null;
        }
        if (meterSource) {
            try {
                meterSource.disconnect();
            } catch {
                /* ignore */
            }
            meterSource = null;
        }
        if (meterAnalyser) {
            try {
                meterAnalyser.disconnect();
            } catch {
                /* ignore */
            }
            meterAnalyser = null;
        }
        if (meterCtx) {
            const ctx = meterCtx;
            meterCtx = null;
            void ctx.close?.().catch(() => {});
        }
        if (onLevel) {
            onLevel(0);
        }
    }

    function stopTracks() {
        if (maxTimer) {
            clearTimeout(maxTimer);
            maxTimer = null;
        }
        stopMeter();
        if (stream) {
            for (const track of stream.getTracks()) {
                try {
                    track.stop();
                } catch {
                    /* ignore */
                }
            }
            stream = null;
        }
    }

    function pickSupportedMimeType() {
        if (typeof MediaRecorder === 'undefined' || typeof MediaRecorder.isTypeSupported !== 'function') {
            return '';
        }
        const candidates = [
            'audio/webm;codecs=opus',
            'audio/webm',
            'audio/ogg;codecs=opus',
            'audio/mp4'
        ];
        return candidates.find((type) => MediaRecorder.isTypeSupported(type)) || '';
    }

    async function start() {
        if (!navigator?.mediaDevices?.getUserMedia) {
            throw new Error('mic_unavailable');
        }
        stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        chunks = [];
        cancelled = false;
        mimeType = pickSupportedMimeType();
        recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
        recorder.addEventListener('dataavailable', (event) => {
            if (event.data && event.data.size > 0) {
                chunks.push(event.data);
            }
        });
        recorder.start(100);
        if (onLevel && typeof window !== 'undefined') {
            const AudioCtx = window.AudioContext || window.webkitAudioContext;
            if (AudioCtx) {
                try {
                    meterCtx = new AudioCtx();
                    meterSource = meterCtx.createMediaStreamSource(stream);
                    meterAnalyser = meterCtx.createAnalyser();
                    meterAnalyser.fftSize = 256;
                    meterAnalyser.smoothingTimeConstant = 0.7;
                    meterSource.connect(meterAnalyser);
                    const samples = new Uint8Array(meterAnalyser.fftSize);
                    const tick = () => {
                        if (!meterAnalyser) return;
                        meterAnalyser.getByteTimeDomainData(samples);
                        let sumSq = 0;
                        for (let i = 0; i < samples.length; i += 1) {
                            const norm = (samples[i] - 128) / 128;
                            sumSq += norm * norm;
                        }
                        const rms = Math.sqrt(sumSq / samples.length);
                        onLevel(Math.min(1, Math.max(0, rms * 5)));
                        if (typeof requestAnimationFrame === 'function') {
                            meterRaf = requestAnimationFrame(tick);
                        }
                    };
                    if (typeof requestAnimationFrame === 'function') {
                        meterRaf = requestAnimationFrame(tick);
                    }
                } catch {
                    stopMeter();
                }
            }
        }
        maxTimer = setTimeout(() => {
            onMaxDuration();
        }, maxDurationMs);
    }

    async function stop() {
        const activeRecorder = recorder;
        recorder = null;
        if (!activeRecorder) {
            stopTracks();
            return new Float32Array(0);
        }

        const blob = await new Promise((resolve) => {
            const finish = () => {
                stopTracks();
                const type = mimeType || activeRecorder.mimeType || 'audio/webm';
                resolve(new Blob(chunks, { type }));
                chunks = [];
            };
            if (activeRecorder.state === 'inactive') {
                finish();
                return;
            }
            activeRecorder.addEventListener('stop', finish, { once: true });
            try {
                activeRecorder.stop();
            } catch {
                finish();
            }
        });

        if (cancelled || !blob || blob.size === 0) {
            return new Float32Array(0);
        }
        return decodeBlobTo16kMono(blob);
    }

    function cancel() {
        cancelled = true;
        const activeRecorder = recorder;
        recorder = null;
        if (activeRecorder && activeRecorder.state !== 'inactive') {
            try {
                activeRecorder.stop();
            } catch {
                /* ignore */
            }
        }
        stopTracks();
        chunks = [];
    }

    return { start, stop, cancel };
}

/**
 * Runs local Whisper transcription on 16 kHz mono audio with an explicit language.
 * @param {Float32Array} float32Audio
 * @param {{ language: string, onProgress?: (update: { pct: number | null, cached: boolean }) => void }} options
 * @returns {Promise<string>}
 */
export async function transcribeAudioFloat32(float32Audio, options) {
    if (!hasDetectableSpeech(float32Audio)) return '';
    const language = String(options?.language || 'english').trim().toLowerCase() || 'english';
    const asr = await ensureWhisperPipeline({ onProgress: options?.onProgress });
    const result = await asr(float32Audio, {
        language,
        task: 'transcribe'
    });
    return cleanWhisperTranscript(result?.text || '');
}
