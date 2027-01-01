import {
  cancelSubscriptionMutation,
  resumeSubscriptionMutation,
  SubscriptionPlan,
  SubscriptionRecurring,
  updateSubscriptionMutation,
} from '@notesgraph/graphql';
import Sinon from 'sinon';

import { WorkspaceRole } from '../../../models';
import { SubscriptionService } from '../../../plugins/payment/service';
import { Mockers } from '../../mocks';
import { app, e2e } from '../test';

/** Who may cancel, resume or change a workspace's team plan. */

const changed = {
  plan: 'team',
  recurring: 'monthly',
  status: 'active',
  start: new Date(),
  end: null,
} as any;

const CHANGES = {
  cancelSubscription: (workspaceId?: string) =>
    app.gql({
      query: cancelSubscriptionMutation,
      variables: { plan: SubscriptionPlan.Team, workspaceId },
    }),
  resumeSubscription: (workspaceId?: string) =>
    app.gql({
      query: resumeSubscriptionMutation,
      variables: { plan: SubscriptionPlan.Team, workspaceId },
    }),
  updateSubscriptionRecurring: (workspaceId?: string) =>
    app.gql({
      query: updateSubscriptionMutation,
      variables: {
        plan: SubscriptionPlan.Team,
        recurring: SubscriptionRecurring.Yearly,
        workspaceId,
      },
    }),
} as const;
const NAMES = Object.keys(CHANGES) as (keyof typeof CHANGES)[];

function stubService() {
  const service = app.get(SubscriptionService, { strict: false });
  return Object.fromEntries(
    NAMES.map(name => [name, Sinon.stub(service, name).resolves(changed)])
  ) as unknown as Record<keyof typeof CHANGES, Sinon.SinonStub>;
}

async function teamWorkspace() {
  const owner = await app.create(Mockers.User);
  const workspace = await app.create(Mockers.Workspace, {
    owner: { id: owner.id },
  });
  await app.create(Mockers.TeamWorkspace, { id: workspace.id, quantity: 5 });
  return { owner, workspace };
}

e2e.afterEach.always(() => Sinon.restore());

e2e.serial('only the owner changes a team plan', async t => {
  const { owner, workspace } = await teamWorkspace();
  const admin = await app.create(Mockers.User);
  await app.create(Mockers.WorkspaceUser, {
    userId: admin.id,
    workspaceId: workspace.id,
    type: WorkspaceRole.Admin,
  });
  const member = await app.create(Mockers.User);
  await app.create(Mockers.WorkspaceUser, {
    userId: member.id,
    workspaceId: workspace.id,
  });
  const stranger = await app.create(Mockers.User);
  const calls = stubService();

  for (const [who, user] of Object.entries({ stranger, member, admin })) {
    t.is((await app.login(user)).status, 200, who);
    for (const name of NAMES) {
      await t.throwsAsync(
        CHANGES[name](workspace.id),
        { message: /permission to access Space/ },
        `${who} ${name}`
      );
      t.false(calls[name].called, `${who} ${name}`);
    }
  }

  t.is((await app.login(owner)).status, 200);
  for (const name of NAMES) {
    await CHANGES[name](workspace.id);
    t.deepEqual(calls[name].firstCall.args[0], {
      workspaceId: workspace.id,
      plan: 'team',
    });
  }
});

e2e.serial(
  'an owner over the limits, whose workspace is read-only, can still cancel',
  async t => {
    const { owner, workspace } = await teamWorkspace();
    await app.models.workspaceRuntimeState.upsert(workspace.id, {
      readonly: true,
      readonlyReasons: ['storage_overflow'],
      known: true,
    });
    const calls = stubService();

    await app.login(owner);
    await CHANGES.cancelSubscription(workspace.id);
    t.true(calls.cancelSubscription.calledOnce);
  }
);

e2e.serial('a team plan change names its workspace', async t => {
  const { owner } = await teamWorkspace();
  const calls = stubService();
  await app.login(owner);
  for (const name of NAMES) {
    await t.throwsAsync(CHANGES[name](), {
      message: /Workspace id is required/,
    });
    t.false(calls[name].called);
  }
});
