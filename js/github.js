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
      if (String(e.message).includes("404")) return null;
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

  // files: [{ path, base64 }] or [{ path, sha }] — pass a pre-computed
  // blob sha (e.g. from an adaptive split, see media.js) to skip
  // re-uploading content that's already been committed as a blob.
  // Creates one commit containing all files, then fast-forwards the branch.
  async commitFiles(files, message, onProgress) {
    const ref = await this.getRef();
    const headSha = ref.object.sha;
    const headCommit = await this._req(`/git/commits/${headSha}`);
    const baseTreeSha = headCommit.tree.sha;

    const treeEntries = [];
    for (const f of files) {
      let blobSha = f.sha;
      if (!blobSha) {
        if (onProgress) onProgress(`Uploading ${f.path}…`);
        blobSha = await this.createBlob(f.base64);
      }
      treeEntries.push({ path: f.path, mode: "100644", type: "blob", sha: blobSha });
    }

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
    await this._req(`/git/refs/heads/${this.branch}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ sha: commit.sha, force: false })
    });

    return commit.sha;
  }
}
