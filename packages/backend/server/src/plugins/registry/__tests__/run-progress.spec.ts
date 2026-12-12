import test from 'ava';

import {
  QUIET_MAX_MS,
  QUIET_MIN_MS,
  quietLimit,
  quietLimits,
  runKind,
  sideEffects,
} from '../run-progress';

const at = (minute: number) =>
  new Date(Date.UTC(2026, 11, 11, 12, minute)).toISOString();
const line = (minute: number, text: string) => `[${at(minute)}] ${text}\n`;
const min = 60_000;

test('the kind of a run: code, research, automation, or another agent', t => {
  t.is(runKind({ kind: 'agent', model: 'workflow' }), 'code');
  t.is(runKind({ kind: 'agent', model: 'claude-code' }), 'code');
  t.is(runKind({ kind: 'agent', model: 'research' }), 'research');
  t.is(runKind({ kind: 'automation', model: null }), 'automation');
  t.is(runKind({ kind: 'agent', model: 'claude' }), 'agent');
  t.is(runKind({ model: null }), 'agent');
});

test('tool calls, commits, note writes and questions are side effects; text is not', t => {
  const log =
    line(0, '▶ started · model opus · /repo') +
    line(1, 'I will look at the sync code first.') +
    line(2, '→ Read  {"file_path":"/repo/a.ts"}') +
    line(2, '  ← export const a = 1') +
    line(3, '→ Bash  {"command":"git commit -m \\"fix sync\\""}') +
    line(
      4,
      '    ↳ → mcp__notesgraph__update_task  {"docId":"d","blockId":"b"}'
    ) +
    line(5, '? asking you: Which repo?  (answer in NotesGraph)') +
    line(6, '→ Bash  {"command":"scripts/task-git.sh commit \\"x\\""}') +
    line(7, 'Still thinking about the approach.') +
    line(8, 'Summary: going well.');
  const effects = sideEffects(log, 'code');
  t.deepEqual(
    { ...effects, lastAt: effects.lastAt?.toISOString() },
    {
      toolCalls: 4,
      commits: 2,
      noteWrites: 1,
      questions: 1,
      lastAt: at(6),
    }
  );
});

test('a log of only text and results has no side effects', t => {
  const effects = sideEffects(
    line(0, 'Thinking.') + line(1, '  ← ok') + line(2, 'Status: still working'),
    'research'
  );
  t.like(effects, { toolCalls: 0, commits: 0, noteWrites: 0, questions: 0 });
  t.is(effects.lastAt, null);
});

test("an automation's output lines are its side effects", t => {
  const effects = sideEffects(
    line(0, 'fetched 3 items') + line(4, 'wrote the summary'),
    'automation'
  );
  t.is(effects.lastAt?.toISOString(), at(4));
});

test('the quiet limit is the median run of the kind, held to 10 to 30 minutes', t => {
  t.is(QUIET_MIN_MS, 10 * min);
  t.is(QUIET_MAX_MS, 30 * min);
  // Too few past runs to go on: the old silent limit.
  t.is(quietLimit([5 * min, 6 * min]), QUIET_MAX_MS);
  t.is(quietLimit([12, 14, 16, 18, 20].map(m => m * min)), 16 * min);
  t.is(quietLimit([1, 2, 2, 3, 4].map(m => m * min)), QUIET_MIN_MS);
  t.is(quietLimit([60, 70, 80, 90, 100].map(m => m * min)), QUIET_MAX_MS);
});

test('quiet limits come per kind from the past runs of each kind', t => {
  const runs = [
    ...[12, 14, 16, 18, 20].map(m => ({
      kind: 'agent',
      model: 'research',
      ms: m * min,
    })),
    ...[1, 1, 1, 1, 1].map(m => ({
      kind: 'automation',
      model: null,
      ms: m * min,
    })),
    { kind: 'agent', model: 'workflow', ms: 50 * min },
  ];
  t.deepEqual(quietLimits(runs), {
    research: 16 * min,
    automation: QUIET_MIN_MS,
    code: QUIET_MAX_MS,
    agent: QUIET_MAX_MS,
  });
});
