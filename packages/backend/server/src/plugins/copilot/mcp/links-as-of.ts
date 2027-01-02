/**
 * The links between notes as they were at the end of a past UTC day, for the
 * asOf argument of get_links and get_backlinks.
 *
 * A stored version of a note holds from its own timestamp until the next
 * version's. A note not changed since the day is therefore answered by its
 * current version, and a changed one by its newest history version from on or
 * before the day. History is kept for a limited time, so a changed note may
 * have no such version left: that is reported, never guessed.
 *
 * What a user may read, and the titles shown, are today's.
 */
import { readAllBlocksFromDocSnapshot } from '../../../core/utils/blocksuite';
import type { Models } from '../../../models';
import { dayStart } from '../search-query';

const DAY = 24 * 60 * 60 * 1000;

/**
 * The first moment after the UTC day `date`, or an error text for a day that
 * doesn't exist or hasn't begun.
 */
export function endOfDay(
  date: string,
  now = Date.now()
): { before: number } | { error: string } {
  const start = dayStart(date);
  if (start === undefined) {
    return { error: `asOf must be a day written YYYY-MM-DD, not "${date}".` };
  }
  if (start > now) return { error: `asOf ${date} is in the future.` };
  return { before: start + DAY };
}

/** The notes a stored version of `docId` links to, without itself. */
export async function linksInVersion(docId: string, blob: Uint8Array) {
  const links = new Set<string>();
  // An empty Yjs update is two bytes, and the parser refuses it.
  if (blob.length <= 2) return links;
  const { blocks } = await readAllBlocksFromDocSnapshot(docId, blob);
  for (const block of blocks) {
    for (const id of block.refDocId ?? []) {
      if (id && id !== docId) links.add(id);
    }
  }
  return links;
}

export type LinksAsOf =
  | { state: 'known'; links: string[]; versionAt: number }
  | { state: 'not-created'; createdAt: number }
  | { state: 'not-kept' };

/** What `docId` linked to just before `before`. */
export async function linksAsOf(
  models: Models,
  workspaceId: string,
  docId: string,
  before: number
): Promise<LinksAsOf> {
  const current = await models.doc.getSnapshot(workspaceId, docId, {
    select: { createdAt: true, updatedAt: true, blob: true },
  });
  if (!current) return { state: 'not-kept' };

  let version: { blob: Uint8Array; timestamp: number } | null = null;
  if (current.updatedAt.getTime() < before) {
    version = { blob: current.blob, timestamp: current.updatedAt.getTime() };
  } else {
    const [kept] = await models.history.findMany(workspaceId, docId, {
      before,
      take: 1,
    });
    if (kept) {
      version = await models.history.get(workspaceId, docId, kept.timestamp);
    }
  }
  if (version) {
    return {
      state: 'known',
      links: [...(await linksInVersion(docId, version.blob))],
      versionAt: version.timestamp,
    };
  }
  return current.createdAt.getTime() >= before
    ? { state: 'not-created', createdAt: current.createdAt.getTime() }
    : { state: 'not-kept' };
}

export interface BacklinksAsOf {
  /** Notes that linked to the note. */
  linkedFrom: string[];
  /** Notes changed since, whose version from then is no longer kept. */
  notKept: string[];
}

/**
 * The notes that linked to `docId` just before `before`. `linkedFromNow` are
 * those that do today: for a note not changed since, that is also the answer
 * for then, so only changed notes are read from history.
 */
export async function backlinksAsOf(
  models: Models,
  workspaceId: string,
  docId: string,
  before: number,
  linkedFromNow: string[],
  signal: AbortSignal
): Promise<BacklinksAsOf> {
  const changed = await models.history.findVersionsOfChanged(
    workspaceId,
    before,
    docId
  );
  const changedIds = new Set(changed.map(doc => doc.docId));
  const linkedFrom = linkedFromNow.filter(id => !changedIds.has(id));
  const notKept: string[] = [];
  for (const { docId: fromId, createdAt, version } of changed) {
    if (signal.aborted) break;
    // The workspace's own doc (its list of notes) is stored beside the notes.
    if (fromId === docId || fromId === workspaceId) continue;
    if (!version) {
      if (createdAt < before) notKept.push(fromId);
      continue;
    }
    if (!version.mentions) continue;
    // One at a time: a much-linked note can have hundreds of large versions.
    const stored = await models.history.get(
      workspaceId,
      fromId,
      version.timestamp
    );
    if (!stored) {
      // Cleaned up since the list was read.
      notKept.push(fromId);
    } else if ((await linksInVersion(fromId, stored.blob)).has(docId)) {
      linkedFrom.push(fromId);
    }
  }
  return { linkedFrom, notKept };
}
