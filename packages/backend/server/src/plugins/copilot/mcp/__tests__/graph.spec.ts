import test from 'ava';

import {
  type GraphLink,
  LinkGraph,
  MIN_HUB_DEGREE,
  neighborhood,
  querySubgraph,
  shortestPath,
  subgraphText,
} from '../graph';

const link = (fromDocId: string, toDocId: string): GraphLink => ({
  fromDocId,
  toDocId,
});
const all = () => true;

test('neighborhood goes depth hops in the asked direction', t => {
  // a -> b -> c -> d, and e -> a
  const graph = new LinkGraph(
    [link('a', 'b'), link('b', 'c'), link('c', 'd'), link('e', 'a')],
    all
  );
  t.deepEqual(neighborhood(graph, 'a', 2, 'out'), [
    { docId: 'b', hop: 1 },
    { docId: 'c', hop: 2 },
  ]);
  t.deepEqual(neighborhood(graph, 'a', 3, 'in'), [{ docId: 'e', hop: 1 }]);
  t.deepEqual(
    neighborhood(graph, 'a', 1, 'both').map(r => r.docId),
    ['b', 'e']
  );
});

test('a cycle is walked once and ends', t => {
  const graph = new LinkGraph(
    [link('a', 'b'), link('b', 'c'), link('c', 'a'), link('a', 'a')],
    all
  );
  t.deepEqual(neighborhood(graph, 'a', 3, 'out'), [
    { docId: 'b', hop: 1 },
    { docId: 'c', hop: 2 },
  ]);
  t.deepEqual(shortestPath(graph, 'a', 'c', 5), [
    { from: 'a', to: 'c', direction: 'in' },
  ]);
  t.deepEqual(querySubgraph(graph, ['a'], 3).nodes.length, 3);
});

test('shortest path follows links both ways and names each direction', t => {
  // a -> b <- c -> d, plus a long way round a -> x -> y -> z -> d
  const graph = new LinkGraph(
    [
      link('a', 'b'),
      link('c', 'b'),
      link('c', 'd'),
      link('a', 'x'),
      link('x', 'y'),
      link('y', 'z'),
      link('z', 'd'),
    ],
    all
  );
  t.deepEqual(shortestPath(graph, 'a', 'd', 5), [
    { from: 'a', to: 'b', direction: 'out' },
    { from: 'b', to: 'c', direction: 'in' },
    { from: 'c', to: 'd', direction: 'out' },
  ]);
  t.is(shortestPath(graph, 'a', 'd', 2), null);
  t.deepEqual(shortestPath(graph, 'a', 'a', 2), []);
  t.is(shortestPath(graph, 'a', 'nowhere', 5), null);
});

test('notes the caller may not read are neither shown nor walked through', t => {
  // a -> secret -> c: c is only reachable through the secret note.
  const graph = new LinkGraph(
    [link('a', 'secret'), link('secret', 'c'), link('a', 'b')],
    id => id !== 'secret'
  );
  t.deepEqual(
    neighborhood(graph, 'a', 3, 'both').map(r => r.docId),
    ['b']
  );
  t.is(shortestPath(graph, 'a', 'c', 5), null);
  t.deepEqual(
    querySubgraph(graph, ['a'], 3).nodes.map(n => n.docId),
    ['a', 'b']
  );
});

test('a hub is reached but not expanded unless it is a seed', t => {
  // seed -> hub, and the hub is linked from MIN_HUB_DEGREE leaf notes; one
  // of those also links on to `far`.
  const leaves = Array.from({ length: MIN_HUB_DEGREE }, (_, i) => `leaf${i}`);
  const graph = new LinkGraph(
    [
      link('seed', 'hub'),
      ...leaves.map(leaf => link(leaf, 'hub')),
      link('leaf0', 'far'),
    ],
    all
  );
  t.is(graph.hubDegree(), MIN_HUB_DEGREE);

  const fromSeed = querySubgraph(graph, ['seed'], 3);
  t.deepEqual(
    fromSeed.nodes.map(n => n.docId),
    ['seed', 'hub']
  );
  t.deepEqual(fromSeed.skippedHubs, ['hub']);

  const fromHub = querySubgraph(graph, ['hub'], 2);
  t.is(fromHub.nodes.length, 1 + 1 + MIN_HUB_DEGREE + 1);
  t.deepEqual(fromHub.skippedHubs, []);
  t.true(fromHub.nodes[0].seed);
  t.deepEqual(fromHub.nodes.at(-1), { docId: 'far', hop: 2, seed: false });
});

test('the hub threshold rises to the 99th percentile in a dense graph', t => {
  // 200 notes each linked to the next 60: every degree is far above 50.
  const links: GraphLink[] = [];
  for (let i = 0; i < 200; i++) {
    for (let j = 1; j <= 60; j++)
      links.push(link(`n${i}`, `n${(i + j) % 200}`));
  }
  t.is(new LinkGraph(links, all).hubDegree(), 120);
});

test('text lists seeds first, then notes by hop with their links', t => {
  const graph = new LinkGraph(
    [link('a', 'b'), link('c', 'b'), link('b', 'd')],
    all
  );
  const titles = new Map([
    ['a', 'Alpha'],
    ['b', 'Beta'],
    ['c', 'Gamma'],
    ['d', 'Delta'],
  ]);
  const { text, truncated } = subgraphText(
    graph,
    querySubgraph(graph, ['a', 'c'], 2),
    titles,
    10_000
  );
  t.false(truncated);
  t.is(
    text,
    [
      'Seeds:',
      '- Alpha [a]',
      '- Gamma [c]',
      'Hop 1:',
      '- Beta [b]',
      '  linked from Alpha [a]',
      '  linked from Gamma [c]',
      'Hop 2:',
      '- Delta [d]',
      '  linked from Beta [b]',
    ].join('\n')
  );
});

test('text is cut at whole notes to fit the character budget', t => {
  const graph = new LinkGraph(
    Array.from({ length: 20 }, (_, i) => link('seed', `n${i}`)),
    all
  );
  const subgraph = querySubgraph(graph, ['seed'], 1);
  const { text, shownNotes, truncated } = subgraphText(
    graph,
    subgraph,
    new Map(),
    120
  );
  t.true(truncated);
  t.true(shownNotes > 1 && shownNotes < 21);
  const body = text.split('\n').slice(0, -1).join('\n');
  t.true(body.length <= 120);
  t.regex(text, new RegExp(`… ${21 - shownNotes} more notes cut`));
  // No note is half-listed: every shown note keeps its link line.
  t.is(
    (text.match(/^- /gm) ?? []).length - 1,
    (text.match(/linked from/g) ?? []).length
  );
});
