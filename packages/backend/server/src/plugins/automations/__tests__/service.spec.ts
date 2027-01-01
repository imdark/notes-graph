import test from 'ava';

import {
  AutomationService,
  DOC_UPDATED_DEBOUNCE_MS,
  MAX_CALL_DEPTH,
  parseOutput,
  runStatus,
} from '../service';

/** Starting runs, picking up their results, and starting on events. */

const automationRow = (over: Record<string, unknown> = {}): any => ({
  id: 'a1',
  workspaceId: 'ws',
  createdBy: 'u1',
  name: 'Nightly',
  triggers: [{ type: 'manual' }],
  secrets: ['API_KEY'],
  timeoutSeconds: 30,
  maxRetries: 0,
  enabled: true,
  lastRunAt: null,
  ...over,
});

function setup(
  options: {
    automation?: any;
    deployments?: any[];
    run?: any;
    enqueueFails?: boolean;
  } = {}
) {
  const runs: any[] = [];
  const runUpdates: any[] = [];
  const queued: any[] = [];
  const automationUpdates: any[] = [];
  const automation = options.automation ?? automationRow();
  const models: any = {
    automation: {
      get: async () => automation,
      listDeployments: async () =>
        options.deployments ?? [{ target: 'mac', versionId: 'v1' }],
      getVersion: async (_: string, id: string) => ({ id, code: 'return 1' }),
      createRun: async (input: any) => {
        runs.push(input);
        return { id: `r${runs.length}`, ...input };
      },
      updateRun: async (id: string, data: any) => {
        runUpdates.push({ id, ...data });
        return { id, ...data };
      },
      update: async (id: string, data: any) =>
        automationUpdates.push({ id, ...data }),
      findRunByJob: async () => options.run ?? null,
      listWithEventTriggers: async () => [automation],
      listWithHooks: async () => [],
    },
    registryJob: {
      get: async () => ({ log: 'hello\n', startedAt: new Date(0) }),
    },
  };
  const jobs: any = {
    enqueueAutomation: async (...args: any[]) => {
      if (options.enqueueFails) throw new Error('device is offline');
      queued.push(args);
      return { id: `job-${queued.length}` };
    },
  };
  const service = new AutomationService(models, jobs);
  return { service, runs, runUpdates, queued, automationUpdates };
}

test('a run goes to the deployed device with its code and secret names', async t => {
  const { service, runs, queued } = setup();
  const run = await service.start(
    automationRow(),
    { type: 'manual' },
    { x: 1 }
  );
  t.is(run.jobId, 'job-1');
  t.is(runs[0].target, 'mac');
  const [workspaceId, userId, device, , payload] = queued[0];
  t.deepEqual([workspaceId, userId, device], ['ws', 'u1', 'mac']);
  t.like(payload, {
    runId: 'r1',
    code: 'return 1',
    input: { x: 1 },
    timeoutSeconds: 30,
    secrets: ['API_KEY'],
  });
});

test('a shell automation is sent with shell on and a longer time limit', async t => {
  const { service, queued } = setup();
  await service.start(
    automationRow({ runtime: 'shell', timeoutSeconds: 45 * 60 }),
    { type: 'manual' }
  );
  t.like(queued[0][4], { shell: true, timeoutSeconds: 45 * 60 });
});

test('plain code is sent without shell, its time limit capped', async t => {
  const { service, queued } = setup();
  await service.start(
    automationRow({ runtime: 'node', timeoutSeconds: 45 * 60 }),
    { type: 'manual' }
  );
  t.like(queued[0][4], { shell: false, timeoutSeconds: 15 * 60 });
});

test('a wf actions automation is sent with its runtime and the longer limit', async t => {
  const { service, queued } = setup();
  await service.start(
    automationRow({ runtime: 'actions', timeoutSeconds: 45 * 60 }),
    { type: 'manual' }
  );
  t.like(queued[0][4], {
    runtime: 'actions',
    shell: true,
    timeoutSeconds: 45 * 60,
  });
});

test('nothing deployed: the run is refused', async t => {
  const { service } = setup({ deployments: [] });
  await t.throwsAsync(service.start(automationRow(), { type: 'manual' }), {
    message: /isn't deployed anywhere/,
  });
});

test('a run that never reached a device says why', async t => {
  const { service, runUpdates } = setup({ enqueueFails: true });
  await t.throwsAsync(service.start(automationRow(), { type: 'manual' }));
  t.like(runUpdates[0], { status: 'failed', error: 'device is offline' });
});

test('a finished job lands on its run, with output and logs', async t => {
  const { service, runUpdates } = setup({
    run: { id: 'r9', attempt: 1, automationId: 'a1', startedAt: null },
  });
  await service.onJobFinished({
    workspaceId: 'ws',
    jobId: 'job-1',
    agentId: 'a1',
    deviceKey: 'mac',
    kind: 'automation',
    status: 'done',
    result: '{"count":3}',
    error: null,
  });
  t.like(runUpdates[0], {
    id: 'r9',
    status: 'succeeded',
    output: { count: 3 },
    logs: 'hello\n',
  });
});

test('a failed run is retried while attempts remain', async t => {
  const { service, queued, runs } = setup({
    automation: automationRow({ maxRetries: 1 }),
    run: {
      id: 'r9',
      attempt: 1,
      automationId: 'a1',
      target: 'mac',
      trigger: { type: 'cron' },
      input: null,
    },
  });
  await service.onJobFinished({
    workspaceId: 'ws',
    jobId: 'job-1',
    agentId: 'a1',
    deviceKey: 'mac',
    kind: 'automation',
    status: 'error',
    result: null,
    error: 'boom',
  });
  t.is(queued.length, 1);
  t.is(runs[0].attempt, 2);
});

test('retries wait 1, 5, then 15 minutes, and 15 from then on', async t => {
  const waited: number[] = [];
  for (const attempt of [1, 2, 3, 4, 5]) {
    const { service, queued } = setup({
      automation: automationRow({ maxRetries: 5 }),
      run: {
        id: 'r9',
        attempt,
        automationId: 'a1',
        target: 'mac',
        trigger: { type: 'cron' },
        input: null,
      },
    });
    const before = Date.now();
    await service.onJobFinished({
      workspaceId: 'ws',
      jobId: 'job-1',
      agentId: 'a1',
      deviceKey: 'mac',
      kind: 'automation',
      status: 'error',
      result: null,
      error: 'boom',
    });
    const runAfter: Date | undefined = queued[0][5];
    waited.push(
      runAfter ? Math.round((runAfter.getTime() - before) / 60_000) : 0
    );
  }
  t.deepEqual(waited, [1, 5, 15, 15, 15]);
});

test('a first attempt does not wait', async t => {
  const { service, queued } = setup();
  await service.start(automationRow(), { type: 'manual' });
  t.falsy(queued[0][5]);
});

const REQUIRES = [{ command: 'yt-dlp', install: 'brew install yt-dlp' }];

test('a shell automation with tools it needs is sent behind their check', async t => {
  const { service, queued } = setup();
  await service.start(automationRow({ runtime: 'shell', requires: REQUIRES }), {
    type: 'manual',
  });
  const code: string = queued[0][4].code;
  t.true(code.endsWith('return 1'));
  t.true(code.includes('command -v'));
  // One line in front, so the code's own line numbers stay as written.
  t.is(code.split('\n').length, 1);
});

test('tools are not checked where there is no sh to check them with', async t => {
  const { service, queued } = setup();
  await service.start(automationRow({ runtime: 'node', requires: REQUIRES }), {
    type: 'manual',
  });
  t.is(queued[0][4].code, 'return 1');
});

test('a check run sends the check alone and leaves lastRunAt', async t => {
  const { service, queued, runs, automationUpdates } = setup();
  await service.startToolsRun(
    automationRow({ runtime: 'shell', requires: REQUIRES }),
    'check',
    'u2',
    'mac'
  );
  t.deepEqual(runs[0].trigger, { type: 'check', by: 'u2' });
  t.false(queued[0][4].code.includes('return 1'));
  t.is(queued[0][4].timeoutSeconds, 60);
  t.deepEqual(automationUpdates, []);
});

test('an install run gets time to install', async t => {
  const { service, queued } = setup();
  await service.startToolsRun(
    automationRow({ runtime: 'shell', requires: REQUIRES }),
    'install',
    'u2'
  );
  t.true(queued[0][4].code.includes('r.install'));
  t.is(queued[0][4].timeoutSeconds, 30 * 60);
});

test('an update run sends the updates alone, with time to download', async t => {
  const { service, queued, runs, automationUpdates } = setup();
  await service.startToolsRun(
    automationRow({
      runtime: 'shell',
      requires: [{ command: 'yt-dlp', update: 'brew upgrade yt-dlp' }],
    }),
    'update',
    'u2',
    'mac'
  );
  t.deepEqual(runs[0].trigger, { type: 'update', by: 'u2' });
  t.true(queued[0][4].code.includes('r.update'));
  t.false(queued[0][4].code.includes('return 1'));
  t.is(queued[0][4].timeoutSeconds, 30 * 60);
  t.deepEqual(automationUpdates, []);
});

test('an update run is refused when no tool says how to update', async t => {
  const { service } = setup();
  await t.throwsAsync(
    service.startToolsRun(
      automationRow({ runtime: 'shell', requires: REQUIRES }),
      'update',
      'u2'
    ),
    { message: /has an update command/ }
  );
});

test('a tools run is refused with nothing to check', async t => {
  const { service } = setup();
  await t.throwsAsync(
    service.startToolsRun(automationRow({ runtime: 'shell' }), 'check', 'u2'),
    { message: /lists no tools/ }
  );
  await t.throwsAsync(
    service.startToolsRun(
      automationRow({ runtime: 'node', requires: REQUIRES }),
      'check',
      'u2'
    ),
    { message: /JavaScript with sh/ }
  );
});

test('a failed install is not retried as a run of the code', async t => {
  const { service, queued } = setup({
    automation: automationRow({ maxRetries: 2 }),
    run: {
      id: 'r9',
      attempt: 1,
      automationId: 'a1',
      target: 'mac',
      trigger: { type: 'install', by: 'u2' },
      input: null,
    },
  });
  await service.onJobFinished({
    workspaceId: 'ws',
    jobId: 'job-1',
    agentId: 'a1',
    deviceKey: 'mac',
    kind: 'automation',
    status: 'error',
    result: null,
    error: 'boom',
  });
  t.is(queued.length, 0);
});

test('an agent job finishing starts the automations listening for it', async t => {
  const { service, queued, runs } = setup({
    automation: automationRow({
      triggers: [
        { type: 'event', event: 'job.finished', filter: { agentId: 'ag' } },
      ],
    }),
  });
  const event = {
    workspaceId: 'ws',
    jobId: 'job-7',
    agentId: 'ag',
    deviceKey: 'mac',
    kind: 'agent',
    status: 'done',
    result: 'ok',
    error: null,
  };
  await service.onJobFinished(event);
  t.is(queued.length, 1);
  t.like(runs[0], { trigger: { type: 'event', event: 'job.finished' } });
  await service.onJobFinished({ ...event, agentId: 'other' });
  t.is(queued.length, 1);
});

test('doc.updated starts a run at most once a minute', async t => {
  const triggers = [
    { type: 'event', event: 'doc.updated', filter: { docId: 'd1' } },
  ];
  const recent = setup({
    automation: automationRow({
      triggers,
      lastRunAt: new Date(Date.now() - DOC_UPDATED_DEBOUNCE_MS / 2),
    }),
  });
  await recent.service.onDocUpdated({ workspaceId: 'ws', docId: 'd1' });
  t.is(recent.queued.length, 0);

  const idle = setup({ automation: automationRow({ triggers }) });
  await idle.service.onDocUpdated({ workspaceId: 'ws', docId: 'd2' });
  t.is(idle.queued.length, 0);
  await idle.service.onDocUpdated({ workspaceId: 'ws', docId: 'd1' });
  t.is(idle.queued.length, 1);
});

function callSetup(callerRun: any) {
  const models: any = {
    automation: {
      get: async (_: string, id: string) =>
        id === 'gone' ? null : automationRow({ id }),
      getRun: async () => callerRun,
    },
  };
  return new AutomationService(models, {} as any);
}

test('a call from a running automation starts a chain', async t => {
  const service = callSetup({ status: 'running', trigger: { type: 'cron' } });
  const trigger = await service.callTrigger(
    'ws',
    { automationId: 'a1', runId: 'r1' },
    'a2'
  );
  t.deepEqual(trigger, {
    type: 'call',
    callerAutomationId: 'a1',
    callerRunId: 'r1',
    chain: ['a1', 'a2'],
  });
});

test('a call down a chain carries the chain on', async t => {
  const service = callSetup({
    status: 'running',
    trigger: { type: 'call', chain: ['a1', 'a2'] },
  });
  const trigger = await service.callTrigger(
    'ws',
    { automationId: 'a2', runId: 'r2' },
    'a3'
  );
  t.deepEqual(trigger.chain, ['a1', 'a2', 'a3']);
});

test('a call that closes a cycle is refused', async t => {
  const service = callSetup({
    status: 'running',
    trigger: { type: 'call', chain: ['a1', 'a2'] },
  });
  await t.throwsAsync(
    service.callTrigger('ws', { automationId: 'a2', runId: 'r2' }, 'a1'),
    { message: /cycle/ }
  );
  const self = callSetup({ status: 'running', trigger: { type: 'manual' } });
  await t.throwsAsync(
    self.callTrigger('ws', { automationId: 'a1', runId: 'r1' }, 'a1'),
    { message: /cycle/ }
  );
});

test('a chain longer than the limit is refused', async t => {
  const chain = Array.from({ length: MAX_CALL_DEPTH }, (_, i) => `a${i}`);
  const service = callSetup({
    status: 'running',
    trigger: { type: 'call', chain },
  });
  await t.throwsAsync(
    service.callTrigger('ws', { automationId: 'a4', runId: 'r' }, 'z'),
    { message: /at most/ }
  );
});

test('a call from an ended or unknown run is refused', async t => {
  const ended = callSetup({ status: 'succeeded', trigger: { type: 'cron' } });
  await t.throwsAsync(
    ended.callTrigger('ws', { automationId: 'a1', runId: 'r1' }, 'a2'),
    { message: /already ended/ }
  );
  const other = callSetup({ status: 'running', trigger: { type: 'cron' } });
  await t.throwsAsync(
    other.callTrigger('ws', { automationId: 'gone', runId: 'r1' }, 'a2'),
    { message: /not found/ }
  );
});

test('job statuses map to run statuses', t => {
  t.is(runStatus('done', null), 'succeeded');
  t.is(runStatus('error', 'boom'), 'failed');
  t.is(runStatus('error', 'Timed out after 30s'), 'timed_out');
  t.is(runStatus('cancelled', null), 'cancelled');
});

test('output is JSON when it parses, text when it does not', t => {
  t.deepEqual(parseOutput('[1,2]'), [1, 2]);
  t.is(parseOutput('plain'), 'plain');
});
