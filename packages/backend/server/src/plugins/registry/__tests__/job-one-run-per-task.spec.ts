import test from 'ava';

import { RegistryJobService } from '../jobs';

/**
 * One run per task: a job asked for on tasks another run still holds is
 * refused with a 409 that names that run, unless the person says to start
 * it anyway (`force`). Against a stub Models whose jobs live in memory.
 */

const workspaceId = 'ws-1';
const userId = 'user-1';

function makeService(seed: any[] = []) {
  const jobs: any[] = [...seed];
  let next = 0;
  const models: any = {
    registryDevice: {
      get: async (_ws: string, key: string) => ({ key, agentTarget: true }),
    },
    userFeature: { has: async () => false },
    registryJob: {
      get: async (ws: string, id: string) =>
        jobs.find(job => job.workspaceId === ws && job.id === id) ?? null,
      heldUntil: async () => null,
      getBudget: async () => null,
      spentSince: async () => 0,
      allowAllTools: async () => {},
      create: async (input: any) => {
        const job = {
          id: `job-${++next}`,
          status: 'queued',
          ...input,
          result: null,
          error: null,
          steps: 0,
          startedAt: null,
          finishedAt: null,
          createdAt: new Date(next * 1000),
        };
        jobs.push(job);
        return job;
      },
      taskHolders: async (
        ws: string,
        docId: string,
        taskIds: string[],
        except: string[] = []
      ) =>
        jobs.filter(
          job =>
            job.workspaceId === ws &&
            job.docId === docId &&
            !except.includes(job.id) &&
            ['held', 'queued', 'running'].includes(job.status) &&
            job.taskIds.some((id: string) => taskIds.includes(id))
        ),
    },
  };
  const service = new RegistryJobService(models);
  const start = (body: Record<string, unknown> = {}, origin: any = {}) =>
    service.enqueue(
      workspaceId,
      userId,
      'laptop',
      {
        agentId: 'a1',
        instructions: 'work the task',
        docId: 'doc-1',
        blockId: 't1',
        taskIds: ['t1'],
        ...body,
      },
      origin
    );
  return { service, jobs, start };
}

test('a second start on a task another run holds fails with 409 naming that run', async t => {
  const { jobs, start } = makeService();
  const first = await start({ title: 'Fix the lock' });

  const err = await t.throwsAsync(() => start());

  t.is((err as any).status, 409);
  t.regex(err!.message, new RegExp(first.id));
  t.regex(err!.message, /Fix the lock/);
  t.is((err as any).data?.jobId, first.id);
  t.is(jobs.length, 1, 'no second job');
});

test('a run on several tasks is refused when any one of them is held', async t => {
  const { start } = makeService();
  const first = await start({ blockId: 'list', taskIds: ['t1', 't2'] });

  const err = await t.throwsAsync(() =>
    start({ blockId: 't2', taskIds: ['t2'] })
  );
  t.is((err as any).data?.jobId, first.id);
  t.deepEqual((err as any).data?.taskIds, ['t2']);
});

test('force starts it beside the run that holds the task', async t => {
  const { jobs, start } = makeService();
  await start();

  const second = await start({ force: true });

  t.is(second.id, 'job-2');
  t.is(jobs.length, 2);
});

test('force must be true itself: a string or a number does not skip the check', async t => {
  const { start } = makeService();
  await start();
  await t.throwsAsync(() => start({ force: 'true' }), { message: /job-1/ });
  await t.throwsAsync(() => start({ force: 1 }), { message: /job-1/ });
});

test('once the run that held the task ends, the task can be started again', async t => {
  for (const status of ['done', 'error', 'cancelled', 'moved']) {
    const { jobs, start } = makeService();
    await start();
    jobs[0].status = status;
    const again = await start();
    t.is(again.id, 'job-2', `after ${status}`);
  }
});

test('a held job holds its tasks too', async t => {
  const { start } = makeService([
    {
      id: 'held-1',
      workspaceId,
      docId: 'doc-1',
      status: 'held',
      title: 'Waiting on its prestart hooks',
      taskIds: ['t1'],
    },
  ]);
  const err = await t.throwsAsync(() => start());
  t.is((err as any).data?.jobId, 'held-1');
});

test('a follow-up of the run that had the task starts', async t => {
  const { jobs, start } = makeService();
  const first = await start({ model: 'claude-code' });
  jobs[0].status = 'done';

  const followUp = await start({ model: 'claude-code', continues: first.id });

  t.is(followUp.continues, first.id);
});

test('a run that the holder (or a run under it) starts on that task goes ahead', async t => {
  const { start } = makeService();
  const holder = await start();
  // The holder hands its own task to a worker (start_agent_run).
  const worker = await start({}, { parentJobId: holder.id });
  t.is(worker.parentJobId, holder.id);
  // The worker's own worker, on the same task.
  const nested = await start({}, { parentJobId: worker.id });
  t.is(nested.parentJobId, worker.id);
});

test('a run whose parent is not the holder is still refused', async t => {
  const { start } = makeService();
  const holder = await start();
  const other = await start({ blockId: 'x', taskIds: ['x'] });
  const err = await t.throwsAsync(() =>
    start({}, { parentJobId: other.id })
  );
  t.is((err as any).data?.jobId, holder.id);
});

test('the same task id in another note, a different task, or no task at all goes ahead', async t => {
  const { jobs, start } = makeService();
  await start();
  await start({ docId: 'doc-2' });
  await start({ blockId: 't9', taskIds: ['t9'] });
  await start({ blockId: 't1', taskIds: [] });
  await start({ docId: undefined, blockId: undefined, taskIds: ['t1'] });
  t.is(jobs.length, 5);
});
