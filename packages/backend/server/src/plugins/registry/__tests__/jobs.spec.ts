import test from 'ava';

import {
  backInContactNote,
  logStamp,
  ReportRefused,
  stampInnerLines,
} from '../../../models';
import { profileFor } from '../agent-profiles';
import {
  capChanges,
  MAX_CHANGES_BYTES,
  RegistryJobService,
  toJobDto,
} from '../jobs';
import { permissionReason, questionPushData } from '../push';

/**
 * Dispatch rules, against a stub Models.
 *
 * The claim race is covered by the model's conditional update and belongs
 * in an integration test with a real database; what is checked here is that
 * a job cannot be queued onto a machine that never opted in, and that the
 * wire shape stays what the CLI and the GUI expect.
 */

const workspaceId = 'ws-1';
const userId = 'user-1';

function makeService(
  options: {
    device?: any;
    heldUntil?: Date;
    budget?: number;
    spent?: number;
    gates?: any;
    admins?: string[];
  } = {}
) {
  const created: any[] = [];
  const allowedAll: string[] = [];
  const left: any[] = [];
  const models: any = {
    registryDevice: {
      get: async () => options.device ?? null,
    },
    userFeature: {
      has: async (userId: string, name: string) =>
        name === 'administrator' && (options.admins ?? []).includes(userId),
    },
    registryJob: {
      heldUntil: async () => options.heldUntil ?? null,
      getBudget: async () => options.budget ?? null,
      spentSince: async () => options.spent ?? 0,
      allowAllTools: async (jobId: string) => {
        allowedAll.push(jobId);
      },
      leaveHeld: async (_ws: string, id: string, to: any) => {
        left.push(to);
        const job = created.find(j => j.id === id);
        return job?.status === 'held' ? Object.assign(job, to) : null;
      },
      create: async (input: any) => {
        const job = {
          id: 'job-1',
          status: 'queued',
          ...input,
          result: null,
          error: null,
          steps: 0,
          startedAt: null,
          finishedAt: null,
          createdAt: new Date(0),
        };
        created.push(job);
        return job;
      },
      createInLine: async (input: any) => ({
        outcome: 'created',
        job: await models.registryJob.create(input),
      }),
    },
  };
  const service = new RegistryJobService(
    models,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    options.gates
  );
  return { service, created, allowedAll, left };
}

const agentTarget = { key: 'laptop', agentTarget: true };

test('a job a gate holds waits as held, and the gate is started on it', async t => {
  const started: any[] = [];
  const { service } = makeService({
    device: agentTarget,
    gates: {
      holds: async (q: any) => q.agentId === 'a1',
      start: async (job: any) => started.push(job.id),
    },
  });
  const job = await service.enqueue(workspaceId, userId, 'laptop', {
    agentId: 'a1',
    instructions: 'go',
  });
  t.is(job.status, 'held');
  t.deepEqual(started, ['job-1']);
});

test('a gate that cannot start fails the held job, saying why', async t => {
  const { service, left } = makeService({
    device: agentTarget,
    gates: {
      holds: async () => true,
      start: async () => {
        throw new Error('"Check" isn\'t deployed anywhere yet');
      },
    },
  });
  const job = await service.enqueue(workspaceId, userId, 'laptop', {
    agentId: 'a1',
    instructions: 'go',
  });
  t.is(job.status, 'error');
  t.regex(
    left[0].error,
    /Couldn't start its prestart hooks: "Check" isn't deployed/
  );
});

test('queues a job for an agent target', async t => {
  const { service } = makeService({ device: agentTarget });
  const job = await service.enqueue(workspaceId, userId, 'laptop', {
    agentId: 'a1',
    agentName: 'summarize',
    instructions: 'Summarize the repo',
    context: 'ctx',
  });

  t.is(job.status, 'queued');
  t.is(job.agentName, 'summarize');
  t.is(job.deviceKey, 'laptop');
});

test('refuses a device that is not an agent target', async t => {
  // Registering a machine is not consent to run code on it.
  const { service } = makeService({
    device: { key: 'laptop', agentTarget: false },
  });
  await t.throwsAsync(
    service.enqueue(workspaceId, userId, 'laptop', { instructions: 'go' }),
    { message: /not an agent target/ }
  );
});

test('refuses an unknown device', async t => {
  const { service } = makeService();
  await t.throwsAsync(
    service.enqueue(workspaceId, userId, 'ghost', { instructions: 'go' }),
    { message: /No device 'ghost'/ }
  );
});

test('requires instructions', async t => {
  const { service } = makeService({ device: agentTarget });
  await t.throwsAsync(
    service.enqueue(workspaceId, userId, 'laptop', { context: 'ctx' }),
    { message: /instructions are required/ }
  );
});

test('rejects oversized instructions rather than storing them', async t => {
  const { service } = makeService({ device: agentTarget });
  await t.throwsAsync(
    service.enqueue(workspaceId, userId, 'laptop', {
      instructions: 'x'.repeat(20_001),
    }),
    { message: /exceed/ }
  );
});

test('rejects an unknown report status', async t => {
  const { service } = makeService({ device: agentTarget });
  await t.throwsAsync(
    service.report(workspaceId, 'job-1', { status: 'exploded' }),
    { message: /status must be one of/ }
  );
});

function storedJob(overrides: Record<string, unknown> = {}): any {
  return {
    id: 'job-1',
    workspaceId,
    deviceKey: 'laptop',
    agentId: 'a1',
    agentName: 'summarize',
    instructions: 'go',
    context: '',
    model: null,
    tools: [],
    maxSteps: 8,
    targetKind: null,
    docId: null,
    blockId: null,
    status: 'running',
    result: null,
    error: null,
    steps: 0,
    log: '',
    logDropped: 0,
    tmuxSession: null,
    claimedBy: 'runner',
    allowAllTools: false,
    startedAt: null,
    finishedAt: null,
    createdAt: new Date(0),
    ...overrides,
  };
}

test('a single job carries its transcript from the requested offset', t => {
  const job = storedJob({ log: 'step 1\nstep 2\n' });
  const dto = toJobDto(job, { logFrom: 7 });
  t.is(dto.log, 'step 2\n');
  t.is(dto.logFrom, 7);
  t.is(dto.logEnd, 14);
});

test('offsets stay absolute after the head of the transcript is dropped', t => {
  // 100 characters were trimmed; what remains starts at offset 100.
  const job = storedJob({ log: 'tail text', logDropped: 100 });

  const caughtUp = toJobDto(job, { logFrom: 105 });
  t.is(caughtUp.log, 'text');
  t.is(caughtUp.logEnd, 109);

  // A viewer that fell behind the trim gets everything still kept, and is
  // told where it actually starts.
  const behind = toJobDto(job, { logFrom: 20 });
  t.is(behind.log, 'tail text');
  t.is(behind.logFrom, 100);
});

test('offsets count code points, matching what Postgres trims by', t => {
  const job = storedJob({ log: '✅ done 🎉 ok' });
  // 11 code points, but 13 UTF-16 units.
  const dto = toJobDto(job, { logFrom: 8 });
  t.is(dto.log, ' ok');
  t.is(dto.logEnd, 11);
});

test('listings leave the transcript out', t => {
  const dto = toJobDto(storedJob({ log: 'big transcript' }));
  t.is(dto.log, undefined);
});

test('a single-job read carries what the run changed; listings do not', t => {
  const changes = { notes: { created: [{ docId: 'd1', title: 'Findings' }] } };
  t.deepEqual(
    toJobDto(storedJob({ changes }), { logFrom: 0 }).changes,
    changes
  );
  t.is(toJobDto(storedJob({ changes })).changes, undefined);
  t.is(toJobDto(storedJob(), { logFrom: 0 }).changes, null);
});

test('a final report passes what the run changed to the model, capped', async t => {
  let received: any;
  const models: any = {
    registryJob: {
      report: async (_ws: string, _id: string, input: any) => {
        received = input;
        return storedJob({ status: 'done' });
      },
    },
  };
  const service = new RegistryJobService(models);
  const changes = {
    notes: { created: [{ docId: 'd1', title: 'Findings' }] },
    files: [{ path: 'a.ts', before: 'x', after: 'y' }],
    git: {
      base: 'b',
      head: 'h',
      commits: [],
      stat: [],
      patch: 'p'.repeat(MAX_CHANGES_BYTES),
      truncated: false,
    },
  };
  await service.report(workspaceId, 'job-1', {
    status: 'done',
    result: 'ok',
    changes,
  });

  // The patch is what goes when it is too big; the rest still says what changed.
  t.is(received.changes.git.patch, '');
  t.true(received.changes.git.truncated);
  t.deepEqual(received.changes.notes, changes.notes);
  t.deepEqual(received.changes.files, changes.files);
});

test('capChanges drops what is not an object', t => {
  t.is(capChanges('diff'), undefined);
  t.is(capChanges([1]), undefined);
  t.is(capChanges(null), undefined);
});

test('a report passes log text and the tmux session to the model', async t => {
  let received: any;
  const models: any = {
    registryJob: {
      report: async (_ws: string, _id: string, input: any) => {
        received = input;
        return storedJob({ tmuxSession: input.tmuxSession });
      },
    },
  };
  const service = new RegistryJobService(models);
  const job = await service.report(workspaceId, 'job-1', {
    status: 'running',
    logAppend: '→ read_file\n',
    tmuxSession: 'wf-job-1234abcd',
  });

  t.is(received.logAppend, '→ read_file\n');
  t.is(received.tmuxSession, 'wf-job-1234abcd');
  t.is(job?.tmuxSession, 'wf-job-1234abcd');
});

function questionService(job: any, question?: any, open: any[] = []) {
  const answered: any[] = [];
  const asked: any[] = [];
  const allowedAll: string[] = [];
  const kept: string[][] = [];
  const models: any = {
    registryJob: {
      get: async () => job,
      allowAllTools: async (
        _jobId: string,
        by: string,
        except: string[] = []
      ) => {
        allowedAll.push(by);
        kept.push(except);
      },
      listQuestions: async () => open,
      latestStates: async () => new Map(),
      listArtifacts: async () => [],
      ask: async (jobId: string, input: any) => (
        asked.push(input),
        {
          id: 'q1',
          jobId,
          ...input,
          answer: null,
          allowed: null,
          createdAt: new Date(0),
          answeredAt: null,
        }
      ),
      getQuestion: async () => question ?? null,
      // Mirrors the model's conditional update: only an open question wins.
      answer: async (_jobId: string, _qid: string, input: any) => {
        if (question.answeredAt) return null;
        answered.push(input);
        return { ...question, ...input, answeredAt: new Date(1000) };
      },
    },
  };
  return {
    service: new RegistryJobService(models),
    answered,
    asked,
    allowedAll,
    kept,
  };
}

const openQuestion = (overrides: Record<string, unknown> = {}) => ({
  id: 'q1',
  jobId: 'job-1',
  kind: 'question',
  text: 'Who is Cosmo, and how old?',
  detail: null,
  options: [],
  answer: null,
  allowed: null,
  createdAt: new Date(0),
  answeredAt: null,
  ...overrides,
});

test('a running job can ask its starter a question', async t => {
  const { service } = questionService(storedJob({ createdBy: userId }));
  const question = await service.ask(workspaceId, 'job-1', {
    text: 'Who is Cosmo, and how old?',
  });
  t.is(question.kind, 'question');
  t.is(question.text, 'Who is Cosmo, and how old?');
  t.is(question.answeredAt, null);
});

test('a question can offer choices to pick from', async t => {
  const { service } = questionService(storedJob({ createdBy: userId }));
  const question = await service.ask(workspaceId, 'job-1', {
    text: 'Open a PR to main?',
    options: [
      '  Yes, open the PR ',
      '',
      'No, stop here',
      'Yes, open the PR',
      7,
    ],
  });
  t.deepEqual(question.options, ['Yes, open the PR', 'No, stop here', '7']);
});

test('a permission keeps no choices; it is allow or deny', async t => {
  const { service, asked } = questionService(storedJob({ createdBy: userId }));
  await service.ask(workspaceId, 'job-1', {
    kind: 'permission',
    text: 'Allow Bash?',
    options: ['maybe'],
  });
  t.deepEqual(asked[0].options, []);
});

test('a finished job cannot ask anything', async t => {
  const { service } = questionService(storedJob({ status: 'done' }));
  await t.throwsAsync(
    service.ask(workspaceId, 'job-1', { text: 'still there?' }),
    {
      message: /is done, not running/,
    }
  );
});

test('only the person who started the run can answer it', async t => {
  // A permission answered by someone else would run a tool on the
  // starter's machine on a stranger's say-so.
  const { service, answered } = questionService(
    storedJob({ createdBy: userId }),
    openQuestion()
  );
  await t.throwsAsync(
    service.answer(workspaceId, 'job-1', 'q1', 'someone-else', { answer: 'x' }),
    { message: /Only the person who started this run/ }
  );
  t.deepEqual(answered, []);
});

test('the starter answers a question with text', async t => {
  const { service, answered } = questionService(
    storedJob({ createdBy: userId }),
    openQuestion()
  );
  const question = await service.answer(workspaceId, 'job-1', 'q1', userId, {
    answer: '  My son, 7  ',
  });
  t.deepEqual(answered, [{ answer: 'My son, 7' }]);
  t.is(question.answer, 'My son, 7');
});

test('a permission needs an explicit allow or deny', async t => {
  const { service, answered } = questionService(
    storedJob({ createdBy: userId }),
    openQuestion({
      kind: 'permission',
      text: 'Run Bash?',
      detail: '{"command":"ls"}',
    })
  );
  await t.throwsAsync(
    service.answer(workspaceId, 'job-1', 'q1', userId, { answer: 'sure' }),
    { message: /allowed \(true or false\)/ }
  );
  await service.answer(workspaceId, 'job-1', 'q1', userId, { allowed: false });
  t.deepEqual(answered, [{ allowed: false, answer: undefined }]);
});

test('"Allow all" allows the permission and every later one in the run', async t => {
  const { service, answered, allowedAll } = questionService(
    storedJob({ createdBy: userId }),
    openQuestion({ kind: 'permission', text: 'Allow Bash?' })
  );
  await service.answer(workspaceId, 'job-1', 'q1', userId, {
    allowed: true,
    allowAll: true,
  });
  t.deepEqual(answered, [{ allowed: true, answer: undefined }]);
  t.deepEqual(allowedAll, [userId]);
});

test('"Allow all" cannot go with a deny', async t => {
  const { service, answered, allowedAll } = questionService(
    storedJob({ createdBy: userId }),
    openQuestion({ kind: 'permission', text: 'Allow Bash?' })
  );
  await t.throwsAsync(
    service.answer(workspaceId, 'job-1', 'q1', userId, {
      allowed: false,
      allowAll: true,
    }),
    { message: /allowAll only goes with allowed: true/ }
  );
  t.deepEqual(answered, []);
  t.deepEqual(allowedAll, []);
});

test('after "Allow all" a permission is recorded as allowed, not asked', async t => {
  const { service, asked } = questionService(
    storedJob({ createdBy: userId, allowAllTools: true })
  );
  await service.ask(workspaceId, 'job-1', {
    kind: 'permission',
    text: 'Allow Edit?',
  });
  // A plain question still waits for the person: "Allow all" covers tools only.
  await service.ask(workspaceId, 'job-1', { text: 'Who is Cosmo?' });
  t.is(asked[0].allowedBy, userId);
  t.false('allowedBy' in asked[1]);
});

test('"Allow all" can be set up front, while the run is still queued', async t => {
  const { service, allowedAll } = questionService(
    storedJob({ createdBy: userId, status: 'queued' })
  );
  const job = await service.allowAll(workspaceId, 'job-1', userId);
  t.true(job.allowAllTools);
  t.deepEqual(allowedAll, [userId]);
});

test('only the starter can allow all up front, and only before it ends', async t => {
  const { service, allowedAll } = questionService(
    storedJob({ createdBy: userId })
  );
  await t.throwsAsync(service.allowAll(workspaceId, 'job-1', 'someone-else'), {
    message: /Only the person who started this run/,
  });
  const ended = questionService(
    storedJob({ createdBy: userId, status: 'done' })
  );
  await t.throwsAsync(ended.service.allowAll(workspaceId, 'job-1', userId), {
    message: /nothing left to allow/,
  });
  t.deepEqual(allowedAll, []);
  t.deepEqual(ended.allowedAll, []);
});

test("the run's own tools are allowed without asking", async t => {
  const { service, asked } = questionService(storedJob({ createdBy: userId }));
  await service.ask(workspaceId, 'job-1', {
    kind: 'permission',
    text: 'Allow mcp__run__set_title?',
    detail: '{"title":"Pick a show"}',
  });
  await service.ask(workspaceId, 'job-1', {
    kind: 'permission',
    text: 'Allow Bash?',
  });
  await service.ask(workspaceId, 'job-1', {
    kind: 'permission',
    text: 'Allow mcp__run__log_decision?',
  });
  t.is(asked[0].allowedBy, userId);
  t.false('allowedBy' in asked[1]);
  t.is(asked[2].allowedBy, userId);
});

// A public address, so no test waits on DNS.
const PUBLIC_PAGE = 'http://93.184.215.14/';

const askCurl = (service: RegistryJobService, command: string) =>
  service.ask(workspaceId, 'job-1', {
    kind: 'permission',
    text: 'Allow Bash?',
    detail: JSON.stringify({ command, description: 'Fetch the page' }),
  });

test('a research run reads public pages with curl without asking', async t => {
  const { service, asked } = questionService(
    storedJob({ createdBy: userId, model: 'research' })
  );
  await askCurl(service, `curl -s ${PUBLIC_PAGE} | head -50`);
  await askCurl(service, `curl -s -X POST ${PUBLIC_PAGE}`);
  await askCurl(service, 'curl -s http://169.254.169.254/latest/meta-data/');
  t.is(asked[0].allowedBy, userId);
  t.false('allowedBy' in asked[1]);
  t.false('allowedBy' in asked[2]);
});

test('other agents still ask before a curl', async t => {
  for (const model of ['claude-code', 'workflow', null]) {
    const { service, asked } = questionService(
      storedJob({ createdBy: userId, model })
    );
    await askCurl(service, `curl -s ${PUBLIC_PAGE}`);
    t.false('allowedBy' in asked[0], String(model));
  }
});

test('a read-only research run may still curl a public page, and nothing more', async t => {
  const { service, asked } = questionService(
    storedJob({ createdBy: userId, model: 'research', access: 'read' })
  );
  await askCurl(service, `curl -s ${PUBLIC_PAGE}`);
  await askCurl(service, `curl -s -d a=1 ${PUBLIC_PAGE}`);
  t.is(asked[0].allowedBy, userId);
  t.false('refused' in asked[0]);
  t.regex(asked[1].refused, /can only read/);
});

test('a question is answered once', async t => {
  const { service } = questionService(
    storedJob({ createdBy: userId }),
    openQuestion({ answeredAt: new Date(5), answer: 'first' })
  );
  await t.throwsAsync(
    service.answer(workspaceId, 'job-1', 'q1', userId, { answer: 'second' }),
    { message: /already been answered/ }
  );
});

test('a single job carries its questions; a listing does not', t => {
  const questions = [openQuestion()] as any;
  t.is(
    toJobDto(storedJob(), { logFrom: 0, questions }).questions?.[0].text,
    'Who is Cosmo, and how old?'
  );
  t.is(toJobDto(storedJob()).questions, undefined);
});

test('messages sent to a run travel apart from its questions', t => {
  const rows = [
    openQuestion(),
    openQuestion({ id: 's1', kind: 'steer', text: 'Use the staging DB' }),
    openQuestion({
      id: 's2',
      kind: 'steer',
      text: 'Skip tests',
      answeredAt: new Date(2000),
    }),
  ] as any;
  const dto = toJobDto(storedJob(), { logFrom: 0, questions: rows });
  // Nothing that reads open questions may take a waiting message for one.
  t.deepEqual(
    dto.questions?.map(q => q.id),
    ['q1']
  );
  t.deepEqual(dto.steers, [
    { id: 's1', text: 'Use the staging DB', createdAt: 0, deliveredAt: null },
    { id: 's2', text: 'Skip tests', createdAt: 0, deliveredAt: 2 },
  ]);
});

test("a run's decision log travels apart from its questions", t => {
  const rows = [
    openQuestion(),
    openQuestion({
      id: 'd1',
      kind: 'decision',
      text: 'Keep the old route',
      detail: JSON.stringify({
        why: 'Two clients call it',
        evidence: 'rg found 2 callers',
        result: 'kept',
      }),
      answeredAt: new Date(3000),
      createdAt: new Date(3000),
    }),
  ] as any;
  const dto = toJobDto(storedJob(), { logFrom: 0, questions: rows });
  t.deepEqual(
    dto.questions?.map(q => q.id),
    ['q1']
  );
  t.deepEqual(dto.decisions, [
    {
      id: 'd1',
      decision: 'Keep the old route',
      why: 'Two clients call it',
      evidence: 'rg found 2 callers',
      result: 'kept',
      at: 3,
    },
  ]);
});

function decisionService(job: any) {
  const logged: any[] = [];
  const models: any = {
    registryJob: {
      get: async () => job,
      getQuestion: async () =>
        openQuestion({
          id: 'd1',
          kind: 'decision',
          answeredAt: new Date(1),
        }),
      addDecision: async (jobId: string, entry: any) => (
        logged.push(entry),
        openQuestion({
          id: 'd1',
          jobId,
          kind: 'decision',
          text: entry.decision,
          detail: JSON.stringify(entry),
          answeredAt: new Date(1000),
          createdAt: new Date(1000),
        })
      ),
    },
  };
  return { service: new RegistryJobService(models), logged };
}

test('a running job appends a row to its decision log', async t => {
  const { service, logged } = decisionService(storedJob({ createdBy: userId }));
  const row = await service.logDecision(workspaceId, 'job-1', {
    decision: '  Split the migration  ',
    why: 'The lock would block writes',
    evidence: 'EXPLAIN shows a table lock',
  });
  t.deepEqual(logged, [
    {
      decision: 'Split the migration',
      why: 'The lock would block writes',
      evidence: 'EXPLAIN shows a table lock',
      result: null,
    },
  ]);
  t.like(row, { id: 'd1', decision: 'Split the migration', at: 1 });
});

test('a decision needs what and why, and only a running job keeps a log', async t => {
  const { service, logged } = decisionService(storedJob({ createdBy: userId }));
  await t.throwsAsync(
    service.logDecision(workspaceId, 'job-1', { decision: 'x' }),
    { message: /why is required/ }
  );
  await t.throwsAsync(service.logDecision(workspaceId, 'job-1', { why: 'x' }), {
    message: /decision is required/,
  });
  const ended = decisionService(storedJob({ status: 'done' }));
  await t.throwsAsync(
    ended.service.logDecision(workspaceId, 'job-1', {
      decision: 'x',
      why: 'y',
    }),
    { message: /not running/ }
  );
  t.deepEqual(logged, []);
  t.deepEqual(ended.logged, []);
});

test('a decision cannot be answered as if it were a question', async t => {
  const { service } = decisionService(storedJob({ createdBy: userId }));
  await t.throwsAsync(
    service.answer(workspaceId, 'job-1', 'd1', userId, { answer: 'x' }),
    { message: /No question 'd1'/ }
  );
});

function steerService(job: any, waiting: any[] = []) {
  const sent: string[] = [];
  let taken = 0;
  const models: any = {
    registryJob: {
      get: async () => job,
      getQuestion: async () => waiting[0] ?? null,
      steer: async (jobId: string, text: string) => (
        sent.push(text),
        {
          ...openQuestion({ id: 's1', jobId, kind: 'steer', text }),
        }
      ),
      takeSteers: async () => {
        taken++;
        return waiting
          .splice(0)
          .map(s => ({ id: s.id, text: s.text, createdAt: new Date(0) }));
      },
    },
  };
  return { service: new RegistryJobService(models), sent, takes: () => taken };
}

test('the starter can send a running job a new instruction', async t => {
  const { service, sent } = steerService(storedJob({ createdBy: userId }));
  const steer = await service.steer(workspaceId, 'job-1', userId, {
    text: '  Use the staging DB  ',
  });
  t.deepEqual(sent, ['Use the staging DB']);
  t.is(steer.deliveredAt, null);
});

test('only the starter can message a run, and only before it ends', async t => {
  const { service, sent } = steerService(storedJob({ createdBy: userId }));
  await t.throwsAsync(
    service.steer(workspaceId, 'job-1', 'someone-else', { text: 'x' }),
    { message: /Only the person who started this run/ }
  );
  await t.throwsAsync(
    service.steer(workspaceId, 'job-1', userId, { text: '  ' }),
    {
      message: /text is required/,
    }
  );
  const ended = steerService(storedJob({ createdBy: userId, status: 'done' }));
  await t.throwsAsync(
    ended.service.steer(workspaceId, 'job-1', userId, { text: 'x' }),
    {
      message: /can't take a message/,
    }
  );
  t.deepEqual(sent, []);
  t.deepEqual(ended.sent, []);
});

test('the runner takes waiting messages once, and none after the run ends', async t => {
  const waiting = [
    openQuestion({ id: 's1', kind: 'steer', text: 'Skip tests' }),
  ];
  const { service } = steerService(storedJob({ createdBy: userId }), waiting);
  const first = await service.takeSteers(workspaceId, 'job-1');
  t.deepEqual(
    first.steers.map(s => s.text),
    ['Skip tests']
  );
  t.deepEqual((await service.takeSteers(workspaceId, 'job-1')).steers, []);

  const ended = steerService(storedJob({ status: 'cancelled' }), [
    openQuestion({ id: 's2', kind: 'steer', text: 'too late' }),
  ]);
  const late = await ended.service.takeSteers(workspaceId, 'job-1');
  t.deepEqual(late, { steers: [], jobStatus: 'cancelled' });
  t.is(ended.takes(), 0);
});

test('a waiting message cannot be answered as if it were a question', async t => {
  const { service } = steerService(storedJob({ createdBy: userId }), [
    openQuestion({ id: 's1', kind: 'steer', text: 'Skip tests' }),
  ]);
  await t.throwsAsync(
    service.answer(workspaceId, 'job-1', 's1', userId, { answer: 'x' }),
    { message: /No question 's1'/ }
  );
});

function pushStub() {
  const asked: string[] = [];
  const closed: string[][] = [];
  const push: any = {
    questionAsked: async (_job: any, question: any) => {
      asked.push(question.id);
    },
    questionsClosed: async (_job: any, ids: string[]) => {
      closed.push(ids);
    },
  };
  return { push, asked, closed };
}

test("a question pushes to the starter's phone", async t => {
  const { push, asked } = pushStub();
  const { service } = questionService(storedJob({ createdBy: userId }));
  const withPush = new RegistryJobService((service as any).models, push);
  await withPush.ask(workspaceId, 'job-1', { text: 'Who is Cosmo?' });
  t.deepEqual(asked, ['q1']);
});

test("a plan step's question goes where its role's asks says", async t => {
  const { push, asked: pushed } = pushStub();
  const { service, asked, answered } = questionService(
    storedJob({ createdBy: userId, planRunId: 'r1', planStepId: 'build' }),
    openQuestion({ kind: 'handoff' })
  );
  const routed: any[] = [];
  const handedOff: any[] = [];
  const router = {
    route: async (_job: any, to: string | null) => {
      routed.push(to);
      if (to === 'planner') return { handOff: 'planner' };
      if (to === 'broken') return { handOff: 'broken' };
      if (to === 'reviewer')
        return { refuse: 'Your role may not ask reviewer.' };
      return { to: 'user' as const };
    },
    handOff: async (_job: any, question: any, to: string | null) => {
      if (to === 'broken') throw new Error('no device');
      handedOff.push([question.id, to]);
    },
  };
  const withPush = new RegistryJobService((service as any).models, push);
  withPush.routeQuestionsWith(router);

  // To another role: handed off, kept off Needs you, nobody's phone rings.
  await withPush.ask(workspaceId, 'job-1', { text: 'REST?', to: 'planner' });
  t.is(asked[0].kind, 'handoff');
  t.deepEqual(handedOff, [['q1', 'planner']]);
  // To someone the role may not ask: refused on the spot.
  await withPush.ask(workspaceId, 'job-1', { text: 'Ok?', to: 'reviewer' });
  t.like(asked[1], {
    kind: 'question',
    refused: 'Your role may not ask reviewer.',
  });
  // To the person: asked as ever.
  await withPush.ask(workspaceId, 'job-1', { text: 'Which repo?' });
  t.like(asked[2], { kind: 'question' });
  t.false('refused' in asked[2]);
  t.deepEqual(routed, ['planner', 'reviewer', null]);
  t.deepEqual(pushed, ['q1']);

  // A hand-off that can't start is answered at once, so the run goes on.
  const failed = await withPush.ask(workspaceId, 'job-1', {
    text: 'GraphQL?',
    to: 'broken',
  });
  t.regex(
    answered[0].answer,
    /Couldn't hand the question to broken \(no device\)/
  );
  t.truthy(failed.answeredAt);
});

test('a permission already allowed by "Allow all" pushes nothing', async t => {
  const { push, asked } = pushStub();
  const { service } = questionService(
    storedJob({ createdBy: userId, allowAllTools: true })
  );
  const withPush = new RegistryJobService((service as any).models, push);
  await withPush.ask(workspaceId, 'job-1', {
    kind: 'permission',
    text: 'Allow Edit?',
  });
  t.deepEqual(asked, []);
});

test('answering takes the question off the other phones', async t => {
  const { push, closed } = pushStub();
  const { service } = questionService(
    storedJob({ createdBy: userId }),
    openQuestion({ kind: 'permission', text: 'Allow Bash?' })
  );
  const withPush = new RegistryJobService((service as any).models, push);
  await withPush.answer(workspaceId, 'job-1', 'q1', userId, {
    allowed: false,
    answer: 'use rg, not grep',
  });
  t.deepEqual(closed, [['q1']]);
});

test('a push that fails does not fail the ask', async t => {
  const push: any = {
    questionAsked: async () => {
      throw new Error('FCM down');
    },
  };
  const { service } = questionService(storedJob({ createdBy: userId }));
  const withPush = new RegistryJobService((service as any).models, push);
  const question = await withPush.ask(workspaceId, 'job-1', { text: 'still?' });
  t.is(question.id, 'q1');
});

test('push data fits FCM by giving up the tool input first', t => {
  const data = questionPushData(
    'https://app.notesgraph.com',
    {
      id: 'job-1',
      workspaceId,
      agentName: 'coder',
      docId: 'doc-1',
      blockId: 'block-1',
      title: 'Fix the phone home-screen widget',
    },
    {
      id: 'q1',
      kind: 'permission',
      text: 'Allow Write?',
      detail: 'x'.repeat(100_000),
      options: [],
    }
  );
  t.is(data.type, 'agent-question');
  t.is(data.server, 'https://app.notesgraph.com');
  t.is(data.kind, 'permission');
  t.is(data.blockId, 'block-1');
  // Which task asks, not only which agent.
  t.is(data.title, 'Fix the phone home-screen widget');
  t.true(Buffer.byteLength(JSON.stringify(data)) <= 3_500);
  t.true(data.detail.length <= 1_200);
});

const pushJob = {
  id: 'job-1',
  workspaceId,
  agentName: 'coder',
  docId: 'doc-1',
  blockId: 'block-1',
  title: 'Fix the phone home-screen widget',
};

test('a permission push says why the agent wants the tool', t => {
  const data = questionPushData('https://app.notesgraph.com', pushJob, {
    id: 'q1',
    kind: 'permission',
    text: 'Allow Bash?',
    detail: JSON.stringify({
      command: 'yarn vitest run widget',
      description: 'Run the widget tests ',
    }),
    options: [],
  });
  t.is(data.reason, 'Run the widget tests');
});

test('a permission reason survives a huge tool input', t => {
  const data = questionPushData('https://app.notesgraph.com', pushJob, {
    id: 'q1',
    kind: 'permission',
    text: 'Allow Bash?',
    // Clipped by the runner to the server's cap: no longer valid JSON.
    detail: JSON.stringify({
      description: 'Write the "seed" fixture',
      command: `cat > seed.json <<'EOF'\n${'x'.repeat(100_000)}`,
    }).slice(0, 20_000),
    options: [],
  });
  t.is(data.reason, 'Write the "seed" fixture');
  t.true(Buffer.byteLength(JSON.stringify(data)) <= 3_500);
});

test('a tool with no description and a question push no reason', t => {
  t.is(
    permissionReason(JSON.stringify({ file_path: '/a.ts', content: 'x' })),
    ''
  );
  t.is(permissionReason(null), '');
  t.is(permissionReason('rm -rf dist'), '');
  const data = questionPushData('https://app.notesgraph.com', pushJob, {
    id: 'q2',
    kind: 'question',
    text: 'Which colour?',
    detail: JSON.stringify({ description: 'not a reason' }),
    options: [],
  });
  t.is(data.reason, '');
});

test('appended log text gets a stamp at each inner line start', t => {
  const stamp = logStamp(new Date('2026-10-03T12:00:00.000Z'));
  t.is(stamp, '[2026-10-03T12:00:00.000Z] ');
  // The first line's stamp depends on the stored log, so it is left to SQL;
  // a trailing newline starts no line yet and gets nothing.
  t.is(
    stampInnerLines('tail\n→ read_file\n\nok\n', stamp),
    'tail\n' + stamp + '→ read_file\n\n' + stamp + 'ok\n'
  );
});

test('only a server admin can run work on an admin-only device', async t => {
  const device = { ...agentTarget, name: 'prod host', adminOnly: true };
  const { service, created } = makeService({ device, admins: ['admin-1'] });
  await t.throwsAsync(
    service.enqueue(workspaceId, 'member-1', 'laptop', {
      instructions: 'df -h',
    }),
    { message: /Only a server admin can run agents on 'prod host'/ }
  );
  await t.throwsAsync(
    service.enqueueAutomation(
      workspaceId,
      'member-1',
      'laptop',
      { id: 'a1', name: 'prune' },
      {}
    ),
    { message: /Only a server admin/ }
  );
  t.is(created.length, 0);

  const job = await service.enqueue(workspaceId, 'admin-1', 'laptop', {
    instructions: 'df -h',
  });
  t.is(job.id, 'job-1');
});

test('a job asked for while its device is at the session limit waits too', async t => {
  const heldUntil = new Date('2026-10-05T22:01:00Z');
  const { service, created } = makeService({ device: agentTarget, heldUntil });
  const job = await service.enqueue(workspaceId, userId, 'laptop', {
    instructions: 'go',
  });
  t.is(created[0].runAfter, heldUntil);
  t.is(job.runAfter, heldUntil.getTime() / 1000);
});

function makeReportService() {
  const calls: Record<string, any[]> = {
    requeue: [],
    holdQueued: [],
    report: [],
  };
  const job = {
    id: 'job-1',
    deviceKey: 'laptop',
    status: 'running',
    tools: [],
    createdAt: new Date(0),
  };
  const models: any = {
    registryJob: {
      requeue: async (...args: any[]) => {
        calls.requeue.push(args);
        return { ...job, status: 'queued', runAfter: args[2] };
      },
      holdQueued: async (...args: any[]) => {
        calls.holdQueued.push(args);
        return 2;
      },
      report: async (...args: any[]) => {
        calls.report.push(args);
        return { ...job, ...args[2] };
      },
    },
  };
  return { service: new RegistryJobService(models), calls };
}

test('a run stopped by the session limit goes back in the queue', async t => {
  const { service, calls } = makeReportService();
  // Within the re-check interval, so the hold runs to the reset itself.
  const reset = Math.floor(Date.now() / 1000) + 10 * 60;
  const dto = await service.report(workspaceId, 'job-1', {
    status: 'error',
    error: `Claude AI usage limit reached|${reset}`,
    logAppend: 'partial',
  });

  t.is(dto?.status, 'queued');
  t.is(calls.report.length, 0);
  const [, , runAfter, log] = calls.requeue[0];
  // Just after the reset the message gave.
  t.is(runAfter.getTime(), reset * 1000 + 60_000);
  t.true(log.startsWith('partial\n⏸ Claude session limit reached'));
  // Everything else waiting for that device waits with it.
  t.deepEqual(calls.holdQueued[0], [workspaceId, 'laptop', runAfter]);
});

test('a report or requeue from a lost claim is refused with a 409', async t => {
  const { service, calls } = makeReportService();
  const refuse = async () => {
    throw new ReportRefused({ id: 'job-1', claimSeq: 3 } as any);
  };
  (service as any).models.registryJob.report = refuse;
  (service as any).models.registryJob.requeue = async (...args: any[]) => {
    calls.requeue.push(args);
    return refuse();
  };

  const conflict = await t.throwsAsync(
    service.report(workspaceId, 'job-1', { status: 'done', claim: 2 })
  );
  t.is((conflict as any).status, 409);

  const limit = await t.throwsAsync(
    service.report(workspaceId, 'job-1', {
      status: 'error',
      error: `Claude AI usage limit reached|${Math.floor(Date.now() / 1000)}`,
      claim: 2,
    })
  );
  t.is((limit as any).status, 409);
  // The claim goes with the requeue too.
  t.is(calls.requeue[0][4], 2);
});

test('a report passes its claim on, and a bad one is refused', async t => {
  const { service, calls } = makeReportService();
  await service.report(workspaceId, 'job-1', { status: 'running', claim: 4 });
  t.is(calls.report[0][2].claim, 4);
  await service.report(workspaceId, 'job-1', { status: 'running' });
  t.is(calls.report[1][2].claim, undefined);
  await t.throwsAsync(
    service.report(workspaceId, 'job-1', { status: 'running', claim: 'x' }),
    { message: /claim must be an integer/ }
  );
});

test('an ordinary failure is still a failure', async t => {
  const { service, calls } = makeReportService();
  const dto = await service.report(workspaceId, 'job-1', {
    status: 'error',
    error: 'error_max_turns',
  });
  t.is(dto?.status, 'error');
  t.is(calls.requeue.length, 0);
});

test('a claimed job carries how to run it, the same for every runner', async t => {
  const job = (model: string | null) => ({
    id: 'job-1',
    workspaceId,
    deviceKey: 'cloud',
    agentId: 'a1',
    agentName: 'research',
    instructions: 'Find RTX 5090 deals',
    context: '',
    model,
    tools: [],
    maxSteps: 8,
    status: 'running',
    createdAt: new Date(0),
  });
  const claimWith = (model: string | null) =>
    new RegistryJobService({
      registryJob: { claim: async () => job(model) },
    } as any).claim(workspaceId, 'cloud', 'runner');

  const research = await claimWith('research');
  t.deepEqual(research?.profile?.mcpServers, ['notesgraph', 'run', 'omniseek']);
  t.true(research?.profile?.allowedTools.includes('mcp__omniseek'));
  t.is(research?.profile?.workdir, 'job');
  t.regex(
    research?.profile?.systemPrompt ?? '',
    /mcp__run__ask_user[\s\S]*research run[\s\S]*gap ledger/
  );
  // The gap ledger comes from the runner's log of searches, not from memory.
  t.true(research?.profile?.allowedTools.includes('mcp__run__query_log'));
  t.regex(
    (research?.profile?.systemPrompt ?? '').replace(/\s+/g, ' '),
    /Build the gap ledger from the run's query log[^.]*mcp__run__query_log if this run has it/
  );
  // OmniSeek's own method, from its repo, not a paraphrase of it.
  t.deepEqual(
    research?.profile?.skills.map(s => s.name),
    ['omniseek-investigate']
  );
  t.regex(
    research!.profile!.skills[0].url,
    /^https:\/\/raw\.githubusercontent\.com\/Battam1111\/omniseek\/.*\/SKILL\.md$/
  );

  const code = await claimWith('claude-code');
  t.deepEqual(code?.profile?.mcpServers, ['notesgraph', 'run']);
  t.is(code?.profile?.workdir, 'repo');
  t.false(code?.profile?.allowedTools.includes('mcp__omniseek'));
  t.false(code?.profile?.allowedTools.includes('mcp__run__query_log'));
  // Every run keeps a decision log and catches people up the same way.
  t.true(code?.profile?.allowedTools.includes('mcp__run__log_decision'));
  const prompt = (code?.profile?.systemPrompt ?? '').replace(/\s+/g, ' ');
  t.regex(prompt, /mcp__run__log_decision[^.]*: one row for each choice/);
  t.regex(prompt, /correct the log, not the story/);
  t.regex(
    prompt,
    /lead with every decision waiting on the user, each with your pick, the evidence and the risk/
  );
  t.regex(prompt, /done, waiting on you, blocked, running or dropped/);
  t.regex(prompt, /at most 6 boxes of at most 8 words/);
  // A code task works in its own worktree; tests and typechecks are tools.
  t.deepEqual(
    code?.profile?.automation.setup.map(s => s.name),
    ['mirror', 'worktree']
  );
  t.is(code?.profile?.automation.cwd, '{job_dir}/repo');
  // Jobs share the mirror, so its git steps take turns where flock exists.
  for (const step of [
    ...(code?.profile?.automation.setup ?? []),
    ...(code?.profile?.automation.teardown ?? []),
  ]) {
    t.regex(step.run, /flock -w \d+ 9 .*9>\{cache\}\/git\.lock/);
  }
  t.deepEqual(
    code?.profile?.automation.tools.map(tool => tool.name),
    ['install_deps', 'run_tests', 'typecheck', 'code_affected']
  );
  // Without an input it compares with the branch the worktree was made from.
  t.regex(
    code?.profile?.automation.tools.at(-1)?.run ?? '',
    /--base origin\/\{base_branch\}/
  );
  // Each links the install shared between jobs, so none waits on install_deps.
  for (const tool of code?.profile?.automation.tools ?? []) {
    t.true(
      tool.run.includes('scripts/shared-deps.sh {cache}/deps'),
      `${tool.name} links the shared install`
    );
  }
  // Agent-supplied values reach a tool's command only as $ARG_*, never spliced in.
  for (const tool of code?.profile?.automation.tools ?? []) {
    for (const param of Object.keys(tool.params ?? {})) {
      t.true(
        tool.run.includes(`"$ARG_${param.toUpperCase()}"`),
        `${tool.name} quotes $ARG_${param}`
      );
      t.false(tool.run.includes(`{${param}}`));
    }
  }
  t.deepEqual(
    research?.profile?.automation.tools.map(tool => tool.name),
    ['fetch_source', 'plan_fan_out', 'submit_answer', 'check_fan_out']
  );

  // antislop, pinned to a release, with its terminal-only steps settled up front.
  t.deepEqual(
    code?.profile?.skills.map(s => s.name),
    [
      'antislop',
      'antislop-ui',
      'antislop-copywriting',
      'antislop-human',
      'antislop-layoutmobile',
      'antislop-code',
    ]
  );
  for (const skill of code?.profile?.skills ?? []) {
    t.regex(
      skill.url,
      new RegExp(
        `^https://raw\\.githubusercontent\\.com/miqdadbadjuber/anti-slop/[0-9a-f]{40}/skills/${skill.name}/SKILL\\.md$`
      )
    );
  }
  t.regex(
    code?.profile?.systemPrompt ?? '',
    /Skip its First-Run Install Wizard[\s\S]*"during"/
  );
  // Research reads the world; it doesn't build UI.
  t.false(research?.profile?.systemPrompt.includes('antislop'));

  // A Workflow job is a wf task in the runner's own CLOUD project.
  const workflow = await claimWith('workflow');
  t.is(workflow?.profile?.systemPrompt, code?.profile?.systemPrompt);
  t.deepEqual(
    workflow?.profile?.automation.setup.map(s => s.name),
    ['checkout', 'wf project', 'task']
  );
  t.regex(workflow!.profile!.automation.setup[1].run, /name: CLOUD/);
  // It takes turns on the shared git mirror (see withGitLock), so the
  // command sits inside the lock.
  const task = workflow!.profile!.automation.setup[2].run;
  t.regex(
    task,
    /wf agent prepare-task .*--prompt-file \{prompt_file\} --out \{job_dir\}\/automation\.json/
  );
  t.regex(task, /flock -w \d+ 9 .*9>\{cache\}\/git\.lock/);

  t.is((await claimWith('command'))?.profile, null, 'not a Claude agent');
  t.is((await claimWith(null))?.profile, null);
});

/** Records which of the job's task claims ran, and on what. */
function fakeTasks() {
  const calls: { op: string; job: any }[] = [];
  const tasks: any = {
    queued: async (job: any) => calls.push({ op: 'queued', job }),
    claimed: async (job: any) => calls.push({ op: 'claimed', job }),
    finished: async (job: any) => calls.push({ op: 'finished', job }),
  };
  return { tasks, calls };
}

test('a job on tasks marks them queued when it is asked for', async t => {
  const { service } = makeService({ device: agentTarget });
  const { tasks, calls } = fakeTasks();
  const withTasks = new RegistryJobService(
    (service as any).models,
    undefined,
    undefined,
    tasks
  );
  const job = await withTasks.enqueue(workspaceId, userId, 'laptop', {
    instructions: 'work the list',
    docId: 'doc-1',
    taskIds: ['t1', 't2', 't1', 7, ''],
  });

  t.deepEqual(job.taskIds, ['t1', 't2']);
  t.deepEqual(
    calls.map(c => c.op),
    ['queued']
  );
  t.deepEqual(calls[0].job.taskIds, ['t1', 't2']);
});

test('tasks without a note to find them in are dropped', async t => {
  const { service, created } = makeService({ device: agentTarget });
  await service.enqueue(workspaceId, userId, 'laptop', {
    instructions: 'go',
    taskIds: ['t1'],
  });
  t.deepEqual(created[0].taskIds, []);
});

test('claiming a job starts its tasks', async t => {
  const { tasks, calls } = fakeTasks();
  const job = {
    id: 'job-1',
    workspaceId,
    model: null,
    tools: [],
    createdAt: new Date(0),
  };
  const service = new RegistryJobService(
    { registryJob: { claim: async () => job } } as any,
    undefined,
    undefined,
    tasks
  );
  await service.claim(workspaceId, 'laptop', 'runner');
  t.deepEqual(
    calls.map(c => c.op),
    ['claimed']
  );

  const none = new RegistryJobService(
    { registryJob: { claim: async () => null } } as any,
    undefined,
    undefined,
    tasks
  );
  t.is(await none.claim(workspaceId, 'laptop', 'runner'), null);
  t.is(calls.length, 1);
});

test('a claim says how long a question may wait before the run is suspended', async t => {
  const job = {
    id: 'job-1',
    workspaceId,
    model: null,
    tools: [],
    createdAt: new Date(0),
  };
  const suspendAfter = async (minutes?: number) => {
    const service = new RegistryJobService({
      registryJob: { claim: async () => job },
    } as any);
    if (minutes !== undefined) {
      Object.assign(service, {
        config: { registry: { suspendWaitingMinutes: minutes } },
      });
    }
    return (await service.claim(workspaceId, 'cloud', 'runner'))
      ?.suspendAfterMs;
  };

  t.is(await suspendAfter(10), 600_000);
  t.is(await suspendAfter(0), null);
  t.is(await suspendAfter(), null);
});

test('a device set to N jobs at once hands out no agent run while N are held', async t => {
  const job = {
    id: 'job-1',
    workspaceId,
    model: null,
    tools: [],
    createdAt: new Date(0),
  };
  const claimed: string[][] = [];
  const service = (held: number, maxJobs: number | null) =>
    new RegistryJobService({
      registryDevice: {
        touchRunner: async () => {},
        get: async () => ({ key: 'cloud', maxJobs }),
      },
      registryJob: {
        countHeld: async (_w: string, _d: string, kinds: string[]) => {
          t.deepEqual(kinds, ['agent']);
          return held;
        },
        claim: async (...args: any[]) => {
          claimed.push(args[4]);
          return job;
        },
      },
    } as any);

  // Two runs waiting on their starter hold both slots.
  t.deepEqual(await service(2, 2).claimNext(workspaceId, 'cloud', 'runner'), {
    job: null,
    maxJobs: 2,
  });
  t.deepEqual(claimed, []);

  const free = await service(1, 2).claimNext(workspaceId, 'cloud', 'runner');
  t.is(free.job?.id, 'job-1');
  t.is(free.maxJobs, 2);

  // Unset: the runner's own setting decides; the server doesn't count.
  const unset = await service(99, null).claimNext(
    workspaceId,
    'cloud',
    'runner'
  );
  t.is(unset.job?.id, 'job-1');
  t.is(unset.maxJobs, null);

  // Full of agent runs, a claim for either kind can still get an automation.
  claimed.length = 0;
  const both = await service(2, 2).claimNext(
    workspaceId,
    'cloud',
    'runner',
    300,
    ['agent', 'automation']
  );
  t.is(both.job?.id, 'job-1');
  t.deepEqual(claimed, [['automation']]);
  t.is(
    (
      await service(2, 2).claimNext(workspaceId, 'cloud', 'runner', 300, [
        'automation',
      ])
    ).job?.id,
    'job-1'
  );
});

test('a job that ends, however it ends, hands its tasks back', async t => {
  for (const status of ['done', 'error']) {
    const { service: base } = makeReportService();
    const { tasks, calls } = fakeTasks();
    const service = new RegistryJobService(
      (base as any).models,
      undefined,
      undefined,
      tasks
    );
    await service.report(workspaceId, 'job-1', { status, error: 'boom' });
    t.deepEqual(
      calls.map(c => c.op),
      ['finished'],
      status
    );
  }

  // Still going: nothing to hand back yet.
  const { service: base } = makeReportService();
  const { tasks, calls } = fakeTasks();
  const service = new RegistryJobService(
    (base as any).models,
    undefined,
    undefined,
    tasks
  );
  await service.report(workspaceId, 'job-1', { status: 'running', steps: 2 });
  t.deepEqual(calls, []);
});

test('a cancelled job hands its tasks back', async t => {
  const { tasks, calls } = fakeTasks();
  const job = {
    id: 'job-1',
    status: 'cancelled',
    tools: [],
    createdAt: new Date(0),
  };
  const service = new RegistryJobService(
    { registryJob: { cancel: async () => job } } as any,
    undefined,
    undefined,
    tasks
  );
  await service.cancel(workspaceId, 'job-1');
  t.deepEqual(
    calls.map(c => c.op),
    ['finished']
  );
});

/** A service over one stored job, recording lost-runner notes it writes. */
function lostRunnerService(job: any) {
  const notes: { lease: Date; marker: string; note: string }[] = [];
  let row = job;
  const models: any = {
    registryDevice: { get: async () => null },
    registryJob: {
      get: async () => row,
      listQuestions: async () => [],
      latestStates: async () => new Map(),
      listArtifacts: async () => [],
      noteLeaseLapsed: async (
        _id: string,
        lease: Date,
        marker: string,
        note: string
      ) => {
        // Once per lapse, as the model's guarded update does it.
        if (row.log.includes(marker)) return false;
        notes.push({ lease, marker, note });
        row = { ...row, log: row.log + note };
        return true;
      },
    },
  };
  return { service: new RegistryJobService(models), notes };
}

test('a run whose runner stopped reporting says so in its log', async t => {
  const lease = new Date(Date.now() - 10 * 60_000);
  const { service, notes } = lostRunnerService(
    storedJob({ claimedBy: 'mac-1', leaseExpiresAt: lease })
  );

  const job = await service.get(workspaceId, 'job-1', 0);

  t.is(notes.length, 1);
  t.regex(job!.log!, /Lost contact with laptop/);
  t.regex(job!.log!, /mac-1/);
  t.true(job!.log!.includes(lease.toISOString()));
  t.is(job!.status, 'running');
  t.is(job!.leaseExpiresAt, lease.getTime() / 1000);

  // Polling again doesn't repeat it.
  await service.get(workspaceId, 'job-1', 0);
  t.is(notes.length, 1);
});

test('the lost-runner note goes on its own line', async t => {
  const { service, notes } = lostRunnerService(
    storedJob({
      log: 'cloning…',
      leaseExpiresAt: new Date(Date.now() - 10 * 60_000),
    })
  );
  await service.get(workspaceId, 'job-1', 0);
  t.true(notes[0].note.startsWith('\n⚠'));
  t.true(notes[0].note.endsWith('\n'));
});

test('a runner only just late, or a job not running, gets no note', async t => {
  for (const job of [
    storedJob({ leaseExpiresAt: new Date(Date.now() - 5_000) }),
    storedJob({ leaseExpiresAt: new Date(Date.now() + 60_000) }),
    storedJob({ status: 'done', leaseExpiresAt: null }),
    storedJob({ status: 'queued', leaseExpiresAt: null }),
  ]) {
    const { service, notes } = lostRunnerService(job);
    await service.get(workspaceId, 'job-1', 0);
    t.is(notes.length, 0);
  }
});

test('a runner reporting again after the lost-contact note says it is back', async t => {
  // A Mac claims a run in a Power Nap wake and sleeps again; someone looking
  // from the phone gets the lost-contact note; the Mac wakes 43 min later.
  const lease = new Date('2026-12-04T11:58:35.331Z');
  const { service } = lostRunnerService(
    storedJob({ claimedBy: 'mac-1', leaseExpiresAt: lease })
  );
  const lapsed = await service.get(workspaceId, 'job-1', 0);
  const job = storedJob({
    claimedBy: 'mac-1',
    leaseExpiresAt: lease,
    log: lapsed!.log,
  });

  const back = backInContactNote(job, new Date('2026-12-04T12:36:29Z'));

  t.truthy(back);
  t.regex(back!, /^✓ Back in contact with laptop/);
  t.regex(back!, /38 min after its lease ran out/);
  t.true(back!.includes(lease.toISOString()));
  t.true(back!.endsWith('\n'));
  // Written once: the log that already carries it gets no second one.
  t.is(
    backInContactNote(
      { ...job, log: job.log + back },
      new Date('2026-12-04T12:37:29Z')
    ),
    null
  );
});

test('a report with no lost-contact note to answer adds no back line', t => {
  const lease = new Date('2026-12-04T11:58:35.331Z');
  const at = new Date('2026-12-04T12:36:29Z');
  for (const job of [
    // Lapsed, but nobody looked, so the log never said it was lost.
    storedJob({ leaseExpiresAt: lease, log: 'step 1\n' }),
    // The note is about an earlier lease; this one was renewed since.
    storedJob({
      leaseExpiresAt: new Date(at.getTime() + 60_000),
      log: `⚠ Lost contact with laptop. … lease ran out at ${lease.toISOString()}\n`,
    }),
    storedJob({ status: 'done', leaseExpiresAt: null }),
  ]) {
    t.is(backInContactNote(job, at), null);
  }
});

test('the lost-contact note names sleep and says the run goes on if it returns', async t => {
  const { service } = lostRunnerService(
    storedJob({ leaseExpiresAt: new Date(Date.now() - 10 * 60_000) })
  );
  const job = await service.get(workspaceId, 'job-1', 0);
  t.regex(job!.log!, /asleep/);
  t.regex(job!.log!, /goes on where it was/);
  t.notRegex(job!.log!, /Nothing is working on this run now/);
});

/** A service over one queued job and its device, recording unclaimed notes. */
function unclaimedService(job: any, device: any) {
  const notes: string[] = [];
  let row = job;
  const models: any = {
    registryDevice: { get: async () => device },
    registryJob: {
      get: async () => row,
      listQuestions: async () => [],
      latestStates: async () => new Map(),
      listArtifacts: async () => [],
      noteUnclaimed: async (_id: string, marker: string, note: string) => {
        if (row.log.includes(marker)) return false;
        notes.push(note);
        row = { ...row, log: row.log + note };
        return true;
      },
    },
  };
  return { service: new RegistryJobService(models), notes };
}

const minutesAgo = (n: number) => new Date(Date.now() - n * 60_000);

test('a queued run no runner is picking up says how to start one', async t => {
  const { service, notes } = unclaimedService(
    storedJob({ status: 'queued', createdAt: minutesAgo(5) }),
    { key: 'laptop', host: 'my-mac', runnerSeenAt: minutesAgo(30) }
  );

  const job = await service.get(workspaceId, 'job-1', 0);

  t.is(notes.length, 1);
  t.regex(job!.log!, /Nothing on laptop is picking up runs/);
  t.regex(job!.log!, /wf agent serve` on my-mac/);
  t.true(job!.log!.includes(minutesAgo(30).toISOString().slice(0, 13)));

  await service.get(workspaceId, 'job-1', 0);
  t.is(notes.length, 1);
});

test('a queued run is not flagged while its runner is listening or it is held', async t => {
  const cases: [any, any][] = [
    // Just queued: give a runner a moment.
    [
      storedJob({ status: 'queued', createdAt: minutesAgo(0.2) }),
      { runnerSeenAt: null },
    ],
    // Runner asked for work a moment ago (it's busy, not gone).
    [
      storedJob({ status: 'queued', createdAt: minutesAgo(5) }),
      { runnerSeenAt: minutesAgo(0.5) },
    ],
    // Held back to after a session limit on purpose.
    [
      storedJob({
        status: 'queued',
        createdAt: minutesAgo(5),
        runAfter: new Date(Date.now() + 3_600_000),
      }),
      { runnerSeenAt: null },
    ],
    // The server's own cloud runner has no device row.
    [storedJob({ status: 'queued', createdAt: minutesAgo(5) }), null],
  ];
  for (const [job, device] of cases) {
    const { service, notes } = unclaimedService(job, device);
    await service.get(workspaceId, 'job-1', 0);
    t.is(notes.length, 0);
  }
});

test('asking for work marks the device as having a runner', async t => {
  const touched: string[] = [];
  const models: any = {
    registryDevice: {
      touchRunner: async (_ws: string, key: string) => void touched.push(key),
    },
    registryJob: { claim: async () => null },
  };
  const service = new RegistryJobService(models);
  t.is(await service.claim(workspaceId, 'laptop', 'mac-1'), null);
  t.deepEqual(touched, ['laptop']);
});

test('a job’s chosen skills replace the model’s defaults, catalog names only', t => {
  const defaults = profileFor('claude-code')!;
  t.true(defaults.skills.length > 1);
  const chosen = profileFor('claude-code', ['antislop-ui', 'not-a-skill']);
  t.deepEqual(
    chosen?.skills.map(s => s.name),
    ['antislop-ui']
  );
  t.deepEqual(profileFor('claude-code', [])?.skills, []);
  t.is(profileFor('some-other-model', ['antislop']), null);
});

test('a research run briefs helpers with a hit line and NO HIT, and lists dropped ideas', t => {
  const prompt = profileFor('research')!.systemPrompt.replace(/\s+/g, ' ');
  // Each helper agent knows what a hit looks like and how to report a miss.
  t.regex(prompt, /helper agent[^.]*what a hit looks like/);
  t.regex(prompt, /write literally NO HIT and briefly say what you tried/);
  // A miss lands in the gap ledger as the helper wrote it.
  t.regex(prompt, /every NO HIT line[^.]*into the gap ledger/);
  // What was found and left out gets its own short section.
  t.regex(prompt, /"Dropped ideas"[^.]*200 words/);
  t.regex(prompt, /the gap ledger and the dropped ideas into the note/);
  // Code runs don't get the research method.
  t.notRegex(
    profileFor('claude-code')!.systemPrompt.replace(/\s+/g, ' '),
    /NO HIT|Dropped ideas/
  );
});

test('a research run writes its brief first and owns up to its coverage', t => {
  const prompt = profileFor('research')!.systemPrompt.replace(/\s+/g, ' ');
  t.regex(
    prompt,
    /Before the first search.*Objective:.*Universe:.*Coverage target:.*Output fields:/
  );
  t.regex(prompt, /"best-effort, not exhaustive" unless you checked/);
  t.regex(prompt, /same fields for many items.*one batch script/);
  t.notRegex(profileFor('claude-code')!.systemPrompt, /Coverage target/);
});

test('ponytail’s skills are opt-in, pinned to a release', t => {
  t.false(
    profileFor('claude-code')!.skills.some(s => s.name.startsWith('ponytail'))
  );
  const chosen = profileFor('claude-code', ['ponytail', 'ponytail-review']);
  t.deepEqual(
    chosen?.skills.map(s => s.name),
    ['ponytail', 'ponytail-review']
  );
  for (const skill of chosen?.skills ?? []) {
    t.regex(
      skill.url,
      /^https:\/\/raw\.githubusercontent\.com\/DietrichGebert\/ponytail\/[0-9a-f]{40}\/skills\/ponytail(-review)?\/SKILL\.md$/
    );
  }
});

test('a run is refused once the month has used the budget', async t => {
  const { service, created } = makeService({
    device: agentTarget,
    budget: 20,
    spent: 20.5,
  });
  await t.throwsAsync(
    service.enqueue(workspaceId, userId, 'laptop', { instructions: 'go' }),
    { message: /used their \$20\.00 budget for \d{4}-\d{2} \(\$20\.50 spent\)/ }
  );
  t.deepEqual(created, []);

  const under = makeService({ device: agentTarget, budget: 20, spent: 19.99 });
  await under.service.enqueue(workspaceId, userId, 'laptop', {
    instructions: 'go',
  });
  t.is(under.created.length, 1);
});

test('a spend report lists ended runs with their claim-to-end time', async t => {
  const { service } = makeService();
  let asked: any;
  service['models'].registryJob.endedSince = async (...args: any[]) => {
    asked = args;
    return [
      {
        docId: 'doc-1',
        status: 'done',
        createdAt: new Date('2026-10-14T10:00:00Z'),
        startedAt: new Date('2026-10-14T10:01:00Z'),
        finishedAt: new Date('2026-10-14T10:06:00Z'),
        costUsd: 0.42,
        tokens: 1200,
      },
      {
        docId: null,
        status: 'cancelled',
        createdAt: new Date('2026-10-14T11:00:00Z'),
        startedAt: null,
        finishedAt: new Date('2026-10-14T11:02:00Z'),
        costUsd: null,
        tokens: null,
      },
    ];
  };
  const report = await service.spend(workspaceId, 9999);

  t.is(asked[0], workspaceId);
  // The window is capped, however many days are asked for.
  t.true(Date.now() - asked[1].getTime() <= 120 * 24 * 60 * 60 * 1000 + 1000);
  t.deepEqual(report.runs, [
    {
      docId: 'doc-1',
      status: 'done',
      createdAt: '2026-10-14T10:00:00.000Z',
      durationMs: 300_000,
      costUsd: 0.42,
      tokens: 1200,
    },
    {
      docId: null,
      status: 'cancelled',
      createdAt: '2026-10-14T11:00:00.000Z',
      durationMs: null,
      costUsd: null,
      tokens: null,
    },
  ]);
});

test('a job carries its cost cap and level; full access allows all from the start', async t => {
  const { service, created, allowedAll } = makeService({ device: agentTarget });
  const job = await service.enqueue(workspaceId, userId, 'laptop', {
    instructions: 'go',
    maxCostUsd: '2.5',
    access: 'full',
  });
  t.is(created[0].maxCostUsd, 2.5);
  t.is(created[0].access, 'full');
  t.deepEqual(allowedAll, ['job-1']);
  t.true(job.allowAllTools);

  const plain = makeService({ device: agentTarget });
  await plain.service.enqueue(workspaceId, userId, 'laptop', {
    instructions: 'go',
    maxCostUsd: -1,
    access: 'root',
  });
  t.is(plain.created[0].maxCostUsd, null);
  t.is(plain.created[0].access, null);
  t.deepEqual(plain.allowedAll, []);
});

test('a report passes what the run cost to the model', async t => {
  let received: any;
  const models: any = {
    registryJob: {
      report: async (_ws: string, _id: string, input: any) => {
        received = input;
        return storedJob({
          status: 'done',
          costUsd: input.costUsd,
          tokens: input.tokens,
        });
      },
    },
  };
  const job = await new RegistryJobService(models).report(
    workspaceId,
    'job-1',
    {
      status: 'done',
      costUsd: 0.4213,
      tokens: 1200.4,
    }
  );
  t.is(received.costUsd, 0.4213);
  t.is(received.tokens, 1200);
  t.is(job?.costUsd, 0.4213);
});

test('a read-only run is refused a tool without anyone being asked', async t => {
  const { service, asked } = questionService(
    storedJob({ createdBy: userId, access: 'read' })
  );
  const question = await service.ask(workspaceId, 'job-1', {
    kind: 'permission',
    text: 'Allow mcp__notesgraph__update_document?',
  });
  t.regex(asked[0].refused, /can only read/);
  t.false('allowedBy' in asked[0]);
  t.is(question.kind, 'permission');
  // Its own tools and plain questions still go through.
  await service.ask(workspaceId, 'job-1', {
    kind: 'permission',
    text: 'Allow mcp__run__set_title?',
  });
  await service.ask(workspaceId, 'job-1', { text: 'Which topic?' });
  t.false('refused' in asked[1]);
  t.false('refused' in asked[2]);
});

test('"Allow all" does not cover deploying, spending or deleting', async t => {
  const { service, asked } = questionService(
    storedJob({ createdBy: userId, allowAllTools: true })
  );
  await service.ask(workspaceId, 'job-1', {
    kind: 'permission',
    text: 'Allow Bash?',
    detail: JSON.stringify({ command: 'scripts/deploy-bg.sh' }),
  });
  await service.ask(workspaceId, 'job-1', {
    kind: 'permission',
    text: 'Allow Bash?',
    detail: JSON.stringify({ command: 'git push -u origin feat/x' }),
  });
  t.false('allowedBy' in asked[0]);
  t.is(asked[1].allowedBy, userId);
});

test('"Allow all" does not cover sending an email, but covers replying in a note', async t => {
  const { service, asked } = questionService(
    storedJob({ createdBy: userId, allowAllTools: true })
  );
  await service.ask(workspaceId, 'job-1', {
    kind: 'permission',
    text: 'Allow mcp__gmail__send_email?',
    detail: JSON.stringify({ to: 'someone@example.com' }),
  });
  await service.ask(workspaceId, 'job-1', {
    kind: 'permission',
    text: 'Allow mcp__notesgraph__reply_to_comment?',
    detail: JSON.stringify({ text: 'done' }),
  });
  t.false('allowedBy' in asked[0]);
  t.is(asked[1].allowedBy, userId);
});

test('pressing "Allow all" leaves an open deploy waiting', async t => {
  const deploy = openQuestion({
    id: 'q2',
    kind: 'permission',
    text: 'Allow Bash?',
    detail: JSON.stringify({ command: 'fly deploy' }),
  });
  const { service, kept } = questionService(
    storedJob({ createdBy: userId }),
    openQuestion({ kind: 'permission', text: 'Allow Edit?' }),
    [deploy]
  );
  await service.answer(workspaceId, 'job-1', 'q1', userId, {
    allowed: true,
    allowAll: true,
  });
  t.deepEqual(kept, [['q2']]);
});

/** A service whose model's report returns `after`, with a push and task stub. */
function reportService(after: any, taskStatuses: Record<string, string> = {}) {
  const finished: Array<{ job: any; statuses: Record<string, string> }> = [];
  const models: any = {
    registryJob: { report: async () => after },
  };
  const push: any = {
    runFinished: async (job: any, statuses: Record<string, string>) => {
      finished.push({ job, statuses });
    },
  };
  const tasks: any = { finished: async () => taskStatuses };
  return {
    service: new RegistryJobService(models, push, undefined, tasks),
    finished,
  };
}

test("a run's end pushes where its tasks ended", async t => {
  const { service, finished } = reportService(
    storedJob({ createdBy: userId, status: 'done', result: 'PR #1' }),
    { b1: 'COMMITTED' }
  );
  await service.report(workspaceId, 'job-1', {
    status: 'done',
    result: 'PR #1',
  });
  await new Promise(resolve => setImmediate(resolve));
  t.is(finished.length, 1);
  t.deepEqual(finished[0].statuses, { b1: 'COMMITTED' });
});

test('a late report on a cancelled run pushes nothing', async t => {
  const { service, finished } = reportService(
    storedJob({ createdBy: userId, status: 'cancelled' })
  );
  await service.report(workspaceId, 'job-1', {
    status: 'done',
    result: 'too late',
  });
  await new Promise(resolve => setImmediate(resolve));
  t.is(finished.length, 0);
});

test('a running report pushes nothing', async t => {
  const { service, finished } = reportService(storedJob({ createdBy: userId }));
  await service.report(workspaceId, 'job-1', {
    status: 'running',
    logAppend: 'x',
  });
  t.is(finished.length, 0);
});

test('a run started from another keeps its parent, only when it is a run here', async t => {
  const { service, created } = makeService({ device: agentTarget });
  (service as any).models.registryJob.get = async (_ws: string, id: string) =>
    id === 'job-parent' ? storedJob({ id }) : null;
  const body = { agentId: 'a1', instructions: 'go' };
  await service.enqueue(workspaceId, userId, 'laptop', body, {
    parentJobId: 'job-parent',
  });
  await service.enqueue(workspaceId, userId, 'laptop', body, {
    parentJobId: 'job-elsewhere',
  });
  t.deepEqual(
    created.map(job => job.parentJobId),
    ['job-parent', null]
  );
});

/** A service whose queue holds `jobs`, and a start asked for by one of them. */
function chainService(jobs: Record<string, Record<string, unknown>>) {
  const { service, created } = makeService({ device: agentTarget });
  const registryJob = (service as any).models.registryJob;
  registryJob.get = async (_ws: string, id: string) =>
    jobs[id] ? storedJob({ id, ...jobs[id] }) : null;
  registryJob.startLinks = registryJob.get;
  const start = (parentJobId: string, limitChain = true) =>
    service.enqueue(
      workspaceId,
      userId,
      'laptop',
      { agentId: 'a1', instructions: 'go' },
      { parentJobId, limitChain }
    );
  return { start, created };
}

test('an agent may start a run with three above it, and not one with four', async t => {
  const { start, created } = chainService({
    one: {},
    two: { parentJobId: 'one' },
    three: { parentJobId: 'two' },
    four: { parentJobId: 'three' },
  });
  await start('three');
  t.is(created.length, 1);
  await t.throwsAsync(start('four'), {
    message: /3 starts below the first run of its chain, the most allowed/,
  });
  t.is(created.length, 1);
  // A run the server starts after another is not held to it.
  await start('four', false);
  t.is(created.at(-1).parentJobId, 'four');
});

test('a moved run and a follow-up keep their place in the chain, and add none', async t => {
  const { start, created } = chainService({
    one: {},
    two: { parentJobId: 'one' },
    'two-moved': { movedFrom: 'two' },
    three: { parentJobId: 'two-moved' },
    'three-again': { continues: 'three' },
    four: { parentJobId: 'three-again' },
    'four-moved': { movedFrom: 'four' },
  });
  await start('three-again');
  t.is(created.length, 1);
  await t.throwsAsync(start('four-moved'), { message: /most allowed/ });
});

test('a follow-up that a run started counts as a start', async t => {
  const { start, created } = chainService({
    older: {},
    one: {},
    two: { parentJobId: 'one' },
    three: { parentJobId: 'two', continues: 'older' },
    four: { parentJobId: 'three', continues: 'older' },
  });
  await start('three');
  t.is(created.length, 1);
  await t.throwsAsync(start('four'), { message: /most allowed/ });
});

test('the steps of a plan follow each other, which is not a chain of starts', async t => {
  const { start, created } = chainService({
    s1: { planStepId: 's1' },
    s2: { planStepId: 's2', parentJobId: 's1' },
    s3: { planStepId: 's3', parentJobId: 's2' },
    s4: { planStepId: 's4', parentJobId: 's3' },
    s5: { planStepId: 's5', parentJobId: 's4' },
    below: { parentJobId: 's5' },
    lower: { parentJobId: 'below' },
    lowest: { parentJobId: 'lower' },
  });
  await start('s5');
  await start('lower');
  t.is(created.length, 2);
  await t.throwsAsync(start('lowest'), { message: /most allowed/ });
});

test('a chain that loops back on itself is walked once', async t => {
  const { start, created } = chainService({
    a: { parentJobId: 'b' },
    b: { parentJobId: 'c' },
    c: { parentJobId: 'a' },
    self: { parentJobId: 'self' },
  });
  await start('a');
  await start('self');
  t.is(created.length, 2);
});

test('what a run’s answer must be is kept in its payload', async t => {
  const { service, created } = makeService({ device: agentTarget });
  const output = { schema: { type: 'object' }, exclusion: ['Acme'] };
  const body = { agentId: 'a1', instructions: 'go' };
  await service.enqueue(workspaceId, userId, 'laptop', body, { output });
  await service.enqueue(workspaceId, userId, 'laptop', body, { output: null });
  t.deepEqual(created[0].payload, { output });
  t.is(created[1].payload, undefined);
});

test('a catch-up reads a run and the runs it started, oldest first', async t => {
  const jobs: Record<string, any> = {
    'job-1': storedJob({ title: 'Coordinate' }),
    'job-a': storedJob({
      id: 'job-a',
      title: 'Find a hotel',
      parentJobId: 'job-1',
      createdAt: new Date(2000),
    }),
    'job-b': storedJob({
      id: 'job-b',
      title: 'Book the train',
      status: 'done',
      result: 'Booked the 9:40.',
      parentJobId: 'job-1',
      createdAt: new Date(1000),
    }),
  };
  const listed: any[] = [];
  const models: any = {
    registryJob: {
      get: async (_ws: string, id: string) => jobs[id] ?? null,
      list: async (_ws: string, filter: any) => {
        listed.push(filter);
        return Object.values(jobs)
          .filter(job => job.parentJobId === filter.parentJobId)
          .sort((a, b) => b.createdAt - a.createdAt);
      },
      listQuestions: async (id: string) =>
        id === 'job-a'
          ? [openQuestion({ jobId: id, text: 'Which area?' })]
          : [],
      latestStates: async (ids: string[]) =>
        new Map(
          ids
            .filter(id => id === 'job-a')
            .map(id => [id, { state: 'waiting', since: new Date(5000) }])
        ),
      listArtifacts: async () => [],
      recentRunLengths: async () => [],
    },
  };
  const service = new RegistryJobService(models);
  const listChildren = models.registryJob.list;
  // One read and the list both carry the latest record, in epoch seconds.
  t.like(await service.get(workspaceId, 'job-a'), {
    state: 'waiting',
    stateSince: 5,
  });
  models.registryJob.list = async () => [jobs['job-a'], jobs['job-b']];
  t.deepEqual(
    (await service.list(workspaceId)).map(j => [j.id, j.state, j.stateSince]),
    [
      ['job-a', 'waiting', 5],
      ['job-b', undefined, undefined],
    ]
  );
  models.registryJob.list = listChildren;
  const found = await service.catchUp(workspaceId, 'job-1');
  t.like(listed[0], { parentJobId: 'job-1' });
  t.deepEqual(
    found?.catchUp.threads.map(th => [th.name, th.tag]),
    [
      ['Coordinate', 'running'],
      ['Book the train', 'done'],
      ['Find a hotel', 'waiting on you'],
    ]
  );
  t.deepEqual(
    found?.catchUp.waiting.map(w => w.question),
    ['Which area?']
  );
  t.true(found?.text.startsWith('Waiting on you (1):'));
  t.is(await service.catchUp(workspaceId, 'nope'), null);
});
