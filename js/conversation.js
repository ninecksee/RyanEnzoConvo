// Logic for conversation.html: transcript, topic index, audio playback sync.

let CONV = null;
let AUDIO_EL = null;

function nearestSegmentIndex(seconds) {
  if (!CONV || !CONV.segments || !CONV.segments.length) return -1;
  let best = 0;
  let bestDiff = Infinity;
  CONV.segments.forEach((s, i) => {
    const diff = Math.abs(s.start - seconds);
    if (diff < bestDiff) { bestDiff = diff; best = i; }
  });
  return best;
}

function seekTo(seconds) {
  if (AUDIO_EL) {
    AUDIO_EL.currentTime = Math.max(0, seconds);
    AUDIO_EL.play().catch(() => {});
  }
  const idx = nearestSegmentIndex(seconds);
  if (idx >= 0) {
    const el = document.getElementById(`seg-${idx}`);
    if (el) el.scrollIntoView({ behavior: "smooth", block: "center" });
  }
}

function topicIndexHtml() {
  const topics = CONV.topics || [];
  if (!topics.length) return `<p class="hint">No topics extracted for this conversation.</p>`;
  return topics.map((t) => {
    const chips = (t.timestamps || [])
      .map((ts) => `<span class="chip timestamp" data-seek="${ts}">${formatTime(ts)}</span>`)
      .join(" ");
    return `
      <div class="topic-index-item">
        <div class="topic-name">${escapeHtml(t.name)}</div>
        <div class="chip-row">${chips}</div>
      </div>
    `;
  }).join("");
}

function segmentHtml(seg, i) {
  return `
    <div class="segment" id="seg-${i}" data-start="${seg.start}" data-index="${i}">
      <div class="ts">${formatTime(seg.start)}</div>
      <div class="txt">${escapeHtml(seg.text)}</div>
    </div>
  `;
}

function renderTranscript() {
  const segs = CONV.segments || [];
  document.getElementById("transcriptList").innerHTML = segs.map(segmentHtml).join("");
}

function applyTranscriptSearch() {
  const q = document.getElementById("transcriptSearch").value.trim().toLowerCase();
  const rows = document.querySelectorAll("#transcriptList .segment");
  rows.forEach((row) => {
    const idx = Number(row.dataset.index);
    const text = CONV.segments[idx].text;
    if (!q) {
      row.classList.remove("hidden-by-search");
      row.querySelector(".txt").innerHTML = escapeHtml(text);
      return;
    }
    const lower = text.toLowerCase();
    if (lower.includes(q)) {
      row.classList.remove("hidden-by-search");
      const re = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi");
      row.querySelector(".txt").innerHTML = escapeHtml(text).replace(re, (m) => `<mark>${m}</mark>`);
    } else {
      row.classList.add("hidden-by-search");
    }
  });
}

function wireActiveSegmentTracking() {
  if (!AUDIO_EL) return;
  AUDIO_EL.addEventListener("timeupdate", () => {
    const t = AUDIO_EL.currentTime;
    const segs = CONV.segments || [];
    let activeIdx = -1;
    for (let i = 0; i < segs.length; i++) {
      const end = segs[i + 1] ? segs[i + 1].start : Infinity;
      if (t >= segs[i].start && t < end) { activeIdx = i; break; }
    }
    document.querySelectorAll("#transcriptList .segment.active").forEach((el) => el.classList.remove("active"));
    if (activeIdx >= 0) {
      const el = document.getElementById(`seg-${activeIdx}`);
      if (el) el.classList.add("active");
    }
  });
}

function wireClickToSeek() {
  document.addEventListener("click", (e) => {
    const chip = e.target.closest("[data-seek]");
    if (chip) { seekTo(Number(chip.dataset.seek)); return; }
    const seg = e.target.closest(".segment[data-start]");
    if (seg) { seekTo(Number(seg.dataset.start)); }
  });
}

function majorPointsHtml() {
  const points = CONV.majorPoints || [];
  if (!points.length) return "";
  return `
    <details class="major-points">
      <summary>Major points discussed</summary>
      <ul>
        ${points.map((p) => `<li>${escapeHtml(p)}</li>`).join("")}
      </ul>
    </details>
  `;
}

function audioBarHtml() {
  const parts = audioPartPaths(CONV);
  const hasTranscript = (CONV.segments || []).length > 0;
  if (!parts.length && !hasTranscript) return "";
  return `
    <div class="audio-bar">
      ${parts.length ? '<audio id="audioPlayer" controls preload="metadata"></audio>' : ""}
      <div class="row-actions" style="margin-top:8px; align-items:center;">
        ${parts.length ? '<button type="button" id="downloadBtn" class="secondary">Download original file</button>' : ""}
        ${hasTranscript ? '<button type="button" id="downloadTranscriptBtn" class="secondary">Download transcript (.txt)</button>' : ""}
        <span id="audioStatus" class="hint"></span>
      </div>
    </div>
  `;
}

async function setupAudioPlayer() {
  const parts = audioPartPaths(CONV);
  if (!parts.length || !AUDIO_EL) return;
  const statusEl = document.getElementById("audioStatus");

  if (parts.length === 1) {
    AUDIO_EL.src = parts[0];
    return;
  }

  // Multi-part file: rather than block playback until every part is
  // fetched, play from part 1 alone as soon as it's in (fast start), then
  // swap to the fully stitched file once the rest finish downloading in
  // the background — preserving position/play state at the swap, so the
  // only cost is a brief reload once, not a wait up front. Seeking past
  // what's loaded so far won't work until that swap completes.
  try {
    statusEl.textContent = `Loading part 1 of ${parts.length}…`;
    const type = guessAudioMimeType(CONV.audioFilename || parts[0]);
    const firstRes = await fetch(parts[0]);
    if (!firstRes.ok) throw new Error(`Could not load ${parts[0]} (HTTP ${firstRes.status})`);
    const blobs = [await firstRes.blob()];

    const partialUrl = URL.createObjectURL(new Blob(blobs, { type }));
    AUDIO_EL.src = partialUrl;
    statusEl.textContent = `Playable now — loading the rest in the background…`;

    for (let i = 1; i < parts.length; i++) {
      statusEl.textContent = `Loading part ${i + 1} of ${parts.length} in the background…`;
      const res = await fetch(parts[i]);
      if (!res.ok) throw new Error(`Could not load ${parts[i]} (HTTP ${res.status})`);
      blobs.push(await res.blob());
    }

    const fullUrl = URL.createObjectURL(new Blob(blobs, { type }));
    const wasPlaying = !AUDIO_EL.paused;
    const resumeAt = AUDIO_EL.currentTime;

    // Setting currentTime right after changing src is unreliable — the
    // browser hasn't loaded the new blob's metadata yet, so the seek can
    // be silently dropped and playback restarts from 0. Wait for
    // loadedmetadata first, then seek.
    await new Promise((resolve) => {
      AUDIO_EL.addEventListener("loadedmetadata", resolve, { once: true });
      AUDIO_EL.src = fullUrl;
    });
    AUDIO_EL.currentTime = resumeAt;
    if (wasPlaying) AUDIO_EL.play().catch(() => {});
    URL.revokeObjectURL(partialUrl);
    statusEl.textContent = "";
  } catch (e) {
    statusEl.textContent = `Couldn't load audio: ${e.message}`;
  }
}

function wireDownloadButton() {
  const btn = document.getElementById("downloadBtn");
  const statusEl = document.getElementById("audioStatus");
  if (!btn) return;
  btn.addEventListener("click", async () => {
    btn.disabled = true;
    try {
      await downloadOriginalFile(CONV, (i, total) => {
        if (statusEl) statusEl.textContent = total > 1 ? `Preparing download… part ${i + 1} of ${total}` : "Preparing download…";
      });
      if (statusEl) statusEl.textContent = "";
    } catch (e) {
      if (statusEl) statusEl.textContent = `Couldn't download: ${e.message}`;
    } finally {
      btn.disabled = false;
    }
  });
}

function wireTranscriptDownloadButton() {
  const btn = document.getElementById("downloadTranscriptBtn");
  const statusEl = document.getElementById("audioStatus");
  if (!btn) return;

  btn.addEventListener("click", () => {
    btn.disabled = true;
    try {
      const transcript = (CONV.segments || [])
        .map((segment) => `[${formatTime(segment.start)}] ${segment.text || ""}`)
        .join("\n");
      const filenameBase = String(CONV.title || CONV.id || "conversation")
        .replace(/[\\/:*?"<>|]+/g, "-")
        .trim() || "conversation";
      const url = URL.createObjectURL(new Blob([transcript], { type: "text/plain;charset=utf-8" }));
      triggerBrowserDownload(url, `${filenameBase}-transcript.txt`);
      setTimeout(() => URL.revokeObjectURL(url), 30000);
      if (statusEl) statusEl.textContent = "";
    } catch (e) {
      if (statusEl) statusEl.textContent = `Couldn't download transcript: ${e.message}`;
    } finally {
      btn.disabled = false;
    }
  });
}

function render() {
  const main = document.getElementById("mainArea");
  main.innerHTML = `
    <a class="back-link" href="index.html">&larr; All conversations</a>
    <div class="conv-header">
      <div class="conv-meta">${escapeHtml(formatDate(CONV.date))} &middot; ${formatTime(CONV.duration)}</div>
      <h1>${escapeHtml(CONV.title)}</h1>
    </div>

    <div class="summary-box">
      <h3>Summary</h3>
      <p>${escapeHtml(CONV.summary || "")}</p>
      ${majorPointsHtml()}
    </div>

    ${audioBarHtml()}

    <div class="layout">
      <div class="panel sticky">
        <h3>Topic Index</h3>
        <div id="topicIndex">${topicIndexHtml()}</div>
      </div>
      <div class="panel">
        <h3>Transcript</h3>
        <input type="text" id="transcriptSearch" class="transcript-search" placeholder="Find a word or phrase in this transcript…" />
        <div id="transcriptList"></div>
      </div>
    </div>
  `;

  AUDIO_EL = document.getElementById("audioPlayer");
  renderTranscript();
  wireActiveSegmentTracking();
  wireClickToSeek();
  wireDownloadButton();
  wireTranscriptDownloadButton();
  document.getElementById("transcriptSearch").addEventListener("input", debounce(applyTranscriptSearch, 100));
  setupAudioPlayer();
}

async function init() {
  if (window.APP_CONFIG && APP_CONFIG.siteTitle) {
    document.querySelector("#siteTitle a").textContent = APP_CONFIG.siteTitle;
  }
  const id = qs("id");
  if (!id) {
    document.getElementById("mainArea").innerHTML = `<div class="empty-state">No conversation specified.</div>`;
    return;
  }
  try {
    CONV = await loadConversation(id);
    document.title = `${CONV.title} — ${APP_CONFIG.siteTitle || "Conversations"}`;
    render();
  } catch (e) {
    document.getElementById("mainArea").innerHTML = `<div class="empty-state">Could not load this conversation.</div>`;
  }
}

init();
