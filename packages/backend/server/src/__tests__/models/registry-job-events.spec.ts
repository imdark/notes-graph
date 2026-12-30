import { readFileSync } from 'node:fs';

import { PrismaClient, User, Workspace } from '@prisma/client';
import ava, { TestFn } from 'ava';

import {
  type CreateRegistryJobInput,
  HANDOFF_KIND,
  RegistryJobModel,
} from '../../models/registry-job';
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

const input = (
  over: Partial<CreateRegistryJobInput> = {}
): CreateRegistryJobInput => ({
  workspaceId: workspace.id,
  deviceKey: DEVICE,
  agentId: 'claude',
  agentName: 'Claude',
  instructions: 'Do it',
  context: '',
  createdBy: user.id,
  ...over,
});

async function running(jobs: RegistryJobModel) {
  const { id } = await jobs.create(input());
  const job = await jobs.claim(workspace.id, DEVICE, 'runner');
  if (job?.id !== id) throw new Error('claimed another job');
  return id;
}

/** The states a run went through, checking each record starts where the last ended. */
async function states(db: PrismaClient, jobId: string): Promise<string[]> {
  const events = await db.registryJobEvent.findMany({
    where: { jobId },
    orderBy: { id: 'asc' },
  });
  events.forEach((event, i) => {
    const before = i === 0 ? null : events[i - 1].toState;
    if (event.fromState !== before) {
      throw new Error(`record ${i} is from ${event.fromState}, not ${before}`);
    }
  });
  return events.map(event => event.toState);
}

test('a run leaves one record per transition, and heartbeats leave none', async t => {
  const { jobs, db } = t.context;
  const id = await running(jobs);
  for (let i = 0; i < 5; i++) {
    await jobs.report(workspace.id, id, {
      status: 'running',
      steps: i,
      logAppend: `step ${i}\n`,
    });
  }
  const question = await jobs.ask(id, { kind: 'question', text: 'Which?' });
  await jobs.report(workspace.id, id, { status: 'running' });
  await jobs.answer(id, question.id, { answer: 'That' }, user.id);
  await jobs.report(workspace.id, id, { status: 'done', result: 'ok' });
  await jobs.report(workspace.id, id, { status: 'done', result: 'ok' });

  t.deepEqual(await states(db, id), [
    'queued',
    'running',
    'waiting',
    'running',
    'done',
  ]);
});

test('every way a status changes is recorded', async t => {
  const { jobs, db } = t.context;

  const requeued = await running(jobs);
  await jobs.requeue(workspace.id, requeued, new Date(Date.now() + 60_000));
  await jobs.cancel(workspace.id, requeued);
  t.deepEqual(await states(db, requeued), [
    'queued',
    'running',
    'queued',
    'cancelled',
  ]);

  const { id: held } = await jobs.create(input({ status: 'held' }));
  await jobs.leaveHeld(workspace.id, held, { status: 'error', error: 'no' });
  t.deepEqual(await states(db, held), ['held', 'error']);

  const failed = await running(jobs);
  await jobs.report(workspace.id, failed, { status: 'done' });
  await jobs.failAfterEnd(workspace.id, failed, 'check failed');
  t.deepEqual(await states(db, failed), ['queued', 'running', 'done', 'error']);

  const from = await running(jobs);
  const moved = await jobs.moveJob(from, input({ movedFrom: from }), () => ({
    from: 'moved\n',
    to: 'goes on\n',
  }));
  t.deepEqual(await states(db, from), ['queued', 'running', 'moved']);
  t.deepEqual(await states(db, moved!.to.id), ['queued']);
});

test('a lapsed lease claimed again is not a transition', async t => {
  const { jobs, db } = t.context;
  const { id } = await jobs.create(input());
  await jobs.claim(workspace.id, DEVICE, 'first', -1);
  t.is((await jobs.claim(workspace.id, DEVICE, 'second'))?.id, id);
  t.deepEqual(await states(db, id), ['queued', 'running']);
});

test('a run waits until its last open question is answered', async t => {
  const { jobs, db } = t.context;
  const id = await running(jobs);
  const first = await jobs.ask(id, { kind: 'question', text: 'One?' });
  const second = await jobs.ask(id, { kind: 'permission', text: 'Bash' });
  await jobs.answer(id, first.id, { answer: 'x' }, user.id);
  t.deepEqual(await states(db, id), ['queued', 'running', 'waiting']);
  await jobs.answer(id, second.id, { allowed: true }, user.id);
  t.deepEqual(await states(db, id), [
    'queued',
    'running',
    'waiting',
    'running',
  ]);
});

test('steers, decisions, hand-offs and permissions allowed on the spot wait on nobody', async t => {
  const { jobs, db } = t.context;
  const id = await running(jobs);
  await jobs.steer(id, 'also do this');
  await jobs.takeSteers(id);
  await jobs.addDecision(id, {
    decision: 'a',
    why: 'b',
    evidence: null,
    result: null,
  });
  const handoff = await jobs.ask(id, { kind: HANDOFF_KIND, text: 'Scout?' });
  await jobs.answer(id, handoff.id, { answer: 'x' }, user.id);
  await jobs.ask(id, { kind: 'permission', text: 'Bash', allowedBy: user.id });
  await jobs.ask(id, { kind: 'permission', text: 'Bash', refused: 'no' });
  t.deepEqual(await states(db, id), ['queued', 'running']);
});

test('answering after the run ended records nothing', async t => {
  const { jobs, db } = t.context;
  const id = await running(jobs);
  const question = await jobs.ask(id, { kind: 'question', text: 'One?' });
  await jobs.cancel(workspace.id, id);
  await jobs.answer(id, question.id, { answer: 'late' }, user.id);
  t.deepEqual(await states(db, id), [
    'queued',
    'running',
    'waiting',
    'cancelled',
  ]);
});

test('questions asked and answered at the same moment leave one record each way', async t => {
  const { jobs, db } = t.context;
  for (let round = 0; round < 15; round++) {
    const id = await running(jobs);
    const asked = await Promise.all(
      [0, 1, 2, 3].map(n =>
        jobs.ask(id, { kind: 'permission', text: `Tool ${n}` })
      )
    );
    await Promise.all([
      ...asked.map(q => jobs.answer(id, q.id, { allowed: true }, user.id)),
      jobs.allowAllTools(id, user.id),
      jobs.report(workspace.id, id, { status: 'running', steps: round }),
    ]);
    t.deepEqual(await states(db, id), [
      'queued',
      'running',
      'waiting',
      'running',
    ]);
    await jobs.cancel(workspace.id, id);
  }
});

test('a write that rolls back takes its record with it', async t => {
  const { jobs, db } = t.context;
  const id = await running(jobs);
  await jobs.cancel(workspace.id, id);
  // No longer movable, so the continuation it queued is rolled back.
  t.is(await jobs.moveJob(id, input(), () => ({ from: '', to: '' })), null);
  t.is(await db.registryJobEvent.count(), 3);
});

test('latestStates gives each run its newest record', async t => {
  const { jobs, db } = t.context;
  const waiting = await running(jobs);
  await jobs.ask(waiting, { kind: 'question', text: 'Which?' });
  const { id: queued } = await jobs.create(input());

  const latest = await jobs.latestStates([waiting, queued, 'missing']);
  t.deepEqual([...latest.keys()].sort(), [waiting, queued].sort());
  t.is(latest.get(waiting)?.state, 'waiting');
  t.is(latest.get(queued)?.state, 'queued');
  const newest = await db.registryJobEvent.findFirst({
    where: { jobId: waiting },
    orderBy: { id: 'desc' },
  });
  t.deepEqual(latest.get(waiting)?.since, newest?.at);
  t.is((await jobs.latestStates([])).size, 0);
});

test('the migration gives runs from before it one record of where they are', async t => {
  const { jobs, db } = t.context;
  const waiting = await running(jobs);
  const question = await jobs.ask(waiting, { kind: 'question', text: '?' });
  const done = await running(jobs);
  await jobs.report(workspace.id, done, { status: 'done' });
  const { id: queued } = await jobs.create(input());
  await db.registryJobEvent.deleteMany();

  const sql = readFileSync(
    new URL(
      '../../../migrations/20261230000000_registry_job_events/migration.sql',
      import.meta.url
    ),
    'utf8'
  );
  const backfill = sql.slice(
    sql.indexOf(
      'INSERT INTO "registry_job_events" ("job_id", "from_state", "to_state", "at")\nSELECT'
    )
  );
  await db.$executeRawUnsafe(backfill);
  // Running it again adds nothing.
  await db.$executeRawUnsafe(backfill);

  t.deepEqual(await states(db, waiting), ['waiting']);
  t.deepEqual(await states(db, done), ['done']);
  t.deepEqual(await states(db, queued), ['queued']);
  const latest = await jobs.latestStates([waiting, done]);
  t.deepEqual(latest.get(waiting)?.since, question.createdAt);
  t.deepEqual(
    latest.get(done)?.since,
    (await jobs.get(workspace.id, done))?.finishedAt
  );
});
