import { PrismaClient } from '@prisma/client';
import ava, { TestFn } from 'ava';

import { Models } from '../../models';
import { AutomationController } from '../../plugins/automations/controller';
import { AutomationService } from '../../plugins/automations/service';
import { RegistryJobService } from '../../plugins/registry/jobs';
import { createTestingModule, type TestingModule } from '../utils';

/**
 * A failed automation run's retry waiting its turn, against a real database:
 * when a runner gets it, what else on the device it holds up (nothing), and
 * what stops it while it waits.
 */

interface Context {
  module: TestingModule;
  db: PrismaClient;
  models: Models;
}

const test = ava as TestFn<Context>;
const MINUTE = 60_000;
const device = 'laptop';

let userId: string;
let workspaceId: string;

test.before(async t => {
  const module = await createTestingModule();
  t.context.module = module;
  t.context.db = module.get(PrismaClient);
  t.context.models = module.get(Models);
});

test.beforeEach(async t => {
  await t.context.module.initTestingDB();
  const { models, db } = t.context;
  userId = (await models.user.create({ email: 'retry@notesgraph.com' })).id;
  workspaceId = (await models.workspace.create(userId)).id;
  await db.registryDevice.create({
    data: {
      workspaceId,
      key: device,
      name: device,
      host: device,
      agentTarget: true,
    },
  });
});

test.after.always(async t => {
  await t.context.module.close();
});

async function setup(t: { context: Context }, maxRetries = 5) {
  const { models, db } = t.context;
  const pending: Promise<void>[] = [];
  const event = {
    emit: (name: string, payload: any) => {
      if (name === 'registry.job.finished') {
        pending.push(automations.onJobFinished(payload));
      }
    },
  };
  const jobs = new RegistryJobService(models, undefined, event as any);
  const automations = new AutomationService(models, jobs);
  const allowAll: any = {
    user: () => ({ workspace: () => ({ assert: async () => {} }) }),
  };
  const controller = new AutomationController(allowAll, models, automations);
  const automation = await models.automation.create({
    workspaceId,
    createdBy: userId,
    name: 'Nightly',
    triggers: [{ type: 'manual' }],
    maxRetries,
  } as any);
  const version = await models.automation.addVersion(
    automation.id,
    'return 1',
    userId
  );
  await models.automation.deploy(automation.id, device, version.id, userId);

  const claim = async () =>
    (
      await jobs.claimNext(workspaceId, device, 'runner', 60, [
        'agent',
        'automation',
      ])
    ).job;
  /** The runner takes the next job and reports it failed. */
  const failNext = async () => {
    const job = await claim();
    if (!job) throw new Error('nothing to claim');
    await jobs.report(workspaceId, job.id, { status: 'error', error: 'boom' });
    await Promise.all(pending.splice(0));
  };
  const waiting = async () => {
    const [run] = await db.automationRun.findMany({
      where: { automationId: automation.id, status: 'queued' },
    });
    const job = await db.registryJob.findUniqueOrThrow({
      where: { id: run.jobId as string },
    });
    return { run, job };
  };
  /** Let the time a job waits for pass. */
  const passWait = (jobId: string) =>
    db.registryJob.update({
      where: { id: jobId },
      data: { runAfter: new Date(Date.now() - 1000) },
    });
  return {
    jobs,
    automations,
    controller,
    automation,
    claim,
    failNext,
    waiting,
    passWait,
  };
}

test('no runner gets a retry before its wait is over', async t => {
  const s = await setup(t);
  await s.automations.start(s.automation, { type: 'manual' });
  const waits: number[] = [];
  for (let attempt = 1; attempt <= 5; attempt++) {
    const failedAt = Date.now();
    await s.failNext();
    const { run, job } = await s.waiting();
    t.is(run.attempt, attempt + 1);
    waits.push(
      Math.round(((job.runAfter?.getTime() ?? failedAt) - failedAt) / MINUTE)
    );
    t.is(await s.claim(), null, `attempt ${attempt + 1} was handed out early`);
    await s.passWait(job.id);
  }
  t.log(`minutes before each retry: ${waits.join(', ')}`);
  t.deepEqual(waits, [1, 5, 15, 15, 15]);
  await s.failNext();
  t.is(await s.claim(), null, 'no attempts are left');
});

test('a waiting retry does not hold up agent runs on its device', async t => {
  const s = await setup(t);
  await s.automations.start(s.automation, { type: 'manual' });
  await s.failNext();
  await s.waiting();
  const run = await s.jobs.enqueue(workspaceId, userId, device, {
    instructions: 'go',
  });
  t.is(run.runAfter, null);
  t.is((await s.claim())?.id, run.id);
});

test('an automation job put back for the session limit still holds the queue', async t => {
  const s = await setup(t);
  await s.automations.start(s.automation, { type: 'manual' });
  const job = await s.claim();
  await s.jobs.report(workspaceId, job?.id as string, {
    status: 'error',
    error: `Claude AI usage limit reached|${Math.floor(Date.now() / 1000) + 600}`,
  });
  const run = await s.jobs.enqueue(workspaceId, userId, device, {
    instructions: 'go',
  });
  t.truthy(run.runAfter);
});

for (const [how, stop] of [
  [
    'turned off',
    (c: AutomationController, id: string) =>
      c.update({ id: userId } as any, workspaceId, id, { enabled: false }),
  ],
  [
    'deleted',
    (c: AutomationController, id: string) =>
      c.remove({ id: userId } as any, workspaceId, id),
  ],
  [
    'taken off the device',
    (c: AutomationController, id: string) =>
      c.undeploy({ id: userId } as any, workspaceId, id, device),
  ],
] as const) {
  test(`an automation ${how} does not run its waiting retry`, async t => {
    const { db } = t.context;
    const s = await setup(t);
    await s.automations.start(s.automation, { type: 'manual' });
    await s.failNext();
    const { run, job } = await s.waiting();
    await stop(s.controller, s.automation.id);
    await s.passWait(job.id);
    t.is(await s.claim(), null);
    const after = await db.automationRun.findUnique({ where: { id: run.id } });
    t.is(after?.status, how === 'deleted' ? undefined : 'cancelled');
  });
}

test('an edit that leaves the automation on keeps its waiting retry', async t => {
  const s = await setup(t);
  await s.automations.start(s.automation, { type: 'manual' });
  await s.failNext();
  const { job } = await s.waiting();
  await s.controller.update(
    { id: userId } as any,
    workspaceId,
    s.automation.id,
    { name: 'Nightly import' }
  );
  await s.passWait(job.id);
  t.is((await s.claim())?.id, job.id);
});
