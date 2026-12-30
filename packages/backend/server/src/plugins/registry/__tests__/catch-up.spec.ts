import test from 'ava';

import {
  catchUpText,
  jobCatchUp,
  jobThread,
  nextMove,
  pickOf,
} from '../catch-up';
import type { JobDto, QuestionDto } from '../jobs';

const NOW = new Date(Date.UTC(2026, 11, 11, 12, 0));
const minutesAgo = (m: number) => new Date(NOW.getTime() - m * 60_000);
const stamp = (m: number, text: string) =>
  `[${minutesAgo(m).toISOString()}] ${text}\n`;

const question = (over: Partial<QuestionDto> = {}): QuestionDto => ({
  id: 'q1',
  kind: 'question',
  text: 'Which repo?',
  detail: null,
  options: [],
  attachments: [],
  answer: null,
  allowed: null,
  createdAt: NOW.getTime() / 1000,
  answeredAt: null,
  ...over,
});

const job = (over: Partial<JobDto> = {}): JobDto =>
  ({
    id: 'j1',
    kind: 'agent',
    model: 'claude-code',
    agentName: 'agent',
    title: 'Fix sync',
    status: 'running',
    result: null,
    error: null,
    runAfter: null,
    movedTo: null,
    startedAt: minutesAgo(5).getTime() / 1000,
    log: stamp(1, '→ Read  {"file_path":"/a.ts"}'),
    questions: [],
    ...over,
  }) as JobDto;

test('the pick is the option marked recommended, without the mark', t => {
  t.is(pickOf(['Ship it (Recommended)', 'Wait']), 'Ship it');
  t.is(pickOf(['Yes', 'No']), null);
});

test('decisions that wait on the person lead, with the pick and what to read', t => {
  const parent = job({
    id: 'p',
    title: 'Plan the trip',
    questions: [
      question({
        text: 'Book the 9:40 train? It is the only one before noon.',
        options: ['Book it (Recommended)', 'Drive'],
        detail: 'Timetable: https://example.com/t',
      }),
      question({ id: 'q2', text: 'Answered', answeredAt: 1 }),
    ],
  });
  const child = job({
    id: 'c',
    title: 'Find a hotel',
    questions: [question({ text: 'Which area?' })],
  });
  const up = jobCatchUp(parent, [child], { now: NOW });
  t.deepEqual(
    up.waiting.map(w => [w.question, w.pick, w.from]),
    [
      [
        'Book the 9:40 train? It is the only one before noon.',
        'Book it',
        'Plan the trip',
      ],
      ['Which area?', null, 'Find a hotel'],
    ]
  );
  t.deepEqual(up.waiting[0].options, ['Book it', 'Drive']);
  t.is(up.waiting[0].evidence, 'Timetable: https://example.com/t');
  t.is(
    up.next,
    'Decide: Book the 9:40 train? It is the only one before noon. (and 1 more)'
  );
});

test("a thread's tag comes from the run's latest lifecycle record", t => {
  const waiting = jobThread(
    job({
      state: 'waiting',
      stateSince: minutesAgo(12).getTime() / 1000,
      questions: [question()],
      // Quiet long enough to read as stuck, were it not waiting.
      log: stamp(600, '→ Read  {"file_path":"/a.ts"}'),
    }),
    { now: NOW }
  );
  t.is(waiting.tag, 'waiting on you');
  t.is(waiting.detail, '1 question open, waiting for 12 min');
  t.is(
    jobThread(job({ state: 'done', result: 'PR #12' }), { now: NOW }).tag,
    'done'
  );
});

test('every thread gets one fixed tag', t => {
  const up = jobCatchUp(
    job({ id: 'p', title: 'Coordinator' }),
    [
      job({ id: 'a', title: 'Done one', status: 'done', result: 'PR #12' }),
      job({ id: 'b', title: 'Failed one', status: 'error', error: 'tsc' }),
      job({ id: 'c', title: 'Stopped one', status: 'cancelled' }),
      job({ id: 'd', title: 'Asking one', questions: [question()] }),
      job({ id: 'e', title: 'Queued one', status: 'queued' }),
    ],
    { now: NOW }
  );
  t.deepEqual(
    up.threads.map(th => [th.name, th.tag]),
    [
      ['Coordinator', 'running'],
      ['Done one', 'done'],
      ['Failed one', 'blocked'],
      ['Stopped one', 'dropped'],
      ['Asking one', 'waiting on you'],
      ['Queued one', 'running'],
    ]
  );
});

test('a run that finished with nothing to report says it found nothing', t => {
  const up = jobCatchUp(job({ status: 'done', result: '  ' }), [], {
    now: NOW,
  });
  t.is(up.threads[0].tag, 'done');
  t.regex(up.threads[0].detail, /found nothing/);
});

test('a running run with no side effects past its quiet limit is blocked', t => {
  const quiet = job({
    log:
      stamp(40, '→ Read  {"file_path":"/a.ts"}') +
      stamp(2, 'All going well, nearly there.'),
    startedAt: minutesAgo(45).getTime() / 1000,
  });
  const up = jobCatchUp(quiet, [], {
    now: NOW,
    quietLimits: { code: 20 * 60_000, research: 0, automation: 0, agent: 0 },
  });
  t.is(up.threads[0].tag, 'blocked');
  t.regex(up.threads[0].detail, /no tool calls.*for 40 min/);
});

test('one next move: what is blocked, then what is still running, then read', t => {
  t.is(
    nextMove(
      [],
      [
        { name: 'A', tag: 'running', detail: 'working' },
        { name: 'B', tag: 'blocked', detail: 'tsc failed' },
      ]
    ),
    'Look at B: tsc failed'
  );
  t.is(
    nextMove([], [{ name: 'A', tag: 'running', detail: 'working' }]),
    'Nothing needs you now; 1 thread is still running.'
  );
  t.is(
    nextMove([], [{ name: 'A', tag: 'done', detail: 'PR #1' }]),
    'Everything has ended: read the results above.'
  );
});

test('the text reads waiting first, then threads, then the next move', t => {
  const text = catchUpText({
    waiting: [
      {
        question: 'Merge PR #12?',
        pick: 'Merge',
        options: ['Merge', 'Hold'],
        evidence: 'CI green',
        from: 'Fix sync',
      },
    ],
    threads: [{ name: 'Fix sync', tag: 'waiting on you', detail: '1 open' }],
    next: 'Decide: Merge PR #12?',
  });
  t.is(
    text,
    [
      'Waiting on you (1):',
      '1. Merge PR #12?',
      '   Pick: Merge · Options: Merge / Hold',
      '   Evidence: CI green',
      '   From: Fix sync',
      '',
      'Threads:',
      '- [waiting on you] Fix sync: 1 open',
      '',
      'Next: Decide: Merge PR #12?',
    ].join('\n')
  );
  t.true(
    catchUpText({ waiting: [], threads: [], next: 'x' }).startsWith(
      'Waiting on you: nothing.'
    )
  );
});
