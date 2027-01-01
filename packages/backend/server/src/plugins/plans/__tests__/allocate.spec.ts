import test from 'ava';

import {
  allocate,
  readSplit,
  splitInstructions,
  splitProblem,
} from '../allocate';
import { type AgentStep, type GateStep, parsePlan } from '../spec';

const PLAN = parsePlan(`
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
  - id: approve
    gate: user
    shows: [spec]
    options:
      Approve: continue
      Stop: stop
  - id: backend
    role: backend-builder
    split: spec
    needs: [approve]
    reads: [spec]
    produces: backend-report
    instructions: Build what is tagged backend.
  - id: frontend
    role: frontend-builder
    split: spec
    needs: [approve]
    reads: [spec]
  - id: verify
    role: verifier
    needs: [backend, frontend]
    reads: [backend-report, frontend]
    check:
      sendsBack: [backend, frontend]
  - id: ship
    gate: user
    shows: [verify, backend-report]
    options:
      Ship: continue
      Change the backend: redo backend
      Stop: stop
`);

const spec = PLAN.steps[0] as AgentStep;
const split = (lines: string) =>
  `## Data model\nNo change.\n\n## Work split\n${lines}\n`;
const step = (plan: { steps: any[] }, id: string) =>
  plan.steps.find(s => s.id === id);

test('readSplit: the lines of the section, by step', t => {
  t.is(readSplit('## Something else\n- backend: x'), null);
  t.deepEqual(
    readSplit(
      [
        '# Spec',
        '- backend: not in the section',
        '### Work split',
        '- backend: The reminders table',
        '* backend: The email job',
        '1. `frontend`: none, the screen exists',
        'Prose is ignored.',
        '## After',
        '- frontend: not in the section either',
      ].join('\n')
    ),
    { backend: ['The reminders table', 'The email job'], frontend: [] }
  );
});

test('before the split is in, the plan is the plan as written', t => {
  const { plan, skipped } = allocate(PLAN, {});
  t.deepEqual(plan, PLAN);
  t.deepEqual(skipped, []);
});

test('one piece each: the steps stay, told their piece', t => {
  const { plan, skipped } = allocate(PLAN, {
    spec: split('- backend: The endpoint\n- frontend: The screen'),
  });
  t.deepEqual(
    plan.steps.map(s => s.id),
    PLAN.steps.map(s => s.id)
  );
  t.deepEqual(skipped, []);
  t.regex(
    step(plan, 'backend').instructions,
    /^Build what is tagged backend\.\n\nYour part of the work:\nThe endpoint$/
  );
  t.is(step(plan, 'backend').split, null);
});

test('a step with no work does not run, and nothing waits on it', t => {
  const { plan, skipped } = allocate(PLAN, {
    spec: split('- backend: The endpoint\n- frontend: none'),
  });
  t.deepEqual(skipped, ['frontend']);
  t.is(step(plan, 'frontend'), undefined);
  const verify = step(plan, 'verify') as AgentStep;
  // It waits on the backend, and on what the frontend waited on.
  t.deepEqual(verify.needs, ['backend', 'approve']);
  t.deepEqual(verify.reads, ['backend-report']);
  t.deepEqual(verify.check?.sendsBack, ['backend']);
});

test('several pieces: an agent each, and everything that named the step names them all', t => {
  const { plan } = allocate(PLAN, {
    spec: split(
      '- backend: The table\n- backend: The job\n- frontend: The screen'
    ),
  });
  t.deepEqual(
    plan.steps.map(s => s.id),
    ['spec', 'approve', 'backend-1', 'backend-2', 'frontend', 'verify', 'ship']
  );
  const one = step(plan, 'backend-1') as AgentStep;
  t.like(one, {
    role: 'backend-builder',
    produces: 'backend-report-1',
    needs: ['approve'],
  });
  t.regex(one.instructions, /part 1 of 2/);
  t.regex(one.instructions, /The table$/);
  const verify = step(plan, 'verify') as AgentStep;
  t.deepEqual(verify.needs, ['backend-1', 'backend-2', 'frontend']);
  t.deepEqual(verify.reads, [
    'backend-report-1',
    'backend-report-2',
    'frontend',
  ]);
  t.deepEqual(verify.check?.sendsBack, ['backend-1', 'backend-2', 'frontend']);
  const ship = step(plan, 'ship') as GateStep;
  t.deepEqual(ship.shows, ['verify', 'backend-report-1', 'backend-report-2']);
  t.deepEqual(
    ship.options.map(o => [o.label, o.action]),
    [
      ['Ship', { does: 'continue' }],
      ['Change the backend 1', { does: 'redo', step: 'backend-1' }],
      ['Change the backend 2', { does: 'redo', step: 'backend-2' }],
      ['Stop', { does: 'stop' }],
    ]
  );
});

test('with nobody to build, a check only reports', t => {
  const { plan, skipped } = allocate(PLAN, {
    spec: split('- backend: none\n- frontend: none'),
  });
  t.deepEqual(skipped, ['backend', 'frontend']);
  const verify = step(plan, 'verify') as AgentStep;
  t.is(verify.check, null);
  t.deepEqual(verify.needs, ['approve']);
  t.deepEqual(verify.reads, []);
  t.deepEqual(
    (step(plan, 'ship') as GateStep).options.map(o => o.label),
    ['Ship', 'Stop']
  );
});

test('the step that splits the work is told how, and held to it', t => {
  const told = splitInstructions(PLAN, spec) ?? '';
  t.regex(told, /section headed "Work split"/);
  t.regex(told, /- backend \(backend-builder; owns server\/\*\*\)/);
  t.regex(told, /code_affected tool, give it your pieces before/);
  t.is(splitInstructions(PLAN, PLAN.steps[2] as AgentStep), null);

  t.is(splitProblem(PLAN, spec, split('- backend: x\n- frontend: none')), null);
  t.regex(splitProblem(PLAN, spec, 'No section.') ?? '', /no work split/);
  t.regex(
    splitProblem(PLAN, spec, split('- backend: x')) ?? '',
    /nothing for frontend/
  );
  t.regex(
    splitProblem(
      PLAN,
      spec,
      split('- backend: x\n- frontend: y\n- verify: z')
    ) ?? '',
    /gives work to verify, which cannot take it/
  );
  t.regex(
    splitProblem(
      PLAN,
      spec,
      split(
        `- frontend: y\n${Array.from({ length: 7 }, (_, i) => `- backend: piece ${i}`).join('\n')}`
      )
    ) ?? '',
    /more than 6 pieces/
  );
  // A step nobody takes work from has nothing to get wrong.
  t.is(splitProblem(PLAN, PLAN.steps[4] as AgentStep, 'anything'), null);
});

test('a split names a document of a step it waits on, written by a step that runs once', t => {
  const plan = (split: string, extra = '') => `
name: P
roles:
  r:
    instructions: x
steps:
  - id: a
    role: r
${extra}
  - id: b
    role: r
    split: ${split}
`;
  t.is((parsePlan(plan('a')).steps[1] as AgentStep).split, 'a');
  t.throws(() => parsePlan(plan('nope')), {
    message: /split by the document nope, which no step it waits on writes/,
  });
  t.throws(
    () => parsePlan(plan('mid', '  - id: mid\n    role: r\n    split: a')),
    { message: /which is split itself/ }
  );
});

test('a role names one device, several to choose from, or any', t => {
  const role = (device: string) =>
    parsePlan(`
name: P
roles:
  r:
    device: ${device}
    instructions: x
steps:
  - id: a
    role: r
`).roles.r;
  t.like(role('laptop'), { device: 'laptop', deviceFrom: null });
  t.like(role('auto'), { device: null, deviceFrom: 'any' });
  t.like(role('[cloud, laptop, cloud]'), {
    device: null,
    deviceFrom: ['cloud', 'laptop'],
  });
  t.throws(() => role('[]'), { message: /lists the devices to choose from/ });
});
