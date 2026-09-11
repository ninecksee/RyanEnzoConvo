// Commits files to the repo directly from the browser using the GitHub
// REST "Git Data" API (blobs/trees/commits), authenticated with a
// Personal Access Token the user pastes into the Admin page.
//
// This is what makes "Add new upload" work on a site that is otherwise
// 100% static (GitHub Pages has no server to run). The token is the real
// access control: it must have write access to the repo.

class GitHubClient {
  constructor({ token, owner, repo, branch }) {
    this.token = token;
    this.owner = owner;
    this.repo = repo;
    this.branch = branch || "main";
    this.base = `https://api.github.com/repos/${owner}/${repo}`;
  }

  async _req(path, options = {}) {
    const res = await fetch(`${this.base}${path}`, {
      ...options,
      headers: {
        Authorization: `Bearer ${this.token}`,
        Accept: "application/vnd.github+json",
        ...(options.headers || {})
      }
    });
    if (!res.ok) {
      const body = await res.text().catch(() => "");
      const err = new Error(`GitHub API ${res.status} on ${path}: ${body.slice(0, 300)}`);
      err.status = res.status;
      err.tooLarge = res.status === 422 && /too large/i.test(body);
      err.notFastForward = res.status === 422 && /not a fast forward/i.test(body);
      throw err;
    }
    return res.json();
  }

  async getFile(path) {
    // Returns { content, sha } with content decoded to a UTF-8 string, or null if missing.
    try {
      const data = await this._req(`/contents/${encodeURIComponent(path).replace(/%2F/g, "/")}?ref=${this.branch}`);
      const decoded = decodeURIComponent(escape(atob(data.content.replace(/\n/g, ""))));
      return { content: decoded, sha: data.sha };
    } catch (e) {
      if (e.status === 404) return null;
      throw e;
    }
  }

  async getRef() {
    return this._req(`/git/ref/heads/${this.branch}`);
  }

  async createBlob(base64Content) {
    const data = await this._req(`/git/blobs`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ content: base64Content, encoding: "base64" })
    });
    return data.sha;
  }

  // files: [{ path, base64 }] or [{ path, sha }]. For committing content
  // that isn't a shared, concurrently-read-modify-written index file (see
  // commitWithIndexUpdate below for that case) — e.g. Admin's one-off
  // passphrase-setup commit to js/config.js. Still retries the cheap
  // tree/commit/ref-update steps against a freshly re-fetched head if
  // another commit landed in the meantime (GitHub 422 "not a fast forward").
  async commitFiles(files, message, onProgress) {
    const treeEntries = [];
    for (const f of files) {
      let blobSha = f.sha;
      if (!blobSha) {
        if (onProgress) onProgress(`Uploading ${f.path}…`);
        blobSha = await this.createBlob(f.base64);
      }
      treeEntries.push({ path: f.path, mode: "100644", type: "blob", sha: blobSha });
    }

    const maxAttempts = 5;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      const ref = await this.getRef();
      const headSha = ref.object.sha;
      const headCommit = await this._req(`/git/commits/${headSha}`);
      const baseTreeSha = headCommit.tree.sha;

      if (onProgress) onProgress("Creating tree…");
      const tree = await this._req(`/git/trees`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ base_tree: baseTreeSha, tree: treeEntries })
      });

      if (onProgress) onProgress("Creating commit…");
      const commit = await this._req(`/git/commits`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message, tree: tree.sha, parents: [headSha] })
      });

      if (onProgress) onProgress("Updating branch…");
      try {
        await this._req(`/git/refs/heads/${this.branch}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ sha: commit.sha, force: false })
        });
        return commit.sha;
      } catch (e) {
        if (e.notFastForward && attempt < maxAttempts) {
          if (onProgress) onProgress("Someone else published in the meantime — retrying…");
          continue;
        }
        throw e;
      }
    }
  }

  // staticFiles: [{ path, base64 }] or [{ path, sha }] — content that
  // doesn't depend on the shared index's current state (audio parts, this
  // conversation's own detail JSON). Uploaded once, up front.
  //
  // indexPath + updateIndex: the shared index file (data/conversations.json)
  // is read by every publish, so two publishes racing each other can't
  // just retry the same pre-built copy of it — that would silently drop
  // whichever one lost the race's index entry, even though its other
  // files landed fine. Instead updateIndex(currentArray) => newArray is
  // re-run against a freshly re-fetched copy on every attempt, so a
  // concurrent publish's change is correctly folded in rather than
  // clobbered. (Multiple browser tabs/devices, or a publish racing a
  // direct git push, can each build a commit against the same starting
  // head; whichever updates the ref first wins, and the other's
  // fast-forward update is rejected by GitHub with a 422 — this retries
  // through that instead of failing the whole publish.)
  async commitWithIndexUpdate({ staticFiles, indexPath, updateIndex, message, onProgress }) {
    const staticEntries = [];
    for (const f of staticFiles) {
      let blobSha = f.sha;
      if (!blobSha) {
        if (onProgress) onProgress(`Uploading ${f.path}…`);
        blobSha = await this.createBlob(f.base64);
      }
      staticEntries.push({ path: f.path, mode: "100644", type: "blob", sha: blobSha });
    }

    const maxAttempts = 5;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      if (onProgress) onProgress("Fetching current index…");
      const existingIndex = await this.getFile(indexPath);
      let currentArr = [];
      if (existingIndex) {
        try { currentArr = JSON.parse(existingIndex.content); } catch { currentArr = []; }
      }
      const newArr = updateIndex(currentArr);
      const indexBlobSha = await this.createBlob(utf8ToBase64(JSON.stringify(newArr, null, 2)));
      const treeEntries = [...staticEntries, { path: indexPath, mode: "100644", type: "blob", sha: indexBlobSha }];

      const ref = await this.getRef();
      const headSha = ref.object.sha;
      const headCommit = await this._req(`/git/commits/${headSha}`);
      const baseTreeSha = headCommit.tree.sha;

      if (onProgress) onProgress("Creating tree…");
      const tree = await this._req(`/git/trees`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ base_tree: baseTreeSha, tree: treeEntries })
      });

      if (onProgress) onProgress("Creating commit…");
      const commit = await this._req(`/git/commits`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message, tree: tree.sha, parents: [headSha] })
      });

      if (onProgress) onProgress("Updating branch…");
      try {
        await this._req(`/git/refs/heads/${this.branch}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ sha: commit.sha, force: false })
        });
        return commit.sha;
      } catch (e) {
        if (e.notFastForward && attempt < maxAttempts) {
          if (onProgress) onProgress("Someone else published in the meantime — retrying…");
          continue;
        }
        throw e;
      }
    }
  }
}
