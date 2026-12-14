import * as Y from 'yjs';

/**
 * The notes a workspace lists in its root doc: the list the app itself
 * shows, where each note has its title as typed, its dates and its trash
 * mark. The title column of workspace_pages can't stand in for it: the doc
 * parser stores a note nobody titled there as "Untitled".
 */

export interface RootDocEntry {
  docId: string;
  /** As stored: empty for a note nobody titled. */
  title: string;
  createdAt: number | null;
  updatedAt: number | null;
}

export interface RootDocQuery {
  /** Only notes whose title contains this, ignoring case. */
  title?: string;
  /** Only notes with no title. */
  untitled?: boolean;
}

const time = (value: unknown) =>
  typeof value === 'number' && Number.isFinite(value) ? value : null;

/** The notes listed in a workspace root doc, leaving out those in the trash. */
export function rootDocEntries(root: Uint8Array): RootDocEntry[] {
  const doc = new Y.Doc();
  Y.applyUpdate(doc, root);
  const pages = doc.getMap('meta').get('pages');
  if (!(pages instanceof Y.Array)) return [];
  const entries: RootDocEntry[] = [];
  for (const page of pages.toArray()) {
    if (!(page instanceof Y.Map)) continue;
    const docId = page.get('id');
    if (typeof docId !== 'string' || page.get('trash') === true) continue;
    const title = page.get('title');
    const createdAt = time(page.get('createDate'));
    entries.push({
      docId,
      title: typeof title === 'string' ? title : '',
      createdAt,
      updatedAt: time(page.get('updatedDate')) ?? createdAt,
    });
  }
  return entries;
}

/** The entries a query asks for, most recently edited first. */
export function matchDocEntries(
  entries: RootDocEntry[],
  query: RootDocQuery
): RootDocEntry[] {
  const wanted = query.title?.trim().toLowerCase();
  return entries
    .filter(entry => {
      const title = entry.title.trim();
      if (query.untitled && title) return false;
      if (wanted && !title.toLowerCase().includes(wanted)) return false;
      return true;
    })
    .sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0));
}
