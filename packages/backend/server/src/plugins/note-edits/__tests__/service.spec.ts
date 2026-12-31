import test from 'ava';
import * as Y from 'yjs';

import { rootDocEntry } from '../../../core/doc/root-entries';
import { DocWriter } from '../../../core/doc/writer';
import { addDocToRootDoc, createDocWithMarkdown } from '../../../native';
import { NoteEditController } from '../controller';
import { NoteEditor } from '../editor';
import { NoteEditService } from '../service';

const WS = 'ws';
const USER = 'person';

const NOTES: Record<string, [title: string, body: string]> = {
  trip: ['Trip', 'Book **the big** hotel #travl\n\nPack 😀 bags\n'],
  untitled: ['', 'Notes on tomatoes\n'],
  empty: ['Old draft', 'x\n'],
  garden: ['Garden', 'Plant in May\n'],
};

/** The model's contract kept in memory; JSON goes in and out as in Postgres. */
function memoryModel() {
  const batches = new Map<string, any>();
  let ids = 0;
  const copy = (value: any) => (value ? structuredClone(value) : null);
  const model = {
    create: async ({ edits, ...input }: any) => {
      for (const old of batches.values()) {
        if (input.key && old.key === input.key && old.status === 'proposed') {
          old.status = 'replaced';
        }
      }
      const id = `b${++ids}`;
      batches.set(id, {
        id,
        status: 'proposed',
        answeredAt: null,
        createdAt: new Date(),
        updatedAt: new Date(),
        ...input,
        edits: edits.map((edit: any, position: number) => ({
          ...JSON.parse(JSON.stringify(edit)),
          id: `${id}-e${position}`,
          position,
          status: 'pending',
          reason: null,
          after: null,
        })),
      });
      return copy(batches.get(id));
    },
    get: async (_ws: string, id: string) => copy(batches.get(id)),
    list: async (_ws: string, createdBy: string) =>
      [...batches.values()]
        .filter(b => b.createdBy === createdBy && b.status !== 'replaced')
        .map(copy),
    refused: async (_ws: string, _user: string, key: string) =>
      new Set(
        [...batches.values()]
          .filter(b => b.key === key)
          .flatMap(b => b.edits)
          .filter(e => ['declined', 'undone'].includes(e.status))
          .map(e => e.identity)
      ),
    answer: async (id: string, approved: string[]) => {
      const batch = batches.get(id);
      if (batch.status !== 'proposed') return false;
      batch.status = approved.length ? 'applying' : 'rejected';
      for (const edit of batch.edits) {
        if (!approved.includes(edit.id)) edit.status = 'declined';
      }
      return true;
    },
    claim: async (id: string, from: string[], to: string, stale: Date) => {
      const batch = batches.get(id);
      const free =
        from.includes(batch.status) ||
        (batch.status === to && batch.updatedAt < stale);
      if (free) Object.assign(batch, { status: to, updatedAt: new Date() });
      return free;
    },
    update: async (id: string, data: any) => {
      Object.assign(batches.get(id), data);
    },
    updateEdit: async (id: string, editId: string, data: any) => {
      const edit = batches.get(id).edits.find((e: any) => e.id === editId);
      Object.assign(edit, structuredClone(data));
      batches.get(id).updatedAt = new Date();
    },
  };
  return { model, batches };
}

function setup() {
  const docs = new Map<string, Uint8Array>();
  let root: Uint8Array = Buffer.from([0, 0]);
  for (const [id, [title, body]] of Object.entries(NOTES)) {
    docs.set(id, createDocWithMarkdown(title, body, id));
    root = Y.mergeUpdates([
      root,
      addDocToRootDoc(Buffer.from(root), id, title),
    ]);
  }
  docs.set(WS, root);

  const broken = new Set<string>();
  const afterWrite = { fails: false };
  const storage = {
    getDoc: async (spaceId: string, docId: string) => {
      const bin = docs.get(docId);
      return bin
        ? { spaceId, docId, bin: Buffer.from(bin), timestamp: Date.now() }
        : null;
    },
    pushDocUpdates: async (_ws: string, docId: string, updates: any[]) => {
      if (broken.has(docId)) throw new Error('storage is down');
      const before = docs.get(docId);
      docs.set(docId, Y.mergeUpdates(before ? [before, ...updates] : updates));
      return Date.now();
    },
    isEmptyBin: (bin: Uint8Array) => {
      if (afterWrite.fails) throw new Error('bookkeeping is down');
      return bin.length <= 2;
    },
  };
  const { model, batches } = memoryModel();
  const locked = new Set<string>();
  const ac = {
    user: () => ({
      doc: (_ws: string, docId: string) => ({
        can: async () => !locked.has(docId),
      }),
      workspace: () => ({ assert: async () => {} }),
    }),
  };
  const writer = new DocWriter(storage as any, { emit: () => {} } as any);
  const service = new NoteEditService(
    { noteEditBatch: model } as any,
    ac as any,
    new NoteEditor(writer)
  );

  const load = (docId: string) => {
    const doc = new Y.Doc();
    Y.applyUpdate(doc, docs.get(docId)!);
    return doc;
  };
  const blocks = (docId: string) =>
    load(docId).getMap<Y.Map<any>>('blocks').toJSON() as Record<string, any>;
  /** A person changes a note in their editor. */
  const person = (docId: string, change: (doc: Y.Doc) => void) => {
    const doc = load(docId);
    doc.transact(() => change(doc));
    docs.set(docId, Y.encodeStateAsUpdate(doc));
  };
  const personTypes = (docId: string, blockId: string, text: string) =>
    person(docId, doc => {
      const target = doc
        .getMap<Y.Map<any>>('blocks')
        .get(blockId)!
        .get('prop:text') as Y.Text;
      target.insert(target.length, text);
    });
  const blockWith = (docId: string, text: string) =>
    Object.keys(blocks(docId)).find(id =>
      String(blocks(docId)[id]['prop:text'] ?? '').includes(text)
    )!;
  const linkIn = (docId: string) =>
    Object.keys(blocks(docId)).find(
      id => blocks(docId)[id]['prop:text'] === ' '
    )!;
  const delta = (docId: string, blockId: string) =>
    (
      load(docId)
        .getMap<Y.Map<any>>('blocks')
        .get(blockId)!
        .get('prop:text') as Y.Text
    ).toDelta();
  const entry = (docId: string) => rootDocEntry(docs.get(WS)!, docId)!;
  /** Everything a reader sees of the notes and the note list. */
  const visible = () => Object.keys(NOTES).map(id => [entry(id), blocks(id)]);

  const edits = () => [
    { kind: 'title', docId: 'untitled', title: 'Tomatoes' },
    {
      kind: 'text',
      docId: 'trip',
      blockId: blockWith('trip', 'Book'),
      find: 'the big hotel #travl',
      replace: 'the bigger hotel #travel',
    },
    { kind: 'link', docId: 'garden', childDocId: 'untitled' },
    { kind: 'trash', docId: 'empty' },
  ];
  const propose = async (list: unknown[] = edits(), key?: string) =>
    await service.propose(WS, USER, { title: 'Tidy up', edits: list, key });
  const approveAll = async (batch: { id: string; edits: { id: string }[] }) =>
    await service.approve(
      WS,
      USER,
      batch.id,
      batch.edits.map(edit => edit.id)
    );
  return {
    docs,
    broken,
    afterWrite,
    locked,
    model,
    batches,
    writer,
    ac,
    service,
    blocks,
    personTypes,
    person,
    blockWith,
    linkIn,
    delta,
    entry,
    visible,
    edits,
    propose,
    approveAll,
  };
}

const statuses = (batch: { edits: { status: string }[] }) =>
  batch.edits.map(edit => edit.status);

test('a proposal changes no note; approving makes the edits; undo puts all back', async t => {
  const s = setup();
  const before = s.visible();
  const { batch, skipped } = await s.propose();
  t.deepEqual(skipped, []);
  t.is(batch!.status, 'proposed');
  t.deepEqual(s.visible(), before);

  const done = await s.approveAll(batch!);
  t.is(done.status, 'applied');
  t.deepEqual(statuses(done), ['applied', 'applied', 'applied', 'applied']);
  t.is(s.entry('untitled').title, 'Tomatoes');
  t.true(s.entry('empty').trashed);
  const line = s.delta('trip', s.blockWith('trip', 'Book'));
  t.true(
    line.some((op: any) => op.insert === 'the big' && op.attributes?.bold),
    JSON.stringify(line)
  );

  const undone = await s.service.undo(WS, USER, done.id);
  t.is(undone.status, 'undone');
  t.deepEqual(statuses(undone), ['undone', 'undone', 'undone', 'undone']);
  t.deepEqual(s.visible(), before);
});

test('an edit whose note changed after the proposal is not made, nor logged as made', async t => {
  const s = setup();
  const { batch } = await s.propose();
  const line = s.blockWith('trip', 'Book');
  s.personTypes('trip', line, ' and a car');
  s.personTypes('empty', s.blockWith('empty', 'x'), ' more');
  await s.writer.updateDocMeta(WS, 'untitled', { title: 'My own title' });

  const done = await s.approveAll(batch!);
  t.deepEqual(statuses(done), ['failed', 'failed', 'applied', 'failed']);
  t.regex(done.edits[1].reason!, /changed after this was proposed/);
  t.is(s.entry('untitled').title, 'My own title');
  t.false(s.entry('empty').trashed);

  const undone = await s.service.undo(WS, USER, done.id);
  t.deepEqual(statuses(undone), ['failed', 'failed', 'undone', 'failed']);
  t.is(s.entry('untitled').title, 'My own title');
});

test('undo keeps every edit a person has worked on since', async t => {
  const s = setup();
  const { batch } = await s.propose();
  const done = await s.approveAll(batch!);
  const line = s.blockWith('trip', 'Book');
  s.personTypes('trip', line, ' and a car');
  s.personTypes('garden', s.linkIn('garden'), ' see this');
  await s.writer.updateDocMeta(WS, 'untitled', { title: 'Tomatoes 2027' });
  await s.writer.restoreDoc(WS, 'empty', s.entry('empty').trashDate!);
  await s.writer.trashDoc(WS, 'empty', undefined, 12345);
  const before = s.visible();

  const undone = await s.service.undo(WS, USER, done.id);
  t.deepEqual(statuses(undone), ['kept', 'kept', 'kept', 'kept']);
  t.true(undone.edits.every(edit => edit.reason));
  t.deepEqual(s.visible(), before);
});

test('an edit that fails does not stop the others and is not undone', async t => {
  const s = setup();
  const { batch } = await s.propose();
  s.broken.add('trip');
  const done = await s.approveAll(batch!);
  t.deepEqual(statuses(done), ['applied', 'failed', 'applied', 'applied']);
  t.regex(done.edits[1].reason!, /storage is down/);
});

test('an edit written before a later step fails counts as made', async t => {
  const s = setup();
  const before = s.visible();
  const { batch } = await s.propose();
  s.afterWrite.fails = true;
  const done = await s.approveAll(batch!);
  t.deepEqual(statuses(done), ['applied', 'applied', 'applied', 'applied']);
  const undone = await s.service.undo(
    WS,
    USER,
    done.id,
    done.edits.filter(edit => edit.change.kind !== 'link').map(edit => edit.id)
  );
  t.deepEqual(statuses(undone), ['undone', 'undone', 'applied', 'undone']);
  s.afterWrite.fails = false;
  await s.service.undo(WS, USER, done.id);
  t.deepEqual(s.visible(), before);
});

test('only the picked edits are made, and a recurring pass does not ask again', async t => {
  const s = setup();
  const { batch } = await s.propose(s.edits(), 'nightly');
  const done = await s.service.approve(WS, USER, batch!.id, [
    batch!.edits[0].id,
  ]);
  t.deepEqual(statuses(done), ['applied', 'declined', 'declined', 'declined']);
  t.false(s.entry('empty').trashed);

  const again = await s.propose(s.edits(), 'nightly');
  t.is(again.batch, null);
  t.deepEqual(
    again.skipped.map(edit => edit.index),
    [0, 1, 2, 3]
  );
  t.truthy((await s.propose(s.edits().slice(3))).batch);
});

test('a newer proposal of the same pass replaces the one waiting', async t => {
  const s = setup();
  const first = (await s.propose(s.edits(), 'nightly')).batch!;
  const second = (await s.propose(s.edits(), 'nightly')).batch!;
  await t.throwsAsync(s.approveAll(first), { message: /already answered/ });
  t.deepEqual(
    (await s.service.list(WS, USER)).map(b => b.id),
    [second.id]
  );
});

test('a batch is answered once, and only by the person it belongs to', async t => {
  const s = setup();
  const { batch } = await s.propose();
  await t.throwsAsync(s.service.get(WS, 'other', batch!.id));
  await t.throwsAsync(
    s.service.approve(WS, 'other', batch!.id, [batch!.edits[0].id])
  );
  await s.service.reject(WS, USER, batch!.id);
  await t.throwsAsync(s.approveAll(batch!), { message: /already answered/ });
  await t.throwsAsync(s.service.undo(WS, USER, batch!.id));
});

test('edits that cannot be made are left out of the proposal, with why', async t => {
  const s = setup();
  const line = s.blockWith('trip', 'Book');
  s.locked.add('empty');
  const { batch, skipped } = await s.propose([
    { kind: 'title', docId: 'trip', title: 'Trip' },
    { kind: 'text', docId: 'trip', blockId: line, find: 'nope', replace: 'a' },
    { kind: 'title', docId: 'missing', title: 'A' },
    { kind: 'trash', docId: 'empty' },
    { kind: 'paint', docId: 'trip' },
    { kind: 'title', docId: 'garden', title: 'AKIAIOSFODNN7EXAMPLE' },
    { kind: 'title', docId: 'garden', title: 'Beds' },
    { kind: 'title', docId: 'garden', title: 'Beds again' },
  ]);
  t.deepEqual(
    batch!.edits.map(edit => edit.change),
    [{ kind: 'title', docId: 'garden', title: 'Beds' }]
  );
  t.deepEqual(
    skipped.map(edit => edit.index),
    [0, 1, 2, 3, 4, 5, 7]
  );
  t.regex(skipped[1].reason, /is not in/);
  t.regex(skipped[3].reason, /may not change/);
});

test('an approval the server dropped halfway is picked up without doing an edit twice', async t => {
  const s = setup();
  const { batch } = await s.propose();
  const { updateEdit } = s.model;
  // The link is written, and the server stops before it is logged.
  s.model.updateEdit = async (id, editId, data) => {
    if (editId.endsWith('e2') && data.status === 'applied') {
      throw new Error('server stopped');
    }
    await updateEdit(id, editId, data);
  };
  const half = await s.approveAll(batch!);
  t.is(half.status, 'applying');
  t.deepEqual(statuses(half), ['applied', 'applied', 'applying', 'pending']);
  s.model.updateEdit = updateEdit;
  await t.throwsAsync(s.approveAll(batch!));

  s.batches.get(batch!.id).updatedAt = new Date(0);
  t.true((await s.service.get(WS, USER, batch!.id)).stalled);
  const done = await s.approveAll(batch!);
  t.is(done.status, 'applied');
  t.deepEqual(statuses(done), ['applied', 'applied', 'applied', 'applied']);
  const links = Object.values(s.blocks('garden')).filter(
    block => block['prop:text'] === ' '
  );
  t.is(links.length, 1);
});

test('one edit can be undone and the rest later', async t => {
  const s = setup();
  const before = s.visible();
  const done = await s.approveAll((await s.propose()).batch!);
  const one = await s.service.undo(WS, USER, done.id, [done.edits[3].id]);
  t.is(one.status, 'applied');
  t.deepEqual(statuses(one), ['applied', 'applied', 'applied', 'undone']);
  t.false(s.entry('empty').trashed);
  t.is((await s.service.undo(WS, USER, done.id)).status, 'undone');
  t.deepEqual(s.visible(), before);
});

test('an emoji swapped for one that shares half its code comes through whole', async t => {
  const s = setup();
  const line = s.blockWith('trip', 'Pack');
  const { batch } = await s.propose([
    { kind: 'text', docId: 'trip', blockId: line, find: '😀', replace: '😁' },
  ]);
  const done = await s.approveAll(batch!);
  t.is(s.blocks('trip')[line]['prop:text'], 'Pack 😁 bags');
  await s.service.undo(WS, USER, done.id);
  t.is(s.blocks('trip')[line]['prop:text'], 'Pack 😀 bags');
});

test('an access token can propose but not approve, reject or undo', async t => {
  const s = setup();
  const controller = new NoteEditController(s.ac as any, s.service);
  const user = { id: USER } as any;
  const { batch } = await controller.propose(user, WS, {
    title: 'Tidy up',
    edits: s.edits(),
  } as any);
  const body = { editIds: batch!.edits.map(edit => edit.id) };
  const token = { authType: 'access_token' } as any;
  const refused = { message: /Only the person/ };
  await t.throwsAsync(
    controller.approve(token, user, WS, batch!.id, body),
    refused
  );
  await t.throwsAsync(controller.reject(token, user, WS, batch!.id), refused);
  await t.throwsAsync(controller.undo(token, user, WS, batch!.id, {}), refused);
  t.is((await s.service.get(WS, USER, batch!.id)).status, 'proposed');

  const session = { authType: 'session' } as any;
  const done = await controller.approve(session, user, WS, batch!.id, body);
  t.is(done.batch.status, 'applied');
});
