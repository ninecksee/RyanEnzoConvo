const test = require("node:test");
const assert = require("node:assert/strict");
const { computeByteRanges, audioPartPaths, guessAudioMimeType, GITHUB_BLOB_SAFE_BYTES, createAdaptiveParts } = require("../js/media.js");

function tooLargeError() {
  const e = new Error("too large");
  e.tooLarge = true;
  return e;
}

test("computeByteRanges splits evenly with no gaps or overlaps", () => {
  const ranges = computeByteRanges(100, 40);
  assert.deepEqual(ranges, [
    { start: 0, end: 40 },
    { start: 40, end: 80 },
    { start: 80, end: 100 }
  ]);
});

test("computeByteRanges covers an exact multiple of the part size", () => {
  const ranges = computeByteRanges(80, 40);
  assert.deepEqual(ranges, [{ start: 0, end: 40 }, { start: 40, end: 80 }]);
});

test("computeByteRanges returns a single range when the file fits in one part", () => {
  const ranges = computeByteRanges(30, 40);
  assert.deepEqual(ranges, [{ start: 0, end: 30 }]);
});

test("computeByteRanges ranges reconstruct the exact original length with no gaps", () => {
  const totalBytes = 137 * 1024 * 1024 + 7; // arbitrary, not a clean multiple
  const ranges = computeByteRanges(totalBytes, GITHUB_BLOB_SAFE_BYTES);
  let cursor = 0;
  for (const r of ranges) {
    assert.equal(r.start, cursor);
    assert.ok(r.end - r.start <= GITHUB_BLOB_SAFE_BYTES);
    cursor = r.end;
  }
  assert.equal(cursor, totalBytes);
});

test("audioPartPaths normalizes a single string, an array, or nothing", () => {
  assert.deepEqual(audioPartPaths({ audio: "audio/a.mp3" }), ["audio/a.mp3"]);
  assert.deepEqual(audioPartPaths({ audio: ["audio/a.part0.mp3", "audio/a.part1.mp3"] }), ["audio/a.part0.mp3", "audio/a.part1.mp3"]);
  assert.deepEqual(audioPartPaths({}), []);
  assert.deepEqual(audioPartPaths(null), []);
});

test("guessAudioMimeType maps common extensions and falls back for unknown ones", () => {
  assert.equal(guessAudioMimeType("x.mp3"), "audio/mpeg");
  assert.equal(guessAudioMimeType("x.m4a"), "audio/mp4");
  assert.equal(guessAudioMimeType("x.wav"), "audio/wav");
  assert.equal(guessAudioMimeType("x.mp4"), "video/mp4");
  assert.equal(guessAudioMimeType("x.xyz"), "application/octet-stream");
});

test("createAdaptiveParts uploads whole parts as-is when the upload succeeds", async () => {
  const blob = new Blob([new Uint8Array(100).fill(1)]);
  const uploaded = [];
  const results = await createAdaptiveParts(blob, 50, async (slice) => {
    uploaded.push(slice.size);
    return `sha-${uploaded.length}`;
  });
  assert.deepEqual(uploaded, [50, 50]);
  assert.equal(results.length, 2);
  assert.equal(results[0].size + results[1].size, 100);
});

test("createAdaptiveParts halves a part that comes back too-large and retries, self-correcting the effective limit", async () => {
  const blob = new Blob([new Uint8Array(100).fill(1)]);
  const attempts = [];
  const results = await createAdaptiveParts(blob, 50, async (slice) => {
    attempts.push(slice.size);
    if (slice.size > 30) throw tooLargeError();
    return `sha-${attempts.length}`;
  }, { minBytes: 1 });

  // Both initial 50-byte parts should have been rejected and split into
  // 25-byte halves (<=30, so those succeed) — 4 parts covering all 100 bytes.
  assert.equal(results.length, 4);
  assert.deepEqual(results.map((r) => r.size), [25, 25, 25, 25]);
  const totalCovered = results.reduce((sum, r) => sum + r.size, 0);
  assert.equal(totalCovered, 100);
});

test("createAdaptiveParts gives up and rethrows once a part hits minBytes and still fails", async () => {
  const blob = new Blob([new Uint8Array(10).fill(1)]);
  await assert.rejects(
    () => createAdaptiveParts(blob, 10, async () => { throw tooLargeError(); }, { minBytes: 2 }),
    (e) => e.tooLarge === true
  );
});

test("createAdaptiveParts rethrows non-size errors immediately without retrying", async () => {
  const blob = new Blob([new Uint8Array(10).fill(1)]);
  let calls = 0;
  await assert.rejects(
    () => createAdaptiveParts(blob, 10, async () => { calls++; throw new Error("network down"); }),
    /network down/
  );
  assert.equal(calls, 1);
});
