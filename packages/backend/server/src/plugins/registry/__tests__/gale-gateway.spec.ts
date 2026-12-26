import test, { type ExecutionContext } from 'ava';

import { GaleGateway } from '../gale-gateway';

/**
 * A gateway on a server that records what it sends where, with sockets
 * placed in rooms as `join` puts them.
 */
const setup = () => {
  const sent: { to: string; event: string; body: any }[] = [];
  const rooms = new Map<string, any[]>();
  const server = {
    to: (room: string) => ({
      emit: (event: string, body: unknown) => {
        sent.push({ to: room, event, body });
      },
    }),
    in: (room: string) => ({
      fetchSockets: async () => rooms.get(room) ?? [],
    }),
  };
  const gateway = new GaleGateway(
    { user: () => ({ workspace: () => ({ assert: async () => {} }) }) } as any,
    { registry: { enabled: true } } as any
  );
  (gateway as any).server = server;
  const socket = (id: string) => {
    const s: any = {
      id,
      data: {},
      join: async (room: string) => {
        rooms.set(room, [...(rooms.get(room) ?? []), s]);
      },
    };
    return s;
  };
  return { gateway, sent, socket };
};

const user = { id: 'u' } as any;

const refused = async (t: ExecutionContext, answer: Promise<unknown>) => {
  t.truthy(((await answer) as { error?: unknown }).error);
};

test('a call goes to the Gale used last, saying who asked; its answer goes back there', async t => {
  const { gateway, sent, socket } = setup();
  const mac = socket('mac-1');
  const phone = socket('phone-1');
  const agent = socket('agent-1');
  await gateway.hello(user, mac, {
    workspaceId: 'w',
    name: 'laptop',
    platform: 'mac',
  });
  await new Promise(r => setTimeout(r, 5));
  await gateway.hello(user, phone, {
    workspaceId: 'w',
    name: 'phone',
    platform: 'android',
  });

  const listed: any = await gateway.list(user, { workspaceId: 'w' });
  t.deepEqual(
    listed.data.gales.map((g: any) => g.name),
    ['phone', 'laptop']
  );

  const asked: any = await gateway.call(user, agent, {
    workspaceId: 'w',
    op: 'show',
    args: { path: '/a' },
  });
  t.is(asked.data.gale.name, 'phone');
  t.deepEqual(sent.at(-1), {
    to: 'phone-1',
    event: 'gale:call',
    body: {
      callId: asked.data.callId,
      from: 'agent-1',
      op: 'show',
      args: { path: '/a' },
    },
  });

  await gateway.reply(user, phone, {
    workspaceId: 'w',
    callId: asked.data.callId,
    to: 'agent-1',
    ok: true,
    data: { shown: true },
  });
  t.deepEqual(sent.at(-1), {
    to: 'agent-1',
    event: 'gale:reply',
    body: {
      callId: asked.data.callId,
      gale: 'phone-1',
      ok: true,
      data: { shown: true },
      error: undefined,
    },
  });
});

test('a Gale is called by name or platform, and an unknown one is refused', async t => {
  const { gateway, sent, socket } = setup();
  const mac = socket('mac-1');
  const agent = socket('agent-1');
  await gateway.hello(user, mac, {
    workspaceId: 'w',
    name: 'laptop',
    platform: 'mac',
  });
  const byName: any = await gateway.call(user, agent, {
    workspaceId: 'w',
    gale: 'LAPTOP',
    op: 'state',
  });
  t.is(byName.data.gale.id, 'mac-1');
  const byPlatform: any = await gateway.call(user, agent, {
    workspaceId: 'w',
    gale: 'mac',
    op: 'state',
  });
  t.is(byPlatform.data.gale.id, 'mac-1');
  const before = sent.length;
  await refused(
    t,
    gateway.call(user, agent, { workspaceId: 'w', gale: 'tablet', op: 'state' })
  );
  t.is(sent.length, before);
});

test('with no Gale open, or a bad op, nothing is sent', async t => {
  const { gateway, sent, socket } = setup();
  const agent = socket('agent-1');
  await refused(
    t,
    gateway.call(user, agent, { workspaceId: 'w', op: 'state' })
  );
  await gateway.hello(user, socket('mac-1'), {
    workspaceId: 'w',
    name: 'laptop',
  });
  await refused(
    t,
    gateway.call(user, agent, { workspaceId: 'w', op: 'Rm -rf' })
  );
  t.deepEqual(sent, []);
});

test('an answer is taken only from a Gale, and given only to a socket that called', async t => {
  const { gateway, sent, socket } = setup();
  const mac = socket('mac-1');
  await gateway.hello(user, mac, { workspaceId: 'w', name: 'laptop' });
  // Not a Gale.
  await refused(
    t,
    gateway.reply(user, socket('x'), {
      workspaceId: 'w',
      callId: 'c',
      to: 'agent-1',
      ok: true,
    })
  );
  // A socket that never called.
  const answer: any = await gateway.reply(user, mac, {
    workspaceId: 'w',
    callId: 'c',
    to: 'stranger',
    ok: true,
  });
  t.false(answer.data.ok);
  t.deepEqual(sent, []);
});

test('a Gale of another workspace is not listed or called', async t => {
  const { gateway, socket } = setup();
  await gateway.hello(user, socket('other-1'), {
    workspaceId: 'v',
    name: 'laptop',
  });
  const listed: any = await gateway.list(user, { workspaceId: 'w' });
  t.deepEqual(listed.data.gales, []);
  await refused(
    t,
    gateway.call(user, socket('agent-1'), { workspaceId: 'w', op: 'state' })
  );
});
