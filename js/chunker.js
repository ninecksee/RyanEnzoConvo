// Handles large-file transcription in the browser:
//   1. Lazily loads ffmpeg.wasm (only when a file actually needs chunking).
//   2. Transcodes the file's audio to a fixed-bitrate mono mp3 "working
//      master" (transcription-only — never stored or shown to the user).
//   3. Splits that master into pieces under OpenAI's 25MB request limit.
//   4. Transcribes each piece (with retry/backoff), sequentially, so
//      ordering is deterministic.
//   5. Stitches the per-chunk segments back into one ordered transcript.
//   6. Deletes every temporary chunk/master file, success or failure —
//      only the caller's original File is ever persisted (that happens
//      later, in admin.js's publish step).
//
// transcribeLargeFile() returns the same shape as transcribeAudio() in
// openai.js: { segments, duration }.

const OPENAI_TRANSCRIBE_LIMIT_BYTES = 25 * 1024 * 1024;
const CHUNK_TARGET_BYTES = 20 * 1024 * 1024; // safety margin under the 25MB API limit
const WORKING_AUDIO_BITRATE_KBPS = 64; // mono, voice-quality — plenty for STT, keeps size predictable
const WORKING_AUDIO_BYTES_PER_SEC = (WORKING_AUDIO_BITRATE_KBPS * 1000) / 8;
const FFMPEG_CORE_BASE_URL = "https://unpkg.com/@ffmpeg/core@0.12.6/dist/umd";

let ffmpegSingleton = null;

async function loadFFmpeg(onProgress) {
  if (ffmpegSingleton) return ffmpegSingleton;
  if (onProgress) onProgress("Loading audio splitter (first time only, ~30MB, cached after)…");
  const { FFmpeg } = FFmpegWASM;
  const { toBlobURL } = FFmpegUtil;
  const ffmpeg = new FFmpeg();
  await ffmpeg.load({
    coreURL: await toBlobURL(`${FFMPEG_CORE_BASE_URL}/ffmpeg-core.js`, "text/javascript"),
    wasmURL: await toBlobURL(`${FFMPEG_CORE_BASE_URL}/ffmpeg-core.wasm`, "application/wasm")
  });
  ffmpegSingleton = ffmpeg;
  return ffmpeg;
}

function getMediaDuration(file) {
  return new Promise((resolve, reject) => {
    const el = document.createElement(file.type.startsWith("video") ? "video" : "audio");
    el.preload = "metadata";
    const url = URL.createObjectURL(file);
    el.src = url;
    el.onloadedmetadata = () => {
      const d = el.duration;
      URL.revokeObjectURL(url);
      resolve(d);
    };
    el.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("Could not read media duration — the file may be corrupt or an unsupported format."));
    };
  });
}

// Pure + testable: given a total duration, decide chunk boundaries so each
// chunk's working-audio export stays comfortably under the API limit.
function computeChunkPlan(totalDurationSeconds) {
  const chunkDurationSeconds = Math.max(60, Math.floor(CHUNK_TARGET_BYTES / WORKING_AUDIO_BYTES_PER_SEC));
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

async function fileToUint8Array(file) {
  const buf = await file.arrayBuffer();
  return new Uint8Array(buf);
}

async function transcribeLargeFile(file, apiKey, model, onProgress) {
  const duration = await getMediaDuration(file);
  const plan = computeChunkPlan(duration);
  const ffmpeg = await loadFFmpeg(onProgress);

  const inputName = `input.${(file.name.split(".").pop() || "dat").toLowerCase()}`;
  const masterName = "master.mp3";

  try {
    if (onProgress) onProgress("Extracting audio track for transcription…");
    await ffmpeg.writeFile(inputName, await fileToUint8Array(file));
    await ffmpeg.exec(["-i", inputName, "-vn", "-ac", "1", "-b:a", `${WORKING_AUDIO_BITRATE_KBPS}k`, masterName]);

    const chunkResults = [];
    for (const c of plan) {
      const chunkName = `chunk_${c.index}.mp3`;
      if (onProgress) onProgress(`Splitting part ${c.index + 1} of ${plan.length}…`);
      await ffmpeg.exec(["-ss", String(c.start), "-t", String(c.duration), "-i", masterName, "-c", "copy", chunkName]);

      const data = await ffmpeg.readFile(chunkName);
      const chunkBlob = new Blob([data.buffer], { type: "audio/mpeg" });
      const chunkFile = new File([chunkBlob], chunkName, { type: "audio/mpeg" });

      if (onProgress) onProgress(`Transcribing part ${c.index + 1} of ${plan.length}…`);
      const result = await withRetry(
        () => transcribeAudio(chunkFile, apiKey, model, () => {}),
        { attempts: 3 },
        onProgress
      );
      chunkResults.push({ index: c.index, chunkStart: c.start, segments: result.segments });

      await ffmpeg.deleteFile(chunkName);
    }

    return { segments: mergeChunkTranscripts(chunkResults), duration };
  } finally {
    // Clean up temp artifacts regardless of success or failure. Nothing
    // here is ever the file that gets published — only the caller's
    // original File object is persisted, later, by admin.js.
    try { await ffmpeg.deleteFile(inputName); } catch {}
    try { await ffmpeg.deleteFile(masterName); } catch {}
  }
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = { computeChunkPlan, mergeChunkTranscripts, OPENAI_TRANSCRIBE_LIMIT_BYTES, CHUNK_TARGET_BYTES };
}
