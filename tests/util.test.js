const test = require("node:test");
const assert = require("node:assert/strict");
const { parseTimestampLabel, formatTime, slugify } = require("../js/util.js");

test("parseTimestampLabel parses mm:ss", () => {
  assert.equal(parseTimestampLabel("1:20"), 80);
  assert.equal(parseTimestampLabel("14:05"), 845);
});

test("parseTimestampLabel parses h:mm:ss", () => {
  assert.equal(parseTimestampLabel("1:02:15"), 3735);
});

test("parseTimestampLabel parses plain seconds", () => {
  assert.equal(parseTimestampLabel("45"), 45);
});

test("parseTimestampLabel rejects garbage", () => {
  assert.equal(parseTimestampLabel("not a time"), null);
  assert.equal(parseTimestampLabel(""), null);
});

test("formatTime is the inverse of parseTimestampLabel for whole seconds under an hour", () => {
  for (const s of [0, 5, 80, 845, 3599]) {
    assert.equal(parseTimestampLabel(formatTime(s)), s);
  }
});

test("slugify produces a safe, lowercase, dash-separated string", () => {
  assert.equal(slugify("Sunday Catch-Up!"), "sunday-catch-up");
  assert.equal(slugify(""), "conversation");
});
