import test from 'ava';

import {
  JobWatchCron,
  lastWritten,
  median,
  trouble,
  troubleText,
} from '../job-watch';

const now = new Date('2026-11-28T12:00:00Z');
const ago = (minutes: number) => new Date(now.getTime() - minutes * 60_000);
const stamp = (at: Date) => `[${at.toISOString()}] `;
const job = (over: Partial<Parameters<typeof trouble>[0]> = {}) => ({
  startedAt: ago(20),
  leaseExpiresAt: new Date(now.getTime() + 60_000),
  tail: `${stamp(ago(20))}started\n${stamp(ago(1))}Read a.ts\n`,
  waiting: false,
  ...over,
});
const min = 60_000;

test('the last stamp in the log is when it was last written', t => {
  t.deepEqual(
    lastWritten(`${stamp(ago(9))}a\n${stamp(ago(3))}b\nno stamp`),
    ago(3)
  );
  t.is(lastWritten('nothing stamped'), null);
});

test('median of an odd and an even count', t => {
  t.is(median([5, 1, 3]), 3);
  t.is(median([4, 1, 3, 2]), 2.5);
  t.is(median([]), null);
});

test('a healthy run is fine', t => {
  t.is(trouble(job(), [], now), null);
});

test('a lease lapsed past the grace is a lost runner', t => {
  t.deepEqual(trouble(job({ leaseExpiresAt: ago(11) }), [], now), {
    kind: 'lost',
    since: ago(11),
  });
  t.is(trouble(job({ leaseExpiresAt: ago(3) }), [], now), null);
});

test('no log line for over 30 minutes is silent, unless it waits on someone', t => {
  const quiet = job({
    startedAt: ago(60),
    tail: `${stamp(ago(60))}started\n${stamp(ago(40))}Bash: yarn build\n`,
  });
  t.deepEqual(trouble(quiet, [], now), { kind: 'silent', since: ago(40) });
  t.is(trouble({ ...quiet, waiting: true }, [], now), null);
  // An empty log counts from the start.
  t.like(trouble(job({ startedAt: ago(45), tail: '' }), [], now), {
    kind: 'silent',
  });
});

test('a run that only writes text past its quiet limit is idle', t => {
  // Status lines every few minutes, but no tool call for 25 minutes.
  const talking = job({
    startedAt: ago(40),
    model: 'research',
    tail:
      `${stamp(ago(40))}▶ started\n` +
      `${stamp(ago(25))}→ WebFetch  {"url":"https://example.com"}\n` +
      `${stamp(ago(24))}  ← <html>…\n` +
      `${stamp(ago(12))}Still comparing the vendors.\n` +
      `${stamp(ago(2))}Status: nearly done.\n`,
  });
  t.deepEqual(trouble(talking, [], now, 20 * min), {
    kind: 'idle',
    since: ago(25),
    run: 'research',
    limitMs: 20 * min,
  });
  // Inside a longer limit, the same run is fine.
  t.is(trouble(talking, [], now, 30 * min), null);
  t.is(
    troubleText(trouble(talking, [], now, 20 * min)!, now),
    'no tool calls, commits, note writes or questions for 25 min, past the 20 min a research run usually takes'
  );
});

test('a side effect inside the quiet limit keeps a run healthy', t => {
  const working = job({
    startedAt: ago(60),
    model: 'workflow',
    tail:
      `${stamp(ago(60))}▶ started\n` +
      `${stamp(ago(8))}→ Bash  {"command":"git commit -m wip"}\n` +
      `${stamp(ago(1))}Status: same as before.\n`,
  });
  t.is(trouble(working, [], now, 10 * min), null);
});

test('three times the usual length, past half an hour, is a runaway', t => {
  const usual = [10, 12, 9, 11, 10].map(m => m * min);
  const long = job({ startedAt: ago(40) });
  t.deepEqual(trouble(long, usual, now), {
    kind: 'long',
    runningMs: 40 * min,
    usualMs: 10 * min,
  });
  // Too few runs to know what usual is.
  t.is(trouble(long, usual.slice(0, 4), now), null);
  // Long relative to a 2-minute agent, but not yet half an hour.
  t.is(
    trouble(
      job({ startedAt: ago(20) }),
      [2, 2, 2, 2, 2].map(m => m * min),
      now
    ),
    null
  );
});

test('the push text says what is wrong in minutes', t => {
  t.is(
    troubleText({ kind: 'silent', since: ago(42) }, now),
    'nothing in its log for 42 min'
  );
  t.is(
    troubleText({ kind: 'long', runningMs: 180 * min, usualMs: 30 * min }, now),
    'running 3 h, about 6× its usual 30 min'
  );
});

test('the sweep pushes each troubled run to its starter and notes a lost runner', async t => {
  const rows = [
    {
      id: 'ok',
      workspaceId: 'ws',
      agentId: 'agent:coder',
      agentName: 'Coder',
      createdBy: 'u1',
      title: 'Fine',
      docId: 'd',
      blockId: 'b',
      deviceKey: 'mac',
      ...job(),
    },
    {
      id: 'gone',
      workspaceId: 'ws',
      agentId: 'agent:coder',
      agentName: 'Coder',
      createdBy: 'u1',
      title: 'Fix the calendar',
      docId: 'd',
      blockId: 'b',
      deviceKey: 'mac',
      ...job({ leaseExpiresAt: ago(30) }),
    },
    {
      id: 'nobody',
      workspaceId: 'ws',
      agentId: 'monitor:m1',
      agentName: 'Monitor',
      createdBy: null,
      title: null,
      docId: null,
      blockId: null,
      deviceKey: 'mac',
      ...job({ startedAt: ago(90), tail: '' }),
    },
  ];
  const opened: string[] = [];
  const pushed: any[] = [];
  const durations: string[] = [];
  const lengths: string[] = [];
  const cron = new JobWatchCron(
    {
      registryJob: {
        listRunningForWatch: async () => rows,
        recentDurations: async (_ws: string, agentId: string) => {
          durations.push(agentId);
          return [];
        },
        recentRunLengths: async (ws: string) => {
          lengths.push(ws);
          return [];
        },
      },
    } as any,
    { get: async (_ws: string, id: string) => opened.push(id) } as any,
    {
      jobTrouble: async (...args: any[]) => pushed.push(args),
    } as any
  );
  t.is(await cron.sweep(now), 2);
  t.deepEqual(opened, ['gone']);
  t.is(pushed.length, 1);
  t.is(pushed[0][0], 'u1');
  t.is(pushed[0][1].id, 'gone');
  t.is(pushed[0][2], 'lost');
  t.is(pushed[0][3], 'its runner stopped checking in 30 min ago');
  t.is(pushed[0][4], 'high');
  // One lookup per agent, not per run; quiet limits once per workspace.
  t.deepEqual(durations, ['agent:coder', 'monitor:m1']);
  t.deepEqual(lengths, ['ws']);
});

test("the sweep holds each run to its kind's quiet limit from past runs", async t => {
  const talking = {
    id: 'talky',
    workspaceId: 'ws',
    agentId: 'subtask-research',
    agentName: 'Subtask (research)',
    createdBy: 'u1',
    title: 'Compare vendors',
    docId: 'd',
    blockId: 'b',
    deviceKey: 'cloud',
    ...job({
      startedAt: ago(20),
      kind: 'agent',
      model: 'research',
      tail:
        `${stamp(ago(20))}→ WebFetch  {"url":"https://example.com"}\n` +
        `${stamp(ago(1))}Status: still reading.\n`,
    }),
  };
  const pushed: any[] = [];
  const cron = new JobWatchCron(
    {
      registryJob: {
        listRunningForWatch: async () => [talking],
        recentDurations: async () => [],
        // Research runs here take about 12 minutes.
        recentRunLengths: async () =>
          [11, 12, 12, 13, 12].map(m => ({
            kind: 'agent',
            model: 'research',
            ms: m * min,
          })),
      },
    } as any,
    { get: async () => null } as any,
    { jobTrouble: async (...args: any[]) => pushed.push(args) } as any
  );
  t.is(await cron.sweep(now), 1);
  t.is(pushed[0][2], 'idle');
  t.regex(pushed[0][3], /for 20 min, past the 12 min a research run/);
  t.is(pushed[0][4], 'high');
});
