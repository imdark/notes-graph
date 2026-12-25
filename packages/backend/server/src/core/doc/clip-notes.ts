import * as Y from 'yjs';

/**
 * The web clipper's notes as the app keeps them, read and written from the
 * server so the clipper can clip without opening the app (see
 * core/clipper-api). A clipped note carries the `clipSource` property, a row
 * field in the workspace's doc-properties table (see ./calendar-event-note):
 * where it was clipped from and when. The app's side is
 * ImportClipperService.
 */
export interface ClipSource {
  url?: string;
  /** ISO time of the clip. */
  clippedAt: string;
}

const DELETED_FLAG = '$$DELETED';

/**
 * A page's address as clips of it are matched: without the `#` part, a
 * trailing slash or a case difference in the host. Null when it isn't one.
 * The same as the app's `clipUrlKey`.
 */
export function clipUrlKey(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url.trim());
    parsed.hash = '';
    const path = parsed.pathname.replace(/\/+$/, '');
    return `${parsed.protocol}//${parsed.host.toLowerCase()}${path}${parsed.search}`;
  } catch {
    return null;
  }
}

interface RootPage {
  id: string;
  title: string;
  editedAt: number;
}

/** The docs listed in the workspace root and not in the trash. */
function livePages(root: Uint8Array): RootPage[] {
  const doc = new Y.Doc();
  Y.applyUpdate(doc, root);
  const pages = doc.getMap('meta').get('pages');
  if (!(pages instanceof Y.Array)) return [];
  const live: RootPage[] = [];
  for (const page of pages.toArray()) {
    if (!(page instanceof Y.Map)) continue;
    const id = page.get('id');
    if (typeof id !== 'string' || page.get('trash') === true) continue;
    const title = page.get('title');
    const edited = Number(page.get('updatedDate') ?? page.get('createDate'));
    live.push({
      id,
      title: typeof title === 'string' ? title.trim() : '',
      editedAt: Number.isFinite(edited) ? edited : 0,
    });
  }
  return live;
}

/** Each doc's row in the doc-properties table, deleted rows left out. */
function propertyRows(properties: Uint8Array | null) {
  const rows = new Map<string, Y.Map<unknown>>();
  if (!properties?.byteLength) return rows;
  const table = new Y.Doc();
  Y.applyUpdate(table, properties);
  for (const docId of table.share.keys()) {
    const row = table.getMap(docId);
    if (row.get(DELETED_FLAG) !== true) rows.set(docId, row);
  }
  return rows;
}

/**
 * The note an earlier clip of `url` made, the latest if there are several,
 * or null. Notes in the trash don't count.
 */
export function findClipNote(
  properties: Uint8Array | null,
  root: Uint8Array,
  url: string
): string | null {
  const key = clipUrlKey(url);
  if (!key) return null;
  const live = new Set(livePages(root).map(page => page.id));
  let found: { id: string; clippedAt: string } | null = null;
  for (const [docId, row] of propertyRows(properties)) {
    if (!live.has(docId)) continue;
    const source = row.get('clipSource') as Partial<ClipSource> | null;
    if (!source || clipUrlKey(source.url) !== key) continue;
    const clippedAt = source.clippedAt ?? '';
    if (!found || clippedAt > found.clippedAt) found = { id: docId, clippedAt };
  }
  return found?.id ?? null;
}

/** The update that sets a doc's `clipSource` property. */
export function clipSourcePropertyUpdate(
  properties: Uint8Array | null,
  docId: string,
  source: ClipSource
): Uint8Array {
  const table = new Y.Doc();
  if (properties?.byteLength) Y.applyUpdate(table, properties);
  const before = Y.encodeStateVector(table);
  const row = table.getMap(docId);
  table.transact(() => {
    if (row.get('id') !== docId) row.set('id', docId);
    row.set('clipSource', {
      ...(source.url ? { url: source.url } : {}),
      clippedAt: source.clippedAt,
    });
  });
  return Y.encodeStateAsUpdate(table, before);
}

/**
 * The update to the doc-properties table that marks `docId` a captured idea
 * (`capturedAt`, as the app's capture box sets it), or with `at` null, a
 * note of its own again. Nothing when it already is so.
 */
export function capturedPropertyUpdate(
  properties: Uint8Array | null,
  docId: string,
  at: string | null
): Uint8Array | null {
  const table = new Y.Doc();
  if (properties?.byteLength) Y.applyUpdate(table, properties);
  const row = table.getMap(docId);
  if (at === null ? !row.has('capturedAt') : row.get('capturedAt') === at) {
    return null;
  }
  const before = Y.encodeStateVector(table);
  table.transact(() => {
    if (row.get('id') !== docId) row.set('id', docId);
    if (at === null) row.delete('capturedAt');
    else row.set('capturedAt', at);
  });
  return Y.encodeStateAsUpdate(table, before);
}

/** The popup searches these by title; more would only slow it down. */
export const MAX_CLIP_PARENTS = 2000;
/** A daily note, which records a day and isn't a topic to file under. */
const DATE_TITLE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Whether a doc's properties mark it as a record rather than a topic: a
 * special tag (journal, conversation, …), a calendar event's note, a captured
 * idea or a journal page. The app leaves these out of the parents it offers.
 */
function isRecord(row: Y.Map<unknown> | undefined): boolean {
  if (!row) return false;
  const tagged = row.get('specialTagged');
  if (Array.isArray(tagged) && tagged.length) return true;
  return (
    !!row.get('calendarEvent') ||
    !!row.get('capturedAt') ||
    !!row.get('journal')
  );
}

/**
 * The notes a clip can be filed under, most recently edited first: titled,
 * not in the trash, not a daily note or another record, not the clip itself.
 */
export function clipParents(
  properties: Uint8Array | null,
  root: Uint8Array,
  clipDocId: string
): { id: string; title: string }[] {
  const rows = propertyRows(properties);
  return livePages(root)
    .filter(
      page =>
        page.id !== clipDocId &&
        page.title &&
        !DATE_TITLE.test(page.title) &&
        !isRecord(rows.get(page.id))
    )
    .sort((a, b) => b.editedAt - a.editedAt)
    .slice(0, MAX_CLIP_PARENTS)
    .map(({ id, title }) => ({ id, title }));
}

/**
 * A live note titled `title` (ignoring case and surrounding spaces), other
 * than `exceptDocId`, or null.
 */
export function findNoteByTitle(
  root: Uint8Array,
  title: string,
  exceptDocId: string
): string | null {
  const wanted = title.trim().toLowerCase();
  if (!wanted) return null;
  const page = livePages(root).find(
    page => page.id !== exceptDocId && page.title.toLowerCase() === wanted
  );
  return page?.id ?? null;
}
