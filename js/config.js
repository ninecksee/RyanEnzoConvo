// Non-secret site configuration. Safe to commit.
// Fill in your GitHub username/repo so the Admin page knows where to publish.
window.APP_CONFIG = {
  githubOwner: "ninecksee",
  githubRepo: "RyanEnzoConvo",
  githubBranch: "main",

  // SHA-256 hex hash of the admin passphrase (just a UI lock, not real security —
  // see README). Generate one from the Admin page's "Set passphrase" panel and
  // paste the hash here, then commit it.
  adminPassphraseHash: "5b89ebce60426d6ce9b76e9baae730f158a8245525de769296caed35fb4d4bca",

  siteTitle: "Ryan & Enzo",

  openaiTranscribeModel: "whisper-1",
  openaiSummaryModel: "gpt-4o-mini"
};
