import test from 'ava';

import { WorkspaceMcpProvider } from '../../plugins/copilot/mcp/provider';
import { RegistryJobService } from '../../plugins/registry/jobs';

/**
 * start_agent_run and agent_run_status of the MCP provider, over a job
 * service that records what it is asked, found through ModuleRef as the
 * real one is.
 */
async function subtaskTools(
  opts: {
    editable?: boolean;
    indexed?: string;
    shared?: boolean;
    /** The run its runner names, as the X-NotesGraph-Run header does. */
    run?: string;
  } = {}
) {
  process.env.NOTESGRAPH_MCP_WRITE_TOOLS = 'true';
  const enqueued: {
    device: string;
    body: Record<string, unknown>;
    origin?: {
      parentJobId?: string | null;
      limitChain?: boolean;
      output?: unknown;
    };
  }[] = [];
  const jobs = {
    enqueue: async (
      _ws: string,
      _user: string,
      device: string,
      body: Record<string, unknown>,
      origin?: { parentJobId?: string | null }
    ) => {
      enqueued.push({ device, body, origin });
      return {
        id: 'job-sub',
        status: 'queued',
        deviceKey: device,
        runAfter: null,
        title: body.title,
        shared: opts.shared,
      };
    },
    get: async (_ws: string, id: string) =>
      id === 'job-sub'
        ? {
            id,
            title: 'CLOUD-150 Lift the sheet',
            deviceKey: 'cloud',
            status: 'done',
            runAfter: null,
            createdAt: 1_795_000_000,
            finishedAt: 1_795_000_600,
            result: 'Opened #452.',
            error: null,
            questions: [],
            log: 'done',
            logFrom: 0,
            logEnd: 4,
          }
        : id === 'job-live'
          ? { id, status: 'running' }
          : null,
    quietLimits: async () => ({
      code: 20 * 60_000,
      research: 12 * 60_000,
      automation: 10 * 60_000,
      agent: 30 * 60_000,
    }),
    catchUp: async (_ws: string, id: string) =>
      id === 'job-parent'
        ? {
            catchUp: { waiting: [], threads: [], next: 'Read the results.' },
            text: 'Waiting on you: nothing.',
          }
        : null,
  };
  const moduleRef = {
    get: (token: unknown) => {
      if (token !== RegistryJobService) throw new Error('unknown provider');
      return jobs;
    },
  };
  const ac = {
    user: () => ({
      workspace: () => ({
        assert: async () => {},
        doc: () => ({ can: async () => opts.editable ?? true }),
      }),
    }),
  };
  const reader = {
    getDocContent: async () => ({ title: '2026-11-26' }),
  };
  const indexer = {
    search: async () => ({
      nodes: opts.indexed ? [{ fields: { content: opts.indexed } }] : [],
    }),
  };
  const models = {
    registryJob: {
      get: async (_ws: string, id: string) =>
        id === 'job-caller' ? { id, kind: 'agent', access: 'full' } : null,
    },
  };
  const provider = new WorkspaceMcpProvider(
    ac as any,
    reader as any,
    {} as any,
    {} as any,
    indexer as any,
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
    start: tool('start_agent_run'),
    status: tool('agent_run_status'),
    catchUp: tool('catch_up'),
    describe: (name: string) =>
      String(server.tools.find(item => item.name === name)?.description),
    enqueued,
  };
}

const text = (result: { content: { text?: string }[] }) =>
  JSON.parse(result.content[0].text ?? '{}');

test('start_agent_run queues a wf task on the block, on the cloud runner', async t => {
  const { start, enqueued } = await subtaskTools({
    indexed: 'CLOUD-150 Lift the sheet #repo:notes-graph',
  });

  const result = await start({
    docId: 'journal',
    blockId: 'todo-1',
    parentJobId: 'job-parent',
    agent: 'Claude Code',
  });

  t.falsy(result.isError);
  t.like(text(result as any), {
    jobId: 'job-sub',
    status: 'queued',
    device: 'cloud',
  });
  t.is(enqueued.length, 1);
  t.is(enqueued[0].device, 'cloud');
  t.like(enqueued[0].body, {
    model: 'workflow',
    docId: 'journal',
    blockId: 'todo-1',
    title: 'CLOUD-150 Lift the sheet #repo:notes-graph',
  });
  t.regex(String(enqueued[0].body.context), /^Note: 2026-11-26\n/);
  t.regex(String(enqueued[0].body.context), /\(run job-parent\)/);
  // Kept on the job too, so a catch-up of the starter lists it.
  t.is(enqueued[0].origin?.parentJobId, 'job-parent');
});

test('the run its runner names is the starter, whatever parentJobId says', async t => {
  const ask = { docId: 'journal', blockId: 'todo-1', task: 'Ship it' };
  const named = await subtaskTools({ run: 'job-caller' });
  await named.start(ask);
  await named.start({ ...ask, parentJobId: 'job-other' });
  for (const { origin, body } of named.enqueued) {
    t.like(origin, { parentJobId: 'job-caller', limitChain: true });
    t.regex(String(body.context), /\(run job-caller\)/);
  }

  // A header that names no run of this workspace says nothing.
  const unknown = await subtaskTools({ run: 'job-elsewhere' });
  await unknown.start({ ...ask, parentJobId: 'job-parent' });
  await unknown.start(ask);
  t.deepEqual(
    unknown.enqueued.map(({ origin }) => origin?.parentJobId),
    ['job-parent', null]
  );
});

test('start_agent_run says when it gives back a run already going', async t => {
  const ask = { docId: 'journal', blockId: 'todo-1', task: 'Ship it' };
  const joined = await subtaskTools({ shared: true });
  t.true(text((await joined.start(ask)) as any).shared);
  const fresh = await subtaskTools();
  t.false('shared' in text((await fresh.start(ask)) as any));
});

test('catch_up answers what a run and the runs it started come to', async t => {
  const { catchUp, describe } = await subtaskTools();
  const answer = text((await catchUp({ jobId: 'job-parent' })) as any);
  t.is(answer.text, 'Waiting on you: nothing.');
  t.is(answer.catchUp.next, 'Read the results.');
  t.true((await catchUp({ jobId: 'nope' })).isError);
  t.regex(
    describe('catch_up').replace(/\s+/g, ' '),
    /done, waiting on you, blocked, running, dropped/
  );
});

test('start_agent_run takes the kind, device and task text it is given', async t => {
  const { start, enqueued } = await subtaskTools();
  await start({
    docId: 'journal',
    blockId: 'todo-2',
    task: 'Compare three vendors',
    kind: 'research',
    device: 'laptop',
  });
  t.is(enqueued[0].device, 'laptop');
  t.like(enqueued[0].body, {
    model: 'research',
    title: 'Compare three vendors',
  });
});

test('a started run gets the worker contract; the starter is told it coordinates', async t => {
  const { start, describe, enqueued } = await subtaskTools();
  await start({
    docId: 'journal',
    blockId: 'todo-3',
    task: 'Find why the sync stalls',
    instructions: 'Read the logs only.',
  });
  const instructions = String(enqueued[0].body.instructions);
  t.true(instructions.startsWith('WORKER CONTRACT'));
  t.true(instructions.endsWith('Read the logs only.'));

  const description = describe('start_agent_run').replace(/\s+/g, ' ');
  t.regex(description, /You coordinate it/);
  t.regex(description, /you alone write what follows from its result/);
  t.regex(description, /cancel the ticket/);
  t.regex(description, /no open pull request, task or run already covers/);
});

test("start_agent_run refuses a note it can't edit, and secrets, without queuing", async t => {
  const locked = await subtaskTools({ editable: false });
  t.true((await locked.start({ docId: 'd', blockId: 'b' })).isError);
  t.deepEqual(locked.enqueued, []);

  const open = await subtaskTools();
  const secret = await open.start({
    docId: 'd',
    blockId: 'b',
    instructions:
      'use sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789ABCDEFGHIJ',
  });
  t.true(secret.isError);
  t.deepEqual(open.enqueued, []);
});

test('start_agent_run passes on the schema, the exclusions and the earlier run', async t => {
  const { start, enqueued } = await subtaskTools();
  const args = { docId: 'd', blockId: 'b', task: 'List vendors' };
  const outputSchema = {
    type: 'object',
    properties: { rows: { type: 'array', maxItems: 5 } },
  };
  const result = await start({
    ...args,
    outputSchema,
    exclusion: ['Acme'],
    previousRunId: 'job-sub',
  });
  t.falsy(result.isError);
  t.deepEqual(enqueued[0].origin?.output, {
    schema: outputSchema,
    exclusion: ['Acme'],
  });
  t.regex(String(enqueued[0].body.context), /Opened #452\./);

  await start(args);
  t.is(enqueued[1].origin?.output, null);
});

test('start_agent_run refuses a bad schema or earlier run without queuing', async t => {
  const { start, enqueued } = await subtaskTools();
  const args = { docId: 'd', blockId: 'b', task: 'List vendors' };
  for (const [extra, message] of [
    [{ previousRunId: 'nope' }, /No run 'nope'/],
    [{ previousRunId: 'job-live' }, /hasn't ended \(running\)/],
    [{ outputSchema: { type: 'array' } }, /"type": "object"/],
    [
      { outputSchema: { type: 'object', not: { $ref: 'http://10.0.0.1/' } } },
      /may not use \$ref/,
    ],
    [
      {
        exclusion: [
          'sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789ABCDEFGHIJ',
        ],
      },
      /./,
    ],
  ] as const) {
    const result = await start({ ...args, ...extra });
    t.true(result.isError);
    t.regex(String((result as any).content[0].text), message);
  }
  t.deepEqual(enqueued, []);
});

test('agent_run_status reports how the run ended', async t => {
  const { status } = await subtaskTools();
  const answer = text((await status({ jobId: 'job-sub' })) as any);
  t.like(answer, { status: 'done', ended: true, result: 'Opened #452.' });
  t.is(answer.cursor, 4);
  t.is(answer.sinceLastCheck, null);

  // Asked again from that cursor, it counts what came after it.
  const again = text((await status({ jobId: 'job-sub', since: 4 })) as any);
  t.deepEqual(again.sinceLastCheck, {
    toolCalls: 0,
    commits: 0,
    noteWrites: 0,
    questions: 0,
  });

  t.true((await status({ jobId: 'nope' })).isError);
});
