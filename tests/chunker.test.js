const test = require("node:test");
const assert = require("node:assert/strict");
const { computeChunkPlan, mergeChunkTranscripts, CHUNK_TARGET_BYTES } = require("../js/chunker.js");

test("computeChunkPlan covers the whole duration with no gaps or overlaps", () => {
  const plan = computeChunkPlan(5400); // 90 minutes
  assert.ok(plan.length >= 2, "a 90-minute file should need more than one chunk");
  let cursor = 0;
  for (const c of plan) {
    assert.equal(c.start, cursor);
    assert.ok(c.duration > 0);
    cursor += c.duration;
  }
  assert.equal(cursor, 5400);
});

test("computeChunkPlan returns a single chunk for short files", () => {
  const plan = computeChunkPlan(120); // 2 minutes
  assert.equal(plan.length, 1);
  assert.equal(plan[0].start, 0);
  assert.equal(plan[0].duration, 120);
});

test("computeChunkPlan keeps each chunk's estimated size under the target", () => {
  const plan = computeChunkPlan(10000);
  const bytesPerSec = CHUNK_TARGET_BYTES / Math.floor(CHUNK_TARGET_BYTES / (64000 / 8));
  for (const c of plan) {
    assert.ok(c.duration * bytesPerSec <= CHUNK_TARGET_BYTES + 1);
  }
});

test("mergeChunkTranscripts reassembles segments in correct chronological order regardless of input order", () => {
  const chunkResults = [
    { index: 1, chunkStart: 100, segments: [{ start: 0, end: 5, text: "second chunk, first line" }] },
    { index: 0, chunkStart: 0, segments: [
      { start: 0, end: 4, text: "first chunk, first line" },
      { start: 4, end: 9, text: "first chunk, second line" }
    ] }
  ];
  const merged = mergeChunkTranscripts(chunkResults);
  assert.deepEqual(merged.map((s) => s.text), [
    "first chunk, first line",
    "first chunk, second line",
    "second chunk, first line"
  ]);
  assert.deepEqual(merged.map((s) => s.start), [0, 4, 100]);
});

test("mergeChunkTranscripts offsets timestamps by each chunk's start time", () => {
  const chunkResults = [
    { index: 0, chunkStart: 0, segments: [{ start: 10, end: 12, text: "a" }] },
    { index: 1, chunkStart: 500, segments: [{ start: 3, end: 6, text: "b" }] },
    { index: 2, chunkStart: 1000, segments: [{ start: 1, end: 2, text: "c" }] }
  ];
  const merged = mergeChunkTranscripts(chunkResults);
  assert.deepEqual(merged, [
    { start: 10, end: 12, text: "a" },
    { start: 503, end: 506, text: "b" },
    { start: 1001, end: 1002, text: "c" }
  ]);
});
