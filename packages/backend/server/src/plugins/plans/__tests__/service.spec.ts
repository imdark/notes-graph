import test from 'ava';

import { PlanService } from '../service';

/**
 * The conductor end to end against an in-memory store: steps are queued as
 * jobs in the plan's order, a job's result is the next step's reading, and
 * a gate waits for the person who started the run.
 */

const PLAN = `
name: Mini factory
roles:
  writer:
    instructions: Write the story.
  planner:
    instructions: Write the spec.
    device: cloud
  builder:
    access: write
    instructions: Build your part.
steps:
  - id: story
    role: writer
    retries: 1
    sections: [Story]
  - id: spec
    role: planner
    reads: [story]
  - id: approve
    gate: user
    shows: [story, spec]
    question: Build it?
    options:
      Approve: continue
      Change the story: redo story
      Stop: stop
  - id: backend
    role: builder
    needs: [approve]
    reads: [spec]
  - id: frontend
    role: builder
    needs: [approve]
    reads: [spec]
`;

function setup({
  devices = ['laptop', 'cloud'],
  /** For choosing a device: each one's runner, limit and load. */
  fleet = {} as Record<
    string,
    {
      seenSecondsAgo?: number;
      maxJobs?: number;
      load?: number;
      adminOnly?: boolean;
    }
  >,
} = {}) {
  const runs: any[] = [];
  const queued: any[] = [];
  const cancelled: string[] = [];
  const pushes: any[] = [];
  const written: any[] = [];
  /** What each job's runner said it changed in the repo. */
  const changes = new Map<string, unknown>();
  let ids = 0;
  const withSteps = (run: any) => run && { ...run, steps: run.steps };
  const stepById = (id: string) =>
    runs.flatMap(run => run.steps).find(step => step.id === id);
  const apply = (row: any, data: any) => {
    for (const [key, value] of Object.entries<any>(data)) {
      row[key] =
        value && typeof value === 'object' && 'increment' in value
          ? row[key] + value.increment
          : value;
    }
  };
  const models: any = {
    registryDevice: {
      get: async (_: string, key: string) =>
        devices.includes(key) ? { key, agentTarget: true } : null,
      list: async () =>
        [...devices].sort().map(key => ({
          key,
          agentTarget: true,
          adminOnly: !!fleet[key]?.adminOnly,
          maxJobs: fleet[key]?.maxJobs ?? null,
          runnerSeenAt:
            fleet[key]?.seenSecondsAgo === undefined
              ? null
              : new Date(Date.now() - fleet[key].seenSecondsAgo * 1000),
        })),
    },
    registryJob: {
      get: async (_: string, id: string) => ({
        movedTo: 'job-moved',
        work: queued.find(job => job.id === id)?.origin.plan.work ?? null,
        changes: changes.get(id) ?? null,
      }),
    },
    planRun: {
      create: async (input: any) => {
        const run = {
          id: `run${++ids}`,
          status: 'running',
          error: null,
          finishedAt: null,
          createdAt: new Date(),
          ...input,
          steps: [],
        };
        run.steps = input.steps.map((step: any) => ({
          id: `row${++ids}`,
          planRunId: run.id,
          status: 'pending',
          attempt: 0,
          jobId: null,
          output: null,
          feedback: null,
          error: null,
          branch: null,
          discard: false,
          rounds: 0,
          objections: null,
          startedAt: null,
          finishedAt: null,
          ...step,
        }));
        runs.push(run);
        return withSteps(run);
      },
      get: async (workspaceId: string, id: string) =>
        withSteps(
          runs.find(r => r.id === id && r.workspaceId === workspaceId)
        ) ?? null,
      list: async () => runs,
      listWaiting: async () =>
        runs.filter(r => r.steps.some((s: any) => s.status === 'waiting')),
      moveRun: async (id: string, from: string[], data: any) => {
        const run = runs.find(r => r.id === id);
        if (!from.includes(run.status)) return false;
        apply(run, data);
        return true;
      },
      moveStep: async (id: string, from: string, data: any) => {
        const row = stepById(id);
        if (row.status !== from) return false;
        apply(row, data);
        return true;
      },
      updateStep: async (id: string, data: any) => apply(stepById(id), data),
      closeOpenSteps: async (planRunId: string, error: string) => {
        const run = runs.find(r => r.id === planRunId);
        for (const row of run.steps) {
          if (row.status === 'running' || row.status === 'waiting') {
            apply(row, { status: 'failed', error });
          }
        }
      },
      resetSteps: async (
        planRunId: string,
        stepIds: string[],
        options: any
      ) => {
        const run = runs.find(r => r.id === planRunId);
        for (const row of run.steps) {
          if (!stepIds.includes(row.stepId)) continue;
          apply(row, {
            status: 'pending',
            attempt: 0,
            jobId: null,
            error: null,
            feedback: options.feedback ?? null,
            ...(options.keepOutput ? {} : { output: null }),
          });
        }
      },
      addSteps: async (planRunId: string, steps: any[]) => {
        const run = runs.find(r => r.id === planRunId);
        for (const step of steps) {
          run.steps.push({
            id: `row${++ids}`,
            planRunId,
            status: 'pending',
            attempt: 0,
            jobId: null,
            output: null,
            feedback: null,
            error: null,
            branch: null,
            discard: false,
            rounds: 0,
            objections: null,
            startedAt: null,
            finishedAt: null,
            ...step,
          });
        }
      },
      removeSteps: async (planRunId: string, stepIds: string[]) => {
        const run = runs.find(r => r.id === planRunId);
        run.steps = run.steps.filter((s: any) => !stepIds.includes(s.stepId));
      },
      deviceLoads: async () =>
        Object.fromEntries(
          Object.entries(fleet).map(([key, device]) => [key, device.load ?? 0])
        ),
      findStepByJob: async (jobId: string) => {
        for (const run of runs) {
          const row = run.steps.find((s: any) => s.jobId === jobId);
          if (row) return { ...row, planRun: run };
        }
        return null;
      },
    },
  };
  const jobs: any = {
    enqueue: async (
      workspaceId: string,
      userId: string,
      deviceKey: string,
      body: any,
      origin: any
    ) => {
      if (body.instructions.includes('cannot be queued')) {
        throw new Error('the device is gone');
      }
      const job = {
        id: `job${queued.length + 1}`,
        workspaceId,
        userId,
        deviceKey,
        body,
        origin,
      };
      queued.push(job);
      return job;
    },
    cancel: async (_: string, id: string) => cancelled.push(id),
  };
  const push: any = {
    planNotice: async (...args: any[]) => pushes.push(args),
  };
  const writer: any = {
    insertUnderBlock: async (...args: any[]) => written.push(args),
  };
  const service = new PlanService(models, jobs, push, undefined, writer);
  /** The step's job ends, as the registry would announce it. */
  const ends = async (stepId: string, over: any = {}) => {
    const job = [...queued]
      .reverse()
      .find(j => j.origin.plan.stepId === stepId);
    const { changed, commits = changed ? 1 : 0, ...event } = over;
    if (changed) {
      changes.set(job.id, {
        git: {
          commits: Array.from({ length: commits }, (_, i) => ({
            sha: `c${i}`,
          })),
          stat: changed.map((path: string) => ({ path, added: 1, removed: 0 })),
        },
      });
    }
    await service.onJobFinished({
      workspaceId: 'ws',
      jobId: job.id,
      agentId: job.body.agentId,
      deviceKey: job.deviceKey,
      kind: 'agent',
      status: 'done',
      result: `## Story\n\n${stepId} document`,
      error: null,
      ...event,
    });
  };
  const start = (over: any = {}) =>
    service.start('ws', 'u1', {
      plan: PLAN,
      goal: 'Invoice reminders\nwith details',
      deviceKey: 'laptop',
      docId: 'd1',
      blockId: 'b1',
      ...over,
    });
  const status = async (runId: string) => {
    const run = await service.get('ws', runId);
    return Object.fromEntries(run.steps.map(step => [step.id, step.status]));
  };
  return {
    service,
    runs,
    queued,
    cancelled,
    pushes,
    written,
    ends,
    start,
    status,
  };
}

test('a run starts its first step as a job with the role and the task', async t => {
  const { start, queued } = setup();
  const run = await start();
  t.is(run.status, 'running');
  t.is(run.name, 'Mini factory');
  t.deepEqual(
    run.steps.map(s => [s.id, s.status]),
    [
      ['story', 'running'],
      ['spec', 'pending'],
      ['approve', 'pending'],
      ['backend', 'pending'],
      ['frontend', 'pending'],
    ]
  );
  t.is(queued.length, 1);
  const [job] = queued;
  t.is(job.deviceKey, 'laptop');
  t.is(job.userId, 'u1');
  t.like(job.body, {
    agentId: 'plan:Mini factory:writer',
    agentName: 'Mini factory: writer',
    title: 'writer: Invoice reminders',
    model: 'claude-code',
    access: 'read',
    docId: 'd1',
    blockId: 'b1',
  });
  // A step is not the task: the job claims no to-do.
  t.is(job.body.taskIds, undefined);
  t.regex(job.body.instructions, /You are the writer/);
  t.regex(job.body.context, /# The task\n\nInvoice reminders\nwith details/);
  t.deepEqual(job.origin, {
    plan: { runId: run.id, stepId: 'story', parentJobId: null, work: null },
  });
});

test("a step's document is the next step's reading, on that role's device", async t => {
  const { start, queued, ends, status } = setup();
  const run = await start();
  await ends('story');
  t.like(await status(run.id), { story: 'done', spec: 'running' });
  const spec = queued[1];
  t.is(spec.deviceKey, 'cloud');
  t.regex(spec.body.context, /# Document: story\n\n## Story\n\nstory document/);
  t.is(spec.origin.plan.parentJobId, 'job1');
});

test('the run stops at the gate, shows the documents and tells the person', async t => {
  const { start, queued, ends, service, pushes, written } = setup();
  const run = await start();
  await ends('story');
  await ends('spec');
  const now = await service.get('ws', run.id);
  t.is(now.status, 'waiting');
  const gate = now.steps.find(s => s.id === 'approve')!;
  t.like(gate, { status: 'waiting', question: 'Build it?' });
  t.deepEqual(gate.options, ['Approve', 'Change the story', 'Stop']);
  // Nothing is built before the answer.
  t.is(queued.length, 2);
  t.is(pushes.length, 1);
  t.regex(pushes[0][2], /Build it\? \(Approve \/ Change the story \/ Stop\)/);
  // Folded under the block the run was started from.
  const [ws, docId, blockId, items] = written[0];
  t.deepEqual([ws, docId, blockId], ['ws', 'd1', 'b1']);
  t.deepEqual(
    items.map((item: any) => item.text),
    ['Mini factory: story', 'Mini factory: spec']
  );
  t.deepEqual(items[0].children, ['## Story', 'story document']);
  t.deepEqual(
    (await service.waiting('ws')).map(r => r.id),
    [run.id]
  );
  // Only who started it answers it, so another member's list leaves it out.
  t.is((await service.waiting('ws', 'u1')).length, 1);
  t.deepEqual(await service.waiting('ws', 'someone-else'), []);
  // A step's document goes by the name the gate shows.
  t.is(now.steps.find(s => s.id === 'story')!.produces, gate.shows![0]);
});

test('approved, the steps that need the same step start together', async t => {
  const { start, queued, ends, service, status, pushes } = setup();
  const run = await start();
  await ends('story');
  await ends('spec');
  const after = await service.answer('ws', run.id, 'approve', 'u1', {
    option: 'approve',
  });
  t.is(after.status, 'running');
  t.deepEqual(
    queued.slice(2).map(j => j.origin.plan.stepId),
    ['backend', 'frontend']
  );
  t.is(queued[2].body.access, 'write');
  await ends('backend');
  t.like(await status(run.id), { backend: 'done', frontend: 'running' });
  await ends('frontend');
  const done = await service.get('ws', run.id);
  t.is(done.status, 'done');
  t.truthy(done.finishedAt);
  t.is(pushes.at(-1)[2], 'Every step is done.');
});

test('sent back, a step runs again with the words, and what was built on it too', async t => {
  const { start, queued, ends, service, status } = setup();
  const run = await start();
  await ends('story');
  await ends('spec');
  await service.answer('ws', run.id, 'approve', 'u1', {
    option: 'Change the story',
    text: 'Reminders by email only.',
  });
  t.deepEqual(await status(run.id), {
    story: 'running',
    spec: 'pending',
    approve: 'pending',
    backend: 'pending',
    frontend: 'pending',
  });
  const again = queued[2];
  t.is(again.origin.plan.stepId, 'story');
  t.regex(
    again.body.context,
    /# Your earlier version of "story"\n\n## Story\n\nstory document/
  );
  t.regex(again.body.context, /Their words:\n\nReminders by email only\./);
  await ends('story', { result: '## Story\n\nsecond story' });
  // The spec is written afresh from the new story, with no words of its own.
  t.regex(queued[3].body.context, /second story/);
  t.notRegex(queued[3].body.context, /Sent back/);
  await ends('spec');
  const now = await service.get('ws', run.id);
  t.is(now.steps.find(s => s.id === 'approve')!.status, 'waiting');
  // Sent back, a step counts its attempts from one again.
  t.is(now.steps.find(s => s.id === 'story')!.attempt, 1);
});

test('stopped at the gate, nothing more runs', async t => {
  const { start, queued, ends, service } = setup();
  const run = await start();
  await ends('story');
  await ends('spec');
  const after = await service.answer('ws', run.id, 'approve', 'u1', {
    option: 'Stop',
  });
  t.is(after.status, 'stopped');
  t.is(queued.length, 2);
  await t.throwsAsync(
    service.answer('ws', run.id, 'approve', 'u1', { option: 'Approve' }),
    { message: /stopped/ }
  );
});

test('only the starter answers, with one of the options, once', async t => {
  const { start, ends, service } = setup();
  const run = await start();
  await t.throwsAsync(
    service.answer('ws', run.id, 'approve', 'u1', { option: 'Approve' }),
    { message: /not waiting for an answer/ }
  );
  await ends('story');
  await ends('spec');
  await t.throwsAsync(
    service.answer('ws', run.id, 'approve', 'u2', { option: 'Approve' }),
    { message: /Only the person who started this run/ }
  );
  await t.throwsAsync(
    service.answer('ws', run.id, 'approve', 'u1', { option: 'Maybe' }),
    { message: /Pick one of: Approve, Change the story, Stop/ }
  );
  await t.throwsAsync(
    service.answer('ws', run.id, 'story', 'u1', { option: 'Approve' }),
    { message: /No gate 'story'/ }
  );
});

test('a document missing a heading is sent back once, then fails the run', async t => {
  const { start, queued, ends, service, pushes } = setup();
  const run = await start();
  await ends('story', { result: 'No headings here.' });
  t.is(queued.length, 2);
  t.is(queued[1].origin.plan.stepId, 'story');
  t.regex(queued[1].body.context, /missing these headings: "Story"/);
  t.regex(queued[1].body.context, /No headings here\./);
  await ends('story', { result: 'Still none.' });
  const failed = await service.get('ws', run.id);
  t.is(failed.status, 'failed');
  t.regex(failed.error!, /Step story failed: The document "story" is missing/);
  t.is(queued.length, 2);
  t.regex(pushes.at(-1)[2], /Step story failed/);
});

test('a failed run is retried as the plan allows; a step with no retries fails the run', async t => {
  const { start, queued, ends, service } = setup();
  const run = await start();
  await ends('story', {
    status: 'error',
    result: null,
    error: 'out of budget',
  });
  t.is(queued.length, 2);
  t.regex(queued[1].body.context, /Its run failed: out of budget/);
  await ends('story');
  await ends('spec', { status: 'error', result: null, error: 'crashed' });
  const failed = await service.get('ws', run.id);
  t.is(failed.status, 'failed');
  t.regex(failed.error!, /Step spec failed: Its run failed: crashed/);
});

test('a step whose run is cancelled stops the plan run and its other steps', async t => {
  const { start, ends, service, cancelled } = setup();
  const run = await start();
  await ends('story');
  await ends('spec');
  await service.answer('ws', run.id, 'approve', 'u1', { option: 'Approve' });
  await ends('backend', { status: 'cancelled', result: null });
  const stopped = await service.get('ws', run.id);
  t.is(stopped.status, 'stopped');
  t.regex(stopped.error!, /Step backend was cancelled/);
  // The frontend's job was still going.
  t.deepEqual(cancelled, ['job4']);
  // No step of an ended run reads as still going.
  t.like(
    stopped.steps.find(s => s.id === 'frontend'),
    { status: 'failed', error: 'Stopped with the run' }
  );
});

test('stopping a run by hand cancels what is going', async t => {
  const { start, service, cancelled, ends, queued } = setup();
  const run = await start();
  const stopped = await service.stop('ws', run.id, 'u1');
  t.is(stopped.status, 'stopped');
  t.deepEqual(cancelled, ['job1']);
  t.like(stopped.steps[0], { status: 'failed', error: 'Stopped with the run' });
  // A job that ends after the stop starts nothing.
  await ends('story');
  t.is(queued.length, 1);
});

test('a run moved to another device is followed there', async t => {
  const { start, ends, service, runs } = setup();
  const run = await start();
  await ends('story', { status: 'moved', result: null });
  t.is(runs[0].steps[0].jobId, 'job-moved');
  t.is((await service.get('ws', run.id)).steps[0].status, 'running');
});

test('an older job of a step ending late changes nothing', async t => {
  const { start, ends, service, queued } = setup();
  const run = await start();
  await ends('story', { result: 'No headings.' });
  // job1 was replaced by job2: announcing job1 again finds no step.
  await service.onJobFinished({
    workspaceId: 'ws',
    jobId: 'job1',
    agentId: 'a',
    deviceKey: 'laptop',
    kind: 'agent',
    status: 'done',
    result: '## Story\n\nlate',
    error: null,
  });
  t.is(queued.length, 2);
  t.is((await service.get('ws', run.id)).steps[0].status, 'running');
});

test('a step that cannot be queued fails the run', async t => {
  const { service } = setup();
  const run = await service.start('ws', 'u1', {
    plan: 'name: P\nroles: {r: {instructions: "This cannot be queued"}}\nsteps: [{id: a, role: r}]',
    goal: 'x',
    deviceKey: 'laptop',
  });
  t.is(run.status, 'failed');
  t.regex(
    run.error!,
    /Step a failed: Couldn't queue its run: the device is gone/
  );
});

test('a run is refused without a goal, a device agents run on, or a plan', async t => {
  const { service, start } = setup({ devices: ['laptop'] });
  await t.throwsAsync(start({ goal: ' ' }), { message: /goal is required/ });
  await t.throwsAsync(start({ deviceKey: 'nowhere' }), {
    message: /Device 'nowhere' is not in this workspace/,
  });
  // The planner's own device is checked before anything starts.
  await t.throwsAsync(start(), { message: /Device 'cloud'/ });
  await t.throwsAsync(start({ plan: 'name: X' }), {
    message: 'The plan has no roles',
  });
  await t.throwsAsync(
    service.start('ws', 'u1', { goal: 'g', deviceKey: 'laptop' }),
    { message: /Say which plan/ }
  );
  await t.throwsAsync(start({ plan: '', template: 'nope' }), {
    message: /No plan template 'nope'/,
  });
});

test('a shipped template runs', async t => {
  const { service, queued } = setup();
  const run = await service.start('ws', 'u1', {
    template: 'software-factory',
    goal: 'Invoice reminders',
    deviceKey: 'laptop',
  });
  t.is(run.name, 'Software factory');
  t.is(queued[0].origin.plan.stepId, 'research');
  t.is(queued[0].body.access, 'read');
});

test('checking a plan says what is wrong without running it', t => {
  const { service } = setup();
  t.deepEqual(service.check('name: X'), {
    ok: false,
    error: 'The plan has no roles',
  });
  t.true(service.check(PLAN).ok);
  // Both rules of who-does-what: one owner per lane, and only known asks.
  const shared = LANES.replace(
    'writes: [frontend]',
    'writes: [frontend, backend]'
  );
  t.like(service.check(shared), {
    ok: false,
    error:
      'Roles backend-builder and frontend-builder both write the lane backend: a lane has one owning role, so a check\'s "Fix:" goes to one owner. Split the lane, or give it to one role.',
  });
  t.like(
    service.check(
      PLAN.replace('Write the spec.', 'Write the spec.\n    asks: [boss]')
    ),
    {
      ok: false,
      error:
        'Role planner asks boss, which is neither a role of the plan nor the user',
    }
  );
  const checked = service.check(ASKING_PLAN);
  t.deepEqual(checked.ok && checked.plan.roles.builder.asks, ['planner']);
});

const LANES = `
name: Lanes
lanes:
  backend: [packages/backend/**]
  frontend: [packages/frontend/**, "*.md"]
roles:
  planner:
    instructions: Write the spec.
  backend-builder:
    access: write
    writes: [backend]
    instructions: Build the backend.
  frontend-builder:
    access: write
    writes: [frontend]
    instructions: Build the frontend.
  reviewer:
    instructions: Review the code.
steps:
  - id: spec
    role: planner
  - id: backend
    role: backend-builder
    needs: [spec]
    reads: [spec]
    retries: 1
  - id: frontend
    role: frontend-builder
    needs: [spec]
    reads: [spec]
  - id: review
    role: reviewer
    needs: [backend, frontend]
    reads: [spec]
`;

const workOf = (queued: any[], stepId: string) =>
  [...queued].reverse().find(j => j.origin.plan.stepId === stepId).origin.plan
    .work;

test('builders start together, each on its own branch with its own paths', async t => {
  const { start, queued, ends } = setup();
  const run = await start({ plan: LANES });
  t.is(workOf(queued, 'spec'), null);
  await ends('spec');
  t.deepEqual(
    queued.slice(1).map(j => j.origin.plan.stepId),
    ['backend', 'frontend']
  );
  t.deepEqual(workOf(queued, 'backend'), {
    branch: `plan/${run.id.slice(0, 8)}/backend`,
    merge: [],
    writablePaths: ['packages/backend/**'],
    fresh: false,
  });
  t.deepEqual(workOf(queued, 'frontend').writablePaths, [
    'packages/frontend/**',
    '*.md',
  ]);
  t.regex(
    queued[1].body.instructions,
    /only files under these paths: packages\/backend\/\*\*/
  );
});

test('a step after the builders is given their branches, and changes nothing', async t => {
  const { start, queued, ends, service } = setup();
  const run = await start({ plan: LANES });
  await ends('spec');
  await ends('backend', { changed: ['packages/backend/server/src/a.ts'] });
  // It wrote nothing: there is no branch of its to merge.
  await ends('frontend');
  t.deepEqual(workOf(queued, 'review'), {
    branch: null,
    merge: [`plan/${run.id.slice(0, 8)}/backend`],
    writablePaths: [],
    fresh: false,
  });
  const dto = await service.get('ws', run.id);
  t.is(
    dto.steps.find(s => s.id === 'backend')?.branch,
    workOf(queued, 'review').merge[0]
  );
  t.is(dto.steps.find(s => s.id === 'frontend')?.branch, null);
});

test('work outside the lane sends the step back with a fresh branch', async t => {
  const { start, queued, ends, status } = setup();
  const run = await start({ plan: LANES });
  await ends('spec');
  await ends('backend', {
    changed: [
      'packages/backend/server/src/a.ts',
      'packages/frontend/core/src/b.ts',
    ],
  });
  t.is((await status(run.id)).backend, 'running');
  const again = [...queued]
    .reverse()
    .find(j => j.origin.plan.stepId === 'backend');
  t.true(again.origin.plan.work.fresh);
  t.regex(again.body.context, /outside the paths you may change/);
  t.regex(again.body.context, /packages\/frontend\/core\/src\/b\.ts/);
  t.notRegex(again.body.context, /src\/a\.ts/);

  // Out of its lane again, with no retries left: the run fails.
  await ends('backend', { changed: ['README.md'] });
  t.is((await status(run.id)).backend, 'failed');
});

test('a rename out of the lane counts, whichever end is outside', async t => {
  const { start, ends, status } = setup();
  const run = await start({ plan: LANES });
  await ends('spec');
  await ends('frontend', {
    changed: ['packages/{frontend => backend}/core/x.ts'],
  });
  t.is((await status(run.id)).frontend, 'failed');
});

test('a reading step that changed files is sent back', async t => {
  const { start, ends, status, service } = setup();
  const run = await start({ plan: LANES });
  await ends('spec');
  await ends('backend', { changed: ['packages/backend/a.ts'] });
  await ends('frontend', { changed: ['packages/frontend/b.ts', 'NOTES.md'] });
  await ends('review', { changed: ['packages/backend/a.ts'], commits: 0 });
  t.is((await status(run.id)).review, 'failed');
  const dto = await service.get('ws', run.id);
  t.regex(dto.steps.find(s => s.id === 'review')?.error ?? '', /only reads/);
});

test("a run's own lanes replace the plan's", async t => {
  const { start, queued, ends, service } = setup();
  await start({ plan: LANES, lanes: { backend: ['server/**'] } });
  await ends('spec');
  t.deepEqual(workOf(queued, 'backend').writablePaths, ['server/**']);
  t.deepEqual(workOf(queued, 'frontend').writablePaths, [
    'packages/frontend/**',
    '*.md',
  ]);
  await t.throwsAsync(
    service.start('ws', 'u1', {
      plan: LANES,
      goal: 'x',
      deviceKey: 'laptop',
      lanes: { backend: ['../elsewhere/**'] },
    }),
    { message: /path inside the repo/ }
  );
});

const CHECKED = `
name: Checked
lanes:
  backend: [server/**]
  frontend: [web/**]
roles:
  backend-builder:
    access: full
    writes: [backend]
    instructions: Build the backend.
  frontend-builder:
    access: full
    writes: [frontend]
    instructions: Build the frontend.
  verifier:
    access: full
    writes: none
    instructions: Run the checks.
steps:
  - id: backend
    role: backend-builder
    needs: []
  - id: frontend
    role: frontend-builder
    needs: []
  - id: verify
    role: verifier
    needs: [backend, frontend]
    retries: 1
    check:
      sendsBack: [backend, frontend]
      rounds: 2
  - id: ship
    gate: user
    shows: [verify]
    options:
      Ship: continue
      Stop: stop
`;

const lastJob = (queued: any[], stepId: string) =>
  [...queued].reverse().find(j => j.origin.plan.stepId === stepId);

async function built(over: any = {}) {
  const made = setup();
  const run = await made.start({ plan: CHECKED, ...over });
  await made.ends('backend', { changed: ['server/a.ts'] });
  await made.ends('frontend', { changed: ['web/b.ts'] });
  return { ...made, run };
}

test('a check that passes lets the plan go on', async t => {
  const { run, ends, status, queued } = await built();
  const verify = lastJob(queued, 'verify');
  // It runs commands on both halves merged, and may change no file.
  t.deepEqual(verify.origin.plan.work.writablePaths, []);
  t.is(verify.origin.plan.work.branch, null);
  t.is(verify.origin.plan.work.merge.length, 2);
  t.regex(verify.body.instructions, /VERDICT: PASS/);
  t.regex(
    verify.body.instructions,
    /- backend \(backend-builder; owns server\/\*\*\)/
  );
  await ends('verify', { result: 'All good.\n\nVERDICT: PASS' });
  t.like(await status(run.id), { verify: 'done', ship: 'waiting' });
});

test('a check that fails sends each problem to the step that owns it', async t => {
  const { run, ends, status, queued, service } = await built();
  await ends('verify', {
    result:
      'Checked.\n\n## Fix: backend\n\nGET /items returns 500: server/a.ts:12 reads a null.\n\nVERDICT: FAIL',
  });
  // Only the backend goes round again; the frontend's work stands.
  t.like(await status(run.id), {
    backend: 'running',
    frontend: 'done',
    verify: 'pending',
    ship: 'pending',
  });
  const again = lastJob(queued, 'backend');
  t.regex(again.body.context, /The verify step checked the work/);
  t.regex(again.body.context, /GET \/items returns 500/);
  t.notRegex(again.body.context, /VERDICT/);
  // It goes on from its branch, not from nothing.
  t.false(again.origin.plan.work.fresh);

  // It fixed it without a new commit being counted: its branch still stands.
  await ends('backend');
  const verify = lastJob(queued, 'verify');
  t.is(verify.origin.plan.work.merge.length, 2);
  const dto = await service.get('ws', run.id);
  t.like(
    dto.steps.find(s => s.id === 'verify'),
    { rounds: 1, maxRounds: 2 }
  );
  await ends('verify', { result: 'VERDICT: PASS' });
  t.like(await status(run.id), { verify: 'done', ship: 'waiting' });
});

test('a check run again retests the objections it sent back', async t => {
  const { run, ends, status, queued, runs } = await built();
  const verifyRow = () =>
    runs[0].steps.find((row: any) => row.stepId === 'verify');
  t.notRegex(lastJob(queued, 'verify').body.context, /Your last verdict/);
  await ends('verify', {
    result:
      '## Fix: backend\n\nGET /items returns 500: server/a.ts:12 reads a null.\n\nVERDICT: FAIL',
  });
  await ends('backend');
  // The same check, in a new run, is handed what it objected to.
  const retest = lastJob(queued, 'verify');
  t.regex(retest.body.context, /# Your last verdict/);
  t.regex(retest.body.context, /GET \/items returns 500/);
  // A retest that fails again replaces what it is handed next time.
  await ends('verify', {
    result: '## Fix: backend\n\nPOST /items drops the body.\n\nVERDICT: FAIL',
  });
  await ends('backend');
  const second = lastJob(queued, 'verify');
  t.regex(second.body.context, /POST \/items drops the body/);
  t.notRegex(second.body.context, /GET \/items returns 500/);
  // Once it passes, nothing is left to retest.
  await ends('verify', { result: 'VERDICT: PASS' });
  t.like(await status(run.id), { verify: 'done', ship: 'waiting' });
  t.is(verifyRow().objections, null);
});

test('out of rounds, the plan run fails with the last verdict', async t => {
  const { run, ends, service } = await built();
  const fail = { result: '## Fix: frontend\n\nStill broken.\n\nVERDICT: FAIL' };
  await ends('verify', fail);
  await ends('frontend');
  await ends('verify', fail);
  await ends('frontend');
  await ends('verify', fail);
  const dto = await service.get('ws', run.id);
  t.is(dto.status, 'failed');
  const verify = dto.steps.find(s => s.id === 'verify');
  t.regex(
    verify?.error ?? '',
    /Still failing after 2 rounds of fixes \(frontend\)/
  );
  t.regex(verify?.output ?? '', /Still broken/);
});

test('a check with no verdict it can act on is asked again', async t => {
  const { run, ends, status, queued } = await built();
  await ends('verify', { result: 'Looks fine to me.' });
  t.is((await status(run.id)).verify, 'running');
  t.regex(lastJob(queued, 'verify').body.context, /has no verdict/);
  // A fail that names nobody, with its one retry used: the run fails.
  await ends('verify', { result: 'It is broken.\n\nVERDICT: FAIL' });
  t.is((await status(run.id)).verify, 'failed');
});

test('a check cannot send back a step it was not given', async t => {
  const { run, ends, status, queued } = await built();
  await ends('verify', {
    result: '## Fix: ship\n\nDo it again.\n\nVERDICT: FAIL',
  });
  t.is((await status(run.id)).verify, 'running');
  t.regex(lastJob(queued, 'verify').body.context, /which you cannot/);
});

test('a check that changed a file is sent back, whatever its verdict', async t => {
  const { run, ends, status, queued } = await built();
  await ends('verify', {
    result: 'VERDICT: PASS',
    changed: ['server/a.ts'],
    commits: 0,
  });
  t.is((await status(run.id)).verify, 'running');
  t.regex(lastJob(queued, 'verify').body.context, /only reads the code/);
});

test('a step sent back gets its retries afresh', async t => {
  const { start, ends, status, service } = setup();
  const run = await start();
  await ends('story', { result: 'no heading' });
  await ends('story');
  await ends('spec');
  await service.answer('ws', run.id, 'approve', 'u1', {
    option: 'Change the story',
    text: 'Shorter.',
  });
  // Its one retry was used before the gate; sent back, it has it again.
  await ends('story', { result: 'no heading' });
  t.is((await status(run.id)).story, 'running');
});

const SPLIT = `
name: Split
lanes:
  backend: [server/**]
  frontend: [web/**]
roles:
  planner:
    instructions: Plan.
  backend-builder:
    access: full
    writes: [backend]
    instructions: Build the backend.
  frontend-builder:
    access: full
    writes: [frontend]
    instructions: Build the frontend.
  verifier:
    access: full
    writes: none
    instructions: Check.
steps:
  - id: spec
    role: planner
    retries: 1
  - id: approve
    gate: user
    shows: [spec]
    options:
      Approve: continue
      Change the spec: redo spec
      Stop: stop
  - id: backend
    role: backend-builder
    split: spec
    needs: [approve]
    reads: [spec]
  - id: frontend
    role: frontend-builder
    split: spec
    needs: [approve]
    reads: [spec]
  - id: verify
    role: verifier
    needs: [backend, frontend]
    check:
      sendsBack: [backend, frontend]
`;

const specDoc = (lines: string) => `The spec.\n\n## Work split\n${lines}`;
const stepIds = async (service: any, runId: string) =>
  (await service.get('ws', runId)).steps.map((s: any) => s.id);

test('the planner is told to split the work, and asked again when it does not', async t => {
  const { start, queued, ends, status } = setup();
  const run = await start({ plan: SPLIT });
  t.regex(queued[0].body.instructions, /section headed "Work split"/);
  await ends('spec', { result: 'A spec with no split.' });
  t.is((await status(run.id)).spec, 'running');
  t.regex(queued[1].body.context, /no work split/);
});

test('a part with no work does not run; one with two pieces gets two agents', async t => {
  const { start, queued, ends, status, service } = setup();
  const run = await start({ plan: SPLIT });
  await ends('spec', {
    result: specDoc(
      '- backend: The table\n- backend: The job\n- frontend: none'
    ),
  });
  t.deepEqual(await stepIds(service, run.id), [
    'spec',
    'approve',
    'backend-1',
    'backend-2',
    'verify',
  ]);
  t.deepEqual((await service.get('ws', run.id)).skipped, ['frontend']);
  await service.answer('ws', run.id, 'approve', 'u1', { option: 'Approve' });
  // Both pieces start together, each on its own branch, told its piece.
  const pieces = queued.slice(-2);
  t.deepEqual(
    pieces.map(j => j.origin.plan.stepId),
    ['backend-1', 'backend-2']
  );
  t.regex(pieces[0].body.instructions, /part 1 of 2/);
  t.regex(pieces[0].body.instructions, /The table/);
  t.regex(pieces[1].origin.plan.work.branch, /\/backend-2$/);
  await ends('backend-1', { changed: ['server/table.ts'] });
  t.is((await status(run.id)).verify, 'pending');
  await ends('backend-2', { changed: ['server/job.ts'] });
  const verify = queued.at(-1);
  t.is(verify.origin.plan.stepId, 'verify');
  t.is(verify.origin.plan.work.merge.length, 2);
  t.regex(verify.body.instructions, /- backend-1 \(backend-builder/);
  await ends('verify', { result: 'VERDICT: PASS' });
  t.is((await service.get('ws', run.id)).status, 'done');
});

test('a spec sent back is split again from what it says now', async t => {
  const { start, ends, service, cancelled } = setup();
  const run = await start({ plan: SPLIT });
  await ends('spec', {
    result: specDoc(
      '- backend: The table\n- backend: The job\n- frontend: The screen'
    ),
  });
  t.true((await stepIds(service, run.id)).includes('backend-2'));
  await service.answer('ws', run.id, 'approve', 'u1', {
    option: 'Change the spec',
    text: 'One backend piece is enough.',
  });
  // While it is rewritten the plan is the plan as written again.
  t.deepEqual(await stepIds(service, run.id), [
    'spec',
    'approve',
    'backend',
    'frontend',
    'verify',
  ]);
  await ends('spec', {
    result: specDoc('- backend: All of it\n- frontend: none'),
  });
  t.deepEqual(await stepIds(service, run.id), [
    'spec',
    'approve',
    'backend',
    'verify',
  ]);
  t.deepEqual(cancelled, []);
});

test('a role that may choose its device gets one that is up and least busy', async t => {
  const plan = (device: string) => `
name: Pick
roles:
  worker:
    device: ${device}
    instructions: Work.
steps:
  - id: work
    role: worker
`;
  const pick = async (
    device: string,
    fleet: any,
    devices = ['cloud', 'desk', 'laptop']
  ) => {
    const made = setup({ devices, fleet });
    await made.start({ plan: plan(device) });
    return made.queued[0].deviceKey;
  };
  // Up beats down; among those up, the least busy for what it can take.
  t.is(
    await pick('auto', {
      cloud: { seenSecondsAgo: 5, load: 3, maxJobs: 4 },
      desk: { seenSecondsAgo: 5, load: 1 },
    }),
    'cloud'
  );
  t.is(
    await pick('auto', {
      cloud: { seenSecondsAgo: 5, load: 2 },
      desk: { seenSecondsAgo: 5, load: 1 },
    }),
    'desk'
  );
  t.is(
    await pick('auto', {
      cloud: { seenSecondsAgo: 900 },
      desk: { seenSecondsAgo: 5, load: 9 },
    }),
    'desk'
  );
  // Nobody listening: the run's own device, where the job waits.
  t.is(await pick('auto', { cloud: { seenSecondsAgo: 900 } }), 'laptop');
  // Only the devices it names; an admin-only one only when named.
  t.is(
    await pick('[desk, cloud]', {
      cloud: { seenSecondsAgo: 5 },
      desk: { seenSecondsAgo: 5 },
      laptop: { seenSecondsAgo: 5 },
    }),
    'desk'
  );
  t.is(
    await pick('auto', {
      cloud: { seenSecondsAgo: 5, adminOnly: true },
      desk: { seenSecondsAgo: 5, load: 5 },
    }),
    'desk'
  );
  t.is(
    await pick('[cloud]', { cloud: { seenSecondsAgo: 5, adminOnly: true } }),
    'cloud'
  );
});

test('a device a role may choose has to be one agents may run on', async t => {
  const { service } = setup();
  await t.throwsAsync(
    service.start('ws', 'u1', {
      plan: 'name: P\nroles:\n  r:\n    device: [cloud, gone]\n    instructions: x\nsteps:\n  - id: a\n    role: r\n',
      goal: 'x',
      deviceKey: 'laptop',
    }),
    { message: /Device 'gone'/ }
  );
});

const ASKING_PLAN = `
name: Asking
roles:
  planner:
    instructions: Write the spec.
  builder:
    access: write
    instructions: Build it.
    asks: [planner]
  writer:
    instructions: Write it up.
steps:
  - id: story
    role: writer
  - id: spec
    role: planner
    reads: [story]
  - id: build
    role: builder
    reads: [spec]
`;

test("a step's question to another role is answered by a run of that role", async t => {
  const { service, start, ends, queued } = setup();
  const run = await start({ plan: ASKING_PLAN });
  await ends('story', { result: 'Customers forget to pay.' });
  await ends('spec', { result: '## Spec\nUse REST.' });
  const build = queued.find(job => job.origin.plan?.stepId === 'build');
  const job: any = {
    id: build.id,
    workspaceId: 'ws',
    planRunId: run.id,
    planStepId: 'build',
  };

  t.deepEqual(await service.route(job, 'planner'), { handOff: 'planner' });
  t.like(await service.route(job, null), {
    refuse:
      'Your role (builder) may not ask the user. You may ask: planner. Pass that as `to`, or decide and say what you assumed in your document.',
  });
  t.is(await service.route({ ...job, planRunId: null }, 'planner'), null);

  await service.handOff(
    job,
    { id: 'q1', text: 'REST or GraphQL?', options: [] } as any,
    'planner'
  );
  const answering = queued.at(-1);
  t.deepEqual(answering.origin, {
    parentJobId: build.id,
    answers: { jobId: build.id, questionId: 'q1' },
  });
  t.like(answering.body, { access: 'read', model: 'claude-code' });
  t.regex(
    answering.body.instructions,
    /^You are the planner in the plan "Asking"\. The builder, working step build, asks you:\n\nREST or GraphQL\?/
  );
  t.regex(
    answering.body.context,
    /# Your document: spec\n\n## Spec\nUse REST\./
  );
  t.regex(
    answering.body.context,
    /# Document: story\n\nCustomers forget to pay\./
  );

  // Its final message answers the question, even after it moved once.
  const answered: any[] = [];
  const models = (service as any).models;
  models.registryJob.get = async (_ws: string, id: string) =>
    id === 'job-moved'
      ? { id, payload: null, movedFrom: answering.id }
      : id === answering.id
        ? { id, payload: { answers: answering.origin.answers } }
        : null;
  models.registryJob.answer = async (...args: any[]) => answered.push(args);
  const finished = {
    workspaceId: 'ws',
    agentId: answering.body.agentId,
    deviceKey: 'laptop',
    kind: 'agent',
    error: null,
  };
  await service.onJobFinished({
    ...finished,
    jobId: answering.id,
    status: 'moved',
    result: null,
  });
  t.deepEqual(answered, []);
  await service.onJobFinished({
    ...finished,
    jobId: 'job-moved',
    status: 'done',
    result: 'REST: the spec says so.',
  });
  t.deepEqual(answered, [
    [build.id, 'q1', { answer: 'REST: the spec says so.' }, 'job:job-moved'],
  ]);

  // A run that fails to answer still answers, so the step is not left waiting.
  await service.onJobFinished({
    ...finished,
    jobId: answering.id,
    status: 'error',
    result: null,
    error: 'out of budget',
  });
  t.regex(answered[1][2].answer, /could not \(out of budget\)\. Decide/);
});
