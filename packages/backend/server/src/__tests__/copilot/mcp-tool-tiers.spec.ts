import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';

import test, { type ExecutionContext } from 'ava';
import express from 'express';

import { AutomationService } from '../../plugins/automations/service';
import { WorkspaceMcpController } from '../../plugins/copilot/mcp/controller';
import { WorkspaceMcpProvider } from '../../plugins/copilot/mcp/provider';
import { READ_TOOL_NAMES } from '../../plugins/copilot/mcp/tool-tiers';
import { profileFor } from '../../plugins/registry/agent-profiles';

const DIGEST = {
  id: 'a-digest',
  name: 'Morning digest',
  runtime: 'node',
  enabled: true,
  description: null,
  triggers: [{ type: 'manual' }],
  docId: null,
};

const JOBS = [
  { id: 'reader', kind: 'agent', access: 'read', allowAllTools: false },
  { id: 'reader-all', kind: 'agent', access: 'read', allowAllTools: true },
  { id: 'writer', kind: 'agent', access: 'write', allowAllTools: false },
  { id: 'unset', kind: 'agent', access: null, allowAllTools: false },
];

/** Every tool of the server, an automation's too, over stand-ins. */
function mcpProvider() {
  process.env.NOTESGRAPH_MCP_WRITE_TOOLS = 'true';
  const ac = {
    user: () => ({
      workspace: () => ({ assert: async () => {}, can: async () => true }),
    }),
  };
  const models = {
    automation: {
      list: async () => [DIGEST],
      listDeployments: async () => [{ target: 'cloud' }],
    },
    registryJob: {
      get: async (workspaceId: string, id: string) =>
        workspaceId === 'ws' ? (JOBS.find(job => job.id === id) ?? null) : null,
    },
  };
  const moduleRef = {
    get: (token: unknown) => {
      if (token !== AutomationService) throw new Error('unknown provider');
      return {};
    },
  };
  return new WorkspaceMcpProvider(
    ac as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    models as any,
    undefined,
    moduleRef as any
  );
}

/** Posts one JSON-RPC message to the real controller over HTTP. */
async function post(
  t: ExecutionContext,
  headers: Record<string, string>,
  method: string,
  params: Record<string, unknown> = {}
) {
  const controller = new WorkspaceMcpController(mcpProvider());
  const app = express();
  app.use(express.json());
  app.post('/', (req, res) => {
    // The request is read by now; its own close event would abort the call.
    void controller.mcp(req, res, { id: 'user' } as any, 'ws');
  });
  const server = createServer(app);
  await new Promise<void>(done => server.listen(0, '127.0.0.1', done));
  t.teardown(() => server.close());
  const { port } = server.address() as AddressInfo;
  const response = await fetch(`http://127.0.0.1:${port}/`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  });
  t.is(response.status, 200);
  return (await response.json()) as any;
}

const names = (tools: { name: string }[]) => tools.map(tool => tool.name);
const sorted = (list: readonly string[]) => [...list].sort();

test('tools/list says of every tool whether it reads, destroys and can be repeated', async t => {
  const { result } = await post(t, {}, 'tools/list');
  t.true(result.tools.length > 40);
  const hints = Object.fromEntries(
    result.tools.map((tool: any) => [tool.name, tool.annotations])
  );
  for (const [name, hint] of Object.entries<any>(hints)) {
    t.deepEqual(
      sorted(Object.keys(hint ?? {})),
      ['destructiveHint', 'idempotentHint', 'openWorldHint', 'readOnlyHint'],
      name
    );
  }
  const says = (
    readOnlyHint: boolean,
    destructiveHint: boolean,
    idempotentHint: boolean,
    openWorldHint: boolean
  ) => ({ readOnlyHint, destructiveHint, idempotentHint, openWorldHint });
  t.deepEqual(hints.read_document, says(true, false, true, false));
  t.deepEqual(hints.read_url, says(true, false, true, true));
  t.deepEqual(hints.create_document, says(false, false, false, false));
  t.deepEqual(hints.ensure_journal, says(false, false, true, false));
  t.deepEqual(hints.link_code_mentions, says(false, false, true, false));
  t.deepEqual(hints.delete_document, says(false, true, true, false));
  t.deepEqual(hints.replace_text, says(false, true, false, false));
  // What an automation's code does isn't known, so the most is assumed.
  t.deepEqual(hints.automation_morning_digest, says(false, true, false, true));
});

test('a run at read access is offered the tools that read, and no other, "Allow all" or not', async t => {
  for (const run of ['reader', 'reader-all']) {
    const { result } = await post(t, { 'x-notesgraph-run': run }, 'tools/list');
    t.deepEqual(sorted(names(result.tools)), sorted(READ_TOOL_NAMES), run);
    t.true(result.tools.every((tool: any) => tool.annotations.readOnlyHint));
    // Marking a write tool as reading would hand it to every read run.
    t.false(
      names(result.tools).some(name =>
        /^(create|update|delete|append|replace|draw|file|attach|import|set|save|start|withdraw|propose|link|reply|comment|report|ensure|automation(?!_run_status))_/.test(
          name
        )
      )
    );
  }
  const call = await post(t, { 'x-notesgraph-run': 'reader' }, 'tools/call', {
    name: 'create_document',
    arguments: { title: 'T', content: 'C' },
  });
  t.is(call.error.message, 'Tool not found: create_document');
});

test('a caller asks for the read-only set with a header; the others get every tool', async t => {
  const readOnly = await post(
    t,
    { 'x-notesgraph-read-only': 'true' },
    'tools/list'
  );
  t.deepEqual(sorted(names(readOnly.result.tools)), sorted(READ_TOOL_NAMES));

  for (const headers of [
    {},
    { 'x-notesgraph-read-only': 'false' },
    { 'x-notesgraph-run': 'writer' },
    { 'x-notesgraph-run': 'unset' },
    { 'x-notesgraph-run': 'no-such-run' },
  ] as Record<string, string>[]) {
    const { result } = await post(t, headers, 'tools/list');
    const offered = names(result.tools);
    t.true(offered.includes('update_document'), JSON.stringify(headers));
    t.true(offered.includes('automation_morning_digest'));
    // Nothing is listed as reading that the server doesn't have.
    t.deepEqual(
      READ_TOOL_NAMES.filter(name => !offered.includes(name)),
      []
    );
  }
});

test("a read run's profile allows exactly the tools the server offers it", async t => {
  const { result } = await post(
    t,
    { 'x-notesgraph-run': 'reader' },
    'tools/list'
  );
  const allowed = profileFor('research', undefined, 'read')!
    .allowedTools.filter(tool => tool.startsWith('mcp__notesgraph'))
    .map(tool => tool.replace('mcp__notesgraph__', ''));
  t.deepEqual(sorted(allowed), sorted(names(result.tools)));
  t.true(allowed.includes('catch_up'));
});
