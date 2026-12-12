import test from 'ava';

import { AutomationService } from '../../plugins/automations/service';
import { WorkspaceMcpProvider } from '../../plugins/copilot/mcp/provider';

const AUTOMATIONS = [
  {
    id: 'a-digest',
    name: 'Morning digest',
    runtime: 'node',
    enabled: true,
    triggers: [{ type: 'cron' }, { type: 'manual' }],
    docId: 'doc-digest',
    lastRunAt: null,
    targets: ['cloud', 'mac'],
  },
  {
    id: 'a-off',
    name: 'Old import',
    runtime: 'node',
    enabled: false,
    triggers: [],
    docId: null,
    lastRunAt: null,
    targets: ['cloud'],
  },
  {
    id: 'a-hook',
    name: 'Prestart check',
    runtime: 'shell',
    enabled: true,
    triggers: [{ type: 'hook' }],
    docId: null,
    lastRunAt: null,
    targets: ['mac'],
  },
  {
    id: 'a-draft',
    name: 'Draft',
    runtime: 'node',
    enabled: true,
    triggers: [],
    docId: null,
    lastRunAt: null,
    targets: [],
  },
  {
    id: 'a-twin-1',
    name: 'Twin',
    runtime: 'node',
    enabled: true,
    triggers: [],
    docId: null,
    lastRunAt: null,
    targets: ['cloud'],
  },
  {
    id: 'a-twin-2',
    name: 'twin',
    runtime: 'node',
    enabled: true,
    triggers: [],
    docId: null,
    lastRunAt: null,
    targets: ['cloud'],
  },
];

const RUN = {
  id: 'run-1',
  automationId: 'a-digest',
  target: 'cloud',
  status: 'succeeded',
  output: { sent: 3 },
  error: null,
  logs: 'x'.repeat(2000) + 'the end',
  jobId: 'job-9',
  createdAt: new Date('2026-12-11T10:00:00Z'),
  startedAt: new Date('2026-12-11T10:00:01Z'),
  finishedAt: new Date('2026-12-11T10:00:05Z'),
};

/**
 * list_automations, run_automation and automation_run_status of the MCP
 * provider, over an automation service that records what it is asked, found
 * through ModuleRef as the real one is.
 */
async function automationTools(
  opts: {
    manages?: boolean;
    run?: string;
    startedByAutomation?: string;
    service?: boolean;
  } = {}
) {
  process.env.NOTESGRAPH_MCP_WRITE_TOOLS = 'true';
  const started: {
    id: string;
    trigger: Record<string, unknown>;
    input: unknown;
    target?: string;
  }[] = [];
  const service = {
    start: async (
      automation: { id: string; name: string },
      trigger: Record<string, unknown>,
      input: unknown,
      { target }: { target?: string }
    ) => {
      if (target === 'nowhere') {
        throw new Error(`"${automation.name}" isn't deployed to nowhere`);
      }
      started.push({ id: automation.id, trigger, input, target });
      return {
        ...RUN,
        automationId: automation.id,
        status: 'queued',
        target: target ?? 'cloud',
        output: null,
        logs: '',
        startedAt: null,
        finishedAt: null,
      };
    },
  };
  const moduleRef = {
    get: (token: unknown) => {
      if (token !== AutomationService || opts.service === false) {
        throw new Error('unknown provider');
      }
      return service;
    },
  };
  const ac = {
    user: () => ({
      workspace: () => ({
        assert: async () => {},
        can: async () => opts.manages ?? true,
      }),
    }),
  };
  const models = {
    automation: {
      list: async () => AUTOMATIONS,
      listDeployments: async (id: string) =>
        (AUTOMATIONS.find(a => a.id === id)?.targets ?? []).map(target => ({
          target,
        })),
      get: async (_ws: string, id: string) =>
        AUTOMATIONS.find(a => a.id === id) ?? null,
      getRun: async (automationId: string, id: string) =>
        automationId === RUN.automationId && id === RUN.id ? RUN : null,
    },
    registryJob: {
      get: async (_ws: string, id: string) =>
        id === 'job-agent'
          ? { id, startedByAutomation: opts.startedByAutomation ?? null }
          : null,
    },
  };
  const provider = new WorkspaceMcpProvider(
    ac as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    models as any,
    undefined,
    moduleRef as any
  );
  const server = await provider.for('user', 'ws', { run: opts.run });
  const tool = (name: string) => {
    const found = server.tools.find(item => item.name === name);
    if (!found) throw new Error(`${name} is not offered`);
    return (args: Record<string, unknown>) =>
      found.execute(args, { signal: new AbortController().signal });
  };
  return {
    list: tool('list_automations'),
    run: tool('run_automation'),
    status: tool('automation_run_status'),
    started,
  };
}

const text = (result: { content: unknown[] }) =>
  (result.content[0] as { text?: string } | undefined)?.text ?? '';
const json = (result: { content: unknown[] }) => JSON.parse(text(result));

test('list_automations says which automations an agent can run, and why not the rest', async t => {
  const { list } = await automationTools();

  const { automations } = json(await list({}));

  t.deepEqual(
    automations.map((a: any) => [a.name, a.runnable, a.notRunnable ?? null]),
    [
      ['Morning digest', true, null],
      ['Old import', false, 'it is turned off'],
      ['Prestart check', false, 'it only runs as a hook or on an event'],
      ['Draft', false, "it isn't deployed anywhere"],
      ['Twin', true, null],
      ['twin', true, null],
    ]
  );
  t.like(automations[0], {
    id: 'a-digest',
    runtime: 'node',
    triggers: ['cron', 'manual'],
    targets: ['cloud', 'mac'],
    docId: 'doc-digest',
  });
});

test('run_automation starts it by name, with the input, as an agent run', async t => {
  const { run, started } = await automationTools({ run: 'job-agent' });

  const result = await run({
    automation: 'morning digest',
    input: { text: 'ship it' },
    target: 'mac',
  });

  t.falsy(result.isError);
  t.like(json(result), {
    automationId: 'a-digest',
    runId: 'run-1',
    status: 'queued',
    ended: false,
    target: 'mac',
  });
  t.deepEqual(started, [
    {
      id: 'a-digest',
      trigger: { type: 'agent', by: 'user', jobId: 'job-agent' },
      input: { text: 'ship it' },
      target: 'mac',
    },
  ]);
});

test('run_automation takes an id, and needs no input, target or calling run', async t => {
  const { run, started } = await automationTools();

  const result = await run({ automation: 'a-twin-2' });

  t.falsy(result.isError);
  t.deepEqual(started, [
    {
      id: 'a-twin-2',
      trigger: { type: 'agent', by: 'user' },
      input: null,
      target: undefined,
    },
  ]);
});

test('run_automation refuses what it cannot or should not run, and starts nothing', async t => {
  const refused = async (
    opts: Parameters<typeof automationTools>[0],
    args: Record<string, unknown>
  ) => {
    const { run, started } = await automationTools(opts);
    const result = await run(args);
    t.true(result.isError);
    t.deepEqual(started, []);
    return text(result);
  };

  t.regex(await refused({}, { automation: 'Nope' }), /No automation "Nope"/);
  t.regex(
    await refused({}, { automation: 'Twin' }),
    /2 automations are named "Twin".*a-twin-1, a-twin-2/
  );
  t.regex(await refused({}, { automation: 'Old import' }), /turned off/);
  t.regex(await refused({}, { automation: 'Prestart check' }), /hook/);
  t.regex(await refused({}, { automation: 'Draft' }), /isn't deployed/);
  t.regex(
    await refused({ manages: false }, { automation: 'Morning digest' }),
    /Can't run automations/
  );
  t.regex(
    await refused({ service: false }, { automation: 'Morning digest' }),
    /not available/
  );
  // The automation that started this agent run: a loop.
  t.regex(
    await refused(
      { run: 'job-agent', startedByAutomation: 'a-digest' },
      { automation: 'Morning digest' }
    ),
    /started this run/
  );
  // What the service refuses comes back as the tool's error.
  t.regex(
    await refused({}, { automation: 'Morning digest', target: 'nowhere' }),
    /isn't deployed to nowhere/
  );
});

test('a run another automation started may still run a different one', async t => {
  const { run, started } = await automationTools({
    run: 'job-agent',
    startedByAutomation: 'a-twin-1',
  });

  const result = await run({ automation: 'Morning digest' });

  t.falsy(result.isError);
  t.is(started.length, 1);
});

test('automation_run_status gives the result and the end of the log', async t => {
  const { status } = await automationTools();

  const answer = json(
    await status({ automationId: 'a-digest', runId: 'run-1' })
  );

  t.like(answer, {
    status: 'succeeded',
    ended: true,
    output: { sent: 3 },
    error: null,
    finishedAt: '2026-12-11T10:00:05.000Z',
  });
  t.is(answer.logTail.length, 1500);
  t.true(answer.logTail.endsWith('the end'));

  const missing = await status({ automationId: 'a-digest', runId: 'nope' });
  t.true(missing.isError);
  const other = await status({ automationId: 'a-off', runId: 'run-1' });
  t.true(other.isError);
});
