import type { NotesGraphTextAttributes } from '@blocksuite/notesgraph/shared/types';
import { readImageSize } from '@blocksuite/notesgraph/shared/utils';
import {
  type DeltaInsert,
  type Store,
  Text,
} from '@blocksuite/notesgraph/store';

import {
  indexNote,
  isMediaText,
  type MatchKey,
  minuteOf,
  type NoteEntry,
  pairUp,
  sameText,
} from './note-index';
import type { WhatsAppChat, WhatsAppMessage, WhatsAppPart } from './parse';

/**
 * Writes a parsed chat into a note: a heading per day, a paragraph per
 * message, and each attachment where its marker was.
 *
 * Every block's id comes from what it holds (the day as written; the
 * message's time, sender and text), so importing a later export of the same
 * chat finds the messages already there and only adds the new ones, after
 * the message before them. A message the sync from WhatsApp for Mac wrote
 * first (sync.ts) is found by its minute and text, and keeps its line.
 */

export interface WriteChatOptions {
  readSize?: (image: Blob) => Promise<{ width: number; height: number }>;
}

export interface WriteChatResult {
  /** Messages that got at least one new block. */
  added: number;
  /** Messages that were already in the note. */
  existing: number;
}

type PlannedBlock =
  | { kind: 'message'; id: string; message: WhatsAppMessage; lead?: string }
  | { kind: 'text'; id: string; text: string }
  | { kind: 'attachment'; id: string; fileName: string; placeholderId: string }
  // a marker whose file the export didn't include
  | { kind: 'missing'; id: string; realId: string; fileName: string };

export type NewBlock = [
  flavour: string,
  props: Record<string, unknown> & { id: string },
];

export const BATCH_SIZE = 500;

interface PlannedDay {
  id: string;
  date: string;
  messages: PlannedBlock[][];
}

/** 64 bits of a string hash (cyrb53's mixing, keeping both halves). */
export function hash(str: string): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507);
  h1 ^= Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507);
  h2 ^= Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  const hex = (n: number) => (n >>> 0).toString(16).padStart(8, '0');
  return hex(h2) + hex(h1);
}

// An export made without media writes "<Media omitted>" (Android) or
// "image omitted" (iOS) where one made with media names the file. Both key
// the same, so a later import with media adds the files to those messages
// rather than repeating them.
const OMITTED_RE =
  /<Media omitted>|^(?:image|video|audio|sticker|GIF|document|Contact card) omitted$/gim;

function messageKey(message: WhatsAppMessage) {
  const content = message.parts
    .map(part =>
      part.type === 'text'
        ? part.text.replace(OMITTED_RE, '<media>')
        : '<media>'
    )
    .join('\n');
  return `${message.stamp}\n${message.author ?? ''}\n${content}`;
}

function planMessage(
  id: string,
  message: WhatsAppMessage,
  media: ReadonlyMap<string, Blob>
): PlannedBlock[] {
  const [first, ...others] = message.parts;
  const lead = first?.type === 'text' ? first.text : undefined;
  const rest: WhatsAppPart[] = lead === undefined ? message.parts : others;
  return [
    { kind: 'message', id, message, lead },
    ...rest.map((part, i): PlannedBlock => {
      const partId = `${id}-${i + 1}`;
      if (part.type === 'text') {
        return { kind: 'text', id: partId, text: part.text };
      }
      if (media.has(part.fileName)) {
        return {
          kind: 'attachment',
          id: partId,
          fileName: part.fileName,
          placeholderId: `${partId}-missing`,
        };
      }
      return {
        kind: 'missing',
        id: `${partId}-missing`,
        realId: partId,
        fileName: part.fileName,
      };
    }),
  ];
}

export function planChat(
  chat: WhatsAppChat,
  media: ReadonlyMap<string, Blob>
): PlannedDay[] {
  const days: PlannedDay[] = [];
  // The same text from the same sender in the same minute is told apart by
  // its place among those repeats, which stays put from export to export.
  const seen = new Map<string, number>();
  for (const message of chat.messages) {
    let day = days.at(-1);
    if (day?.date !== message.date) {
      day = {
        id: `wa-day-${hash(message.rawDate)}`,
        date: message.date,
        messages: [],
      };
      days.push(day);
    }
    const key = messageKey(message);
    const repeat = seen.get(key) ?? 0;
    seen.set(key, repeat + 1);
    const id = `wa-${hash(`${key}\n${repeat}`)}`;
    day.messages.push(planMessage(id, message, media));
  }
  return days;
}

const URL_RE = /https?:\/\/[^\s<>"']+/g;

function linked(
  text: string,
  attributes?: NotesGraphTextAttributes
): DeltaInsert<NotesGraphTextAttributes>[] {
  const out: DeltaInsert<NotesGraphTextAttributes>[] = [];
  let last = 0;
  for (const match of text.matchAll(URL_RE)) {
    const index = match.index ?? 0;
    if (index > last) out.push({ insert: text.slice(last, index), attributes });
    out.push({
      insert: match[0],
      attributes: { ...attributes, link: match[0] },
    });
    last = index + match[0].length;
  }
  if (last < text.length) out.push({ insert: text.slice(last), attributes });
  return out;
}

function messageText(message: WhatsAppMessage, lead: string | undefined) {
  return new Text(lineDeltas(message.time, message.author, lead));
}

/** A message's line: its time, its author in bold, and what it says. */
export function lineDeltas(
  time: string,
  author: string | null,
  lead: string | undefined
) {
  const deltas: DeltaInsert<NotesGraphTextAttributes>[] = [
    { insert: `${time} ` },
  ];
  if (author === null) {
    deltas.push(...linked(lead ?? '', { italic: true }));
  } else {
    deltas.push({ insert: author, attributes: { bold: true } });
    deltas.push({ insert: lead === undefined ? ':' : ': ' });
    if (lead !== undefined) deltas.push(...linked(lead));
  }
  return deltas;
}

/** A new doc starts with one empty paragraph; the chat replaces it. */
export function dropEmptyParagraph(
  store: Store,
  noteId: string,
  undoable = true
) {
  const [only, ...more] = store.getModelById(noteId)?.children ?? [];
  if (
    only &&
    more.length === 0 &&
    only.flavour === 'notesgraph:paragraph' &&
    !only.text?.length
  ) {
    store.transact(() => store.deleteBlock(only), undoable);
  }
}

/**
 * Point the plan at what the sync from WhatsApp for Mac already wrote: a day
 * under its heading, and a message at its line, to which the export adds only
 * the files.
 */
function reuseSynced(store: Store, noteId: string, days: PlannedDay[]) {
  const index = indexNote(store, noteId);
  const synced: NoteEntry[] = [...index.values()].flatMap(day =>
    day.entries.filter(entry => entry.synced)
  );
  const unknown: Array<MatchKey & { blocks: PlannedBlock[] }> = [];
  for (const day of days) {
    if (!store.hasBlock(day.id)) day.id = index.get(day.date)?.id ?? day.id;
    if (synced.length === 0) continue;
    for (const blocks of day.messages) {
      const [first] = blocks;
      if (first.kind !== 'message' || store.hasBlock(first.id)) continue;
      const { message, lead = '' } = first;
      unknown.push({
        day: day.date,
        minute: minuteOf(`${message.time} `) ?? '',
        author: message.author,
        text: lead,
        media:
          message.parts.some(part => part.type === 'attachment') ||
          isMediaText(lead),
        blocks,
      });
    }
  }
  const pairs = pairUp(unknown, synced, (message, entry) =>
    sameText(entry.text, message.text)
  );
  for (const [{ blocks }, entry] of pairs) {
    blocks.splice(
      0,
      blocks.length,
      { ...blocks[0], id: entry.id },
      ...blocks.filter(block => block.kind === 'attachment')
    );
  }
}

interface StoredFile {
  sourceId: string;
  name: string;
  type: string;
  size: number;
  width?: number;
  height?: number;
}

async function storeFile(
  store: Store,
  name: string,
  blob: Blob,
  readSize: NonNullable<WriteChatOptions['readSize']>
): Promise<StoredFile> {
  const sourceId = await store.blobSync.set(blob);
  const file: StoredFile = { sourceId, name, type: blob.type, size: blob.size };
  if (blob.type.startsWith('image/')) {
    try {
      Object.assign(file, await readSize(blob));
    } catch {
      // shown at its natural size instead
    }
  }
  return file;
}

function blockFor(
  block: PlannedBlock,
  files: ReadonlyMap<string, StoredFile>
): NewBlock {
  switch (block.kind) {
    case 'message':
      return [
        'notesgraph:paragraph',
        { id: block.id, text: messageText(block.message, block.lead) },
      ];
    case 'text':
      return [
        'notesgraph:paragraph',
        { id: block.id, text: new Text(linked(block.text)) },
      ];
    case 'missing':
      return [
        'notesgraph:paragraph',
        {
          id: block.id,
          text: new Text([
            {
              insert: `${block.fileName} (not in this export)`,
              attributes: { italic: true },
            },
          ]),
        },
      ];
    case 'attachment': {
      const file = files.get(block.fileName);
      if (!file) throw new Error(`${block.fileName} was not stored`);
      if (file.type.startsWith('image/')) {
        return [
          'notesgraph:image',
          {
            id: block.id,
            sourceId: file.sourceId,
            size: file.size,
            width: file.width,
            height: file.height,
          },
        ];
      }
      return [
        'notesgraph:attachment',
        {
          id: block.id,
          name: file.name,
          size: file.size,
          type: file.type,
          sourceId: file.sourceId,
          embed:
            file.type.startsWith('video/') || file.type.startsWith('audio/'),
        },
      ];
    }
  }
}

/**
 * Write `chat` into the note block `noteId`, adding only what isn't there
 * yet. `media` maps an attachment's file name to its contents.
 */
export async function writeWhatsAppChat(
  store: Store,
  noteId: string,
  chat: WhatsAppChat,
  media: ReadonlyMap<string, Blob>,
  { readSize = readImageSize }: WriteChatOptions = {}
): Promise<WriteChatResult> {
  const days = planChat(chat, media);
  reuseSynced(store, noteId, days);

  // Store only the files of messages that are new.
  const files = new Map<string, StoredFile>();
  for (const day of days) {
    for (const blocks of day.messages) {
      for (const block of blocks) {
        if (block.kind !== 'attachment' || store.hasBlock(block.id)) continue;
        if (files.has(block.fileName)) continue;
        const blob = media.get(block.fileName);
        if (!blob) continue;
        files.set(
          block.fileName,
          await storeFile(store, block.fileName, blob, readSize)
        );
      }
    }
  }

  const note = store.getModelById(noteId);
  if (!note) throw new Error('The note block is missing');

  dropEmptyParagraph(store, noteId);

  // `cursor` is the last block placed or found, in chat order; new blocks go
  // right after it.
  let cursor: string | null = null;
  // New blocks wait in a batch, added in one transaction, so a long chat is
  // stored and synced as a few updates rather than one per line. Until a
  // transaction ends the store doesn't see what it added, so `written`
  // answers for those blocks, and a batch is flushed before the next
  // position is looked up.
  let batch: {
    parent: string;
    index: number;
    blocks: NewBlock[];
  } | null = null;
  const written = new Set<string>();
  const has = (id: string) => written.has(id) || store.hasBlock(id);

  const anchorAfter = (id: string | null) => {
    if (!id) return { parent: noteId, index: 0 };
    const model = store.getModelById(id);
    const parent = model ? store.getParent(model) : null;
    if (!parent) return { parent: noteId, index: note.children.length };
    const { children } = parent;
    const index =
      children.at(-1)?.id === id
        ? children.length
        : children.findIndex(child => child.id === id) + 1;
    return { parent: parent.id, index };
  };
  const flush = () => {
    if (!batch) return;
    const { parent, index, blocks } = batch;
    batch = null;
    store.transact(() => {
      blocks.forEach(([flavour, props], i) => {
        store.addBlock(flavour, props, parent, index + i);
      });
    });
  };
  const found = (id: string) => {
    flush();
    cursor = id;
  };
  const add = (...[flavour, props]: NewBlock) => {
    batch ??= { ...anchorAfter(cursor), blocks: [] };
    batch.blocks.push([flavour, props]);
    cursor = props.id;
    written.add(cursor);
  };
  const pending = () => batch?.blocks.length ?? 0;

  let added = 0;
  let existing = 0;
  // A day the file comes back to (the phone's clock was set back) goes on
  // where the file is, not under its heading further up.
  const visited = new Set<string>();
  for (const day of days) {
    // Once a block of the day is in the note, the day has its place.
    let placed = has(day.id);
    if (placed && !visited.has(day.id)) found(day.id);
    visited.add(day.id);
    for (const blocks of day.messages) {
      let isNew = false;
      for (const block of blocks) {
        if (has(block.id)) {
          found(block.id);
          placed = true;
          continue;
        }
        if (block.kind === 'missing' && has(block.realId)) {
          continue;
        }
        if (!placed) {
          add('notesgraph:paragraph', {
            id: day.id,
            type: 'h2',
            text: new Text(day.date),
          });
          placed = true;
        }
        const placeholder =
          block.kind === 'attachment' &&
          store.getModelById(block.placeholderId);
        if (placeholder) found(placeholder.id);
        add(...blockFor(block, files));
        if (placeholder) {
          // the file goes where its placeholder was
          flush();
          store.deleteBlock(placeholder);
        }
        isNew = true;
      }
      if (isNew) added++;
      else existing++;
      // Writing thousands of lines takes seconds; let the page paint and
      // take input between batches.
      if (pending() >= BATCH_SIZE) {
        flush();
        await new Promise(resolve => setTimeout(resolve, 0));
      }
    }
  }
  flush();

  return { added, existing };
}
