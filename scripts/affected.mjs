// What a change affects: the files that use what it changes, the files that
// use those, and the tests among them.
//
//   node scripts/affected.mjs                       this branch's changes
//   node scripts/affected.mjs --base origin/main    ... since another branch
//   node scripts/affected.mjs packages/common/debug/src/index.ts
//   node scripts/affected.mjs packages/common/debug/src/index.ts#DebugLogger
//   node scripts/affected.mjs DebugLogger
//
// With no start it compares the checkout, uncommitted edits included, with
// where it left the base (default origin/stage), and starts from the names
// whose code differs. A comment or spacing change affects nothing. A start can
// also be a file, `file#Name`, or a name that one file exports.
//
//   node scripts/affected.mjs --pieces api=src/a.ts,src/b.ts ui=src/view
//
// --pieces says whether pieces of work can be done at the same time: which
// files two of them share, and which piece uses what another one's files
// export. Each piece is a name and its files, `file#Name`s or folders. A file
// that does not exist yet has no users, so it is only checked for sharing.
//
// Options: --depth <n|all>     steps to follow (default 2)
//          --markdown          the report a PR gets, or nothing when the
//                              change affects no other file
//          --json
//          --root <dir>        the checkout to read (default: this one)
//          --typescript <dir>  where to load TypeScript from, for a checkout
//                              with no node_modules
//
// It follows imports in TypeScript and JavaScript. It does not see a use
// through GraphQL, HTTP, a string key or a native addon, and takes a class as
// one name: for one method's callers use scripts/code-refs.mjs.
//
// Exit codes: 0 answered, 1 failed, 2 bad usage or no such start.
import { execFileSync } from 'node:child_process';
import { lstatSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, posix, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

import {
  changedNames,
  ImportGraph,
  isSource,
  readModule,
} from './lib/affected.mjs';
import { comparePieces } from './lib/affected-pieces.mjs';
import {
  piecesText,
  reportMarkdown,
  reportText,
} from './lib/affected-report.mjs';
import { isTestFile } from './lib/verify-report.mjs';

const USAGE =
  'usage: node scripts/affected.mjs [<file | file#Name | Name> ...] [--base <ref>] [--depth <n|all>] [--markdown | --json] [--root <dir>] [--typescript <dir>]\n' +
  '       node scripts/affected.mjs --pieces <name>=<file>[,<file>...] <name>=... [--depth <n|all>] [--json]';

class AffectedError extends Error {
  constructor(message, exitCode = 1) {
    super(message);
    this.exitCode = exitCode;
  }
}

function readArgs() {
  let parsed;
  try {
    parsed = parseArgs({
      allowPositionals: true,
      options: {
        base: { type: 'string' },
        depth: { type: 'string', default: '2' },
        pieces: { type: 'boolean', default: false },
        markdown: { type: 'boolean', default: false },
        json: { type: 'boolean', default: false },
        root: { type: 'string' },
        typescript: { type: 'string' },
        help: { type: 'boolean', short: 'h' },
      },
    });
  } catch (error) {
    throw new AffectedError(`${error.message}\n${USAGE}`, 2);
  }
  const { values, positionals } = parsed;
  if (values.help) {
    console.log(USAGE);
    process.exit(0);
  }
  const depth = values.depth === 'all' ? Infinity : Number(values.depth);
  if (
    !(depth === Infinity || (Number.isInteger(depth) && depth > 0)) ||
    values.base?.startsWith('-') ||
    (values.base !== undefined && positionals.length) ||
    (values.pieces && (positionals.length < 2 || values.markdown)) ||
    (values.markdown && values.json)
  ) {
    throw new AffectedError(USAGE, 2);
  }
  const root = realpathSync(
    values.root ?? fileURLToPath(new URL('..', import.meta.url))
  );
  return { ...values, depth, root, starts: positionals };
}

function loadTypeScript({ root, typescript }) {
  const from = typescript ? resolve(typescript) : root;
  try {
    return createRequire(join(from, 'package.json'))('typescript');
  } catch {
    throw new AffectedError(
      `no TypeScript in ${from}: install the dependencies, or give --typescript <dir>`
    );
  }
}

const gitIn = root => args =>
  execFileSync('git', args, {
    cwd: root,
    encoding: 'utf8',
    maxBuffer: 1 << 28,
    stdio: ['ignore', 'pipe', 'pipe'],
  });

const splitNul = text => text.split('\0').filter(Boolean);

/** Tracked and new files, as they are on disk. */
function filesOf(root, git) {
  const listed = git(['ls-files', '-co', '--exclude-standard', '-z']);
  return [...new Set(splitNul(listed))].filter(path =>
    lstatSync(join(root, path), { throwIfNoEntry: false })?.isFile()
  );
}

/** path -> its text at the base, null for a new file. */
function changesSince(git, ref) {
  let base;
  try {
    base = git(['merge-base', 'HEAD', ref]).trim();
  } catch {
    throw new AffectedError(`HEAD and ${ref} have no common commit here`, 2);
  }
  const fields = splitNul(
    git(['diff', '--name-status', '--no-renames', '-z', base])
  );
  const changes = new Map();
  for (let i = 0; i < fields.length; i += 2) {
    const [status, path] = [fields[i], fields[i + 1]];
    changes.set(
      path,
      status === 'A' || !isSource(path)
        ? null
        : git(['show', `${base}:${path}`])
    );
  }
  const added = git(['ls-files', '-o', '--exclude-standard', '-z']);
  for (const path of splitNul(added)) changes.set(path, null);
  return changes;
}

/** A given start as [path, what changed]. */
function startOf(graph, root, text) {
  const [given, name] = text.split('#');
  const path = posix.normalize(
    given.startsWith('/') ? relative(root, given) : given
  );
  if (graph.paths.has(path)) {
    if (!name) return [path, graph.wholeFile(path)];
    const top = name.split('/')[0];
    const record = graph.records.get(path);
    const known =
      record?.units.some(unit => unit.names.includes(top)) ||
      record?.exports.some(([as]) => as === top) ||
      record?.from.some(([, , as]) => as === top);
    if (!known) {
      throw new AffectedError(`${path} declares no top-level ${top}`, 2);
    }
    return [path, { names: new Set([top]), exported: [top], effect: false }];
  }
  if (name || given.includes('.')) {
    throw new AffectedError(`no file ${given} in ${root}`, 2);
  }
  const top = given.split('/')[0];
  const files = graph.filesExporting(top);
  if (files.length === 1) {
    return [files[0], { names: new Set([top]), exported: [], effect: false }];
  }
  throw new AffectedError(
    files.length
      ? `${files.length} files export ${top}; give one of:\n` +
          files.map(file => `  ${file}#${top}`).join('\n')
      : `no file exports ${top}`,
    2
  );
}

/** Several starts in one file become one. */
function joined(starts) {
  const byPath = new Map();
  for (const [path, start] of starts) {
    const known = byPath.get(path);
    if (!known) {
      byPath.set(path, {
        ...start,
        names: new Set(start.names),
        exported: new Set(start.exported),
        stars: new Set(start.stars),
      });
      continue;
    }
    start.names.forEach(name => known.names.add(name));
    start.exported.forEach(name => known.exported.add(name));
    start.stars?.forEach(module => known.stars.add(module));
    known.effect ||= start.effect;
  }
  return [...byPath];
}

/** `api=src/a.ts,src/folder` as its starts and its files not there yet. */
function pieceOf(graph, root, text) {
  const at = text.indexOf('=');
  const name = text.slice(0, at).trim();
  const items = text
    .slice(at + 1)
    .split(',')
    .map(item => item.trim())
    .filter(Boolean);
  if (at < 1 || !items.length) {
    throw new AffectedError(`a piece is <name>=<file>,<file>: ${text}`, 2);
  }
  const starts = [];
  const fresh = [];
  for (const item of items) {
    const path = posix.normalize(
      item.startsWith('/') ? relative(root, item) : item
    );
    const folder = `${path.replace(/\/$/, '')}/`;
    const inside = [...graph.paths].filter(file => file.startsWith(folder));
    if (inside.length) {
      starts.push(...inside.map(file => [file, graph.wholeFile(file)]));
    } else if (item.includes('#') || graph.paths.has(path)) {
      starts.push(startOf(graph, root, item));
    } else {
      fresh.push(path);
    }
  }
  return { name, starts: joined(starts), fresh };
}

function main() {
  const args = readArgs();
  const { root, depth } = args;
  const ts = loadTypeScript(args);
  const git = gitIn(root);
  const paths = filesOf(root, git);

  if (args.pieces) {
    const graph = new ImportGraph(ts, root, paths);
    const pieces = args.starts.map(text => pieceOf(graph, root, text));
    if (new Set(pieces.map(piece => piece.name)).size < pieces.length) {
      throw new AffectedError('two pieces have the same name', 2);
    }
    const answer = comparePieces(graph, pieces, depth);
    console.log(
      args.json ? JSON.stringify(answer, null, 2) : piecesText(answer, depth)
    );
    return;
  }

  let graph;
  let starts;
  let ignored = [];
  if (args.starts.length) {
    graph = new ImportGraph(ts, root, paths);
    starts = joined(args.starts.map(text => startOf(graph, root, text)));
  } else {
    const changes = changesSince(git, args.base ?? 'origin/stage');
    const before = new Map();
    for (const [path, text] of changes) {
      if (text !== null) before.set(path, readModule(ts, path, text, true));
    }
    const here = new Set(paths);
    graph = new ImportGraph(
      ts,
      root,
      paths,
      [...before].filter(([path]) => !here.has(path))
    );
    starts = [];
    for (const path of changes.keys()) {
      if (!isSource(path)) {
        // Followed only when something imports it, as a stylesheet is.
        if (graph.users.has(path)) starts.push([path, graph.wholeFile(path)]);
        else ignored.push(path);
        continue;
      }
      const old = before.get(path) ?? null;
      const now = here.has(path)
        ? readModule(ts, path, graph.read(path), true)
        : null;
      starts.push([path, { ...changedNames(old, now), before: old }]);
    }
    ignored = ignored.sort();
  }

  const { reached, direct } = graph.affected(starts, depth);
  const files = [...reached]
    .map(([path, { steps, from, name }]) => ({
      path,
      steps,
      from,
      name,
      package: graph.packageOf(path),
      test: isTestFile(path),
    }))
    .sort((a, b) => a.steps - b.steps || (a.path < b.path ? -1 : 1));
  const changed = starts
    .map(([path]) => ({
      path,
      uses: [...(direct.get(path) ?? [])]
        .map(([name, users]) => ({ name, users: [...users].sort() }))
        .filter(({ users }) => users.length),
    }))
    .sort((a, b) => (a.path < b.path ? -1 : 1));
  const report = {
    depth: depth === Infinity ? 'all' : depth,
    changed,
    affected: files,
    ignored,
  };
  if (args.json) console.log(JSON.stringify(report, null, 2));
  else if (args.markdown) process.stdout.write(reportMarkdown(report));
  else console.log(reportText(report));
}

try {
  main();
} catch (error) {
  console.error(error instanceof AffectedError ? error.message : error);
  process.exitCode = error.exitCode ?? 1;
}
