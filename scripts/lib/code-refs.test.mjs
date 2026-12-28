// node --test scripts/lib/code-refs.test.mjs
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import {
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, before, test } from 'node:test';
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
function makeProject(name, tsserver) {
  const root = join(base, name);
  for (const [path, text] of Object.entries(FILES)) {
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

function run(root, ...args) {
  const { status, stdout, stderr } = spawnSync(
    process.execPath,
    [SCRIPT, ...args, '--root', root],
    { encoding: 'utf8' }
  );
  return { status, stdout, stderr };
}

/** A server that answers the references request with \`response\`. */
const answering = response => `
process.stdin.on('data', chunk => {
  if (!String(chunk).includes('"references"')) return;
  const text = JSON.stringify({ type: 'response', request_seq: 2, ...${JSON.stringify(response)} });
  process.stdout.write('Content-Length: ' + text.length + '\\r\\n\\r\\n' + text);
});`;

before(() => {
  base = realpathSync(mkdtempSync(join(tmpdir(), 'code-refs-')));
  project = makeProject('real');
});
after(() => rmSync(base, { recursive: true, force: true }));

test("a method's references cross files and leave out another class's method", () => {
  const { status, stdout, stderr } = run(project, 'DocsService/createDoc');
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

test('an ambiguous name lists its declarations and looks nothing up', () => {
  const { status, stdout, stderr } = run(project, 'createDoc');
  assert.equal(status, 2);
  assert.equal(stdout, '');
  assert.match(stderr, /matches 2 declarations/);
  assert.match(stderr, /src\/docs\.ts:2 {2}DocsService\/createDoc/);
  assert.match(stderr, /src\/writer\.ts:2 {2}DocWriter\/createDoc/);
});

test('the file settles an ambiguous name', () => {
  const { status, stdout } = run(project, 'createDoc', 'src/writer.ts');
  assert.equal(status, 0);
  assert.match(stdout, /^src\/use\.ts:6: /m);
  assert.match(stdout, /^2 references in 2 files to DocWriter\/createDoc/m);
});

test('a shorthand property is a reference, not a second declaration', () => {
  const { status, stdout } = run(project, 'DocWriter');
  assert.equal(status, 0);
  assert.match(stdout, /^src\/use\.ts:7: /m);
});

test('two declarations in one file need file:line', () => {
  const both = run(project, 'inner', 'src/twice.ts');
  assert.equal(both.status, 2);
  assert.match(both.stderr, /matches 2 declarations/);
  const one = run(project, 'inner', 'src/twice.ts:6');
  assert.equal(one.status, 0);
  assert.match(one.stdout, /^src\/twice\.ts:7: return inner;$/m);
  assert.doesNotMatch(one.stdout, /twice\.ts:[23]:/);
});

test('a name nobody declares exits non-zero', () => {
  const { status, stdout, stderr } = run(project, 'DocsService/removeDoc');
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
  test(`tsserver ${name}: exits 1 with a message and prints no list`, () => {
    const root = makeProject(name, server);
    const { status, stdout, stderr } = run(
      root,
      'DocsService/createDoc',
      ...extra
    );
    assert.equal(status, 1);
    assert.equal(stdout, '');
    assert.match(stderr, message);
  });
}
