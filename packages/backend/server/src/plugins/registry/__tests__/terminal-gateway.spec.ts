import test, { type ExecutionContext } from 'ava';

import { AiSessionService } from '../ai-sessions';
import { TerminalGateway } from '../terminal-gateway';
import { TerminalSessionService } from '../terminal-sessions';

/**
 * A gateway on a server that records what it sends to which room, with
 * sockets placed in rooms by hand.
 */
const setup = () => {
  const sent: { to: string; event: string; body: any }[] = [];
  const rooms = new Map<string, { id: string }[]>();
  const server = {
    to: (room: string) => ({
      emit: (event: string, body: unknown) => {
        sent.push({ to: room, event, body });
      },
    }),
    in: (room: string) => ({
      fetchSockets: async () => rooms.get(room) ?? [],
    }),
    sockets: { adapter: { rooms: new Map() } },
  };
  const sessions = new TerminalSessionService();
  const aiSessions = new AiSessionService();
  const gateway = new TerminalGateway(
    sessions,
    {} as any,
    { user: () => ({ workspace: () => ({ assert: async () => {} }) }) } as any,
    { registry: { enabled: true } } as any,
    aiSessions
  );
  (gateway as any).server = server;
  const session = sessions.open({
    workspaceId: 'w',
    deviceKey: 'box',
    userId: 'u',
    harness: 'claude',
  });
  const view = `terminal:view:w:${session.id}`;
  const viewer = { id: 'viewer-1', rooms: new Set([view]), data: {} };
  rooms.set(view, [viewer]);
  const device = {
    id: 'device-1',
    rooms: new Set<string>(),
    data: { terminalDevice: { workspaceId: 'w', deviceKey: 'box' } },
  };
  const ref = { workspaceId: 'w', sessionId: session.id };
  return { gateway, sessions, aiSessions, sent, session, viewer, device, ref };
};

const user = { id: 'u' } as any;

/** The gateway answers a refused message with `{ error }`; it doesn't throw. */
const refused = async (t: ExecutionContext, answer: Promise<unknown>) => {
  t.truthy(((await answer) as { error?: unknown }).error);
};

test("a viewer's signal reaches the session's device, saying who to answer", async t => {
  const { gateway, sent, session, viewer, ref } = setup();
  await gateway.signal(user, viewer as any, { ...ref, data: { type: 'want' } });
  t.deepEqual(sent, [
    {
      to: 'terminal:device:w:box',
      event: 'terminal:signal',
      body: {
        sessionId: session.id,
        viewer: 'viewer-1',
        data: { type: 'want' },
      },
    },
  ]);
});

test('only a socket watching the session may ask for a channel', async t => {
  const { gateway, sent, ref } = setup();
  const stranger = { id: 'x', rooms: new Set<string>(), data: {} };
  await refused(
    t,
    gateway.signal(user, stranger as any, { ...ref, data: { type: 'want' } })
  );
  t.is(sent.length, 0);
});

test("the device's answer goes to that viewer alone", async t => {
  const { gateway, sent, session, device, ref } = setup();
  const data = { type: 'offer', sdp: 'v=0', iceServers: [] };
  const ack = await gateway.deviceSignal(user, device as any, {
    ...ref,
    viewer: 'viewer-1',
    data,
  });
  t.deepEqual(ack, { data: { ok: true } });
  t.deepEqual(sent, [
    {
      to: 'viewer-1',
      event: 'terminal:signal',
      body: { sessionId: session.id, data },
    },
  ]);
});

test('a device signals only for its own sessions, to their viewers', async t => {
  const { gateway, sent, device, ref } = setup();
  const data = { type: 'offer', sdp: 'v=0' };

  // A socket that is not watching the session is told nothing.
  const ack = await gateway.deviceSignal(user, device as any, {
    ...ref,
    viewer: 'someone-else',
    data,
  });
  t.deepEqual(ack, { data: { ok: false } });

  // Another device, or a socket that never attached as one.
  const other = {
    ...device,
    data: { terminalDevice: { workspaceId: 'w', deviceKey: 'other-box' } },
  };
  await refused(
    t,
    gateway.deviceSignal(user, other as any, {
      ...ref,
      viewer: 'viewer-1',
      data,
    })
  );
  await refused(
    t,
    gateway.deviceSignal(user, { ...device, data: {} } as any, {
      ...ref,
      viewer: 'viewer-1',
      data,
    })
  );
  t.is(sent.length, 0);
});

test('a signal is an object of a sane size', async t => {
  const { gateway, sent, viewer, ref } = setup();
  await refused(
    t,
    gateway.signal(user, viewer as any, { ...ref, data: 'offer' })
  );
  await refused(
    t,
    gateway.signal(user, viewer as any, {
      ...ref,
      data: { type: 'answer', sdp: 'x'.repeat(70_000) },
    })
  );
  t.is(sent.length, 0);
});

test('output is relayed at the offset the device numbered it', async t => {
  const { gateway, sent, session, ref } = setup();
  await gateway.deviceOutput(user, { ...ref, data: 'hello', offset: 0 });
  await gateway.deviceOutput(user, { ...ref, data: 'later', offset: 50 });
  // An older device sends no offset: it follows on.
  await gateway.deviceOutput(user, { ...ref, data: '!' });
  const out = sent
    .filter(m => m.event === 'terminal:output')
    .map(m => [m.to, m.body.offset, m.body.data]);
  const room = `terminal:view:w:${session.id}`;
  t.deepEqual(out, [
    [room, 0, 'hello'],
    [room, 50, 'later'],
    [room, 55, '!'],
  ]);
});

test('output is taken in the order it was sent, however long each check takes', async t => {
  const { gateway, sent, sessions, session, ref } = setup();
  // The check for the first piece takes longer than the one for the second.
  const delays = [30, 0];
  (gateway as any).ac = {
    user: () => ({
      workspace: () => ({
        assert: () =>
          new Promise(resolve => setTimeout(resolve, delays.shift() ?? 0)),
      }),
    }),
  };
  await Promise.all([
    gateway.deviceOutput(user, { ...ref, data: '\x07\r\n', offset: 0 }),
    gateway.deviceOutput(user, { ...ref, data: 'bin/ lib/', offset: 3 }),
  ]);
  const out = sent
    .filter(m => m.event === 'terminal:output')
    .map(m => [m.body.offset, m.body.data]);
  t.deepEqual(out, [
    [0, '\x07\r\n'],
    [3, 'bin/ lib/'],
  ]);
  t.is(sessions.snapshot('w', session.id)?.data, '\x07\r\nbin/ lib/');
});

// ── sessions people started on a device themselves (`wf ai`) ───────────────

const own = (aiSessions: AiSessionService, deviceKey = 'box') => {
  aiSessions.report('w', { id: 'own-12345678', harness: 'claude', deviceKey });
  return { workspaceId: 'w', sessionId: 'own-12345678' };
};

test("a viewer's signal for a wf ai session reaches its device", async t => {
  const { gateway, aiSessions, sent, viewer } = setup();
  const ref = own(aiSessions);
  const data = { type: 'want', kind: 'terminal' };
  const ack = await gateway.aiSignal(user, viewer as any, { ...ref, data });
  t.deepEqual(ack, { data: { ok: true } });
  t.deepEqual(sent, [
    {
      to: 'terminal:device:w:box',
      event: 'ai:signal',
      body: { sessionId: 'own-12345678', viewer: 'viewer-1', data },
    },
  ]);
  await refused(
    t,
    gateway.aiSignal(user, viewer as any, {
      workspaceId: 'w',
      sessionId: 'no-such-session',
      data,
    })
  );
  t.is(sent.length, 1);
});

test('the device answers only a viewer that asked it', async t => {
  const { gateway, aiSessions, sent, viewer, device } = setup();
  const ref = own(aiSessions);
  const offer = { type: 'offer', sdp: 'v=0', iceServers: [] };

  // Nobody asked yet.
  t.deepEqual(
    await gateway.aiDeviceSignal(user, device as any, {
      ...ref,
      viewer: 'viewer-1',
      data: offer,
    }),
    { data: { ok: false } }
  );
  t.is(sent.length, 0);

  await gateway.aiSignal(user, viewer as any, {
    ...ref,
    data: { type: 'want', kind: 'terminal' },
  });
  // Not to another socket than the one that asked.
  t.deepEqual(
    await gateway.aiDeviceSignal(user, device as any, {
      ...ref,
      viewer: 'someone-else',
      data: offer,
    }),
    { data: { ok: false } }
  );
  t.deepEqual(
    await gateway.aiDeviceSignal(user, device as any, {
      ...ref,
      viewer: 'viewer-1',
      data: offer,
    }),
    { data: { ok: true } }
  );
  t.deepEqual(sent[1], {
    to: 'viewer-1',
    event: 'ai:signal',
    body: { sessionId: 'own-12345678', data: offer },
  });
});

test('only the device a wf ai session runs on signals for it', async t => {
  const { gateway, aiSessions, sent, viewer, device } = setup();
  const ref = own(aiSessions);
  await gateway.aiSignal(user, viewer as any, {
    ...ref,
    data: { type: 'want', kind: 'terminal' },
  });
  const signal = {
    ...ref,
    viewer: 'viewer-1',
    data: { type: 'offer', sdp: 'v=0' },
  };
  const other = {
    ...device,
    data: { terminalDevice: { workspaceId: 'w', deviceKey: 'other-box' } },
  };
  await refused(t, gateway.aiDeviceSignal(user, other as any, signal));
  await refused(
    t,
    gateway.aiDeviceSignal(user, { ...device, data: {} } as any, signal)
  );
  t.is(sent.length, 1);
});

test('a session is renamed, and those listing sessions are told', async t => {
  const { gateway, sessions, sent, ref } = setup();
  const answer = (await gateway.rename(user, {
    ...ref,
    name: 'Fixing the tests',
  })) as { data: { session: { name: string | null } } };
  t.is(answer.data.session.name, 'Fixing the tests');
  t.is(sessions.get('w', ref.sessionId)?.name, 'Fixing the tests');
  // (The list goes out once the online devices are known.)
  await new Promise(resolve => setTimeout(resolve, 0));
  const told = sent.find(s => s.event === 'terminal:sessions');
  t.is(told?.to, 'terminal:watch:w');
  t.is(told?.body.sessions[0].name, 'Fixing the tests');
  await refused(t, gateway.rename(user, { ...ref, sessionId: 'nope' }));
});

test('only its device says where a session works now; viewers are told', async t => {
  const { gateway, sessions, sent, device, ref } = setup();
  const place = { ...ref, cwd: '/code/app-wt', conversation: 'conv-1' };
  const other = {
    ...device,
    data: { terminalDevice: { workspaceId: 'w', deviceKey: 'other-box' } },
  };
  await refused(t, gateway.devicePlace(user, other as any, place));
  t.is(sent.length, 0);

  await gateway.devicePlace(user, device as any, place);
  t.is(sessions.get('w', ref.sessionId)?.cwd, '/code/app-wt');
  t.is(sessions.get('w', ref.sessionId)?.conversation, 'conv-1');
  t.true(sent.some(s => s.event === 'terminal:status'));
});
