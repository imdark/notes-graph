// node --test scripts/lib/code-graph.test.mjs
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const SCRIPT = fileURLToPath(new URL('../code-graph.mjs', import.meta.url));

const FILES = {
  'package.json': '{"name": "fixture"}',
  'packages/store/package.json':
    '{"name": "@fixture/store", "exports": {".": "./src/index.ts", "./*": "./src/*.ts"}}',
  'packages/store/src/index.ts': `export * from './notes';
export { Tags as Labels } from './tags';
`,
  'packages/store/src/notes.ts': `import { Base } from './base';

export class Notes extends Base {
  save(title: string) {
    return this.check(title);
  }

  private check(title: string) {
    return title.trim();
  }
}

export function openNotes(): Notes {
  return new Notes();
}

export const unused = () => 1;
`,
  'packages/store/src/base.ts': `export class Base {
  save(title: string) {
    return title;
  }

  close() {}
}
`,
  'packages/store/src/tags.ts': `export class Tags {
  save(title: string) {
    return title;
  }

  onlyHere() {}
}
`,
  'packages/app/main.ts': `import { Labels, Notes, openNotes } from '@fixture/store';
import { Base } from '@fixture/store/base';
import { join } from 'node:path';

export class Editor {
  constructor(
    private readonly notes: Notes,
    private readonly labels: Labels
  ) {}

  run(base: Base, untyped) {
    this.notes.save('typed field');
    this.labels.save('another class');
    openNotes().save('function result');
    base.save('base type');
    untyped.save('no type');
    untyped.onlyHere();
    this.notes.close();
    join('a', 'b');
    Date.now();
  }
}

export const viaLocal = framework => {
  const notes = framework.get(Notes);
  notes.save('fetched');
  return [1].map(notes.save);
};
`,
  'packages/app/shadow.ts': `import { openNotes as open } from '@fixture/store';

export function shadow(openNotes: () => void) {
  openNotes();
  open();
}
`,
  'packages/app/view.tsx': `export function Row() {
  return null;
}

export const List = () => <Row />;
`,
  'native/lib.rs': `pub struct Cell { value: u32 }

impl Cell {
  pub fn read(&self) -> u32 { self.clamp() }
  fn clamp(&self) -> u32 { self.value }
}
`,
  'tools/helpers.py': `def load(path):
    return path
`,
  'tools/run.py': `from helpers import load


def main():
    load('a')
`,
};

let root;
let cache;

function write(files) {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
}

function run(...args) {
  const { status, stdout, stderr } = spawnSync(
    process.execPath,
    [SCRIPT, ...args, '--root', root, '--cache', cache],
    { encoding: 'utf8' }
  );
  return { status, stdout, stderr };
}

/** The `file:line`s under each title of an answer. */
function groups(stdout) {
  const found = {};
  let title;
  for (const line of stdout.split('\n')) {
    if (/^\S.*:$/.test(line)) title = /^Calls through|^\w+/.exec(line)[0];
    else if (title && line.startsWith('  ')) {
      (found[title] ??= []).push(line.trim().split('  ')[0]);
    }
  }
  return found;
}

before(() => {
  root = mkdtempSync(join(tmpdir(), 'code-graph-'));
  cache = mkdtempSync(join(tmpdir(), 'code-graph-cache-'));
  write(FILES);
  execFileSync('git', ['init', '-q'], { cwd: root });
  execFileSync('git', ['add', '.'], { cwd: root });
});

after(() => {
  rmSync(root, { recursive: true, force: true });
  rmSync(cache, { recursive: true, force: true });
});

test('callers are settled by type, and the rest is shown as unsure', () => {
  const { status, stdout } = run('callers', 'Notes/save');
  assert.equal(status, 0);
  assert.deepEqual(groups(stdout), {
    Calls: [
      'packages/app/main.ts:12',
      'packages/app/main.ts:14',
      'packages/app/main.ts:26',
    ],
    'Calls through': ['packages/app/main.ts:15'],
    Possible: ['packages/app/main.ts:16'],
    Text: ['packages/app/main.ts:27'],
  });
  assert.match(stdout, /Calls through Base\/save, which may reach it \(1\)/);
  assert.match(stdout, /1 calls of other things named save left out/);
});

test('a method with a name of its own is a likely match', () => {
  const { stdout } = run('callers', 'Tags/onlyHere');
  assert.deepEqual(groups(stdout), { Likely: ['packages/app/main.ts:17'] });
});

test('an import alias is followed and a parameter of the same name is not', () => {
  const { stdout } = run('callers', 'openNotes');
  assert.deepEqual(groups(stdout).Calls, [
    'packages/app/main.ts:14',
    'packages/app/shadow.ts:5',
  ]);
});

test('a component is called by the JSX that renders it', () => {
  const { stdout } = run('callers', 'Row');
  assert.deepEqual(groups(stdout).Calls, ['packages/app/view.tsx:5']);
});

test('callers of an ambiguous name are not guessed', () => {
  const { status, stdout, stderr } = run('callers', 'save');
  assert.equal(status, 2);
  assert.equal(stdout, '');
  assert.match(stderr, /3 declarations match save/);
  assert.match(stderr, /notes\.ts:4-6 {2}method Notes\/save/);
  assert.equal(run('callers', 'save', 'packages/store/src/tags.ts').status, 0);
  assert.equal(
    run('callers', 'save', 'packages/store/src/notes.ts:4').status,
    0
  );
});

test('callees name what each call reaches', () => {
  const { stdout } = run('callees', 'Editor/run');
  assert.match(stdout, /12,14: \S+notes\.ts:4-6 {2}method Notes\/save/);
  assert.match(stdout, /13: \S+tags\.ts:2-4 {2}method Tags\/save/);
  assert.match(stdout, /18: \S+base\.ts:6 {2}method Base\/close/);
  assert.match(stdout, /17: untyped\.onlyHere {2}likely \S+tags\.ts:6/);
  assert.match(stdout, /16: untyped\.save {2}\(3 declarations have this name\)/);
  assert.match(stdout, /19: join \(node:path\)/);
  assert.match(stdout, /20: Date\.now\n|20: Date\.now$/);
});

test('importers include those that go through a re-export', () => {
  const { stdout } = run('importers', 'packages/store/src/tags.ts');
  assert.deepEqual(groups(stdout), {
    Direct: ['packages/store/src/index.ts:2'],
    Through: ['packages/app/main.ts:1'],
  });
  assert.match(run('importers', 'node:path').stdout, /main\.ts:3 {2}join/);
  assert.equal(run('importers', 'left-pad').status, 2);
});

test('def prints one match and lists several', () => {
  assert.match(
    run('def', 'openNotes').stdout,
    /notes\.ts:13-15 {2}function openNotes\nexport function openNotes\(\): Notes \{\n {2}return new Notes\(\);\n\}/
  );
  assert.match(run('def', 'save').stdout, /Declarations of save \(3\)/);
  const none = run('def', 'nothingLikeIt');
  assert.equal(none.status, 2);
  assert.match(none.stderr, /No declaration matches nothingLikeIt/);
});

test('outline nests members in their class', () => {
  const { stdout } = run('outline', 'packages/app/main.ts');
  assert.match(stdout, /^5-22 {2}export class Editor$/m);
  assert.match(stdout, /^ {2}7 {2}field notes: Notes$/m);
  assert.match(stdout, /^ {2}11-21 {2}method run$/m);
});

test('Rust and Python calls are followed', () => {
  assert.deepEqual(groups(run('callers', 'Cell/clamp').stdout).Calls, [
    'native/lib.rs:4',
  ]);
  assert.deepEqual(
    groups(run('callers', 'load', 'tools/helpers.py').stdout).Calls,
    ['tools/run.py:5']
  );
});

test('an edit, a new file and a deleted one show without a commit', () => {
  write({
    'packages/app/extra.ts': `import { unused } from '@fixture/store';
unused();
`,
  });
  assert.deepEqual(groups(run('callers', 'unused').stdout).Calls, [
    'packages/app/extra.ts:2',
  ]);
  write({ 'packages/app/extra.ts': '\n\n' + "import { unused } from '@fixture/store';\nunused();\n" });
  assert.deepEqual(groups(run('callers', 'unused').stdout).Calls, [
    'packages/app/extra.ts:4',
  ]);
  rmSync(join(root, 'packages/app/extra.ts'));
  assert.match(run('callers', 'unused').stdout, /No calls found/);
});

test('parsed files are reused, and a cut-off cache is rebuilt', () => {
  const calls = () => groups(run('callers', 'openNotes').stdout).Calls;
  const first = calls();
  const [name, ...others] = readdirSync(cache);
  assert.deepEqual(others, []);
  const written = statSync(join(cache, name)).mtimeMs;
  assert.deepEqual(calls(), first);
  assert.equal(statSync(join(cache, name)).mtimeMs, written);
  writeFileSync(join(cache, name), 'half a line');
  assert.deepEqual(calls(), first);
});

test("an override is not reached by another class's super call", () => {
  write({
    'packages/app/sub.ts': `import { Base } from '@fixture/store/base';
export class Sub extends Base {
  save(title: string) {
    return super.save(title);
  }
}
`,
  });
  assert.deepEqual(groups(run('callers', 'Notes/save').stdout)['Calls through'], [
    'packages/app/main.ts:15',
  ]);
  assert.deepEqual(groups(run('callers', 'Base/save').stdout).Calls, [
    'packages/app/main.ts:15',
    'packages/app/sub.ts:4',
  ]);
  rmSync(join(root, 'packages/app/sub.ts'));
});

test("an agent tool's arguments are read as it passes them", () => {
  const ask = (...args) =>
    spawnSync(
      process.execPath,
      [SCRIPT, 'def', '--root', root, '--cache', cache, '--', ...args],
      { encoding: 'utf8' }
    );
  // An omitted path arrives as ''.
  assert.match(ask('openNotes', '').stdout, /function openNotes/);
  assert.match(ask('', 'packages').stderr, /^usage:/);
  assert.match(ask('--help', '').stderr, /No declaration matches --help/);
});

test('a long answer is cut and says so', () => {
  const { stdout } = run('def', 'save', '--max-chars', '120');
  assert.ok(stdout.length < 260);
  assert.match(stdout, /cut at 120 characters/);
});
