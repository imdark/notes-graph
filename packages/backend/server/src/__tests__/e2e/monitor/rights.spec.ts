import { randomUUID } from 'node:crypto';

import Sinon from 'sinon';

import { WorkspaceRole } from '../../../models';
import { MonitorService } from '../../../plugins/monitor/service';
import { RegistryJobService } from '../../../plugins/registry';
import { Mockers } from '../../mocks';
import { app, e2e } from '../test';

/** What each kind of monitor needs from the person who makes and runs it. */

const URL_CHECK = {
  kind: 'check',
  source: 'url',
  spec: { url: 'https://example.com' },
};
const ELSEWHERE = {
  command: {
    kind: 'check',
    source: 'command',
    deviceKey: 'mac',
    spec: { command: 'echo 42' },
  },
  automation: {
    kind: 'check',
    source: 'automation',
    spec: { automationId: 'auto-1' },
  },
  agent: {
    kind: 'agent',
    deviceKey: 'mac',
    spec: { instructions: 'Count the open issues' },
  },
};
const REFUSED = /needs the right to change this workspace's settings/;

const definition = (over: Record<string, unknown>) => ({
  name: 'EUR',
  docId: randomUUID(),
  blockId: 'blk',
  intervalMinutes: 60,
  ...over,
});

async function setup() {
  const owner = await app.create(Mockers.User);
  const workspace = await app.create(Mockers.Workspace, {
    owner: { id: owner.id },
  });
  const join = async (type?: WorkspaceRole) => {
    const user = await app.create(Mockers.User);
    await app.create(Mockers.WorkspaceUser, {
      userId: user.id,
      workspaceId: workspace.id,
      ...(type === undefined ? {} : { type }),
    });
    return user;
  };
  return {
    owner,
    admin: await join(WorkspaceRole.Admin),
    member: await join(),
    workspace,
    url: `/api/workspaces/${workspace.id}/monitors`,
  };
}

e2e.afterEach.always(() => Sinon.restore());

e2e.serial('a member makes and runs a URL check', async t => {
  const { member, url } = await setup();
  await app.login(member);
  const made = await app.POST(url).send(definition(URL_CHECK));
  t.is(made.status, 201);
  const one = `${url}/${made.body.monitor.id}`;
  t.is((await app.POST(`${one}/run`)).status, 201);
  t.is((await app.PATCH(one).send({ name: 'USD' })).status, 200);
});

e2e.serial('a member makes no monitor that runs elsewhere', async t => {
  const { member, url } = await setup();
  await app.login(member);
  for (const [what, over] of Object.entries(ELSEWHERE)) {
    const res = await app.POST(url).send(definition(over));
    t.is(res.status, 403, what);
    t.regex(res.body.message, REFUSED, what);
  }
  t.deepEqual((await app.GET(url)).body.monitors, []);
});

e2e.serial('a member turns no URL check into one of them', async t => {
  const { member, url } = await setup();
  await app.login(member);
  const made = await app.POST(url).send(definition(URL_CHECK));
  for (const [what, over] of Object.entries(ELSEWHERE)) {
    const res = await app.PATCH(`${url}/${made.body.monitor.id}`).send(over);
    t.is(res.status, 403, what);
  }
  const [kept] = (await app.GET(url)).body.monitors;
  t.is(kept.source, 'url');
});

e2e.serial('the owner and an admin make and run all of them', async t => {
  const { owner, admin, url } = await setup();
  for (const user of [owner, admin]) {
    await app.login(user);
    for (const [what, over] of Object.entries(ELSEWHERE)) {
      const made = await app.POST(url).send(definition(over));
      t.is(made.status, 201, what);
      const run = await app.POST(`${url}/${made.body.monitor.id}/run`);
      t.is(run.status, 201, what);
    }
  }
});

e2e.serial(
  'an admin made a member can stop and delete a monitor, not run it',
  async t => {
    const { admin, workspace, url } = await setup();
    await app.login(admin);
    const made = await app.POST(url).send(definition(ELSEWHERE.command));
    const { id } = made.body.monitor;
    await app.models.workspaceUser.set(
      workspace.id,
      admin.id,
      WorkspaceRole.Collaborator
    );
    const enqueue = Sinon.stub(
      app.get(RegistryJobService, { strict: false }),
      'enqueue'
    ).resolves({ id: 'job-1' } as any);

    // The poll still finds it: the run fails, and queues nothing.
    await app.get(MonitorService, { strict: false }).run({ monitorId: id });
    t.false(enqueue.called);
    t.regex((await app.GET(url)).body.monitors[0].lastError, REFUSED);

    const one = `${url}/${id}`;
    t.is((await app.POST(`${one}/run`)).status, 403);
    t.is((await app.PATCH(one).send({ spec: { command: 'id' } })).status, 403);
    t.is((await app.PATCH(one).send({ enabled: true })).status, 403);
    t.is(
      (await app.PATCH(one).send({ enabled: false, spec: { command: 'id' } }))
        .status,
      403
    );
    const stopped = await app.PATCH(one).send({ enabled: false });
    t.is(stopped.status, 200);
    t.false(stopped.body.monitor.enabled);
    t.is(stopped.body.monitor.spec.command, 'echo 42');
    t.is((await app.DELETE(one)).status, 200);
  }
);
