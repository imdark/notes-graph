/**
 * Whether a research run's gap ledger accounts for its query log: every web
 * lookup that found nothing, failed or missed a source has a line in the
 * ledger, or was asked again and answered. VerifyGate asks this before it
 * lets the run stop.
 *
 * A line accounts for a lookup when it has the query as it was sent, or the
 * lookup's number in the log ("#3", "#3-#9"). Whether the reason given is a
 * good one is for the reader; that no gap goes unmentioned is checked here.
 */
import type { HookCallback, Options } from '@anthropic-ai/claude-agent-sdk';

import { isGap, type Lookup } from './query-log';

const NOTE_WRITES = new Set([
  'create_document',
  'update_document',
  'update_block',
  'append_to_section',
  'replace_text',
  'propose_note_edits',
]);

/** A heading or label that opens the ledger, not a passing mention of one. */
const LEDGER = /^[\s#*_>\d.]*(the )?gap ledger\b/im;
const MAX_SECTION_NAME = 80;
const MAX_LISTED = 15;

const plain = (text: string) =>
  text
    .replace(/[\\*_`"“”]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();

/** The log cuts a long query and ends it in "…". */
const asked = (lookup: Lookup) => plain(lookup.query.replace(/…$/, ''));

function stringsIn(value: unknown): string[] {
  if (typeof value === 'string') return [value];
  if (!value || typeof value !== 'object') return [];
  return Object.values(value).flatMap(stringsIn);
}

/** The ledger's part of some text, or null when it has none. */
function ledgerIn(strings: string[]): string | null {
  // A section named in one field, its text in another.
  const named = strings.some(s => {
    const name = s.trim();
    return (
      name.length <= MAX_SECTION_NAME &&
      !name.includes('\n') &&
      LEDGER.test(name)
    );
  });
  if (named) return strings.join('\n');
  const parts = strings.flatMap(s => {
    const at = LEDGER.exec(s);
    return at ? [s.slice(at.index)] : [];
  });
  return parts.length ? parts.join('\n') : null;
}

/** The log numbers a ledger names: "#3", "#3-9", "#3 - #9". */
function numbersIn(text: string, last: number): Set<number> {
  const found = new Set<number>();
  for (const [, from, to] of text.matchAll(
    /(?<![\w/&])#(\d+)(?:(?:[-–—]|\s*[-–—]\s*#)(\d+))?/g
  )) {
    const end = Math.min(Number(to ?? from), last);
    for (let n = Number(from); n <= end; n++) found.add(n);
  }
  return found;
}

export class GapCheck {
  /** The ledger as written into notes so far, and later edits to it. */
  private readonly written: string[];

  constructor(
    private readonly lookups: readonly Lookup[],
    /** What was written before the run was suspended. */
    before: string[] = []
  ) {
    this.written = [...before];
  }

  state(): string[] {
    return [...this.written];
  }

  hooks(): Options['hooks'] {
    const record: HookCallback = async input => {
      if (input.hook_event_name !== 'PostToolUse') return {};
      const tool = /^mcp__notesgraph__(\w+)$/.exec(input.tool_name)?.[1];
      if (!tool || !NOTE_WRITES.has(tool)) return {};
      const strings = stringsIn(input.tool_input);
      const ledger = ledgerIn(strings);
      if (ledger !== null) this.written.push(ledger);
      // An edit of one line of the ledger doesn't repeat its heading.
      else if (this.written.length) this.written.push(strings.join('\n'));
      return {};
    };
    return { PostToolUse: [{ hooks: [record] }] };
  }

  /** Lookups nothing accounts for, given the run's final answer. */
  open(answer: string): Array<{ n: number; lookup: Lookup }> {
    const text = [...this.written, ledgerIn([answer]) ?? ''].join('\n');
    const numbers = numbersIn(text.replaceAll('\\', ''), this.lookups.length);
    const ledger = plain(text);
    return this.lookups
      .map((lookup, i) => ({ n: i + 1, lookup }))
      .filter(({ n, lookup }) => {
        // A search of the person's own notes is housekeeping, not a source.
        if (!isGap(lookup) || lookup.source.startsWith('notes:')) return false;
        if (numbers.has(n)) return false;
        const query = asked(lookup);
        if (query && ledger.includes(query)) return false;
        return !this.lookups
          .slice(n)
          .some(
            later =>
              later.kind === lookup.kind &&
              asked(later) === query &&
              !isGap(later)
          );
      });
  }

  /** What is missing from the ledger, worded for the model; null when nothing. */
  problem(answer: string): string | null {
    const open = this.open(answer);
    if (!open.length) return null;
    const listed = open
      .slice(0, MAX_LISTED)
      .map(({ n, lookup }) => `#${n} ${lookup.source}: ${lookup.query}`)
      .join('; ');
    const more =
      open.length > MAX_LISTED ? `; and ${open.length - MAX_LISTED} more` : '';
    return (
      `${open.length} of the query log's empty, failed or incomplete lookups ` +
      `${open.length === 1 ? 'has' : 'have'} no line in the gap ledger (${listed}${more})`
    );
  }
}
