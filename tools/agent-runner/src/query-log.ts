/**
 * Every search and fetch a research run made: where it looked, for what, and
 * how much came back. The agent builds its gap ledger from this instead of
 * from memory, and the person gets it as a file on the run.
 *
 * Filled from hooks, which see helper agents' calls too. A count the result
 * doesn't give is "unknown", never guessed.
 */

import type { HookCallback, Options } from '@anthropic-ai/claude-agent-sdk';

import { type JobFiles, ownFiles } from './agent-user';
import { countFound } from './narrate';
import { MAX_ROUNDS } from './verify-gate';

export interface Lookup {
  kind: 'search' | 'fetch';
  /** Where it looked: "web", "notes", "omniseek: arxiv, reddit", "curl". */
  source: string;
  /** What it asked for: the query, or the URL. */
  query: string;
  /** Results a search returned; null when the result doesn't say. */
  hits: number | null;
  /** Why it got nothing, when it failed. */
  failed?: string;
  /** Anything else the gap ledger should know, e.g. a source that timed out. */
  note?: string;
  /** Made by a helper agent. */
  helper?: boolean;
}

type Fields = Record<string, unknown>;
type Outcome = Pick<Lookup, 'hits' | 'failed' | 'note'>;

const MAX_TEXT = 300;

const NOTE_SEARCHES = new Set([
  'search',
  'semantic_search',
  'keyword_search',
  'search_blocks',
  'slack_search',
]);

const fields = (value: unknown): Fields =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Fields)
    : {};

const oneLine = (value: unknown) => {
  const line = String(value ?? '')
    .replace(/\s+/g, ' ')
    .trim();
  return line.length > MAX_TEXT ? `${line.slice(0, MAX_TEXT - 1)}…` : line;
};

/** An MCP result's text: the SDK hands hooks a string or a list of parts. */
function textOf(response: unknown): string {
  if (typeof response === 'string') return response;
  const parts = Array.isArray(response) ? response : fields(response).content;
  if (!Array.isArray(parts)) return '';
  return parts
    .map(part => fields(part).text)
    .filter(text => typeof text === 'string')
    .join('\n');
}

function parsed(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/**
 * Claude Code saves a result too long for the model to a file and hands on a
 * message naming it. A gather of several searches is often that long.
 */
async function fullResponse(
  response: unknown,
  files: JobFiles
): Promise<unknown> {
  const saved =
    /^Error: result \([^)]*\) exceeds maximum allowed tokens\. Output has been saved to (.+[\\/]tool-results[\\/][^\\/\n]+\.(?:txt|json))\.?$/m.exec(
      textOf(response)
    );
  if (!saved) return response;
  try {
    return (await files.read(saved[1])).toString('utf8');
  } catch {
    return response;
  }
}

/** Source names from OmniSeek's `_meta`: a list of names or an object keyed by them. */
const names = (value: unknown): string[] =>
  Array.isArray(value)
    ? value.map(item =>
        typeof item === 'string' ? item : String(fields(item).source ?? '?')
      )
    : Object.keys(fields(value));

/** `named`: the sources were picked by name, so an empty one is worth a line. */
function searchOutcome(result: Fields, named: boolean): Outcome {
  const meta = fields(result._meta);
  const problems = Object.entries({
    'timed out': names(meta.timed_out),
    errored: names(meta.errored),
    'skipped as down': names(meta.skipped_down),
    ...(named
      ? { empty: names(meta.empty), 'turned off': names(meta.disabled) }
      : {}),
  })
    .filter(([, sources]) => sources.length)
    .map(([what, sources]) => `${what}: ${sources.join(', ')}`);
  const count = [result.total_count, result.count].find(
    n => typeof n === 'number'
  ) as number | undefined;
  const list = [result.documents, result.results].find(Array.isArray);
  // A sentence for a one-source search, a list for a sweep.
  if (typeof meta.disabled === 'string') {
    return { hits: null, failed: oneLine(meta.disabled) };
  }
  if (!count && meta.diagnostic) {
    problems.push(`diagnostic: ${JSON.stringify(meta.diagnostic)}`);
  }
  return {
    hits: count ?? list?.length ?? null,
    ...(problems.length ? { note: oneLine(problems.join('; ')) } : {}),
  };
}

/** One OmniSeek call, made directly or inside a gather. */
function omniseekLookup(
  tool: string,
  input: Fields,
  response: unknown,
  failed?: string
): Lookup {
  const result = fields(response);
  const error =
    failed ?? (result.error ? oneLine(result.error) || 'error' : undefined);
  if (tool === 'omniseek_read') {
    const reason =
      error ??
      (result.matched === false
        ? oneLine(result.reason) || 'nothing readable at this URL'
        : undefined);
    return {
      kind: 'fetch',
      source: 'omniseek',
      query: oneLine(input.target),
      hits: null,
      ...(reason ? { failed: reason } : {}),
    };
  }
  const isSearch = tool === 'omniseek_search';
  const named = [input.sources ?? []].flat().map(String).join(', ');
  return {
    kind: 'search',
    source: `omniseek: ${isSearch ? named || 'all sources' : tool.replace(/^omniseek_/, '')}`,
    query: oneLine(isSearch ? input.query : JSON.stringify(input)),
    ...(error ? { hits: null, failed: error } : searchOutcome(result, !!named)),
  };
}

function gatherLookups(
  input: Fields,
  response: unknown,
  failed?: string
): Lookup[] {
  const calls = Array.isArray(input.calls) ? input.calls.map(fields) : [];
  const result = fields(response);
  const whole = failed ?? (result.error ? oneLine(result.error) : undefined);
  const results = Array.isArray(result.results)
    ? result.results.map(fields)
    : [];
  return calls
    .map((call, index) => ({ call, index, tool: String(call.tool ?? '') }))
    .filter(({ tool }) => tool !== 'omniseek_sources')
    .map(({ call, index, tool }) => {
      const args = fields(call.args);
      const own = results.find(r => r.index === index);
      if (own?.status === 'warming') {
        return {
          ...omniseekLookup(tool, args, {}),
          hits: null,
          failed: 'still running when the gather returned',
        };
      }
      const error =
        whole ??
        (own?.status === 'errored'
          ? oneLine(own.error) || 'errored'
          : undefined);
      return omniseekLookup(tool, args, own?.result, error);
    });
}

function webSearchOutcome(response: unknown): Outcome {
  const { results } = fields(response);
  if (!Array.isArray(results)) return { hits: null };
  const lists = results
    .map(result => fields(result).content)
    .filter(Array.isArray);
  const error = results.find(
    r => typeof r === 'string' && /^web search error/i.test(r)
  );
  if (!lists.length && error) return { hits: null, failed: oneLine(error) };
  return { hits: lists.reduce((sum, list) => sum + list.length, 0) };
}

const httpFailure = (code: unknown) =>
  Number(code) >= 400 ? { failed: `HTTP ${Number(code)}` } : {};

/** The pages a shell command fetches with curl or wget, one row per URL. */
function shellLookups(
  input: Fields,
  response: unknown,
  failed?: string
): Lookup[] {
  const command = String(input.command ?? '');
  if (!/(^|[\s|;&(])(curl|wget)\s/.test(command)) return [];
  const urls = [...new Set(command.match(/https?:\/\/[^\s'"|;<>)]+/g) ?? [])];
  const stdout = String(fields(response).stdout ?? '');
  // Known only when the command prints the headers, or just the code with -w.
  const status =
    [...stdout.matchAll(/^HTTP\/[\d.]+ (\d{3})/gm)].at(-1)?.[1] ??
    /^[1-5]\d\d$/.exec(stdout.trim())?.[0];
  // A download prints nothing when it works.
  const toFile = /\bwget\s|\s-\w*[oO]|\s--(output|remote-name)|(?<!2)>/.test(
    command
  );
  return urls.map(url => ({
    kind: 'fetch' as const,
    source: 'curl',
    query: oneLine(url),
    hits: null,
    ...(failed ? { failed } : urls.length === 1 ? httpFailure(status) : {}),
    ...(!failed && !toFile && !stdout.trim()
      ? { note: 'printed nothing' }
      : {}),
  }));
}

/**
 * The lookups one tool call made: none when it neither searched nor fetched,
 * several for a gather. `failed` is the error when the call itself failed.
 */
export function lookupsOf(
  toolName: string,
  toolInput: unknown,
  response: unknown,
  failed?: string
): Lookup[] {
  const input = fields(toolInput);
  const error = failed === undefined ? undefined : oneLine(failed) || 'failed';
  const failure = error ? { failed: error } : {};
  if (toolName === 'WebSearch') {
    const only = [input.allowed_domains ?? []].flat().join(', ');
    return [
      {
        kind: 'search',
        source: only ? `web: ${only}` : 'web',
        query: oneLine(input.query),
        ...(error ? { hits: null, ...failure } : webSearchOutcome(response)),
      },
    ];
  }
  if (toolName === 'WebFetch') {
    return [
      {
        kind: 'fetch',
        source: 'web',
        query: oneLine(input.url),
        hits: null,
        ...(error ? failure : httpFailure(fields(response).code)),
      },
    ];
  }
  if (toolName === 'Bash') return shellLookups(input, response, error);
  if (toolName === 'mcp__automation__fetch_source') {
    const exit = /^exit code (\d+)/.exec(textOf(response))?.[1];
    return [
      {
        kind: 'fetch',
        source: 'fetch_source',
        query: oneLine(input.url),
        hits: null,
        ...(error
          ? failure
          : exit && exit !== '0'
            ? { failed: oneLine(textOf(response)) }
            : {}),
      },
    ];
  }
  const mcp = /^mcp__(notesgraph|omniseek)__(\w+)$/.exec(toolName);
  if (!mcp) return [];
  const [, server, tool] = mcp;
  if (server === 'notesgraph') {
    if (!NOTE_SEARCHES.has(tool)) return [];
    return [
      {
        kind: 'search',
        source: tool === 'slack_search' ? 'slack' : `notes: ${tool}`,
        query: oneLine(input.query ?? JSON.stringify(input)),
        hits: error ? null : countFound(response).notes,
        ...failure,
      },
    ];
  }
  // The catalogue of sources, not a look into any of them.
  if (tool === 'omniseek_sources') return [];
  const result = parsed(textOf(response));
  return tool === 'omniseek_gather'
    ? gatherLookups(input, result, error)
    : [omniseekLookup(tool, input, result, error)];
}

/** Whether a lookup came back empty, failed or missed some of its sources. */
export const isGap = (lookup: Lookup) =>
  lookup.failed !== undefined || lookup.hits === 0 || lookup.note !== undefined;

/**
 * A lookup outside the user's notes that got nothing. A note search with no
 * hits is an answer (it isn't written down), and one slow source among many
 * isn't worth another round.
 */
const isMiss = ({ source, failed, hits }: Lookup) =>
  !source.startsWith('notes') && (failed !== undefined || hits === 0);

/** Whether a lookup brought something back, so it can answer an earlier miss. */
const isFind = ({ kind, failed, hits }: Lookup) =>
  failed === undefined && (kind === 'fetch' || !!hits);

const sameQuery = (a: Lookup, b: Lookup) =>
  a.kind === b.kind && a.query.toLowerCase() === b.query.toLowerCase();

/** A miss and the later lookup that answered it, by their numbers in the log. */
export interface ClosedGap {
  gap: number;
  by: number;
}

/** Where the research loop stands (suspend.ts keeps it). */
export interface ResearchLoop {
  rounds: number;
  closed: ClosedGap[];
}

/** Gaps named in one message; the rest are in the log. */
const MAX_LISTED = 20;

// A backslash first: one before a pipe would undo the pipe's own.
const cell = (value: string) => value.replace(/[\\|]/g, '\\$&');

function found({ kind, hits, failed, note }: Lookup): string {
  const what =
    failed !== undefined
      ? `failed: ${failed}`
      : kind === 'fetch'
        ? 'fetched'
        : hits === null
          ? 'hits unknown'
          : `${hits} ${hits === 1 ? 'hit' : 'hits'}`;
  return note ? `${what} (${note})` : what;
}

const table = (rows: Array<{ n: number; lookup: Lookup }>) =>
  [
    '| # | Source | Query or URL | Result |',
    '| --- | --- | --- | --- |',
    ...rows.map(
      ({ n, lookup }) =>
        `| ${n} | ${cell(lookup.source)}${lookup.helper ? ' (helper)' : ''} | ` +
        `${cell(lookup.query)} | ${cell(found(lookup))} |`
    ),
  ].join('\n');

const plural = (n: number, one: string, many: string) =>
  `${n} ${n === 1 ? one : many}`;

export class QueryLog {
  readonly lookups: Lookup[];
  /** Out of turns, writing its last answer: nothing is sent back any more. */
  wrappingUp = false;
  private rounds: number;
  private readonly closed: ClosedGap[];

  /**
   * `moved`: the run began on another device, whose lookups aren't here.
   * `before`, `loop`: what it looked up before it was suspended, and where
   * its research loop stood.
   */
  constructor(
    private readonly moved = false,
    before: Lookup[] = [],
    loop?: ResearchLoop,
    /** Reads Claude Code's saved results, as whoever the job runs as. */
    private readonly files: JobFiles = ownFiles
  ) {
    this.lookups = [...before];
    this.rounds = loop?.rounds ?? 0;
    this.closed = [...(loop?.closed ?? [])];
  }

  loop(): ResearchLoop {
    return { rounds: this.rounds, closed: this.closed };
  }

  /**
   * The misses nothing has answered yet. A later lookup of the same query or
   * URL answers one by itself; any other has to be named (`close`). The same
   * query missed twice is one gap, its latest.
   */
  openGaps(): Array<{ n: number; lookup: Lookup }> {
    return this.lookups
      .map((lookup, i) => ({ n: i + 1, lookup }))
      .filter(
        ({ n, lookup }) =>
          isMiss(lookup) &&
          !this.lookups
            .slice(n)
            .some(
              later =>
                sameQuery(later, lookup) && (isFind(later) || isMiss(later))
            ) &&
          !this.closed.some(({ gap }) => gap === n)
      );
  }

  /**
   * Close gaps by the lookup that answered each. The log has to bear it out:
   * the answer came after the miss and brought something back. Returns what
   * was refused, and why.
   */
  close(pairs: ClosedGap[]): string[] {
    return pairs.flatMap(({ gap, by }) => {
      const miss = this.lookups[gap - 1];
      const answer = this.lookups[by - 1];
      if (!miss || !answer) return [`${gap} by ${by}: no such lookup`];
      if (by <= gap) return [`${gap} by ${by}: ${by} came before the miss`];
      if (!isFind(answer)) return [`${gap} by ${by}: ${by} found nothing`];
      this.closed.push({ gap, by });
      return [];
    });
  }

  /** What to say at the end when gaps are still open; null when none are. */
  leftOpen(): string | null {
    const open = this.openGaps();
    if (!open.length) return null;
    const after = this.rounds
      ? ` after ${plural(this.rounds, 'more round', 'more rounds')} of searching`
      : '';
    return `${plural(open.length, 'search or fetch', 'searches or fetches')} still unanswered${after} (see query-log.md)`;
  }

  private readonly beforeStop: HookCallback = async input => {
    if (input.hook_event_name !== 'Stop') return {};
    // Paused for helpers still searching, not done.
    if (input.background_tasks?.length) return {};
    const open = this.openGaps();
    if (!open.length || this.wrappingUp || this.rounds >= MAX_ROUNDS) return {};
    this.rounds += 1;
    const listed = open
      .slice(0, MAX_LISTED)
      .map(
        ({ n, lookup }) =>
          `- ${n}. ${lookup.source}: ${lookup.query} (${found(lookup)})`
      );
    if (open.length > MAX_LISTED) {
      listed.push(`- and ${open.length - MAX_LISTED} more in the query log`);
    }
    return {
      decision: 'block',
      reason:
        `Before you stop (round ${this.rounds} of ${MAX_ROUNDS}): these ` +
        `lookups got nothing and are still open:\n${listed.join('\n')}\n` +
        'Try each again with other words, another source or another copy of ' +
        'the page. When a later lookup answered one, close it: call ' +
        'mcp__run__query_log with closed: [{gap, by}], the two numbers from ' +
        'the log. Then bring the findings and the gap ledger up to date and ' +
        'give your full answer again. Do not close a gap with a lookup that ' +
        'does not answer it: a gap left open is reported, not a failure.',
    };
  };

  hooks(): Options['hooks'] {
    const record: HookCallback = async input => {
      const event = input.hook_event_name;
      if (event !== 'PostToolUse' && event !== 'PostToolUseFailure') return {};
      // A row that can't be read must not cost the run its tool call.
      try {
        const rows =
          event === 'PostToolUse'
            ? lookupsOf(
                input.tool_name,
                input.tool_input,
                await fullResponse(input.tool_response, this.files)
              )
            : lookupsOf(
                input.tool_name,
                input.tool_input,
                undefined,
                input.error
              );
        const helper = input.agent_id ? { helper: true } : {};
        this.lookups.push(...rows.map(row => ({ ...row, ...helper })));
      } catch (err) {
        console.warn(`query log: could not record ${input.tool_name}: ${err}`);
      }
      return {};
    };
    return {
      PostToolUse: [{ hooks: [record] }],
      PostToolUseFailure: [{ hooks: [record] }],
      Stop: [{ hooks: [this.beforeStop] }],
    };
  }

  /** The log as Markdown, the gaps first. */
  render(): string {
    const rows = this.lookups.map((lookup, i) => ({ n: i + 1, lookup }));
    const gaps = rows.filter(row => isGap(row.lookup));
    const rest = rows.filter(row => !isGap(row.lookup));
    const searches = this.lookups.filter(l => l.kind === 'search').length;
    const parts = [
      rows.length
        ? `${plural(searches, 'search', 'searches')} and ` +
          `${plural(rows.length - searches, 'fetch', 'fetches')}, numbered in the order they finished.`
        : 'No searches or fetches yet.',
    ];
    if (this.moved) {
      parts.push(
        'This run was moved here from another device; what it looked up before the move is not listed.'
      );
    }
    if (gaps.length) {
      parts.push(`## Found nothing, failed or incomplete\n\n${table(gaps)}`);
    }
    if (rest.length) parts.push(`## Returned something\n\n${table(rest)}`);
    const open = this.openGaps();
    if (open.length) {
      parts.push(`Still open: ${open.map(({ n }) => n).join(', ')}.`);
    }
    return parts.join('\n\n');
  }

  /** Send the log to the run's files. Never throws: the run's answer matters more. */
  async save(
    upload: (name: string, bytes: Uint8Array) => Promise<unknown>
  ): Promise<void> {
    if (!this.lookups.length) return;
    try {
      await upload(
        'query-log.md',
        new TextEncoder().encode(`# Query log\n\n${this.render()}\n`)
      );
    } catch (err) {
      console.warn(`query log: could not save it to the run: ${err}`);
    }
  }
}
