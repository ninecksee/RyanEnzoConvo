const test = require("node:test");
const assert = require("node:assert/strict");
const { parseFilename, isValidCalendarDate, sanitizeTitle } = require("../js/filename.js");

test("parses underscore-separated MM-DD-YYYY_Title.ext", () => {
  const r = parseFilename("09-05-2026_Sunday Catchup.mp3");
  assert.deepEqual(r, { date: "2026-09-05", title: "Sunday Catchup", extension: "mp3" });
});

test("parses dash-separated MM-DD-YYYY-Title.ext", () => {
  const r = parseFilename("09-05-2026-Sunday Catchup.mp3");
  assert.deepEqual(r, { date: "2026-09-05", title: "Sunday Catchup", extension: "mp3" });
});

test("dash-separated title may itself contain dashes", () => {
  const r = parseFilename("01-02-2027-Road-Trip-Planning.m4a");
  assert.equal(r.date, "2027-01-02");
  assert.equal(r.title, "Road-Trip-Planning");
  assert.equal(r.extension, "m4a");
});

test("extension is taken from the last dot even if the title has dots", () => {
  const r = parseFilename("03-04-2026_My.Trip.Notes.wav");
  assert.equal(r.title, "My.Trip.Notes");
  assert.equal(r.extension, "wav");
});

test("rejects impossible calendar dates (month)", () => {
  assert.equal(parseFilename("13-01-2026_Title.mp3"), null);
});

test("rejects impossible calendar dates (day, incl. non-leap Feb 29)", () => {
  assert.equal(parseFilename("02-30-2026_Title.mp3"), null);
  assert.equal(parseFilename("02-29-2026_Title.mp3"), null); // 2026 is not a leap year
  assert.notEqual(parseFilename("02-29-2028_Title.mp3"), null); // 2028 is a leap year
});

test("falls back to null (needs-metadata) for names that don't match the scheme at all", () => {
  assert.equal(parseFilename("random-recording.mp3"), null);
  assert.equal(parseFilename("2026-09-05_Title.mp3"), null); // wrong date order
  assert.equal(parseFilename("Sunday chat.mp3"), null);
});

test("isValidCalendarDate handles leap years correctly", () => {
  assert.equal(isValidCalendarDate(2, 29, 2024), true);
  assert.equal(isValidCalendarDate(2, 29, 2023), false);
  assert.equal(isValidCalendarDate(2, 29, 2000), true); // divisible by 400
  assert.equal(isValidCalendarDate(2, 29, 1900), false); // divisible by 100, not 400
});

test("sanitizeTitle strips unsafe filename characters and normalizes whitespace", () => {
  assert.equal(sanitizeTitle("Road_Trip:  Budget/Notes"), "Road Trip Budget Notes");
  assert.equal(sanitizeTitle("   "), "Untitled conversation");
});
