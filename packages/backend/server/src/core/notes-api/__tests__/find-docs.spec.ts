import test from 'ava';
import * as Y from 'yjs';

import { NotesApiController } from '../controller';

/**
 * GET .../docs?untitled=1, which the title-untitled-notes automation reads.
 * The title-sorted list can't answer it: workspace_pages stores a note
 * nobody titled as "Untitled", and the list stops at 1000.
 */

const root = (pages: Record<string, unknown>[]) => {
  const doc = new Y.Doc();
  const list = new Y.Array<Y.Map<unknown>>();
  doc.getMap('meta').set('pages', list);
  list.push(
    pages.map(page => {
      const map = new Y.Map<unknown>();
      for (const [key, value] of Object.entries(page)) map.set(key, value);
      return map;
    })
  );
  return Y.encodeStateAsUpdate(doc);
};

const PAGES = [
  { id: 'bed', title: '', updatedDate: 3 },
  { id: 'titled', title: 'Trip to Canada', updatedDate: 9 },
  { id: 'spaces', title: '  ', updatedDate: 5 },
  { id: 'trashed', title: '', trash: true, updatedDate: 8 },
  { id: 'hidden', title: '', updatedDate: 7 },
];

function controller(readable = (docId: string) => docId !== 'hidden') {
  const ac = {
    user: () => ({
      workspace: () => ({
        assert: async () => {},
        docs: async (docs: { docId: string }[]) =>
          docs.filter(doc => readable(doc.docId)),
      }),
    }),
  };
  const models = {
    doc: {
      findByTitleMatch: async () => [{ docId: 'bed', title: 'Untitled' }],
    },
  };
  const docReader = {
    getDoc: async (_ws: string, docId: string) =>
      docId === 'ws1' ? { bin: root(PAGES) } : null,
  };
  return new NotesApiController(
    ac as never,
    models as never,
    docReader as never,
    {} as never,
    {} as never
  );
}

const user = { id: 'u1' } as never;

test('untitled=1 lists the untitled notes the user may read, newest first, trash left out', async t => {
  const { docs } = await controller().findDocs(
    user,
    'ws1',
    undefined,
    '1000',
    '1'
  );
  t.deepEqual(docs, [
    { docId: 'spaces', title: '' },
    { docId: 'bed', title: '' },
  ]);
});

test('untitled=1 honours the limit', async t => {
  const { docs } = await controller().findDocs(user, 'ws1', '', '1', 'true');
  t.deepEqual(
    docs.map(doc => doc.docId),
    ['spaces']
  );
});

test('without untitled the title search answers as before', async t => {
  const { docs } = await controller().findDocs(user, 'ws1', '', '1000');
  t.deepEqual(docs, [{ docId: 'bed', title: 'Untitled' }]);
});

test('a workspace with no root doc has no untitled notes', async t => {
  const { docs } = await controller().findDocs(
    user,
    'empty',
    undefined,
    undefined,
    '1'
  );
  t.deepEqual(docs, []);
});
