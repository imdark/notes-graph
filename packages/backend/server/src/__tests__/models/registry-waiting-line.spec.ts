import { PrismaClient } from '@prisma/client';
import ava, { TestFn } from 'ava';

import { Models } from '../../models';
import { RegistryJobService } from '../../plugins/registry/jobs';
import { createTestingModule, type TestingModule } from '../utils';

/**
 * The line agent runs wait in, against a real database: what these check
 * (two starts, two claims, a claim and an expiry at the same moment) only
 * goes wrong between transactions.
 */

interface Context {
  module: TestingModule;
  db: PrismaClient;
  models: Models;
}

const test = ava as TestFn<Context>;
const HOUR = 3_600_000;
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
  userId = (await models.user.create({ email: 'line@notesgraph.com' })).id;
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

function makeService(
  t: { context: Context },
  registry: { maxWaitingRuns?: number; maxWaitMinutes?: number } = {}
) {
  const finished: any[] = [];
  const service = new RegistryJobService(
    t.context.models,
    undefined,
    { emit: (_name: string, event: any) => finished.push(event) } as any,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    {
      registry: { maxWaitingRuns: 100, maxWaitMinutes: 1440, ...registry },
    } as any
  );
  return { service, finished };
}

const onTask = (blockId: string, more: Record<string, unknown> = {}) => ({
  agentId: 'coder',
  instructions: 'Do the task.',
  context: `Note: Plan\n\nStatus: [ ]\n\n[ ] ship ${blockId}`,
  targetKind: 'block',
  docId: 'doc-1',
  blockId,
  taskIds: [blockId],
  ...more,
});

const jobCount = (t: { context: Context }) =>
  t.context.db.registryJob.count({ where: { workspaceId } });

test('ten starts of one task at the same moment share one run', async t => {
  const { service } = makeService(t);
  const jobs = await Promise.all(
    Array.from({ length: 10 }, () =>
      service.enqueue(workspaceId, userId, device, onTask('task-1'))
    )
  );
  t.is(await jobCount(t), 1);
  t.is(new Set(jobs.map(job => job.id)).size, 1);
  t.is(jobs.filter(job => !job.shared).length, 1);
});

test('a start shares a run already going, whatever its task status says now', async t => {
  const { service } = makeService(t);
  const first = await service.enqueue(
    workspaceId,
    userId,
    device,
    onTask('task-1')
  );
  await service.claimNext(workspaceId, device, 'runner');
  const second = await service.enqueue(
    workspaceId,
    userId,
    device,
    onTask('task-1', {
      context: 'Note: Plan\n\nStatus: [-]\n\n[-] ship task-1',
    })
  );
  t.is(second.id, first.id);
  t.is(second.status, 'running');
  t.true(second.shared);
});

test('a start that asks for something else gets a run of its own', async t => {
  const { service } = makeService(t);
  const start = (body: Record<string, unknown>, origin = {}) =>
    service.enqueue(workspaceId, userId, device, body, origin);
  await start(onTask('task-1'));
  const others = [
    await start(onTask('task-2')),
    await start(onTask('task-1', { agentId: 'reviewer' })),
    await start(onTask('task-1', { instructions: 'Only review it.' })),
    await start(onTask('task-1', { context: 'Also fix the header.' })),
    await start(onTask('task-1', { model: 'other' })),
    await start(onTask('task-1', { access: 'read' })),
    await start(onTask('task-1', { agentId: 'plan:coder' })),
    await start(onTask('task-1'), {
      plan: { runId: 'plan-1', stepId: 'step-1' },
    }),
  ];
  t.true(others.every(job => !job.shared));
  // A chat turn or a run on no task is never a duplicate of another.
  await start({ agentId: 'coder', instructions: 'Hi' });
  await start({ agentId: 'coder', instructions: 'Hi' });
  t.is(await jobCount(t), 11);
});

test('once a run has ended, the task can be started again', async t => {
  const { service } = makeService(t);
  const first = await service.enqueue(
    workspaceId,
    userId,
    device,
    onTask('task-1')
  );
  await service.cancel(workspaceId, first.id);
  const again = await service.enqueue(
    workspaceId,
    userId,
    device,
    onTask('task-1')
  );
  t.not(again.id, first.id);
});

test('a full line refuses the next start and says why', async t => {
  const { service } = makeService(t, { maxWaitingRuns: 3 });
  const results = await Promise.allSettled(
    Array.from({ length: 8 }, (_, i) =>
      service.enqueue(workspaceId, userId, device, onTask(`task-${i}`))
    )
  );
  const refused = results.filter(r => r.status === 'rejected');
  t.is(await jobCount(t), 3);
  t.is(refused.length, 5);
  t.regex(
    String((refused[0] as PromiseRejectedResult).reason.message),
    /3 runs are already waiting for 'laptop'/
  );
  // One more start of a waiting task needs no place of its own.
  const [waiting] = await t.context.models.registryJob.list(workspaceId);
  t.true(
    (
      await service.enqueue(
        workspaceId,
        userId,
        device,
        onTask(waiting.blockId as string)
      )
    ).shared
  );
  // A run that starts leaves the line.
  await service.claimNext(workspaceId, device, 'runner');
  await service.enqueue(workspaceId, userId, device, onTask('task-next'));
  t.is(await jobCount(t), 4);
});

test('runners claiming at the same moment stay within the limit', async t => {
  const { service } = makeService(t);
  await t.context.db.registryDevice.updateMany({
    where: { workspaceId, key: device },
    data: { maxJobs: 2 },
  });
  for (let i = 0; i < 8; i++) {
    await service.enqueue(workspaceId, userId, device, onTask(`task-${i}`));
  }
  for (let round = 0; round < 3; round++) {
    await Promise.all(
      Array.from({ length: 8 }, (_, i) =>
        service.claimNext(workspaceId, device, `runner-${i}`)
      )
    );
  }
  t.is(
    await t.context.db.registryJob.count({
      where: { workspaceId, status: 'running' },
    }),
    2
  );
});

test('two runners that both counted the last free slot do not both fill it', async t => {
  const { service } = makeService(t);
  await t.context.db.registryDevice.updateMany({
    where: { workspaceId, key: device },
    data: { maxJobs: 1 },
  });
  for (const id of ['task-1', 'task-2']) {
    await service.enqueue(workspaceId, userId, device, onTask(id));
  }
  const model = t.context.models.registryJob;
  const countHeld = model.countHeld.bind(model);
  // The runner's first look at the slots was before the other one claimed.
  const claimOnStaleCount = (runner: string) => {
    let stale = true;
    model.countHeld = async (...args) => {
      if (!stale) return countHeld(...args);
      stale = false;
      return 0;
    };
    return service.claimNext(workspaceId, device, runner);
  };
  try {
    t.truthy((await claimOnStaleCount('runner-1')).job);
    t.is((await claimOnStaleCount('runner-2')).job, null);
  } finally {
    model.countHeld = countHeld;
  }
});

test('a run that waited past its time is refused; one that started is not', async t => {
  const { service, finished } = makeService(t, { maxWaitMinutes: 60 });
  const { db, models } = t.context;
  const queue = async (name: string) =>
    (await service.enqueue(workspaceId, userId, device, onTask(name))).id;
  const age = (id: string, data: Record<string, unknown> = {}) =>
    db.registryJob.update({
      where: { id },
      data: { waitingSince: new Date(Date.now() - 2 * HOUR), ...data },
    });

  const running = await queue('running');
  await service.claimNext(workspaceId, device, 'runner');
  await age(running);
  // Started, then put back in the queue by the session limit.
  const requeued = await queue('requeued');
  await service.claimNext(workspaceId, device, 'runner');
  await models.registryJob.requeue(
    workspaceId,
    requeued,
    new Date(Date.now() - 2 * HOUR)
  );
  await age(requeued);
  // The rest of a run that started on another device.
  const moved = await queue('moved');
  await age(moved, { movedFrom: 'job-elsewhere' });
  // Held to a session reset that has only just passed.
  const reset = await queue('reset');
  await age(reset, { runAfter: new Date(Date.now() - HOUR / 4) });
  const held = await queue('held');
  await age(held, { status: 'held' });
  const fresh = await queue('fresh');
  const old = await queue('old');
  await age(old);
  finished.length = 0;

  t.is(await service.refuseOverdue(), 1);
  const statusOf = async (id: string) =>
    (await models.registryJob.get(workspaceId, id))?.status;
  t.is(await statusOf(running), 'running');
  for (const id of [requeued, moved, reset, fresh]) {
    t.is(await statusOf(id), 'queued');
  }
  t.is(await statusOf(held), 'held');
  const refused = await models.registryJob.get(workspaceId, old);
  t.is(refused?.status, 'error');
  t.regex(refused?.error ?? '', /waited 1 hour for a free slot on 'laptop'/);
  t.deepEqual(
    finished.map(e => [e.jobId, e.status]),
    [[old, 'error']]
  );
  t.is(await service.refuseOverdue(), 0);
});

test('leaving a hook, or moving to another device, starts the wait afresh', async t => {
  const { service } = makeService(t, { maxWaitMinutes: 60 });
  const { db, models } = t.context;
  const long = new Date(Date.now() - 2 * HOUR);
  const held = await service.enqueue(
    workspaceId,
    userId,
    device,
    onTask('held')
  );
  const moved = await service.enqueue(
    workspaceId,
    userId,
    device,
    onTask('moved')
  );
  await db.registryJob.updateMany({ data: { waitingSince: long } });
  await db.registryJob.update({
    where: { id: held.id },
    data: { status: 'held' },
  });
  await service.releaseHeld(workspaceId, held.id);
  await models.registryJob.retarget(moved.id, 'cloud', null, 'moved\n');
  t.is(await service.refuseOverdue(), 0);
});

test('a claim and an expiry at the same moment: only one gets the run', async t => {
  const { service } = makeService(t, { maxWaitMinutes: 60 });
  for (let i = 0; i < 20; i++) {
    const { id } = await service.enqueue(
      workspaceId,
      userId,
      device,
      onTask(`race-${i}`)
    );
    await t.context.db.registryJob.update({
      where: { id },
      data: { waitingSince: new Date(Date.now() - 2 * HOUR) },
    });
    const [claim, refused] = await Promise.all([
      service.claimNext(workspaceId, device, 'runner'),
      service.refuseOverdue(),
    ]);
    const job = await t.context.models.registryJob.get(workspaceId, id);
    t.is((claim.job ? 1 : 0) + refused, 1);
    t.is(job?.status, claim.job ? 'running' : 'error');
  }
});
