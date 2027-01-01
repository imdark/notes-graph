// Finds the code a note mentions in backticks and the one declaration or file
// each mention names. A mention that fits several, or that may not be code at
// all, is returned with the reason and never with a guess.
import { git } from './code-graph-index.mjs';
import { loadParser, parseFile } from './code-graph-parse.mjs';

const TEST_FILE =
  /(^|\/)(__tests__|__mocks__|tests?|e2e)\/|\.(spec|test|e2e)\.\w+$/;
const DATA_MEMBERS = new Set(['field', 'property']);
// Every repo has its own README.md and settings.json, so the name alone doesn't
// say which repo a note means.
const COMMON_FILE = /\.(json|jsonc|md|ya?ml|toml|lock|txt|log|csv|html)$/i;
const PLAIN_WORD = /^[a-z]+$/;
const MAX_CANDIDATES = 5;

/** The code spans of a Markdown text that carry no link yet, each once. */
export function mentionsIn(markdown) {
  const fence = /^ {0,3}(?:> ?)*(?:[-*+] +)?(`{3,}|~{3,})/;
  const prose = [];
  let open;
  for (const line of markdown.split('\n')) {
    const mark = fence.exec(line)?.[1];
    if (open) {
      if (mark?.startsWith(open)) open = undefined;
      prose.push('');
    } else if (mark) {
      open = mark;
      prose.push('');
    } else prose.push(line);
  }
  const found = new Set();
  const span = /(?<!`)(`+)(?!`)([^\n]*?[^`\n])\1(?!`)/g;
  const text = prose.join('\n');
  for (const match of text.matchAll(span)) {
    const end = match.index + match[0].length;
    if (text[match.index - 1] === '[' && text.startsWith('](', end)) continue;
    found.add(match[2].trim());
  }
  return [...found];
}

/** What a mention's spelling says it is: a file, a symbol, or neither. */
export function readMention(text) {
  const path = /^(?:\.\/)?((?:[\w@.+-]+\/)*[\w@.+-]+\.[a-z]\w*)(?::\d+(?:-\d+)?)?$/i;
  const file = path.exec(text)?.[1];
  const called = /^(.*?[\w$])\(.*\)$/.exec(text);
  const name = (called?.[1] ?? text).replace(/^this\./, '');
  const symbol = /^#?[A-Za-z_$][\w$]*(?:(?:\.|\/|::|#)[A-Za-z_$][\w$]*)*$/.test(
    name
  )
    ? name.split(/\.|\/|::|#/).filter(Boolean).join('/')
    : undefined;
  // `fix(server)` is a commit prefix more often than a call.
  const isCall = called && (text.endsWith('()') || !PLAIN_WORD.test(symbol));
  return { file, symbol, called: Boolean(isCall) };
}

function resolveFile(files, path) {
  const fits = files.filter(file => file === path || file.endsWith(`/${path}`));
  // A path from the repo root is that file, whatever else ends the same way.
  return fits.includes(path) && path.includes('/') ? [path] : fits;
}

/**
 * The one place a mention names: `{file}` or `{ref}`, else `{why}` and, when
 * several fit, `{candidates}`. `files` is every path git tracks.
 */
export function resolveMention(graph, files, text) {
  const { file, symbol, called } = readMention(text);
  if (file) {
    const fits = resolveFile(files, file);
    if (fits.length && !file.includes('/') && COMMON_FILE.test(file)) {
      return {
        why: 'many repos have a file of this name; write its folder too',
        candidates: fits.slice(0, MAX_CANDIDATES).map(at => ({ file: at })),
      };
    }
    if (fits.length === 1) return { file: fits[0] };
    if (fits.length) {
      return {
        why: `${fits.length} files end with this path`,
        candidates: fits.slice(0, MAX_CANDIDATES).map(at => ({ file: at })),
      };
    }
  }
  if (!symbol) return { why: file ? 'no such file' : 'not a name or a path' };

  const groups = new Map();
  for (const ref of graph.find(symbol)) {
    if (TEST_FILE.test(ref[0])) continue;
    const key = graph.keyOf(ref);
    if (!groups.has(key)) groups.set(key, ref);
  }
  const fits = [...groups.values()];
  if (!fits.length) {
    return {
      why: file ? 'no such file or symbol' : 'no declaration has this name',
    };
  }

  const bare = !symbol.includes('/');
  if (bare && !called && PLAIN_WORD.test(symbol)) {
    return { why: 'a plain word; write it as name() or Class/name' };
  }
  if (bare && symbol in globalThis) {
    return { why: 'also a name of the platform' };
  }
  if (fits.length > 1) {
    return {
      why: `${fits.length} declarations have this name`,
      candidates: fits.slice(0, MAX_CANDIDATES).map(ref => ({ ref })),
    };
  }
  const [ref] = fits;
  if (bare && !called && DATA_MEMBERS.has(graph.decl(ref).k)) {
    return {
      why: 'only a field has this name; write it as Class/name',
      candidates: [{ ref }],
    };
  }
  // `tools/list` and `input.data` are as likely a method of some protocol or
  // another program's object as this repo's field.
  const [owner, member] = symbol.split('/').slice(-2);
  if (
    !bare &&
    DATA_MEMBERS.has(graph.decl(ref).k) &&
    PLAIN_WORD.test(member) &&
    !/^[A-Z]/.test(owner)
  ) {
    return {
      why: 'a plain word of an object; write the class it is in',
      candidates: [{ ref }],
    };
  }
  return { ref };
}

/** `https://github.com/owner/repo`, without what a remote's URL may sign in with. */
export function webUrlOf(remote) {
  const match =
    /^(?:https?:\/\/|ssh:\/\/|git:\/\/)?(?:[^@/]+@)?github\.com[:/]([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/.exec(
      remote.trim()
    );
  return match && `https://github.com/${match[1]}/${match[2]}`;
}

/** Builds links to commits that are on the remote, so they open for anyone. */
export class Permalinks {
  constructor(graph, root) {
    this.graph = graph;
    this.root = root;
    this.base = webUrlOf(this.git('remote', 'get-url', 'origin') ?? '');
    this.commits = this.pushedCommits();
    this.parsed = new Map();
  }

  git(...args) {
    try {
      return git(this.root, args).trimEnd();
    } catch {
      return undefined;
    }
  }

  /**
   * Where this checkout left the shared branches, then the newest commit of
   * its own that is pushed: a task branch may be deleted once it is merged.
   */
  pushedCommits() {
    const shared = ['origin/HEAD', 'origin/stage', 'origin/main']
      .map(branch => this.git('merge-base', 'HEAD', branch))
      .filter(Boolean);
    const newest =
      shared.length &&
      this.git('rev-list', '--no-walk=sorted', ...new Set(shared))
        ?.split('\n')
        .at(0);
    const own = this.git('rev-list', '--boundary', 'HEAD', '--not', '--remotes');
    const pushed = own
      ? own
          .split('\n')
          .find(line => line.startsWith('-'))
          ?.slice(1)
      : own === '' && this.git('rev-parse', 'HEAD');
    return [...new Set([newest, pushed].filter(Boolean))];
  }

  isSame(commit, file) {
    return this.git('diff', '--quiet', commit, '--', file) !== undefined;
  }

  /** The symbol's first and last line in a commit's copy of its file. */
  async linesAt(commit, ref) {
    const decl = this.graph.decl(ref);
    const [file] = ref;
    if (this.isSame(commit, file)) return [decl.l, decl.el];
    const key = `${commit}:${file}`;
    if (!this.parsed.has(key)) {
      const source = this.git('show', key);
      let record;
      if (source !== undefined) {
        await loadParser();
        record = await parseFile(file, source);
      }
      this.parsed.set(key, record);
    }
    const decls = this.parsed.get(key)?.decls ?? [];
    const pathOf = at =>
      at < 0 ? '' : `${pathOf(decls[at].p)}/${decls[at].n}`;
    const wanted = `/${this.graph.pathOf(ref)}`;
    const found = decls.find(
      (other, i) => other.k === decl.k && pathOf(i) === wanted
    );
    return found && [found.l, found.el];
  }

  /** The link to a resolved mention, or undefined when it isn't pushed yet. */
  async urlOf({ file, ref }) {
    const path = file ?? ref[0];
    const at = path.split('/').map(encodeURIComponent).join('/');
    for (const commit of this.base ? this.commits : []) {
      const url = `${this.base}/blob/${commit}/${at}`;
      if (file) {
        if (this.git('cat-file', '-e', `${commit}:${file}`) !== undefined) {
          return url;
        }
        continue;
      }
      const lines = await this.linesAt(commit, ref);
      if (lines) {
        const [from, to] = lines;
        return `${url}#L${from}${to > from ? `-L${to}` : ''}`;
      }
    }
    return undefined;
  }
}

/** The links for every mention, and why the others have none. */
export async function linkMentions(graph, root, mentions) {
  const files = git(root, ['ls-files', '-z']).split('\0').filter(Boolean);
  const permalinks = new Permalinks(graph, root);
  const placeOf = ({ file, ref }) =>
    file ?? `${ref[0]}:${graph.decl(ref).l} ${graph.decl(ref).k} ${graph.pathOf(ref)}`;
  const links = [];
  const unlinked = [];
  for (const text of mentions) {
    const found = resolveMention(graph, files, text);
    if (found.why) {
      const candidates = [];
      for (const candidate of found.candidates ?? []) {
        const url = await permalinks.urlOf(candidate);
        candidates.push({ at: placeOf(candidate), ...(url && { url }) });
      }
      unlinked.push({
        text,
        why: found.why,
        ...(candidates.length && { candidates }),
      });
      continue;
    }
    const url = await permalinks.urlOf(found);
    if (url) links.push({ text, url });
    else {
      unlinked.push({
        text,
        why: permalinks.base
          ? `${placeOf(found)} is not pushed yet`
          : 'the origin remote is not on GitHub',
      });
    }
  }
  return { links, unlinked };
}
