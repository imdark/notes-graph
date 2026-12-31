import { PrismaClient, User, Workspace } from '@prisma/client';
import ava, { TestFn } from 'ava';

import { AgentSkillUseModel } from '../../models/agent-skill-use';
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
  skills: AgentSkillUseModel;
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
  t.context.skills = module.get(AgentSkillUseModel);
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

async function claim(jobs: RegistryJobModel, runner: string, id: string) {
  const job = await jobs.claim(workspace.id, DEVICE, runner);
  if (job?.id !== id) throw new Error(`${runner} claimed another job`);
  return job.claimSeq;
}

/**
 * A running job with an open question and a waiting message. Runner A's lease
 * ran out and runner B has claimed the job since.
 */
async function lost({ jobs, db }: Context) {
  const { id } = await jobs.create({
    workspaceId: workspace.id,
    deviceKey: DEVICE,
    agentId: 'claude',
    agentName: 'Claude',
    instructions: 'Do it',
    context: '',
    createdBy: user.id,
  });
  const a = await claim(jobs, 'runner-a', id);
  const question = await jobs.ask(id, { kind: 'question', text: 'Which?' });
  await jobs.steer(id, 'use the blue one');
  await db.registryJob.update({
    where: { id },
    data: { leaseExpiresAt: new Date(Date.now() - 10 * 60_000) },
  });
  const b = await claim(jobs, 'runner-b', id);
  await jobs.saveCheckpoint(id, { key: 'from-b', seq: 7, at: new Date() });
  return { id, a, b, questionId: question.id };
}

type Lost = Awaited<ReturnType<typeof lost>>;
type Write = (
  context: Context,
  job: Lost,
  claim: number | undefined
) => Promise<unknown>;

/** Everything a runner writes to its job besides its reports. */
const WRITES: Record<string, Write> = {
  title: ({ jobs }, { id }, claim) =>
    jobs.setTitle(workspace.id, id, 'Renamed', claim),
  ask: ({ jobs }, { id }, claim) =>
    jobs.ask(id, { kind: 'permission', text: 'Delete it?' }, claim),
  suspend: ({ jobs }, { id, questionId }, claim) =>
    jobs.suspend(id, questionId, 'suspended\n', claim),
  decision: ({ jobs }, { id }, claim) =>
    jobs.addDecision(
      id,
      { decision: 'Blue', why: 'Asked', evidence: null, result: null },
      claim
    ),
  artifact: ({ jobs }, { id }, claim) =>
    jobs.addArtifact(
      {
        jobId: id,
        workspaceId: workspace.id,
        key: 'artifact',
        name: 'a.txt',
        mime: 'text/plain',
        size: 1,
      },
      claim
    ),
  checkpoint: ({ jobs }, { id }, claim) =>
    jobs.saveCheckpoint(id, { key: 'written', seq: 8, at: new Date() }, claim),
  'steer/take': ({ jobs }, { id }, claim) => jobs.takeSteers(id, claim),
  'skill use': ({ skills }, { id }, claim) =>
    skills.record(
      {
        workspaceId: workspace.id,
        jobId: id,
        skill: 'tdd',
        found: true,
        argsLen: 0,
      },
      claim
    ),
};

/** All that the writes above can touch. */
async function state({ db }: Context, id: string) {
  const where = { jobId: id };
  return {
    job: await db.registryJob.findUnique({ where: { id } }),
    questions: await db.registryJobQuestion.findMany({
      where,
      orderBy: { id: 'asc' },
    }),
    artifacts: await db.registryJobArtifact.findMany({ where }),
    skills: await db.agentSkillUse.findMany({ where }),
  };
}

for (const [name, write] of Object.entries(WRITES)) {
  test(`${name}: refused from a claim since lost, and nothing is written`, async t => {
    const job = await lost(t.context);
    const before = await state(t.context, job.id);
    await t.throwsAsync(write(t.context, job, job.a), {
      instanceOf: ReportRefused,
    });
    t.deepEqual(await state(t.context, job.id), before);
  });

  test(`${name}: taken from the current claim`, async t => {
    const job = await lost(t.context);
    const before = await state(t.context, job.id);
    await write(t.context, job, job.b);
    t.notDeepEqual(await state(t.context, job.id), before);
  });

  test(`${name}: taken without a claim, from an older runner`, async t => {
    const job = await lost(t.context);
    const before = await state(t.context, job.id);
    await write(t.context, job, undefined);
    t.notDeepEqual(await state(t.context, job.id), before);
  });
}

test('a suspend from a lost claim is refused though its question is answered', async t => {
  const { jobs } = t.context;
  const { id, a, questionId } = await lost(t.context);
  await jobs.answer(id, questionId, { answer: 'Blue' }, user.id);
  await t.throwsAsync(jobs.suspend(id, questionId, 'x\n', a), {
    instanceOf: ReportRefused,
  });
});

test('a job of another workspace is not found, whatever the claim', async t => {
  const { jobs } = t.context;
  const { id, a } = await lost(t.context);
  const other = await t.context.workspace.create(user.id);
  t.is(await jobs.setTitle(other.id, id, 'Renamed', a), null);
});

test('a write waits for a claim under way, then is refused by it', async t => {
  const { jobs, db } = t.context;
  const { id, b } = await lost(t.context);
  let written: Promise<unknown> | undefined;
  await db.$transaction(async tx => {
    await tx.registryJob.update({
      where: { id },
      data: { claimSeq: { increment: 1 }, claimedBy: 'runner-c' },
    });
    // Sent with the claim still current to everyone outside the transaction.
    written = jobs.saveCheckpoint(
      id,
      { key: 'late', seq: 9, at: new Date() },
      b
    );
    written.catch(() => {});
    await new Promise(resolve => setTimeout(resolve, 300));
  });
  await t.throwsAsync(written!, { instanceOf: ReportRefused });
  t.is((await jobs.get(workspace.id, id))?.checkpointKey, 'from-b');
});

test('checkpoints landing together each name the one they replaced', async t => {
  const { jobs } = t.context;
  const { id, b } = await lost(t.context);
  const keys = Array.from({ length: 8 }, (_, i) => `c${i}`);
  const saved = await Promise.all(
    keys.map((key, seq) =>
      jobs.saveCheckpoint(id, { key, seq, at: new Date() }, b)
    )
  );
  const last = (await jobs.get(workspace.id, id))?.checkpointKey;
  // Each key but the last is replaced exactly once, so no blob is orphaned.
  const sorted = (names: unknown[]) =>
    names.map(String).sort((x, y) => x.localeCompare(y));
  t.deepEqual(
    sorted(saved.map(result => result?.replaced)),
    sorted(['from-b', ...keys.filter(key => key !== last)])
  );
});

test('messages taken by two calls at once are each delivered once', async t => {
  const { jobs } = t.context;
  const { id, b } = await lost(t.context);
  for (let i = 0; i < 10; i++) await jobs.steer(id, `message ${i}`);
  const taken = await Promise.all([
    jobs.takeSteers(id, b),
    jobs.takeSteers(id),
    jobs.takeSteers(id, b),
  ]);
  t.is(taken.flat().length, 11);
});
