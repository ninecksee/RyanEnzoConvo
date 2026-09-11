// Orchestrates the Admin page: unlock -> settings -> transcribe/summarize -> review -> publish.

let WORKING = null; // { file, segments, duration, title, date, summary, topics }

function log(elId, msg, cls) {
  const el = document.getElementById(elId);
  const line = document.createElement("div");
  if (cls) line.className = cls;
  line.textContent = msg;
  el.appendChild(line);
  el.scrollTop = el.scrollHeight;
}

function setProgress(pct) {
  document.getElementById("progressFill").style.width = `${pct}%`;
}

function todayIso() {
  const d = new Date();
  return d.toISOString().slice(0, 10);
}

// ---------- Lock screen ----------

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
  const hash = await sha256Hex(val);
  document.getElementById("hashOutput").value = hash;
}

function showAdminArea() {
  document.getElementById("lockScreen").style.display = "none";
  document.getElementById("adminArea").style.display = "block";
  document.getElementById("repoLabel").textContent = `${APP_CONFIG.githubOwner}/${APP_CONFIG.githubRepo}`;
  document.getElementById("branchLabel").textContent = APP_CONFIG.githubBranch;
  document.getElementById("openaiKeyInput").value = getOpenAIKey();
  document.getElementById("githubTokenInput").value = getGithubToken();
  document.getElementById("dateInput").value = todayIso();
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

// ---------- Transcribe & summarize ----------

async function handleProcess() {
  const fileInput = document.getElementById("audioFileInput");
  const file = fileInput.files[0];
  const statusLogId = "statusLog";
  document.getElementById(statusLogId).innerHTML = "";
  setProgress(0);

  if (!file) {
    log(statusLogId, "Choose an audio file first.", "err");
    return;
  }
  const openaiKey = getOpenAIKey();
  if (!openaiKey) {
    log(statusLogId, "Save an OpenAI API key above first.", "err");
    return;
  }
  if (file.size > 26 * 1024 * 1024) {
    log(statusLogId, "File is larger than ~25MB — OpenAI's transcription API will reject it. Split it first.", "err");
    return;
  }

  const titleHint = document.getElementById("titleHintInput").value.trim();
  const date = document.getElementById("dateInput").value || todayIso();

  document.getElementById("processBtn").disabled = true;
  try {
    setProgress(15);
    const { segments, duration } = await transcribeAudio(
      file, openaiKey, APP_CONFIG.openaiTranscribeModel,
      (m) => log(statusLogId, m)
    );
    log(statusLogId, `Transcribed ${segments.length} segments, ${formatTime(duration)} total.`, "ok");
    setProgress(60);

    const { title, summary, topics } = await summarizeAndExtractTopics(
      segments, openaiKey, APP_CONFIG.openaiSummaryModel, { title: titleHint },
      (m) => log(statusLogId, m)
    );
    log(statusLogId, `Got summary and ${topics.length} topics.`, "ok");
    setProgress(100);

    WORKING = { file, segments, duration, title: titleHint || title, date, summary, topics };
    populateReviewPanel();
  } catch (e) {
    log(statusLogId, e.message || String(e), "err");
    setProgress(0);
  } finally {
    document.getElementById("processBtn").disabled = false;
  }
}

// ---------- Review panel ----------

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
  const el = document.getElementById("topicsEditor");
  el.innerHTML = WORKING.topics.map(topicRowHtml).join("");
  el.querySelectorAll(".remove").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      const idx = Number(e.target.closest(".topic-edit-row").dataset.idx);
      WORKING.topics.splice(idx, 1);
      renderTopicsEditor();
    });
  });
}

function parseTimestampList(str) {
  return str.split(",").map((s) => s.trim()).filter(Boolean).map((part) => {
    const bits = part.split(":").map(Number);
    if (bits.some(isNaN)) return null;
    if (bits.length === 3) return bits[0] * 3600 + bits[1] * 60 + bits[2];
    if (bits.length === 2) return bits[0] * 60 + bits[1];
    return bits[0];
  }).filter((n) => n != null);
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

function populateReviewPanel() {
  document.getElementById("revTitle").value = WORKING.title;
  document.getElementById("revDate").value = WORKING.date;
  document.getElementById("revSummary").value = WORKING.summary;
  document.getElementById("revTranscript").value = buildTimestampedTranscript(WORKING.segments);
  renderTopicsEditor();
  document.getElementById("reviewPanel").style.display = "block";
  document.getElementById("reviewPanel").scrollIntoView({ behavior: "smooth" });
}

function handleAddTopic() {
  WORKING.topics.push({ name: "New topic", timestamps: [] });
  renderTopicsEditor();
}

// ---------- Publish ----------

function fileExtension(name) {
  const m = /\.([a-zA-Z0-9]+)$/.exec(name || "");
  return m ? m[1].toLowerCase() : "mp3";
}

async function readFileAsBase64(file) {
  const buf = await file.arrayBuffer();
  return arrayBufferToBase64(buf);
}

async function handlePublish() {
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
  const topics = collectTopicsFromEditor();

  const id = `${date}-${slugify(title)}-${randomHex(3)}`;
  const ext = fileExtension(WORKING.file.name);
  const audioPath = `audio/${id}.${ext}`;

  document.getElementById("publishBtn").disabled = true;
  try {
    log(logId, "Reading audio file…");
    const audioBase64 = await readFileAsBase64(WORKING.file);

    const detail = {
      id, title, date,
      duration: WORKING.duration,
      audio: audioPath,
      summary,
      topics,
      segments: WORKING.segments
    };

    const gh = new GitHubClient({
      token: githubToken,
      owner: APP_CONFIG.githubOwner,
      repo: APP_CONFIG.githubRepo,
      branch: APP_CONFIG.githubBranch
    });

    log(logId, "Fetching current conversation index…");
    const existing = await gh.getFile("data/conversations.json");
    let indexArr = [];
    if (existing) {
      try { indexArr = JSON.parse(existing.content); } catch { indexArr = []; }
    }
    indexArr.push({
      id, title, date,
      duration: WORKING.duration,
      summary,
      topics: topics.map((t) => t.name),
      audio: audioPath
    });

    const files = [
      { path: audioPath, base64: audioBase64 },
      { path: `data/conversations/${id}.json`, base64: utf8ToBase64(JSON.stringify(detail, null, 2)) },
      { path: "data/conversations.json", base64: utf8ToBase64(JSON.stringify(indexArr, null, 2)) }
    ];

    const sha = await gh.commitFiles(files, `Add conversation: ${title}`, (m) => log(logId, m));
    log(logId, `Published. Commit ${sha.slice(0, 7)}.`, "ok");
    log(logId, "GitHub Pages may take a minute to rebuild before it shows up live.", "ok");

    const link = document.createElement("a");
    link.href = `conversation.html?id=${encodeURIComponent(id)}`;
    link.textContent = "View this conversation";
    link.target = "_blank";
    const wrap = document.createElement("div");
    wrap.appendChild(link);
    document.getElementById(logId).appendChild(wrap);
  } catch (e) {
    log(logId, e.message || String(e), "err");
  } finally {
    document.getElementById("publishBtn").disabled = false;
  }
}

// ---------- Wire up ----------

document.getElementById("unlockBtn").addEventListener("click", handleUnlock);
document.getElementById("passphraseInput").addEventListener("keydown", (e) => { if (e.key === "Enter") handleUnlock(); });
document.getElementById("genHashBtn").addEventListener("click", handleGenHash);
document.getElementById("saveKeysBtn").addEventListener("click", handleSaveKeys);
document.getElementById("clearKeysBtn").addEventListener("click", handleClearKeys);
document.getElementById("processBtn").addEventListener("click", handleProcess);
document.getElementById("addTopicBtn").addEventListener("click", handleAddTopic);
document.getElementById("publishBtn").addEventListener("click", handlePublish);

if (window.APP_CONFIG && APP_CONFIG.siteTitle) {
  document.getElementById("siteTitle").textContent = APP_CONFIG.siteTitle;
}
if (isUnlocked()) showAdminArea();
