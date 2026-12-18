/**
 * Finding skills and agents in a git repository: where a pasted GitHub link
 * points, what a SKILL.md or an agent file says about itself in its
 * frontmatter, and which files of a repository's tree make up each skill.
 * No network here (github.ts fetches); everything is pure so it is tested
 * against made-up trees.
 *
 * A skill is a folder with a SKILL.md, as Claude Code lays them out; the
 * folder's other text files (scripts, references) come with it. An agent is
 * a Claude Code subagent file: a markdown file under an `agents/` folder
 * whose frontmatter has a name and a description, its body the agent's
 * instructions.
 */

export type LibraryKind = 'skill' | 'agent';

export interface RepoRef {
  owner: string;
  repo: string;
  /**
   * What followed /tree/ or /blob/ in the link, split on "/": the ref and
   * then a path, which can't be told apart until GitHub says which ref
   * exists. Empty for a bare repo link.
   */
  rest: string[];
}

const NAME_PART = /^[A-Za-z0-9_.-]{1,100}$/;

/**
 * A GitHub repository from a link a person pastes: `owner/repo`,
 * `https://github.com/owner/repo`, or a /tree/ or /blob/ link into one.
 * Null for anything else.
 */
export function parseRepoUrl(input: string): RepoRef | null {
  let text = input.trim();
  if (!text) return null;
  text = text
    .replace(/^git@github\.com:/i, 'https://github.com/')
    .replace(/^(https?:\/\/)?(www\.)?github\.com\//i, '')
    .replace(/[?#].*$/, '')
    .replace(/\/+$/, '');
  if (/^[a-z]+:\/\//i.test(text)) return null;
  const parts = text.split('/').filter(Boolean);
  if (parts.length < 2) return null;
  const owner = parts[0];
  const repo = parts[1].replace(/\.git$/i, '');
  if (!NAME_PART.test(owner) || !NAME_PART.test(repo)) return null;
  if (parts.length === 2) return { owner, repo, rest: [] };
  if (parts[2] !== 'tree' && parts[2] !== 'blob') return null;
  const rest = parts.slice(3).map(decodeURIComponent);
  if (!rest.length || rest.some(p => p === '..' || p === '.')) return null;
  return { owner, repo, rest };
}

/**
 * The (ref, path) readings of a link's rest, most likely first: a ref can
 * hold slashes ("release/1.2"), so each split is tried until GitHub knows
 * the ref.
 */
export function refCandidates(rest: string[]): { ref: string; path: string }[] {
  const out: { ref: string; path: string }[] = [];
  for (let i = 1; i <= Math.min(rest.length, 4); i++) {
    out.push({
      ref: rest.slice(0, i).join('/'),
      path: rest.slice(i).join('/'),
    });
  }
  return out;
}

// ── frontmatter ──────────────────────────────────────────────────────────

export interface Frontmatter {
  data: Record<string, string | string[]>;
  body: string;
}

function unquote(value: string): string {
  const v = value.trim();
  if (v.length >= 2 && v.startsWith('"') && v.endsWith('"')) {
    try {
      return JSON.parse(v) as string;
    } catch {
      return v.slice(1, -1);
    }
  }
  if (v.length >= 2 && v.startsWith("'") && v.endsWith("'")) {
    return v.slice(1, -1).replace(/''/g, "'");
  }
  return v;
}

/**
 * The top-level keys of a markdown file's YAML frontmatter, as far as
 * skills and agents use it: plain and quoted scalars, `>` and `|` blocks,
 * and lists (`[a, b]` or `- a` lines). Nested maps are skipped. A file
 * without frontmatter has none, and its whole text is the body.
 */
export function parseFrontmatter(text: string): Frontmatter {
  const normalized = text.replace(/^﻿/, '').replace(/\r\n?/g, '\n');
  const match = /^---\n([\s\S]*?)\n---[ \t]*(?:\n|$)/.exec(normalized);
  if (!match) return { data: {}, body: normalized };
  const lines = match[1].split('\n');
  const data: Record<string, string | string[]> = {};
  for (let i = 0; i < lines.length; i++) {
    const head = /^([A-Za-z0-9_-]+)\s*:\s*(.*)$/.exec(lines[i]);
    if (!head) continue;
    const key = head[1];
    const value = head[2].trim();
    // Indented lines that follow belong to this key.
    const block: string[] = [];
    while (i + 1 < lines.length && /^(\s+\S|\s*$)/.test(lines[i + 1])) {
      if (/^\S/.test(lines[i + 1])) break;
      block.push(lines[i + 1]);
      i++;
    }
    while (block.length && !block[block.length - 1].trim()) block.pop();
    if (/^[>|][+-]?$/.test(value)) {
      const indent = Math.min(
        ...block.filter(l => l.trim()).map(l => l.length - l.trimStart().length)
      );
      const kept = block.map(l =>
        l.slice(Number.isFinite(indent) ? indent : 0)
      );
      data[key] = value.startsWith('>')
        ? kept
            .join('\n')
            .replace(/([^\n])\n(?=[^\n])/g, '$1 ')
            .trim()
        : kept.join('\n').trim();
    } else if (value.startsWith('[') && value.endsWith(']')) {
      data[key] = value.slice(1, -1).split(',').map(unquote).filter(Boolean);
    } else if (!value && block.some(l => /^\s*-\s/.test(l))) {
      data[key] = block
        .filter(l => /^\s*-\s/.test(l))
        .map(l => unquote(l.replace(/^\s*-\s/, '')))
        .filter(Boolean);
    } else if (value) {
      // A plain scalar may run on over indented lines.
      data[key] = unquote(
        [value, ...block.map(l => l.trim())].filter(Boolean).join(' ')
      );
    }
  }
  return { data, body: normalized.slice(match[0].length) };
}

export const fmString = (data: Frontmatter['data'], key: string) => {
  const value = data[key];
  return typeof value === 'string'
    ? value
    : Array.isArray(value)
      ? value.join(', ')
      : '';
};

/** A list field that may be written as a list or as "a, b, c". */
export const fmList = (data: Frontmatter['data'], key: string): string[] => {
  const value = data[key];
  if (Array.isArray(value)) return value;
  return typeof value === 'string'
    ? value
        .split(/[,\s]+(?![^(]*\))/)
        .map(s => s.trim())
        .filter(Boolean)
    : [];
};

// ── names ────────────────────────────────────────────────────────────────

const MAX_NAME = 64;
export const MAX_DESCRIPTION = 1024;

/** A name as Claude Code wants a skill's: lowercase letters, digits, hyphens. */
export function slugName(text: string): string | null {
  const name = text
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .slice(0, MAX_NAME)
    .replace(/^-+|-+$/g, '');
  return name || null;
}

export const clipDescription = (text: string) => {
  const one = text.replace(/\s+/g, ' ').trim();
  return one.length > MAX_DESCRIPTION
    ? `${one.slice(0, MAX_DESCRIPTION - 1).trimEnd()}…`
    : one;
};

// ── the repository's tree ────────────────────────────────────────────────

export interface TreeEntry {
  path: string;
  type: 'blob' | 'tree' | string;
  size?: number;
}

export interface FoundSkill {
  kind: 'skill';
  /** The SKILL.md's path in the repo. */
  path: string;
  /** The skill's folder ('' for a SKILL.md at the root). */
  folder: string;
  /** The folder's other files a run gets, relative to the folder. */
  files: string[];
  /** Files left out: too many, too large, or not text. */
  skipped: number;
}

export interface FoundAgent {
  kind: 'agent';
  path: string;
}

/** Most files a skill brings besides its SKILL.md, and their sizes. */
export const MAX_SKILL_FILES = 40;
export const MAX_FILE_BYTES = 256 * 1024;
export const MAX_SKILL_BYTES = 1024 * 1024;
/** Most skills and agents one link may offer. */
export const MAX_FOUND = 100;

const TEXT_FILE =
  /\.(md|mdx|txt|py|js|mjs|cjs|ts|tsx|jsx|sh|bash|zsh|fish|rb|go|rs|java|kt|swift|c|h|cpp|hpp|lua|pl|php|r|sql|json|jsonc|yaml|yml|toml|ini|cfg|conf|csv|tsv|xml|html|htm|css|scss|svg|env\.example|gitignore|dockerfile|makefile|tmpl|tpl|j2|jinja|xsd|graphql|proto)$/i;
const TEXT_NAME = /^(Dockerfile|Makefile|LICENSE|NOTICE|README)$/;

const isText = (path: string) => {
  const base = path.split('/').pop() ?? path;
  return TEXT_FILE.test(base) || TEXT_NAME.test(base);
};

const AGENT_FILE = /(^|\/)agents\/[^/]+\.md$/;
const SKIP_DIR = /(^|\/)(node_modules|\.git|dist|build|vendor|__pycache__)\//;

const within = (path: string, prefix: string) =>
  !prefix || path === prefix || path.startsWith(`${prefix}/`);

/**
 * The skills and agent files under `prefix` in a repository's tree. A
 * SKILL.md marks a skill folder; its files are the folder's text files that
 * belong to no deeper skill, up to the limits. Agent files are only
 * candidates: their frontmatter decides (agentFromFile).
 */
export function findInTree(
  tree: TreeEntry[],
  prefix = ''
): (FoundSkill | FoundAgent)[] {
  const base = prefix.replace(/^\/+|\/+$/g, '');
  // A link to a SKILL.md itself means its folder.
  const scope = /(^|\/)SKILL\.md$/i.test(base)
    ? base.replace(/\/?SKILL\.md$/i, '')
    : base;
  const blobs = tree.filter(
    e => e.type === 'blob' && within(e.path, scope) && !SKIP_DIR.test(e.path)
  );
  const skillMds = blobs
    .filter(e => /(^|\/)SKILL\.md$/.test(e.path))
    .map(e => e.path)
    .sort();
  const folders = skillMds.map(p => p.replace(/\/?SKILL\.md$/, ''));
  const found: (FoundSkill | FoundAgent)[] = [];
  for (const [i, path] of skillMds.entries()) {
    const folder = folders[i];
    // A file belongs to the deepest skill folder holding it.
    const owner = (file: string) =>
      folders
        .filter(f => within(file, f))
        .sort((a, b) => b.length - a.length)[0];
    let bytes = 0;
    let skipped = 0;
    const files: string[] = [];
    for (const entry of blobs) {
      if (entry.path === path || !within(entry.path, folder)) continue;
      if (owner(entry.path) !== folder) continue;
      const size = entry.size ?? 0;
      if (
        !isText(entry.path) ||
        size > MAX_FILE_BYTES ||
        bytes + size > MAX_SKILL_BYTES ||
        files.length >= MAX_SKILL_FILES
      ) {
        skipped++;
        continue;
      }
      bytes += size;
      files.push(folder ? entry.path.slice(folder.length + 1) : entry.path);
    }
    found.push({ kind: 'skill', path, folder, files: files.sort(), skipped });
  }
  for (const entry of blobs) {
    if (!AGENT_FILE.test(entry.path)) continue;
    // An agents/ folder inside a skill is the skill's own.
    if (folders.some(f => f && within(entry.path, f))) continue;
    if ((entry.size ?? 0) > MAX_FILE_BYTES) continue;
    found.push({ kind: 'agent', path: entry.path });
  }
  return found.slice(0, MAX_FOUND);
}

// ── what a file says it is ───────────────────────────────────────────────

export interface ParsedSkill {
  name: string;
  description: string;
  /** Tools the skill's frontmatter pre-approves (`allowed-tools`). */
  allowedTools: string[];
}

export function skillFromFile(path: string, text: string): ParsedSkill | null {
  const { data, body } = parseFrontmatter(text);
  const folder =
    path
      .replace(/\/?SKILL\.md$/i, '')
      .split('/')
      .pop() ?? '';
  const name = slugName(fmString(data, 'name') || folder);
  if (!name) return null;
  const description =
    fmString(data, 'description') ||
    body
      .split('\n')
      .map(l => l.trim())
      .find(l => l && !l.startsWith('#')) ||
    '';
  return {
    name,
    description: clipDescription(description),
    allowedTools: fmList(data, 'allowed-tools'),
  };
}

export interface ParsedAgent {
  name: string;
  description: string;
  /** The tools its frontmatter lists; empty means every tool. */
  tools: string[];
  /** Its model: sonnet, opus, haiku, inherit, or a model id. */
  model: string;
  /** Its system prompt: the file's body. */
  instructions: string;
}

/** A Claude Code subagent file, or null for a markdown file that isn't one. */
export function agentFromFile(text: string): ParsedAgent | null {
  const { data, body } = parseFrontmatter(text);
  const name = slugName(fmString(data, 'name'));
  const description = fmString(data, 'description');
  const instructions = body.trim();
  if (!name || !description || !instructions) return null;
  return {
    name,
    description: clipDescription(description),
    tools: fmList(data, 'tools'),
    model: fmString(data, 'model'),
    instructions,
  };
}

/** A file's path inside a skill folder, made safe to write under it. */
export function safeRelativePath(path: string): string | null {
  const parts = path.split('/').filter(p => p && p !== '.');
  if (!parts.length || parts.some(p => p === '..' || p.includes('\\'))) {
    return null;
  }
  if (parts.some(p => !/^[A-Za-z0-9 _.@+()-]{1,120}$/.test(p))) return null;
  return parts.join('/');
}
