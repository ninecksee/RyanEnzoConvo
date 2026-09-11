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
    </div>

    ${CONV.audio ? `
    <div class="audio-bar">
      <audio id="audioPlayer" controls preload="metadata" src="${escapeHtml(CONV.audio)}"></audio>
    </div>` : ""}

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
  document.getElementById("transcriptSearch").addEventListener("input", debounce(applyTranscriptSearch, 100));
}

async function init() {
  if (window.APP_CONFIG && APP_CONFIG.siteTitle) {
    document.getElementById("siteTitle").textContent = APP_CONFIG.siteTitle;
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
