// Handles storing large audio/video files as multiple GitHub-blob-sized
// pieces, and transparently putting them back together — both for
// completely gapless playback and for letting a visitor download the
// original file.
//
// Why: GitHub's "create blob" API (used to publish a file from the
// browser, see github.js) rejects a single blob well before its
// documented 100MB ceiling — in practice, comfortably under ~50MB raw.
// Files above that need to be split into several smaller committed
// files and reassembled at read time.
//
// The split is a plain byte-range split of the *original* file — no
// re-encoding, no awareness of the audio/video format. That's
// deliberate: arbitrary audio/video containers (mp4/m4a especially)
// can't be decoded starting mid-file, so the only format-agnostic way
// to guarantee perfectly seamless playback is to fetch every piece and
// reassemble the exact original bytes *before* handing anything to the
// <audio> element — never to play pieces back-to-back as separate
// sources.

// GitHub's actual blob-size ceiling is lower than its documented 100MB and
// isn't published (40MB has failed in practice) — start conservative;
// createAdaptiveParts() below handles anything this still overshoots.
const GITHUB_BLOB_SAFE_BYTES = 18 * 1024 * 1024;

const AUDIO_MIME_BY_EXTENSION = {
  mp3: "audio/mpeg",
  m4a: "audio/mp4",
  wav: "audio/wav",
  webm: "audio/webm",
  mp4: "video/mp4",
  mov: "video/quicktime",
  aac: "audio/aac",
  ogg: "audio/ogg",
  flac: "audio/flac"
};

function guessAudioMimeType(filename) {
  const ext = (String(filename).split(".").pop() || "").toLowerCase();
  return AUDIO_MIME_BY_EXTENSION[ext] || "application/octet-stream";
}

// Pure + testable: given a total size, decide non-overlapping,
// gap-free byte ranges no larger than maxPartBytes each.
function computeByteRanges(totalBytes, maxPartBytes) {
  if (totalBytes <= 0) return [{ start: 0, end: 0 }];
  const ranges = [];
  let offset = 0;
  while (offset < totalBytes) {
    const end = Math.min(totalBytes, offset + maxPartBytes);
    ranges.push({ start: offset, end });
    offset = end;
  }
  return ranges;
}

// Browser-only: slices a File/Blob into the parts computeByteRanges plans.
function splitBlobIntoParts(blob, maxPartBytes) {
  return computeByteRanges(blob.size, maxPartBytes).map((r) => blob.slice(r.start, r.end));
}

// GitHub's blob-creation API rejects content well under its documented
// 100MB ceiling in practice, and the real cutoff isn't published — rather
// than hardcode a guess and risk another round of 422s, this uploads each
// planned part via `uploadFn`, and on a "too large" rejection (uploadFn's
// rejection must carry `.tooLarge = true`, matching github.js) halves that
// specific part and retries each half, recursively, until every piece
// either succeeds or hits `minBytes`. Self-corrects to whatever the actual
// limit is instead of assuming one.
//
// uploadFn: (Blob) => Promise<sha>
// Returns [{ size, sha }, ...] in the original left-to-right byte order —
// callers derive sequential part paths from this array's length/order.
async function createAdaptiveParts(blob, initialMaxBytes, uploadFn, { minBytes = 1 * 1024 * 1024 } = {}) {
  const results = [];

  async function processSlice(slice) {
    try {
      const sha = await uploadFn(slice);
      results.push({ size: slice.size, sha });
    } catch (e) {
      if (e && e.tooLarge && slice.size > minBytes) {
        const mid = Math.floor(slice.size / 2);
        await processSlice(slice.slice(0, mid));
        await processSlice(slice.slice(mid));
      } else {
        throw e;
      }
    }
  }

  for (const initialSlice of splitBlobIntoParts(blob, initialMaxBytes)) {
    await processSlice(initialSlice);
  }
  return results;
}

// Pure + testable: normalizes a conversation's `audio` field (a single
// path string, an array of part paths, or absent) into a part-path array.
function audioPartPaths(conv) {
  if (!conv) return [];
  if (Array.isArray(conv.audio)) return conv.audio;
  if (conv.audio) return [conv.audio];
  return [];
}

async function fetchAndStitchParts(parts, onProgress) {
  const blobs = [];
  for (let i = 0; i < parts.length; i++) {
    if (onProgress) onProgress(i, parts.length);
    const res = await fetch(parts[i]);
    if (!res.ok) throw new Error(`Could not load ${parts[i]} (HTTP ${res.status})`);
    blobs.push(await res.blob());
  }
  return blobs;
}

// Returns a URL ready to hand to an <audio>/<video> element. A single-part
// file is streamed natively straight from its path (fast start, native
// seeking via HTTP range requests). A multi-part file is fully fetched and
// reassembled into one in-memory Blob first — slower to start, but the
// only way to guarantee there's no audible seam between parts, since
// audio/video containers generally can't be decoded starting mid-file.
async function getPlayableAudioUrl(conv, onProgress) {
  const parts = audioPartPaths(conv);
  if (!parts.length) return null;
  if (parts.length === 1) return parts[0];

  const blobs = await fetchAndStitchParts(parts, onProgress);
  const type = guessAudioMimeType(conv.audioFilename || parts[0]);
  return URL.createObjectURL(new Blob(blobs, { type }));
}

function triggerBrowserDownload(href, filename) {
  const a = document.createElement("a");
  a.href = href;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
}

// Downloads the original file as one piece, stitching multi-part storage
// back together first if needed. Single-part files download directly
// (no extra fetch/blob round-trip — the browser streams it to disk).
async function downloadOriginalFile(conv, onProgress) {
  const parts = audioPartPaths(conv);
  if (!parts.length) throw new Error("No audio file for this conversation.");
  const lastPartName = parts[parts.length - 1].split("/").pop();
  const filename = conv.audioFilename || lastPartName.replace(/\.part\d+\./, ".");

  if (parts.length === 1) {
    triggerBrowserDownload(parts[0], filename);
    return;
  }

  const blobs = await fetchAndStitchParts(parts, onProgress);
  const type = guessAudioMimeType(filename);
  const url = URL.createObjectURL(new Blob(blobs, { type }));
  triggerBrowserDownload(url, filename);
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = { GITHUB_BLOB_SAFE_BYTES, guessAudioMimeType, computeByteRanges, audioPartPaths, splitBlobIntoParts, createAdaptiveParts };
}
