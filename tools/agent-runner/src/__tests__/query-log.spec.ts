import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, test, vi } from 'vitest';

import { lookupsOf, QueryLog } from '../query-log';
import { MAX_ROUNDS } from '../verify-gate';

/** An omniseek result as hooks get it: the tool's dict as a JSON string. */
const seek = (value: unknown) => JSON.stringify(value);

const fire = async (log: QueryLog, input: Record<string, unknown>) => {
  const event = (input.hook_event_name ?? 'PostToolUse') as 'PostToolUse';
  const hook = log.hooks()![event]![0].hooks[0];
  return hook({ hook_event_name: event, ...input } as any, 't', {
    signal: new AbortController().signal,
  });
};

afterEach(() => {
  vi.restoreAllMocks();
});

describe('lookups', () => {
  test('a web search counts its links, not the summary beside them', () => {
    const response = {
      query: 'q',
      results: [
        { tool_use_id: 's', content: [{ url: 'a' }, { url: 'b' }] },
        'Two pages about q.',
      ],
    };
    expect(lookupsOf('WebSearch', { query: 'q' }, response)).toEqual([
      { kind: 'search', source: 'web', query: 'q', hits: 2 },
    ]);
    expect(
      lookupsOf(
        'WebSearch',
        { query: 'q', allowed_domains: ['a.com'] },
        { results: [{ content: [] }] }
      )
    ).toMatchObject([{ source: 'web: a.com', hits: 0 }]);
  });

  test('a count the result does not give is unknown, not zero', () => {
    expect(lookupsOf('WebSearch', { query: 'q' }, 'odd')[0].hits).toBeNull();
    expect(
      lookupsOf('mcp__omniseek__omniseek_search', { query: 'q' }, 'odd')[0].hits
    ).toBeNull();
  });

  test('a page that answers with an error status is a failed fetch', () => {
    const fetched = (code: number) =>
      lookupsOf('WebFetch', { url: 'https://a.com' }, { code })[0];
    expect(fetched(404).failed).toBe('HTTP 404');
    expect(fetched(200)).toEqual({
      kind: 'fetch',
      source: 'web',
      query: 'https://a.com',
      hits: null,
    });
  });

  test('an OmniSeek search names its sources and those that failed', () => {
    const search = (input: object, result: object) =>
      lookupsOf('mcp__omniseek__omniseek_search', input, seek(result))[0];
    expect(
      search(
        { query: 'q', sources: ['arxiv', 'reddit'] },
        {
          count: 3,
          documents: [{}, {}, {}],
          _meta: { timed_out: ['reddit'], errored: {}, disabled: [] },
        }
      )
    ).toEqual({
      kind: 'search',
      source: 'omniseek: arxiv, reddit',
      query: 'q',
      hits: 3,
      note: 'timed out: reddit',
    });
    // Raw buckets: a list per source and one total.
    expect(
      search({ query: 'q' }, { results: { a: [{}] }, total_count: 1 })
    ).toMatchObject({ source: 'omniseek: all sources', hits: 1 });
    // One source, turned off in the deployment.
    expect(
      search(
        { query: 'q', sources: ['x'], raw: true },
        { count: 0, documents: [], _meta: { disabled: 'x is OFF' } }
      )
    ).toMatchObject({ hits: null, failed: 'x is OFF' });
  });

  test('a gather is one row per call inside it', () => {
    const rows = lookupsOf(
      'mcp__omniseek__omniseek_gather',
      {
        calls: [
          { tool: 'omniseek_search', args: { query: 'one' } },
          { tool: 'omniseek_read', args: { target: 'https://a.com' } },
          { tool: 'omniseek_search', args: { query: 'slow' } },
          { tool: 'omniseek_search', args: { query: 'bad' } },
          { tool: 'omniseek_sources', args: {} },
        ],
      },
      seek({
        results: [
          { index: 0, status: 'ok', result: { count: 0, documents: [] } },
          {
            index: 1,
            status: 'ok',
            result: { matched: false, reason: 'walled' },
          },
          { index: 2, status: 'warming' },
          { index: 3, status: 'errored', error: 'no such source' },
          { index: 4, status: 'ok', result: { count: 90 } },
        ],
      })
    );
    expect(rows).toMatchObject([
      { query: 'one', hits: 0 },
      { kind: 'fetch', query: 'https://a.com', failed: 'walled' },
      { query: 'slow', failed: 'still running when the gather returned' },
      { query: 'bad', failed: 'no such source' },
    ]);
    expect(rows).toHaveLength(4);
  });

  test('a gather that failed whole still lists what it was asked', () => {
    const calls = [{ tool: 'omniseek_search', args: { query: 'one' } }];
    expect(
      lookupsOf('mcp__omniseek__omniseek_gather', { calls }, undefined, 'gone')
    ).toMatchObject([{ query: 'one', failed: 'gone' }]);
  });

  test('note searches are counted; other note tools are not lookups', () => {
    const none = [{ type: 'text', text: 'No matching notes found.' }];
    expect(
      lookupsOf('mcp__notesgraph__keyword_search', { query: 'q' }, none)
    ).toMatchObject([{ source: 'notes: keyword_search', hits: 0 }]);
    expect(lookupsOf('mcp__notesgraph__read_document', {}, none)).toEqual([]);
    expect(lookupsOf('Read', { file_path: '/a' }, '')).toEqual([]);
  });

  test('curl is a fetch of each URL; other commands are not', () => {
    const curl = (command: string, stdout: string) =>
      lookupsOf('Bash', { command }, { stdout });
    expect(
      curl("curl -sI 'https://a.com/x' | head", 'HTTP/2 404 \r\n')
    ).toEqual([
      {
        kind: 'fetch',
        source: 'curl',
        query: 'https://a.com/x',
        hits: null,
        failed: 'HTTP 404',
      },
    ]);
    expect(
      curl("curl -so /dev/null -w '%{http_code}' https://a.com", '403')[0]
        .failed
    ).toBe('HTTP 403');
    expect(curl('curl -s https://a.com 2>/dev/null', '')[0].note).toBe(
      'printed nothing'
    );
    for (const download of ['curl -sSLo a.pdf', 'curl -s > a.pdf', 'wget -q']) {
      expect(curl(`${download} https://a.com`, '')[0].note).toBeUndefined();
    }
    expect(curl('echo https://a.com', 'https://a.com')).toEqual([]);
  });

  test('a download that failed says why', () => {
    expect(
      lookupsOf(
        'mcp__automation__fetch_source',
        { url: 'https://a.com/x.pdf' },
        [{ type: 'text', text: 'exit code 1\nrefused' }]
      )
    ).toMatchObject([
      { source: 'fetch_source', failed: 'exit code 1 refused' },
    ]);
  });
});

describe('the research loop', () => {
  const search = (log: QueryLog, query: string, hits: number) =>
    fire(log, {
      tool_name: 'WebSearch',
      tool_input: { query },
      tool_response: {
        results: [{ content: Array.from({ length: hits }, () => ({})) }],
      },
    });
  const stop = async (log: QueryLog, more: object = {}) =>
    (await fire(log, {
      hook_event_name: 'Stop',
      last_assistant_message: 'Done, everything is covered.',
      ...more,
    })) as { decision?: string; reason?: string };

  test('a run with an open gap is sent back MAX_ROUNDS times, then ends saying so', async () => {
    const log = new QueryLog();
    await search(log, 'nothing', 0);
    for (let round = 1; round <= MAX_ROUNDS; round++) {
      const out = await stop(log);
      expect(out.decision).toBe('block');
      expect(out.reason).toContain(`round ${round} of ${MAX_ROUNDS}`);
      expect(out.reason).toContain('1. web: nothing (0 hits)');
    }
    expect(await stop(log)).toEqual({});
    expect(log.leftOpen()).toContain('1 search or fetch still unanswered');
  });

  test('it ends as soon as no gap is open', async () => {
    const log = new QueryLog();
    await search(log, 'same words', 0);
    expect((await stop(log)).decision).toBe('block');
    await search(log, 'Same words', 2);
    expect(await stop(log)).toEqual({});
    expect(log.leftOpen()).toBeNull();
  });

  test('a gap is closed only by a later lookup that found something', async () => {
    const log = new QueryLog();
    await search(log, 'early hit', 1);
    await search(log, 'miss', 0);
    await search(log, 'another miss', 0);
    await search(log, 'other words', 3);
    expect(
      log.close([
        { gap: 2, by: 1 },
        { gap: 2, by: 3 },
        { gap: 2, by: 9 },
      ])
    ).toEqual([
      '2 by 1: 1 came before the miss',
      '2 by 3: 3 found nothing',
      '2 by 9: no such lookup',
    ]);
    expect(log.openGaps().map(({ n }) => n)).toEqual([2, 3]);
    expect(
      log.close([
        { gap: 2, by: 4 },
        { gap: 3, by: 4 },
      ])
    ).toEqual([]);
    expect(await stop(log)).toEqual({});
  });

  test('the same query missed twice is one gap', async () => {
    const log = new QueryLog();
    await search(log, 'q', 0);
    await search(log, 'q', 0);
    expect(log.openGaps().map(({ n }) => n)).toEqual([2]);
  });

  test('a note search with no hits is an answer, not a gap', async () => {
    const log = new QueryLog();
    await fire(log, {
      tool_name: 'mcp__notesgraph__keyword_search',
      tool_input: { query: 'q' },
      tool_response: [{ type: 'text', text: 'No matching notes found.' }],
    });
    expect(log.lookups[0].hits).toBe(0);
    expect(await stop(log)).toEqual({});
  });

  test('waiting for helpers or out of turns, it is not sent back', async () => {
    const log = new QueryLog();
    await search(log, 'q', 0);
    expect(await stop(log, { background_tasks: [{}] })).toEqual({});
    log.wrappingUp = true;
    expect(await stop(log)).toEqual({});
    expect(log.leftOpen()).not.toBeNull();
  });

  test('the rounds and closed gaps survive a suspension', async () => {
    const log = new QueryLog();
    await search(log, 'a', 0);
    await search(log, 'b', 0);
    await search(log, 'c', 1);
    log.close([{ gap: 1, by: 3 }]);
    await stop(log);
    const again = new QueryLog(
      false,
      log.lookups,
      JSON.parse(JSON.stringify(log.loop()))
    );
    expect(again.openGaps().map(({ n }) => n)).toEqual([2]);
    expect((await stop(again)).reason).toContain('round 2 of');
  });
});

describe('the log', () => {
  test("lists gaps first, numbered as they ran, helpers' marked", async () => {
    const log = new QueryLog();
    await fire(log, {
      tool_name: 'WebSearch',
      tool_input: { query: 'found | this' },
      tool_response: { results: [{ content: [{}] }] },
    });
    await fire(log, {
      hook_event_name: 'PostToolUseFailure',
      tool_name: 'WebFetch',
      tool_input: { url: 'https://slow.com' },
      error: 'timeout\nof 60s',
      agent_id: 'a1',
    });
    expect(log.render()).toBe(
      [
        '1 search and 1 fetch, numbered in the order they finished.',
        '',
        '## Found nothing, failed or incomplete',
        '',
        '| # | Source | Query or URL | Result |',
        '| --- | --- | --- | --- |',
        '| 2 | web (helper) | https://slow.com | failed: timeout of 60s |',
        '',
        '## Returned something',
        '',
        '| # | Source | Query or URL | Result |',
        '| --- | --- | --- | --- |',
        '| 1 | web | found \\| this | 1 hit |',
        '',
        'Still open: 2.',
      ].join('\n')
    );
  });

  test('counts a result Claude Code saved to a file for its length', async () => {
    const root = await mkdtemp(join(tmpdir(), 'query-log-'));
    try {
      await mkdir(join(root, 'tool-results'));
      const file = join(root, 'tool-results', 'mcp-omniseek-1.txt');
      await writeFile(file, seek({ count: 1500, documents: [] }));
      const log = new QueryLog();
      await fire(log, {
        tool_name: 'mcp__omniseek__omniseek_search',
        tool_input: { query: 'big' },
        tool_response:
          'Error: result (512,017 characters) exceeds maximum allowed tokens. ' +
          `Output has been saved to ${file}.\nFormat: JSON`,
      });
      expect(log.lookups[0].hits).toBe(1500);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  test('says when the run began on another device', () => {
    expect(new QueryLog(true).render()).toMatch(
      /before the move is not listed/
    );
    expect(new QueryLog().render()).toBe('No searches or fetches yet.');
  });

  test('an empty log is not sent', async () => {
    const upload = vi.fn();
    await new QueryLog().save(upload);
    expect(upload).not.toHaveBeenCalled();
  });
});
