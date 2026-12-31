import { type Store, Text } from '@blocksuite/notesgraph/store';
import type * as Y from 'yjs';

import {
  indexNote,
  type MatchKey,
  type NoteDay,
  pairUp,
  readLine,
  sameText,
} from './note-index';
import {
  BATCH_SIZE,
  dropEmptyParagraph,
  hash,
  lineDeltas,
  type NewBlock,
} from './write';

/**
 * Writes messages read from WhatsApp for Mac into the chat's note, the one an
 * imported export goes into too. A message's block id comes from WhatsApp's
 * own message id, so a message is written once however often it is read, and
 * one an export already brought is left as it stands.
 */

export interface SyncedMessage {
  /** WhatsApp's own id for the message, unique within its chat. */
  id: string;
  at: number;
  /** "You" for your own. */
  from: string;
  text: string;
  media: boolean;
  caption: string | null;
}

export interface SyncedChat {
  jid: string;
  messages: SyncedMessage[];
  /** Ids of messages deleted in WhatsApp, which may be in the note already. */
  deleted: string[];
}

export interface SyncChatResult {
  added: number;
  existing: number;
  deleted: number;
}

const DELETED_TEXT = 'Deleted message';

export const syncedBlockId = (jid: string, messageId: string) =>
  `wa-m-${hash(`${jid}\n${messageId}`)}`;

const pad = (n: number) => String(n).padStart(2, '0');

interface PlannedMessage extends MatchKey {
  id: string;
  at: number;
  author: string;
  line: string;
}

function plan(jid: string, message: SyncedMessage): PlannedMessage {
  const at = new Date(message.at);
  return {
    id: syncedBlockId(jid, message.id),
    at: message.at,
    day: `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}`,
    minute: `${pad(at.getHours())}:${pad(at.getMinutes())}`,
    author: message.from,
    text: message.text,
    media: message.media,
    line: message.caption
      ? `${message.text}: ${message.caption}`
      : message.text,
  };
}

/**
 * Two devices that add the same message at once each list its block under the
 * note; it is one block, listed twice. Keep the first.
 */
function dropRepeatedChildren(store: Store, noteId: string) {
  const children = store.getModelById(noteId)?.yBlock.get('sys:children') as
    | Y.Array<string>
    | undefined;
  if (!children) return;
  const seen = new Set<string>();
  const repeats: number[] = [];
  children.toArray().forEach((id, i) => {
    if (seen.has(id)) repeats.push(i);
    seen.add(id);
  });
  if (repeats.length === 0) return;
  store.transact(() => {
    for (const i of repeats.reverse()) children.delete(i, 1);
  }, false);
}

/** Where new blocks go: after a block, before one, or at the note's end. */
type Anchor = { after: string } | { before: string } | null;

interface Group {
  anchor: Anchor;
  blocks: NewBlock[];
}

/** Put each message in its place in time, under a heading per day. */
function place(
  messages: readonly PlannedMessage[],
  days: ReadonlyMap<string, NoteDay>
): Group[] {
  const standing = [...days];
  const groups = new Map<string, Group>();
  const headed = new Set<string>();
  for (const message of messages) {
    const day = days.get(message.day);
    let anchor: Anchor;
    if (day) {
      const before = day.entries.findLast(e => e.minute <= message.minute);
      anchor = { after: before?.lastId ?? day.id };
    } else {
      const earlier = standing.findLast(([date]) => date < message.day);
      anchor = earlier
        ? { after: earlier[1].lastId }
        : standing.length > 0
          ? { before: standing[0][1].id }
          : null;
    }
    const key = JSON.stringify(anchor);
    let group = groups.get(key);
    if (!group) {
      group = { anchor, blocks: [] };
      groups.set(key, group);
    }
    if (!day && !headed.has(message.day)) {
      headed.add(message.day);
      group.blocks.push([
        'notesgraph:paragraph',
        {
          id: `wa-day-${hash(message.day)}`,
          type: 'h2',
          text: new Text(message.day),
        },
      ]);
    }
    group.blocks.push([
      'notesgraph:paragraph',
      {
        id: message.id,
        text: new Text(
          lineDeltas(message.minute, message.author, message.line)
        ),
      },
    ]);
  }
  return [...groups.values()];
}

function positionOf(store: Store, noteId: string, anchor: Anchor) {
  const id = anchor && ('after' in anchor ? anchor.after : anchor.before);
  const model = id ? store.getModelById(id) : null;
  const parent = model ? store.getParent(model) : null;
  if (!anchor || !model || !parent) {
    const note = store.getModelById(noteId);
    return { parent: noteId, index: note?.children.length ?? 0 };
  }
  const index = parent.children.findIndex(child => child.id === id);
  return { parent: parent.id, index: 'after' in anchor ? index + 1 : index };
}

const pause = () => new Promise(resolve => setTimeout(resolve, 0));

/** Add the groups in transactions of at most BATCH_SIZE blocks. */
async function writeGroups(store: Store, noteId: string, groups: Group[]) {
  const queue = groups.slice();
  while (queue.length > 0) {
    const batch: Group[] = [];
    let size = 0;
    while (queue.length > 0 && size < BATCH_SIZE) {
      const group = queue[0];
      const blocks = group.blocks.slice(0, BATCH_SIZE - size);
      batch.push({ anchor: group.anchor, blocks });
      size += blocks.length;
      if (blocks.length === group.blocks.length) {
        queue.shift();
      } else {
        queue[0] = {
          anchor: { after: blocks[blocks.length - 1][1].id },
          blocks: group.blocks.slice(blocks.length),
        };
      }
    }
    // The store sees what a transaction added only once it ends, so the
    // places are looked up first and filled from the last one back.
    const placed = batch
      .map(group => ({
        ...positionOf(store, noteId, group.anchor),
        // Another tab or device may have brought some of them meanwhile.
        blocks: group.blocks.filter(([, props]) => !store.hasBlock(props.id)),
      }))
      .sort((a, b) => b.index - a.index);
    store.transact(() => {
      for (const { parent, index, blocks } of placed) {
        blocks.forEach(([flavour, props], i) => {
          store.addBlock(flavour, props, parent, index + i);
        });
      }
    }, false);
    // `transact` logs an error instead of throwing it. The caller moves the
    // chat's cursor on once this returns, so say when nothing was written.
    if (
      batch.some(g => g.blocks.some(([, props]) => !store.hasBlock(props.id)))
    ) {
      throw new Error("Couldn't write the messages into the note.");
    }
    if (queue.length > 0) await pause();
  }
}

/** Blank the messages deleted in WhatsApp since they were written here. */
function blankDeleted(store: Store, { jid, deleted }: SyncedChat): number {
  let count = 0;
  for (const messageId of deleted) {
    const block = store.getModelById(syncedBlockId(jid, messageId));
    if (!block?.text) continue;
    const line = readLine(block);
    if (!line || line.text === DELETED_TEXT) continue;
    const { text } = block;
    store.transact(() => {
      text.clear();
      text.applyDelta(
        lineDeltas(line.time, line.author ?? 'Unknown', DELETED_TEXT)
      );
    }, false);
    count++;
  }
  return count;
}

/**
 * Bring `chat` into the note block `noteId`: add the messages it lacks, each
 * in its place in time, and blank the ones deleted since. None of it goes on
 * the undo stack, since it isn't the user's edit.
 */
export async function syncWhatsAppChat(
  store: Store,
  noteId: string,
  chat: SyncedChat
): Promise<SyncChatResult> {
  if (!store.getModelById(noteId)) throw new Error('The note block is missing');
  dropRepeatedChildren(store, noteId);

  const planned = new Map<string, PlannedMessage>();
  for (const message of chat.messages) {
    const line = plan(chat.jid, message);
    planned.set(line.id, line);
  }
  const unknown = [...planned.values()]
    .filter(message => !store.hasBlock(message.id))
    .sort((a, b) => a.at - b.at);

  const days = indexNote(store, noteId);
  const imported = [...days.values()].flatMap(day =>
    day.entries.filter(entry => !entry.synced)
  );
  const known = pairUp(unknown, imported, (message, entry) =>
    sameText(message.text, entry.text)
  );
  const added = unknown.filter(message => !known.has(message));

  if (added.length > 0) {
    dropEmptyParagraph(store, noteId, false);
    await writeGroups(store, noteId, place(added, days));
  }
  return {
    added: added.length,
    existing: planned.size - added.length,
    deleted: blankDeleted(store, chat),
  };
}
