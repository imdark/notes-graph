// What a change reaches: the files that use the changed names, the files that
// use those, and so on. Works on names, not whole files, so editing one
// function of a module leaves the users of its other functions out.
//
// A file is read as its top-level statements ("units"): the names each
// declares and the names it uses. A change to a unit reaches the units of the
// file that use it, then the files that import what those export. Re-exports
// are passed through and don't count as a step.
import { readFileSync } from 'node:fs';
import { join, posix } from 'node:path';

const SOURCE = /\.[mc]?[jt]sx?$/;
// Larger files are bundles or data.
const MAX_CHARS = 1_000_000;
const INDEX = ['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs'];
/** Stands for every name of a module: `import * as`, `import()`, `require`. */
const ALL = '*';

export const isSource = path => SOURCE.test(path);

const emptyRecord = () => ({ units: [], imports: [], exports: [], from: [] });

/** The tokens of a node, so that spacing and comments don't count. */
function tokensOf(ts, file, node) {
  const tokens = [];
  const visit = child => {
    if (ts.isJSDoc(child)) return;
    const children = child.getChildren(file);
    if (children.length) children.forEach(visit);
    else tokens.push(child.getText(file));
  };
  visit(node);
  return tokens.join('\0');
}

function boundNames(ts, name) {
  if (ts.isIdentifier(name)) return [name.text];
  return name.elements.flatMap(element =>
    ts.isOmittedExpression(element) ? [] : boundNames(ts, element.name)
  );
}

/**
 * One file as:
 *   units    {names, uses, loads, text?}: a top-level statement. `loads` are
 *            the modules it names itself: import(), require(), typeof import()
 *   imports  [module, imported name, local name]; the imported name is null
 *            for `import './x'`
 *   exports  [exported name, local name]
 *   from     [module, name there, exported name]; both '*' for `export *`
 */
export function readModule(ts, path, source, withText = false) {
  const record = emptyRecord();
  if (source.length > MAX_CHARS) return record;
  const file = ts.createSourceFile(
    path,
    source,
    ts.ScriptTarget.Latest,
    false,
    /\.[jt]sx$/.test(path) || /\.[mc]?js$/.test(path)
      ? ts.ScriptKind.TSX
      : ts.ScriptKind.TS
  );

  for (const node of file.statements) {
    if (ts.isImportDeclaration(node)) {
      const module = node.moduleSpecifier.text;
      const clause = node.importClause;
      if (!clause) record.imports.push([module, null, null]);
      if (clause?.name) {
        record.imports.push([module, 'default', clause.name.text]);
      }
      const bindings = clause?.namedBindings;
      if (bindings && ts.isNamespaceImport(bindings)) {
        record.imports.push([module, ALL, bindings.name.text]);
      } else if (bindings) {
        for (const item of bindings.elements) {
          record.imports.push([
            module,
            (item.propertyName ?? item.name).text,
            item.name.text,
          ]);
        }
      }
      continue;
    }
    if (ts.isExportDeclaration(node)) {
      const module = node.moduleSpecifier?.text;
      const clause = node.exportClause;
      if (!clause) record.from.push([module, ALL, ALL]);
      else if (ts.isNamespaceExport(clause)) {
        record.from.push([module, ALL, clause.name.text]);
      } else {
        for (const item of clause.elements) {
          const inner = (item.propertyName ?? item.name).text;
          if (module) record.from.push([module, inner, item.name.text]);
          else record.exports.push([item.name.text, inner]);
        }
      }
      continue;
    }

    const names = [];
    if (ts.isVariableStatement(node)) {
      for (const declared of node.declarationList.declarations) {
        names.push(...boundNames(ts, declared.name));
      }
    } else if (ts.isExportAssignment(node)) {
      names.push('default');
      record.exports.push(['default', 'default']);
    } else if (node.name && ts.isIdentifier(node.name)) {
      names.push(node.name.text);
    }
    const marks = ts.canHaveModifiers(node) ? ts.getModifiers(node) ?? [] : [];
    const has = kind => marks.some(mark => mark.kind === kind);
    if (has(ts.SyntaxKind.ExportKeyword)) {
      if (has(ts.SyntaxKind.DefaultKeyword)) {
        if (!names.length) names.push('default');
        record.exports.push(['default', names[0]]);
      } else {
        for (const name of names) record.exports.push([name, name]);
      }
    }

    const uses = new Set();
    const loads = new Set();
    const visit = child => {
      if (ts.isIdentifier(child)) {
        uses.add(child.text);
        return;
      }
      if (ts.isPropertyAccessExpression(child)) {
        visit(child.expression);
        return;
      }
      if (ts.isImportTypeNode(child)) {
        if (ts.isLiteralTypeNode(child.argument)) {
          loads.add(child.argument.literal.text);
        }
        child.typeArguments?.forEach(visit);
        return;
      }
      if (
        ts.isCallExpression(child) &&
        child.arguments.length &&
        ts.isStringLiteralLike(child.arguments[0]) &&
        (child.expression.kind === ts.SyntaxKind.ImportKeyword ||
          (ts.isIdentifier(child.expression) &&
            child.expression.text === 'require'))
      ) {
        loads.add(child.arguments[0].text);
      }
      // `new URL('./worker.ts', import.meta.url)`
      if (
        ts.isNewExpression(child) &&
        ts.isIdentifier(child.expression) &&
        child.expression.text === 'URL' &&
        child.arguments?.length === 2 &&
        ts.isStringLiteralLike(child.arguments[0]) &&
        child.arguments[0].text.startsWith('.')
      ) {
        loads.add(child.arguments[0].text);
      }
      // A key or a member's own name is not a use of a name in scope.
      const own = child.name;
      const skip =
        own &&
        ts.isIdentifier(own) &&
        (ts.isPropertyAssignment(child) ||
          ts.isJsxAttribute(child) ||
          ts.isClassElement(child) ||
          ts.isTypeElement(child) ||
          ts.isEnumMember(child))
          ? own
          : undefined;
      ts.forEachChild(child, inner => {
        if (inner !== skip) visit(inner);
      });
    };
    ts.forEachChild(node, visit);
    for (const name of names) uses.delete(name);
    record.units.push({
      names,
      uses,
      loads: [...loads],
      ...(withText && { text: tokensOf(ts, file, node) }),
    });
  }

  // Only names this file binds can lead anywhere.
  const bound = new Set(record.imports.map(([, , local]) => local));
  for (const unit of record.units) unit.names.forEach(name => bound.add(name));
  for (const unit of record.units) {
    unit.uses = [...unit.uses].filter(name => bound.has(name));
  }
  return record;
}

/**
 * Where a change starts in one file, from the file before and after (null
 * when it isn't there). Names of both sides count, so a removed export leads
 * to whoever still imports it.
 *
 * `names` are local names, `exported` the names whose export changed without
 * a local one (re-exports), `stars` the modules of changed `export *` lines,
 * `effect` a changed statement that declares nothing.
 */
export function changedNames(before, after) {
  const names = new Set();
  const exported = new Set();
  const stars = new Set();
  let effect = false;
  for (const [mine, other] of [
    [before, after],
    [after, before],
  ]) {
    if (!mine) continue;
    const theirs = new Set(
      other?.units.map(unit => `${unit.names}\0${unit.text}`)
    );
    for (const unit of mine.units) {
      if (theirs.has(`${unit.names}\0${unit.text}`)) continue;
      if (unit.names.length) unit.names.forEach(name => names.add(name));
      else effect = true;
    }
    const differ = (key, each) => {
      const seen = new Set(other?.[key].map(entry => entry.join('\0')));
      for (const entry of mine[key]) {
        if (!seen.has(entry.join('\0'))) each(entry);
      }
    };
    differ('imports', ([, , local]) => {
      if (local === null) effect = true;
      else names.add(local);
    });
    differ('exports', ([name]) => exported.add(name));
    differ('from', ([module, , name]) => {
      if (name === ALL) stars.add(module);
      else exported.add(name);
    });
  }
  return { names, exported, stars, effect };
}

/** `text` with an `exports` or `paths` pattern applied, or undefined. */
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
  return target.replaceAll(
    '*',
    text.slice(before.length, text.length - after.length)
  );
}

const targetsIn = value =>
  typeof value === 'string'
    ? [value]
    : value && typeof value === 'object'
      ? Object.values(value).flatMap(targetsIn)
      : [];

export class ImportGraph {
  /**
   * `paths` are the files on disk, relative to `root`. `gone` are files the
   * change deleted, as [path, record], so their last importers are found.
   */
  constructor(ts, root, paths, gone = []) {
    this.ts = ts;
    this.root = root;
    this.paths = new Set(paths);
    this.gone = new Map(gone);
    this.records = new Map(this.gone);
    this.packages = new Map();
    for (const path of this.paths) {
      if (isSource(path)) {
        this.records.set(path, readModule(ts, path, this.read(path)));
      } else if (posix.basename(path) === 'package.json') {
        const json = this.readJson(path);
        if (json?.name) {
          this.packages.set(json.name, { dir: posix.dirname(path), json });
        }
      }
    }
    this.aliases = Object.entries(
      this.readJson('tsconfig.json')?.compilerOptions?.paths ?? {}
    );
    this.resolved = new Map();
    this.link();
  }

  read(path) {
    return readFileSync(join(this.root, path), 'utf8');
  }

  /** JSON with comments, as a tsconfig is. */
  readJson(path) {
    if (!this.paths.has(path)) return undefined;
    return this.ts.parseConfigFileTextToJson(path, this.read(path)).config;
  }

  fileAt(path) {
    const clean = posix.normalize(path);
    if (clean.startsWith('..')) return undefined;
    const tries = [clean];
    // `./x.js` is how an ES module writes its `./x.ts`.
    if (/\.[mc]?jsx?$/.test(clean)) {
      const source = clean.replace(/\.([mc]?)js(x?)$/, '.$1ts$2');
      tries.unshift(source, source.replace(/\.ts$/, '.tsx'));
    }
    for (const end of INDEX) tries.push(clean + end);
    for (const end of INDEX) tries.push(posix.join(clean, `index${end}`));
    return (
      tries.find(at => this.paths.has(at)) ??
      tries.find(at => this.gone.has(at))
    );
  }

  /** The file a module name leads to; undefined for an outside package. */
  moduleFile(from, module) {
    const path = module.replace(/^[\w-]+!/, '').replace(/[?#].*$/, '');
    if (path.startsWith('.')) {
      return this.fileAt(posix.join(posix.dirname(from), path));
    }
    if (!this.resolved.has(path)) this.resolved.set(path, this.byName(path));
    return this.resolved.get(path);
  }

  byName(path) {
    for (const [pattern, targets] of this.aliases) {
      for (const target of targets) {
        const at = applyPattern(pattern, target, path);
        const file = at && this.fileAt(at);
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
        const file = at && this.fileAt(posix.join(dir, at));
        if (file) return file;
      }
    }
    // A package's own tests reach its sources past its `exports`.
    if (exported) return this.fileAt(posix.join(dir, 'src', sub));
    return sub === '.'
      ? this.fileAt(posix.join(dir, json.main ?? 'index')) ??
          this.fileAt(posix.join(dir, 'src/index'))
      : this.fileAt(posix.join(dir, sub));
  }

  /** Turn every import around: who takes what from each file. */
  link() {
    this.users = new Map();
    this.unresolved = [];
    const add = (from, module, edge) => {
      const target = this.moduleFile(from, module);
      if (!target) {
        const name = /^(@[^/]+\/)?[^/]+/.exec(module)?.[0];
        if (module.startsWith('.') || this.packages.has(name)) {
          this.unresolved.push([from, module]);
        }
        return;
      }
      if (target === from) return;
      if (!this.users.has(target)) this.users.set(target, []);
      this.users.get(target).push({ file: from, ...edge });
    };
    for (const [file, record] of this.records) {
      if (this.gone.has(file) && !this.paths.has(file)) continue;
      for (const [module, name, local] of record.imports) {
        add(file, module, { name, local });
      }
      for (const [module, name, as] of record.from) add(file, module, { name, as });
      for (const unit of record.units) {
        for (const module of unit.loads) add(file, module, { name: ALL, unit });
      }
    }
  }

  /** The package a file is in, by its closest package.json. */
  packageOf(path) {
    for (let dir = posix.dirname(path); ; dir = posix.dirname(dir)) {
      const manifest = posix.join(dir, 'package.json');
      if (this.paths.has(manifest)) {
        return this.readJsonCached(manifest)?.name ?? dir;
      }
      if (dir === '.') return '.';
    }
  }

  readJsonCached(path) {
    this.json ??= new Map();
    if (!this.json.has(path)) this.json.set(path, this.readJson(path));
    return this.json.get(path);
  }

  /** The files that declare `name` at their top level and export it. */
  filesExporting(name) {
    return [...this.records]
      .filter(([, { units, exports }]) =>
        exports.some(
          ([, local]) =>
            local === name && units.some(unit => unit.names.includes(name))
        )
      )
      .map(([file]) => file);
  }

  /** A start that takes a whole file as changed. */
  wholeFile(path) {
    return changedNames(null, this.records.get(path) ?? emptyRecord());
  }

  /**
   * Follow changes out of their files. `starts` is [path, {names, exported,
   * stars, effect, before?}]; `before` is the file's record before the change.
   *
   * Answers `reached`: path -> {steps, from, name}, the shortest way there
   * (`name` is what it uses of `from`), starts left out; and `direct`:
   * path -> name -> the files that use that name of a start.
   */
  affected(starts, depth = Infinity) {
    const reached = new Map();
    const direct = new Map();
    const startPaths = new Set(starts.map(([path]) => path));
    const seen = new Set();
    let now = [];
    let next = [];
    const first = key => !seen.has(key) && !!seen.add(key);

    const arrive = (user, names, effect, source, steps) => {
      if (steps === 1) {
        if (!direct.has(source.file)) direct.set(source.file, new Map());
        const uses = direct.get(source.file);
        if (!uses.has(source.name)) uses.set(source.name, new Set());
        if (user !== source.file) uses.get(source.name).add(user);
      }
      if (!startPaths.has(user) && !reached.has(user)) {
        reached.set(user, { steps, from: source.file, name: source.name });
      }
      if (steps < depth) next.push({ file: user, names, effect, steps });
    };

    /** An export changed: hand it to whoever takes it. */
    const leave = (file, name, source, steps) => {
      if (!first(`export\0${file}\0${name}`)) return;
      for (const edge of this.users.get(file) ?? []) {
        // `import './x'` takes no name: only an effect reaches it.
        if (edge.name === null) continue;
        if (edge.name !== name && edge.name !== ALL) continue;
        if (edge.as !== undefined) {
          if (edge.as === ALL && name === 'default') continue;
          leave(edge.file, edge.as === ALL ? name : edge.as, source, steps);
        } else if (edge.unit) {
          arrive(
            edge.file,
            edge.unit.names,
            !edge.unit.names.length,
            source,
            steps + 1
          );
        } else {
          arrive(edge.file, [edge.local], false, source, steps + 1);
        }
      }
    };

    const befores = new Map(starts.map(([path, start]) => [path, start.before]));
    /** What `export *` from a file passes on, before or after the change. */
    const passedOn = (file, names = new Set(), visited = new Set()) => {
      if (!file || visited.has(file)) return names;
      visited.add(file);
      for (const record of [this.records.get(file), befores.get(file)]) {
        for (const [name] of record?.exports ?? []) names.add(name);
        for (const [module, , as] of record?.from ?? []) {
          if (as !== ALL) names.add(as);
          else passedOn(this.moduleFile(file, module), names, visited);
        }
      }
      names.delete('default');
      return names;
    };

    const within = start => {
      const { file, names, exported = [], stars = [] } = start;
      const { effect, steps, before } = start;
      for (const record of [this.records.get(file), before]) {
        if (!record) continue;
        const changed = new Set(names);
        const queue = [...changed];
        let runs = effect;
        while (queue.length) {
          const name = queue.pop();
          for (const unit of record.units) {
            if (!unit.uses.includes(name)) continue;
            if (!unit.names.length) runs = true;
            for (const own of unit.names) {
              if (!changed.has(own)) {
                changed.add(own);
                queue.push(own);
              }
            }
          }
        }
        for (const [name, local] of record.exports) {
          if (changed.has(local)) leave(file, name, { file, name }, steps);
        }
        if (runs && first(`effect\0${file}`)) {
          for (const edge of this.users.get(file) ?? []) {
            if (edge.name === null || edge.unit) {
              const unitNames = edge.unit?.names ?? [];
              arrive(
                edge.file,
                unitNames,
                !unitNames.length,
                { file, name: null },
                steps + 1
              );
            }
          }
        }
      }
      for (const name of exported) leave(file, name, { file, name }, steps);
      for (const module of stars) {
        for (const name of passedOn(this.moduleFile(file, module))) {
          leave(file, name, { file, name }, steps);
        }
      }
      // A stylesheet or a JSON file has no names: all its importers use it.
      if (!this.records.has(file) && first(`asset\0${file}`)) {
        for (const edge of this.users.get(file) ?? []) {
          const unitNames = edge.unit?.names ?? [edge.local].filter(Boolean);
          arrive(
            edge.file,
            unitNames,
            !unitNames.length,
            { file, name: null },
            steps + 1
          );
        }
      }
    };

    for (const [file, start] of starts) now.push({ file, steps: 0, ...start });
    while (now.length) {
      now.forEach(within);
      now = next;
      next = [];
    }
    return { reached, direct };
  }

  /** The chain from a reached file back to where the change started. */
  trail(reached, path) {
    const steps = [path];
    for (let at = reached.get(path); at; at = reached.get(at.from)) {
      steps.push(at.name ? `${at.from}#${at.name}` : at.from);
    }
    return steps;
  }
}
