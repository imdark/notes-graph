import test from 'ava';
import * as Y from 'yjs';

import { createDocWithMarkdown } from '../../../native';
import {
  appendLinkedDocReference,
  insertClipPlayers,
  removeLinkedDocReferences,
} from '../blocksuite-headless';
import {
  capturedPropertyUpdate,
  clipParents,
  clipSourcePropertyUpdate,
  clipUrlKey,
  findClipNote,
  findNoteByTitle,
} from '../clip-notes';

/** A workspace root listing these docs. */
function root(
  pages: { id: string; title?: string; trash?: boolean; updated?: number }[]
) {
  const doc = new Y.Doc();
  const list = new Y.Array<Y.Map<unknown>>();
  doc.getMap('meta').set('pages', list);
  for (const page of pages) {
    const entry = new Y.Map<unknown>();
    list.push([entry]);
    entry.set('id', page.id);
    entry.set('title', page.title ?? page.id);
    entry.set('createDate', 1);
    if (page.updated) entry.set('updatedDate', page.updated);
    if (page.trash) entry.set('trash', true);
  }
  return Y.encodeStateAsUpdate(doc);
}

/** A properties table as the app writes it (YjsTableAdapter). */
function table(rows: Record<string, Record<string, unknown>>) {
  const doc = new Y.Doc();
  for (const [id, fields] of Object.entries(rows)) {
    const row = doc.getMap(id);
    row.set('id', id);
    for (const [key, value] of Object.entries(fields)) row.set(key, value);
  }
  return Y.encodeStateAsUpdate(doc);
}

const URL_A = 'https://x.com/julbarth/status/2132996229374316749';

test('a page is matched without its fragment, trailing slash or host case', t => {
  t.is(clipUrlKey('https://Example.com/a/#top'), 'https://example.com/a');
  t.is(clipUrlKey('not a url'), null);
});

test('the latest live clip of a page is found', t => {
  const props = table({
    old: { clipSource: { url: URL_A, clippedAt: '2026-12-01T00:00:00Z' } },
    newer: {
      clipSource: { url: `${URL_A}/`, clippedAt: '2026-12-10T00:00:00Z' },
    },
    trashed: { clipSource: { url: URL_A, clippedAt: '2026-12-20T00:00:00Z' } },
    other: {
      clipSource: { url: 'https://a.com', clippedAt: '2026-12-30T00:00:00Z' },
    },
  });
  const pages = root([
    { id: 'old' },
    { id: 'newer' },
    { id: 'trashed', trash: true },
    { id: 'other' },
  ]);
  t.is(findClipNote(props, pages, URL_A), 'newer');
  t.is(findClipNote(props, pages, 'https://nowhere.com'), null);
  t.is(findClipNote(null, pages, URL_A), null);
});

test('the clipSource update is what the app reads back', t => {
  const before = table({ note: { createdBy: 'u1' } });
  const update = clipSourcePropertyUpdate(before, 'note', {
    url: URL_A,
    clippedAt: '2026-12-20T00:00:00Z',
  });
  const merged = Y.mergeUpdates([before, update]);
  const doc = new Y.Doc();
  Y.applyUpdate(doc, merged);
  t.deepEqual(doc.getMap('note').get('clipSource'), {
    url: URL_A,
    clippedAt: '2026-12-20T00:00:00Z',
  });
  t.is(doc.getMap('note').get('createdBy'), 'u1');
  t.is(findClipNote(merged, root([{ id: 'note' }]), URL_A), 'note');
});

test('parents leave out daily notes, records, untitled and trashed notes', t => {
  const props = table({
    journal: { journal: '2026-12-20' },
    talk: { specialTagged: ['ai-conversation'] },
    meeting: { calendarEvent: { externalEventId: 'e', date: '2026-12-20' } },
    idea: { capturedAt: '2026-12-20T00:00:00Z' },
  });
  const pages = root([
    { id: 'clip' },
    { id: 'older', title: 'Robotics', updated: 10 },
    { id: 'newer', title: 'Reading list', updated: 20 },
    { id: 'day', title: '2026-12-20' },
    { id: 'untitled', title: '  ' },
    { id: 'gone', title: 'Old', trash: true },
    { id: 'journal', title: 'Journal page' },
    { id: 'talk', title: 'Chat' },
    { id: 'meeting', title: 'Standup' },
    { id: 'idea', title: 'Idea' },
  ]);
  t.deepEqual(clipParents(props, pages, 'clip'), [
    { id: 'newer', title: 'Reading list' },
    { id: 'older', title: 'Robotics' },
  ]);
});

test('a note is found by title in any case, not the clip itself', t => {
  const pages = root([
    { id: 'clip', title: 'Robotics' },
    { id: 'topic', title: 'Robotics' },
  ]);
  t.is(findNoteByTitle(pages, ' robotics ', 'clip'), 'topic');
  t.is(findNoteByTitle(pages, 'Robotics', 'topic'), 'clip');
  t.is(findNoteByTitle(pages, 'Nothing', 'clip'), null);
});

function noteChildren(binary: Uint8Array[]) {
  const doc = new Y.Doc();
  for (const update of binary) Y.applyUpdate(doc, update);
  const blocks = doc.getMap<Y.Map<unknown>>('blocks');
  let note: Y.Map<unknown> | undefined;
  blocks.forEach(block => {
    if (block.get('sys:flavour') === 'notesgraph:note') note = block;
  });
  return (note!.get('sys:children') as Y.Array<string>)
    .toArray()
    .map(id => blocks.get(id)!);
}

const clipMarkdown = `# A post\n\n[Original](${URL_A})\n\nThe text.`;

test('players go right below the link to the original page, once', t => {
  const original = createDocWithMarkdown('A post', clipMarkdown, 'clip');
  const file = {
    sourceId: 'key-1',
    name: 'video-0.mp4',
    size: 10,
    type: 'video/mp4',
  };
  const youtube = [
    {
      url: 'https://www.youtube.com/watch?v=abcdefghijk',
      videoId: 'abcdefghijk',
      title: null,
    },
  ];
  const first = insertClipPlayers(original, 'clip', URL_A, [file], youtube);
  const children = noteChildren([original, first]);
  const linkAt = children.findIndex(block =>
    String((block.get('prop:text') as Y.Text | undefined) ?? '').includes(
      'Original'
    )
  );
  t.true(linkAt >= 0);
  t.is(children[linkAt + 1].get('sys:flavour'), 'notesgraph:attachment');
  t.is(children[linkAt + 1].get('prop:sourceId'), 'key-1');
  t.is(children[linkAt + 1].get('prop:embed'), true);
  t.is(children[linkAt + 2].get('sys:flavour'), 'notesgraph:embed-youtube');
  t.is(children[linkAt + 2].get('prop:videoId'), 'abcdefghijk');

  // Filled again: nothing added twice.
  const again = insertClipPlayers(
    Y.mergeUpdates([original, first]),
    'clip',
    URL_A,
    [file],
    youtube
  );
  t.is(noteChildren([original, first, again]).length, children.length);
});

test('unlinking takes out only the line that is just the reference', t => {
  const original = createDocWithMarkdown('Parent', 'Kept text.', 'parent');
  const linked = appendLinkedDocReference(original, 'parent', 'child');
  const other = appendLinkedDocReference(
    Y.mergeUpdates([original, linked]),
    'parent',
    'someone-else'
  );
  const before = Y.mergeUpdates([original, linked, other]);
  const count = noteChildren([before]).length;

  const removed = removeLinkedDocReferences(before, 'parent', 'child');
  const after = noteChildren([before, removed]);
  t.is(after.length, count - 1);
  const refs = after.flatMap(block => {
    const text = block.get('prop:text');
    return text instanceof Y.Text
      ? (
          text.toDelta() as {
            attributes?: { reference?: { pageId: string } };
          }[]
        )
          .map(op => op.attributes?.reference?.pageId)
          .filter(Boolean)
      : [];
  });
  t.deepEqual(refs, ['someone-else']);

  // Nothing left to take out: an empty change.
  const none = removeLinkedDocReferences(
    Y.mergeUpdates([before, removed]),
    'parent',
    'child'
  );
  t.is(noteChildren([before, removed, none]).length, count - 1);
});

test('a doc is marked a captured idea, and a note of its own again', t => {
  const table = new Y.Doc();
  const apply = (update: Uint8Array | null) => {
    t.truthy(update);
    Y.applyUpdate(table, update!);
  };
  apply(capturedPropertyUpdate(null, 'd1', '2026-12-24T10:00:00.000Z'));
  t.is(table.getMap('d1').get('capturedAt'), '2026-12-24T10:00:00.000Z');
  t.is(table.getMap('d1').get('id'), 'd1');
  const bin = () => Y.encodeStateAsUpdate(table);
  // Already so: nothing to send.
  t.is(capturedPropertyUpdate(bin(), 'd1', '2026-12-24T10:00:00.000Z'), null);
  apply(capturedPropertyUpdate(bin(), 'd1', null));
  t.false(table.getMap('d1').has('capturedAt'));
  t.is(capturedPropertyUpdate(bin(), 'd1', null), null);
  t.is(capturedPropertyUpdate(bin(), 'd2', null), null);
});
