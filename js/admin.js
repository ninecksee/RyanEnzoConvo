// Orchestrates the Admin page: unlock -> settings -> drag/drop queue ->
// (parse filename | ask for metadata) -> transcribe (chunked if needed) ->
// summarize -> review -> publish.

const SUPPORTED_EXTENSIONS = ["mp3", "m4a", "wav", "webm", "mp4", "mov", "aac", "ogg", "flac"];

let QUEUE = [];
let PROCESSING = false;
let REVIEWING_UID = null;
// Set instead of REVIEWING_UID when the review panel is editing/redoing an
// already-published conversation rather than a fresh upload from the queue.
let EDITING_EXISTING = null;

function uid() {
  return `${Date.now().toString(36)}-${randomHex(3)}`;
}

function todayIso() {
  return new Date().toISOString().slice(0, 10);
}

function isSupportedMediaFile(file) {
  if (file.type && (file.type.startsWith("audio/") || file.type.startsWith("video/"))) return true;
  const ext = (file.name.split(".").pop() || "").toLowerCase();
  return SUPPORTED_EXTENSIONS.includes(ext);
}

// ---------- Lock screen / setup screen ----------

function hasPassphraseConfigured() {
  return !!(window.APP_CONFIG && APP_CONFIG.adminPassphraseHash);
}

function determineInitialView() {
  document.getElementById("lockScreen").style.display = "none";
  document.getElementById("setupScreen").style.display = "none";
  document.getElementById("adminArea").style.display = "none";

  if (!hasPassphraseConfigured()) {
    document.getElementById("setupScreen").style.display = "block";
  } else if (isUnlocked()) {
    showAdminArea();
  } else {
    document.getElementById("lockScreen").style.display = "block";
  }
}

async function handleUnlock() {
  const val = document.getElementById("passphraseInput").value;
  const ok = await checkPassphrase(val);
  if (ok) {
    setUnlocked();
    showAdminArea();
  } else {
    document.getElementById("lockError").textContent = "Incorrect passphrase.";
  }
}

async function handleGenHash() {
  const val = document.getElementById("newPassphraseInput").value;
  if (!val) return;
  document.getElementById("hashOutput").value = await sha256Hex(val);
}

async function handleSetupSubmit() {
  const logId = "setupLog";
  document.getElementById(logId).innerHTML = "";
  const token = document.getElementById("setupGithubToken").value.trim();
  const passphrase = document.getElementById("setupPassphrase").value;

  if (!token) { log(logId, "Paste a GitHub token first.", "err"); return; }
  if (!passphrase || passphrase.length < 4) { log(logId, "Choose a passphrase (at least 4 characters).", "err"); return; }
  if (!APP_CONFIG.githubOwner || APP_CONFIG.githubOwner === "YOUR_GITHUB_USERNAME") {
    log(logId, "Set githubOwner/githubRepo in js/config.js first.", "err");
    return;
  }

  document.getElementById("setupSubmitBtn").disabled = true;
  try {
    log(logId, "Hashing passphrase…");
    const hash = await sha256Hex(passphrase);

    const gh = new GitHubClient({ token, owner: APP_CONFIG.githubOwner, repo: APP_CONFIG.githubRepo, branch: APP_CONFIG.githubBranch });
    log(logId, "Fetching current js/config.js…");
    const existing = await gh.getFile("js/config.js");
    if (!existing) throw new Error("Could not find js/config.js in the repo.");
    const updated = existing.content.replace(/adminPassphraseHash:\s*"[^"]*"/, `adminPassphraseHash: "${hash}"`);
    if (updated === existing.content) {
      throw new Error("Could not find adminPassphraseHash in js/config.js — was it renamed or edited?");
    }

    log(logId, "Committing to GitHub…");
    await gh.commitFiles(
      [{ path: "js/config.js", base64: utf8ToBase64(updated) }],
      "Set admin passphrase",
      (m) => log(logId, m)
    );
    log(logId, "Saved. Unlocking this browser now…", "ok");

    // Reflect immediately in this session without waiting for GitHub Pages
    // to redeploy — other devices/browsers will pick it up once it does.
    APP_CONFIG.adminPassphraseHash = hash;
    setGithubToken(token);
    setUnlocked();
    setTimeout(showAdminArea, 500);
  } catch (e) {
    log(logId, e.message || String(e), "err");
  } finally {
    document.getElementById("setupSubmitBtn").disabled = false;
  }
}

function showAdminArea() {
  document.getElementById("lockScreen").style.display = "none";
  document.getElementById("setupScreen").style.display = "none";
  document.getElementById("adminArea").style.display = "block";
  document.getElementById("repoLabel").textContent = `${APP_CONFIG.githubOwner}/${APP_CONFIG.githubRepo}`;
  document.getElementById("branchLabel").textContent = APP_CONFIG.githubBranch;
  document.getElementById("openaiKeyInput").value = getOpenAIKey();
  document.getElementById("githubTokenInput").value = getGithubToken();
  loadManageList();
  loadAboutEditor();
}

// ---------- Settings ----------

function handleSaveKeys() {
  setOpenAIKey(document.getElementById("openaiKeyInput").value.trim());
  setGithubToken(document.getElementById("githubTokenInput").value.trim());
  document.getElementById("keysSavedMsg").textContent = "Saved in this browser.";
  setTimeout(() => (document.getElementById("keysSavedMsg").textContent = ""), 2500);
}

function handleClearKeys() {
  clearStoredKeys();
  document.getElementById("openaiKeyInput").value = "";
  document.getElementById("githubTokenInput").value = "";
  document.getElementById("keysSavedMsg").textContent = "Cleared.";
  setTimeout(() => (document.getElementById("keysSavedMsg").textContent = ""), 2500);
}

// ---------- Dropzone / queue intake ----------

function handleFiles(fileList) {
  Array.from(fileList).forEach((file) => {
    const item = {
      uid: uid(),
      file,
      status: "needs-metadata",
      date: null,
      title: null,
      error: null,
      progressNote: "",
      segments: null,
      duration: null,
      summary: "",
      topics: [],
      publishedId: null
    };

    if (file.size === 0) {
      item.status = "failed";
      item.error = "This file is empty.";
    } else if (!isSupportedMediaFile(file)) {
      item.status = "failed";
      item.error = "Unsupported file type — expected an audio or video file.";
    } else {
      const parsed = parseFilename(file.name);
      if (parsed) {
        item.status = "queued";
        item.date = parsed.date;
        item.title = parsed.title;
      } else {
        item.status = "needs-metadata";
        item.date = todayIso();
        item.title = "";
      }
    }

    QUEUE.push(item);
  });
  renderQueue();
  maybeStartProcessing();
}

function handleConfirmMetadata(itemUid) {
  const item = QUEUE.find((i) => i.uid === itemUid);
  if (!item) return;
  const row = document.querySelector(`.queue-item[data-uid="${itemUid}"]`);
  const dateVal = row.querySelector(".meta-date").value;
  const titleVal = row.querySelector(".meta-title").value.trim();

  if (!dateVal) {
    row.querySelector(".meta-error").textContent = "Pick a date.";
    return;
  }
  const [y, m, d] = dateVal.split("-").map(Number);
  if (!isValidCalendarDate(m, d, y)) {
    row.querySelector(".meta-error").textContent = "That's not a real calendar date.";
    return;
  }
  if (!titleVal) {
    row.querySelector(".meta-error").textContent = "Give it a title.";
    return;
  }

  item.date = dateVal;
  item.title = sanitizeTitle(titleVal);
  item.status = "queued";
  renderQueue();
  maybeStartProcessing();
}

// ---------- Processing pipeline ----------

async function maybeStartProcessing() {
  if (PROCESSING) return;
  const next = QUEUE.find((i) => i.status === "queued");
  if (!next) return;
  PROCESSING = true;
  await runPipeline(next);
  PROCESSING = false;
  maybeStartProcessing();
}

async function runPipeline(item) {
  const note = (m) => { item.progressNote = m; renderQueue(); };
  try {
    const openaiKey = getOpenAIKey();
    if (!openaiKey) throw new Error("Save an OpenAI API key in Connection settings first.");

    let segments, duration;
    if (item.file.size > OPENAI_TRANSCRIBE_LIMIT_BYTES) {
      item.status = "working";
      note("Large file — will be split for transcription…");
      ({ segments, duration } = await transcribeLargeFile(item.file, openaiKey, APP_CONFIG.openaiTranscribeModel, note));
    } else {
      item.status = "working";
      ({ segments, duration } = await transcribeAudio(item.file, openaiKey, APP_CONFIG.openaiTranscribeModel, note));
    }
    item.segments = segments;
    item.duration = duration;

    note("Summarizing and extracting topics…");
    const { title, summary, topics } = await summarizeAndExtractTopics(
      segments, openaiKey, APP_CONFIG.openaiSummaryModel, { title: item.title }, note
    );
    item.title = item.title || title;
    item.summary = summary;
    item.topics = topics;

    item.status = "ready";
    item.progressNote = "Ready to review.";
  } catch (e) {
    item.status = "failed";
    item.error = e.message || String(e);
  }
  renderQueue();
}

function handleRetry(itemUid) {
  const item = QUEUE.find((i) => i.uid === itemUid);
  if (!item) return;
  item.status = "queued";
  item.error = null;
  renderQueue();
  maybeStartProcessing();
}

function handleRemoveItem(itemUid) {
  QUEUE = QUEUE.filter((i) => i.uid !== itemUid);
  renderQueue();
}

// ---------- Queue rendering ----------

const STATUS_LABELS = {
  "needs-metadata": "Needs info",
  queued: "Queued",
  working: "Processing…",
  ready: "Ready to review",
  publishing: "Publishing…",
  done: "Done",
  failed: "Failed"
};

function statusPillClass(status) {
  if (status === "needs-metadata") return "st-needs-metadata";
  if (status === "queued") return "st-queued";
  if (status === "working" || status === "publishing") return "st-working";
  if (status === "ready") return "st-ready";
  if (status === "done") return "st-done";
  if (status === "failed") return "st-failed";
  return "";
}

function queueItemHtml(item) {
  const pill = `<span class="status-pill ${statusPillClass(item.status)}">${STATUS_LABELS[item.status] || item.status}</span>`;
  const sizeMb = (item.file.size / (1024 * 1024)).toFixed(1);
  const meta = item.date && item.title ? `${escapeHtml(item.title)} &middot; ${escapeHtml(item.date)}` : "";

  let body = "";
  if (item.status === "needs-metadata") {
    body = `
      <div class="metadata-form">
        <div>
          <label>Date</label>
          <input type="date" class="meta-date" value="${escapeHtml(item.date || todayIso())}" />
        </div>
        <div>
          <label>Title</label>
          <input type="text" class="meta-title" value="${escapeHtml(item.title || "")}" placeholder="e.g. Sunday catch-up" />
        </div>
        <button type="button" class="confirm-meta">Confirm</button>
      </div>
      <div class="error-text meta-error"></div>
    `;
  } else if (item.status === "failed") {
    body = `<div class="error-text">${escapeHtml(item.error || "Something went wrong.")}</div>
      <div class="row-actions">
        <button type="button" class="retry-btn secondary">Retry</button>
        <button type="button" class="remove-btn secondary">Remove</button>
      </div>`;
  } else if (item.status === "ready") {
    body = `<div class="progress-note">${escapeHtml(item.progressNote)}</div>
      <div class="row-actions"><button type="button" class="review-btn">Review &amp; publish</button></div>`;
  } else if (item.status === "done") {
    body = `<div class="row-actions">
        <a href="conversation.html?id=${encodeURIComponent(item.publishedId)}" target="_blank">View conversation &rarr;</a>
      </div>`;
  } else {
    body = `<div class="progress-note">${escapeHtml(item.progressNote || "")}</div>`;
  }

  return `
    <div class="queue-item" data-uid="${item.uid}">
      <div class="queue-item-top">
        <div>
          <div class="fname">${escapeHtml(item.file.name)} <span class="hint">(${sizeMb}MB)</span></div>
          ${meta ? `<div class="hint">${meta}</div>` : ""}
        </div>
        ${pill}
      </div>
      ${body}
    </div>
  `;
}

function renderQueue() {
  const el = document.getElementById("queueList");
  el.innerHTML = QUEUE.slice().reverse().map(queueItemHtml).join("");

  el.querySelectorAll(".confirm-meta").forEach((btn) => {
    btn.addEventListener("click", (e) => handleConfirmMetadata(e.target.closest(".queue-item").dataset.uid));
  });
  el.querySelectorAll(".retry-btn").forEach((btn) => {
    btn.addEventListener("click", (e) => handleRetry(e.target.closest(".queue-item").dataset.uid));
  });
  el.querySelectorAll(".remove-btn").forEach((btn) => {
    btn.addEventListener("click", (e) => handleRemoveItem(e.target.closest(".queue-item").dataset.uid));
  });
  el.querySelectorAll(".review-btn").forEach((btn) => {
    btn.addEventListener("click", (e) => openReviewPanel(e.target.closest(".queue-item").dataset.uid));
  });
}

// ---------- Review panel ----------

function currentReviewItem() {
  if (EDITING_EXISTING) return EDITING_EXISTING;
  return QUEUE.find((i) => i.uid === REVIEWING_UID) || null;
}

function topicRowHtml(topic, idx) {
  const tsStr = (topic.timestamps || []).map(formatTime).join(", ");
  return `
    <div class="topic-edit-row" data-idx="${idx}">
      <input type="text" class="topic-name-input" value="${escapeHtml(topic.name)}" placeholder="Topic name" />
      <input type="text" class="ts-input" value="${escapeHtml(tsStr)}" placeholder="1:20, 14:05" />
      <button type="button" class="remove">Remove</button>
    </div>
  `;
}

function renderTopicsEditor() {
  const item = currentReviewItem();
  const el = document.getElementById("topicsEditor");
  el.innerHTML = item.topics.map(topicRowHtml).join("");
  el.querySelectorAll(".remove").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      const idx = Number(e.target.closest(".topic-edit-row").dataset.idx);
      item.topics.splice(idx, 1);
      renderTopicsEditor();
    });
  });
}

function parseTimestampList(str) {
  return str.split(",").map((s) => s.trim()).filter(Boolean)
    .map(parseTimestampLabel)
    .filter((n) => n != null);
}

function collectTopicsFromEditor() {
  const rows = document.querySelectorAll("#topicsEditor .topic-edit-row");
  const topics = [];
  rows.forEach((row) => {
    const name = row.querySelector(".topic-name-input").value.trim();
    const timestamps = parseTimestampList(row.querySelector(".ts-input").value);
    if (name && timestamps.length) topics.push({ name, timestamps });
  });
  return topics;
}

function openReviewPanel(itemUid) {
  REVIEWING_UID = itemUid;
  EDITING_EXISTING = null;
  document.getElementById("reviewPanelTitle").textContent = "Review before publishing";
  showReviewPanel();
}

function showReviewPanel() {
  const item = currentReviewItem();
  if (!item) return;
  document.getElementById("revTitle").value = item.title;
  document.getElementById("revDate").value = item.date;
  document.getElementById("revSummary").value = item.summary || "";
  document.getElementById("revMajorPoints").value = (item.majorPoints || []).join("\n");
  document.getElementById("revTranscript").value = buildTimestampedTranscript(item.segments);
  document.getElementById("publishLog").innerHTML = "";
  renderTopicsEditor();
  document.getElementById("reviewPanel").style.display = "block";
  document.getElementById("reviewPanel").scrollIntoView({ behavior: "smooth" });
}

function handleCancelReview() {
  REVIEWING_UID = null;
  EDITING_EXISTING = null;
  document.getElementById("reviewPanel").style.display = "none";
}

function handleAddTopic() {
  const item = currentReviewItem();
  if (!item) return;
  item.topics.push({ name: "New topic", timestamps: [] });
  renderTopicsEditor();
}

function collectMajorPointsFromEditor() {
  return document.getElementById("revMajorPoints").value
    .split("\n")
    .map((s) => s.trim())
    .filter(Boolean);
}

// ---------- Manage existing conversations ----------

async function loadManageList() {
  const el = document.getElementById("manageList");
  el.innerHTML = `<p class="hint">Loading…</p>`;
  try {
    const items = (await loadIndex()).slice().sort((a, b) => (a.date < b.date ? 1 : -1));
    if (!items.length) {
      el.innerHTML = `<p class="hint">No conversations published yet.</p>`;
      return;
    }
    el.innerHTML = items.map(manageRowHtml).join("");
    wireManageRowButtons();
  } catch (e) {
    el.innerHTML = `<p class="hint">Could not load conversations: ${escapeHtml(e.message)}</p>`;
  }
}

function manageRowHtml(c) {
  return `
    <div class="queue-item" data-manage-id="${escapeHtml(c.id)}">
      <div class="queue-item-top">
        <div>
          <div class="fname">${escapeHtml(c.title)}</div>
          <div class="hint">${escapeHtml(formatDate(c.date))}</div>
        </div>
      </div>
      <div class="row-actions">
        <button type="button" class="secondary manage-edit-btn">Edit</button>
        <button type="button" class="secondary manage-reindex-btn">Redo indexing</button>
        <a href="conversation.html?id=${encodeURIComponent(c.id)}" target="_blank">View &rarr;</a>
      </div>
      <div class="progress-note manage-status"></div>
    </div>
  `;
}

function wireManageRowButtons() {
  document.querySelectorAll(".manage-edit-btn").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      const id = e.target.closest("[data-manage-id]").dataset.manageId;
      openExistingForEdit(id, { reindex: false });
    });
  });
  document.querySelectorAll(".manage-reindex-btn").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      const id = e.target.closest("[data-manage-id]").dataset.manageId;
      openExistingForEdit(id, { reindex: true });
    });
  });
}

async function openExistingForEdit(id, { reindex }) {
  const statusEl = document.querySelector(`[data-manage-id="${id}"] .manage-status`);
  if (statusEl) statusEl.textContent = reindex ? "Loading transcript…" : "Loading…";
  try {
    const full = await loadConversation(id);
    EDITING_EXISTING = {
      id: full.id,
      date: full.date,
      audio: full.audio,
      audioFilename: full.audioFilename,
      duration: full.duration,
      segments: full.segments || [],
      title: full.title,
      summary: full.summary || "",
      majorPoints: full.majorPoints || [],
      topics: full.topics || []
    };
    REVIEWING_UID = null;

    if (reindex) {
      const openaiKey = getOpenAIKey();
      if (!openaiKey) throw new Error("Save an OpenAI API key in Connection settings first.");
      if (statusEl) statusEl.textContent = "Regenerating summary and topic index…";
      const result = await summarizeAndExtractTopics(
        EDITING_EXISTING.segments, openaiKey, APP_CONFIG.openaiSummaryModel,
        { title: EDITING_EXISTING.title },
        (m) => { if (statusEl) statusEl.textContent = m; }
      );
      EDITING_EXISTING.summary = result.summary;
      EDITING_EXISTING.majorPoints = result.majorPoints;
      EDITING_EXISTING.topics = result.topics;
    }

    if (statusEl) statusEl.textContent = "";
    document.getElementById("reviewPanelTitle").textContent = reindex
      ? "Review regenerated summary & topics before publishing"
      : "Edit conversation";
    showReviewPanel();
  } catch (e) {
    if (statusEl) statusEl.textContent = `Error: ${e.message}`;
  }
}

// ---------- About Us page ----------

async function loadAboutEditor() {
  try {
    const about = await loadAbout();
    document.getElementById("aboutContentInput").value = about.content || "";
  } catch (e) {
    log("aboutLog", `Could not load current About content: ${e.message}`, "err");
  }
}

async function handleSaveAbout() {
  const logId = "aboutLog";
  document.getElementById(logId).innerHTML = "";
  const githubToken = getGithubToken();
  if (!githubToken) { log(logId, "Save a GitHub token above first.", "err"); return; }

  const content = document.getElementById("aboutContentInput").value;
  document.getElementById("saveAboutBtn").disabled = true;
  try {
    const gh = new GitHubClient({
      token: githubToken,
      owner: APP_CONFIG.githubOwner,
      repo: APP_CONFIG.githubRepo,
      branch: APP_CONFIG.githubBranch
    });
    const sha = await gh.commitFiles(
      [{ path: "data/about.json", base64: utf8ToBase64(JSON.stringify({ content }, null, 2)) }],
      "Update About Us page",
      (m) => log(logId, m)
    );
    log(logId, `Saved. Commit ${sha.slice(0, 7)}.`, "ok");
  } catch (e) {
    log(logId, e.message || String(e), "err");
  } finally {
    document.getElementById("saveAboutBtn").disabled = false;
  }
}

// ---------- Publish ----------

function log(elId, msg, cls) {
  const el = document.getElementById(elId);
  const line = document.createElement("div");
  if (cls) line.className = cls;
  line.textContent = msg;
  el.appendChild(line);
  el.scrollTop = el.scrollHeight;
}

function fileExtension(name) {
  const m = /\.([a-zA-Z0-9]+)$/.exec(name || "");
  return m ? m[1].toLowerCase() : "mp3";
}

async function blobToBase64(blob) {
  return arrayBufferToBase64(await blob.arrayBuffer());
}

async function handlePublish() {
  const item = currentReviewItem();
  if (!item) return;
  const isExistingEdit = !!EDITING_EXISTING;
  const logId = "publishLog";
  document.getElementById(logId).innerHTML = "";

  const githubToken = getGithubToken();
  if (!githubToken) { log(logId, "Save a GitHub token above first.", "err"); return; }
  if (!APP_CONFIG.githubOwner || APP_CONFIG.githubOwner === "YOUR_GITHUB_USERNAME") {
    log(logId, "Set githubOwner/githubRepo in js/config.js first.", "err");
    return;
  }

  const title = document.getElementById("revTitle").value.trim() || "Untitled conversation";
  const date = document.getElementById("revDate").value || todayIso();
  const summary = document.getElementById("revSummary").value.trim();
  const majorPoints = collectMajorPointsFromEditor();
  const topics = collectTopicsFromEditor();

  document.getElementById("publishBtn").disabled = true;
  if (!isExistingEdit) { item.status = "publishing"; renderQueue(); }
  try {
    const gh = new GitHubClient({
      token: githubToken,
      owner: APP_CONFIG.githubOwner,
      repo: APP_CONFIG.githubRepo,
      branch: APP_CONFIG.githubBranch
    });

    let id, audioPaths, audioFileEntries, audioFilename;

    if (isExistingEdit) {
      // Editing/redoing an existing conversation never touches its audio —
      // same id, same stored audio parts, only the JSON changes.
      id = item.id;
      audioPaths = audioPartPaths(item);
      audioFileEntries = [];
      audioFilename = item.audioFilename;
    } else {
      id = `${date}-${slugify(title)}-${randomHex(3)}`;
      const ext = fileExtension(item.file.name);
      audioFilename = `${slugify(title)}-${date}.${ext}`;

      // GitHub's blob-creation API rejects large files well under its
      // documented 100MB ceiling, at a real cutoff that isn't published.
      // createAdaptiveParts uploads each piece and, on a "too large"
      // rejection, halves that specific piece and retries — self-correcting
      // instead of trusting a fixed guess. Playback/download stitch the
      // resulting parts back together transparently (see js/media.js).
      let partsUploaded = 0;
      const adaptiveParts = await createAdaptiveParts(item.file, GITHUB_BLOB_SAFE_BYTES, async (slice) => {
        partsUploaded++;
        log(logId, `Uploading part ${partsUploaded}…`);
        return gh.createBlob(await blobToBase64(slice));
      });
      audioPaths = adaptiveParts.length === 1
        ? [`audio/${id}.${ext}`]
        : adaptiveParts.map((_, i) => `audio/${id}.part${i}.${ext}`);
      audioFileEntries = adaptiveParts.map((p, i) => ({ path: audioPaths[i], sha: p.sha }));
    }

    const detail = {
      id, title, date,
      duration: item.duration,
      audio: audioPaths,
      audioFilename,
      summary,
      majorPoints,
      topics,
      segments: item.segments
    };

    const indexEntry = { id, title, date, duration: item.duration, summary, topics: topics.map((t) => t.name) };
    const commitMsg = isExistingEdit ? `Update conversation: ${title}` : `Add conversation: ${title}`;

    const sha = await gh.commitWithIndexUpdate({
      staticFiles: [
        ...audioFileEntries,
        { path: `data/conversations/${id}.json`, base64: utf8ToBase64(JSON.stringify(detail, null, 2)) }
      ],
      indexPath: "data/conversations.json",
      // Re-run against a freshly re-fetched index on every retry, so a
      // conversation someone else published in the meantime isn't lost.
      updateIndex: (currentArr) => {
        const idx = currentArr.findIndex((e) => e.id === id);
        if (idx >= 0) { const copy = currentArr.slice(); copy[idx] = indexEntry; return copy; }
        return [...currentArr, indexEntry];
      },
      message: commitMsg,
      onProgress: (m) => log(logId, m)
    });
    log(logId, `Published. Commit ${sha.slice(0, 7)}.`, "ok");
    log(logId, "GitHub Pages may take a minute to rebuild before it shows up live.", "ok");

    document.getElementById("reviewPanel").style.display = "none";
    if (isExistingEdit) {
      EDITING_EXISTING = null;
      loadManageList();
    } else {
      item.status = "done";
      item.publishedId = id;
      REVIEWING_UID = null;
      renderQueue();
    }
  } catch (e) {
    log(logId, e.message || String(e), "err");
    if (!isExistingEdit) { item.status = "ready"; renderQueue(); }
  } finally {
    document.getElementById("publishBtn").disabled = false;
  }
}

// ---------- Dropzone wiring ----------

function wireDropzone() {
  const zone = document.getElementById("dropzone");
  const input = document.getElementById("fileInput");

  zone.addEventListener("click", () => input.click());
  input.addEventListener("change", () => {
    if (input.files.length) handleFiles(input.files);
    input.value = "";
  });

  ["dragenter", "dragover"].forEach((evt) => {
    zone.addEventListener(evt, (e) => { e.preventDefault(); zone.classList.add("dragover"); });
  });
  ["dragleave", "drop"].forEach((evt) => {
    zone.addEventListener(evt, (e) => { e.preventDefault(); zone.classList.remove("dragover"); });
  });
  zone.addEventListener("drop", (e) => {
    const files = e.dataTransfer && e.dataTransfer.files;
    if (files && files.length) handleFiles(files);
  });
}

// ---------- Wire up ----------

document.getElementById("unlockBtn").addEventListener("click", handleUnlock);
document.getElementById("passphraseInput").addEventListener("keydown", (e) => { if (e.key === "Enter") handleUnlock(); });
document.getElementById("genHashBtn").addEventListener("click", handleGenHash);
document.getElementById("setupSubmitBtn").addEventListener("click", handleSetupSubmit);
document.getElementById("saveKeysBtn").addEventListener("click", handleSaveKeys);
document.getElementById("clearKeysBtn").addEventListener("click", handleClearKeys);
document.getElementById("addTopicBtn").addEventListener("click", handleAddTopic);
document.getElementById("publishBtn").addEventListener("click", handlePublish);
document.getElementById("cancelReviewBtn").addEventListener("click", handleCancelReview);
document.getElementById("saveAboutBtn").addEventListener("click", handleSaveAbout);
wireDropzone();

if (window.APP_CONFIG && APP_CONFIG.siteTitle) {
  document.querySelector("#siteTitle a").textContent = APP_CONFIG.siteTitle;
}
determineInitialView();
