// Parses the upload filename scheme: MM-DD-YYYY_Title.ext or MM-DD-YYYY-Title.ext
// Works in both the browser (attaches nothing global, just functions loaded via
// a <script> tag) and Node (for tests), via the module.exports guard at the bottom.

const FILENAME_PATTERN = /^(\d{2})-(\d{2})-(\d{4})[-_](.+)\.([a-zA-Z0-9]+)$/;

function isValidCalendarDate(month, day, year) {
  if (!Number.isInteger(month) || !Number.isInteger(day) || !Number.isInteger(year)) return false;
  if (year < 1000 || year > 9999) return false;
  if (month < 1 || month > 12) return false;
  // new Date(year, month, 0) gives the last day of `month` (1-indexed), which
  // accounts for 30/31-day months and leap years without a lookup table.
  const daysInMonth = new Date(year, month, 0).getDate();
  return day >= 1 && day <= daysInMonth;
}

function sanitizeTitle(raw) {
  const cleaned = String(raw)
    .replace(/[_]+/g, " ")
    .replace(/[\\/:*?"<>|]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return cleaned || "Untitled conversation";
}

// Returns { date: "YYYY-MM-DD", title, extension } or null if the filename
// doesn't match the scheme (or encodes an impossible calendar date).
function parseFilename(filename) {
  const m = FILENAME_PATTERN.exec(String(filename).trim());
  if (!m) return null;
  const [, mm, dd, yyyy, titleRaw, ext] = m;
  const month = Number(mm), day = Number(dd), year = Number(yyyy);
  if (!isValidCalendarDate(month, day, year)) return null;
  return {
    date: `${yyyy}-${mm}-${dd}`,
    title: sanitizeTitle(titleRaw),
    extension: ext.toLowerCase()
  };
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = { parseFilename, isValidCalendarDate, sanitizeTitle, FILENAME_PATTERN };
}
