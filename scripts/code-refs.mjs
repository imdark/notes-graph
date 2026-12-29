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
// Options: --root <dir>      the checkout to search (default: this one)
//          --timeout <secs>  give up on tsserver after this long (default 110,
//                            inside the 2 minutes an agent's shell call gets)
//
// Exit codes: 0 found, 1 failed, 2 no single declaration matches or bad usage.
//
// The first answer takes about 20 s and tsserver can use over 5 GB, so run one
// at a time, on a computer with the memory for it.
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const USAGE =
  'usage: node scripts/code-refs.mjs <Name | Class/member> [file[:line]] [--root <dir>] [--timeout <seconds>]';
const MAX_LISTED = 40;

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
  if (!namePath.length || positionals.length > 2 || !(timeoutMs > 0)) {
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
  return { namePath, file, line, root, timeoutMs };
}

/** TypeScript files that contain every word of the name path. */
function filesMentioning(root, words) {
  const patterns = words.flatMap(word => ['-e', word]);
  try {
    return execFileSync(
      'git',
      [
        'grep',
        '--untracked',
        '-lzwF',
        '--all-match',
        ...patterns,
        '--',
        '*.ts',
        '*.tsx',
        '*.mts',
        '*.cts',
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

/** Declarations in one file whose path ends with `namePath`. */
function declarationsIn(ts, root, file, namePath) {
  const source = ts.createSourceFile(
    file,
    readFileSync(join(root, file), 'utf8'),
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
          lines: [],
        };
        declaration.lines.push(at.line + 1);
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
  const files = file ? [file] : filesMentioning(root, namePath);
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

/** Asks tsserver for the references; rejects on a crash, timeout or refusal. */
function askReferences(root, declaration, timeoutMs) {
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
    const finish = (error, refs) => {
      clearTimeout(timer);
      for (const signal of signals) process.off(signal, onSignal);
      stop();
      if (error) {
        const detail = stderr.trim().slice(-2000);
        reject(new CodeRefsError(detail ? `${error}\n${detail}` : error));
      } else {
        resolvePromise(refs);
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

    const REFERENCES_SEQ = 2;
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
      if (
        message.type !== 'response' ||
        message.request_seq !== REFERENCES_SEQ
      ) {
        return;
      }
      if (!message.success) {
        finish(`tsserver could not answer: ${message.message}`);
      } else if (!message.body?.refs?.length) {
        // The declaration is a reference to itself, so none means it failed.
        finish('tsserver answered without even the declaration itself.');
      } else {
        finish(null, message.body.refs);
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
    send(REFERENCES_SEQ, 'references', {
      file,
      line: declaration.line,
      offset: declaration.offset,
    });
  });
}

async function main() {
  const args = readArgs();
  const { root, timeoutMs } = args;
  const lib = join(root, 'node_modules/typescript/lib/typescript.js');
  if (!existsSync(lib)) {
    throw new CodeRefsError(
      `No TypeScript in ${root}/node_modules. Run scripts/worktree-setup.sh or yarn install.`
    );
  }
  const ts = createRequire(import.meta.url)(lib);
  const declaration = findDeclaration(ts, args);
  const refs = (await askReferences(root, declaration, timeoutMs))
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
  const count = (n, noun) => `${n} ${noun}${n === 1 ? '' : 's'}`;
  const files = new Set(refs.map(ref => ref.file)).size;
  const lines = refs.map(ref => `${ref.file}:${ref.line}: ${ref.text}`);
  lines.push(
    '',
    `${count(refs.length, 'reference')} in ${count(files, 'file')} to ${declaration.path} ` +
      `(${declaration.file}:${declaration.line}), declaration and imports included`
  );
  console.log(lines.join('\n'));
}

try {
  await main();
} catch (error) {
  console.error(
    `code-refs: ${error instanceof CodeRefsError ? error.message : error.stack}`
  );
  process.exitCode = error.exitCode ?? 1;
}
