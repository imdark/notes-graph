import test from 'ava';

import { AI_SESSION_TTL_MS, AiSessionService } from '../ai-sessions';
import { SessionNumbers } from '../session-numbers';
import { TerminalSessionService } from '../terminal-sessions';

const report = (
  s: AiSessionService,
  id: string,
  more: Record<string, unknown> = {},
  now = 1_000_000
) => s.report('w', { id, deviceKey: 'mac', harness: 'claude', ...more }, now);

test('a reported session is listed until it ends or goes quiet', t => {
  const s = new AiSessionService();
  report(s, 'session-one', { cwd: '/code/notes', task: 'P-1', startedAt: 500 });
  t.deepEqual(
    s.list('w', 1_000_000).map(x => [x.id, x.cwd, x.task, x.startedAt]),
    [['session-one', '/code/notes', 'P-1', 500]]
  );
  t.deepEqual(s.list('other', 1_000_000), []);

  // Quiet for longer than three reports: gone.
  t.is(s.list('w', 1_000_000 + AI_SESSION_TTL_MS + 1).length, 0);

  report(s, 'session-two');
  t.is(report(s, 'session-two', { ended: true }), null);
  t.deepEqual(s.list('w', 1_000_000), []);
});

test('a session keeps its title and start through later reports', t => {
  const s = new AiSessionService();
  report(s, 'session-one', { title: '◐ Fix the flaky test', startedAt: 500 });
  // The next report read no title, and gives another start: the first stand.
  const later = report(s, 'session-one', { startedAt: 900 }, 1_030_000);
  t.is(later?.title, 'Fix the flaky test');
  t.is(later?.startedAt, 500);
  t.is(later?.seenAt, 1_030_000);
});

test('a report needs an id and a device', t => {
  const s = new AiSessionService();
  t.throws(() => s.report('w', { deviceKey: 'mac' }));
  t.throws(() => s.report('w', { id: 'short', deviceKey: 'mac' }));
  t.throws(() => s.report('w', { id: 'session-one' }));
  t.throws(() => s.report('w', { id: 'session-one', deviceKey: 'a b' }));
});

test('untitled sessions hold the lowest free number of their harness', t => {
  const numbers = new SessionNumbers();
  const ai = new AiSessionService(numbers);
  const terminals = new TerminalSessionService(numbers);
  const open = (harness = 'claude') =>
    terminals.open({
      workspaceId: 'w',
      deviceKey: 'box',
      userId: 'u',
      harness,
    });

  const first = open();
  const second = report(ai, 'session-one');
  const third = open();
  t.deepEqual([first.number, second?.number, third.number], [1, 2, 3]);
  // Each harness, and each workspace, counts on its own.
  t.is(open('codex').number, 1);
  t.is(ai.report('other', { id: 'session-two', deviceKey: 'mac' })?.number, 1);

  // A session keeps its number; one that ends frees it for the next.
  t.is(report(ai, 'session-one')?.number, 2);
  terminals.exit('w', first.id, 0);
  t.is(open().number, 1);
  report(ai, 'session-one', { ended: true });
  t.is(open().number, 2);
});

test('a session says what its agent does, newest first, and who is told', t => {
  const s = new AiSessionService();
  const told: [string | null, string | null, number | null][] = [];
  s.onStateChange(x => told.push([x.state, x.stateMessage, x.stateAt]));
  report(s, 'session-one', {}, 1_000_000);
  t.is(s.list('w', 1_000_000)[0].state, null);
  const asked = s.report(
    'w',
    {
      id: 'session-one',
      deviceKey: 'mac',
      state: 'needs-input',
      stateMessage: 'may I?',
      stateAt: 50,
    },
    1_000_001,
    'user-1'
  );
  t.is(asked?.state, 'needs-input');
  t.is(asked?.userId, 'user-1');
  // The heartbeat says the same again: nobody is told twice.
  report(
    s,
    'session-one',
    { state: 'needs-input', stateMessage: 'may I?', stateAt: 50 },
    1_000_002
  );
  // An older state that crossed a newer one is not taken; nor what is no state.
  report(s, 'session-one', { state: 'working', stateAt: 40 }, 1_000_003);
  report(s, 'session-one', { state: 'asleep', stateAt: 90 }, 1_000_004);
  t.is(s.list('w', 1_000_004)[0].state, 'needs-input');
  // A report without a state keeps it; who reports first stays the one told.
  const kept = s.report(
    'w',
    { id: 'session-one', deviceKey: 'mac' },
    1_000_005,
    'user-2'
  );
  t.is(kept?.state, 'needs-input');
  t.is(kept?.userId, 'user-1');
  report(
    s,
    'session-one',
    { state: 'done', stateMessage: 'All pass.', stateAt: 60 },
    1_000_006
  );
  t.deepEqual(told, [
    ['needs-input', 'may I?', 50],
    ['done', 'All pass.', 60],
  ]);
});

test('a session is where its agent works now, and keeps its conversation', t => {
  const s = new AiSessionService();
  report(s, 'session-one', { cwd: '/code/app' });
  const moved = report(
    s,
    'session-one',
    {
      cwd: '/code/app-wt',
      conversation: 'conv-1',
      conversationCwd: '/code/app',
    },
    1_030_000
  );
  t.is(moved?.cwd, '/code/app-wt');
  t.is(moved?.conversation, 'conv-1');
  t.is(moved?.conversationCwd, '/code/app');
  t.is(
    report(s, 'session-one', { cwd: '/code/app-wt' }, 1_060_000)?.conversation,
    'conv-1'
  );
});
