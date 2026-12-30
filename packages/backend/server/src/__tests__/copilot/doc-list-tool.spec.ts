import test from 'ava';
import * as Y from 'yjs';

import type { DocReader } from '../../core/doc';
import type { PermissionAccess } from '../../core/permission';
import type { Models } from '../../models';
import { ToolRuntime } from '../../plugins/copilot/runtime/tool-runtime';
import {
  buildDocListGetter,
  createDocListTool,
  DOC_LIST_MAX_LIMIT,
  type DocListAnswer,
  docListLimit,
  matchDocEntries,
  rootDocEntries,
} from '../../plugins/copilot/tools';

// "find all untitled notes" (2026-12-12): the chat had search tools only,
// and no search finds a note by the title it does not have.

interface Page {
  id: string;
  title?: string;
  createDate?: number;
  updatedDate?: number;
  trash?: boolean;
}

function root(pages: Page[]) {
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
}

const PAGES: Page[] = [
  { id: 'plan', title: 'Trip plan', createDate: 10, updatedDate: 50 },
  { id: 'blank', title: '', createDate: 20, updatedDate: 40 },
  { id: 'spaces', title: '   ', createDate: 30 },
  { id: 'no-title', createDate: 5, updatedDate: 60 },
  { id: 'gone', title: '', createDate: 1, updatedDate: 99, trash: true },
  { id: 'trip2', title: 'A second TRIP', createDate: 2, updatedDate: 3 },
];

function tool(
  options: {
    pages?: Page[] | null;
    workspace?: boolean;
    canRead?: boolean;
    readable?: (id: string) => boolean;
  } = {}
) {
  const access = {
    can: async () => options.canRead ?? true,
    docs: async (docs: { docId: string }[]) =>
      docs.filter(doc => options.readable?.(doc.docId) ?? true),
  };
  const ac = {
    user: () => ({ workspace: () => access }),
  } as unknown as PermissionAccess;
  const models = {
    workspace: {
      get: async () => ((options.workspace ?? true) ? { id: 'ws' } : null),
    },
  } as unknown as Models;
  const pages = options.pages === undefined ? PAGES : options.pages;
  const reader = {
    getDoc: async (workspaceId: string, docId: string) =>
      pages && workspaceId === docId ? { bin: root(pages) } : null,
  } as unknown as DocReader;
  return createDocListTool(
    buildDocListGetter(ac, reader, models).bind(null, {
      user: 'user-1',
      workspace: 'ws',
    })
  );
}

const run = async (made: ReturnType<typeof tool>, args: object) =>
  (await made.execute?.(args as never, {})) as DocListAnswer;

test('the root doc lists its notes, without those in the trash', t => {
  const entries = rootDocEntries(root(PAGES));
  t.deepEqual(
    entries.map(entry => entry.docId),
    ['plan', 'blank', 'spaces', 'no-title', 'trip2']
  );
  // a note never edited counts as edited when it was made
  t.is(entries.find(entry => entry.docId === 'spaces')?.updatedAt, 30);
  t.deepEqual(rootDocEntries(Y.encodeStateAsUpdate(new Y.Doc())), []);
});

test('untitled means no title, an empty one or only spaces; newest edit first', t => {
  const matched = matchDocEntries(rootDocEntries(root(PAGES)), {
    untitled: true,
  });
  t.deepEqual(
    matched.map(entry => entry.docId),
    ['no-title', 'blank', 'spaces']
  );
});

test('a title filter ignores case, and can be combined with nothing else', t => {
  const entries = rootDocEntries(root(PAGES));
  t.deepEqual(
    matchDocEntries(entries, { title: ' trip ' }).map(entry => entry.docId),
    ['plan', 'trip2']
  );
  t.deepEqual(matchDocEntries(entries, { title: 'trip', untitled: true }), []);
  t.is(matchDocEntries(entries, {}).length, 5);
});

test('doc_list answers "find all untitled notes" with the notes and their count', async t => {
  const answer = await run(tool(), { untitled: true });
  t.is(answer.total, 3);
  t.deepEqual(answer.notes[0], {
    docId: 'no-title',
    title: 'Untitled',
    untitled: true,
    createdAt: new Date(5).toISOString(),
    updatedAt: new Date(60).toISOString(),
  });
});

test('the limit cuts the list, not the count', async t => {
  const answer = await run(tool(), { limit: 2 });
  t.is(answer.total, 5);
  t.deepEqual(
    answer.notes.map(note => note.docId),
    ['no-title', 'plan']
  );
  t.is(docListLimit(undefined), 50);
  t.is(docListLimit(0), 50);
  t.is(docListLimit(10_000), DOC_LIST_MAX_LIMIT);
});

test('notes the user may not read are neither listed nor counted', async t => {
  const answer = await run(tool({ readable: id => id !== 'blank' }), {
    untitled: true,
  });
  t.is(answer.total, 2);
  t.false(answer.notes.some(note => note.docId === 'blank'));
});

test('a workspace that is not on the server, or not readable, is an error and not an empty list', async t => {
  t.like(await run(tool({ workspace: false }), {}), {
    type: 'error',
    name: 'Workspace Sync Required',
  });
  t.like(await run(tool({ canRead: false }), {}), {
    type: 'error',
    name: 'Doc List Failed',
  });
});

test('a workspace with no root doc yet has no notes', async t => {
  t.deepEqual(await run(tool({ pages: null }), {}), { total: 0, notes: [] });
});

test('the in-app chat gets doc_list with its workspace search, and loses it with it', async t => {
  const access = {
    can: async () => true,
    docs: async (docs: unknown[]) => docs,
  };
  const runtime = new ToolRuntime(
    { indexer: { enabled: false } } as any,
    { user: () => ({ workspace: () => access }) } as any,
    {} as any,
    { getDoc: async () => ({ bin: root(PAGES) }) } as any,
    {} as any,
    { workspace: { get: async () => ({ id: 'ws' }) } } as any,
    {} as any,
    {} as any,
    {} as any
  );
  const options = { user: 'u', workspace: 'ws' } as any;
  const tools = await runtime.getTools(
    { ...options, tools: ['docSemanticSearch'] },
    'gemini-2.5-flash'
  );
  const answer = (await tools.doc_list.execute?.(
    { untitled: true },
    {}
  )) as DocListAnswer;
  t.is(answer.total, 3);
  const without = await runtime.getTools(
    { ...options, tools: ['docRead'] },
    'gemini-2.5-flash'
  );
  t.falsy(without.doc_list);
});
