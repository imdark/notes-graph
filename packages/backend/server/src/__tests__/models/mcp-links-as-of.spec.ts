import { PrismaClient } from '@prisma/client';
import ava, { TestFn } from 'ava';
import * as Y from 'yjs';

import { appendLinkedDocReference } from '../../core/doc/blocksuite-headless';
import { Models } from '../../models';
import { createDocWithMarkdown } from '../../native';
import { endOfDay } from '../../plugins/copilot/mcp/links-as-of';
import { WorkspaceMcpProvider } from '../../plugins/copilot/mcp/provider';
import { SearchTable } from '../../plugins/indexer/tables';
import { createTestingModule, type TestingModule } from '../utils';

/**
 * get_links and get_backlinks with asOf, from the tool to real note versions
 * in the history table of a real database. Only the search index is a stand-in:
 * it holds each note's links as of its current version, as the real one does.
 */

interface Context {
  module: TestingModule;
  db: PrismaClient;
  models: Models;
}

const test = ava as TestFn<Context>;
const DAY = 24 * 60 * 60 * 1000;
const at = (time: string) => Date.parse(`${time}Z`);

let workspaceId: string;
let userId: string;
/** docId -> what it links to today; a note not in here is not indexed. */
let index: Map<string, string[]>;
const HIDDEN = new Set(['hidden']);

test.before(async t => {
  const module = await createTestingModule();
  t.context.module = module;
  t.context.db = module.get(PrismaClient);
  t.context.models = module.get(Models);
});

test.beforeEach(async t => {
  await t.context.module.initTestingDB();
  const { models } = t.context;
  userId = (await models.user.create({ email: 'asof@notesgraph.com' })).id;
  workspaceId = (await models.workspace.create(userId)).id;
  index = new Map();
});

test.after.always(async t => {
  await t.context.module.close();
});

function note(docId: string, links: string[], text = 'Body.') {
  let bin: Uint8Array = createDocWithMarkdown(docId, text, docId);
  for (const target of links) {
    bin = Y.mergeUpdates([bin, appendLinkedDocReference(bin, docId, target)]);
  }
  return Buffer.from(bin);
}

/** Saves the versions of a note, oldest first, as the doc storage does. */
async function save(
  models: Models,
  docId: string,
  versions: { time: string; links: string[]; text?: string; lost?: boolean }[]
) {
  for (const [i, { time, links, text, lost }] of versions.entries()) {
    const doc = {
      spaceId: workspaceId,
      docId,
      blob: note(docId, links, text),
      timestamp: at(time),
      editorId: userId,
    };
    await models.doc.upsert(doc);
    if (i < versions.length - 1 && !lost) {
      await models.history.create(doc, 30 * DAY);
    }
    index.set(docId, links);
  }
}

async function tools(models: Models) {
  const indexer = {
    aggregate: async ({ query }: any) => ({
      buckets: [...index]
        .filter(([, links]) => links.includes(query.queries[1].match))
        .map(([key]) => ({ key })),
    }),
    search: async ({ table, query }: any) => {
      if (table !== SearchTable.doc) {
        const docId = query.queries[1].match;
        return { nodes: [{ fields: { refDocId: index.get(docId) ?? [] } }] };
      }
      const wanted: string[] = query.queries[1].queries.map(
        (q: any) => q.match
      );
      return {
        nodes: wanted
          .filter(docId => index.has(docId))
          .map(docId => ({ fields: { docId, title: docId.toUpperCase() } })),
      };
    },
  };
  const ac = {
    user: () => ({
      workspace: () => ({
        assert: async () => {},
        can: async () => false,
        doc: (docId: string) => ({ can: async () => !HIDDEN.has(docId) }),
        docs: async (docs: { docId: string }[]) =>
          docs.filter(doc => !HIDDEN.has(doc.docId)),
      }),
    }),
  };
  const provider = new WorkspaceMcpProvider(
    ac as any,
    {} as any,
    {} as any,
    {} as any,
    indexer as any,
    models
  );
  const server = await provider.for(userId, workspaceId);
  return async (name: string, args: Record<string, unknown>) => {
    const tool = server.tools.find(item => item.name === name);
    if (!tool) throw new Error('no tool ' + name);
    const result = await tool.execute(args, {
      signal: new AbortController().signal,
    });
    const text = String((result.content[0] as { text?: string }).text);
    return result.isError ? { error: text } : JSON.parse(text);
  };
}

const ids = (docs: { docId: string }[]) => docs.map(doc => doc.docId).sort();

test('get_links answers with the version of the day', async t => {
  const { models } = t.context;
  await save(models, 'plan', [
    { time: '2026-12-01T10:00:00', links: ['a'] },
    { time: '2026-12-05T10:00:00', links: ['a', 'b', 'hidden', 'plan'] },
    { time: '2026-12-10T10:00:00', links: ['c'] },
  ]);
  const call = await tools(models);
  const links = (asOf?: string) => call('get_links', { docId: 'plan', asOf });

  t.deepEqual(ids((await links()).links), ['c']);
  const first = await links('2026-12-04');
  t.deepEqual(ids(first.links), ['a']);
  t.is(first.version, '2026-12-01T10:00:00.000Z');
  // A day counts to its end, so the edit made on it is in.
  t.deepEqual(ids((await links('2026-12-05')).links), ['a', 'b']);
  t.deepEqual(ids((await links('2026-12-09')).links), ['a', 'b']);
  t.deepEqual(ids((await links('2026-12-10')).links), ['c']);
  t.deepEqual(await links('2026-11-30'), {
    asOf: '2026-11-30',
    links: [],
    createdAt: '2026-12-01T10:00:00.000Z',
  });
});

test('get_links says so when the version of the day is gone', async t => {
  const { models } = t.context;
  await save(models, 'plan', [
    { time: '2026-12-01T10:00:00', links: ['a'], lost: true },
    { time: '2026-12-10T10:00:00', links: ['c'] },
  ]);
  const call = await tools(models);
  const result = await call('get_links', { docId: 'plan', asOf: '2026-12-04' });
  t.regex(result.error, /No version of this note from 2026-12-04/);
});

test('get_backlinks finds links removed since and leaves out later ones', async t => {
  const { models } = t.context;
  // Not changed since: answered by the index.
  await save(models, 'same', [{ time: '2026-12-01T00:00:00', links: ['hub'] }]);
  await save(models, 'removed', [
    { time: '2026-12-01T00:00:00', links: ['hub'] },
    { time: '2026-12-10T00:00:00', links: [] },
  ]);
  await save(models, 'relinked', [
    { time: '2026-11-20T00:00:00', links: [] },
    { time: '2026-12-01T00:00:00', links: ['hub'] },
    { time: '2026-12-10T00:00:00', links: [] },
  ]);
  // The first moment of the next day is not part of the day.
  await save(models, 'added', [
    { time: '2026-12-01T00:00:00', links: [] },
    { time: '2026-12-06T00:00:00', links: ['hub'] },
  ]);
  await save(models, 'added-for-a-while', [
    { time: '2026-12-01T00:00:00', links: [] },
    { time: '2026-12-06T00:00:00', links: ['hub'] },
    { time: '2026-12-10T00:00:00', links: [] },
  ]);
  await save(models, 'created-later', [
    { time: '2026-12-10T00:00:00', links: ['hub'] },
  ]);
  // Names the id in its text without linking it.
  await save(models, 'mentions', [
    { time: '2026-12-01T00:00:00', links: [], text: 'See hub for more.' },
    { time: '2026-12-10T00:00:00', links: [] },
  ]);
  await save(models, 'hidden', [
    { time: '2026-12-01T00:00:00', links: ['hub'] },
    { time: '2026-12-10T00:00:00', links: [] },
  ]);
  await save(models, 'trashed', [
    { time: '2026-12-01T00:00:00', links: ['hub'] },
    { time: '2026-12-10T00:00:00', links: [] },
  ]);
  index.delete('trashed');
  const call = await tools(models);

  const now = await call('get_backlinks', { docId: 'hub' });
  t.deepEqual(ids(now.backlinks), ['added', 'created-later', 'same']);

  const then = await call('get_backlinks', {
    docId: 'hub',
    asOf: '2026-12-05',
  });
  t.deepEqual(ids(then.backlinks), ['relinked', 'removed', 'same']);
  t.is(then.backlinks[0].title, then.backlinks[0].docId.toUpperCase());
  t.false('unknown' in then);
});

test('get_backlinks counts the notes whose version is gone', async t => {
  const { models } = t.context;
  for (const [docId, links] of [
    ['gone-linking', ['hub']],
    ['gone-other', []],
    ['hidden', ['hub']],
    // The workspace's own doc is stored beside the notes.
    [workspaceId, []],
  ] as [string, string[]][]) {
    await save(models, docId, [
      { time: '2026-12-01T00:00:00', links, lost: true },
      { time: '2026-12-10T00:00:00', links },
    ]);
  }
  const call = await tools(models);
  t.deepEqual(
    await call('get_backlinks', { docId: 'hub', asOf: '2026-12-05' }),
    {
      asOf: '2026-12-05',
      backlinks: [],
      unknown: {
        notes: 2,
        linkToday: [{ docId: 'gone-linking', title: 'GONE-LINKING' }],
      },
    }
  );
});

test("history of another workspace's notes is not read", async t => {
  const { models } = t.context;
  const mine = workspaceId;
  workspaceId = (await models.workspace.create(userId)).id;
  await save(models, 'removed', [
    { time: '2026-12-01T00:00:00', links: ['hub'] },
    { time: '2026-12-10T00:00:00', links: [] },
  ]);
  workspaceId = mine;
  const call = await tools(models);
  t.deepEqual(
    await call('get_backlinks', { docId: 'hub', asOf: '2026-12-05' }),
    { asOf: '2026-12-05', backlinks: [] }
  );
});

test('asOf takes a real day that has begun', async t => {
  const now = at('2026-12-05T12:00:00');
  t.deepEqual(endOfDay('2026-12-05', now), {
    before: at('2026-12-06T00:00:00'),
  });
  t.true('error' in endOfDay('2026-12-06', now));
  t.true('error' in endOfDay('2026-02-31', now));
  t.true('error' in endOfDay('last week', now));

  const call = await tools(t.context.models);
  for (const tool of ['get_links', 'get_backlinks']) {
    const result = await call(tool, { docId: 'hub', asOf: '2026-02-31' });
    t.regex(result.error, /YYYY-MM-DD/, tool);
  }
});
