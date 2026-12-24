/**
 * WhatsApp "Export chat" text → messages.
 *
 * Android writes `31/12/25, 21:41 - Name: text`; iOS writes
 * `[31/12/25, 21:41:05] Name: text`, often behind U+200E marks. The order of
 * day and month follows the phone's locale and isn't written down, so it is
 * inferred from the dates in the file, the way whatsapp-chat-parser's
 * `daysFirst` does. A line that doesn't start with a timestamp continues the
 * message above it.
 */

// Direction marks and isolates WhatsApp puts around names, numbers and
// attachment lines, plus a byte-order mark at the start of the file.
const MARKS = '\\u200e\\u200f\\u202a-\\u202e\\u2066-\\u2069\\ufeff';
const MARKS_RE = new RegExp(`[${MARKS}]`, 'g');

const HEADER_RE = new RegExp(
  `^[${MARKS}]*(\\[)?` +
    // date: 31/12/25, 12/31/2025, 31.12.25, 2025-12-31, 31. 12. 25
    `(\\d{1,4})[./-] ?(\\d{1,2})[./-] ?(\\d{1,4})\\.?,?\\s` +
    // time: 21:41, 21:41:05, 9:41 PM, 9:41 p. m.
    `(\\d{1,2})[:.](\\d{2})(?:[:.](\\d{2}))?(?:\\s?([ap])\\.?\\s?m\\.?)?` +
    // iOS closes the bracket; Android puts a dash before the sender
    `(\\]\\s|\\s[-–]\\s)(.*)$`,
  'i'
);

export type WhatsAppPart =
  | { type: 'text'; text: string }
  | { type: 'attachment'; fileName: string; marker: string };

export interface WhatsAppMessage {
  /**
   * The date as written with the time in 24h form, e.g. `31/12/25 21:41`.
   * It doesn't depend on the inferred day/month order, so it stays the same
   * from one export of the chat to the next.
   */
  stamp: string;
  /** The date as written, e.g. `31/12/25`. */
  rawDate: string;
  /** ISO date, YYYY-MM-DD. */
  date: string;
  /** The time as written, e.g. `21:41` or `9:41 PM`. */
  time: string;
  /** null for a system line, e.g. "Messages and calls are end-to-end encrypted". */
  author: string | null;
  parts: WhatsAppPart[];
}

export interface WhatsAppChat {
  format: 'android' | 'ios';
  /** Whether dates were read day first (31/12) rather than month first (12/31). */
  daysFirst: boolean;
  messages: WhatsAppMessage[];
}

export interface ParseOptions {
  /** Force the date order instead of inferring it from the file. */
  daysFirst?: boolean;
  /**
   * Used when the file can't settle the order (every date has both numbers
   * at 12 or under, and they never change in a telling way). Defaults to the
   * order of the runtime's locale.
   */
  fallbackDaysFirst?: boolean;
  /**
   * File names in the export's zip. An attachment marker in another language
   * than English (`<anexado: …>`, `… (Datei angehängt)`) is recognised when it
   * names one of these.
   */
  mediaNames?: ReadonlySet<string>;
}

interface RawMessage {
  ios: boolean;
  nums: [number, number, number];
  rawDate: string;
  hour: number;
  minute: number;
  second?: number;
  time: string;
  author: string | null;
  lines: string[];
}

function stripMarks(s: string) {
  return s.replace(MARKS_RE, '');
}

function splitAuthor(rest: string): { author: string | null; text: string } {
  const match = /^(.+?):(?: |$)/.exec(rest);
  if (match) {
    const author = stripMarks(match[1]).trim();
    // A system line can hold ": " too (`Mom changed the subject to "a: b"`).
    // Names don't run long or carry quotes.
    if (author && author.length <= 80 && !/["“”]/.test(author)) {
      return { author, text: rest.slice(match[0].length) };
    }
  }
  return { author: null, text: rest };
}

function to24h(hour: number, ampm: string | undefined) {
  if (!ampm) return hour;
  const pm = ampm.toLowerCase() === 'p';
  if (hour === 12) return pm ? 12 : 0;
  return pm ? hour + 12 : hour;
}

function readHeader(line: string): RawMessage | null {
  const m = HEADER_RE.exec(line);
  if (!m) return null;
  const [, bracket, d1, d2, d3, hh, mm, ss, ampm, sep, rest] = m;
  const ios = !!bracket;
  // `[date] - x` or `date] x` are not WhatsApp lines.
  if (ios !== sep.startsWith(']')) return null;
  const hour = to24h(Number(hh), ampm);
  if (hour > 23 || Number(mm) > 59) return null;
  const { author, text } = splitAuthor(rest);
  const time = `${hh}:${mm}${ss ? `:${ss}` : ''}${ampm ? ` ${ampm.toUpperCase()}M` : ''}`;
  return {
    ios,
    nums: [Number(d1), Number(d2), Number(d3)],
    rawDate: `${d1}/${d2}/${d3}`,
    hour,
    minute: Number(mm),
    second: ss === undefined ? undefined : Number(ss),
    time,
    author,
    lines: [text],
  };
}

/** Whether the text starts like a WhatsApp chat export. */
export function looksLikeWhatsAppChat(text: string): boolean {
  const first = text
    .slice(0, 4096)
    .split(/\r?\n/)
    .find(line => stripMarks(line).trim());
  return !!first && readHeader(first) !== null;
}

function localeDaysFirst(): boolean {
  try {
    const parts = new Intl.DateTimeFormat(undefined, {
      day: 'numeric',
      month: 'numeric',
      year: 'numeric',
    }).formatToParts(new Date(2025, 11, 31));
    const first = parts.find(p => p.type === 'day' || p.type === 'month');
    return first?.type !== 'month';
  } catch {
    return true;
  }
}

/**
 * Whether `[a, b, year]` dates are day first. A number over 12 settles it.
 * Otherwise, in time order the month never goes down within a year while the
 * day does, at each month end. Failing that, the day is the number that
 * changes more often.
 */
export function inferDaysFirst(
  dates: Array<[number, number, number]>
): boolean | null {
  if (dates.some(([a]) => a > 12)) return true;
  if (dates.some(([, b]) => b > 12)) return false;
  let aChanges = 0;
  let bChanges = 0;
  for (let i = 1; i < dates.length; i++) {
    const [a0, b0, y0] = dates[i - 1];
    const [a1, b1, y1] = dates[i];
    if (y0 === y1) {
      if (a1 < a0) return true;
      if (b1 < b0) return false;
    }
    if (a1 !== a0) aChanges++;
    if (b1 !== b0) bChanges++;
  }
  if (aChanges !== bChanges) return aChanges > bChanges;
  return null;
}

function isoDate(
  [a, b, c]: [number, number, number],
  daysFirst: boolean
): string {
  let year: number;
  let month: number;
  let day: number;
  if (a > 31) {
    // year first: 2025-12-31
    [year, month, day] = [a, b, c];
  } else {
    year = c < 100 ? 2000 + c : c;
    [day, month] = daysFirst ? [a, b] : [b, a];
  }
  const pad = (n: number, w = 2) => String(n).padStart(w, '0');
  return `${pad(year, 4)}-${pad(month)}-${pad(day)}`;
}

const IOS_MARKER_RE = /<([^<>:\n]{1,40}):\s?([^<>\n]+?)>/g;
const ANDROID_MARKER_RE = /^(.+?\.[A-Za-z0-9]{1,5}) \(([^()\n]+)\)$/;

/**
 * Split a message's text into text and attachment parts, in the order they
 * were written. iOS writes `<attached: 00000042-PHOTO-….jpg>`; Android writes
 * `IMG-20251231-WA0001.jpg (file attached)` on a line of its own, with any
 * caption on the lines after it.
 */
export function splitAttachments(
  text: string,
  mediaNames?: ReadonlySet<string>
): WhatsAppPart[] {
  const parts: WhatsAppPart[] = [];
  const pushText = (s: string) => {
    const last = parts.at(-1);
    if (last?.type === 'text') last.text += `\n${s}`;
    else parts.push({ type: 'text', text: s });
  };
  const isMarker = (label: string, fileName: string, english: string) =>
    label.trim().toLowerCase() === english || !!mediaNames?.has(fileName);

  for (const rawLine of text.split('\n')) {
    const line = stripMarks(rawLine);
    const android = ANDROID_MARKER_RE.exec(line.trim());
    if (android && isMarker(android[2], android[1], 'file attached')) {
      parts.push({
        type: 'attachment',
        fileName: android[1],
        marker: line.trim(),
      });
      continue;
    }
    let last = 0;
    let found = false;
    for (const match of line.matchAll(IOS_MARKER_RE)) {
      const fileName = match[2].trim();
      if (!isMarker(match[1], fileName, 'attached')) continue;
      found = true;
      const before = line.slice(last, match.index).trim();
      if (before) pushText(before);
      parts.push({ type: 'attachment', fileName, marker: match[0] });
      last = (match.index ?? 0) + match[0].length;
    }
    if (found) {
      const after = line.slice(last).trim();
      if (after) pushText(after);
    } else {
      pushText(line);
    }
  }

  return parts
    .map(part =>
      part.type === 'text'
        ? { ...part, text: part.text.replace(/^(?:[ \t]*\n)+/, '').trimEnd() }
        : part
    )
    .filter(part => part.type !== 'text' || part.text.trim() !== '');
}

export function parseWhatsAppChat(
  text: string,
  options: ParseOptions = {}
): WhatsAppChat {
  const raw: RawMessage[] = [];
  for (const line of text.replace(/\r\n?/g, '\n').split('\n')) {
    const header = readHeader(line);
    if (header) {
      raw.push(header);
    } else if (raw.length) {
      raw[raw.length - 1].lines.push(line);
    }
    // Text before the first timestamp has no date to go under; WhatsApp
    // doesn't write any.
  }

  const daysFirst =
    options.daysFirst ??
    inferDaysFirst(raw.filter(m => m.nums[0] <= 31).map(m => m.nums)) ??
    options.fallbackDaysFirst ??
    localeDaysFirst();

  const pad = (n: number) => String(n).padStart(2, '0');
  const messages = raw.map((m): WhatsAppMessage => {
    const clock = `${pad(m.hour)}:${pad(m.minute)}${m.second === undefined ? '' : `:${pad(m.second)}`}`;
    return {
      stamp: `${m.rawDate} ${clock}`,
      rawDate: m.rawDate,
      date: isoDate(m.nums, daysFirst),
      time: m.time,
      author: m.author,
      parts: splitAttachments(m.lines.join('\n'), options.mediaNames),
    };
  });

  const iosCount = raw.filter(m => m.ios).length;
  return {
    format: iosCount * 2 > raw.length ? 'ios' : 'android',
    daysFirst,
    messages,
  };
}
