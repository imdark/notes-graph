import { PrismaClient, User, Workspace } from '@prisma/client';
import ava, { TestFn } from 'ava';

import { RegistryJobModel, ReportRefused } from '../../models/registry-job';
import { UserModel } from '../../models/user';
import { WorkspaceModel } from '../../models/workspace';
import { createTestingModule, type TestingModule } from '../utils';

interface Context {
  module: TestingModule;
  db: PrismaClient;
  user: UserModel;
  workspace: WorkspaceModel;
  jobs: RegistryJobModel;
}

const test = ava as TestFn<Context>;
const DEVICE = 'cloud';

let user: User;
let workspace: Workspace;

test.before(async t => {
  const module = await createTestingModule();
  t.context.user = module.get(UserModel);
  t.context.workspace = module.get(WorkspaceModel);
  t.context.jobs = module.get(RegistryJobModel);
  t.context.db = module.get(PrismaClient);
  t.context.module = module;
});

test.beforeEach(async t => {
  await t.context.module.initTestingDB();
  user = await t.context.user.create({ email: 'test@notesgraph.com' });
  workspace = await t.context.workspace.create(user.id);
});

test.after(async t => {
  await t.context.module.close();
});

async function queue(jobs: RegistryJobModel) {
  const { id } = await jobs.create({
    workspaceId: workspace.id,
    deviceKey: DEVICE,
    agentId: 'claude',
    agentName: 'Claude',
    instructions: 'Do it',
    context: '',
    createdBy: user.id,
  });
  return id;
}

async function claim(jobs: RegistryJobModel, runner: string, id: string) {
  const job = await jobs.claim(workspace.id, DEVICE, runner);
  if (job?.id !== id) throw new Error(`${runner} claimed another job`);
  return job;
}

/** The runner went quiet: its lease ran out a while ago. */
async function lapse(db: PrismaClient, id: string) {
  await db.registryJob.update({
    where: { id },
    data: { leaseExpiresAt: new Date(Date.now() - 10 * 60_000) },
  });
}

test('a report from a runner whose job was claimed again is refused', async t => {
  const { jobs, db } = t.context;
  const id = await queue(jobs);
  const a = await claim(jobs, 'runner-a', id);
  await lapse(db, id);
  const b = await claim(jobs, 'runner-b', id);

  await t.throwsAsync(
    jobs.report(workspace.id, id, {
      status: 'done',
      result: 'A finished',
      logAppend: 'from A\n',
      claim: a.claimSeq,
    }),
    { instanceOf: ReportRefused }
  );

  const job = await jobs.get(workspace.id, id);
  t.is(job?.status, 'running');
  t.is(job?.claimedBy, 'runner-b');
  t.is(job?.result, null);
  t.false(job?.log.includes('from A'));
  t.deepEqual(job?.leaseExpiresAt, b.leaseExpiresAt);
});

test('a runner that claims its own job again holds only the new claim', async t => {
  const { jobs, db } = t.context;
  const id = await queue(jobs);
  const first = await claim(jobs, 'runner', id);
  await lapse(db, id);
  const second = await claim(jobs, 'runner', id);
  t.not(first.claimSeq, second.claimSeq);

  await t.throwsAsync(
    jobs.report(workspace.id, id, { status: 'error', claim: first.claimSeq }),
    { instanceOf: ReportRefused }
  );
  await jobs.report(workspace.id, id, {
    status: 'done',
    claim: second.claimSeq,
  });
  t.is((await jobs.get(workspace.id, id))?.status, 'done');
});

test('a runner back before its job was claimed again is taken, with a note', async t => {
  const { jobs, db } = t.context;
  const id = await queue(jobs);
  const a = await claim(jobs, 'runner-a', id);
  const lease = new Date(Date.now() - 10 * 60_000);
  await db.registryJob.update({
    where: { id },
    data: {
      leaseExpiresAt: lease,
      log: `⚠ Lost contact with ${DEVICE}. … lease ran out at ${lease.toISOString()}\n`,
    },
  });

  await jobs.report(workspace.id, id, {
    status: 'running',
    logAppend: 'still here\n',
    claim: a.claimSeq,
  });

  const job = await jobs.get(workspace.id, id);
  t.is(job?.status, 'running');
  t.regex(job?.log ?? '', /✓ Back in contact with cloud[\s\S]*still here/);
  t.true((job?.leaseExpiresAt?.getTime() ?? 0) > Date.now());
});

test('a report racing a cancel never brings the job back', async t => {
  const { jobs } = t.context;
  for (let i = 0; i < 25; i++) {
    const id = await queue(jobs);
    const a = await claim(jobs, 'runner', id);
    await Promise.all([
      jobs.cancel(workspace.id, id),
      jobs.report(workspace.id, id, {
        status: 'running',
        claim: a.claimSeq,
      }),
    ]);
    const job = await jobs.get(workspace.id, id);
    t.is(job?.status, 'cancelled', `round ${i}`);
    t.is(job?.leaseExpiresAt, null, `round ${i}`);
  }
});

test('a cancel between the report’s read and its write wins', async t => {
  const { jobs } = t.context;
  const id = await queue(jobs);
  const a = await claim(jobs, 'runner', id);
  // The report reads the job, then the cancel lands, then it writes.
  const get = jobs.get.bind(jobs);
  jobs.get = async (...args) => {
    const job = await get(...args);
    jobs.get = get;
    await jobs.cancel(workspace.id, id);
    return job;
  };
  try {
    const reported = await jobs.report(workspace.id, id, {
      status: 'done',
      logAppend: 'late\n',
      claim: a.claimSeq,
    });
    t.is(reported?.status, 'cancelled');
  } finally {
    jobs.get = get;
  }
  const job = await jobs.get(workspace.id, id);
  t.is(job?.status, 'cancelled');
  t.is(job?.leaseExpiresAt, null);
  t.false(job?.log.includes('late'));
});

test('a report without a claim, from an older runner, is still taken', async t => {
  const { jobs } = t.context;
  const id = await queue(jobs);
  await claim(jobs, 'runner', id);
  await jobs.report(workspace.id, id, { status: 'done', result: 'ok' });
  t.is((await jobs.get(workspace.id, id))?.status, 'done');
});
