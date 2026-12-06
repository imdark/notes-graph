import test from 'ava';
import * as Y from 'yjs';

import {
  calendarEventPropertyUpdate,
  docPropertiesDocId,
  findCalendarEventNote,
} from '../calendar-event-note';

const EVENT = '074r8o88411ngihvrgivdcimmk';

/** A workspace root listing these docs, some of them trashed. */
function root(pages: { id: string; trash?: boolean }[]) {
  const doc = new Y.Doc();
  const list = new Y.Array<Y.Map<unknown>>();
  doc.getMap('meta').set('pages', list);
  for (const page of pages) {
    const entry = new Y.Map<unknown>();
    list.push([entry]);
    entry.set('id', page.id);
    entry.set('title', page.id);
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

const merged = (base: Uint8Array | null, update: Uint8Array) =>
  base ? Y.mergeUpdates([base, update]) : update;

test('the properties table is the rebuilt one', t => {
  t.is(docPropertiesDocId('ws-1'), 'db$ws-1$docProperties2');
});

test('a note the app made is found by its event id', t => {
  const props = table({
    other: { createdBy: 'u1' },
    note: { calendarEvent: { externalEventId: EVENT, date: '2026-12-07' } },
  });
  t.is(
    findCalendarEventNote(
      props,
      root([{ id: 'other' }, { id: 'note' }]),
      EVENT
    ),
    'note'
  );
  t.is(
    findCalendarEventNote(props, root([{ id: 'note' }]), 'other-event'),
    null
  );
});

test('a trashed, deleted or unlisted note does not count', t => {
  const ref = { calendarEvent: { externalEventId: EVENT, date: '2026-12-07' } };
  t.is(
    findCalendarEventNote(
      table({ a: ref }),
      root([{ id: 'a', trash: true }]),
      EVENT
    ),
    null
  );
  t.is(
    findCalendarEventNote(
      table({ a: { ...ref, $$DELETED: true } }),
      root([{ id: 'a' }]),
      EVENT
    ),
    null
  );
  t.is(findCalendarEventNote(table({ a: ref }), root([]), EVENT), null);
});

test('no properties table yet means no note', t => {
  t.is(findCalendarEventNote(null, root([{ id: 'a' }]), EVENT), null);
});

test('the property the server sets reads back as the app reads it', t => {
  const before = table({ note: { createdBy: 'u1' } });
  const update = calendarEventPropertyUpdate(before, 'note', {
    externalEventId: EVENT,
    date: '2026-12-07',
  });
  const after = merged(before, update);

  const doc = new Y.Doc();
  Y.applyUpdate(doc, after);
  t.deepEqual(doc.getMap('note').toJSON(), {
    id: 'note',
    createdBy: 'u1',
    calendarEvent: { externalEventId: EVENT, date: '2026-12-07' },
  });
  t.is(findCalendarEventNote(after, root([{ id: 'note' }]), EVENT), 'note');
});

test('the property can be set on an empty table', t => {
  const update = calendarEventPropertyUpdate(null, 'note', {
    externalEventId: EVENT,
    date: '2026-12-07',
  });
  t.is(findCalendarEventNote(update, root([{ id: 'note' }]), EVENT), 'note');
});
