// node --test scripts/lib/code-mentions.test.mjs
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { mentionsIn, webUrlOf } from './code-mentions.mjs';

const SCRIPT = fileURLToPath(new URL('../code-mentions.mjs', import.meta.url));

const NOTES = `export class Notes {
  title = '';
  editorId = '';
  save(text: string) {
    return text;
  }

  close() {}
}

export function openNotes() {
  return new Notes();
}
`;

const FILES = {
  'package.json': '{"name": "fixture"}',
  'README.md': '# Fixture\n',
  'docs/guide.md': '# Guide\n',
  'src/notes.ts': NOTES,
  'src/tags.ts': `export class Tags {
  save() {}
}
export function render() {}
export function fetch() {}
export class Server {
  tools: {
    maxRows: number;
    list: string[];
  };
}
`,
  'src/a/util.ts': 'export const one = 1;\n',
  'src/b/util.ts': 'export const two = 2;\n',
  'src/notes.spec.ts': 'export function openNotes() {}\nexport function onlyInTest() {}\n',
};

let dir;
let root;
let shared;
let own;

const git = (...args) =>
  execFileSync(
    'git',
    ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args],
    { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }
  ).trim();

function write(path, text) {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), text);
}

function commit(message) {
  git('add', '-A');
  git('commit', '-qm', message);
  return git('rev-parse', 'HEAD');
}

const run = (args, input = '') =>
  spawnSync(
    process.execPath,
    [SCRIPT, '--root', root, '--cache', join(dir, 'cache'), ...args],
    { encoding: 'utf8', input }
  );

function link(...mentions) {
  const { status, stdout, stderr } = run(['--', mentions.join('\n')]);
  assert.equal(status, 0, stderr);
  return JSON.parse(stdout);
}

/** The path and lines one mention links to, or why it has no link. */
function placeOf(mention) {
  const { links, unlinked } = link(mention);
  return links[0]
    ? links[0].url.replace(/^.*\/blob\/[0-9a-f]{40}\//, '')
    : unlinked[0].why;
}

before(() => {
  dir = mkdtempSync(join(tmpdir(), 'code-mentions-'));
  root = join(dir, 'repo');
  mkdirSync(root);
  const remote = join(dir, 'remote.git');
  execFileSync('git', ['init', '-q', '--bare', remote]);
  git('init', '-q', '-b', 'main');
  git('remote', 'add', 'origin', remote);
  for (const [path, text] of Object.entries(FILES)) write(path, text);
  shared = commit('shared');
  git('push', '-q', 'origin', 'main');

  git('checkout', '-qb', 'task');
  write('src/notes.ts', `// one line more\n${NOTES}`);
  write('src/pushed.ts', 'export function pushedOnTask() {}\n');
  own = commit('task');
  git('push', '-q', 'origin', 'task');

  write('src/local.ts', 'export function notPushed() {}\n');
  commit('local');
  git('remote', 'set-url', 'origin', 'https://me:secret@github.com/o/r.git');
});

after(() => rmSync(dir, { recursive: true, force: true }));

test('reads each unlinked code span once, outside fences', () => {
  const text = [
    'Uses `Notes/save`, `` a`b `` and `Notes/save` again.',
    'Linked: [`openNotes`](https://example.com)',
    '```ts',
    '`inFence`',
    '```',
    '- ~~~',
    '  `alsoInFence`',
    '  ~~~',
    'After `last`.',
  ].join('\n');
  assert.deepEqual(mentionsIn(text), ['Notes/save', 'a`b', 'last']);
});

test('links a symbol however its path is written', () => {
  for (const mention of [
    'Notes/save',
    'Notes.save',
    'Notes#save',
    'Notes::save',
    'Notes.save()',
    'Notes.save(text)',
  ]) {
    assert.equal(placeOf(mention), 'src/notes.ts#L4-L6', mention);
  }
});

test('links a file by its path or by a source file name', () => {
  assert.equal(placeOf('src/a/util.ts'), 'src/a/util.ts');
  assert.equal(placeOf('a/util.ts:12'), 'src/a/util.ts');
  assert.equal(placeOf('tags.ts'), 'src/tags.ts');
  assert.equal(placeOf('docs/guide.md'), 'docs/guide.md');
});

test('leaves a mention that fits several places, and lists them', () => {
  const { links, unlinked } = link('save()', 'util.ts');
  assert.deepEqual(links, []);
  assert.deepEqual(
    unlinked.map(({ text, why, candidates }) => [
      text,
      why,
      candidates.map(({ at }) => at),
    ]),
    [
      [
        'save()',
        '2 declarations have this name',
        ['src/notes.ts:5 method Notes/save', 'src/tags.ts:2 method Tags/save'],
      ],
      [
        'util.ts',
        '2 files end with this path',
        ['src/a/util.ts', 'src/b/util.ts'],
      ],
    ]
  );
  assert.match(unlinked[0].candidates[0].url, /src\/notes\.ts#L4-L6$/);
});

test('leaves a name that may not be code of this repo', () => {
  assert.match(placeOf('render'), /^a plain word/);
  assert.match(placeOf('render(server)'), /^a plain word/);
  assert.equal(placeOf('render()'), 'src/tags.ts#L4');
  assert.equal(placeOf('fetch()'), 'also a name of the platform');
  assert.match(placeOf('editorId'), /^only a field/);
  assert.equal(placeOf('Notes/editorId'), 'src/notes.ts#L3');
  assert.match(placeOf('README.md'), /^many repos/);
  assert.equal(placeOf('nowhere'), 'no declaration has this name');
  assert.equal(placeOf('gone/away.ts'), 'no such file or symbol');
});

test('ignores what only a test declares', () => {
  assert.equal(placeOf('openNotes'), 'src/notes.ts#L11-L13');
  assert.equal(placeOf('onlyInTest'), 'no declaration has this name');
});

test('leaves a plain field of an object in lower case', () => {
  assert.equal(placeOf('Notes/title'), 'src/notes.ts#L2');
  assert.match(placeOf('tools/list'), /^a plain word of an object/);
  assert.equal(placeOf('tools/maxRows'), 'src/tags.ts#L8');
});

test('links to the shared commit, with the lines the file has there', () => {
  // The task branch moved this down a line.
  assert.deepEqual(link('openNotes').links, [
    {
      text: 'openNotes',
      url: `https://github.com/o/r/blob/${shared}/src/notes.ts#L11-L13`,
    },
  ]);
});

test('links to the task branch for what only it has', () => {
  assert.equal(
    link('pushedOnTask').links[0].url,
    `https://github.com/o/r/blob/${own}/src/pushed.ts#L1`
  );
});

test('gives no link to code nobody else can open', () => {
  assert.match(placeOf('notPushed'), /is not pushed yet$/);
  assert.match(placeOf('local.ts'), /is not pushed yet$/);
});

test("keeps a remote's password out of the links", () => {
  assert.doesNotMatch(run(['--', 'openNotes']).stdout, /secret/);
  for (const remote of [
    'git@github.com:o/r.git',
    'ssh://git@github.com/o/r',
    'https://token@github.com/o/r.git',
  ]) {
    assert.equal(webUrlOf(remote), 'https://github.com/o/r');
  }
  assert.equal(webUrlOf('https://gitlab.com/o/r.git'), null);
  assert.equal(webUrlOf('https://example.com/github.com/o/r'), null);
});

test('reads Markdown on stdin, and refuses an empty call', () => {
  const { stdout } = run([], 'See `tags.ts` and plain openNotes.');
  assert.deepEqual(
    JSON.parse(stdout).links.map(({ text }) => text),
    ['tags.ts']
  );
  assert.equal(run([]).status, 2);
});
