import test from 'ava';

import { estimatePlanCost, median } from '../estimate';
import { PlanService } from '../service';
import { parsePlan } from '../spec';

/**
 * The cost shown before a plan run starts: each agent step once at what its
 * role's past step runs cost in the middle, and what whole past runs cost.
 */

const PLAN = `
name: Mini factory
roles:
  writer:
    instructions: Write the story.
  planner:
    instructions: Write the spec.
  builder:
    access: write
    instructions: Build your part.
steps:
  - id: story
    role: writer
  - id: spec
    role: planner
    reads: [story]
  - id: approve
    gate: user
    shows: [spec]
    question: Build it?
    options:
      Approve: continue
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

test('median of an odd and an even count, and of none', t => {
  t.is(median([3, 1, 2]), 2);
  t.is(median([4, 1, 3, 2]), 2.5);
  t.is(median([]), null);
});

test('one pass counts each agent step once at its role median', t => {
  const estimate = estimatePlanCost(
    parsePlan(PLAN),
    {
      writer: { costs: [0.1, 0.3, 0.2], from: 'plan' },
      planner: { costs: [0.5], from: 'other-plans' },
      builder: { costs: [1, 2], from: 'plan' },
    },
    [4.2, 3.1, 5.05]
  );
  t.is(estimate.plan, 'Mini factory');
  t.is(estimate.steps, 4);
  // 0.2 + 0.5 + 2 × 1.5: the builder takes two steps.
  t.is(estimate.onePassUsd, 3.7);
  t.deepEqual(estimate.unknownRoles, []);
  t.deepEqual(
    estimate.roles.map(role => [role.role, role.steps, role.medianUsd]),
    [
      ['writer', 1, 0.2],
      ['planner', 1, 0.5],
      ['builder', 2, 1.5],
    ]
  );
  t.deepEqual(estimate.pastRuns, { count: 3, medianUsd: 4.2, maxUsd: 5.05 });
  t.false(estimate.splits);
});

test('a role with no past cost is named and left out of the sum', t => {
  const estimate = estimatePlanCost(
    parsePlan(PLAN),
    { writer: { costs: [0.25], from: 'plan' } },
    []
  );
  t.is(estimate.onePassUsd, 0.25);
  t.deepEqual(estimate.unknownRoles, ['planner', 'builder']);
  t.is(estimate.pastRuns, null);
  t.is(estimate.roles.find(role => role.role === 'builder')?.from, null);
});

test('with no past cost at all there is no estimate', t => {
  const estimate = estimatePlanCost(parsePlan(PLAN), {}, []);
  t.is(estimate.onePassUsd, null);
  t.deepEqual(estimate.unknownRoles, ['writer', 'planner', 'builder']);
});

test("the service reads the plan's own role runs, else the role elsewhere", async t => {
  const asked: unknown[] = [];
  const models: any = {
    planRun: {
      stepCosts: async (_: string, of: any) => {
        asked.push(of);
        if (of.agentId === 'plan:Mini factory:writer') return [0.4];
        if (of.role === 'planner') return [0.6, 0.8];
        return [];
      },
      finishedRunCosts: async (_: string, name: string) =>
        name === 'Mini factory' ? [3] : [],
    },
  };
  const service = new PlanService(models, {} as any);
  const estimate = await service.estimate('ws', { plan: PLAN });

  t.deepEqual(asked, [
    { agentId: 'plan:Mini factory:writer' },
    { agentId: 'plan:Mini factory:planner' },
    { role: 'planner' },
    { agentId: 'plan:Mini factory:builder' },
    { role: 'builder' },
  ]);
  t.deepEqual(
    estimate.roles.map(role => [role.role, role.from, role.medianUsd]),
    [
      ['writer', 'plan', 0.4],
      ['planner', 'other-plans', 0.7],
      ['builder', null, null],
    ]
  );
  t.is(estimate.onePassUsd, 1.1);
  t.deepEqual(estimate.unknownRoles, ['builder']);
  t.deepEqual(estimate.pastRuns, { count: 1, medianUsd: 3, maxUsd: 3 });
});

test('estimating a plan that does not parse is a bad request', async t => {
  const service = new PlanService({} as any, {} as any);
  await t.throwsAsync(() => service.estimate('ws', { plan: 'name: x' }));
});
