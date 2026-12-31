import type { BlockModel, Store } from '@blocksuite/notesgraph/store';

/**
 * What a "WhatsApp: <chat>" note already holds, read back from its blocks, so
 * the two ways in (an imported export, and the sync from WhatsApp for Mac)
 * can tell each other's messages. An export has no message ids, so across the
 * two a message is known by its minute, its text and, where it helps, its
 * author.
 */

export interface NoteEntry {
  id: string;
  /** The message's last block: its files and captions follow its line. */
  lastId: string;
  /** From the heading above it, YYYY-MM-DD. */
  day: string;
  /** HH:MM, 24h. */
  minute: string;
  author: string | null;
  text: string;
  media: boolean;
  /** Written by the sync (its id holds WhatsApp's own message id). */
  synced: boolean;
}

export interface NoteDay {
  /** The heading's block. */
  id: string;
  /** The last block of the chat under it. */
  lastId: string;
  entries: NoteEntry[];
}

const ENTRY_ID_RE = /^wa-(m-)?[0-9a-f]{16}$/;
const PART_ID_RE = /^wa-[0-9a-f]{16}-\d+(?:-missing)?$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^(\d{1,2}):(\d{2})(?::\d{2})?(?: ([AP])M)? /;
const MEDIA_LINE_RE =
  /^(?:Photo|Video|Voice message|Contact|Location|Document|GIF|Sticker)(?::|$)/;
const OMITTED_RE =
  /^(?:<Media omitted>|(?:image|video|audio|sticker|GIF|document|Contact card) omitted|(?:live )?location(?: shared)?: ?https?:\S+)/i;

/** Whether a line only says that a photo, a file or the like was sent. */
export const isMediaText = (text: string) =>
  MEDIA_LINE_RE.test(text) || OMITTED_RE.test(text);

/** "9:41 PM" → "21:41"; null when the line doesn't start with a time. */
export function minuteOf(line: string): string | null {
  const m = TIME_RE.exec(line);
  if (!m) return null;
  let hour = Number(m[1]);
  if (m[3]) hour = (hour % 12) + (m[3] === 'P' ? 12 : 0);
  return `${String(hour).padStart(2, '0')}:${m[2]}`;
}

/** Split a message's line into what the time, the bold author and the text say. */
export function readLine(block: BlockModel) {
  const deltas = block.text?.toDelta() ?? [];
  const line = deltas.map(d => d.insert).join('');
  const time = TIME_RE.exec(line)?.[0];
  if (!time) return null;
  let author = '';
  let at = 0;
  for (const { insert = '', attributes } of deltas) {
    const end = at + insert.length;
    if (end > time.length) {
      if (!(attributes as { bold?: boolean } | undefined)?.bold) break;
      author += insert.slice(Math.max(0, time.length - at));
    }
    at = end;
  }
  return {
    time: time.trimEnd(),
    minute: minuteOf(line) as string,
    author: author || null,
    text: line.slice(time.length + author.length).replace(/^: ?/, ''),
  };
}

/** The days and messages in the note, in the order they stand. */
export function indexNote(store: Store, noteId: string): Map<string, NoteDay> {
  const days = new Map<string, NoteDay>();
  let date = '';
  const visit = (block: BlockModel) => {
    const day = days.get(date);
    if (ENTRY_ID_RE.test(block.id)) {
      const line = readLine(block);
      if (day) {
        day.lastId = block.id;
        if (line) {
          day.entries.push({
            id: block.id,
            lastId: block.id,
            day: date,
            minute: line.minute,
            author: line.author,
            text: line.text,
            media: isMediaText(line.text),
            synced: block.id.startsWith('wa-m-'),
          });
        }
      }
    } else if (PART_ID_RE.test(block.id)) {
      if (day) day.lastId = block.id;
      const entry = day?.entries.at(-1);
      if (entry) {
        entry.lastId = block.id;
        // A text part is a caption; it follows a file or its placeholder.
        entry.media = true;
      }
    } else if ((block.props as { type?: string }).type === 'h2') {
      const text = block.text?.toString() ?? '';
      if (DATE_RE.test(text)) {
        date = text;
        if (!days.has(date)) {
          days.set(date, { id: block.id, lastId: block.id, entries: [] });
        }
      }
    }
    block.children.forEach(visit);
  };
  store.getModelById(noteId)?.children.forEach(visit);
  return days;
}

/** What of a message is compared: when, who, and the text or that it is a file. */
export interface MatchKey {
  day: string;
  minute: string;
  author: string | null;
  text: string;
  media: boolean;
}

const DELETED_RE =
  /^(?:Deleted message|This message was deleted|You deleted this message)\.?$/i;

const normal = (text: string) => {
  const flat = text
    .replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, '')
    .replace(/<This message was edited>/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
  return DELETED_RE.test(flat) ? 'Deleted message' : flat;
};

/**
 * Whether two texts are the same message's. WhatsApp's database writes a
 * mention as the person's number and an export as their name, so each
 * "@123456789" in `raw` stands for anything after an @.
 */
export function sameText(raw: string, other: string): boolean {
  const a = normal(raw);
  const b = normal(other);
  if (a === b) return true;
  const pieces = a.split(/(?<=@)\d{6,}/);
  if (pieces.length < 2) return false;
  const last = pieces.pop() as string;
  if (!b.startsWith(pieces[0])) return false;
  let at = pieces[0].length;
  for (const piece of pieces.slice(1)) {
    const next = b.indexOf(piece, at + 1);
    if (next < 0) return false;
    at = next + piece.length;
  }
  return b.endsWith(last) && b.length - last.length > at;
}

/**
 * Pair messages with note entries, each entry at most once. The same author
 * goes first; then any, since your own messages carry your name in an export
 * and "You" on the Mac, and a contact can be renamed.
 */
export function pairUp<T extends MatchKey>(
  messages: readonly T[],
  entries: readonly NoteEntry[],
  same: (message: T, entry: NoteEntry) => boolean
): Map<T, NoteEntry> {
  const free = new Map<string, NoteEntry[]>();
  for (const entry of entries) {
    if (entry.author === null) continue;
    const key = `${entry.day} ${entry.minute}`;
    const list = free.get(key);
    if (list) list.push(entry);
    else free.set(key, [entry]);
  }
  const pairs = new Map<T, NoteEntry>();
  for (const anyAuthor of [false, true]) {
    for (const message of messages) {
      if (pairs.has(message) || message.author === null) continue;
      const list = free.get(`${message.day} ${message.minute}`);
      const i =
        list?.findIndex(
          entry =>
            (anyAuthor || entry.author === message.author) &&
            (message.media || entry.media
              ? message.media && entry.media
              : same(message, entry))
        ) ?? -1;
      if (!list || i < 0) continue;
      pairs.set(message, list[i]);
      list.splice(i, 1);
    }
  }
  return pairs;
}
