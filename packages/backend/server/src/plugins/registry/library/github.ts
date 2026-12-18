/**
 * Reading a GitHub repository for the library: the commit a link's ref
 * points at, the tree at that commit, and file contents. Everything is read
 * at one commit SHA, so what was previewed is exactly what is imported and
 * an imported skill never changes under an agent. A token (the workspace's
 * GITHUB_TOKEN secret, else the server's) reaches private repos and raises
 * the rate limit; public repos need none.
 */
import {
  parseRepoUrl,
  refCandidates,
  type RepoRef,
  type TreeEntry,
} from './source';

const API = 'https://api.github.com';
const TIMEOUT_MS = 20_000;

export class LibraryImportError extends Error {
  constructor(
    message: string,
    readonly status = 400
  ) {
    super(message);
    this.name = 'LibraryImportError';
  }
}

export interface ResolvedRepo {
  owner: string;
  repo: string;
  /** The ref as the link named it, or the default branch. */
  ref: string;
  sha: string;
  /** The folder or file the link pointed into; '' for the whole repo. */
  path: string;
}

export class GitHubRepoReader {
  constructor(
    private readonly fetcher: typeof fetch,
    private readonly token: string | null
  ) {}

  private headers(accept = 'application/vnd.github+json') {
    return {
      accept,
      'user-agent': 'notesgraph-skill-library',
      'x-github-api-version': '2022-11-28',
      ...(this.token ? { authorization: `Bearer ${this.token}` } : {}),
    };
  }

  private async get(url: string, accept?: string): Promise<Response | null> {
    let response: Response;
    try {
      response = await this.fetcher(url, {
        headers: this.headers(accept),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (err) {
      throw new LibraryImportError(`GitHub can't be reached: ${err}`, 502);
    }
    if (response.status === 404) return null;
    if (response.ok) return response;
    if (
      response.status === 429 ||
      (response.status === 403 &&
        response.headers.get('x-ratelimit-remaining') === '0')
    ) {
      throw new LibraryImportError(
        this.token
          ? 'GitHub rate limit reached; try again in a while.'
          : 'GitHub rate limit reached. Add a GITHUB_TOKEN secret on the Secrets page to raise it.',
        429
      );
    }
    if (response.status === 401) {
      throw new LibraryImportError(
        'GitHub refused the GITHUB_TOKEN secret; it is wrong or expired.',
        502
      );
    }
    throw new LibraryImportError(
      `GitHub answered ${response.status} for ${url.replace(API, '')}`,
      502
    );
  }

  private async json<T>(url: string): Promise<T | null> {
    const response = await this.get(url);
    return response ? ((await response.json()) as T) : null;
  }

  private repoPath(ref: RepoRef | ResolvedRepo) {
    return `${API}/repos/${encodeURIComponent(ref.owner)}/${encodeURIComponent(ref.repo)}`;
  }

  private async commit(ref: RepoRef, name: string): Promise<string | null> {
    const commit = await this.json<{ sha?: string }>(
      `${this.repoPath(ref)}/commits/${encodeURIComponent(name)}`
    );
    return commit?.sha ?? null;
  }

  /** The commit a pasted link points at, and the path inside it. */
  async resolve(url: string): Promise<ResolvedRepo> {
    const ref = parseRepoUrl(url);
    if (!ref) {
      throw new LibraryImportError(
        'Paste a GitHub repository link, like https://github.com/owner/repo or a /tree/ link into one.'
      );
    }
    const missing = () =>
      new LibraryImportError(
        `GitHub has no repository ${ref.owner}/${ref.repo}, or it is private${
          this.token
            ? ' and the GITHUB_TOKEN secret cannot see it'
            : ' (add a GITHUB_TOKEN secret to import from a private one)'
        }.`,
        404
      );
    if (!ref.rest.length) {
      const repo = await this.json<{ default_branch?: string }>(
        this.repoPath(ref)
      );
      if (!repo?.default_branch) throw missing();
      const sha = await this.commit(ref, repo.default_branch);
      if (!sha) throw missing();
      return { ...ref, ref: repo.default_branch, sha, path: '' };
    }
    for (const candidate of refCandidates(ref.rest)) {
      const sha = await this.commit(ref, candidate.ref);
      if (sha) return { ...ref, ref: candidate.ref, sha, path: candidate.path };
    }
    // Neither the repo nor any reading of the ref exists.
    const repo = await this.json<{ id?: number }>(this.repoPath(ref));
    if (!repo) throw missing();
    throw new LibraryImportError(
      `${ref.owner}/${ref.repo} has no branch, tag or commit "${ref.rest[0]}".`,
      404
    );
  }

  /** Every file and folder at the commit. */
  async tree(repo: ResolvedRepo): Promise<TreeEntry[]> {
    const tree = await this.json<{ tree?: TreeEntry[]; truncated?: boolean }>(
      `${this.repoPath(repo)}/git/trees/${repo.sha}?recursive=1`
    );
    if (!tree?.tree) {
      throw new LibraryImportError('GitHub returned no file list.', 502);
    }
    return tree.tree;
  }

  /** A file's text at the commit; null when it isn't there. */
  async file(repo: ResolvedRepo, path: string): Promise<string | null> {
    const encoded = path.split('/').map(encodeURIComponent).join('/');
    const response = await this.get(
      `${this.repoPath(repo)}/contents/${encoded}?ref=${repo.sha}`,
      'application/vnd.github.raw'
    );
    return response ? await response.text() : null;
  }
}

/** Where a file of the repo is shown on GitHub, for the library's links. */
export const blobUrl = (repo: ResolvedRepo, path: string) =>
  `https://github.com/${repo.owner}/${repo.repo}/blob/${repo.sha}/${path
    .split('/')
    .map(encodeURIComponent)
    .join('/')}`;
