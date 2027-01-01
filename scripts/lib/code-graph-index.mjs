// Joins the per-file records of code-graph-parse.mjs: which module an import
// names, which declaration a call reaches. A call that can't be settled is
// returned as unknown, never as a guess.
import { execFileSync } from 'node:child_process';
import {
  lstatSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from 'node:fs';
import { extname, join, posix } from 'node:path';

import {
  EXTENSIONS,
  familyOf,
  loadParser,
  PARSER_VERSION,
  parseFile,
} from './code-graph-parse.mjs';

// Larger files are bundles or data.
const MAX_BYTES = 1_000_000;
const MEMBERS = new Set(['method', 'field', 'property']);
const TYPES = new Set(['class', 'interface', 'struct', 'trait', 'enum', 'type']);

export function git(root, args, input) {
  return execFileSync('git', args, {
    cwd: root,
    encoding: 'utf8',
    input,
    maxBuffer: 1 << 28,
    stdio: ['pipe', 'pipe', 'pipe'],
  });
}

/** Source files and package.json files with the hash of what is on disk. */
function listFiles(root) {
  const wanted = path =>
    EXTENSIONS.includes(extname(path)) || /(^|\/)package\.json$/.test(path);
  const files = new Map();
  for (const entry of git(root, ['ls-files', '-s', '-z']).split('\0')) {
    const match = /^(\d+) (\w+) \d\t([\s\S]+)$/.exec(entry);
    // Mode 100: a regular file, not a symlink or a submodule.
    if (match?.[1].startsWith('100') && wanted(match[3])) {
      files.set(match[3], match[2]);
    }
  }
  const changed = git(root, [
    'ls-files',
    '-m',
    '-o',
    '--exclude-standard',
    '-z',
  ]).split('\0');
  const present = [];
  for (const path of new Set(changed.filter(wanted))) {
    const isFile = lstatSync(join(root, path), {
      throwIfNoEntry: false,
    })?.isFile();
    if (isFile && !path.includes('\n')) present.push(path);
    else files.delete(path);
  }
  if (present.length) {
    const hashes = git(
      root,
      ['hash-object', '--stdin-paths'],
      present.join('\n') + '\n'
    ).split('\n');
    present.forEach((path, i) => files.set(path, hashes[i]));
  }
  return files;
}

/**
 * The records of every source file. Parsed ones are kept in `cacheDir` by
 * content hash, so worktrees share them and a branch switch costs only the
 * files that differ.
 */
export async function buildIndex(root, cacheDir) {
  const listed = listFiles(root);
  const cacheFile = join(cacheDir, `records-v${PARSER_VERSION}.ndjson`);
  const cached = new Map();
  try {
    for (const line of readFileSync(cacheFile, 'utf8').split('\n')) {
      const tab = line.indexOf('\t');
      if (tab > 0) cached.set(line.slice(0, tab), line.slice(tab + 1));
    }
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  const files = new Map();
  const packages = [];
  const used = new Set();
  let parsed = 0;
  for (const [path, hash] of listed) {
    if (path.endsWith('package.json')) {
      packages.push(path);
      continue;
    }
    const key = hash + extname(path);
    used.add(key);
    if (!cached.has(key)) {
      if (!parsed++) await loadParser();
      const source = readFileSync(join(root, path), 'utf8');
      const record =
        source.length > MAX_BYTES
          ? { decls: [], calls: [], imports: [], exports: [], locals: [] }
          : await parseFile(path, source);
      cached.set(key, JSON.stringify(record));
    }
    files.set(path, JSON.parse(cached.get(key)));
  }
  if (parsed) {
    // Other checkouts' records stay until they outnumber this one's.
    const keep = cached.size > used.size * 3 ? used : cached.keys();
    mkdirSync(cacheDir, { recursive: true });
    const draft = `${cacheFile}.${process.pid}`;
    writeFileSync(
      draft,
      [...keep].map(key => `${key}\t${cached.get(key)}\n`).join('')
    );
    renameSync(draft, cacheFile);
  }
  return { graph: new Graph(root, files, packages), parsed };
}

/** `text` with a package.json `exports` or tsconfig `paths` pattern applied. */
function applyPattern(pattern, target, text) {
  const star = pattern.indexOf('*');
  if (star < 0) return pattern === text ? target : undefined;
  const before = pattern.slice(0, star);
  const after = pattern.slice(star + 1);
  if (
    text.length < before.length + after.length ||
    !text.startsWith(before) ||
    !text.endsWith(after)
  ) {
    return undefined;
  }
  const middle = text.slice(before.length, text.length - after.length);
  return target.replaceAll('*', middle);
}

const targetsIn = value =>
  typeof value === 'string'
    ? [value]
    : value && typeof value === 'object'
      ? Object.values(value).flatMap(targetsIn)
      : [];

export class Graph {
  constructor(root, files, packageFiles) {
    this.root = root;
    this.files = files;
    this.byName = new Map();
    for (const [file, { decls }] of files) {
      decls.forEach((decl, i) => {
        const same = this.byName.get(decl.n);
        if (same) same.push([file, i]);
        else this.byName.set(decl.n, [[file, i]]);
      });
    }
    this.packages = new Map();
    for (const path of packageFiles) {
      const json = this.readJson(path);
      if (json?.name) {
        this.packages.set(json.name, { dir: posix.dirname(path), json });
      }
    }
    this.aliases = Object.entries(
      this.readJson('tsconfig.json')?.compilerOptions?.paths ?? {}
    );
    this.modules = new Map();
  }

  readJson(path) {
    try {
      return JSON.parse(readFileSync(join(this.root, path), 'utf8'));
    } catch {
      return undefined;
    }
  }

  /** The source file at a path written with or without its extension. */
  sourceAt(path) {
    const clean = posix.normalize(path);
    if (clean.startsWith('..')) return undefined;
    const bare = clean.replace(/\.([mc]?)jsx?$/, '.$1ts');
    const tries = [clean, bare, bare.replace(/\.ts$/, '.tsx')];
    for (const ext of EXTENSIONS) tries.push(clean + ext);
    for (const ext of EXTENSIONS) tries.push(posix.join(clean, `index${ext}`));
    return tries.find(at => this.files.has(at));
  }

  /** The file a module specifier names, or undefined for an outside package. */
  moduleFile(from, spec) {
    const key = `${/^\./.test(spec) || from.endsWith('.py') ? posix.dirname(from) : ''}\0${spec}`;
    if (!this.modules.has(key)) {
      this.modules.set(
        key,
        from.endsWith('.py')
          ? this.pythonModule(from, spec)
          : this.jsModule(from, spec)
      );
    }
    return this.modules.get(key);
  }

  jsModule(from, spec) {
    const path = spec.replace(/\?.*$/, '');
    if (path.startsWith('.')) {
      return this.sourceAt(posix.join(posix.dirname(from), path));
    }
    for (const [pattern, targets] of this.aliases) {
      for (const target of targets) {
        const at = applyPattern(pattern, target, path);
        const file = at && this.sourceAt(at);
        if (file) return file;
      }
    }
    const name = /^(@[^/]+\/)?[^/]+/.exec(path)?.[0];
    const found = this.packages.get(name);
    if (!found) return undefined;
    const { dir, json } = found;
    const sub = `.${path.slice(name.length)}`;
    const exported =
      typeof json.exports === 'string' ? { '.': json.exports } : json.exports;
    for (const [pattern, value] of Object.entries(exported ?? {})) {
      for (const target of targetsIn(value)) {
        const at = applyPattern(pattern, target, sub);
        const file = at && this.sourceAt(posix.join(dir, at));
        if (file) return file;
      }
    }
    if (exported) return undefined;
    return sub === '.'
      ? this.sourceAt(posix.join(dir, json.main ?? 'index')) ??
          this.sourceAt(posix.join(dir, 'src/index'))
      : this.sourceAt(posix.join(dir, sub));
  }

  pythonModule(from, spec) {
    const [, dots, name] = /^(\.*)(.*)$/.exec(spec);
    const path = name.replaceAll('.', '/');
    const at = dir =>
      [`${path}.py`, posix.join(path, '__init__.py')]
        .map(file => posix.join(dir, file))
        .find(file => this.files.has(file));
    let dir = posix.dirname(from);
    if (dots) {
      for (let i = 1; i < dots.length; i++) dir = posix.dirname(dir);
      return at(dir);
    }
    for (;;) {
      const file = at(dir);
      if (file || dir === '.') return file;
      dir = posix.dirname(dir);
    }
  }

  decl([file, i]) {
    return this.files.get(file).decls[i];
  }

  /** `DocsService/createDoc` */
  pathOf([file, i]) {
    const { decls } = this.files.get(file);
    const names = [];
    for (let at = i; at >= 0; at = decls[at].p) names.unshift(decls[at].n);
    return names.join('/');
  }

  /** Overloads, and a type and a value of one name, are one symbol. */
  keyOf(ref) {
    return `${ref[0]}\0${this.pathOf(ref)}`;
  }

  /** Declarations whose name path ends with `namePath`. */
  find(namePath, file) {
    const wanted = namePath.split('/').filter(Boolean);
    return (this.byName.get(wanted.at(-1)) ?? []).filter(
      ref =>
        (!file || ref[0] === file || ref[0].startsWith(`${file}/`)) &&
        `/${this.pathOf(ref)}`.endsWith(`/${wanted.join('/')}`)
    );
  }

  /** What a module exports under a name: `{refs}`, `{module}` or undefined. */
  exportOf(file, name, seen = new Set()) {
    const key = `${file}\0${name}`;
    const record = this.files.get(file);
    if (!record || seen.has(key)) return undefined;
    seen.add(key);
    const python = file.endsWith('.py');
    const refs = [];
    record.decls.forEach((decl, i) => {
      if (
        decl.p === -1 &&
        ((decl.n === name && (decl.x || python)) ||
          (name === 'default' && decl.d))
      ) {
        refs.push([file, i]);
      }
    });
    if (refs.length) return { refs };
    for (const [exported, local] of record.exports) {
      if (exported === name) {
        const found = this.topLevel(file, local, seen);
        if (found) return found;
      }
    }
    if (python) return this.topLevel(file, name, seen);
    const stars = [];
    for (const { m, k, names } of record.imports) {
      if (k !== 'reexport') continue;
      for (const [exported, local] of names) {
        if (local === name) {
          const target = this.moduleFile(file, m);
          if (!target) return { outside: m };
          return exported === '*'
            ? { module: target }
            : this.exportOf(target, exported, seen);
        }
        if (local === '*') stars.push(m);
      }
    }
    for (const m of stars) {
      const target = this.moduleFile(file, m);
      const found = target && this.exportOf(target, name, seen);
      if (found) return found;
    }
    return undefined;
  }

  /** What a file's own top level calls `name`, its imports included. */
  topLevel(file, name, seen) {
    const record = this.files.get(file);
    const refs = [];
    record.decls.forEach((decl, i) => {
      if (decl.p === -1 && decl.n === name) refs.push([file, i]);
    });
    if (refs.length) return { refs };
    for (const { m, k, names } of record.imports) {
      if (k !== 'import') continue;
      const entry = names.find(([, local]) => local === name);
      if (!entry) continue;
      const target = this.moduleFile(file, m);
      if (!target) return { outside: m };
      if (entry[0] === '*') return { module: target };
      const found = this.exportOf(target, entry[0], seen);
      if (found) return found;
      if (file.endsWith('.py')) {
        const inner = this.moduleFile(
          file,
          m.endsWith('.') ? m + entry[0] : `${m}.${entry[0]}`
        );
        if (inner) return { module: inner };
      }
      // Imported from a file of the repo, but made in a way we can't read.
      return { unread: target };
    }
    return undefined;
  }

  /** What `name` means at an offset in a file. */
  lookup(file, name, offset) {
    const { decls, locals } = this.files.get(file);
    let best;
    const consider = (size, value) => {
      if (!best || size < best.size) best = { size, value };
    };
    for (const local of locals) {
      if (local.n === name && local.s <= offset && offset < local.e) {
        consider(local.e - local.s, { local });
      }
    }
    decls.forEach((decl, i) => {
      if (decl.n !== name || decl.p === -1 || MEMBERS.has(decl.k)) return;
      const around = decls[decl.p];
      // Rust calls these through `self.` or `Self::`.
      if (around.k === 'impl' || around.k === 'trait') return;
      if (around.s <= offset && offset < around.e) {
        consider(around.e - around.s, { refs: [[file, i]] });
      }
    });
    return best?.value ?? this.topLevel(file, name);
  }

  /** The declarations of the type called `name` at a place in a file. */
  typeAt(file, name, offset) {
    const found = this.lookup(file, name, offset);
    return found?.refs?.filter(ref => TYPES.has(this.decl(ref).k));
  }

  /** The class or `impl` around an offset. */
  classAround(file, offset) {
    const { decls } = this.files.get(file);
    let best;
    decls.forEach((decl, i) => {
      if (
        (decl.k === 'class' || decl.k === 'impl' || decl.k === 'trait') &&
        decl.s <= offset &&
        offset < decl.e
      ) {
        best = [file, i];
      }
    });
    return best && [best];
  }

  /** A type's member, its base types' included. */
  member(types, name, seen = new Set()) {
    for (const ref of types) {
      const key = this.keyOf(ref);
      if (seen.has(key)) continue;
      seen.add(key);
      const [file, i] = ref;
      const { decls } = this.files.get(file);
      const own = decls[i];
      const refs = [];
      decls.forEach((decl, j) => {
        if (decl.n !== name || decl.p < 0) return;
        const around = decls[decl.p];
        const sameImpl =
          familyOf(file) === 'rust' && around.n === own.n && around.k === 'impl';
        if (decl.p === i || sameImpl) refs.push([file, j]);
      });
      if (refs.length) return refs;
      const found = this.member(this.basesOf(ref), name, seen);
      if (found) return found;
    }
    return undefined;
  }

  basesOf(ref) {
    const { b = [], i = [], s } = this.decl(ref);
    return [...b, ...i].flatMap(name => this.typeAt(ref[0], name, s) ?? []);
  }

  /** The same member on every type this one extends or implements. */
  inherited(ref) {
    const { decls } = this.files.get(ref[0]);
    const { n, p } = decls[ref[1]];
    const found = new Map();
    const walk = type => {
      for (const base of this.basesOf(type)) {
        const refs = this.member([base], n);
        if (refs && !found.has(this.keyOf(refs[0]))) {
          found.set(this.keyOf(refs[0]), refs[0]);
          walk(base);
        }
      }
    };
    if (p >= 0 && MEMBERS.has(decls[ref[1]].k)) walk([ref[0], p]);
    return found;
  }

  /**
   * What a receiver such as `this.docs.list` is: `{types}`, `{module}`,
   * `{outside}` or undefined.
   */
  receiver(file, text, offset) {
    const made = /^new ([\w$]+)$/.exec(text);
    if (made) return this.asType(file, made[1], offset);
    const steps = text.split(/\.|::/);
    let at;
    for (const [index, step] of steps.entries()) {
      const [, name, called, given] = /^([\w$#]*)(\((.*)\))?$/.exec(step) ?? [];
      if (!name) return undefined;
      if (given && /^(get|use|create|inject|resolve|provide)/.test(name)) {
        at = this.asType(file, given, offset);
      } else if (index === 0) {
        if (/^(this|self|Self)$/.test(name)) {
          const types = this.classAround(file, offset);
          at = types && { types };
        } else if (name === 'super') {
          const around = this.classAround(file, offset);
          at = around && { types: this.basesOf(around[0]) };
        } else {
          const found = this.lookup(file, name, offset);
          // Nothing here declares or imports it: `Date`, `window`.
          if (!found && familyOf(file) === 'js') return { outside: 'global' };
          at = this.valueOf(file, found, offset, called);
        }
      } else if (at.module) {
        at = this.valueOf(at.module, this.exportOf(at.module, name), 0, called);
      } else if (at.types) {
        const refs = this.member(at.types, name);
        at = refs && this.typeOf(refs);
      }
      if (!at || at.outside) return at;
    }
    return at;
  }

  asType(file, name, offset) {
    const found = this.lookup(file, name, offset);
    if (found?.outside) return found;
    const types = found?.refs?.filter(ref => TYPES.has(this.decl(ref).k));
    return types?.length ? { types } : undefined;
  }

  /** The type of a declared field, variable or function result. */
  typeOf(refs) {
    for (const ref of refs) {
      const { t, s } = this.decl(ref);
      if (t) return this.asType(ref[0], t, s);
    }
    return undefined;
  }

  valueOf(file, found, offset, called) {
    if (!found) return undefined;
    if (found.local) {
      return found.local.t && this.asType(file, found.local.t, offset);
    }
    if (!found.refs) return found.unread ? undefined : found;
    const types = found.refs.filter(ref => TYPES.has(this.decl(ref).k));
    if (types.length && !called) return { types };
    return this.typeOf(found.refs);
  }

  /**
   * Where a call goes: `{refs}` when settled, `{outside}` when it leaves the
   * repo or names no declaration, `{}` when it can't be told.
   */
  resolve(file, call) {
    if (call.r === undefined) {
      const found = this.lookup(file, call.n, call.s);
      if (found?.refs) return found;
      if (found?.outside) return found;
      if (!found && familyOf(file) === 'js') return { outside: 'global' };
      return {};
    }
    if (!call.r) return {};
    const at = this.receiver(file, call.r, call.s);
    if (at?.outside) return at;
    if (at?.module) {
      const found = this.exportOf(at.module, call.n);
      return found?.refs || found?.outside ? found : {};
    }
    const refs = at?.types && this.member(at.types, call.n);
    return refs ? { refs } : {};
  }

  /** The innermost named declaration around a call. */
  around(file, offset) {
    const { decls } = this.files.get(file);
    let best;
    decls.forEach((decl, i) => {
      if (decl.s <= offset && offset < decl.e) best = [file, i];
    });
    return best;
  }
}
