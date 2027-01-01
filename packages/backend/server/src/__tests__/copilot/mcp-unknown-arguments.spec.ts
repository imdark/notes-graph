import test from 'ava';

import { AutomationService } from '../../plugins/automations/service';
import { WorkspaceMcpProvider } from '../../plugins/copilot/mcp/provider';
import {
  nearestName,
  unknownArgumentsError,
} from '../../plugins/copilot/mcp/unknown-arguments';

const DIGEST = {
  id: 'a-digest',
  name: 'Morning digest',
  runtime: 'node',
  enabled: true,
  description: 'Sends the digest.',
  triggers: [{ type: 'manual' }],
  docId: null,
  lastRunAt: null,
};

const RUN = {
  id: 'run-1',
  automationId: 'a-digest',
  target: 'cloud',
  status: 'succeeded',
  output: null,
  error: null,
  logs: '',
  jobId: null,
  createdAt: new Date('2026-12-25T10:00:00Z'),
  startedAt: new Date('2026-12-25T10:00:01Z'),
  finishedAt: new Date('2026-12-25T10:00:02Z'),
};

/**
 * Every tool of the workspace's MCP server, write tools and one automation's
 * tool included, over stand-ins that record which automation runs started
 * and where.
 */
async function mcpServer() {
  process.env.NOTESGRAPH_MCP_WRITE_TOOLS = 'true';
  const started: { input: unknown; target?: string }[] = [];
  const service = {
    start: async (
      _automation: unknown,
      _trigger: unknown,
      input: unknown,
      { target }: { target?: string }
    ) => {
      started.push({ input, target });
      return { ...RUN, target: target ?? 'cloud' };
    },
  };
  const moduleRef = {
    get: (token: unknown) => {
      if (token !== AutomationService) throw new Error('unknown provider');
      return service;
    },
  };
  const ac = {
    user: () => ({
      workspace: () => ({ assert: async () => {}, can: async () => true }),
    }),
  };
  const models = {
    automation: {
      list: async () => [DIGEST],
      listDeployments: async () => [{ target: 'cloud' }, { target: 'mac' }],
      get: async () => DIGEST,
      getRun: async () => RUN,
    },
    registryJob: { get: async () => null },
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
  const server = await provider.for('user', 'ws');
  const call = (name: string, args: Record<string, unknown>) => {
    const tool = server.tools.find(item => item.name === name);
    if (!tool) throw new Error(`${name} is not offered`);
    return tool.execute(args, { signal: new AbortController().signal });
  };
  return { tools: server.tools, call, started };
}

const text = (result: { content: unknown[] }) =>
  (result.content[0] as { text?: string } | undefined)?.text ?? '';

test('a misspelled argument is refused, naming the valid ones and the nearest, and nothing runs', async t => {
  const { call, started } = await mcpServer();

  const result = await call('automation_morning_digest', {
    input: { text: 'hi' },
    targt: 'mac',
  });

  t.true(result.isError);
  t.is(
    text(result),
    "Invalid arguments: unknown argument 'targt' (valid: input, target, wait; did you mean target?)"
  );
  t.deepEqual(started, []);
});

test('a key in the wrong case, or with an underscore, is matched to the one meant', async t => {
  const { call } = await mcpServer();

  t.is(
    text(await call('read_document', { docID: 'doc-1' })),
    "Invalid arguments: unknown argument 'docID' (valid: docId, full, offset; did you mean docId?)"
  );
  t.is(
    text(await call('read_document', { doc_id: 'doc-1' })),
    "Invalid arguments: unknown argument 'doc_id' (valid: docId, full, offset; did you mean docId?)"
  );
});

test('an unknown argument with nothing close only lists the valid ones; several are named together', async t => {
  const { call } = await mcpServer();

  t.is(
    text(await call('read_document', { docId: 'doc-1', agent: 'claude' })),
    "Invalid arguments: unknown argument 'agent' (valid: docId, full, offset)"
  );
  t.is(
    text(
      await call('automation_morning_digest', { wiat: false, colour: 'red' })
    ),
    "Invalid arguments: unknown arguments 'wiat', 'colour' (valid: input, target, wait; did you mean wait for 'wiat'?)"
  );
});

test('every tool refuses an argument its schema does not list, in one line', async t => {
  const { tools } = await mcpServer();
  t.true(tools.length > 40);

  for (const tool of tools) {
    const result = await tool.execute(
      { not_a_parameter: 1 },
      { signal: new AbortController().signal }
    );
    t.true(result.isError, tool.name);
    t.regex(
      text(result),
      /^Invalid arguments: unknown argument 'not_a_parameter' \((valid: [^\n]+|this tool takes no arguments)\)$/,
      tool.name
    );
  }
});

test('the nearest name: a slip or two swapped letters, never a different word', t => {
  const valid = ['query', 'limit', 'docId', 'includeDone'];
  t.is(nearestName('qurey', valid), 'query');
  t.is(nearestName('limt', valid), 'limit');
  t.is(nearestName('include_done', valid), 'includeDone');
  t.is(nearestName('includeDon', valid), 'includeDone');
  t.is(nearestName('agent', valid), null);
  t.is(nearestName('q', valid), null);
});

test('the error stays on one line whatever the key, and nothing is said of listed keys', t => {
  const schema = { type: 'object', properties: { text: {} } };
  t.is(unknownArgumentsError({ text: 'x' }, schema), null);
  t.is(unknownArgumentsError({ x: 1 }, { type: 'object' }), null);
  t.is(
    unknownArgumentsError({ x: 1 }, { type: 'object', properties: {} }),
    "unknown argument 'x' (this tool takes no arguments)"
  );

  const error = unknownArgumentsError(
    { ['bad\nkey']: 1, ['y'.repeat(500)]: 2 },
    schema
  );
  t.notRegex(error ?? '', /\n/);
  t.true((error ?? '').length < 200);
  t.regex(
    error ?? '',
    /^unknown arguments 'bad key', 'y{60}…' \(valid: text\)$/
  );
});

test('a call with only valid arguments runs as before', async t => {
  const { call, started } = await mcpServer();

  const result = await call('automation_morning_digest', {
    input: { text: 'hi' },
    target: 'mac',
    wait: false,
  });

  t.falsy(result.isError);
  t.like(JSON.parse(text(result)), { runId: 'run-1', target: 'mac' });
  t.deepEqual(started, [{ input: { text: 'hi' }, target: 'mac' }]);
});
