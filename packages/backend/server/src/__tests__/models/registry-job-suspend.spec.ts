import { PrismaClient, User, Workspace } from '@prisma/client';
import ava, { TestFn } from 'ava';

import { RegistryJobModel } from '../../models/registry-job';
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

/** A claimed run waiting on a question, as `ask_user` leaves it. */
async function waiting(
  jobs: RegistryJobModel,
  kind: 'question' | 'permission' = 'question'
) {
  const { id } = await jobs.create({
    workspaceId: workspace.id,
    deviceKey: DEVICE,
    agentId: 'claude',
    agentName: 'Claude',
    instructions: 'Do it',
    context: '',
    createdBy: user.id,
  });
  const job = await jobs.claim(workspace.id, DEVICE, 'runner');
  if (job?.id !== id) throw new Error('claimed another job');
  const question = await jobs.ask(id, { kind, text: 'Which one?' });
  return { id, questionId: question.id };
}

test('a suspended run holds no slot, is not claimed, and an answer queues it', async t => {
  const { jobs } = t.context;
  const { id, questionId } = await waiting(jobs);
  t.is(await jobs.countHeld(workspace.id, DEVICE), 1);

  t.true(await jobs.suspend(id, questionId, '⏸ Suspended\n'));
  // A runner whose reply was lost asks again: still one suspension.
  t.true(await jobs.suspend(id, questionId, '⏸ Suspended\n'));

  t.is(await jobs.countHeld(workspace.id, DEVICE), 0);
  t.is(await jobs.claim(workspace.id, DEVICE, 'runner'), null);
  const suspended = await jobs.get(workspace.id, id);
  t.is(suspended?.status, 'running');
  t.is(suspended?.log.match(/⏸ Suspended/g)?.length, 1);
  t.is((await jobs.openQuestions(workspace.id)).length, 1);

  await jobs.answer(id, questionId, { answer: 'The blue one' }, user.id);
  const queued = await jobs.get(workspace.id, id);
  t.is(queued?.status, 'queued');
  t.is(queued?.suspendedOn, null);
  t.regex(queued?.log ?? '', /▶ Answered/);
  t.is((await jobs.claim(workspace.id, DEVICE, 'runner'))?.id, id);
});

test('a late report from its runner does not give a suspended run a lease', async t => {
  const { jobs } = t.context;
  const { id, questionId } = await waiting(jobs);
  await jobs.suspend(id, questionId, '⏸ Suspended\n');

  await jobs.report(workspace.id, id, { status: 'running', steps: 3 });

  const job = await jobs.get(workspace.id, id);
  t.is(job?.leaseExpiresAt, null);
  t.is(job?.suspendedOn, questionId);
  t.is(await jobs.countHeld(workspace.id, DEVICE), 0);
});

test('"Allow all" wakes a run suspended on a permission', async t => {
  const { jobs } = t.context;
  const { id, questionId } = await waiting(jobs, 'permission');
  await jobs.suspend(id, questionId, '⏸ Suspended\n');

  // One it does not cover stays open, and so does the suspension.
  await jobs.allowAllTools(id, user.id, [questionId]);
  t.is((await jobs.get(workspace.id, id))?.status, 'running');

  await jobs.allowAllTools(id, user.id);
  t.is((await jobs.get(workspace.id, id))?.status, 'queued');
});

test('an answered question, or an ended run, is not suspended', async t => {
  const { jobs } = t.context;
  const answered = await waiting(jobs);
  await jobs.answer(answered.id, answered.questionId, { answer: 'x' }, user.id);
  t.false(await jobs.suspend(answered.id, answered.questionId, '⏸\n'));
  t.is((await jobs.get(workspace.id, answered.id))?.status, 'running');

  const cancelled = await waiting(jobs);
  await jobs.cancel(workspace.id, cancelled.id);
  t.false(await jobs.suspend(cancelled.id, cancelled.questionId, '⏸\n'));
});

test('cancelling a suspended run ends it for good', async t => {
  const { jobs } = t.context;
  const { id, questionId } = await waiting(jobs);
  await jobs.suspend(id, questionId, '⏸ Suspended\n');
  await jobs.cancel(workspace.id, id);

  await jobs.answer(id, questionId, { answer: 'too late' }, user.id);

  t.is((await jobs.get(workspace.id, id))?.status, 'cancelled');
});

test('an answer racing the suspension never leaves the run asleep', async t => {
  const { jobs } = t.context;
  for (let i = 0; i < 25; i++) {
    const { id, questionId } = await waiting(jobs);
    const [suspended] = await Promise.all([
      jobs.suspend(id, questionId, '⏸ Suspended\n'),
      jobs.answer(id, questionId, { answer: 'now' }, user.id),
    ]);
    const job = await jobs.get(workspace.id, id);
    t.is(job?.status, suspended ? 'queued' : 'running');
    t.is(job?.suspendedOn, null);
    await jobs.cancel(workspace.id, id);
  }
});
