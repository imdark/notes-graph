// Every reference to one symbol, resolved by the repo's own TypeScript server,
// so another class's method of the same name is left out.
//
//   node scripts/code-refs.mjs DocsService/createDoc
//   node scripts/code-refs.mjs DebugLogger packages/common/debug/src/index.ts
//   node scripts/code-refs.mjs createDoc packages/backend/server/src/core/doc/writer.ts
//   node scripts/code-refs.mjs createDoc packages/backend/server/src/core/doc/writer.ts:42
//
// Prints one `file:line: text` per reference (lines count from 1; imports and
// the declaration are references too), then the total.
//
// A name path matches from its end: `createDoc` finds the method on any class.
// When it matches several declarations they are listed and nothing is looked
// up. Parameters, destructured names and `{ shorthand }` properties don't count
// as declarations.
//
//   node scripts/code-refs.mjs DocsService/createDoc --rename addDoc
//   node scripts/code-refs.mjs DocsService/createDoc --rename addDoc --write
//   node scripts/code-refs.mjs DocsService/createDoc --unused
//
// --rename prints the rename as a diff on stdout and changes nothing; --write
// also applies it. Places that spell the old name but are not this symbol
// (strings, comments, JSON, other symbols) stay as they are and are listed on
// stderr.
//
// --unused says whether the symbol can be deleted: "Yes" (exit 0), "No" with
// the references, or "Not certain" with what to check first (both exit 3).
//
// Options: --root <dir>      the checkout to search (default: this one)
//          --timeout <secs>  give up on tsserver after this long (default 110,
//                            inside the 2 minutes an agent's shell call gets)
//
// Exit codes: 0 found, 1 failed, 2 no single declaration matches or bad usage,
// 3 --unused did not answer "Yes".
//
// The first answer takes about 20 s and tsserver can use over 5 GB, so run one
// at a time, on a computer with the memory for it.
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const USAGE =
  'usage: node scripts/code-refs.mjs <Name | Class/member> [file[:line]] [--rename <newName> [--write] | --unused] [--root <dir>] [--timeout <seconds>]';
const MAX_LISTED = 40;
const DIFF_CONTEXT = 3;
const TS_FILES = ['*.ts', '*.tsx', '*.mts', '*.cts'];
// Called by the browser or the language, never by name in the code.
const CALLED_BY_RUNTIME = new Set([
  'connectedCallback',
  'disconnectedCallback',
  'adoptedCallback',
  'attributeChangedCallback',
  'toJSON',
  'toString',
  'valueOf',
  'then',
]);

class CodeRefsError extends Error {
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
        timeout: { type: 'string', default: '110' },
        rename: { type: 'string' },
        write: { type: 'boolean', default: false },
        unused: { type: 'boolean', default: false },
        help: { type: 'boolean', short: 'h' },
      },
    });
  } catch (error) {
    throw new CodeRefsError(`${error.message}\n${USAGE}`, 2);
  }
  const { values, positionals } = parsed;
  if (values.help) {
    console.log(USAGE);
    process.exit(0);
  }
  const namePath = (positionals[0] ?? '').split('/').filter(Boolean);
  const timeoutMs = Number(values.timeout) * 1000;
  const { rename, write, unused } = values;
  if (
    !namePath.length ||
    positionals.length > 2 ||
    !(timeoutMs > 0) ||
    (unused && rename !== undefined) ||
    (write && rename === undefined)
  ) {
    throw new CodeRefsError(USAGE, 2);
  }
  const root = realpathSync(
    values.root ?? fileURLToPath(new URL('..', import.meta.url))
  );
  let file;
  let line;
  if (positionals[1]) {
    const [, path, at] = /^(.*?)(?::(\d+))?$/.exec(positionals[1]);
    const full = isAbsolute(path)
      ? path
      : [resolve(path), join(root, path)].find(p => existsSync(p));
    if (!full || !existsSync(full)) {
      throw new CodeRefsError(`No such file: ${path}`, 2);
    }
    file = relative(root, realpathSync(full));
    if (file.startsWith('..')) {
      throw new CodeRefsError(`${path} is outside ${root}`, 2);
    }
    line = at && Number(at);
  }
  return { namePath, file, line, root, timeoutMs, rename, write, unused };
}

/** Files that contain every word; `globs` limits which files are searched. */
function filesMentioning(root, words, globs) {
  const patterns = words.flatMap(word => ['-e', word]);
  try {
    return execFileSync(
      'git',
      [
        'grep',
        '--untracked',
        '-IlzwF',
        '--all-match',
        ...patterns,
        '--',
        ...globs,
      ],
      { cwd: root, encoding: 'utf8', maxBuffer: 1 << 28 }
    )
      .split('\0')
      .filter(Boolean);
  } catch (error) {
    // git grep exits 1 when nothing matches.
    if (error.status === 1) return [];
    throw new CodeRefsError(`git grep failed: ${error.message}`);
  }
}

/** What deleting this declaration would remove, its comment included. */
function ownRange(ts, node) {
  const list = node.parent;
  const removed =
    ts.isVariableDeclaration(node) &&
    ts.isVariableDeclarationList(list) &&
    list.declarations.length === 1 &&
    ts.isVariableStatement(list.parent)
      ? list.parent
      : node;
  return [removed.getFullStart(), removed.getEnd()];
}

/** Ways this declaration can be in use without a reference to show for it. */
function doubtsAbout(ts, node, name) {
  const doubts = [];
  const decorators =
    (ts.canHaveDecorators(node) && ts.getDecorators(node)) || [];
  if (decorators.length) {
    const names = decorators.map(d => d.getText().split('(')[0]).join(', ');
    doubts.push(`it is decorated with ${names}, so a framework may use it`);
  }
  if (
    ts.canHaveModifiers(node) &&
    ts.getModifiers(node)?.some(m => m.kind === ts.SyntaxKind.DefaultKeyword)
  ) {
    doubts.push('it is a default export, which a tool may load by file name');
  }
  if (ts.isEnumMember(node) || ts.isObjectLiteralExpression(node.parent)) {
    doubts.push(
      `it is a member of an ${ts.isEnumMember(node) ? 'enum' : 'object'}, which may be read as a whole or by a key from data`
    );
  }
  if (ts.isClassLike(node.parent) && CALLED_BY_RUNTIME.has(name)) {
    doubts.push(`the browser or the language calls ${name} itself`);
  }
  return doubts;
}

/** Declarations in one file whose path ends with `namePath`. */
function declarationsIn(ts, root, file, namePath) {
  const source = ts.createSourceFile(
    file,
    readSource(root, file).text,
    ts.ScriptTarget.Latest,
    true
  );
  const found = new Map();
  const scopeIds = new Map();
  const idOf = node => {
    if (!scopeIds.has(node)) scopeIds.set(node, scopeIds.size);
    return scopeIds.get(node);
  };

  const nameOf = node => {
    const declares =
      ts.isClassLike(node) ||
      ts.isInterfaceDeclaration(node) ||
      ts.isTypeAliasDeclaration(node) ||
      ts.isEnumDeclaration(node) ||
      ts.isEnumMember(node) ||
      ts.isModuleDeclaration(node) ||
      ts.isFunctionLike(node) ||
      ts.isVariableDeclaration(node) ||
      ts.isPropertyDeclaration(node) ||
      ts.isPropertySignature(node) ||
      ts.isPropertyAssignment(node) ||
      ts.isParameterPropertyDeclaration(node, node.parent);
    if (!declares || !node.name) return null;
    return ts.isIdentifier(node.name) ||
      ts.isPrivateIdentifier(node.name) ||
      ts.isStringLiteralLike(node.name)
      ? node.name
      : null;
  };

  // `scope` identifies the symbol table a name lands in: overloads, accessor
  // pairs and merged interfaces share one and are one symbol.
  const visit = (node, path, scope) => {
    const name = nameOf(node);
    if (name) {
      path = [...path, name.text];
      const isStatic =
        ts.canHaveModifiers(node) &&
        ts
          .getModifiers(node)
          ?.some(m => m.kind === ts.SyntaxKind.StaticKeyword);
      const symbol = `${scope}/${isStatic ? 'static ' : ''}${name.text}`;
      if (
        namePath.length <= path.length &&
        namePath.every(
          (part, i) => part === path[path.length - namePath.length + i]
        )
      ) {
        const at = source.getLineAndCharacterOfPosition(name.getStart(source));
        const declaration = found.get(symbol) ?? {
          file,
          path: path.join('/'),
          line: at.line + 1,
          offset: at.character + 1,
          name: name.text,
          // A variable, function, class or type, rather than a member.
          isBinding:
            ts.isVariableDeclaration(node) || ts.isDeclarationStatement(node),
          lines: [],
          ranges: [],
          doubts: new Set(),
        };
        declaration.lines.push(at.line + 1);
        declaration.ranges.push(ownRange(ts, node));
        for (const doubt of doubtsAbout(ts, node, name.text)) {
          declaration.doubts.add(doubt);
        }
        found.set(symbol, declaration);
      }
      scope = symbol;
    } else if (ts.isBlock(node) || ts.isObjectLiteralExpression(node)) {
      scope = `${scope}#${idOf(node)}`;
    }
    ts.forEachChild(node, child => visit(child, path, scope));
  };
  visit(source, [], '');
  return [...found.values()];
}

function findDeclaration(ts, { namePath, file, line, root }) {
  const files = file ? [file] : filesMentioning(root, namePath, TS_FILES);
  const all = files.flatMap(f => declarationsIn(ts, root, f, namePath));
  const matches = line ? all.filter(d => d.lines.includes(line)) : all;
  const wanted = namePath.join('/');
  const list = declarations =>
    declarations
      .slice(0, MAX_LISTED)
      .map(d => `  ${d.file}:${d.line}  ${d.path}`)
      .concat(
        declarations.length > MAX_LISTED
          ? [`  ... and ${declarations.length - MAX_LISTED} more`]
          : []
      )
      .join('\n');

  if (matches.length === 1) return matches[0];
  if (matches.length > 1) {
    throw new CodeRefsError(
      `${wanted} matches ${matches.length} declarations. Nothing was looked up; ` +
        `run it again with the file (or file:line) of the one you mean:\n${list(matches)}`,
      2
    );
  }
  const where = file ? ` in ${file}${line ? `:${line}` : ''}` : '';
  throw new CodeRefsError(
    `No declaration of ${wanted}${where}.` +
      (all.length ? ` It is declared at:\n${list(all)}` : ''),
    2
  );
}

/**
 * Asks tsserver one question about the declaration and resolves with the body
 * of its answer; rejects on a crash, timeout or refusal.
 */
function askServer(root, declaration, timeoutMs, command, preferences) {
  return new Promise((resolvePromise, reject) => {
    const server = spawn(
      process.execPath,
      [
        '--max-old-space-size=8192',
        join(root, 'node_modules/typescript/lib/tsserver.js'),
        '--disableAutomaticTypingAcquisition',
      ],
      { cwd: root, stdio: ['pipe', 'pipe', 'pipe'] }
    );
    const stop = () => server.kill('SIGKILL');
    const onSignal = () => {
      stop();
      process.exit(1);
    };
    const signals = ['SIGINT', 'SIGTERM', 'SIGHUP'];
    for (const signal of signals) process.on(signal, onSignal);

    let stderr = '';
    const finish = (error, body) => {
      clearTimeout(timer);
      for (const signal of signals) process.off(signal, onSignal);
      stop();
      if (error) {
        const detail = stderr.trim().slice(-2000);
        reject(new CodeRefsError(detail ? `${error}\n${detail}` : error));
      } else {
        resolvePromise(body);
      }
    };
    const timer = setTimeout(
      () => finish(`tsserver gave no answer in ${timeoutMs / 1000} s.`),
      timeoutMs
    );

    server.stderr.on('data', chunk => (stderr += chunk));
    server.on('error', error =>
      finish(`tsserver did not start: ${error.message}`)
    );
    // 'close' rather than 'exit', so stderr has been read by then.
    server.on('close', (code, signal) =>
      finish(`tsserver stopped before answering (${signal ?? `exit ${code}`}).`)
    );
    // Writing to a server that has died; 'close' reports it.
    server.stdin.on('error', () => {});

    const QUESTION_SEQ = 2;
    const onMessage = message => {
      if (
        message.type === 'event' &&
        message.event === 'projectLanguageServiceState' &&
        !message.body.languageServiceEnabled
      ) {
        finish(
          `tsserver turned off lookups for ${message.body.projectName} (too large), so the list would be incomplete.`
        );
      }
      if (message.type !== 'response' || message.request_seq !== QUESTION_SEQ) {
        return;
      }
      if (!message.success) {
        finish(`tsserver could not answer: ${message.message}`);
      } else {
        finish(null, message.body);
      }
    };

    let buffer = Buffer.alloc(0);
    server.stdout.on('data', chunk => {
      buffer = Buffer.concat([buffer, chunk]);
      for (;;) {
        const end = buffer.indexOf('\r\n\r\n');
        if (end < 0) return;
        const header = buffer.subarray(0, end).toString();
        const length = Number(/Content-Length: (\d+)/.exec(header)?.[1]);
        const start = end + 4;
        if (buffer.length < start + length) return;
        let message;
        try {
          message = JSON.parse(buffer.subarray(start, start + length));
        } catch {
          finish('tsserver sent something that is not a message.');
          return;
        }
        buffer = buffer.subarray(start + length);
        onMessage(message);
      }
    });

    const file = join(root, declaration.file);
    const send = (seq, command, args) =>
      server.stdin.write(
        JSON.stringify({ seq, type: 'request', command, arguments: args }) +
          '\n'
      );
    send(1, 'open', { file });
    if (preferences) send(3, 'configure', { preferences });
    send(QUESTION_SEQ, command, {
      file,
      line: declaration.line,
      offset: declaration.offset,
    });
  });
}

// The declaration is always in the answer, so an empty one means it failed.
const EMPTY_ANSWER = 'tsserver answered without even the declaration itself.';

async function findReferences(root, declaration, timeoutMs) {
  const body = await askServer(root, declaration, timeoutMs, 'references');
  if (!body?.refs?.length) throw new CodeRefsError(EMPTY_ANSWER);
  return body.refs
    .map(ref => ({
      file: relative(root, ref.file),
      line: ref.start.line,
      offset: ref.start.offset,
      text: (ref.lineText ?? '').trim(),
    }))
    .sort(
      (a, b) =>
        (a.file < b.file ? -1 : a.file > b.file ? 1 : 0) ||
        a.line - b.line ||
        a.offset - b.offset
    );
}

const count = (n, noun) => `${n} ${noun}${n === 1 ? '' : 's'}`;
const formatRef = ref => `${ref.file}:${ref.line}: ${ref.text}`;

/** A file's text as tsserver sees it: no byte order mark, its line numbers. */
function readSource(root, file) {
  const raw = readFileSync(join(root, file));
  const full = raw.toString('utf8');
  const bom = full.startsWith('\uFEFF') ? '\uFEFF' : '';
  const text = full.slice(bom.length);
  const starts = [0];
  for (const match of text.matchAll(/\r\n|[\n\r\u2028\u2029]/g)) {
    starts.push(match.index + match[0].length);
  }
  return {
    bom,
    text,
    isUtf8: Buffer.from(full).equals(raw),
    positionOf: at => starts[at.line - 1] + at.offset - 1,
    lineAt: position => {
      let line = starts.length;
      while (starts[line - 1] > position) line--;
      return {
        line,
        text: text
          .slice(starts[line - 1], starts[line])
          .trim()
          .slice(0, 200),
      };
    },
  };
}

/**
 * Places in any file git knows (not only TypeScript) that spell `name`,
 * except inside `covered`: a map from file to [start, end] ranges. Those in
 * folders closest to the file `near` come first, as the likeliest to matter.
 */
function otherMentions(root, name, covered, near) {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const word = new RegExp(`(?<![\\w$#])${escaped}(?![\\w$])`, 'g');
  const home = near.split('/');
  const closeness = file => {
    const parts = file.split('/');
    const differs = parts.findIndex((part, i) => part !== home[i]);
    return differs < 0 ? parts.length : differs;
  };
  const files = filesMentioning(root, [name], []).sort(
    (a, b) => closeness(b) - closeness(a) || (a < b ? -1 : 1)
  );
  return files.flatMap(file => {
    const source = readSource(root, file);
    const ranges = covered.get(file) ?? [];
    return [...source.text.matchAll(word)]
      .filter(
        ({ index }) =>
          !ranges.some(([start, end]) => index >= start && index < end)
      )
      .map(({ index }) => ({ file, ...source.lineAt(index) }));
  });
}

function listMentions(mentions) {
  const lines = mentions.slice(0, MAX_LISTED).map(m => `  ${formatRef(m)}`);
  if (mentions.length > MAX_LISTED) {
    lines.push(`  ... and ${mentions.length - MAX_LISTED} more`);
  }
  return lines;
}

/** A unified diff of two texts with the same number of lines. */
function unifiedDiff(file, before, after) {
  const a = before.split('\n');
  const b = after.split('\n');
  const total = a.at(-1) === '' ? a.length - 1 : a.length;
  const changed = a.flatMap((line, i) => (line === b[i] ? [] : [i]));
  const hunks = [];
  for (const i of changed) {
    const last = hunks.at(-1);
    if (last && i - last.at(-1) <= 2 * DIFF_CONTEXT) last.push(i);
    else hunks.push([i]);
  }
  const out = [`--- a/${file}`, `+++ b/${file}`];
  const push = (sign, lines, i) => {
    out.push(sign + lines[i]);
    if (i === a.length - 1) out.push('\\ No newline at end of file');
  };
  for (const hunk of hunks) {
    const from = Math.max(0, hunk[0] - DIFF_CONTEXT);
    const to = Math.min(total, hunk.at(-1) + DIFF_CONTEXT + 1);
    const span = `${from + 1},${to - from}`;
    out.push(`@@ -${span} +${span} @@`);
    for (let i = from; i < to; ) {
      if (a[i] === b[i]) {
        push(' ', a, i++);
        continue;
      }
      let end = i;
      while (end < to && a[end] !== b[end]) end++;
      for (let k = i; k < end; k++) push('-', a, k);
      for (let k = i; k < end; k++) push('+', b, k);
      i = end;
    }
  }
  return out.join('\n');
}

/** Start positions of the `a`s in object literals like `{ a }`. */
function shorthandStarts(ts, file, text) {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest);
  const starts = new Set();
  const visit = node => {
    if (ts.isShorthandPropertyAssignment(node)) {
      starts.add(node.name.getStart(source));
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return starts;
}

function checkNewName(ts, oldName, newName) {
  const isPrivate = oldName.startsWith('#');
  const scanner = ts.createScanner(ts.ScriptTarget.Latest, false);
  scanner.setText(newName);
  const kind = scanner.scan();
  const isName =
    kind === ts.SyntaxKind.PrivateIdentifier
      ? isPrivate
      : !isPrivate &&
        (kind === ts.SyntaxKind.Identifier ||
          kind > ts.SyntaxKind.LastFutureReservedWord);
  if (!isName || scanner.getTokenText() !== newName) {
    throw new CodeRefsError(
      `${oldName} can't be renamed to "${newName}": not a usable name${isPrivate ? ' (a private one starts with #)' : ''}.`,
      2
    );
  }
  if (newName === oldName) {
    throw new CodeRefsError(`It is already called ${newName}.`, 2);
  }
}

/** The files git ignores among `files`: built or installed, not source. */
function ignoredFiles(root, files) {
  try {
    return execFileSync('git', ['check-ignore', '-z', '--stdin'], {
      cwd: root,
      encoding: 'utf8',
      input: files.join('\0'),
    })
      .split('\0')
      .filter(Boolean);
  } catch (error) {
    // git check-ignore exits 1 when none is ignored.
    if (error.status === 1) return [];
    throw new CodeRefsError(`git check-ignore failed: ${error.message}`);
  }
}

async function renameSymbol(
  ts,
  declaration,
  { root, timeoutMs, rename, write }
) {
  const { name } = declaration;
  checkNewName(ts, name, rename);
  const body = await askServer(root, declaration, timeoutMs, 'rename', {
    // Turns `{ a }` into `{ a: b }`, so an object keeps its keys.
    providePrefixAndSuffixTextForRename: true,
  });
  if (body && !body.info.canRename) {
    throw new CodeRefsError(
      `tsserver refused the rename: ${body.info.localizedErrorMessage}`
    );
  }
  if (!body?.locs?.length) throw new CodeRefsError(EMPTY_ANSWER);

  const groups = body.locs
    .map(({ file, locs }) => ({ file: relative(root, file), locs }))
    .sort((a, b) => (a.file < b.file ? -1 : 1));
  const outside = groups.map(g => g.file).filter(f => f.startsWith('..'));
  const foreign = outside.concat(
    ignoredFiles(
      root,
      groups.map(g => g.file).filter(f => !f.startsWith('..'))
    )
  );
  if (foreign.length) {
    throw new CodeRefsError(
      `The rename reaches files that are not this repo's source, so nothing was changed:\n${foreign.map(f => `  ${f}`).join('\n')}`
    );
  }

  const covered = new Map();
  const edits = groups.map(({ file, locs }) => {
    const source = readSource(root, file);
    if (!source.isUtf8) throw new CodeRefsError(`${file} is not UTF-8.`);
    // tsserver turns `{ a }` into `{ b: a }` when `a` is imported, which leaves
    // a name that no longer exists. For a binding it is always `{ a: b }`.
    const shorthands =
      declaration.isBinding && locs.some(loc => loc.suffixText)
        ? shorthandStarts(ts, file, source.text)
        : new Set();
    const spans = locs
      .map(loc => {
        const start = source.positionOf(loc.start);
        const text = shorthands.has(start)
          ? `${name}: ${rename}`
          : `${loc.prefixText ?? ''}${rename}${loc.suffixText ?? ''}`;
        return { start, end: source.positionOf(loc.end), text };
      })
      .sort((a, b) => a.start - b.start);
    let after = '';
    let done = 0;
    for (const { start, end, text } of spans) {
      const found = source.text.slice(start, end);
      if (found !== name || start < done) {
        throw new CodeRefsError(
          `Expected ${name} at ${file}:${source.lineAt(start).line} but found "${found}". Nothing was changed.`
        );
      }
      after += source.text.slice(done, start) + text;
      done = end;
    }
    after += source.text.slice(done);
    covered.set(
      file,
      spans.map(({ start, end }) => [start, end])
    );
    const { bom, text: before, lineAt } = source;
    return { file, bom, before, after, spans, lineAt };
  });

  // Both searches read the files, so they come before the write.
  const left = otherMentions(root, name, covered, declaration.file);
  const clashes = otherMentions(
    root,
    rename,
    new Map(),
    declaration.file
  ).filter(m => covered.has(m.file));
  console.log(
    edits.map(e => unifiedDiff(e.file, e.before, e.after)).join('\n')
  );
  if (write) {
    for (const { file, bom, after } of edits) {
      writeFileSync(join(root, file), bom + after);
    }
  }

  const places = edits.reduce((n, e) => n + e.spans.length, 0);
  const notes = [
    `${write ? 'Renamed' : 'Would rename'} ${declaration.path} to ${rename}: ` +
      `${count(places, 'place')} in ${count(edits.length, 'file')}.` +
      (write
        ? ' Typecheck it.'
        : ' Nothing was written; add --write to apply it.'),
  ];
  const aliased = edits.flatMap(({ file, lineAt, spans }) =>
    spans
      .filter(({ text }) => text === `${rename} as ${name}`)
      .map(({ start }) => ({ file, ...lineAt(start) }))
  );
  if (aliased.length) {
    notes.push(
      '',
      `Still offered as ${name}, so code that gets it from here is unchanged:`,
      ...listMentions(aliased)
    );
  }
  if (clashes.length) {
    notes.push(
      '',
      `${rename} is already in the changed files; check that the two don't clash:`,
      ...listMentions(clashes)
    );
  }
  if (left.length) {
    notes.push(
      '',
      `${name} stays in ${count(left.length, 'other place')} that TypeScript doesn't tie to this symbol:`,
      ...listMentions(left)
    );
  }
  console.error(notes.join('\n'));
}

async function checkUnused(declaration, { root, timeoutMs }) {
  const { file, name, ranges, path, line } = declaration;
  const what = `${path} (${file}:${line})`;
  const source = readSource(root, file);
  const refs = await findReferences(root, declaration, timeoutMs);
  // Recursion and overloads go away with the declaration.
  const uses = refs.filter(ref => {
    if (ref.file !== file) return true;
    const position = source.positionOf(ref);
    return !ranges.some(([start, end]) => position >= start && position < end);
  });
  if (uses.length) {
    process.exitCode = 3;
    console.log(
      [
        `No: ${what} has ${count(uses.length, 'reference')} outside its own declaration.`,
        ...uses.map(ref => `  ${formatRef(ref)}`),
      ].join('\n')
    );
    return;
  }

  const mentions = otherMentions(root, name, new Map([[file, ranges]]), file);
  const doubts = [...declaration.doubts].map(doubt => `- ${doubt}`);
  if (mentions.length) {
    doubts.push(
      `- its name is in ${count(mentions.length, 'other place')} that TypeScript doesn't tie to it (strings, untyped code, files outside a tsconfig, or something else with that name):`,
      ...listMentions(mentions)
    );
  }
  if (doubts.length) {
    process.exitCode = 3;
    console.log(
      [`Not certain: ${what} has no references, but`, ...doubts].join('\n')
    );
    return;
  }
  console.log(
    `Yes: ${what} can be deleted. It has no references, and its name is nowhere else in the repo.`
  );
}

async function printReferences(declaration, { root, timeoutMs }) {
  const refs = await findReferences(root, declaration, timeoutMs);
  const files = new Set(refs.map(ref => ref.file)).size;
  console.log(
    [
      ...refs.map(formatRef),
      '',
      `${count(refs.length, 'reference')} in ${count(files, 'file')} to ${declaration.path} ` +
        `(${declaration.file}:${declaration.line}), declaration and imports included`,
    ].join('\n')
  );
}

async function main() {
  const args = readArgs();
  const lib = join(args.root, 'node_modules/typescript/lib/typescript.js');
  if (!existsSync(lib)) {
    throw new CodeRefsError(
      `No TypeScript in ${args.root}/node_modules. Run scripts/worktree-setup.sh or yarn install.`
    );
  }
  const ts = createRequire(import.meta.url)(lib);
  const declaration = findDeclaration(ts, args);
  if (args.rename !== undefined) await renameSymbol(ts, declaration, args);
  else if (args.unused) await checkUnused(declaration, args);
  else await printReferences(declaration, args);
}

try {
  await main();
} catch (error) {
  console.error(
    `code-refs: ${error instanceof CodeRefsError ? error.message : error.stack}`
  );
  process.exitCode = error.exitCode ?? 1;
}
