import test from 'ava';

import { WorkspaceMcpProvider } from '../../plugins/copilot/mcp/provider';
import { SearchTable } from '../../plugins/indexer/tables';

// start -> mid -> end, start -> secret -> hidden-end, and topic links to start.
const LINKS: Record<string, string[]> = {
  start: ['mid', 'secret'],
  mid: ['end'],
  secret: ['hidden-end'],
  topic: ['start'],
};
const TITLES: Record<string, string> = {
  start: 'Start',
  mid: 'Middle',
  end: 'End',
  secret: 'Secret',
  'hidden-end': 'Hidden end',
  topic: 'Topic',
};
const READABLE = new Set(['start', 'mid', 'end', 'hidden-end', 'topic']);

const indexer = {
  search: async ({ table, query }: any) => {
    if (table === SearchTable.block) {
      return {
        nodes: Object.entries(LINKS).map(([docId, refDocId]) => ({
          fields: { docId, refDocId },
        })),
      };
    }
    const wanted: string[] = query.queries[1].queries.map((q: any) => q.match);
    return {
      nodes: wanted.map(docId => ({
        fields: { docId, title: TITLES[docId] },
      })),
    };
  },
  searchDocsByKeyword: async () => [
    { docId: 'secret', title: 'Secret' },
    { docId: 'topic', title: 'Topic' },
  ],
};
const context = { matchWorkspaceDocs: async () => [] };
const ac = {
  user: () => ({
    workspace: () => ({
      assert: async () => {},
      doc: (docId: string) => ({ can: async () => READABLE.has(docId) }),
      docs: async (docs: { docId: string }[]) =>
        docs.filter(doc => READABLE.has(doc.docId)),
    }),
  }),
};

async function graphTools() {
  const provider = new WorkspaceMcpProvider(
    ac as any,
    {} as any,
    {} as any,
    context as any,
    indexer as any,
    {} as any
  );
  const server = await provider.for('u', 'ws');
  const signal = new AbortController().signal;
  return async (name: string, args: Record<string, unknown>) => {
    const tool = server.tools.find(item => item.name === name);
    if (!tool) throw new Error('no tool ' + name);
    return (await tool.execute(args, { signal })) as {
      isError?: boolean;
      content: { type: string; text: string }[];
    };
  };
}

test('get_neighbors walks depth hops and hides unreadable notes', async t => {
  const call = await graphTools();
  const result = await call('get_neighbors', {
    docId: 'start',
    depth: 2,
    direction: 'out',
  });
  t.falsy(result.isError);
  const body = JSON.parse(result.content[0].text);
  t.deepEqual(body.neighbors, [
    { docId: 'mid', title: 'Middle', hop: 1 },
    { docId: 'end', title: 'End', hop: 2 },
  ]);
  t.deepEqual(body.edges, [
    { from: 'start', to: 'mid' },
    { from: 'mid', to: 'end' },
  ]);

  const denied = await call('get_neighbors', { docId: 'secret' });
  t.true(denied.isError);
  t.regex(denied.content[0].text, /not found/);
});

test('shortest_path names directions and does not cross unreadable notes', async t => {
  const call = await graphTools();
  const found = JSON.parse(
    (await call('shortest_path', { fromDocId: 'topic', toDocId: 'end' }))
      .content[0].text
  );
  t.deepEqual(
    found.path.map((h: any) => [h.from, h.to, h.direction]),
    [
      ['topic', 'start', 'out'],
      ['start', 'mid', 'out'],
      ['mid', 'end', 'out'],
    ]
  );
  t.is(found.path[0].fromTitle, 'Topic');

  // hidden-end is readable, but the only way there is through `secret`.
  const none = JSON.parse(
    (await call('shortest_path', { fromDocId: 'start', toDocId: 'hidden-end' }))
      .content[0].text
  );
  t.is(none.path, null);
});

test('query_graph seeds from search, drops unreadable seeds', async t => {
  const call = await graphTools();
  const result = await call('query_graph', { query: 'topic' });
  const text = result.content[0].text;
  t.is(
    text,
    [
      'Seeds:',
      '- Topic [topic]',
      'Hop 1:',
      '- Start [start]',
      '  linked from Topic [topic]',
      'Hop 2:',
      '- Middle [mid]',
      '  linked from Start [start]',
    ].join('\n')
  );
  t.false(text.includes('Secret'));

  const given = await call('query_graph', {
    query: 'x',
    seeds: ['secret', 'end'],
    depth: 1,
  });
  t.is(
    given.content[0].text,
    [
      'Seeds:',
      '- End [end]',
      'Hop 1:',
      '- Middle [mid]',
      '  links to End [end]',
    ].join('\n')
  );
});

test('search still returns only readable hybrid hits', async t => {
  const call = await graphTools();
  const result = await call('search', { query: 'topic' });
  t.regex(result.content[0].text, /untrusted_note nonce=/);
  t.deepEqual(
    result.content.slice(1).map(item => JSON.parse(item.text).docId),
    ['topic']
  );
});
