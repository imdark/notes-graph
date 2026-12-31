import { Readable } from 'node:stream';

import test from 'ava';

import { MOVE_WAIT_MS, RegistryJobService, remainingCap } from '../jobs';

/**
 * Moving a run to another device (the cloud runner, when a laptop is shut):
 * the move endpoint, the runner's hand-over, the fallback when the runner
 * never answers, and the checkpoints a move goes on from.
 */

const workspaceId = 'ws-1';
const NOW = Date.now();

function makeJob(id: string, fields: Record<string, any> = {}) {
  return {
    id,
    workspaceId,
    deviceKey: 'laptop',
    kind: 'agent',
    agentId: 'agent-1',
    agentName: 'Claude Code',
    instructions: 'do the work',
    context: 'the task',
    model: 'claude-code',
    tools: [],
    maxSteps: 8,
    targetKind: 'block',
    docId: 'doc-1',
    blockId: 'block-1',
    title: 'Build it',
    taskIds: ['task-1'],
    startedTaskIds: ['task-1'],
    skills: null,
    createdBy: 'user-1',
    status: 'running',
    result: null,
    error: null,
    steps: 3,
    costUsd: 1.5,
    tokens: 1000,
    maxCostUsd: 5,
    access: null,
    log: '',
    logDropped: 0,
    tmuxSession: null,
    claimedBy: 'laptop-runner',
    // A runner that is still reporting.
    leaseExpiresAt: new Date(NOW + 200_000),
    allowAllTools: false,
    changes: null,
    runAfter: null,
    payload: null,
    continues: null,
    checkpointKey: 'checkpoint-old',
    checkpointSeq: 7,
    checkpointAt: new Date(NOW - 60_000),
    moveTo: null,
    moveAskedAt: null,
    movedTo: null,
    movedFrom: null,
    startedAt: new Date(NOW - 600_000),
    finishedAt: null,
    createdAt: new Date(NOW - 600_000),
    updatedAt: new Date(NOW),
    ...fields,
  };
}

function makeService(jobs: Record<string, any>) {
  const events: { name: string; payload: any }[] = [];
  const blobs = new Map<string, Buffer>();
  const deleted: string[] = [];
  const logs: Record<string, string> = {};
  const devices: Record<string, any> = {
    laptop: {
      key: 'laptop',
      name: 'laptop',
      agentTarget: true,
      adminOnly: false,
    },
    cloud: { key: 'cloud', name: 'Cloud', agentTarget: true, adminOnly: false },
    desk: { key: 'desk', name: 'desk', agentTarget: false, adminOnly: false },
  };
  const append = (id: string, text: string) => {
    logs[id] = (logs[id] ?? '') + text;
  };
  let created = 0;
  const models: any = {
    registryDevice: {
      get: async (_ws: string, key: string) => devices[key] ?? null,
      touchRunner: async () => {},
    },
    userFeature: { has: async () => false },
    registryJob: {
      get: async (ws: string, id: string) =>
        ws === workspaceId ? (jobs[id] ?? null) : null,
      latestStates: async () => new Map(),
      heldUntil: async () => null,
      countHeld: async () => 0,
      claim: async () => null,
      allowAllTools: async (id: string) => {
        jobs[id].allowAllTools = true;
      },
      retarget: async (
        id: string,
        deviceKey: string,
        runAfter: any,
        note: string
      ) => {
        if (!['queued', 'held'].includes(jobs[id].status)) return null;
        Object.assign(jobs[id], { deviceKey, runAfter });
        append(id, note);
        return jobs[id];
      },
      askMove: async (id: string, deviceKey: string, note: string) => {
        if (jobs[id].status !== 'running') return null;
        Object.assign(jobs[id], { moveTo: deviceKey, moveAskedAt: new Date() });
        append(id, note);
        return jobs[id];
      },
      moveJob: async (fromId: string, next: any, notes: any) => {
        const from = jobs[fromId];
        if (!['running', 'error'].includes(from.status) || from.movedTo) {
          return null;
        }
        const id = `next-${++created}`;
        jobs[id] = makeJob(id, {
          ...next,
          status: 'queued',
          claimedBy: null,
          leaseExpiresAt: null,
          checkpointKey: null,
          checkpointSeq: null,
          checkpointAt: null,
          costUsd: null,
          steps: 0,
          startedAt: null,
        });
        Object.assign(from, {
          status: 'moved',
          movedTo: id,
          moveTo: null,
          moveAskedAt: null,
          leaseExpiresAt: null,
          finishedAt: new Date(),
        });
        const lines = notes(id);
        append(fromId, lines.from);
        append(id, lines.to);
        return { from, to: jobs[id] };
      },
      // As the real model: a moved or cancelled job is left as it is.
      report: async (_ws: string, id: string, input: any) => {
        const job = jobs[id];
        if (!job) return null;
        if (['cancelled', 'moved'].includes(job.status)) return job;
        if (input.logAppend) append(id, input.logAppend);
        Object.assign(job, {
          status: input.status ?? job.status,
          costUsd: input.costUsd ?? job.costUsd,
          leaseExpiresAt: new Date(Date.now() + 300_000),
        });
        return job;
      },
      staleMoves: async (
        _ws: string,
        deviceKey: string,
        { leaseBefore, askedBefore }: { leaseBefore: Date; askedBefore: Date }
      ) =>
        Object.values(jobs).filter(
          (job: any) =>
            job.moveTo === deviceKey &&
            job.status === 'running' &&
            (!job.leaseExpiresAt ||
              job.leaseExpiresAt < leaseBefore ||
              job.moveAskedAt < askedBefore)
        ),
      saveCheckpoint: async (id: string, checkpoint: any) => {
        const job = jobs[id];
        if (job?.status !== 'running') return null;
        const replaced = job.checkpointKey;
        Object.assign(job, {
          checkpointKey: checkpoint.key,
          checkpointSeq: checkpoint.seq,
          checkpointAt: checkpoint.at,
        });
        return { replaced };
      },
      clearCheckpoint: async (id: string, key: string) => {
        if (jobs[id].checkpointKey === key) jobs[id].checkpointKey = null;
      },
      noteLeaseLapsed: async () => false,
      noteUnclaimed: async () => false,
    },
  };
  const event: any = {
    emit: (name: string, payload: any) => events.push({ name, payload }),
  };
  const storage: any = {
    put: async (_ws: string, key: string, bytes: Buffer) => {
      blobs.set(key, bytes);
    },
    get: async (_ws: string, key: string) => ({
      body: blobs.has(key) ? Readable.from([blobs.get(key)]) : undefined,
    }),
    delete: async (_ws: string, key: string) => {
      blobs.delete(key);
      deleted.push(key);
    },
  };
  blobs.set('checkpoint-old', Buffer.from('old'));
  const service = new RegistryJobService(
    models,
    undefined,
    event,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    storage
  );
  return { service, jobs, events, blobs, deleted, logs };
}

const move = (
  service: RegistryJobService,
  id: string,
  body: Record<string, unknown> = {},
  userId = 'user-1'
) => service.move(workspaceId, userId, id, body);

test('a run no runner has taken yet is pointed at the cloud', async t => {
  const { service, jobs, logs } = makeService({
    q: makeJob('q', { status: 'queued', leaseExpiresAt: null }),
  });
  const job = await move(service, 'q');
  t.is(job.id, 'q');
  t.is(job.deviceKey, 'cloud');
  t.is(jobs.q.status, 'queued');
  t.regex(logs.q, /Moved to cloud before any runner/);
});

test("a running run whose runner still reports is asked to hand over, and isn't moved yet", async t => {
  const { service, jobs } = makeService({ r: makeJob('r') });
  const job = await move(service, 'r');
  t.is(job.id, 'r');
  t.is(job.moveTo, 'cloud');
  t.is(jobs.r.status, 'running');
  t.falsy(jobs.r.movedTo);
});

test('the runner reporting moved queues the continuation on the cloud, carrying the run', async t => {
  const { service, jobs, events, logs } = makeService({
    r: makeJob('r', { moveTo: 'cloud', moveAskedAt: new Date() }),
  });
  const answer = await service.report(workspaceId, 'r', {
    status: 'moved',
    costUsd: 2,
    logAppend: 'last words\n',
  });
  t.is(answer?.status, 'moved');
  const nextId = jobs.r.movedTo;
  t.truthy(nextId);
  const next = jobs[nextId];
  t.is(next.deviceKey, 'cloud');
  t.is(next.status, 'queued');
  t.is(next.movedFrom, 'r');
  t.deepEqual(next.taskIds, ['task-1']);
  // Its tasks stay in progress, held by the continuation now.
  t.deepEqual(next.startedTaskIds, ['task-1']);
  t.is(next.docId, 'doc-1');
  // What is left of the $5 cap after the $2 the report said was spent.
  t.is(next.maxCostUsd, 3);
  t.regex(logs.r, /Moved to cloud \(moved by you\)/);
  t.regex(logs[nextId], /Goes on from job r on laptop/);
  t.regex(logs[nextId], /checkpoint #7/);
  // Not ended: whoever waits on the run waits on its continuation.
  t.deepEqual(
    events.filter(e => e.name === 'registry.job.finished'),
    []
  );
});

test('the model and effort a run was routed to go with it', async t => {
  const route = { kind: 'code', model: 'opus', effort: 'medium' };
  const { service, jobs } = makeService({
    e: makeJob('e', { status: 'error', route }),
  });
  await move(service, 'e');
  t.deepEqual(jobs[jobs.e.movedTo].route, route);
});

test('a run whose laptop went to sleep moves at once, from the checkpoint the server has', async t => {
  const { service, jobs } = makeService({
    r: makeJob('r', { leaseExpiresAt: new Date(NOW - 120_000) }),
  });
  const job = await move(service, 'r');
  t.not(job.id, 'r');
  t.is(job.movedFrom, 'r');
  t.is(job.deviceKey, 'cloud');
  t.is(jobs.r.status, 'moved');
  t.is(jobs.r.movedTo, job.id);
});

test('a failed run continues in the cloud', async t => {
  const { service, jobs } = makeService({
    e: makeJob('e', { status: 'error', leaseExpiresAt: null, error: 'boom' }),
  });
  const job = await move(service, 'e');
  t.is(job.movedFrom, 'e');
  t.is(jobs.e.status, 'moved');
});

test('what its answer must be goes with the run, and nothing else in its payload', async t => {
  const output = { schema: { type: 'object' } };
  const { service, jobs } = makeService({
    e: makeJob('e', { status: 'error', payload: { output, forkOf: 'x' } }),
    f: makeJob('f', { status: 'error', payload: { forkOf: 'x' } }),
  });
  await move(service, 'e');
  await move(service, 'f');
  t.deepEqual(jobs[jobs.e.movedTo].payload, { output });
  t.is(jobs[jobs.f.movedTo].payload, null);
});

test('Allow all goes with the run', async t => {
  const { service } = makeService({
    e: makeJob('e', { status: 'error', allowAllTools: true }),
  });
  t.true((await move(service, 'e')).allowAllTools);
});

test('a runner that never answers the move (one from before moves) loses the run on its next report', async t => {
  const { service, jobs } = makeService({
    r: makeJob('r', {
      moveTo: 'cloud',
      moveAskedAt: new Date(NOW - MOVE_WAIT_MS - 1000),
    }),
  });
  const answer = await service.report(workspaceId, 'r', {
    status: 'running',
    logAppend: 'still going\n',
  });
  t.is(answer?.status, 'moved');
  t.truthy(jobs.r.movedTo);
  // A later report from it is refused: the run goes on elsewhere.
  const later = await service.report(workspaceId, 'r', { status: 'done' });
  t.is(later?.status, 'moved');
});

test("the cloud's claim takes a run whose laptop went to sleep while it was being moved", async t => {
  const { service, jobs } = makeService({
    r: makeJob('r', {
      moveTo: 'cloud',
      moveAskedAt: new Date(NOW - 10_000),
      leaseExpiresAt: new Date(NOW - 60_000),
    }),
  });
  await service.claimNext(workspaceId, 'cloud', 'cloud-runner');
  t.is(jobs.r.status, 'moved');
  t.is(jobs[jobs.r.movedTo].deviceKey, 'cloud');
});

test('looking at a run whose move went stale moves it', async t => {
  const { service, jobs } = makeService({
    r: makeJob('r', {
      moveTo: 'cloud',
      moveAskedAt: new Date(NOW - MOVE_WAIT_MS - 1000),
    }),
  });
  const seen = await service.get(workspaceId, 'r');
  t.is(seen?.status, 'moved');
  t.is(seen?.movedTo, jobs.r.movedTo);
});

test('refused: someone else, a server job, an ended run, the same device, a device not open to agents', async t => {
  const { service, jobs } = makeService({
    r: makeJob('r'),
    monitor: makeJob('monitor', { agentId: 'monitor:m1' }),
    done: makeJob('done', { status: 'done' }),
    stopped: makeJob('stopped', { status: 'cancelled' }),
    gone: makeJob('gone', { status: 'moved', movedTo: 'x' }),
    spent: makeJob('spent', { status: 'error', costUsd: 5 }),
    shell: makeJob('shell', { status: 'error', model: 'command' }),
  });
  await t.throwsAsync(() => move(service, 'r', {}, 'user-2'), {
    message: /Only the person who started/,
  });
  await t.throwsAsync(() => move(service, 'monitor'), {
    message: /server's own/,
  });
  await t.throwsAsync(() => move(service, 'done'), { message: /finished/ });
  await t.throwsAsync(() => move(service, 'stopped'), { message: /stopped/ });
  await t.throwsAsync(() => move(service, 'gone'), {
    message: /already moved/,
  });
  await t.throwsAsync(() => move(service, 'spent'), { message: /cap/ });
  await t.throwsAsync(() => move(service, 'shell'), {
    message: /can't go to the cloud runner/,
  });
  await t.throwsAsync(() => move(service, 'r', { deviceKey: 'laptop' }), {
    message: /already runs on laptop/,
  });
  await t.throwsAsync(() => move(service, 'r', { deviceKey: 'desk' }), {
    message: /not an agent target/,
  });
  await t.throwsAsync(() => move(service, 'nope'), { message: /No job/ });
  t.is(jobs.r.moveTo, null);
});

test('a checkpoint replaces the one before it, and is read back for the continuation', async t => {
  const { service, jobs, blobs, deleted } = makeService({ r: makeJob('r') });
  const saved = await service.uploadCheckpoint(
    workspaceId,
    'r',
    '8',
    Buffer.from('new checkpoint')
  );
  t.is(saved.seq, 8);
  t.is(jobs.r.checkpointSeq, 8);
  t.not(jobs.r.checkpointKey, 'checkpoint-old');
  t.deepEqual(deleted, ['checkpoint-old']);
  t.is(blobs.size, 1);

  const { body, seq } = await service.readCheckpoint(workspaceId, 'r');
  const chunks: Buffer[] = [];
  for await (const chunk of body) chunks.push(Buffer.from(chunk));
  t.is(Buffer.concat(chunks).toString(), 'new checkpoint');
  t.is(seq, 8);
});

test('a checkpoint is refused once the run has stopped, and when there is none to read', async t => {
  const { service } = makeService({
    gone: makeJob('gone', { status: 'moved' }),
    fresh: makeJob('fresh', { checkpointKey: null }),
  });
  await t.throwsAsync(
    () => service.uploadCheckpoint(workspaceId, 'gone', '1', Buffer.from('x')),
    { message: /not running/ }
  );
  await t.throwsAsync(
    () => service.uploadCheckpoint(workspaceId, 'fresh', '1', Buffer.alloc(0)),
    { message: /empty/ }
  );
  await t.throwsAsync(() => service.readCheckpoint(workspaceId, 'fresh'), {
    message: /no checkpoint/,
  });
});

test('a continuation that finishes drops the checkpoint it went on from', async t => {
  const { service, jobs, deleted } = makeService({
    from: makeJob('from', { status: 'moved', movedTo: 'next' }),
    next: makeJob('next', {
      deviceKey: 'cloud',
      movedFrom: 'from',
      checkpointKey: null,
    }),
  });
  await service.report(workspaceId, 'next', { status: 'done', result: 'ok' });
  t.deepEqual(deleted, ['checkpoint-old']);
  t.is(jobs.from.checkpointKey, null);
});

test('checkpoints are dropped once their run ended more than 14 days ago', async t => {
  const { service, jobs, deleted } = makeService({
    old: makeJob('old', {
      status: 'error',
      finishedAt: new Date(NOW - 15 * 86_400_000),
    }),
  });
  let asked: Date | null = null;
  (service as any).models.registryJob.endedWithCheckpoint = async (
    before: Date
  ) => {
    asked = before;
    return [jobs.old];
  };
  t.is(await service.pruneCheckpoints(NOW), 1);
  t.is(asked!.getTime(), NOW - 14 * 86_400_000);
  t.deepEqual(deleted, ['checkpoint-old']);
  t.is(jobs.old.checkpointKey, null);
});

test("what's left of the cap goes with a moved run", t => {
  t.is(remainingCap({ maxCostUsd: null, costUsd: 3 }), null);
  t.is(remainingCap({ maxCostUsd: 5, costUsd: 1.25 }), 3.75);
  t.is(remainingCap({ maxCostUsd: 5, costUsd: null }), 5);
  t.is(remainingCap({ maxCostUsd: 5, costUsd: 9 }), 0.01);
});
