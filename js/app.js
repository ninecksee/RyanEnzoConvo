// Logic for index.html: list + search all conversations.

let ALL_CONVERSATIONS = [];

function conversationCardHtml(c) {
  const topics = (c.topics || []).slice(0, 3)
    .map((t) => `<span class="chip">${escapeHtml(t)}</span>`)
    .join("");
  return `
    <a class="conv-card" href="conversation.html?id=${encodeURIComponent(c.id)}">
      <div class="conv-date">${escapeHtml(formatDate(c.date))} &middot; ${formatTime(c.duration)}</div>
      <h2>${escapeHtml(c.title)}</h2>
      <p class="conv-summary">${escapeHtml(c.summary || "")}</p>
      <div class="chip-row">${topics}</div>
      <div class="row-actions" style="align-items:center;">
        <button type="button" class="secondary card-download-btn" data-id="${escapeHtml(c.id)}">Download</button>
        <span class="hint card-download-status"></span>
      </div>
    </a>
  `;
}

function renderList(items) {
  const area = document.getElementById("listArea");
  if (!items.length) {
    area.innerHTML = `<div class="empty-state">No conversations yet. Head to the <a href="admin.html">Admin</a> page to upload the first one.</div>`;
    return;
  }
  area.innerHTML = `<div class="conv-list">${items.map(conversationCardHtml).join("")}</div>`;
  wireCardDownloadButtons();
}

function wireCardDownloadButtons() {
  document.querySelectorAll(".card-download-btn").forEach((btn) => {
    btn.addEventListener("click", async (e) => {
      e.preventDefault();
      e.stopPropagation();
      const statusEl = btn.closest(".row-actions").querySelector(".card-download-status");
      btn.disabled = true;
      try {
        statusEl.textContent = "Fetching…";
        const conv = await loadConversation(btn.dataset.id);
        await downloadOriginalFile(conv, (i, total) => {
          statusEl.textContent = total > 1 ? `Downloading… part ${i + 1} of ${total}` : "Downloading…";
        });
        statusEl.textContent = "";
      } catch (err) {
        statusEl.textContent = `Couldn't download: ${err.message}`;
      } finally {
        btn.disabled = false;
      }
    });
  });
}

function matchesQuery(c, q) {
  if (!q) return true;
  const hay = [c.title, c.summary, ...(c.topics || [])].join(" ").toLowerCase();
  return hay.includes(q);
}

function applySearch() {
  const q = document.getElementById("searchBox").value.trim().toLowerCase();
  const filtered = ALL_CONVERSATIONS.filter((c) => matchesQuery(c, q));
  renderList(filtered);
}

async function init() {
  if (window.APP_CONFIG && APP_CONFIG.siteTitle) {
    document.querySelector("#siteTitle a").textContent = APP_CONFIG.siteTitle;
    document.title = APP_CONFIG.siteTitle;
  }
  try {
    const items = await loadIndex();
    ALL_CONVERSATIONS = items.slice().sort((a, b) => (a.date < b.date ? 1 : -1));
    renderList(ALL_CONVERSATIONS);
  } catch (e) {
    document.getElementById("listArea").innerHTML =
      `<div class="empty-state">Could not load conversations yet. If this is a fresh setup, upload one from the <a href="admin.html">Admin</a> page.</div>`;
  }
}

document.getElementById("searchBox").addEventListener("input", debounce(applySearch, 120));
init();
