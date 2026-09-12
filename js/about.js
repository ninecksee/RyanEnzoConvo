// Logic for about.html.

function renderAboutContent(content) {
  const paragraphs = String(content || "").split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean);
  if (!paragraphs.length) {
    return `<p class="hint">Nothing here yet — add some text from the Admin page's About Us editor.</p>`;
  }
  return paragraphs.map((p) => `<p>${escapeHtml(p).replace(/\n/g, "<br>")}</p>`).join("");
}

async function init() {
  if (window.APP_CONFIG && APP_CONFIG.siteTitle) {
    document.querySelector("#siteTitle a").textContent = APP_CONFIG.siteTitle;
    document.title = `About — ${APP_CONFIG.siteTitle}`;
  }
  const area = document.getElementById("aboutArea");
  try {
    const about = await loadAbout();
    area.innerHTML = renderAboutContent(about.content);
  } catch (e) {
    area.innerHTML = `<p class="hint">Could not load the About page: ${escapeHtml(e.message)}</p>`;
  }
}

init();
