/**
 * A note's timeline as plain data: its own dated facts, the values they had
 * before, and what the notes linking to it say, oldest first. No I/O, so it
 * is tested on strings; timeline.tsx reads the note and the index.
 *
 * A fact carries its date in words, "(as of 2026-10-02)", the way agents
 * write Agent memory notes. A value it had before is a line under it,
 * "earlier: Cosmo is 6 (as of 2025-09-01)". The server writes and reads the
 * same format in plugins/registry/agent-memory-facts.ts; keep them in step.
 */
import dayjs from 'dayjs';

export interface TimelineLine {
  docId: string;
  /** The block a click on the line opens. */
  blockId: string;
  mode: 'page' | 'edgeless';
  text: string;
  /** The "earlier: …" lines under it. */
  earlier: { blockId: string; text: string }[];
}

export interface TimelineMention extends TimelineLine {
  /** The day of the linking note, when it is a journal. */
  journalDate?: string;
  /** When the line was written (ISO), when its block records it. */
  writtenAt?: string;
  /** When the linking note was created, in ms. */
  noteCreatedAt?: number;
}

/**
 * Where an entry's date comes from: the line says it, the journal it is in,
 * when the line was written, or (the least exact) when its note was created.
 */
export type DateSource = 'stated' | 'journal' | 'written' | 'note';

export interface TimelineEntry {
  key: string;
  kind: 'fact' | 'earlier' | 'mention';
  /** YYYY-MM-DD. */
  date: string;
  dateSource: DateSource;
  /** An earlier value with no date of its own: `date` is when it had changed. */
  before?: boolean;
  /** Empty for a line that is only a link to the note. */
  text: string;
  /** For an earlier value, the value that stands now. */
  current?: string;
  /** How many times a fact was stated, when more than once. */
  seen?: number;
  docId: string;
  blockId: string;
  mode: 'page' | 'edgeless';
}

const AS_OF_SUFFIX =
  /\s*\(as of (\d{4}-\d{2}-\d{2})(?:,\s*(?:said|inferred))?(?:,\s*seen (\d+) times?)?\)\s*\.?\s*$/i;
const AS_OF_ANYWHERE = /\bas of (\d{4}-\d{2}-\d{2})\b/gi;
const EARLIER = /^earlier:\s*/i;
/** The stamp an agent's edit leaves at the end of a note. */
const STAMP = /^Edited via MCP by /;

function isDay(value: string): boolean {
  const day = dayjs(value);
  return day.isValid() && day.format('YYYY-MM-DD') === value;
}

/** A line's stated date, taken off its text when it ends the line. */
export function statedDate(
  raw: string
): { text: string; date: string; seen?: number } | null {
  const suffix = AS_OF_SUFFIX.exec(raw);
  if (suffix && isDay(suffix[1])) {
    const seen = Number(suffix[2] ?? 1);
    return {
      text: raw.slice(0, suffix.index).trim(),
      date: suffix[1],
      ...(seen > 1 ? { seen } : {}),
    };
  }
  const date = [...raw.matchAll(AS_OF_ANYWHERE)]
    .map(match => match[1])
    .findLast(isDay);
  return date ? { text: raw.trim(), date } : null;
}

export function isEarlierLine(text: string): boolean {
  return EARLIER.test(text.trim());
}

function factEntries(line: TimelineLine): TimelineEntry[] {
  const fact = statedDate(line.text);
  if (!fact) return [];
  const at = { docId: line.docId, mode: line.mode };
  const earlier = line.earlier.map((value): TimelineEntry => {
    const raw = value.text.trim().replace(EARLIER, '');
    const stated = statedDate(raw);
    return {
      ...at,
      key: `${line.docId}:${value.blockId}`,
      kind: 'earlier',
      blockId: value.blockId,
      dateSource: 'stated',
      current: fact.text,
      ...(stated ?? { text: raw, date: fact.date, before: true }),
    };
  });
  return [
    ...earlier,
    {
      ...at,
      key: `${line.docId}:${line.blockId}`,
      kind: 'fact',
      blockId: line.blockId,
      dateSource: 'stated',
      ...fact,
    },
  ];
}

function mentionEntries(mention: TimelineMention): TimelineEntry[] {
  if (STAMP.test(mention.text)) return [];
  const facts = factEntries(mention);
  if (facts.length) return facts;
  // Outside a journal, a line that is only a link files the note (an index
  // does that); it says nothing that happened on a day.
  if (!mention.text && !mention.journalDate) return [];
  const day = (time: string | number | undefined) => {
    const value = time ? dayjs(time) : null;
    return value?.isValid() ? value.format('YYYY-MM-DD') : undefined;
  };
  const dates: [DateSource, string | undefined][] = [
    ['journal', mention.journalDate],
    ['written', day(mention.writtenAt)],
    ['note', day(mention.noteCreatedAt)],
  ];
  const found = dates.find(([, date]) => date);
  if (!found?.[1]) return [];
  return [
    {
      key: `${mention.docId}:${mention.blockId}`,
      kind: 'mention',
      date: found[1],
      dateSource: found[0],
      text: mention.text,
      docId: mention.docId,
      blockId: mention.blockId,
      mode: mention.mode,
    },
  ];
}

const KIND_ORDER = { earlier: 0, fact: 1, mention: 2 };

/** Oldest first. On one day: what was so before, what is, then mentions. */
export function buildTimeline(
  lines: TimelineLine[],
  mentions: TimelineMention[]
): TimelineEntry[] {
  return [...lines.flatMap(factEntries), ...mentions.flatMap(mentionEntries)]
    .map((entry, index) => ({ entry, index }))
    .sort(
      (a, b) =>
        a.entry.date.localeCompare(b.entry.date) ||
        Number(!!b.entry.before) - Number(!!a.entry.before) ||
        KIND_ORDER[a.entry.kind] - KIND_ORDER[b.entry.kind] ||
        a.index - b.index
    )
    .map(({ entry }) => entry);
}

/** The entries by day, in order. */
export function groupByDay(
  entries: TimelineEntry[]
): { date: string; entries: TimelineEntry[] }[] {
  const days: { date: string; entries: TimelineEntry[] }[] = [];
  for (const entry of entries) {
    const last = days.at(-1);
    if (last?.date === entry.date) last.entries.push(entry);
    else days.push({ date: entry.date, entries: [entry] });
  }
  return days;
}

const LINK = /\[([^\]]*)\](?:\[\])?\(([^)\s]*)\)/g;
const DOC_LINK = /\/workspace\/[^/]+\/([\w-]+)/;
const LINE_MARKER =
  /^\s*(?:(?:[-*+]|\d+[.)])\s+(?:\[[ xX-]\]\s+)?|#{1,6}\s+|>\s*)/;

const letters = (text: string) => text.replace(/[^\p{L}\p{N}]+/gu, '');

/**
 * What a linking block says, with the notes it links to named. The index
 * keeps a block's text with a blank for each link, and a markdown preview of
 * the block among its neighbours; the block's own lines there are those
 * whose letters are the text's. Empty when the block is only links.
 */
export function mentionText(
  content: string,
  preview: string,
  titleOf: (docId: string) => string | undefined
): string {
  const wanted = letters(content);
  if (!wanted) return '';
  const lines = preview
    .split('\n')
    .map(line => line.replace(LINE_MARKER, ''))
    .filter(line => line.trim());
  const keys = lines.map(line =>
    letters(
      line.replace(LINK, (_, label: string, url: string) =>
        DOC_LINK.test(url) ? '' : label
      )
    )
  );
  for (let start = 0; start < lines.length; start++) {
    // A neighbour that is only a link matches any text: never start on one.
    if (!keys[start]) continue;
    let key = '';
    for (let end = start; end < lines.length; end++) {
      key += keys[end];
      if (!wanted.startsWith(key)) break;
      if (key !== wanted) continue;
      const own = lines.slice(start, end + 1);
      // `search`, as `test` on a global pattern remembers where it stopped.
      if (!own.some(line => line.search(LINK) >= 0)) break;
      return own
        .join(' ')
        .replace(/(?<!\\)(?:\*+|`+|~~)/g, '')
        .replace(/\\([^\p{L}\p{N}\s])/gu, '$1')
        .replace(LINK, (_, label: string, url: string) => {
          const docId = DOC_LINK.exec(url)?.[1];
          return (docId && titleOf(docId)) || label;
        })
        .replace(/\s+/g, ' ')
        .trim();
    }
  }
  return content.replace(/\s+/g, ' ').trim();
}
