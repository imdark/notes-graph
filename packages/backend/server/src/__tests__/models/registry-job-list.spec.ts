import { PrismaClient } from '@prisma/client';
import ava, { TestFn } from 'ava';

import { Models } from '../../models';
import { createTestingModule, type TestingModule } from '../utils';

interface Context {
  module: TestingModule;
}

const test = ava as TestFn<Context>;

test.before(async t => {
  t.context.module = await createTestingModule();
});

test.after.always(async t => {
  await t.context.module.close();
});

test('runs are paged back with createdUntil, which keeps createdSince', async t => {
  const db = t.context.module.get(PrismaClient);
  const models = t.context.module.get(Models);
  await t.context.module.initTestingDB();
  const user = await models.user.create({ email: 'list@notesgraph.com' });
  const { id: workspaceId } = await models.workspace.create(user.id);
  const at = (minute: number) => new Date(Date.UTC(2026, 11, 1, 0, minute));
  await db.registryJob.createMany({
    data: [1, 2, 3, 4].map(minute => ({
      workspaceId,
      deviceKey: 'laptop',
      agentId: 'coder',
      agentName: 'Coder',
      instructions: 'Do it.',
      context: '',
      title: `run ${minute}`,
      createdAt: at(minute),
    })),
  });
  const titles = async (filter: { createdSince?: Date; createdUntil?: Date }) =>
    (await models.registryJob.list(workspaceId, filter)).map(j => j.title);

  t.deepEqual(await titles({ createdUntil: at(3) }), [
    'run 3',
    'run 2',
    'run 1',
  ]);
  t.deepEqual(await titles({ createdSince: at(2), createdUntil: at(3) }), [
    'run 3',
    'run 2',
  ]);
  t.is((await titles({})).length, 4);
});
