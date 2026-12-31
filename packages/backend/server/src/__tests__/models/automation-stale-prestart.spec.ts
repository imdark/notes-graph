import { PrismaClient } from '@prisma/client';
import ava, { TestFn } from 'ava';

import { AutomationModel } from '../../models/automation';
import { UserModel } from '../../models/user';
import { WorkspaceModel } from '../../models/workspace';
import { createTestingModule, type TestingModule } from '../utils';

interface Context {
  module: TestingModule;
  db: PrismaClient;
}

const test = ava as TestFn<Context>;

test.before(async t => {
  const module = await createTestingModule();
  t.context.module = module;
  t.context.db = module.get(PrismaClient);
  await module.initTestingDB();
});

test.after(async t => {
  await t.context.module.close();
});

test('stale prestart runs count from their start, or from queueing until then', async t => {
  const { module, db } = t.context;
  const user = await module
    .get(UserModel)
    .create({ email: 'test@notesgraph.com' });
  const workspace = await module.get(WorkspaceModel).create(user.id);
  const automation = await db.automation.create({
    data: {
      workspaceId: workspace.id,
      createdBy: user.id,
      name: 'Hook',
      triggers: [{ type: 'hook', hook: 'prestart' }],
      versions: {
        create: { number: 1, code: '', hash: '', createdBy: user.id },
      },
    },
    include: { versions: true },
  });
  const limit = new Date('2026-12-30T12:00:00Z');
  const before = new Date('2026-12-30T11:00:00Z');
  const after = new Date('2026-12-30T13:00:00Z');
  const add = async (
    status: string,
    createdAt: Date,
    startedAt: Date | null,
    hook = 'prestart'
  ) => {
    const run = await db.automationRun.create({
      data: {
        automationId: automation.id,
        versionId: automation.versions[0].id,
        target: 'laptop',
        trigger: { type: 'hook' },
        hook,
        status,
        createdAt,
        startedAt,
      },
    });
    return run.id;
  };
  const queuedLong = await add('queued', before, null);
  const runningLong = await add('running', before, before);
  await add('running', before, after); // waited long, started just now
  await add('queued', after, null);
  await add('succeeded', before, before);
  await add('running', before, before, 'end');

  const stale = await module.get(AutomationModel).listStalePrestartRuns(limit);
  t.deepEqual(stale.map(r => r.id).sort(), [queuedLong, runningLong].sort());
});
