import { PrismaClient } from '@prisma/client';
import ava, { TestFn } from 'ava';

import { Models } from '../../models';
import { RegistryJobService } from '../../plugins/registry/jobs';
import { RouterAuditService } from '../../plugins/registry/router-audit-service';
import { createTestingModule, type TestingModule } from '../utils';

/**
 * A run's route, kept on its job at the first claim, and the ended runs the
 * router audit reads, against a real database.
 */

interface Context {
  module: TestingModule;
  db: PrismaClient;
  models: Models;
}

const test = ava as TestFn<Context>;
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
  userId = (await models.user.create({ email: 'routes@notesgraph.com' })).id;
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

const service = (t: { context: Context }) =>
  new RegistryJobService(t.context.models);

const start = (t: { context: Context }, more: Record<string, unknown> = {}) =>
  service(t).enqueue(workspaceId, userId, device, {
    agentId: 'coder',
    instructions: 'Do the task.',
    context: 'Add a share button',
    model: 'workflow',
    ...more,
  });

const claim = async (t: { context: Context }): Promise<any> =>
  (await service(t).claimNext(workspaceId, device, 'runner')).job;

const stored = (t: { context: Context }, id: string) =>
  t.context.db.registryJob.findUniqueOrThrow({ where: { id } });

test('the first claim keeps the route, and a later one runs on it again', async t => {
  const job = await start(t);
  t.is((await stored(t, job.id)).route, null);

  const first = await claim(t);
  t.is(first.id, job.id);
  t.like(first.profile.routing, { kind: 'code', model: 'opus' });
  t.like((await stored(t, job.id)).route, { kind: 'code', model: 'opus' });

  // The starter picks another model meanwhile; this run stays on its own.
  await t.context.models.userSettings.set(userId, {
    agentRoutes: { code: { model: 'sonnet', effort: 'low' } },
  });
  await t.context.db.registryJob.update({
    where: { id: job.id },
    data: { status: 'queued', claimedBy: null, leaseExpiresAt: null },
  });
  const again = await claim(t);
  t.is(again.id, job.id);
  t.deepEqual(again.profile.routing, first.profile.routing);
});

test('a route once kept is not written over', async t => {
  const job = await start(t);
  const { registryJob } = t.context.models;
  await registryJob.recordRoute(job.id, { model: 'opus' });
  await registryJob.recordRoute(job.id, { model: 'haiku' });
  t.deepEqual((await stored(t, job.id)).route, { model: 'opus' });
});

test('a route that cannot be kept does not stop the run', async t => {
  await start(t);
  const { registryJob } = t.context.models;
  const recordRoute = registryJob.recordRoute;
  registryJob.recordRoute = async () => {
    throw new Error('the database said no');
  };
  try {
    const job = await claim(t);
    t.is(job.profile.routing.model, 'opus');
  } finally {
    registryJob.recordRoute = recordRoute;
  }
});

test('the audit reads ended Claude runs, and the model lines of older ones', async t => {
  const { db, models } = t.context;
  const ended = async (
    id: string,
    data: Record<string, unknown>,
    model = 'workflow'
  ) => {
    const job = await start(t, { context: id, model });
    await db.registryJob.update({
      where: { id: job.id },
      data: { status: 'done', finishedAt: new Date(), title: id, ...data },
    });
  };
  await ended('old', {
    log: '[2026-12-20T00:00:00.000Z]   Model: opus, effort high (code task). Set the defaults on the Agents page\nwork\n',
    costUsd: 1.5,
    steps: 12,
    createdAt: new Date(Date.now() - 3 * 86_400_000),
  });
  await ended('drifted', {
    log: '  Model: opus, effort medium (code task)\n! Model: this run was routed to opus but started on sonnet\n',
    createdAt: new Date(Date.now() - 2 * 86_400_000),
  });
  await ended('ancient', { createdAt: new Date('2020-01-01') });
  await ended('check', {}, 'command');
  await start(t, { context: 'still waiting' });

  const since = new Date(Date.now() - 28 * 86_400_000);
  const runs = await models.registryJob.routedSince(workspaceId, since, 10);
  t.deepEqual(
    runs.map(run => [run.title, run.drifted]),
    [
      ['drifted', true],
      ['old', false],
    ]
  );
  t.like(runs[1], { agent: 'workflow', costUsd: 1.5, steps: 12, route: null });
  t.regex(runs[1].modelLine ?? '', /^Model: opus, effort high \(code task\)/);
  t.false(runs[1].modelLine?.includes('work\n'));
  t.is((await models.registryJob.routedSince(workspaceId, since, 1)).length, 1);
  t.deepEqual(await models.registryJob.routedSince('other', since, 10), []);

  const report = await new RouterAuditService(models).audit(workspaceId);
  t.is(report.audit.runs, 2);
  t.is(report.audit.judged, 1);
  t.like(report.audit.cells[0], { kind: 'code', effort: 'high', heldUp: 1 });
  t.regex(report.markdown, /1 of 2 ended runs count/);
  t.false(report.truncated);
});
