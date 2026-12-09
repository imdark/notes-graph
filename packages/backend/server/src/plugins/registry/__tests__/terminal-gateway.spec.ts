import test, { type ExecutionContext } from 'ava';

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
  const gateway = new TerminalGateway(
    sessions,
    {} as any,
    { user: () => ({ workspace: () => ({ assert: async () => {} }) }) } as any,
    { registry: { enabled: true } } as any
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
  return { gateway, sessions, sent, session, viewer, device, ref };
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
