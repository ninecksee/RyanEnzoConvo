# Ryan & Enzo — conversation archive

A small static site for uploading recorded conversations, auto-transcribing
and summarizing them with OpenAI, and browsing them by date and topic —
with a click-to-seek "book index" of topics and timestamps. Built to run
entirely on **GitHub Pages** (no server/database).

## How it works

Everything here is plain HTML/CSS/JS. There's no backend, so:

- **Browsing** (`index.html`, `conversation.html`) just reads JSON files
  committed to `data/`. This part works on GitHub Pages with zero setup.
- **Adding a conversation** (`admin.html`) runs in your browser: it calls
  OpenAI's Whisper API to transcribe the audio (with per-segment timestamps),
  then calls a GPT model to write a summary and pull out a topic index. You
  then review/edit the result and hit **Publish**, which commits the audio
  file + generated JSON straight to your GitHub repo using the GitHub REST
  API — from the browser, no server involved.

Your OpenAI API key and GitHub token are typed into the Admin page and
stored only in that browser's `localStorage`. They are **never** written
into any file that gets committed.

## ⚠️ Privacy — read this before using it for real

GitHub Pages sites are public URLs. Even a **private** repo's Pages site is
still reachable by anyone who has the link (private-repo access control for
Pages requires a paid GitHub Enterprise plan). The Admin page's passphrase
is a light UI lock, not encryption — it stops casual clicking around, not a
determined visitor with your URL.

The thing that actually gates *writing* new content is your **GitHub
Personal Access Token**: only someone holding a token with write access to
your repo can publish anything. But *reading* transcripts requires only the
site URL.

If these are conversations you want genuinely private, either:
- don't share the Pages URL, and keep the repo private, or
- don't host this on GitHub Pages at all — use something with real auth.

## One-time setup

1. **Edit `js/config.js`**
   - Set `githubOwner` to your GitHub username and `githubRepo` to this
     repo's name (defaults to `RyanEnzoConvo`).
   - Leave `adminPassphraseHash` blank for now — you'll fill it in next.

2. **Set an admin passphrase**
   - Open `admin.html` locally (or after first deploy), expand "First time
     setup: generate a passphrase hash," type a passphrase, click
     **Generate hash**, and paste the resulting hash into
     `adminPassphraseHash` in `js/config.js`.
   - Commit and push that change.

3. **Get an OpenAI API key**
   - From platform.openai.com. Transcription costs roughly $0.006/minute
     of audio; summarization is a few cents per conversation with the
     default `gpt-4o-mini` model.

4. **Get a GitHub Personal Access Token**
   - Settings → Developer settings → Personal access tokens → Fine-grained
     token, scoped to just this repo, with **Contents: Read and write**
     permission.

5. **Push this folder to GitHub**
   ```bash
   git init
   git add .
   git commit -m "Initial site"
   git branch -M main
   git remote add origin https://github.com/<you>/RyanEnzoConvo.git
   git push -u origin main
   ```

6. **Enable GitHub Pages**
   - Repo → Settings → Pages → Source: "Deploy from a branch" → Branch:
     `main`, folder `/ (root)`. Save. Your site will be live at
     `https://<you>.github.io/RyanEnzoConvo/` within a minute or two.

## Using it

- Go to `admin.html` on your deployed site, unlock with your passphrase,
  paste in your OpenAI key and GitHub token (saved once per browser),
  pick an audio file (under ~25MB — split longer recordings first),
  optionally give it a title/date, and click **Transcribe & summarize**.
- Review the generated title, summary, and topic index (everything is
  editable — add/remove topics, adjust timestamps as `mm:ss`), then click
  **Publish to GitHub**. It commits the audio file and JSON directly to
  your repo. GitHub Pages takes a minute or so to rebuild before the new
  conversation shows up on the live site.
- Browse and search past conversations from `index.html`; click into one
  for the full transcript, summary, and a clickable topic index that seeks
  the audio player to that moment.

## Notes / limits

- OpenAI's transcription API caps individual files at 25MB — split longer
  recordings before uploading.
- Audio files are committed straight into the repo (`audio/`), which is
  simple but will grow the repo over time; keep an eye on total size if you
  archive a lot of long conversations.
- This is a static site with no database — "editing" an already-published
  conversation means hand-editing its file under `data/conversations/` and
  pushing again (or re-running through Admin and manually removing the old
  entry).
