// Bulk transcript download for the Admin page.

async function handleDownloadAllTranscripts() {
  const button = document.getElementById("downloadAllTranscriptsBtn");
  const status = document.getElementById("downloadAllTranscriptsStatus");
  if (!button || !status) return;

  button.disabled = true;
  try {
    status.textContent = "Loading conversation list…";
    const conversations = await loadIndex();
    if (!conversations.length) {
      status.textContent = "There are no conversations to download.";
      return;
    }

    const transcriptSections = [];
    for (let i = 0; i < conversations.length; i++) {
      const entry = conversations[i];
      status.textContent = `Loading transcript ${i + 1} of ${conversations.length}…`;
      const conversation = await loadConversation(entry.id);
      const lines = (conversation.segments || []).map((segment) =>
        `[${formatTime(segment.start)}] ${segment.text || ""}`
      );
      const header = [
        conversation.title || entry.title || "Untitled conversation",
        conversation.date || entry.date || ""
      ].filter(Boolean).join(" — ");
      transcriptSections.push(`${header}\n${"=".repeat(header.length)}\n${lines.join("\n")}`);
    }

    const blob = new Blob([transcriptSections.join("\n\n\n")], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    triggerBrowserDownload(url, "all-transcripts.txt");
    setTimeout(() => URL.revokeObjectURL(url), 30000);
    status.textContent = `Downloaded ${conversations.length} transcript${conversations.length === 1 ? "" : "s"}.`;
  } catch (error) {
    status.textContent = `Couldn't download transcripts: ${error.message}`;
  } finally {
    button.disabled = false;
  }
}

const downloadAllTranscriptsButton = document.getElementById("downloadAllTranscriptsBtn");
if (downloadAllTranscriptsButton) {
  downloadAllTranscriptsButton.addEventListener("click", handleDownloadAllTranscripts);
}
