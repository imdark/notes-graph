/**
 * A page-change ("diff") check: the page's text, line by line, compared with
 * the text the last check kept. Pure, so the rules are tested directly (see
 * __tests__/page-diff.spec.ts). Only text is compared: an image or a style
 * that changes is not a change.
 */

import type { ExtractSpec } from './extract';

/** What a diff monitor keeps between runs (the monitor's `baseline` column). */
export interface PageBaseline {
  /** What the text was read for (baselineKey); when it differs, start over. */
  key: string;
  text: string;
  /** ISO time it was read. */
  at: string;
}

export type PageDiff =
  | { kind: 'same' }
  | {
      kind: 'changed';
      /** Unified diff, three lines of context. */
      diff: string;
      added: string[];
      removed: string[];
    }
  /** Too big to compare or show; the new text becomes the baseline. */
  | { kind: 'too-large'; reason: string };

/** Longest page text kept as a baseline. */
export const MAX_BASELINE_CHARS = 256_000;
/** Most changed lines compared; past this a diff is no use to read. */
export const MAX_EDITS = 1000;
/** Longest diff kept with a reading or shown to the model. */
export const MAX_DIFF_BYTES = 24 * 1024;
/** Longest a comparison may take. */
const MAX_DIFF_MS = 1000;
const CONTEXT_LINES = 3;

/**
 * Changing the URL or the instructions starts a new baseline: a change found
 * against text read for something else would mean nothing.
 */
export const baselineKey = (spec: { url?: string; extract?: ExtractSpec }) =>
  JSON.stringify([
    (spec.url ?? '').trim(),
    (spec.extract?.instructions ?? '').trim(),
  ]);

const BLOCK_TAGS =
  'address|article|aside|blockquote|br|dd|details|dialog|div|dl|dt|fieldset|figcaption|figure|footer|form|h[1-6]|header|hr|li|main|nav|ol|p|pre|section|summary|table|tbody|td|tfoot|th|thead|title|tr|ul';

const ENTITIES: Record<string, string> = {
  nbsp: ' ',
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  dollar: '$',
};

const decodeEntities = (text: string) =>
  text.replace(/&(#x[\da-f]+|#\d+|[a-z]+);/gi, (whole, name: string) => {
    if (name[0] === '#') {
      const code =
        name[1] === 'x' || name[1] === 'X'
          ? Number.parseInt(name.slice(2), 16)
          : Number.parseInt(name.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code < 0x110000
        ? String.fromCodePoint(code)
        : whole;
    }
    return ENTITIES[name.toLowerCase()] ?? whole;
  });

/**
 * A page's visible text with one line per block (paragraph, heading, list
 * item, table row), so a diff says which part changed. Unlike htmlToText,
 * which runs the whole page into one line for finding a value.
 *
 * TODO: use Readability's main text once read_url / extractArchive lands, so
 * nav and footers stop counting as the page.
 */
export function pageText(body: string): string {
  const html = /<\/?[a-z][a-z0-9-]*[\s>/]/i.test(body);
  const raw = html
    ? decodeEntities(
        body
          .replace(/<!--[\s\S]*?-->/g, ' ')
          .replace(
            /<(script|style|noscript|template|svg|head)\b[\s\S]*?<\/\1>/gi,
            ' '
          )
          .replace(new RegExp(`</?(?:${BLOCK_TAGS})\\b[^>]*>`, 'gi'), '\n')
          .replace(/<[^>]+>/g, ' ')
      )
    : body;
  const lines = raw
    .split(/\r?\n|\r/)
    .map(line => line.replace(/\s+/g, ' ').trim())
    .filter(Boolean);
  let text = '';
  for (const line of lines) {
    if (text.length + line.length + 1 > MAX_BASELINE_CHARS) break;
    text += (text ? '\n' : '') + line;
  }
  return text;
}

type Edit = { op: ' ' | '-' | '+'; line: string; a: number; b: number };

/**
 * Myers' shortest edit script over line ids, or null past `maxEdits` edits
 * or the time limit.
 */
function editScript(a: number[], b: number[], maxEdits: number) {
  const n = a.length;
  const m = b.length;
  const max = Math.min(n + m, maxEdits);
  const offset = max + 1;
  const v = new Int32Array(2 * max + 3);
  const trace: Int32Array[] = [];
  const started = Date.now();
  for (let d = 0; d <= max; d++) {
    if (Date.now() - started > MAX_DIFF_MS) return null;
    for (let k = -d; k <= d; k += 2) {
      let x =
        k === -d || (k !== d && v[offset + k - 1] < v[offset + k + 1])
          ? v[offset + k + 1]
          : v[offset + k - 1] + 1;
      let y = x - k;
      while (x < n && y < m && a[x] === b[y]) {
        x++;
        y++;
      }
      v[offset + k] = x;
      if (x >= n && y >= m) {
        trace.push(v.slice(offset - d, offset + d + 1));
        return backtrack(trace, n, m);
      }
    }
    trace.push(v.slice(offset - d, offset + d + 1));
  }
  return null;
}

/** The moves, oldest first: ' ' keep, '-' drop a[i], '+' add b[j]. */
function backtrack(trace: Int32Array[], n: number, m: number) {
  const moves: { op: Edit['op']; a: number; b: number }[] = [];
  let x = n;
  let y = m;
  for (let d = trace.length - 1; d > 0; d--) {
    const prev = trace[d - 1];
    // prev holds k in [-(d-1), d-1] at index k + d - 1.
    const at = (k: number) => prev[k + d - 1];
    const k = x - y;
    const down = k === -d || (k !== d && at(k - 1) < at(k + 1));
    const prevK = down ? k + 1 : k - 1;
    const prevX = at(prevK);
    const prevY = prevX - prevK;
    while (x > (down ? prevX : prevX + 1) && y > (down ? prevY + 1 : prevY)) {
      moves.push({ op: ' ', a: --x, b: --y });
    }
    if (down) moves.push({ op: '+', a: x, b: --y });
    else moves.push({ op: '-', a: --x, b: y });
  }
  while (x > 0 && y > 0) moves.push({ op: ' ', a: --x, b: --y });
  return moves.reverse();
}

/** Hunks with context, as `diff -u` prints them, without the file header. */
function unified(edits: Edit[]): string {
  const changed = edits
    .map((edit, i) => (edit.op === ' ' ? -1 : i))
    .filter(i => i >= 0);
  const out: string[] = [];
  let i = 0;
  while (i < changed.length) {
    const start = Math.max(0, changed[i] - CONTEXT_LINES);
    let end = changed[i];
    while (
      i + 1 < changed.length &&
      changed[i + 1] - end <= 2 * CONTEXT_LINES + 1
    ) {
      end = changed[++i];
    }
    end = Math.min(edits.length - 1, end + CONTEXT_LINES);
    const hunk = edits.slice(start, end + 1);
    const oldCount = hunk.filter(e => e.op !== '+').length;
    const newCount = hunk.filter(e => e.op !== '-').length;
    const first = edits[start];
    out.push(
      `@@ -${first.a + (oldCount ? 1 : 0)},${oldCount} +${first.b + (newCount ? 1 : 0)},${newCount} @@`,
      ...hunk.map(e => `${e.op}${e.line}`)
    );
    i++;
  }
  return out.join('\n');
}

/** How `after` differs from `before`, both from pageText. */
export function diffPages(before: string, after: string): PageDiff {
  if (before === after) return { kind: 'same' };
  const a = before ? before.split('\n') : [];
  const b = after ? after.split('\n') : [];
  const ids = new Map<string, number>();
  const id = (line: string) => {
    let found = ids.get(line);
    if (found === undefined) ids.set(line, (found = ids.size));
    return found;
  };
  const moves = editScript(a.map(id), b.map(id), MAX_EDITS);
  if (!moves) {
    return {
      kind: 'too-large',
      reason: `more than ${MAX_EDITS} lines changed`,
    };
  }
  const edits: Edit[] = moves.map(move => ({
    ...move,
    line: move.op === '+' ? b[move.b] : a[move.a],
  }));
  const added = edits.filter(e => e.op === '+').map(e => e.line);
  const removed = edits.filter(e => e.op === '-').map(e => e.line);
  // Lines that only moved around, or whitespace only: nothing to report.
  if (!added.length && !removed.length) return { kind: 'same' };
  const diff = unified(edits);
  if (Buffer.byteLength(diff) > MAX_DIFF_BYTES) {
    return {
      kind: 'too-large',
      reason: `the diff is over ${MAX_DIFF_BYTES / 1024} KiB`,
    };
  }
  return { kind: 'changed', diff, added, removed };
}
