import test from 'ava';

import { agentInstructions, MAX_FAILURES, MonitorService } from '../service';

/**
 * Recording a reading, failing, and picking up a device job's result,
 * against stub models and writers.
 */

const monitorRow = (over: Record<string, unknown> = {}): any => ({
  id: 'm1',
  workspaceId: 'ws',
  createdBy: 'u1',
  name: 'EUR',
  docId: 'doc',
  blockId: 'blk',
  kind: 'check',
  source: 'url',
  deviceKey: null,
  spec: { url: 'https://example.com', extract: { type: 'number' } },
  intervalMinutes: 5,
  condition: { type: 'change' },
  alerts: { inApp: true },
  enabled: true,
  nextRunAt: new Date(),
  lastRunAt: null,
  lastValue: null,
  lastError: null,
  failureCount: 0,
  pendingJobId: null,
  reportedValue: null,
  ...over,
});

function setup(
  options: { canWrite?: boolean; canManage?: boolean; monitor?: any } = {}
) {
  const writes: any[] = [];
  const readings: any[] = [];
  const updates: any[] = [];
  const alerts: any[] = [];
  const pushes: any[] = [];
  const queued: any[] = [];
  const models: any = {
    monitor: {
      get: async () => options.monitor ?? null,
      findByPendingJob: async () => options.monitor ?? null,
      update: async (id: string, data: any) => updates.push({ id, ...data }),
      addReading: async (id: string, reading: any) =>
        readings.push({ id, ...reading }),
    },
    doc: { getMeta: async () => ({ title: 'Rates' }) },
  };
  const writer: any = {
    updateBlock: async (...args: any[]) => writes.push(args),
  };
  const notifications: any = {
    createMonitorAlert: async (input: any, opts: any) =>
      alerts.push({ input, opts }),
  };
  const ac: any = {
    user: () => ({
      workspace: () => ({
        can: async (action: string) =>
          action === 'Workspace.Settings.Update' && (options.canManage ?? true),
        doc: () => ({ can: async () => options.canWrite ?? true }),
      }),
    }),
  };
  const jobs: any = {
    enqueue: async (...args: any[]) => {
      queued.push(args);
      return { id: 'job-1' };
    },
  };
  const queue: any = { add: async () => {} };
  const push: any = {
    monitorAlert: async (...args: any[]) => pushes.push(args),
  };
  const started: any[] = [];
  const automations: any = {
    getOwned: async (workspaceId: string, id: string) => {
      if (id !== 'auto-1') throw new Error('No such automation');
      return { id, workspaceId, name: 'Title untitled notes nightly' };
    },
    start: async (automation: any, trigger: any) => {
      started.push({ automation, trigger });
      return { id: 'run-1', jobId: 'job-auto' };
    },
  };
  const service = new MonitorService(
    models,
    writer,
    notifications,
    ac,
    jobs,
    queue,
    push,
    undefined,
    automations
  );
  return {
    service,
    writes,
    readings,
    updates,
    alerts,
    pushes,
    queued,
    started,
  };
}

test('a first reading is written to the block and kept, without alerting', async t => {
  const { service, writes, readings, updates, alerts } = setup();
  await service.record(monitorRow(), '0.92');
  t.is(writes.length, 1);
  const [ws, doc, block, line, editor, editorId] = writes[0];
  t.deepEqual(
    [ws, doc, block, editor, editorId],
    ['ws', 'doc', 'blk', 'Monitor: EUR', 'u1']
  );
  t.true(line.startsWith('EUR: 0.92 · checked '));
  t.deepEqual(readings[0], {
    id: 'm1',
    value: '0.92',
    changed: false,
    alerted: false,
  });
  t.is(updates.at(-1).lastValue, '0.92');
  t.is(alerts.length, 0);
});

test('a changed value alerts by the channels the monitor asks for', async t => {
  const { service, alerts, pushes, readings } = setup();
  await service.record(
    monitorRow({
      lastValue: '0.91',
      alerts: { inApp: true, push: true, email: true },
    }),
    '0.92'
  );
  t.is(alerts.length, 1);
  t.true(alerts[0].opts.email);
  t.like(alerts[0].input.body, {
    monitorId: 'm1',
    value: '0.92',
    previous: '0.91',
    reason: 'changed',
    doc: { id: 'doc', blockId: 'blk', title: 'Rates' },
  });
  t.is(pushes.length, 1);
  t.true(readings[0].alerted);
});

test('a monitor set to alert nowhere only updates the block', async t => {
  const { service, alerts, pushes } = setup();
  await service.record(monitorRow({ lastValue: '1', alerts: {} }), '2');
  t.is(alerts.length + pushes.length, 0);
});

test('losing edit access to the note fails the run instead of writing', async t => {
  const { service, writes } = setup({ canWrite: false });
  await t.throwsAsync(service.record(monitorRow(), '1'), {
    message: /edit access/,
  });
  t.is(writes.length, 0);
});

test(`a url monitor pauses itself after ${MAX_FAILURES} failures in a row`, async t => {
  const monitor = monitorRow({
    failureCount: MAX_FAILURES - 1,
    spec: { url: 'not a url' },
    alerts: {},
  });
  const { service, updates, alerts } = setup({ monitor });
  await service.run({ monitorId: 'm1' });
  const last = updates.at(-1);
  t.is(last.enabled, false);
  t.is(last.failureCount, MAX_FAILURES);
  t.regex(last.lastError, /http/);
  // Paused monitors always say so in the bell, even with alerts off.
  t.is(alerts.length, 1);
  t.regex(alerts[0].input.body.reason, /paused/);
});

test('a command check queues a device job and waits for it', async t => {
  const monitor = monitorRow({
    source: 'command',
    deviceKey: 'mac',
    spec: { command: 'echo 42', extract: { type: 'number' } },
  });
  const { service, queued, updates } = setup({ monitor });
  await service.run({ monitorId: 'm1' });
  const [ws, user, device, body] = queued[0];
  t.deepEqual([ws, user, device], ['ws', 'u1', 'mac']);
  t.like(body, {
    model: 'command',
    instructions: 'echo 42',
    docId: 'doc',
    blockId: 'blk',
  });
  t.is(updates.at(-1).pendingJobId, 'job-1');
});

test('the device job’s output becomes the reading', async t => {
  const monitor = monitorRow({
    source: 'command',
    deviceKey: 'mac',
    pendingJobId: 'job-1',
    spec: { command: 'echo 42', extract: { type: 'number' } },
  });
  const { service, writes, updates } = setup({ monitor });
  await service.onJobFinished({
    workspaceId: 'ws',
    jobId: 'job-1',
    agentId: 'monitor',
    deviceKey: 'mac',
    kind: 'agent',
    status: 'done',
    result: 'count 42\n',
    error: null,
  });
  t.is(updates[0].pendingJobId, null);
  t.true(writes[0][3].startsWith('EUR: 42'));
});

const agentDone = (result: string) => ({
  workspaceId: 'ws',
  jobId: 'job-1',
  agentId: 'monitor',
  deviceKey: 'mac',
  kind: 'agent',
  status: 'done' as const,
  result,
  error: null,
});

test('an agent run’s reported number is the reading, not its prose', async t => {
  const monitor = monitorRow({
    kind: 'agent',
    source: null,
    deviceKey: 'mac',
    pendingJobId: 'job-1',
    reportedValue: '1899',
    lastValue: '2049',
    condition: { type: 'below', value: 2000 },
  });
  const { service, writes, readings, updates, alerts } = setup({ monitor });
  await service.onJobFinished(agentDone('RTX 5090 at $1,899 (2 left)'));
  t.like(updates[0], { pendingJobId: null, reportedValue: null });
  t.is(writes.length, 0);
  t.is(readings[0].value, '1899');
  t.true(readings[0].alerted);
  t.regex(alerts[0].input.body.reason, /below 2000/);
});

test('an above/below agent run that reported no number fails', async t => {
  const monitor = monitorRow({
    kind: 'agent',
    source: null,
    deviceKey: 'mac',
    pendingJobId: 'job-1',
    condition: { type: 'above', value: 100 },
  });
  const { service, readings } = setup({ monitor });
  await service.onJobFinished(agentDone('About 120 open issues'));
  t.is(readings[0].value, null);
  t.regex(readings[0].error, /report_monitor_value/);
});

test('a new agent run forgets the last run’s reported number', async t => {
  const monitor = monitorRow({
    kind: 'agent',
    source: null,
    deviceKey: 'mac',
    reportedValue: '7',
    spec: { instructions: 'Count open issues.' },
  });
  const { service, updates } = setup({ monitor });
  await service.run({ monitorId: 'm1' });
  t.like(updates.at(-1), { pendingJobId: 'job-1', reportedValue: null });
});

test('an agent run’s summary is the reading; the agent wrote the block itself', async t => {
  const monitor = monitorRow({
    kind: 'agent',
    source: null,
    deviceKey: 'mac',
    pendingJobId: 'job-1',
  });
  const { service, writes, readings } = setup({ monitor });
  await service.onJobFinished({
    workspaceId: 'ws',
    jobId: 'job-1',
    agentId: 'monitor',
    deviceKey: 'mac',
    kind: 'agent',
    status: 'done',
    result: 'RTX 5090 at $1,899 (Micro Center)',
    error: null,
  });
  t.is(writes.length, 0);
  t.is(readings[0].value, 'RTX 5090 at $1,899 (Micro Center)');
});

test('a research monitor queues a research job on its device', async t => {
  const monitor = monitorRow({
    kind: 'agent',
    source: null,
    deviceKey: 'cloud',
    spec: {
      instructions: 'Track new papers on diffusion policies.',
      model: 'research',
      tools: [],
    },
  });
  const { service, queued } = setup({ monitor });
  await service.run({ monitorId: 'm1' });
  const [, , device, body] = queued[0];
  t.is(device, 'cloud');
  t.like(body, { model: 'research', tools: [], agentName: 'EUR' });
  t.true(body.instructions.startsWith('Track new papers'));
});

test('a run elsewhere fails once its maker may not start one', async t => {
  const monitors = [
    monitorRow({
      source: 'command',
      deviceKey: 'mac',
      spec: { command: 'echo 42' },
    }),
    monitorRow({
      kind: 'agent',
      source: null,
      deviceKey: 'mac',
      spec: { instructions: 'Find RTX 5090 deals.' },
    }),
    automationMonitor(),
  ];
  for (const monitor of monitors) {
    const { service, queued, started, updates } = setup({
      monitor,
      canManage: false,
    });
    await service.run({ monitorId: 'm1' });
    t.is(queued.length + started.length, 0);
    t.regex(
      String(updates.at(-1).lastError),
      /change this workspace's settings/
    );
    t.is(updates.at(-1).failureCount, 1);
  }
});

test('an agent monitor with no model runs as Claude Code', async t => {
  const monitor = monitorRow({
    kind: 'agent',
    source: null,
    deviceKey: 'mac',
    spec: { instructions: 'Find RTX 5090 deals.' },
  });
  const { service, queued } = setup({ monitor });
  await service.run({ monitorId: 'm1' });
  t.is(queued[0][3].model, 'claude-code');
  // No skills chosen: the job keeps the model's defaults.
  t.is(queued[0][3].skills, undefined);
});

test('an agent monitor runs with only the skills assigned to it', async t => {
  const monitor = monitorRow({
    kind: 'agent',
    source: null,
    deviceKey: 'mac',
    spec: {
      instructions: 'Find RTX 5090 deals.',
      skills: ['note:verify-doc', 'omniseek-investigate', 7, ''],
    },
  });
  const { service, queued } = setup({ monitor });
  await service.run({ monitorId: 'm1' });
  const body = queued[0][3];
  t.deepEqual(body.skills, ['note:verify-doc', 'omniseek-investigate']);
});

test('an agent is told which block to keep current', t => {
  const text = agentInstructions(
    {
      id: 'm1',
      name: 'GPU deals',
      docId: 'doc',
      blockId: 'blk',
      condition: { type: 'change' },
    },
    { instructions: 'Find RTX 5090 deals under $2,000.' }
  );
  t.true(text.startsWith('Find RTX 5090 deals'));
  t.regex(text, /block blk in doc doc/);
  t.regex(text, /update_block/);
  t.regex(text, /If what you watch is a single number.*report_monitor_value/s);
});

test('an above/below agent is told it must report its number', t => {
  const text = agentInstructions(
    {
      id: 'm1',
      name: 'GPU deals',
      docId: 'doc',
      blockId: 'blk',
      condition: { type: 'below', value: 2000 },
    },
    { instructions: 'Find the lowest RTX 5090 price.' }
  );
  t.regex(text, /goes below 2000, so you must report/);
  t.regex(text, /report_monitor_value tool \(monitorId m1\)/);
});

test('validate refuses a check that runs too often or has no URL', t => {
  const { service } = setup();
  t.throws(() =>
    service.validate({
      kind: 'check',
      source: 'url',
      spec: { url: 'https://x' },
      intervalMinutes: 1,
    })
  );
  t.throws(() =>
    service.validate({
      kind: 'check',
      source: 'url',
      spec: {},
      intervalMinutes: 10,
    })
  );
  t.throws(() =>
    service.validate({
      kind: 'agent',
      spec: { instructions: 'x' },
      deviceKey: 'mac',
      intervalMinutes: 30,
    })
  );
  t.notThrows(() =>
    service.validate({
      kind: 'agent',
      spec: { instructions: 'x' },
      deviceKey: 'mac',
      intervalMinutes: 60,
    })
  );
});

const automationMonitor = (over: Record<string, unknown> = {}) =>
  monitorRow({
    name: 'Untitled notes',
    source: 'automation',
    intervalMinutes: 1440,
    spec: {
      automationId: 'auto-1',
      extract: { type: 'jsonpath', pattern: 'summary' },
    },
    ...over,
  });

test('an automation check starts the automation as its creator and waits on its job', async t => {
  const monitor = automationMonitor();
  const { service, started, queued, updates } = setup({ monitor });
  await service.run({ monitorId: 'm1' });
  t.is(queued.length, 0, 'no device job of its own');
  t.is(started[0].automation.id, 'auto-1');
  t.deepEqual(started[0].trigger, { type: 'manual', by: 'u1' });
  t.is(updates.at(-1).pendingJobId, 'job-auto');
});

test('the automation run’s summary becomes the reading', async t => {
  const monitor = automationMonitor({ pendingJobId: 'job-auto' });
  const { service, writes } = setup({ monitor });
  await service.onJobFinished({
    workspaceId: 'ws',
    jobId: 'job-auto',
    agentId: 'automation',
    deviceKey: 'cloud',
    kind: 'automation',
    status: 'done',
    result: JSON.stringify({
      summary: '1 titled, 17 empty of 18 untitled',
      titled: [{ docId: 'a', title: 'x' }],
    }),
    error: null,
  } as any);
  t.true(
    writes[0][3].startsWith('Untitled notes: 1 titled, 17 empty of 18 untitled')
  );
});

test('an automation check whose automation is gone fails the run', async t => {
  const monitor = automationMonitor({
    spec: { automationId: 'gone', extract: { type: 'text' } },
  });
  const { service, updates } = setup({ monitor });
  await service.run({ monitorId: 'm1' });
  t.regex(String(updates.at(-1).lastError), /No such automation/);
});

test('validate wants an automation for an automation check', t => {
  const { service } = setup();
  const base = { kind: 'check', source: 'automation', intervalMinutes: 1440 };
  t.notThrows(() =>
    service.validate({ ...base, spec: { automationId: 'auto-1' } })
  );
  t.throws(() => service.validate({ ...base, spec: {} }), {
    message: /needs an automation/,
  });
});
