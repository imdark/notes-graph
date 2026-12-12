import test from 'ava';

import { planCatchUp } from '../catch-up';
import type { PlanRunDto, PlanStepDto } from '../service';

const step = (over: Partial<PlanStepDto>): PlanStepDto => ({
  id: 'build',
  kind: 'agent',
  role: 'builder',
  produces: 'change',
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

const run = (over: Partial<PlanRunDto>): PlanRunDto => ({
  id: 'r1',
  name: 'Ship a feature',
  status: 'running',
  error: null,
  goal: 'Add dark mode',
  deviceKey: 'cloud',
  docId: null,
  blockId: null,
  planDocId: null,
  createdBy: 'u1',
  createdAt: 0,
  finishedAt: null,
  steps: [],
  skipped: [],
  ...over,
});

test('a gate waiting on the person leads, with its options and what to read', t => {
  const up = planCatchUp(
    run({
      steps: [
        step({
          id: 'design',
          role: 'designer',
          produces: 'design',
          status: 'done',
          output: '# Design\nTwo themes, one toggle.',
        }),
        step({
          id: 'approve',
          kind: 'gate',
          role: null,
          produces: undefined,
          status: 'waiting',
          question: 'Build this design?',
          options: ['Build it (Recommended)', 'Redo the design'],
          shows: ['design'],
          needs: ['design'],
        }),
        step({ id: 'build', needs: ['approve'] }),
      ],
    })
  );
  t.deepEqual(up.waiting, [
    {
      question: 'Build this design?',
      pick: 'Build it',
      options: ['Build it', 'Redo the design'],
      evidence: 'read design',
      from: 'Ship a feature: approve',
    },
  ]);
  t.deepEqual(
    up.threads.map(th => [th.name, th.tag, th.detail]),
    [
      ['design (designer)', 'done', 'wrote design: # Design'],
      ['approve', 'waiting on you', 'asks: Build this design?'],
      ['build (builder)', 'running', 'not started; needs approve'],
    ]
  );
  t.is(up.next, 'Decide: Build this design?');
});

test('a failed step is blocked; a stopped run drops what never started', t => {
  const up = planCatchUp(
    run({
      status: 'stopped',
      steps: [
        step({ id: 'build', status: 'failed', error: 'tests fail' }),
        step({ id: 'review', role: 'reviewer', needs: ['build'] }),
      ],
      skipped: ['docs'],
    })
  );
  t.deepEqual(
    up.threads.map(th => [th.name, th.tag, th.detail]),
    [
      ['build (builder)', 'blocked', 'tests fail'],
      ['review (reviewer)', 'dropped', 'never started'],
      ['docs', 'dropped', 'skipped: no work to do'],
    ]
  );
  t.is(up.next, 'Look at build (builder): tests fail');
});

test('a step that wrote nothing found nothing, and says so', t => {
  const up = planCatchUp(
    run({
      status: 'done',
      steps: [step({ status: 'done', output: '' })],
    })
  );
  t.is(up.threads[0].tag, 'done');
  t.is(up.threads[0].detail, 'found nothing: change is empty');
});
