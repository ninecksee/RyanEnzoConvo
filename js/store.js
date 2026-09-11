// Read-only data access for the public pages (index.html, conversation.html).
// All conversation data is plain JSON committed to the repo, so this is
// just fetch() against relative paths — no backend involved.

async function loadIndex() {
  const res = await fetch("data/conversations.json", { cache: "no-store" });
  if (!res.ok) throw new Error("Could not load conversation index.");
  return res.json();
}

async function loadConversation(id) {
  const res = await fetch(`data/conversations/${encodeURIComponent(id)}.json`, { cache: "no-store" });
  if (!res.ok) throw new Error("Could not load that conversation.");
  return res.json();
}
