import test from 'ava';
import * as Y from 'yjs';

import { readAllBlocksFromDocSnapshot } from '../../core/utils/blocksuite';
import { WorkspaceMcpProvider } from '../../plugins/copilot/mcp/provider';
import { SearchTable } from '../../plugins/indexer/tables';

const TITLES: Record<string, string> = {
  start: 'Start',
  mid: 'Middle',
  end: 'End',
  secret: 'Secret',
};
const READABLE = new Set(['start', 'mid', 'end']);

type Row = Record<string, unknown>;

const ROWS: Row[] = [
  {
    blockId: ['typed'],
    refDocId: ['mid', 'secret', 'start'],
    additional: [
      JSON.stringify({
        displayMode: 'page',
        noteBlockId: 'note',
        headings: ['Work', 'notes  graph'],
        headingBlockId: 'h-graph',
        linkTypes: { mid: ['depends-on'], secret: ['supports'] },
      }),
    ],
  },
  // indexed before links had a context
  {
    blockId: ['old'],
    refDocId: ['mid', 'end'],
    additional: [JSON.stringify({ displayMode: 'page', noteBlockId: 'note' })],
  },
  { blockId: ['broken'], refDocId: ['end'], additional: ['{'] },
];

const indexerOf = (rows: Row[]) => ({
  search: async ({ table, query, options }: any) => {
    if (table === SearchTable.block) {
      return {
        nodes: rows.map(row => ({
          fields: Object.fromEntries(
            options.fields.map((field: string) => [field, row[field]])
          ),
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
});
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

async function getLinks(rows: Row[]) {
  const provider = new WorkspaceMcpProvider(
    ac as any,
    {} as any,
    {} as any,
    {} as any,
    indexerOf(rows) as any,
    {} as any
  );
  const server = await provider.for('u', 'ws');
  const tool = server.tools.find(item => item.name === 'get_links');
  const result = (await tool!.execute(
    { docId: 'start' },
    { signal: new AbortController().signal }
  )) as { content: { text: string }[] };
  return JSON.parse(result.content[0].text);
}

test('get_links says where each link is and what type it has', async t => {
  t.deepEqual(await getLinks(ROWS), {
    links: [
      {
        docId: 'mid',
        title: 'Middle',
        at: [
          {
            blockId: 'typed',
            heading: '/Work/notes graph',
            headingBlockId: 'h-graph',
            types: ['depends-on'],
          },
          { blockId: 'old' },
        ],
      },
      {
        docId: 'end',
        title: 'End',
        at: [{ blockId: 'old' }, { blockId: 'broken' }],
      },
    ],
  });
});

test('get_links reads the headings and types the index took from a note', async t => {
  const doc = new Y.Doc();
  const blocks = doc.getMap('blocks');
  const add = (
    id: string,
    flavour: string,
    children: string[],
    props: Record<string, unknown> = {}
  ) =>
    blocks.set(
      id,
      new Y.Map<unknown>([
        ['sys:id', id],
        ['sys:flavour', `notesgraph:${flavour}`],
        ['sys:children', Y.Array.from(children)],
        ...Object.entries(props),
      ])
    );
  const text = (...ops: object[]) => {
    const value = new Y.Text();
    value.applyDelta(ops);
    return value;
  };
  add('page', 'page', ['note'], { 'prop:title': text({ insert: 'Start' }) });
  add('note', 'note', ['h', 'p']);
  add('h', 'paragraph', [], {
    'prop:type': 'h2',
    'prop:text': text({ insert: 'Work' }),
  });
  add('p', 'paragraph', [], {
    'prop:type': 'text',
    'prop:text': text(
      { insert: 'Blocked by:: ' },
      {
        insert: ' ',
        attributes: { reference: { type: 'LinkedPage', pageId: 'mid' } },
      }
    ),
  });

  const { blocks: indexed } = await readAllBlocksFromDocSnapshot(
    'start',
    Buffer.from(Y.encodeStateAsUpdate(doc))
  );
  const rows = indexed
    .filter(block => block.refDocId?.length)
    .map(block => ({
      blockId: [block.blockId],
      refDocId: block.refDocId,
      additional: [JSON.stringify(block.additional)],
    }));

  t.deepEqual(await getLinks(rows), {
    links: [
      {
        docId: 'mid',
        title: 'Middle',
        at: [
          {
            blockId: 'p',
            heading: '/Work',
            headingBlockId: 'h',
            types: ['blocked-by'],
          },
        ],
      },
    ],
  });
});
