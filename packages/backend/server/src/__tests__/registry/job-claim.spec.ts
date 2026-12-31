import ava, { TestFn } from 'ava';

import { ConfigFactory } from '../../base';
import { WorkspaceBlobStorage } from '../../core/storage';
import { Models } from '../../models';
import { createTestingApp, TestingApp } from '../utils';

/**
 * What a runner whose job was claimed again gets over HTTP, on the whole app:
 * 409 from every call that writes to the job, and no file left in storage.
 */

const test = ava as TestFn<{
  app: TestingApp;
  models: Models;
  /** Blob keys stored and not deleted since. */
  kept: Set<string>;
}>;

test.before(async t => {
  const app = await createTestingApp();
  app.get(ConfigFactory).override({ registry: { enabled: true } });
  const kept = new Set<string>();
  const blobs = app.get(WorkspaceBlobStorage);
  const put = blobs.put.bind(blobs);
  blobs.put = async (workspaceId, key, ...rest) => {
    await put(workspaceId, key, ...rest);
    kept.add(key);
  };
  const remove = blobs.delete.bind(blobs);
  blobs.delete = async (workspaceId, key, ...rest) => {
    await remove(workspaceId, key, ...rest);
    kept.delete(key);
  };
  t.context = { app, models: app.get(Models), kept };
});

test.beforeEach(async t => {
  await t.context.app.initTestingDB();
  t.context.kept.clear();
});

test.after.always(async t => {
  await t.context.app.close();
});

/** A job runner A claimed and lost, now running under runner B's claim. */
async function lost({ app, models }: { app: TestingApp; models: Models }) {
  const user = await app.signupV1('owner@notesgraph.com');
  const workspace = await models.workspace.create(user.id);
  const jobs = models.registryJob;
  const { id } = await jobs.create({
    workspaceId: workspace.id,
    deviceKey: 'cloud',
    agentId: 'claude',
    agentName: 'Claude',
    instructions: 'Do it',
    context: '',
    createdBy: user.id,
  });
  const a = await jobs.claim(workspace.id, 'cloud', 'runner');
  const question = await jobs.ask(id, { kind: 'question', text: 'Which?' });
  await models.registryJob.report(workspace.id, id, { leaseSeconds: -600 });
  const b = await jobs.claim(workspace.id, 'cloud', 'runner');
  if (a?.id !== id || b?.id !== id) throw new Error('not claimed twice');
  return {
    path: `/api/registry/workspaces/${workspace.id}/jobs/${id}`,
    questionId: question.id,
    a: a.claimSeq,
    b: b.claimSeq,
  };
}

type Lost = Awaited<ReturnType<typeof lost>>;

const json =
  (route: string, body: (job: Lost) => Record<string, unknown> = () => ({})) =>
  (app: TestingApp, job: Lost, claim: unknown) =>
    app.POST(`${job.path}/${route}`).send({ ...body(job), claim });

const file =
  (route: string) => (app: TestingApp, job: Lost, claim: unknown) =>
    app
      .POST(
        `${job.path}/${route}${claim === undefined ? '' : `&claim=${claim}`}`
      )
      .set('Content-Type', 'application/octet-stream')
      .send(Buffer.from('bytes'));

const CALLS = {
  report: json('report', () => ({ status: 'running' })),
  title: json('title', () => ({ title: 'Renamed' })),
  questions: json('questions', () => ({ text: 'Which one?' })),
  suspend: json('suspend', ({ questionId }) => ({ questionId })),
  decisions: json('decisions', () => ({ decision: 'Blue', why: 'Asked' })),
  'steer/take': json('steer/take'),
  'skill-uses': json('skill-uses', () => ({ skill: 'tdd', found: true })),
  artifacts: file('artifacts?name=a.txt'),
  checkpoint: file('checkpoint?seq=3'),
};

for (const [route, call] of Object.entries(CALLS)) {
  test(`${route}: 409 on a lost claim, taken on the current one or none`, async t => {
    const { app, kept } = t.context;
    const job = await lost(t.context);

    const stale = await call(app, job, job.a);
    t.is(stale.status, 409);
    t.regex(stale.body.message, /was claimed again/);
    t.is(kept.size, 0);

    t.is((await call(app, job, 'x')).status, 400);
    t.true((await call(app, job, undefined)).ok);
    t.true((await call(app, job, job.b)).ok);
  });

  test(`${route}: 409 though the job has ended under the new claim`, async t => {
    const { app, models } = t.context;
    const job = await lost(t.context);
    const [, workspaceId, id] = job.path.match(/workspaces\/(.+)\/jobs\/(.+)/)!;
    await models.registryJob.report(workspaceId, id, { status: 'done' });
    t.is((await call(app, job, job.a)).status, 409);
  });
}

for (const route of ['artifacts', 'checkpoint'] as const) {
  test(`${route}: a claim landing during the upload refuses it and drops the file`, async t => {
    const { app, models, kept } = t.context;
    const job = await lost(t.context);
    const id = job.path.split('/').pop()!;
    const blobs = app.get(WorkspaceBlobStorage);
    const put = blobs.put;
    let stored = 0;
    blobs.put = async (...args) => {
      await put(...args);
      stored = kept.size;
      await (models.registryJob as any).db.registryJob.update({
        where: { id },
        data: { claimSeq: { increment: 1 } },
      });
    };
    try {
      t.is((await CALLS[route](app, job, job.b)).status, 409);
    } finally {
      blobs.put = put;
    }
    t.is(stored, 1);
    t.is(kept.size, 0);
  });
}
