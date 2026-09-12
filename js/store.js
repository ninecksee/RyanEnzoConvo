// Read-only data access for the public pages (index.html, conversation.html).
// All conversation data is plain JSON committed to the repo, so this is
// just fetch() against relative paths — no backend involved.

// `cache: "no-store"` only stops the *browser's* own cache from being
// used — it does nothing to GitHub Pages' CDN, which caches every file
// for ~10min regardless. A query-string cache-buster is what actually
// guarantees fresh data right after a publish.
async function loadIndex() {
  const res = await fetch(`data/conversations.json?v=${Date.now()}`, { cache: "no-store" });
  if (!res.ok) throw new Error("Could not load conversation index.");
  return res.json();
}

async function loadConversation(id) {
  const res = await fetch(`data/conversations/${encodeURIComponent(id)}.json?v=${Date.now()}`, { cache: "no-store" });
  if (!res.ok) throw new Error("Could not load that conversation.");
  return res.json();
}

// Returns { content: "" } if data/about.json hasn't been created yet
// (nobody has saved anything from Admin's About Us editor).
async function loadAbout() {
  const res = await fetch(`data/about.json?v=${Date.now()}`, { cache: "no-store" });
  if (res.status === 404) return { content: "" };
  if (!res.ok) throw new Error("Could not load the About page.");
  return res.json();
}
