// Admin-page gating + local storage of API keys.
//
// IMPORTANT: none of this is real server-side security. It exists to keep
// the Admin page from being fiddled with by casual visitors. The actual
// access control is your GitHub Personal Access Token: only someone who
// holds a token with write access to this repo can publish anything.

const LS_OPENAI_KEY = "ryan_enzo_openai_key";
const LS_GITHUB_TOKEN = "ryan_enzo_github_token";
const SS_UNLOCKED = "ryan_enzo_admin_unlocked";

async function checkPassphrase(input) {
  const configured = (window.APP_CONFIG && APP_CONFIG.adminPassphraseHash) || "";
  if (!configured) return true; // no passphrase set up yet
  const hash = await sha256Hex(input);
  return hash === configured;
}

function isUnlocked() {
  const configured = (window.APP_CONFIG && APP_CONFIG.adminPassphraseHash) || "";
  if (!configured) return true;
  return sessionStorage.getItem(SS_UNLOCKED) === "1";
}

function setUnlocked() {
  sessionStorage.setItem(SS_UNLOCKED, "1");
}

function lock() {
  sessionStorage.removeItem(SS_UNLOCKED);
}

function getOpenAIKey() { return localStorage.getItem(LS_OPENAI_KEY) || ""; }
function setOpenAIKey(v) { localStorage.setItem(LS_OPENAI_KEY, v); }
function getGithubToken() { return localStorage.getItem(LS_GITHUB_TOKEN) || ""; }
function setGithubToken(v) { localStorage.setItem(LS_GITHUB_TOKEN, v); }

function clearStoredKeys() {
  localStorage.removeItem(LS_OPENAI_KEY);
  localStorage.removeItem(LS_GITHUB_TOKEN);
}
