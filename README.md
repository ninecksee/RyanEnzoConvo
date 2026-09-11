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
  and paste in your OpenAI key and GitHub token (saved once per browser).
- **Drag and drop as many audio or video files as you want** onto the
  dropzone (or click it to browse). Each one becomes a row in a queue with
  its own status (needs info → queued → processing → ready to review →
  published), and files keep processing one after another automatically —
  a failure on one file doesn't stop the rest.
- **Filenames**: name files `MM-DD-YYYY_Title.ext` or `MM-DD-YYYY-Title.ext`
  (underscore or dash both work as the date/title separator; a title may
  itself contain dashes) and the date and title are picked up automatically.
  The date must be a real calendar date. Anything that doesn't match —
  including an invalid date — drops into a "needs info" row where you fill
  in the date and title by hand before it's queued for processing.
- **Large files**: OpenAI's transcription API rejects anything over 25MB.
  Files under that go straight through. Anything larger is automatically:
  1. Decoded with the browser's built-in Web Audio API (no download, no
     external library — just `AudioContext`).
  2. Resampled to mono 16kHz — the format Whisper is natively trained on —
     via an `OfflineAudioContext`. Used only for transcription, never
     stored or shown anywhere.
  3. Sliced into ~20MB, non-overlapping, sequential WAV chunks, entirely
     in memory.
  4. Transcribed chunk by chunk, in order, with automatic retry/backoff on
     transient API errors.
  5. Stitched back into a single transcript with correct, continuous
     timestamps.
  6. Nothing from steps 1–5 is ever written to disk or committed — only
     your original uploaded file is ever committed to the repo and shown
     on the site, with one-click playback.
- Once a file reaches "ready to review," click **Review & publish** to
  edit the generated title, summary, and topic index (add/remove topics,
  adjust timestamps as `mm:ss`), then **Publish to GitHub** — it commits
  the original audio/video file and the generated JSON straight to your
  repo. GitHub Pages takes a minute or so to rebuild before it's live.
  **Files over ~18MB are automatically split** into several smaller
  committed pieces first (GitHub's blob-upload API rejects large files
  well before its documented 100MB ceiling in practice, at a real cutoff
  that isn't published — if even an 18MB piece is rejected, it's
  automatically halved and retried until it fits) — this is invisible
  from the browsing/playback side; see below.
- Browse and search past conversations from `index.html`; click into one
  for the full transcript, summary, and a clickable topic index that seeks
  the audio player to that moment. Every conversation — in the browse list
  and on its own page — has a **Download** button that hands you back the
  exact original file you uploaded, even if it's stored as multiple parts.

## How large files are stored and played back

`js/media.js` handles this end to end:

- **Publishing**: a file over ~18MB is split into fixed-size byte ranges of
  the *original, untouched* file (no re-encoding) and each piece is
  committed as `audio/<id>.part0.<ext>`, `audio/<id>.part1.<ext>`, etc.
  Files under that threshold publish as a single `audio/<id>.<ext>`, same
  as before. If GitHub still rejects a given piece as too large — its real
  limit isn't published, and has moved before — that piece is
  automatically halved and retried until it's accepted, so this
  self-corrects rather than relying on a fixed guess.
- **Playback**: audio/video containers generally can't be decoded starting
  mid-file, so the only way to guarantee there's no audible seam between
  parts is to fetch every piece and reassemble the exact original bytes
  into one in-memory file *before* handing anything to the `<audio>`
  element. A single-part file skips all of this and streams directly from
  its path, exactly as before — only multi-part files pay the "fetch
  everything first" cost, with a small progress indicator while it does.
- **Download**: the same fetch-and-stitch logic reconstructs the exact
  original file and saves it under the name you gave the conversation. A
  single-part file downloads directly with no extra work.

## Notes / limits

- Audio/video files are committed straight into the repo (`audio/`), which
  is simple but will grow the repo over time; keep an eye on total size if
  you archive a lot of long conversations.
- Large-file chunking decodes and resamples only a temporary, in-memory
  copy for transcription — your original file's quality is untouched,
  since that's the one actually committed and played back.
- Decoding a very long recording (multiple hours) can use a fair amount of
  browser memory, especially on mobile — if a huge file seems to hang or
  crash the tab, try a desktop browser, or split the file first.
- Video containers (`.mp4`/`.mov`) generally decode fine for their audio
  track, but this depends on the browser's media support — if decoding
  fails, convert the file to audio-only first (e.g. MP3 or WAV).
- A multi-part conversation's *playback* (not transcription) requires
  fetching every part before it starts, so a very large multi-part file
  means more upfront wait and bandwidth for the listener — GitHub Pages
  doesn't meter this, but it's worth knowing about for a multi-hour file.
- This is a static site with no database — "editing" an already-published
  conversation means hand-editing its file under `data/conversations/` and
  pushing again (or re-running through Admin and manually removing the old
  entry).
- No new environment variables, config, or external services are needed
  for chunking — it's plain browser APIs plus the same OpenAI key you
  already enter in Admin.

## Running the tests

The filename parser and chunk-planning/reassembly logic have a small test
suite (Node's built-in test runner, no dependencies to install):

```bash
npm test
```
