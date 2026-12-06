import * as Y from 'yjs';

/**
 * A note attached to a calendar event, as the app keeps it: the doc's
 * `calendarEvent` property, a row field in the workspace's doc-properties
 * table, keyed by the provider's event id (one per instance of a recurring
 * event). The app's side is CalendarEventNoteService; this is the same
 * record written from the server, so a note an automation makes is the one
 * the calendar opens.
 */
export interface CalendarEventRef {
  externalEventId: string;
  /** YYYY-MM-DD the event falls on. */
  date: string;
}

const DELETED_FLAG = '$$DELETED';

/** The doc-properties table doc of a workspace (see ./rebuilt-tables). */
export function docPropertiesDocId(workspaceId: string): string {
  return `db$${workspaceId}$docProperties2`;
}

/** Ids of the docs listed in the workspace root and not in the trash. */
function liveDocIds(root: Uint8Array): Set<string> {
  const doc = new Y.Doc();
  Y.applyUpdate(doc, root);
  const pages = doc.getMap('meta').get('pages');
  const ids = new Set<string>();
  if (!(pages instanceof Y.Array)) return ids;
  for (const page of pages.toArray()) {
    if (!(page instanceof Y.Map)) continue;
    const id = page.get('id');
    if (typeof id === 'string' && page.get('trash') !== true) ids.add(id);
  }
  return ids;
}

/**
 * The doc holding the event's note, or null. Trashed and unlisted docs are
 * skipped, as the app skips them.
 */
export function findCalendarEventNote(
  properties: Uint8Array | null,
  root: Uint8Array,
  externalEventId: string
): string | null {
  if (!properties?.byteLength) return null;
  const table = new Y.Doc();
  Y.applyUpdate(table, properties);
  const live = liveDocIds(root);
  for (const docId of [...table.share.keys()].sort()) {
    if (!live.has(docId)) continue;
    const row = table.getMap(docId);
    if (row.get(DELETED_FLAG) === true) continue;
    const ref = row.get('calendarEvent') as Partial<CalendarEventRef> | null;
    if (ref?.externalEventId === externalEventId) return docId;
  }
  return null;
}

/** The update that sets a doc's `calendarEvent` property. */
export function calendarEventPropertyUpdate(
  properties: Uint8Array | null,
  docId: string,
  ref: CalendarEventRef
): Uint8Array {
  const table = new Y.Doc();
  if (properties?.byteLength) Y.applyUpdate(table, properties);
  const before = Y.encodeStateVector(table);
  const row = table.getMap(docId);
  table.transact(() => {
    if (row.get('id') !== docId) row.set('id', docId);
    row.set('calendarEvent', {
      externalEventId: ref.externalEventId,
      date: ref.date,
    });
  });
  return Y.encodeStateAsUpdate(table, before);
}
