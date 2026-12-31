import type { HookCallback } from '@anthropic-ai/claude-agent-sdk';
import { describe, expect, test } from 'vitest';

import { GapCheck } from '../gap-check';
import type { Lookup } from '../query-log';

const search = (query: string, over: Partial<Lookup> = {}): Lookup => ({
  kind: 'search',
  source: 'web',
  query,
  hits: 0,
  ...over,
});

const open = (check: GapCheck, answer = '') =>
  check.open(answer).map(({ n }) => n);

async function write(check: GapCheck, tool: string, input: unknown) {
  const hook = check.hooks()!.PostToolUse![0].hooks[0] as HookCallback;
  await hook(
    {
      hook_event_name: 'PostToolUse',
      tool_name: tool,
      tool_input: input,
      tool_response: '',
    } as any,
    't',
    { signal: new AbortController().signal }
  );
}

describe('gap check', () => {
  test('names every lookup that found nothing and has no line', () => {
    const check = new GapCheck([
      search('lost film 1927'),
      search('film archive', { hits: 4 }),
      search('https://a.test/x', { kind: 'fetch', hits: null, failed: '404' }),
    ]);
    expect(open(check, 'Done, no gaps left.')).toEqual([1, 3]);
    const problem = check.problem('Done, no gaps left.');
    expect(problem).toContain('2 of the query log');
    expect(problem).toContain('#1 web: lost film 1927');
  });

  test('a line with the query or its number accounts for it', () => {
    const check = new GapCheck(
      ['one fish', 'two fish', 'red fish', 'blue fish'].map(q => search(q))
    );
    expect(
      open(
        check,
        '## Gap ledger\n\n* "One  fish": nothing found\n* #2-#3: same'
      )
    ).toEqual([4]);
  });

  test('a query named outside the ledger does not count', () => {
    const check = new GapCheck([search('one fish')]);
    expect(open(check, 'I searched for one fish (#1).')).toEqual([1]);
    expect(open(check, 'See #1.\n\n## Gap ledger\n\nNone.')).toEqual([1]);
  });

  test('asking the same again and getting an answer closes the gap', () => {
    const found = [search('one fish'), search('one fish', { hits: 3 })];
    expect(open(new GapCheck(found))).toEqual([]);
    expect(open(new GapCheck([...found].reverse()))).toEqual([2]);
  });

  test("a search of the person's notes needs no line", () => {
    const check = new GapCheck([
      search('Cosmo', { source: 'notes: keyword_search' }),
    ]);
    expect(open(check)).toEqual([]);
  });

  test('reads the ledger from the notes the run writes, across a suspension', async () => {
    const lookups = [search('one fish'), search('two fish')];
    const check = new GapCheck(lookups);
    await write(check, 'mcp__notesgraph__read_document', {
      docId: 'Gap ledger #1 #2',
    });
    expect(open(check)).toEqual([1, 2]);
    await write(check, 'mcp__notesgraph__create_document', {
      title: 'Fish research',
      content: '# Findings\n\nFish.\n\n## Gap ledger\n\n* one fish: nothing',
    });
    expect(open(check)).toEqual([2]);

    const next = new GapCheck(lookups, check.state());
    await write(next, 'mcp__notesgraph__update_block', { text: '#2: nothing' });
    expect(open(next)).toEqual([]);
    expect(next.problem('')).toBeNull();
  });
});
