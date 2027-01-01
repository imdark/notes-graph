// node --test scripts/lib/affected.test.mjs
//
// TYPESCRIPT_DIR: where TypeScript is installed, when this checkout has no
// node_modules (CI installs it alone).
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import {
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, before, beforeEach, describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { MARKER } from './affected-report.mjs';

const SCRIPT = fileURLToPath(new URL('../affected.mjs', import.meta.url));
const TYPESCRIPT =
  process.env.TYPESCRIPT_DIR ?? fileURLToPath(new URL('../..', import.meta.url));

const FILES = {
  'package.json': '{ "name": "root" }',
  'tsconfig.json': `{
  // a comment, as the real one has
  "compilerOptions": { "paths": { "@app/*": ["./app/src/*"] } }
}`,
  'lib/package.json':
    '{ "name": "@fix/lib", "exports": { ".": "./src/index.ts", "./*": "./src/*.ts" } }',
  'lib/src/math.ts': `/** Adds. */
export function add(a: number, b: number) {
  return raw(a) + raw(b);
}
export const half = (n: number) => n / 2;
function raw(n: number) {
  return n;
}
export default class Sum {}
`,
  'lib/src/index.ts': `export * from './math';
export { half as halve } from './math';
`,
  'lib/src/style.css': 'a { color: red }',
  'lib/src/setup.ts': `import { half } from './math';
globalThis.ready = half(2);
`,
  'app/package.json': '{ "name": "@fix/app" }',
  'app/src/total.ts': `import { add } from '@fix/lib';
export const total = add(1, 2);
export const title = 'Total';
`,
  'app/src/page.ts': `import { total } from '@app/total';
export const page = () => total;
`,
  'app/src/shell.ts': `import { page } from './page.js';
export const shell = page;
`,
  'app/src/title.ts': `import { title } from './total';
export const shout = title + '!';
`,
  'app/src/halve.ts': `import { halve } from '@fix/lib';
export const quarter = halve(halve(1));
`,
  'app/src/sum.ts': `import Sum from '@fix/lib/math';
export const sum = new Sum();
`,
  'app/src/all.ts': `import * as lib from '@fix/lib';
export const all = lib.add(1, 1);
`,
  'app/src/lazy.ts': `export const lazy = () => import('@fix/lib/math');
export const eager = 1;
`,
  'app/src/uses-eager.ts': `import { eager } from './lazy';
export const now = eager;
`,
  'app/src/type.ts': `import type Sum from '@fix/lib/math';
export type Sums = Sum[];
`,
  'app/src/main.ts': `import '@fix/lib/setup';
import '../../lib/src/style.css';
`,
  'app/src/__tests__/total.spec.ts': `import { total } from '../total';
total.toFixed();
`,
  'notes.md': '# Notes',
};

describe('affected', { concurrency: false }, () => {
  let root;
  const git = (...args) =>
    execFileSync(
      'git',
      ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args],
      { cwd: root, encoding: 'utf8', stdio: 'pipe' }
    );
  const write = (path, text) => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  };
  const edit = (path, from, to) => {
    assert.ok(FILES[path].includes(from), `${path} has no ${from}`);
    write(path, FILES[path].replace(from, to));
  };
  const run = (...args) =>
    spawnSync(
      process.execPath,
      [SCRIPT, '--root', root, '--typescript', TYPESCRIPT, ...args],
      { encoding: 'utf8' }
    );
  const json = (...args) => {
    const { status, stdout, stderr } = run('--json', ...args);
    assert.equal(status, 0, stderr);
    return JSON.parse(stdout);
  };
  /** The affected files as `steps path`, without their folders' prefix. */
  const reach = (...args) =>
    json(...args).affected.map(({ steps, path }) => `${steps} ${path}`);
  const sinceBase = (...args) => reach('--base', 'main', ...args);

  before(() => {
    root = realpathSync(mkdtempSync(join(tmpdir(), 'affected-')));
    git('init', '-q', '-b', 'main');
    for (const [path, text] of Object.entries(FILES)) write(path, text);
    git('add', '-A');
    git('commit', '-q', '-m', 'base');
  });
  after(() => rmSync(root, { recursive: true, force: true }));
  beforeEach(() => {
    git('reset', '-q', '--hard', 'main');
    git('clean', '-fdq');
  });

  test('follows a name through a barrel, an alias and a .js import', () => {
    assert.deepEqual(reach('lib/src/math.ts#add', '--depth', 'all'), [
      '1 app/src/all.ts',
      '1 app/src/lazy.ts',
      '1 app/src/total.ts',
      '2 app/src/__tests__/total.spec.ts',
      '2 app/src/page.ts',
      '3 app/src/shell.ts',
    ]);
  });

  test('stops after two steps unless told otherwise', () => {
    assert.ok(!reach('lib/src/math.ts#add').includes('3 app/src/shell.ts'));
    assert.deepEqual(reach('add', '--depth', '1'), [
      '1 app/src/all.ts',
      '1 app/src/lazy.ts',
      '1 app/src/total.ts',
    ]);
  });

  test('follows a renamed re-export and what runs on import', () => {
    assert.deepEqual(reach('half', '--depth', 'all'), [
      '1 app/src/all.ts',
      '1 app/src/halve.ts',
      '1 app/src/lazy.ts',
      '1 lib/src/setup.ts',
      '2 app/src/main.ts',
    ]);
  });

  test('follows a default export, also as a type, but not through `export *`', () => {
    assert.deepEqual(reach('Sum'), [
      '1 app/src/lazy.ts',
      '1 app/src/sum.ts',
      '1 app/src/type.ts',
    ]);
  });

  test('an edit inside a private function reaches the users of its callers', () => {
    edit('lib/src/math.ts', 'return n;', 'return n + 0;');
    assert.deepEqual(sinceBase('--depth', '1'), [
      '1 app/src/all.ts',
      '1 app/src/lazy.ts',
      '1 app/src/total.ts',
    ]);
  });

  test('leaves the users of a file’s unchanged names out', () => {
    edit('app/src/total.ts', "'Total'", "'Sum'");
    assert.deepEqual(sinceBase(), ['1 app/src/title.ts']);
  });

  test('a comment or spacing edit affects nothing', () => {
    edit('lib/src/math.ts', '/** Adds. */', '/** Adds two. */\n\n// more');
    assert.deepEqual(sinceBase(), []);
    const { stdout, status } = run('--base', 'main', '--markdown');
    assert.deepEqual([stdout, status], ['', 0]);
  });

  test('a removed export and a deleted file lead to who still imports them', () => {
    edit('app/src/total.ts', "export const title = 'Total';\n", '');
    rmSync(join(root, 'app/src/page.ts'));
    assert.deepEqual(sinceBase(), ['1 app/src/shell.ts', '1 app/src/title.ts']);
  });

  test('a removed private function leads through the code that still calls it', () => {
    edit('lib/src/math.ts', 'function raw(n: number) {\n  return n;\n}\n', '');
    assert.ok(sinceBase('--depth', '1').includes('1 app/src/total.ts'));
  });

  test('a removed re-export leads to who still takes it', () => {
    edit('lib/src/index.ts', "export { half as halve } from './math';\n", '');
    assert.ok(sinceBase().includes('1 app/src/halve.ts'));
    assert.ok(!sinceBase().includes('1 app/src/total.ts'));
  });

  test('a changed `export *` stands for the names it passes on', () => {
    write('lib/src/extra.ts', 'export const extra = 1;\n');
    write(
      'lib/src/index.ts',
      `${FILES['lib/src/index.ts']}export * from './extra';\n`
    );
    // Only what takes every name of the barrel can see the new one.
    assert.deepEqual(sinceBase(), ['1 app/src/all.ts']);

    edit('lib/src/index.ts', "export * from './math';\n", '');
    assert.deepEqual(sinceBase('--depth', '1'), [
      '1 app/src/all.ts',
      '1 app/src/total.ts',
    ]);
  });

  test('a stylesheet reaches its importers; a file nothing imports is named', () => {
    write('lib/src/style.css', 'a { color: blue }');
    write('notes.md', '# More notes');
    const report = json('--base', 'main');
    assert.deepEqual(
      report.affected.map(file => file.path),
      ['app/src/main.ts']
    );
    assert.deepEqual(report.ignored, ['notes.md']);
  });

  test('counts committed, uncommitted and new files as changed, not affected', () => {
    git('checkout', '-q', '-b', 'work');
    edit('app/src/total.ts', 'add(1, 2)', 'add(1, 3)');
    git('commit', '-qam', 'work');
    edit('app/src/page.ts', '() => total', '() => total + 1');
    write('app/src/new.ts', "import { total } from './total';\nexport const n = total;\n");
    const report = json('--base', 'main');
    git('checkout', '-q', '-f', 'main');
    git('branch', '-q', '-D', 'work');
    assert.deepEqual(
      report.changed.map(file => file.path),
      ['app/src/new.ts', 'app/src/page.ts', 'app/src/total.ts']
    );
    assert.deepEqual(
      report.affected.map(file => file.path),
      ['app/src/__tests__/total.spec.ts', 'app/src/shell.ts']
    );
  });

  test('names tests, packages and why each file is affected', () => {
    const { affected } = json('lib/src/math.ts#add');
    assert.deepEqual(
      affected.find(file => file.path.endsWith('total.spec.ts')),
      {
        path: 'app/src/__tests__/total.spec.ts',
        steps: 2,
        from: 'app/src/total.ts',
        name: 'total',
        package: '@fix/app',
        test: true,
      }
    );
  });

  test('the PR report names who uses each changed file', () => {
    edit('lib/src/math.ts', 'return n;', 'return n + 0;');
    const { stdout } = run('--base', 'main', '--markdown');
    assert.ok(stdout.startsWith(MARKER));
    assert.match(
      stdout,
      /^\| `lib\/src\/math.ts`<br>`add` \| `app\/src\/all.ts`, `app\/src\/lazy.ts`, `app\/src\/total.ts` \|$/m
    );
    assert.match(stdout, /Tests that reach the change \(1\)/);
  });

  test('pieces that touch nothing of each other can run together', () => {
    const answer = json(
      '--pieces',
      'eager=app/src/uses-eager.ts',
      'sum=app/src/sum.ts,app/src/new.ts'
    );
    assert.deepEqual(answer.groups, [['eager'], ['sum']]);
    assert.deepEqual(answer.pieces[1].fresh, ['app/src/new.ts']);
  });

  test('pieces that share a file or use each other are one group', () => {
    const answer = json(
      '--pieces',
      'lib=lib/src',
      'page=app/src/page.ts,app/src/new.ts',
      'total=app/src/total.ts',
      'other=app/src/new.ts',
      'alone=app/src/uses-eager.ts'
    );
    assert.deepEqual(answer.shared, [
      { pieces: ['page', 'other'], files: ['app/src/new.ts'] },
    ]);
    assert.deepEqual(
      answer.uses.map(({ piece, of }) => `${piece} uses ${of}`),
      ['page uses lib', 'total uses lib', 'page uses total']
    );
    assert.deepEqual(answer.uses[0].trails, [
      ['app/src/page.ts', 'app/src/total.ts#total', 'lib/src/index.ts#add'],
    ]);
    assert.deepEqual(
      answer.groups.map(group => [...group].sort()),
      [['lib', 'other', 'page', 'total'], ['alone']]
    );
    const linked = run(
      '--pieces',
      'lib=lib/src',
      'total=app/src/total.ts'
    ).stdout;
    assert.match(linked, /total uses what lib changes/);
    assert.match(linked, /no piece stands apart/);
    assert.doesNotMatch(linked, /at the same time/);
  });

  test('says what is wrong with a start, and exits 2', () => {
    for (const [args, message] of [
      [['lib/src/nope.ts'], /no file lib\/src\/nope.ts/],
      [['lib/src/math.ts#nope'], /declares no top-level nope/],
      [['nope'], /no file exports nope/],
      [['--depth', '0'], /usage/],
      [['--pieces', 'one=app/src/page.ts'], /usage/],
      [['--pieces', 'app/src/page.ts', 'b=app/src/sum.ts'], /a piece is/],
      [['--base', 'no-such-ref'], /no common commit/],
    ]) {
      const { status, stderr } = run(...args);
      assert.equal(status, 2, `${args}: ${stderr}`);
      assert.match(stderr, message);
    }
  });
});
