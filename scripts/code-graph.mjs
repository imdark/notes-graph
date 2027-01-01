// Answers "where is it defined, who calls it, what does it call" for the whole
// repo from a tree-sitter index, in a few seconds and without type checking.
//
//   node scripts/code-graph.mjs def DocsService/createDoc
//   node scripts/code-graph.mjs callers createDoc packages/backend/server/src/core/doc/writer.ts
//   node scripts/code-graph.mjs callees DocsService/createDoc
//   node scripts/code-graph.mjs importers packages/common/debug/src/index.ts
//   node scripts/code-graph.mjs importers yjs
//   node scripts/code-graph.mjs outline packages/common/debug/src/index.ts
//
// A name path matches from its end: `createDoc` finds the method on any class.
// A second argument narrows it to a file, a folder or `file:line`.
//
// `callers` says how sure it is of each call, then lists every other line that
// has the name (`git grep`), so a call the index can't follow is still shown.
// `code-refs.mjs` gives the exact references from the TypeScript server; it
// takes longer and needs up to 5 GB.
//
// Reads TypeScript, JavaScript, Rust and Python. Imports are followed in
// TypeScript, JavaScript and Python only.
//
// Options: --root <dir>   the checkout to read (default: this one)
//          --cache <dir>  where parsed files are kept
//                         (default: ~/.cache/notesgraph-code-graph)
//          --limit <n>    lines listed per group, half as many in the unsure
//                         ones (default 40)
//          --max-chars <n>  cut the answer here (default 16000)
//
// Exit codes: 0 answered, 1 failed, 2 nothing or several things match, or bad
// usage.
import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

import { buildIndex, git } from './lib/code-graph-index.mjs';
import { EXTENSIONS, familyOf } from './lib/code-graph-parse.mjs';

const USAGE = `usage: node scripts/code-graph.mjs def|callers|callees <Name | Class/member> [file | folder | file:line]
       node scripts/code-graph.mjs importers <file | module>
       node scripts/code-graph.mjs outline <file>
options: [--root <dir>] [--cache <dir>] [--limit <n>] [--max-chars <n>]`;
// An agent's tool keeps only the last 20,000 characters of the output.
const MAX_OUTPUT = '16000';
const MAX_SOURCE_LINES = 40;
const MAX_LINE = 140;
const TEST_FILE =
  /(^|\/)(__tests__|__mocks__|tests?|e2e)\/|\.(spec|test|e2e)\.\w+$|^tests\//;
// A name the language's own objects have says little about whose method it is.
const BUILT_IN = new Set(
  [Array, Map, Set, Promise, String, Object, Function, RegExp, Date, Number]
    .flatMap(type => [
      ...Object.getOwnPropertyNames(type),
      ...Object.getOwnPropertyNames(type.prototype),
    ])
    .concat(['next', 'subscribe', 'pipe', 'close', 'send', 'emit', 'on', 'off'])
);

class CodeGraphError extends Error {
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
        root: { type: 'string' },
        cache: { type: 'string' },
        limit: { type: 'string', default: '40' },
        'max-chars': { type: 'string', default: MAX_OUTPUT },
        help: { type: 'boolean', short: 'h' },
      },
    });
  } catch (error) {
    throw new CodeGraphError(`${error.message}\n${USAGE}`, 2);
  }
  const { values, positionals } = parsed;
  if (values.help) {
    console.log(USAGE);
    process.exit(0);
  }
  // An agent's tool passes an omitted place as ''.
  const [command, subject, place, ...rest] = positionals;
  const limit = Number(values.limit);
  const maxChars = Number(values['max-chars']);
  const takesPlace = ['def', 'callers', 'callees'].includes(command);
  if (
    !(takesPlace || ['importers', 'outline'].includes(command)) ||
    !subject ||
    rest.length ||
    (place && !takesPlace) ||
    !(limit > 0) ||
    !(maxChars > 0)
  ) {
    throw new CodeGraphError(USAGE, 2);
  }
  const root = realpathSync(
    values.root ?? fileURLToPath(new URL('..', import.meta.url))
  );
  const cache =
    values.cache ?? join(homedir(), '.cache', 'notesgraph-code-graph');
  return {
    command,
    subject,
    place,
    root,
    cache: resolve(cache),
    limit,
    maxChars,
  };
}

/** A path as git writes it, or undefined when there is no such file. */
function repoPath(root, path) {
  const full = isAbsolute(path)
    ? path
    : [join(root, path), resolve(path)].find(at => existsSync(at));
  if (!full || !existsSync(full)) return undefined;
  const inside = relative(root, realpathSync(full));
  return inside.startsWith('..') ? undefined : inside;
}

const isTest = file => TEST_FILE.test(file);
const byPlace = (a, b) =>
  isTest(a.file) - isTest(b.file) ||
  (a.file < b.file ? -1 : a.file > b.file ? 1 : a.line - b.line);

class Session {
  constructor(graph, { root, limit, maxChars }) {
    this.graph = graph;
    this.root = root;
    this.limit = limit;
    this.maxChars = maxChars;
    this.lines = new Map();
    this.out = [];
  }

  say(line = '') {
    this.out.push(line);
  }

  sourceLines(file) {
    if (!this.lines.has(file)) {
      this.lines.set(
        file,
        readFileSync(join(this.root, file), 'utf8').split('\n')
      );
    }
    return this.lines.get(file);
  }

  text(file, line) {
    const text = (this.sourceLines(file)[line - 1] ?? '').trim();
    return text.length > MAX_LINE ? `${text.slice(0, MAX_LINE)}…` : text;
  }

  list(title, rows, limit = this.limit) {
    if (!rows.length) return;
    const shown = rows.slice(0, Math.ceil(limit));
    this.say(`\n${title} (${rows.length}):`);
    for (const row of shown) this.say(`  ${row}`);
    if (rows.length > shown.length) {
      this.say(`  … and ${rows.length - shown.length} more`);
    }
  }

  place(ref) {
    const { l, el, k } = this.graph.decl(ref);
    return `${ref[0]}:${l}${el > l ? `-${el}` : ''}  ${k} ${this.graph.pathOf(ref)}`;
  }

  /** Every symbol a name path matches, its declarations together. */
  symbols(subject, place) {
    let file;
    let line;
    if (place) {
      const [, path, at] = /^(.*?)(?::(\d+))?$/.exec(place);
      file = repoPath(this.root, path);
      if (!file) throw new CodeGraphError(`No such file: ${path}`, 2);
      line = at && Number(at);
    }
    const groups = new Map();
    for (const ref of this.graph.find(subject.replaceAll('.', '/'), file)) {
      const { l, el } = this.graph.decl(ref);
      if (line && (line < l || line > el)) continue;
      const key = this.graph.keyOf(ref);
      if (groups.has(key)) groups.get(key).push(ref);
      else groups.set(key, [ref]);
    }
    if (!groups.size) {
      const other = place && this.graph.find(subject).slice(0, 10);
      throw new CodeGraphError(
        `No declaration matches ${subject}${place ? ` in ${place}` : ''}.` +
          (other?.length
            ? ` Elsewhere:\n${other.map(ref => `  ${this.place(ref)}`).join('\n')}`
            : ' Parameters, and names in languages other than TypeScript, JavaScript, Rust and Python, are not indexed: search for those with rg.'),
        2
      );
    }
    return [...groups.values()].sort((a, b) =>
      byPlace(
        { file: a[0][0], line: this.graph.decl(a[0]).l },
        { file: b[0][0], line: this.graph.decl(b[0]).l }
      )
    );
  }

  /** The one symbol meant; tests' own helpers give way to the real one. */
  symbol(subject, place) {
    const found = this.symbols(subject, place);
    const real = found.filter(([ref]) => !isTest(ref[0]));
    const [only, second] = real.length ? real : found;
    if (second) {
      const rows = (real.length ? real : found).map(([ref]) => this.place(ref));
      const shown = rows.slice(0, this.limit);
      throw new CodeGraphError(
        `${rows.length} declarations match ${subject}. Name one as Class/member, or add its file:\n` +
          shown.map(row => `  ${row}`).join('\n') +
          (rows.length > shown.length
            ? `\n  … and ${rows.length - shown.length} more`
            : ''),
        2
      );
    }
    return only;
  }

  def(subject, place) {
    const found = this.symbols(subject, place).flat();
    if (found.length > 1) {
      const rows = found.map(ref => {
        const text = this.text(ref[0], this.graph.decl(ref).l);
        return `${this.place(ref)}\n      ${text}`;
      });
      this.list(`Declarations of ${subject}`, rows);
      return;
    }
    const [ref] = found;
    const { l, el } = this.graph.decl(ref);
    this.say(this.place(ref));
    const end = Math.min(el, l + MAX_SOURCE_LINES - 1);
    this.say(
      this.sourceLines(ref[0])
        .slice(l - 1, end)
        .join('\n')
    );
    if (end < el) this.say(`… continues to ${ref[0]}:${el}`);
  }

  callers(subject, place) {
    const { graph } = this;
    const target = this.symbol(subject, place);
    const [home] = target[0];
    const family = familyOf(home);
    const { n: name, p } = graph.decl(target[0]);
    const key = graph.keyOf(target[0]);
    const bases = new Map(target.flatMap(ref => [...graph.inherited(ref)]));
    const isMember = p >= 0;
    const rivals = new Set(graph.byName.get(name).map(ref => graph.keyOf(ref)));
    const groups = { sure: [], base: [], likely: [], possible: [] };
    const explained = new Set();
    let elsewhere = 0;

    for (const [file, record] of graph.files) {
      if (familyOf(file) !== family) continue;
      const names = new Set([name]);
      for (const entry of record.imports) {
        for (const [exported, local] of entry.names) {
          if (exported === name && local !== '*') names.add(local);
          // `import Button from './button'`
          if (exported === 'default' && graph.decl(target[0]).d) {
            names.add(local);
          }
          if (exported === name || local === name) {
            for (let l = entry.l; l <= entry.el; l++) {
              explained.add(`${file}:${l}`);
            }
          }
        }
      }
      for (const call of record.calls) {
        if (!names.has(call.n)) continue;
        const found = graph.resolve(file, call);
        const keys = (found.refs ?? []).map(ref => graph.keyOf(ref));
        let group;
        if (keys.includes(key)) group = 'sure';
        // `super.save()` never comes back down to an override.
        else if (call.r !== 'super' && keys.some(at => bases.has(at))) {
          group = 'base';
        } else if (keys.length || found.outside) {
          elsewhere++;
          explained.add(`${file}:${call.l}`);
          continue;
        } else if (call.n !== name) continue;
        else if (rivals.size === 1 && !(isMember && BUILT_IN.has(name))) {
          group = 'likely';
        } else group = 'possible';
        explained.add(`${file}:${call.l}`);
        groups[group].push({ file, line: call.l, call });
      }
    }
    for (const [file, i] of graph.byName.get(name)) {
      explained.add(`${file}:${graph.files.get(file).decls[i].l}`);
    }

    // Files that name the class come first among the unsure ones.
    const owner = isMember
      ? graph.pathOf(target[0]).split('/').at(-2)
      : undefined;
    const rows = group =>
      this.likelyFirst(group, owner).map(({ file, line, call }) => {
        const around = graph.around(file, call.s);
        const where = around ? `  in ${graph.pathOf(around)}` : '';
        return `${file}:${line}${where}  ${this.text(file, line)}`;
      });
    this.say(`Callers of ${this.place(target[0])}`);
    this.list('Calls', rows(groups.sure));
    this.list(
      `Calls through ${[...bases.values()].map(ref => graph.pathOf(ref)).join(', ')}, which may reach it`,
      rows(groups.base)
    );
    this.list(
      `Likely: receiver's type unknown, but nothing else here is named ${name}`,
      rows(groups.likely)
    );
    this.list(
      `Possible: receiver's type unknown, and ${rivals.size > 1 ? `${rivals.size} declarations are` : 'built-in methods are'} named ${name}`,
      rows(groups.possible),
      this.limit / 2
    );
    if (!Object.values(groups).some(group => group.length)) {
      this.say('\nNo calls found in the index.');
    }
    if (elsewhere) {
      this.say(`\n${elsewhere} calls of other things named ${name} left out.`);
    }
    this.mentions(name, explained, owner);
  }

  likelyFirst(rows, owner) {
    if (!owner) return rows.sort(byPlace);
    const names = new Map();
    for (const { file } of rows) {
      if (!names.has(file)) {
        names.set(file, this.sourceLines(file).join('\n').includes(owner));
      }
    }
    return rows.sort(
      (a, b) => names.get(b.file) - names.get(a.file) || byPlace(a, b)
    );
  }

  /** Lines with the name that the index has no explanation for. */
  mentions(name, explained, owner) {
    let found = '';
    try {
      found = git(this.root, ['grep', '--untracked', '-InwFz', '-e', name]);
    } catch (error) {
      // git grep exits 1 when nothing matches.
      if (error.status !== 1) throw error;
    }
    const code = [];
    let prose = 0;
    for (const entry of found.split('\n')) {
      const [file, line, text] = entry.split('\0');
      if (text === undefined || explained.has(`${file}:${line}`)) continue;
      if (/\.(md|mdx|json|lock|snap|txt|svg|csv)$/.test(file)) prose++;
      else {
        const short = text.trim().slice(0, MAX_LINE);
        code.push({ file, line: Number(line), text: short });
      }
    }
    this.list(
      `Text search also finds ${name} here (passed as a value, in a type, a string or a comment, or a call the index missed)`,
      this.likelyFirst(code, owner).map(
        ({ file, line, text }) => `${file}:${line}  ${text}`
      ),
      this.limit / 2
    );
    if (prose) this.say(`\nAlso on ${prose} lines of docs and data files.`);
  }

  callees(subject, place) {
    const { graph } = this;
    const target = this.symbol(subject, place);
    const inside = [];
    const outside = new Map();
    const unknown = new Map();
    const seen = new Set();
    const add = (map, text, line) =>
      map.set(text, [...(map.get(text) ?? []), line]);
    for (const ref of target) {
      const [file] = ref;
      const { s, e, k, n } = graph.decl(ref);
      for (const call of graph.files.get(file).calls) {
        if (call.s < s || call.s >= e || seen.has(call.s)) continue;
        // Python and Rust name a function inside its own range.
        if (k === 'impl' && call.n === n) continue;
        seen.add(call.s);
        const written = call.r ? `${call.r}.${call.n}` : call.n;
        const found = graph.resolve(file, call);
        if (found.refs) {
          inside.push({ to: found.refs[0], line: call.l });
          continue;
        }
        if (found.outside) {
          const from = found.outside === 'global' ? '' : ` (${found.outside})`;
          add(outside, written + from, call.l);
          continue;
        }
        const family = familyOf(file);
        const named = new Map(
          (graph.byName.get(call.n) ?? [])
            .filter(at => familyOf(at[0]) === family)
            .map(at => [graph.keyOf(at), at])
        );
        const guess =
          named.size === 1 && !BUILT_IN.has(call.n)
            ? `  likely ${this.place([...named.values()][0])}`
            : named.size > 1
              ? `  (${named.size} declarations have this name)`
              : '';
        add(unknown, (call.r === '' ? `….${call.n}` : written) + guess, call.l);
      }
    }
    const merged = new Map();
    for (const { to, line } of inside) add(merged, this.place(to), line);
    const rows = map =>
      [...map].map(
        ([text, lines]) => `${[...new Set(lines)].join(',')}: ${text}`
      );
    this.say(`Calls made by ${this.place(target[0])} (line: what it calls)`);
    this.list('In this repo', rows(merged));
    this.list('Not settled', rows(unknown));
    this.list('From packages and the platform', rows(outside));
    if (!seen.size) this.say('\nIt calls nothing.');
  }

  importers(subject) {
    const { graph } = this;
    const file = repoPath(this.root, subject);
    const isFile = file && graph.files.has(file);
    const workspace = graph.packages.has(subject);
    const direct = [];
    // Files that hand the target's exports on.
    const through = new Set();
    const row = (at, entry) => ({
      file: at,
      line: entry.l,
      names: entry.names
        .map(([name, local]) =>
          name === local || local === '*' ? name : `${name} as ${local}`
        )
        .join(', '),
      kind: entry.k,
    });
    const show = rows =>
      rows
        .sort(byPlace)
        .map(({ file: at, line, names, kind, via }) =>
          `${at}:${line}  ${kind === 'import' ? '' : `${kind} `}${names || (kind === 'import' ? '(for its effects)' : '')}${via ? `  via ${via}` : ''}`.trimEnd()
        );
    for (const [at, { imports }] of graph.files) {
      for (const entry of imports) {
        const hit = isFile
          ? graph.moduleFile(at, entry.m) === file
          : entry.m === subject || entry.m.startsWith(`${subject}/`);
        if (!hit) continue;
        direct.push(row(at, entry));
        if (entry.k === 'reexport') through.add(at);
      }
    }
    if (!isFile && !direct.length && !workspace) {
      throw new CodeGraphError(
        file && statSync(join(this.root, file)).isFile()
          ? `${file} is not indexed: only ${EXTENSIONS.join(' ')} files are.`
          : `Nothing imports ${subject}, and it is not a file here. Give a path from the repo root or a module name as it is written in an import.`,
        2
      );
    }
    const indirect = [];
    if (isFile && through.size) {
      for (let size = 0; size < through.size; ) {
        size = through.size;
        for (const [at, { imports }] of graph.files) {
          if (
            imports.some(
              ({ k, m }) =>
                k === 'reexport' && through.has(graph.moduleFile(at, m))
            )
          ) {
            through.add(at);
          }
        }
      }
      for (const [at, { imports }] of graph.files) {
        for (const entry of imports) {
          if (entry.k !== 'import') continue;
          const via = graph.moduleFile(at, entry.m);
          if (!through.has(via) || via === file) continue;
          const names = entry.names.filter(([name]) =>
            graph.exportOf(via, name)?.refs?.some(([from]) => from === file)
          );
          if (names.length) {
            indirect.push({ ...row(at, { ...entry, names }), via });
          }
        }
      }
    }
    this.say(`Importers of ${isFile ? file : subject}`);
    this.list('Direct', show(direct));
    this.list('Through a re-export', show(indirect));
    if (!direct.length) this.say('\nNo file imports it.');
    if (isFile && familyOf(file) === 'rust') {
      this.say(
        '\nRust `use` lines are not followed: search for those with rg.'
      );
    }
  }

  outline(subject) {
    const file = repoPath(this.root, subject);
    if (!file) throw new CodeGraphError(`No such file: ${subject}`, 2);
    const record = this.graph.files.get(file);
    if (!record) {
      throw new CodeGraphError(
        `${file} is not indexed: only ${EXTENSIONS.join(' ')} files that git doesn't ignore are.`,
        2
      );
    }
    this.say(`${file} (${this.sourceLines(file).length} lines)`);
    const depth = [];
    const rows = [];
    record.decls.forEach((decl, i) => {
      const parent = decl.p >= 0 ? record.decls[decl.p] : undefined;
      depth[i] = parent ? depth[decl.p] + 1 : 0;
      if (
        depth[i] > 9 ||
        (parent &&
          ['function', 'method'].includes(parent.k) &&
          decl.k !== 'field')
      ) {
        // What a function keeps to itself is not part of the outline.
        depth[i] = 10;
        return;
      }
      const lines = decl.el > decl.l ? `${decl.l}-${decl.el}` : `${decl.l}`;
      rows.push(
        `${'  '.repeat(depth[i])}${lines}  ${decl.x ? 'export ' : ''}${decl.k} ${decl.n}${decl.t ? `: ${decl.t}` : ''}`
      );
    });
    const limit = Math.max(this.limit, 200);
    for (const row of rows.slice(0, limit)) this.say(row);
    if (rows.length > limit) this.say(`… and ${rows.length - limit} more`);
    if (!rows.length) this.say('It declares nothing by name.');
  }

  result() {
    const text = this.out.join('\n');
    if (text.length <= this.maxChars) return text;
    return `${text.slice(0, text.lastIndexOf('\n', this.maxChars))}\n… cut at ${this.maxChars} characters. The script's --max-chars and --limit show more.`;
  }
}

async function main() {
  const args = readArgs();
  let index;
  try {
    index = await buildIndex(args.root, args.cache);
  } catch (error) {
    if (error.code === 'MODULE_NOT_FOUND') {
      throw new CodeGraphError(
        '@vscode/tree-sitter-wasm is not installed: run `yarn install` in the main checkout (a worktree links to its node_modules), or the install_deps tool in an agent run.'
      );
    }
    throw error;
  }
  const session = new Session(index.graph, args);
  session[args.command](args.subject, args.place);
  console.log(session.result());
}

try {
  await main();
} catch (error) {
  console.error(error instanceof CodeGraphError ? error.message : error);
  process.exitCode = error.exitCode ?? 1;
}
