import test from 'ava';

import { comparableContext } from '../duplicate-starts';

/** Two starts of one task: what their contexts may differ in and still match. */

test("a task's status, however it is written, is not part of the request", t => {
  const asked = (status: string, line: string) =>
    comparableContext(`Note: Plan\n\nStatus: ${status}\n\n${line}`);
  const plain = asked('[ ]', '[ ] Ship it');
  t.is(asked('QUEUED (queued for you; not done yet)', 'QUEUED Ship it'), plain);
  t.is(asked('[-]', '[-] Ship it'), plain);
  t.not(asked('[ ]', '[ ] Ship it today'), plain);
});

test('a task list matches while its tasks move on, not once one is added', t => {
  const list = (open: number, all: number, ...lines: string[]) =>
    comparableContext(
      [
        `## Task list: ${open} of ${all} not done yet (docId: d)`,
        ...lines,
      ].join('\n')
    );
  const first = list(2, 2, '- [ ] One (blockId: a)', '- [ ] Two (blockId: b)');
  t.is(list(1, 2, '- [x] One (blockId: a)', '- [-] Two (blockId: b)'), first);
  t.not(
    list(3, 3, '- [ ] One (blockId: a)', '- [ ] Two (blockId: b)', '- [ ] C'),
    first
  );
});

test('which agent asked for a subtask is not part of the request', t => {
  const by = (who: string) =>
    comparableContext(
      `Do X\nStarted by ${who}, which follows this run with agent_run_status.`
    );
  t.is(by('the agent "A" (run 1)'), by('another agent'));
  t.not(comparableContext('Started by hand'), comparableContext(''));
});

test('a word that only looks like a status stays', t => {
  t.is(comparableContext('DONENESS check'), 'DONENESS check');
  t.is(comparableContext('API docs'), 'API docs');
});
