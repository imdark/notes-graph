// node --test scripts/lib/code-map.test.mjs
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { formatCodeMap, graphToCodeMap } from './code-map.mjs';

const CLI = fileURLToPath(new URL('../code-map.mjs', import.meta.url));

const file = (path, community = 0, more = {}) => ({
  id: path,
  label: path.slice(path.lastIndexOf('/') + 1),
  file_type: 'code',
  source_file: path,
  source_location: 'L1',
  community,
  ...more,
});
const imports = (source, target, more = {}) => ({
  source,
  target,
  relation: 'imports',
  confidence: 'EXTRACTED',
  source_file: source,
  ...more,
});
const convert = (nodes, links = [], repo = {}) =>
  graphToCodeMap({ nodes, links }, { name: 'demo', ...repo });
const pairs = map => map.links.map(link => `${link.from} > ${link.to}`);
const packages = (...dirs) => new Map(dirs.map(dir => [dir, {}]));

test('a file is listed once, whatever number of nodes it has', () => {
  const { map } = convert([
    file('src/a.ts'),
    file('src/a.ts', 0, { id: 'a_run', label: 'run()' }),
    { ...file('docs/a.md'), file_type: 'document' },
    { ...file('x'), source_file: '' },
    file('src/node_modules/lib/index.js'),
  ]);
  assert.deepEqual(
    map.files.map(({ path, part }) => [path, part]),
    [['src/a.ts', 'src']]
  );
});

test('only imports read in the code become links', () => {
  const nodes = ['a', 'b', 'c', 'd', 'e'].map(name => file(`src/${name}.ts`));
  const { map, report } = convert(nodes, [
    imports('src/a.ts', 'src/b.ts'),
    imports('src/a.ts', 'src/b.ts', { relation: 'imports_from' }),
    imports('src/a.ts', 'src/c.ts', { relation: 'calls' }),
    imports('src/a.ts', 'src/d.ts', { confidence: 'INFERRED' }),
    imports('src/a.ts', 'src/e.ts', { confidence: undefined }),
    imports('src/a.ts', 'react'),
    imports('src/a.ts', 'src/a.ts'),
  ]);
  assert.deepEqual(pairs(map), [
    'src/a.ts > src/b.ts',
    'src/a.ts > src/e.ts',
  ]);
  assert.equal(report.guesses, 1);
});

test('a library is not the manifest that lists it', () => {
  const nodes = [
    file('src/a.ts'),
    file('lib/package.json', 0, { label: 'lib/package.json' }),
    file('lib/package.json', 0, { id: 'dep_react', label: 'react@^19.0.0' }),
  ];
  const { map } = convert(nodes, [imports('src/a.ts', 'dep_react')]);
  assert.deepEqual(pairs(map), []);
  const read = convert(nodes, [imports('src/a.ts', 'lib/package.json')]);
  assert.deepEqual(pairs(read.map), ['src/a.ts > lib/package.json']);
});

test('the importing file is the one the link was read in', () => {
  const nodes = ['a', 'b', 'c'].map(name => file(`src/${name}.ts`));
  const swapped = imports('src/b.ts', 'src/a.ts', { source_file: 'src/a.ts' });
  const wrongNode = imports('src/c.ts', 'src/b.ts', {
    source_file: 'src/a.ts',
  });
  assert.deepEqual(pairs(convert(nodes, [swapped]).map), [
    'src/a.ts > src/b.ts',
  ]);
  assert.deepEqual(pairs(convert(nodes, [wrongNode]).map), [
    'src/a.ts > src/b.ts',
  ]);
});

test('parts are the nearest packages, nested, without folders that only lead on', () => {
  const { map } = convert(
    [
      file('packages/app/core/src/a.ts'),
      file('packages/app/web/src/b.ts'),
      file('packages/server/src/c.ts'),
      file('tools/x/y/d.ts'),
      file('index.ts'),
    ],
    [],
    {
      packages: packages(
        'packages/app/core',
        'packages/app/web',
        'packages/server'
      ),
    }
  );
  assert.deepEqual(
    map.parts.map(({ id, parent, label }) => [id, parent, label]),
    [
      ['root', undefined, 'Top folder'],
      ['packages', undefined, 'packages'],
      ['packages.app', 'packages', 'app'],
      ['packages.app.core', 'packages.app', 'core'],
      ['packages.app.web', 'packages.app', 'web'],
      ['packages.server', 'packages', 'server'],
      ['tools', undefined, 'tools'],
    ]
  );
  const lone = convert([file('a/b/c/x.ts')], [], { packages: packages('a/b') });
  assert.deepEqual(
    lone.map.parts.map(part => [part.id, part.label]),
    [['a.b', 'a/b']]
  );
});

test('a package is split by community only when it has several', () => {
  const group = (dir, community, more) =>
    ['x', 'y', 'z'].map(name => file(`app/${dir}/${name}.ts`, community, more));
  const nodes = [
    ...group('editor', 1),
    ...group('sync', 2, { community_name: 'Offline sync' }),
    file('app/other/solo.ts', 3),
  ];
  const { map } = convert(nodes);
  assert.deepEqual(
    map.parts.map(({ id, parent, label }) => [id, parent, label]),
    [
      ['app', undefined, 'app'],
      ['app.c1', 'app', 'editor'],
      ['app.c2', 'app', 'Offline sync'],
    ]
  );
  const partOf = new Map(map.files.map(({ path, part }) => [path, part]));
  assert.equal(partOf.get('app/sync/x.ts'), 'app.c2');
  assert.equal(partOf.get('app/other/solo.ts'), 'app');
  assert.equal(convert(group('editor', 1)).map.parts.length, 1);
});

test('a file goes to the community most of its nodes are in', () => {
  const nodes = [
    ...['x', 'y', 'z'].map(name => file(`app/one/${name}.ts`, 1)),
    ...['x', 'y', 'z'].map(name => file(`app/two/${name}.ts`, 2)),
    file('app/mixed.ts', 1),
    file('app/mixed.ts', 2, { id: 'm1' }),
    file('app/mixed.ts', 2, { id: 'm2' }),
  ];
  const { map } = convert(nodes);
  assert.equal(
    map.files.find(({ path }) => path === 'app/mixed.ts').part,
    'app.c2'
  );
});

test('a big repo gets sizes and weighted links between parts, no file list', () => {
  const nodes = ['a/1.ts', 'a/2.ts', 'b/1.ts'].map(path => file(path));
  const links = [
    imports('a/1.ts', 'b/1.ts'),
    imports('a/2.ts', 'b/1.ts'),
    imports('a/1.ts', 'a/2.ts'),
  ];
  const { map } = convert(nodes, links, { maxFiles: 2, linesOf: () => 10 });
  assert.equal(map.files, undefined);
  assert.deepEqual(
    map.parts.map(part => part.stats),
    [
      { files: 2, loc: 20 },
      { files: 1, loc: 10 },
    ]
  );
  assert.deepEqual(map.links, [
    { from: 'a', to: 'b', kind: 'import', weight: 2 },
  ]);
});

test('a map that is too long loses its file list, then its smaller groups', () => {
  const group = (dir, community, count) =>
    Array.from({ length: count }, (_, n) =>
      file(`${dir}/${community}/${n}.ts`, community)
    );
  const nodes = [
    ...group('big', 1, 20),
    ...group('big', 2, 20),
    ...group('small', 3, 5),
    ...group('small', 4, 5),
  ];
  const made = maxChars => convert(nodes, [], { maxChars });
  const ids = ({ map }) => map.parts.map(part => part.id);
  const split = ['big', 'big.c1', 'big.c2', 'small', 'small.c3', 'small.c4'];

  const whole = made(10_000);
  assert.equal(whole.map.files.length, 50);
  const noFiles = made(formatCodeMap(whole.map).length - 1);
  assert.equal(noFiles.map.files, undefined);
  assert.deepEqual(ids(noFiles), split);
  const fewer = made(formatCodeMap(noFiles.map).length - 1);
  assert.deepEqual(ids(fewer), ['big', 'big.c1', 'big.c2', 'small']);
  assert.equal(fewer.report.splitAbove, 25);
  assert.deepEqual(ids(made(1)), ['big', 'small']);
});

test('a small share of a package is no group, and an index file goes by its folder', () => {
  const at = (dir, community, count) =>
    Array.from({ length: count }, (_, n) =>
      file(`app/${dir}/${n}.ts`, community)
    );
  const nodes = [
    ...at('one', 1, 40),
    ...at('two', 2, 38),
    ...at('few', 3, 3),
    file('app/ui/index.ts', 2),
  ];
  const { map } = convert(nodes, [imports('app/ui/index.ts', 'app/two/0.ts')]);
  assert.deepEqual(
    map.parts.map(part => part.label),
    ['app', 'one', 'two/0.ts']
  );
  const hub = convert(nodes, [
    imports('app/ui/index.ts', 'app/two/0.ts'),
    imports('app/ui/index.ts', 'app/two/1.ts'),
  ]);
  assert.equal(hub.map.parts[2].label, 'ui');
});

test('part ids are valid, unique and never a file path', () => {
  const { map } = convert([
    file('a b/x.ts'),
    file('a_b/x.ts'),
    file('unassigned/x.ts'),
    file('root'),
  ]);
  const ids = map.parts.map(part => part.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const id of ids) assert.match(id, /^[A-Za-z0-9_.-]+$/);
  assert.ok(!ids.includes('unassigned'));
  assert.ok(!ids.includes('root'));
});

test('a graph with no nodes list is refused', () => {
  assert.throws(() => graphToCodeMap({}, { name: 'x' }), /not a code graph/);
});

test('each item is on its own line', () => {
  const { map } = convert([file('a/1.ts'), file('a/2.ts')]);
  const text = formatCodeMap(map);
  assert.deepEqual(JSON.parse(text), JSON.parse(JSON.stringify(map)));
  assert.match(text, /^ {4}\{"path":"a\/2\.ts","part":"a"\}$/m);
});

test('the command reads the repo, leaves out lost files and reports', t => {
  const dir = mkdtempSync(join(tmpdir(), 'code-map-'));
  t.after(() => rmSync(dir, { recursive: true }));
  const put = (path, text) => {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  };
  put('package.json', '{"name":"shop","description":"Sells things"}');
  put('packages/api/package.json', '{"description":"Takes orders"}');
  put('packages/api/a.ts', 'one\ntwo\n');
  put(
    'graph.json',
    JSON.stringify({
      nodes: [
        file(join(dir, 'packages/api/a.ts')),
        file('packages/api/gone.ts'),
      ],
      links: [],
    })
  );
  const run = (...args) =>
    spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8' });

  const made = run(join(dir, 'graph.json'), '--root', dir);
  assert.equal(made.status, 0, made.stderr);
  const map = JSON.parse(made.stdout);
  assert.deepEqual(map.project, { name: 'shop', summary: 'Sells things' });
  assert.equal(map.parts[0].summary, 'Takes orders');
  assert.deepEqual(map.files, [
    { path: 'packages/api/a.ts', part: 'packages.api', loc: 2 },
  ]);
  assert.match(made.stderr, /Left out 1 files/);

  const elsewhere = run(join(dir, 'graph.json'), '--root', join(dir, 'empty'));
  assert.equal(elsewhere.status, 1);
  assert.match(elsewhere.stderr, /--root/);
  assert.equal(run().status, 2);
});
