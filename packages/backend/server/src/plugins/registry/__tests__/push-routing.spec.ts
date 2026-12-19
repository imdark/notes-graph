import test from 'ava';

import { AgentPushService } from '../push';

/** The push service over an in-memory push log, capturing what it would send. */
function setup(pushPolicy: object = {}) {
  const log: {
    id: string;
    userId: string;
    storyKey: string;
    severity: string;
    status: string;
    title: string;
    createdAt: Date;
  }[] = [];
  let clock = new Date('2026-11-28T12:00:00Z');
  const models = {
    userSettings: { get: async () => ({ pushPolicy }) },
    userPushLog: {
      record: async (entry: any) => {
        const row = { id: String(log.length), createdAt: clock, ...entry };
        log.push(row);
        return row;
      },
      pushedSince: async (userId: string, since: Date) =>
        log.filter(
          row =>
            row.userId === userId &&
            row.status !== 'dropped' &&
            row.createdAt >= since
        ),
      usersWithHeld: async () => [
        ...new Set(log.filter(r => r.status === 'held').map(r => r.userId)),
      ],
      listHeld: async (userId: string) =>
        log.filter(r => r.userId === userId && r.status === 'held'),
      markDigested: async (ids: string[]) => {
        for (const row of log) {
          if (ids.includes(row.id)) row.status = 'digested';
        }
      },
      pruneBefore: async () => 0,
    },
  };
  const service = new AgentPushService(
    { registry: {} } as any,
    models as any,
    { baseUrl: 'https://ng.example' } as any
  );
  service.now = () => clock;
  const sent: Record<string, string>[] = [];
  (service as any).send = async (
    _user: string,
    data: Record<string, string>
  ) => {
    sent.push(data);
  };
  const job = (id: string, status = 'done') =>
    ({
      id,
      status,
      createdBy: 'u1',
      agentId: 'agent:coder',
      agentName: 'Coder',
      kind: 'agent',
      workspaceId: 'ws',
      docId: 'd',
      blockId: 'b',
      title: `Task ${id}`,
      result: 'ok',
      error: 'boom',
    }) as any;
  return {
    service,
    log,
    sent,
    job,
    at: (iso: string) => {
      clock = new Date(iso);
      return clock;
    },
  };
}

const alert = (value: string) => ({
  monitorId: 'm1',
  name: 'Price',
  value,
  reason: 'changed',
  workspaceId: 'ws',
  docId: 'd',
  blockId: 'b',
});

test('with no policy, a finished run pushes and is logged as sent', async t => {
  const { service, log, sent, job } = setup();
  await service.runFinished(job('j1'), {});
  t.is(sent.length, 1);
  t.is(sent[0].type, 'agent-finished');
  t.like(log[0], { storyKey: 'run:j1', status: 'sent', severity: 'low' });
});

test('the same monitor reading twice pushes once; a new reading pushes', async t => {
  const { service, sent, log } = setup();
  await service.monitorAlert('u1', alert('42'));
  await service.monitorAlert('u1', alert('42'));
  await service.monitorAlert('u1', alert('43'));
  t.is(sent.length, 2);
  t.deepEqual(
    log.map(r => r.status),
    ['sent', 'dropped', 'sent']
  );
});

test('quiet hours hold pushes, and the digest sends them as one after', async t => {
  const policy = {
    quietHours: { start: '22:00', end: '07:00', timeZone: 'Etc/UTC' },
  };
  const { service, sent, log, job, at } = setup(policy);
  at('2026-11-28T23:00:00Z');
  await service.runFinished(job('j1'), {});
  await service.runFinished(job('j2', 'error'), {});
  t.is(sent.length, 0);
  t.is(await service.sendDigests(at('2026-11-29T03:00:00Z')), 0);

  t.is(await service.sendDigests(at('2026-11-29T07:05:00Z')), 1);
  t.is(sent.length, 1);
  t.like(sent[0], { type: 'monitor-alert', name: '2 notifications waited' });
  t.is(sent[0].reason, '• Task j2: failed\n• Task j1: done');
  t.deepEqual(
    log.map(r => r.status),
    ['digested', 'digested', 'sent']
  );
  // Nothing left to send.
  t.is(await service.sendDigests(at('2026-11-29T07:10:00Z')), 0);
});

test('a question still goes straight out in quiet hours', async t => {
  const policy = {
    quietHours: { start: '00:00', end: '23:59', timeZone: 'Etc/UTC' },
    dailyLimit: 1,
  };
  const { service, sent, log, job } = setup(policy);
  await service.questionAsked(job('j1'), {
    id: 'q1',
    kind: 'question',
    text: 'Which one?',
    detail: null,
    options: [],
  } as any);
  t.is(sent.length, 1);
  t.is(sent[0].type, 'agent-question');
  t.is(log.length, 0);
});

test('past the daily limit, runs wait for the digest', async t => {
  const { service, sent, log, job } = setup({ dailyLimit: 2 });
  await service.runFinished(job('j1'), {});
  await service.runFinished(job('j2'), {});
  await service.runFinished(job('j3'), {});
  t.is(sent.length, 2);
  t.is(log[2].status, 'held');
  // The limit is still full, so the digest waits too.
  t.is(await service.sendDigests(), 0);
});

test('a stuck run pushes once per kind of trouble, opening its note', async t => {
  const { service, sent, job } = setup();
  const stuck = job('j1');
  await service.jobTrouble(
    'u1',
    stuck,
    'silent',
    'nothing in its log for 35 min',
    'high'
  );
  await service.jobTrouble(
    'u1',
    stuck,
    'silent',
    'nothing in its log for 40 min',
    'high'
  );
  await service.jobTrouble(
    'u1',
    stuck,
    'lost',
    'its runner stopped checking in',
    'high'
  );
  t.is(sent.length, 2);
  t.like(sent[0], {
    type: 'monitor-alert',
    monitorId: 'watch:j1',
    name: 'Task j1',
    reason: 'nothing in its log for 35 min',
    docId: 'd',
    blockId: 'b',
  });
});

const session = (state: string, more: object = {}) =>
  ({
    id: 'sess-1',
    workspaceId: 'ws',
    userId: 'u1',
    state,
    stateMessage: 'Claude needs your permission to use Bash',
    stateAt: 100,
    title: 'Fix the flaky test',
    taskTitle: null,
    harness: 'claude',
    number: 1,
    ...more,
  }) as any;

test('a wf session that waits on its person pushes whatever the hour, as one alert per session', async t => {
  const { service, sent, log } = setup({
    quietHours: { start: '00:00', end: '23:59', timeZone: 'UTC' },
  });
  await service.aiSessionState(session('needs-input'));
  t.is(sent.length, 1);
  t.like(sent[0], {
    type: 'monitor-alert',
    monitorId: 'session:sess-1',
    name: 'Fix the flaky test',
    value: 'needs your input',
    reason: 'Claude needs your permission to use Bash',
    workspaceId: 'ws',
    docId: '',
  });
  t.is(log[0].status, 'sent');
  // Done goes through the policy: held in the quiet hours.
  await service.aiSessionState(
    session('done', { stateAt: 200, stateMessage: 'All tests pass.' })
  );
  t.is(sent.length, 1);
  t.is(log[1].status, 'held');
});

test('a wf session pushes nothing while working, without a person, or when turned off', async t => {
  const off = setup({ agentSessions: { needsInput: false } });
  await off.service.aiSessionState(session('needs-input'));
  t.is(off.sent.length, 0);
  await off.service.aiSessionState(
    session('done', { stateAt: 200, title: null, taskTitle: null })
  );
  t.is(off.sent.length, 1);
  t.is(off.sent[0].name, 'claude 1');
  t.is(off.sent[0].value, 'is done');

  const on = setup();
  await on.service.aiSessionState(session('working'));
  await on.service.aiSessionState(session('needs-input', { userId: null }));
  t.is(on.sent.length, 0);
});
