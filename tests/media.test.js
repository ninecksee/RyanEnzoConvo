const test = require("node:test");
const assert = require("node:assert/strict");
const { computeByteRanges, audioPartPaths, guessAudioMimeType, GITHUB_BLOB_SAFE_BYTES } = require("../js/media.js");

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
