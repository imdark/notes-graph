// node --test scripts/lib/code-refs.test.mjs
import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const SCRIPT = fileURLToPath(new URL('../code-refs.mjs', import.meta.url));
const TYPESCRIPT = dirname(
  dirname(createRequire(import.meta.url).resolve('typescript'))
);

const FILES = {
  'tsconfig.json': JSON.stringify({
    compilerOptions: { strict: true, module: 'ESNext', target: 'ES2022' },
    include: ['src'],
  }),
  'src/docs.ts': `export class DocsService {
  createDoc(title: string): string;
  createDoc(title: string, folder: string): string;
  createDoc(title: string, folder = '') {
    return folder + title;
  }
}
`,
  'src/writer.ts': `export class DocWriter {
  createDoc() {
    return 'written';
  }
}
`,
  'src/use.ts': `import { DocsService } from './docs';
import { DocWriter } from './writer';

const docs = new DocsService();
export const made = docs.createDoc('a');
export const written = new DocWriter().createDoc();
export const services = { DocWriter };
`,
  'src/twice.ts': `export function first() {
  const inner = 1;
  return inner;
}
export function second() {
  const inner = 2;
  return inner;
}
`,
};

let base;
let project;

/** A fixture checkout; \`tsserver\` replaces the real server with that code. */
function makeProject(name, tsserver, files = FILES) {
  const root = join(base, name);
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  if (tsserver === undefined) {
    mkdirSync(join(root, 'node_modules'));
    symlinkSync(TYPESCRIPT, join(root, 'node_modules/typescript'));
  } else {
    const lib = join(root, 'node_modules/typescript/lib');
    mkdirSync(lib, { recursive: true });
    symlinkSync(
      join(TYPESCRIPT, 'lib/typescript.js'),
      join(lib, 'typescript.js')
    );
    writeFileSync(join(lib, 'tsserver.js'), tsserver);
  }
  writeFileSync(join(root, '.gitignore'), 'node_modules\n');
  execFileSync('git', ['init', '-q'], { cwd: root });
  return root;
}

function runNode(...args) {
  return new Promise(resolve =>
    execFile(process.execPath, args, (error, stdout, stderr) =>
      resolve({ status: error ? error.code : 0, stdout, stderr })
    )
  );
}

const run = (root, ...args) => runNode(SCRIPT, ...args, '--root', root);

/** A server that answers the references request with \`response\`. */
const answering = response => `
process.stdin.on('data', chunk => {
  if (!/"(references|rename)"/.test(String(chunk))) return;
  const text = JSON.stringify({ type: 'response', request_seq: 2, ...${JSON.stringify(response)} });
  process.stdout.write('Content-Length: ' + text.length + '\\r\\n\\r\\n' + text);
});`;

before(() => {
  base = realpathSync(mkdtempSync(join(tmpdir(), 'code-refs-')));
  project = makeProject('real');
});
after(() => rmSync(base, { recursive: true, force: true }));

describe('code-refs', { concurrency: 4 }, () => {
test("a method's references cross files and leave out another class's method", async () => {
  const { status, stdout, stderr } = await run(project, 'DocsService/createDoc');
  assert.equal(stderr, '');
  assert.equal(status, 0);
  assert.deepEqual(stdout.trimEnd().split('\n'), [
    'src/docs.ts:2: createDoc(title: string): string;',
    'src/docs.ts:3: createDoc(title: string, folder: string): string;',
    "src/docs.ts:4: createDoc(title: string, folder = '') {",
    "src/use.ts:5: export const made = docs.createDoc('a');",
    '',
    '4 references in 2 files to DocsService/createDoc (src/docs.ts:2), declaration and imports included',
  ]);
});

test('an ambiguous name lists its declarations and looks nothing up', async () => {
  const { status, stdout, stderr } = await run(project, 'createDoc');
  assert.equal(status, 2);
  assert.equal(stdout, '');
  assert.match(stderr, /matches 2 declarations/);
  assert.match(stderr, /src\/docs\.ts:2 {2}DocsService\/createDoc/);
  assert.match(stderr, /src\/writer\.ts:2 {2}DocWriter\/createDoc/);
});

test('the file settles an ambiguous name', async () => {
  const { status, stdout } = await run(project, 'createDoc', 'src/writer.ts');
  assert.equal(status, 0);
  assert.match(stdout, /^src\/use\.ts:6: /m);
  assert.match(stdout, /^2 references in 2 files to DocWriter\/createDoc/m);
});

test('a shorthand property is a reference, not a second declaration', async () => {
  const { status, stdout } = await run(project, 'DocWriter');
  assert.equal(status, 0);
  assert.match(stdout, /^src\/use\.ts:7: /m);
});

test('two declarations in one file need file:line', async () => {
  const both = await run(project, 'inner', 'src/twice.ts');
  assert.equal(both.status, 2);
  assert.match(both.stderr, /matches 2 declarations/);
  const one = await run(project, 'inner', 'src/twice.ts:6');
  assert.equal(one.status, 0);
  assert.match(one.stdout, /^src\/twice\.ts:7: return inner;$/m);
  assert.doesNotMatch(one.stdout, /twice\.ts:[23]:/);
});

test('a name nobody declares exits non-zero', async () => {
  const { status, stdout, stderr } = await run(project, 'DocsService/removeDoc');
  assert.equal(status, 2);
  assert.equal(stdout, '');
  assert.match(stderr, /No declaration of DocsService\/removeDoc/);
});

for (const [name, server, extra, message] of [
  [
    'crash',
    "console.error('out of memory'); process.exit(3);",
    [],
    /stopped before answering \(exit 3\)\.\nout of memory/,
  ],
  [
    'timeout',
    'setInterval(() => {}, 1000);',
    ['--timeout', '1'],
    /no answer in 1 s/,
  ],
  [
    'refusal',
    answering({ success: false, message: 'No Project.' }),
    [],
    /could not answer: No Project\./,
  ],
  [
    'empty',
    answering({ success: true, body: { refs: [] } }),
    [],
    /without even the declaration/,
  ],
]) {
  test(`tsserver ${name}: exits 1 with a message and prints no list`, async () => {
    const root = makeProject(name, server);
    const { status, stdout, stderr } = await run(
      root,
      'DocsService/createDoc',
      ...extra
    );
    assert.equal(status, 1);
    assert.equal(stdout, '');
    assert.match(stderr, message);
  });
}

const tsconfig = { 'tsconfig.json': FILES['tsconfig.json'] };
const read = (root, path) => readFileSync(join(root, path), 'utf8');

test('--rename prints a diff git can apply and writes nothing', async () => {
  const root = makeProject('dry-run');
  const { status, stdout, stderr } = await run(
    root,
    'DocsService/createDoc',
    '--rename',
    'addDoc'
  );
  assert.equal(status, 0);
  assert.match(stderr, /^Would rename .* 4 places in 2 files\. Nothing was/);
  for (const path of ['src/docs.ts', 'src/use.ts', 'src/writer.ts']) {
    assert.equal(read(root, path), FILES[path]);
  }
  execFileSync('git', ['apply', '-'], { cwd: root, input: stdout });
  assert.equal(
    read(root, 'src/docs.ts'),
    FILES['src/docs.ts'].replaceAll('createDoc', 'addDoc')
  );
  assert.equal(
    read(root, 'src/use.ts'),
    FILES['src/use.ts'].replace("docs.createDoc('a')", "docs.addDoc('a')")
  );
});

test('--rename --write prints the same diff and applies it', async () => {
  const root = makeProject('write');
  const args = ['DocsService/createDoc', '--rename', 'addDoc'];
  const dry = await run(root, ...args);
  const { status, stdout, stderr } = await run(root, ...args, '--write');
  assert.equal(status, 0);
  assert.match(stderr, /^Renamed .* 4 places in 2 files\. Typecheck it\./);
  assert.equal(stdout, dry.stdout);
  assert.match(read(root, 'src/use.ts'), /docs\.addDoc\('a'\)/);
  // The other class's method is listed as left alone, and is.
  assert.match(stderr, /src\/writer\.ts:2: createDoc\(\) \{/);
  assert.equal(read(root, 'src/writer.ts'), FILES['src/writer.ts']);
});

test('--rename keeps an object shorthand key', async () => {
  const root = makeProject('shorthand');
  const { status } = await run(root, 'DocWriter', '--rename', 'Pen', '--write');
  assert.equal(status, 0);
  const use = read(root, 'src/use.ts');
  assert.match(use, /import \{ Pen \} from/);
  assert.match(use, /new Pen\(\)/);
  assert.match(use, /services = \{ DocWriter: Pen \}/);
});

test('--rename keeps a byte order mark, CRLF and a missing last newline', async () => {
  const text = '\uFEFFexport const old = 1;\r\n\r\nexport const b = old + old;';
  const root = makeProject('bytes', undefined, {
    ...tsconfig,
    'src/a.ts': text,
  });
  const dry = await run(root, 'old', '--rename', 'renamed');
  assert.match(dry.stdout, /\\ No newline at end of file/);
  assert.equal((await run(root, 'old', '--rename', 'renamed', '--write')).status, 0);
  assert.equal(read(root, 'src/a.ts'), text.replaceAll('old', 'renamed'));
});

test('--rename handles a private name', async () => {
  const root = makeProject('private', undefined, {
    ...tsconfig,
    'src/a.ts': 'export class A {\n  #x = 1;\n  y = this.#x;\n}\n',
  });
  assert.equal((await run(root, 'A/#x', '--rename', 'z')).status, 2);
  assert.equal((await run(root, 'A/#x', '--rename', '#z', '--write')).status, 0);
  assert.equal(
    read(root, 'src/a.ts'),
    'export class A {\n  #z = 1;\n  y = this.#z;\n}\n'
  );
});

test('--rename says when the new name is already in a changed file', async () => {
  const { stderr } = await run(
    project,
    'first',
    'src/twice.ts',
    '--rename',
    'second'
  );
  assert.match(stderr, /already in the changed files/);
  assert.match(stderr, /src\/twice\.ts:5: export function second/);
});

test('--rename lists the places nearest the declaration first', async () => {
  const root = makeProject('near', undefined, {
    ...tsconfig,
    'README.md': 'call lonely\n',
    'src/a/lonely.ts': 'export function lonely() {}\n',
    'src/a/names.json': '["lonely"]\n',
  });
  const { stderr } = await run(root, 'lonely', '--rename', 'alone');
  assert.match(stderr, /names\.json:1: .*\n {2}README\.md:1: call lonely/);
});

test('bad new names and option mixes exit 2', async () => {
  for (const args of [
    ['--rename', 'a b'],
    ['--rename', '1a'],
    ['--rename', 'class'],
    ['--rename', ''],
    ['--rename', '#a'],
    ['--rename', 'createDoc'],
    ['--write'],
    ['--unused', '--rename', 'a'],
  ]) {
    const { status, stdout } = await run(project, 'DocsService/createDoc', ...args);
    assert.equal(status, 2, args.join(' '));
    assert.equal(stdout, '');
  }
});

const spanAt = (line, start, end) => ({
  start: { line, offset: start },
  end: { line, offset: end },
});
for (const [name, path, loc, message] of [
  ['ignored', 'node_modules/lib.ts', spanAt(1, 1, 2), /not this repo's source/],
  ['outside', '../lib.ts', spanAt(1, 1, 2), /not this repo's source/],
  ['mismatch', 'src/use.ts', spanAt(1, 1, 7), /Expected createDoc at/],
]) {
  test(`--rename --write, ${name} location: exits 1 and writes nothing`, async () => {
    const body = {
      info: { canRename: true },
      locs: [
        {
          file: join(base, `bad-${name}`, 'src/docs.ts'),
          locs: [spanAt(2, 3, 12)],
        },
        { file: join(base, `bad-${name}`, path), locs: [loc] },
      ],
    };
    const root = makeProject(`bad-${name}`, answering({ success: true, body }));
    const { status, stdout, stderr } = await run(
      root,
      'DocsService/createDoc',
      '--rename',
      'addDoc',
      '--write'
    );
    assert.equal(status, 1);
    assert.equal(stdout, '');
    assert.match(stderr, message);
    assert.equal(read(root, 'src/docs.ts'), FILES['src/docs.ts']);
  });
}

test('--unused says yes, no or not certain, with the reason', async () => {
  const root = makeProject('unused', undefined, {
    'tsconfig.json': JSON.stringify({
      compilerOptions: { strict: true, experimentalDecorators: true },
      include: ['src'],
    }),
    'src/a.ts': `/** recursive calls itself. */
export function recursive(n: number): number {
  return n ? recursive(n - 1) : 0;
}
export function used() {}
export function named() {}
export function untyped() {}
export default function page() {}
export enum Color {
  Teal = 'teal',
}
export const table = {
  row: 1,
};
const Get = () => (_: object, __: string) => {};
export class Controller {
  @Get()
  handler() {}
  connectedCallback() {}
}
interface Shape {
  area(): number;
}
export class Square implements Shape {
  area() {
    return 1;
  }
}
`,
    'src/b.ts': `import { used } from './a';
export const b = used;
export const c = (globalThis as any).untyped();
`,
    'names.json': '["named"]\n',
  });
  for (const [name, status, message] of [
    ['recursive', 0, /^Yes: recursive \(src\/a\.ts:2\) can be deleted/],
    ['used', 3, /^No: .* 2 references[^]*src\/b\.ts:2: export const b/],
    ['Square/area', 3, /^No: .*[^]*area\(\): number/],
    ['named', 3, /^Not certain: [^]*names\.json:1/],
    ['untyped', 3, /^Not certain: [^]*src\/b\.ts:3/],
    ['page', 3, /^Not certain: [^]*default export/],
    ['Color/Teal', 3, /^Not certain: [^]*member of an enum/],
    ['table/row', 3, /^Not certain: [^]*member of an object/],
    ['Controller/handler', 3, /^Not certain: [^]*decorated with @Get/],
    ['Controller/connectedCallback', 3, /^Not certain: [^]*calls connected/],
  ]) {
    const result = await run(root, name, '--unused');
    assert.match(result.stdout, message, name);
    assert.equal(result.status, status, name);
  }
});

for (const flags of [['--unused'], ['--rename', 'addDoc', '--write']]) {
  test(`an empty tsserver answer is a failure for ${flags[0]}`, async () => {
    const root = makeProject(
      `empty${flags[0]}`,
      answering({
        success: true,
        body: { info: { canRename: true }, refs: [], locs: [] },
      })
    );
    const result = await run(root, 'DocsService/createDoc', ...flags);
    assert.equal(result.status, 1);
    assert.equal(result.stdout, '');
    assert.match(result.stderr, /without even the declaration/);
  });
}

test('a renamed project still compiles, whatever way the symbol is used', async () => {
  const files = {
    'tsconfig.json': JSON.stringify({
      compilerOptions: {
        strict: true,
        noEmit: true,
        module: 'ESNext',
        moduleResolution: 'bundler',
        target: 'ES2022',
        types: [],
      },
      include: ['src'],
    }),
    'src/a.ts': `export function old() {
  return 1;
}
export const inSameFile = { old };
export class Box {
  item = 1;
}
`,
    'src/index.ts': "export { old } from './a';\nexport * from './a';\n",
    'src/direct.ts': `import { old } from './a';
export const direct = { old };
export const result = direct.old();
`,
    'src/use.ts': `import { inSameFile, old, Box } from './index';
import * as all from './a';
import { old as other } from './a';

export const viaImport = { old };
export const sum = viaImport.old() + inSameFile.old() + all.old() + other();
export async function lazy() {
  const { old } = await import('./a');
  return { old };
}
export function unpack(box: Box) {
  const { item } = box;
  return { item };
}
export const item = 2;
export const literal: Box = { item };
`,
  };
  for (const [name, path] of [
    ['old', 'src/a.ts:1'],
    ['Box/item', 'src/a.ts'],
    ['item', 'src/use.ts:15'],
  ]) {
    const root = makeProject(`uses-${name.replace('/', '-')}`, undefined, files);
    const result = await run(root, name, path, '--rename', 'fresh', '--write');
    assert.equal(result.status, 0, result.stderr);
    if (name === 'old') {
      assert.match(
        result.stderr,
        /Still offered as old.*\n {2}src\/index\.ts:1: /
      );
    }
    const tsc = await runNode(join(TYPESCRIPT, 'lib/tsc.js'), '-p', root);
    assert.equal(tsc.stdout, '', `${name}:\n${result.stdout}`);
  }
});
});
