// Handles large-file transcription using only native browser APIs — no
// external CDN/wasm dependency, nothing to download or hang on:
//   1. Decodes the file's audio via the Web Audio API.
//   2. Resamples it to mono 16kHz (the format Whisper is natively trained
//      on) using an OfflineAudioContext.
//   3. Slices the resulting PCM into pieces under OpenAI's 25MB request
//      limit and encodes each as a small WAV file.
//   4. Transcribes each piece (with retry/backoff), sequentially, so
//      ordering is deterministic.
//   5. Stitches the per-chunk segments back into one ordered transcript.
//
// Everything lives in memory for the duration of processing one file —
// nothing is ever written to disk. Only the caller's original File is
// persisted later, by admin.js's publish step.
//
// transcribeLargeFile() returns the same shape as transcribeAudio() in
// openai.js: { segments, duration }.

const OPENAI_TRANSCRIBE_LIMIT_BYTES = 25 * 1024 * 1024;
const TARGET_SAMPLE_RATE = 16000; // Whisper's native input rate
const BYTES_PER_SAMPLE = 2; // 16-bit PCM
const WAV_BYTES_PER_SEC = TARGET_SAMPLE_RATE * BYTES_PER_SAMPLE;
const CHUNK_TARGET_BYTES = 20 * 1024 * 1024; // safety margin under the 25MB API limit

async function decodeToMono16k(file, onProgress) {
  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  if (!AudioCtx) {
    throw new Error("This browser doesn't support the Web Audio API needed to process large files.");
  }

  if (onProgress) onProgress("Decoding audio…");
  const arrayBuffer = await file.arrayBuffer();
  const probeCtx = new AudioCtx();
  let decoded;
  try {
    decoded = await probeCtx.decodeAudioData(arrayBuffer.slice(0));
  } catch (e) {
    throw new Error("Couldn't decode this file's audio. Try converting it to MP3 or WAV first.");
  } finally {
    probeCtx.close();
  }

  if (onProgress) onProgress("Resampling for transcription…");
  const frameCount = Math.max(1, Math.ceil(decoded.duration * TARGET_SAMPLE_RATE));
  const offlineCtx = new OfflineAudioContext(1, frameCount, TARGET_SAMPLE_RATE);
  const src = offlineCtx.createBufferSource();
  src.buffer = decoded;
  src.connect(offlineCtx.destination);
  src.start(0);
  return offlineCtx.startRendering(); // AudioBuffer: 1 channel, TARGET_SAMPLE_RATE
}

function encodeWav(float32Samples, sampleRate) {
  const numSamples = float32Samples.length;
  const buffer = new ArrayBuffer(44 + numSamples * 2);
  const view = new DataView(buffer);

  const writeString = (offset, str) => {
    for (let i = 0; i < str.length; i++) view.setUint8(offset + i, str.charCodeAt(i));
  };

  writeString(0, "RIFF");
  view.setUint32(4, 36 + numSamples * 2, true);
  writeString(8, "WAVE");
  writeString(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * BYTES_PER_SAMPLE, true);
  view.setUint16(32, BYTES_PER_SAMPLE, true);
  view.setUint16(34, 16, true); // bits per sample
  writeString(36, "data");
  view.setUint32(40, numSamples * 2, true);

  let offset = 44;
  for (let i = 0; i < numSamples; i++) {
    const s = Math.max(-1, Math.min(1, float32Samples[i]));
    view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
    offset += 2;
  }
  return new Blob([buffer], { type: "audio/wav" });
}

// Pure + testable: given a total duration, decide chunk boundaries so each
// chunk's WAV export stays comfortably under the API limit.
function computeChunkPlan(totalDurationSeconds) {
  const chunkDurationSeconds = Math.max(30, Math.floor(CHUNK_TARGET_BYTES / WAV_BYTES_PER_SEC));
  const chunkCount = Math.max(1, Math.ceil(totalDurationSeconds / chunkDurationSeconds));
  const chunks = [];
  for (let i = 0; i < chunkCount; i++) {
    const start = i * chunkDurationSeconds;
    const duration = Math.min(chunkDurationSeconds, totalDurationSeconds - start);
    chunks.push({ index: i, start, duration });
  }
  return chunks;
}

// Pure + testable: merges per-chunk Whisper results into one ordered,
// correctly-offset transcript. chunkResults: [{ index, chunkStart, segments }]
function mergeChunkTranscripts(chunkResults) {
  const ordered = chunkResults.slice().sort((a, b) => a.index - b.index);
  const merged = [];
  for (const c of ordered) {
    for (const s of c.segments) {
      merged.push({ start: s.start + c.chunkStart, end: s.end + c.chunkStart, text: s.text });
    }
  }
  merged.sort((a, b) => a.start - b.start);
  return merged;
}

async function withRetry(fn, { attempts = 3, baseDelayMs = 1500 } = {}, onProgress) {
  let lastErr;
  for (let i = 0; i < attempts; i++) {
    try {
      return await fn();
    } catch (e) {
      lastErr = e;
      if (i < attempts - 1) {
        if (onProgress) onProgress(`Transient error, retrying (${e.message})…`);
        await new Promise((r) => setTimeout(r, baseDelayMs * Math.pow(2, i)));
      }
    }
  }
  throw lastErr;
}

async function transcribeLargeFile(file, apiKey, model, onProgress) {
  const rendered = await decodeToMono16k(file, onProgress);
  const samples = rendered.getChannelData(0);
  const sampleRate = rendered.sampleRate;
  const plan = computeChunkPlan(rendered.duration);

  const chunkResults = [];
  for (const c of plan) {
    const startSample = Math.round(c.start * sampleRate);
    const endSample = Math.min(samples.length, Math.round((c.start + c.duration) * sampleRate));
    const slice = samples.subarray(startSample, endSample);

    if (onProgress) onProgress(`Transcribing part ${c.index + 1} of ${plan.length}…`);
    const wavBlob = encodeWav(slice, sampleRate);
    const chunkFile = new File([wavBlob], `chunk_${c.index}.wav`, { type: "audio/wav" });

    const result = await withRetry(
      () => transcribeAudio(chunkFile, apiKey, model, () => {}),
      { attempts: 3 },
      onProgress
    );
    chunkResults.push({ index: c.index, chunkStart: c.start, segments: result.segments });
  }

  return { segments: mergeChunkTranscripts(chunkResults), duration: rendered.duration };
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = { computeChunkPlan, mergeChunkTranscripts, OPENAI_TRANSCRIBE_LIMIT_BYTES, CHUNK_TARGET_BYTES, WAV_BYTES_PER_SEC };
}
