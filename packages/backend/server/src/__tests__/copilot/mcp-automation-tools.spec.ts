import test from 'ava';

import { AutomationService } from '../../plugins/automations/service';
import { automationToolNames } from '../../plugins/copilot/mcp/automation-tools';
import { WorkspaceMcpProvider } from '../../plugins/copilot/mcp/provider';

const automation = (
  id: string,
  name: string,
  targets: string[],
  extra: Record<string, unknown> = {}
) => ({
  id,
  name,
  runtime: 'node',
  enabled: true,
  description: null as string | null,
  triggers: [] as { type: string }[],
  docId: null as string | null,
  lastRunAt: null,
  targets,
  ...extra,
});

const AUTOMATIONS = [
  automation('a-digest', 'Morning digest', ['cloud', 'mac'], {
    triggers: [{ type: 'cron' }, { type: 'manual' }],
    docId: 'doc-digest',
  }),
  automation('a-off', 'Old import', ['cloud'], { enabled: false }),
  automation('a-hook', 'Prestart check', ['mac'], {
    runtime: 'shell',
    triggers: [{ type: 'hook' }],
  }),
  automation('a-draft', 'Draft', []),
  automation('a-twin-1', 'Twin', ['cloud'], {
    description: 'Copies a note. input.docId is required.',
  }),
  automation('a-twin-2', 'twin!', ['cloud']),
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
 * The automations' own tools and automation_run_status of the MCP provider,
 * over an automation service that records what it is asked, found through
 * ModuleRef as the real one is.
 */
async function automationTools(
  opts: {
    manages?: boolean;
    run?: string;
    startedByAutomation?: string;
    service?: boolean;
    deleted?: string;
  } = {}
) {
  process.env.NOTESGRAPH_MCP_WRITE_TOOLS = 'true';
  const started: {
    id: string;
    trigger: Record<string, unknown>;
    input: unknown;
    target?: string;
  }[] = [];
  let reads = 0;
  const updates: { id: string; data: Record<string, unknown> }[] = [];
  const service = {
    start: async (
      one: { id: string; name: string },
      trigger: Record<string, unknown>,
      input: unknown,
      { target }: { target?: string }
    ) => {
      if (target === 'nowhere') {
        throw new Error(`"${one.name}" isn't deployed to nowhere`);
      }
      started.push({ id: one.id, trigger, input, target });
      return {
        ...RUN,
        automationId: one.id,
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
        id === opts.deleted
          ? null
          : (AUTOMATIONS.find(a => a.id === id) ?? null),
      update: async (id: string, data: Record<string, unknown>) => {
        updates.push({ id, data });
      },
      // The run as its runner left it: ended, whichever automation's it is.
      getRun: async (automationId: string, id: string) => {
        reads += 1;
        return id === RUN.id && AUTOMATIONS.some(a => a.id === automationId)
          ? { ...RUN, automationId }
          : null;
      },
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
  const find = (name: string) => server.tools.find(item => item.name === name);
  const tool = (name: string) => {
    const found = find(name);
    if (!found) throw new Error(`${name} is not offered`);
    return (args: Record<string, unknown>) =>
      found.execute(args, { signal: new AbortController().signal });
  };
  return {
    names: server.tools
      .map(item => item.name)
      .filter(name => name.startsWith('automation_')),
    find,
    tool,
    started,
    updates,
    reads: () => reads,
  };
}

const text = (result: { content: unknown[] }) =>
  (result.content[0] as { text?: string } | undefined)?.text ?? '';
const json = (result: { content: unknown[] }) => JSON.parse(text(result));

test('each automation an agent can run is a tool of its own; the rest are not offered', async t => {
  const { names, find } = await automationTools();

  t.deepEqual(names.sort(), [
    'automation_morning_digest',
    'automation_run_status',
    'automation_twin_atwin1',
    'automation_twin_atwin2',
  ]);

  const digest = find('automation_morning_digest');
  t.is(digest?.title, 'Run "Morning digest"');
  t.regex(digest?.description ?? '', /"Morning digest"/);
  t.regex(digest?.description ?? '', /note doc-digest describes it/);
  t.regex(digest?.description ?? '', /also runs by itself \(cron\)/);
  t.regex(digest?.description ?? '', /runs on cloud unless you name another/);
  t.deepEqual((digest?.inputSchema as any)?.properties.target.enum, [
    'cloud',
    'mac',
  ]);
});

test('no automation tools without the right to run them, or without automations on the server', async t => {
  for (const opts of [{ manages: false }, { service: false }]) {
    const { names } = await automationTools(opts);
    t.deepEqual(names, ['automation_run_status']);
  }
});

test("an automation's tool starts it with the input, as an agent's run, and answers with how it ended", async t => {
  const { tool, started, reads } = await automationTools({ run: 'job-agent' });

  const result = await tool('automation_morning_digest')({
    input: { text: 'ship it' },
    target: 'mac',
  });

  t.falsy(result.isError);
  t.like(json(result), {
    automationId: 'a-digest',
    runId: 'run-1',
    status: 'succeeded',
    ended: true,
    output: { sent: 3 },
  });
  t.deepEqual(started, [
    {
      id: 'a-digest',
      trigger: { type: 'agent', by: 'user', jobId: 'job-agent' },
      input: { text: 'ship it' },
      target: 'mac',
    },
  ]);
  t.is(reads(), 1);
});

test('wait: false starts it and answers at once, with the run to follow', async t => {
  const { tool, started, reads } = await automationTools();

  const result = await tool('automation_twin_atwin2')({ wait: false });

  t.like(json(result), {
    automationId: 'a-twin-2',
    runId: 'run-1',
    status: 'queued',
    ended: false,
  });
  t.deepEqual(started, [
    {
      id: 'a-twin-2',
      trigger: { type: 'agent', by: 'user' },
      input: null,
      target: undefined,
    },
  ]);
  t.is(reads(), 0);
});

test("an automation's tool refuses a loop, a deleted automation and what the service refuses", async t => {
  const refused = async (
    opts: Parameters<typeof automationTools>[0],
    args: Record<string, unknown>
  ) => {
    const { tool, started } = await automationTools(opts);
    const result = await tool('automation_morning_digest')(args);
    t.true(result.isError);
    t.deepEqual(started, []);
    return text(result);
  };

  // The automation that started this agent run: a loop.
  t.regex(
    await refused({ run: 'job-agent', startedByAutomation: 'a-digest' }, {}),
    /started this run/
  );
  t.regex(await refused({ deleted: 'a-digest' }, {}), /no longer exists/);
  t.regex(
    await refused({}, { target: 'nowhere' }),
    /isn't deployed to nowhere/
  );
});

test('a run another automation started may still run a different one', async t => {
  const { tool, started } = await automationTools({
    run: 'job-agent',
    startedByAutomation: 'a-twin-1',
  });

  const result = await tool('automation_morning_digest')({});

  t.falsy(result.isError);
  t.is(started.length, 1);
});

test('automation_run_status gives the result and the end of the log', async t => {
  const { tool } = await automationTools();
  const status = tool('automation_run_status');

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
  const other = await status({ automationId: 'nope', runId: 'run-1' });
  t.true(other.isError);
});

test('tool names: lower case with underscores, and the id where names collide or are empty', t => {
  const names = (list: [string, string][]) => [
    ...automationToolNames(list.map(([id, name]) => ({ id, name }))).keys(),
  ];

  t.deepEqual(names([['1', 'Send the  Weekly-Digest!']]), [
    'automation_send_the_weekly_digest',
  ]);
  t.deepEqual(
    names([
      ['abc-123', 'Deploy'],
      ['def-456', 'deploy'],
      ['ghi-789', '日本'],
    ]),
    [
      'automation_deploy_abc123',
      'automation_deploy_def456',
      'automation_ghi789',
    ]
  );
  const long = names([['1', 'x'.repeat(90)]])[0];
  t.is(long.length, 'automation_'.length + 40);
});

test("a tool's description is the automation's own, when it has one", async t => {
  const { find } = await automationTools();

  t.regex(
    find('automation_twin_atwin1')?.description ?? '',
    /^Run the workspace automation "Twin"\. Copies a note\. input\.docId is required\. /
  );
  t.regex(
    find('automation_morning_digest')?.description ?? '',
    /saved code a person set up/
  );
});

test('set_automation_description fills in a missing description, as one capped paragraph', async t => {
  const { tool, updates } = await automationTools();

  const result = await tool('set_automation_description')({
    automationId: 'a-digest',
    description: '  Sends the\n digest.  ' + 'x'.repeat(900),
  });

  t.falsy(result.isError);
  t.true(json(result).saved);
  t.is(updates.length, 1);
  t.is(updates[0].id, 'a-digest');
  const saved = String(updates[0].data.description);
  t.true(saved.startsWith('Sends the digest. x'));
  t.is(saved.length, 600);
});

test('set_automation_description keeps a description already there, unless told to replace it', async t => {
  const { tool, updates } = await automationTools();
  const set = tool('set_automation_description');

  const kept = json(
    await set({ automationId: 'a-twin-1', description: 'Something else.' })
  );
  t.false(kept.saved);
  t.is(kept.description, 'Copies a note. input.docId is required.');
  t.deepEqual(updates, []);

  const replaced = json(
    await set({
      automationId: 'a-twin-1',
      description: 'Something else.',
      replace: true,
    })
  );
  t.true(replaced.saved);
  t.deepEqual(updates, [
    { id: 'a-twin-1', data: { description: 'Something else.' } },
  ]);
});

test('set_automation_description refuses an unknown automation, and a user who may not change them', async t => {
  const unknown = await (
    await automationTools()
  ).tool('set_automation_description')({
    automationId: 'nope',
    description: 'x',
  });
  t.true(unknown.isError);

  const { tool, updates } = await automationTools({ manages: false });
  const refused = await tool('set_automation_description')({
    automationId: 'a-digest',
    description: 'x',
  });
  t.true(refused.isError);
  t.deepEqual(updates, []);
});
