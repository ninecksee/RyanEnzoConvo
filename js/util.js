// Shared helpers used across pages.

function formatTime(totalSeconds) {
  if (totalSeconds == null || isNaN(totalSeconds)) return "0:00";
  const s = Math.max(0, Math.round(totalSeconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const mm = h > 0 ? String(m).padStart(2, "0") : String(m);
  const ss = String(sec).padStart(2, "0");
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

function formatDate(isoDate) {
  try {
    const d = new Date(isoDate + "T00:00:00");
    return d.toLocaleDateString(undefined, { year: "numeric", month: "long", day: "numeric" });
  } catch {
    return isoDate;
  }
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function slugify(str) {
  return String(str)
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40) || "conversation";
}

function randomHex(bytes = 3) {
  const arr = new Uint8Array(bytes);
  crypto.getRandomValues(arr);
  return Array.from(arr, (b) => b.toString(16).padStart(2, "0")).join("");
}

async function sha256Hex(text) {
  const enc = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest("SHA-256", enc);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

// Parses a single "mm:ss" or "h:mm:ss" (or plain seconds) label into
// seconds. Returns null if it doesn't look like a timestamp at all.
function parseTimestampLabel(str) {
  const trimmed = String(str).trim();
  if (!trimmed) return null;
  const bits = trimmed.split(":").map(Number);
  if (bits.some((n) => isNaN(n))) return null;
  if (bits.length === 3) return bits[0] * 3600 + bits[1] * 60 + bits[2];
  if (bits.length === 2) return bits[0] * 60 + bits[1];
  return bits[0];
}

function debounce(fn, wait) {
  let t;
  return (...args) => {
    clearTimeout(t);
    t = setTimeout(() => fn(...args), wait);
  };
}

function qs(name) {
  return new URLSearchParams(window.location.search).get(name);
}

// Base64-encode an ArrayBuffer without blowing the call stack on large files.
function arrayBufferToBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  let binary = "";
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function utf8ToBase64(str) {
  return arrayBufferToBase64(new TextEncoder().encode(str));
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = { parseTimestampLabel, formatTime, slugify };
}
