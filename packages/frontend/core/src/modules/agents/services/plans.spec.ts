/**
 * @vitest-environment happy-dom
 */
import { WorkspaceServerService } from '@notesgraph/core/modules/cloud/services/workspace-server';
import { WorkspaceService } from '@notesgraph/core/modules/workspace';
import { Framework } from '@notesgraph/infra';
import { describe, expect, test } from 'vitest';

import {
  type PlanCostEstimate,
  planCostText,
  planDevice,
  planProgress,
  type PlanRun,
  planRunsOnBlock,
  PlansService,
  type PlanStep,
  waitingGates,
} from './plans';

const step = (id: string, over: Partial<PlanStep> = {}): PlanStep => ({
  id,
  kind: 'agent',
  role: 'builder',
  produces: id,
  needs: [],
  status: 'pending',
  attempt: 0,
  jobId: null,
  output: null,
  error: null,
  branch: null,
  startedAt: null,
  finishedAt: null,
  ...over,
});

const gate = (id: string, over: Partial<PlanStep> = {}): PlanStep =>
  step(id, {
    kind: 'gate',
    role: null,
    produces: undefined,
    status: 'waiting',
    question: 'Build it?',
    options: ['Approve', 'Change the spec', 'Stop'],
    shows: ['spec'],
    ...over,
  });

const run = (over: Partial<PlanRun> = {}): PlanRun => ({
  id: 'r1',
  name: 'Software factory',
  status: 'waiting',
  error: null,
  goal: 'Invoice reminders',
  deviceKey: 'cloud',
  docId: 'd1',
  blockId: 'b1',
  planDocId: null,
  createdBy: 'u1',
  createdAt: 100,
  finishedAt: null,
  steps: [
    step('story', { status: 'done', output: 'the story' }),
    step('plan', { status: 'done', produces: 'spec', output: 'the spec' }),
    gate('approve'),
    step('build'),
  ],
  skipped: [],
  ...over,
});

const ESTIMATE: PlanCostEstimate = {
  plan: 'Mini factory',
  steps: 4,
  roles: [
    { role: 'writer', steps: 1, samples: 3, medianUsd: 0.2, from: 'plan' },
    {
      role: 'planner',
      steps: 1,
      samples: 1,
      medianUsd: 0.5,
      from: 'other-plans',
    },
    { role: 'builder', steps: 2, samples: 2, medianUsd: 1.5, from: 'plan' },
  ],
  onePassUsd: 3.7,
  unknownRoles: [],
  pastRuns: { count: 3, medianUsd: 4.2, maxUsd: 5.05 },
  splits: false,
};

/** A service over a fake server answering with `respond`. */
const setup = (
  respond: (path: string, init: any) => { status?: number; body: unknown }
) => {
  const calls: { path: string; init: any }[] = [];
  const fetchService = {
    fetchRaw: async (path: string, init: any) => {
      calls.push({ path, init });
      const { status = 200, body } = respond(path, init);
      return new Response(
        typeof body === 'string' ? body : JSON.stringify(body),
        { status }
      );
    },
  };
  const framework = new Framework();
  framework
    .service(WorkspaceServerService, {
      server: { scope: { get: () => fetchService } },
    } as any)
    .service(WorkspaceService, { workspace: { id: 'ws' } } as any)
    .service(PlansService, [WorkspaceServerService, WorkspaceService]);
  return { service: framework.provider().get(PlansService), calls };
};

describe('plans', () => {
  test('a gate shows the documents it names, by what each step produces', () => {
    const [waiting] = waitingGates([
      run(),
      run({ id: 'r2', status: 'running' }),
    ]);
    expect(waiting.step.id).toBe('approve');
    expect(waiting.documents).toEqual([{ name: 'spec', text: 'the spec' }]);
    // A step whose document has no name of its own goes by the step's id.
    const [old] = waitingGates([
      run({
        steps: [
          step('story', { produces: undefined, output: 'the story' }),
          gate('approve', { shows: ['story', 'nowhere'] }),
        ],
      }),
    ]);
    expect(old.documents).toEqual([
      { name: 'story', text: 'the story' },
      { name: 'nowhere', text: '' },
    ]);
  });

  test('progress counts the steps done and names what goes now', () => {
    expect(planProgress(run())).toEqual({ done: 2, total: 4, now: 'approve' });
    expect(planProgress(run({ steps: [step('a'), step('b')] }))).toEqual({
      done: 0,
      total: 2,
      now: null,
    });
  });

  test('the cost estimate in words: the sum, what it leaves out, past runs', () => {
    expect(planCostText(ESTIMATE)).toBe(
      'About $3.70 for 4 agent steps, each run once at the middle of what its role cost before. ' +
        'The cost for planner is from other plans. ' +
        'A retry or work sent back costs extra. ' +
        'Its last 3 finished runs cost $4.20 in the middle and $5.05 at most.'
    );
    expect(
      planCostText({
        ...ESTIMATE,
        roles: [
          {
            role: 'writer',
            steps: 1,
            samples: 2,
            medianUsd: 0.004,
            from: 'plan',
          },
          {
            role: 'planner',
            steps: 1,
            samples: 0,
            medianUsd: null,
            from: null,
          },
          {
            role: 'builder',
            steps: 2,
            samples: 0,
            medianUsd: null,
            from: null,
          },
        ],
        onePassUsd: 0.004,
        unknownRoles: ['planner', 'builder'],
        pastRuns: { count: 1, medianUsd: 0.5, maxUsd: 0.5 },
        splits: true,
      })
    ).toBe(
      'Under $0.01 for 1 agent step, each run once at the middle of what its role cost before. ' +
        'No past cost for planner and builder, so their steps are not counted. ' +
        'A retry, work sent back, or a step that splits into more costs extra. ' +
        'Its one finished run cost $0.50.'
    );
    expect(
      planCostText({
        ...ESTIMATE,
        onePassUsd: null,
        unknownRoles: ['writer', 'planner', 'builder'],
        pastRuns: null,
      })
    ).toBe(
      'No cost estimate yet: the estimate comes from what writer, planner and builder cost on earlier runs, and none of them has run with a cost recorded. Once this plan has run, the next start shows one.'
    );
  });

  test('the runs on a line are those started on that block of that note', () => {
    const runs = [
      run(),
      run({ id: 'r2', blockId: 'b2' }),
      run({ id: 'r3', docId: 'd2' }),
      run({ id: 'r4', docId: null, blockId: null }),
    ];
    expect(planRunsOnBlock(runs, 'd1', 'b1').map(r => r.id)).toEqual(['r1']);
  });

  test('the runs are read once however many lines ask', async () => {
    const { service, calls } = setup(() => ({ body: { runs: [run()] } }));
    service.ensureLoaded();
    service.ensureLoaded();
    await new Promise(resolve => setTimeout(resolve, 0));
    service.ensureLoaded();
    // One read is the runs, the other the waiting runs.
    expect(calls.map(call => call.path)).toEqual([
      '/api/plans/workspaces/ws/runs?limit=30',
      '/api/plans/workspaces/ws/runs/waiting?mine=1',
    ]);
    expect(service.runs$.value.map(r => r.id)).toEqual(['r1']);
  });

  test('a plan runs in the cloud when it is up, else on a machine that is', () => {
    const devices = [
      { key: 'laptop', agentTarget: true },
      { key: 'box', agentTarget: false },
      { key: 'cloud', agentTarget: true },
    ];
    expect(planDevice(devices, new Set())).toBe('cloud');
    expect(planDevice(devices, new Set(['cloud']))).toBe('laptop');
    // All down: it queues on one of them all the same.
    expect(planDevice(devices, new Set(['cloud', 'laptop']))).toBe('laptop');
    expect(planDevice([{ key: 'box', agentTarget: false }], new Set())).toBe(
      null
    );
  });
});

describe('PlansService', () => {
  test('reads the runs, and the gates this person may answer', async () => {
    const { service, calls } = setup(path =>
      path.includes('/runs/waiting')
        ? { body: { runs: [run()] } }
        : { body: { runs: [run(), run({ id: 'r2', status: 'done' })] } }
    );
    await service.revalidate();
    expect(calls.map(call => call.path)).toEqual([
      '/api/plans/workspaces/ws/runs?limit=30',
      '/api/plans/workspaces/ws/runs/waiting?mine=1',
    ]);
    expect(service.runs$.value.map(r => r.id)).toEqual(['r1', 'r2']);
    expect(service.waiting$.value.map(r => r.id)).toEqual(['r1']);
    expect(service.error$.value).toBe(null);
  });

  test('starts a plan on a line, and the run shows at once', async () => {
    const { service, calls } = setup(() => ({
      body: { run: run({ id: 'new', status: 'running' }) },
    }));
    const started = await service.start({
      goal: 'Invoice reminders',
      deviceKey: 'cloud',
      template: 'software-factory',
      docId: 'd1',
      blockId: 'b1',
    });
    expect(started.id).toBe('new');
    expect(calls[0].path).toBe('/api/plans/workspaces/ws/runs');
    expect(JSON.parse(calls[0].init.body)).toEqual({
      goal: 'Invoice reminders',
      deviceKey: 'cloud',
      template: 'software-factory',
      docId: 'd1',
      blockId: 'b1',
    });
    expect(service.runs$.value.map(r => r.id)).toEqual(['new']);
  });

  test('estimates a plan by the template it names, and starts nothing', async () => {
    const { service, calls } = setup(() => ({ body: { estimate: ESTIMATE } }));
    const estimate = await service.estimate({ template: 'software-factory' });
    expect(estimate.onePassUsd).toBe(3.7);
    expect(calls.map(call => call.path)).toEqual([
      '/api/plans/workspaces/ws/estimate',
    ]);
    expect(calls[0].init.method).toBe('POST');
    expect(JSON.parse(calls[0].init.body)).toEqual({
      template: 'software-factory',
    });
    expect(service.runs$.value).toEqual([]);
  });

  test('an answered gate stops waiting; words go only when there are some', async () => {
    const answered = run({ status: 'running' });
    const { service, calls } = setup(path =>
      path.endsWith('/answer')
        ? { body: { run: answered } }
        : { body: { runs: [run()] } }
    );
    await service.revalidate();
    await service.answer('r1', 'approve', 'Approve', '  ');
    expect(calls[2].path).toBe(
      '/api/plans/workspaces/ws/runs/r1/steps/approve/answer'
    );
    expect(JSON.parse(calls[2].init.body)).toEqual({ option: 'Approve' });
    expect(service.waiting$.value).toEqual([]);
    expect(service.runs$.value[0].status).toBe('running');

    await service.answer('r1', 'approve', 'Change the spec', ' Shorter. ');
    expect(JSON.parse(calls[3].init.body)).toEqual({
      option: 'Change the spec',
      text: 'Shorter.',
    });
  });

  test('a stopped run is no longer waiting', async () => {
    const { service, calls } = setup(path =>
      path.endsWith('/stop')
        ? { body: { run: run({ status: 'stopped' }) } }
        : { body: { runs: [run()] } }
    );
    await service.revalidate();
    await service.stop('r1');
    expect(calls[2].path).toBe('/api/plans/workspaces/ws/runs/r1/stop');
    expect(service.waiting$.value).toEqual([]);
  });

  test('says why in words: the server’s message, or that it has no plans', async () => {
    const refused = setup(() => ({
      status: 403,
      body: { message: 'Only who started the run answers its gates' },
    }));
    await expect(
      refused.service.answer('r1', 'approve', 'Approve')
    ).rejects.toThrow('Only who started the run answers its gates');

    const older = setup(() => ({ status: 200, body: '<!doctype html>' }));
    await expect(older.service.revalidate()).rejects.toThrow(
      'This server has no plans yet.'
    );
    expect(older.service.error$.value).toBe('This server has no plans yet.');
    expect(older.service.loaded$.value).toBe(true);
  });

  test('a local workspace has no plans', async () => {
    const framework = new Framework();
    framework
      .service(WorkspaceServerService, { server: null } as any)
      .service(WorkspaceService, { workspace: { id: 'ws' } } as any)
      .service(PlansService, [WorkspaceServerService, WorkspaceService]);
    const service = framework.provider().get(PlansService);
    await expect(service.loadTemplates()).rejects.toThrow(/workspace is local/);
  });
});
