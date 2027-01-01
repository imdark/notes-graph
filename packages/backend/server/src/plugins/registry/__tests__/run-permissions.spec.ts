import { RequestMethod } from '@nestjs/common';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants.js';
import test from 'ava';

import {
  agentRunTokenName,
  assertRunMay,
  RUN_ACTIONS,
  RUN_PERMISSION_SYMBOL,
  type RunAction,
  runOfToken,
  runTokenName,
} from '../../../core/auth';
import { WorkspaceMcpController } from '../../copilot/mcp/controller';
import { RegistryController } from '../controller';
import { RegistryJobService } from '../jobs';

const workspaceId = 'ws-1';
const AGENT = agentRunTokenName('job-1');
const AUTOMATION = runTokenName('auto-1', 'run-1');

const may = async (
  name: string | null,
  action: RunAction,
  isSelf = () => false
) => {
  try {
    await assertRunMay(name, action, isSelf);
    return true;
  } catch {
    return false;
  }
};

test("a run token's name says which run it is for", t => {
  t.deepEqual(runOfToken(AGENT), { kind: 'agent', jobId: 'job-1' });
  t.deepEqual(runOfToken(AUTOMATION), {
    kind: 'automation',
    automationId: 'auto-1',
    runId: 'run-1',
  });
  for (const name of ['my laptop', 'agent-run:', 'agent-run:a:b', '', null]) {
    t.is(runOfToken(name), null);
  }
});

test('a run may stop and resume itself, and not another run', async t => {
  for (const name of [AGENT, AUTOMATION]) {
    for (const action of ['run.stop', 'run.resume', 'run.report'] as const) {
      t.true(await may(name, action, () => true), `${name} ${action} self`);
      t.false(await may(name, action), `${name} ${action} other`);
    }
  }
});

test('what is never a run’s to do is refused even on itself', async t => {
  for (const action of [
    'run.approve',
    'run.steer',
    'run.move',
    'secret.read',
    'secret.change',
    'automation.change',
    'credential.change',
    'fleet.change',
  ] as const) {
    t.false(await may(AGENT, action, () => true), action);
  }
  t.true(await may(AGENT, 'run.start'));
});

test("a person's own token, and a session, are not limited", async t => {
  for (const action of Object.keys(RUN_ACTIONS) as RunAction[]) {
    t.true(await may('my laptop', action), action);
    t.true(await may(null, action), action);
  }
});

/** What each registry route is to a run, as `METHOD path` → action. */
function routes() {
  const found = new Map<string, RunAction | undefined>();
  const proto = RegistryController.prototype as Record<string, any>;
  for (const name of Object.getOwnPropertyNames(proto)) {
    const handler = name === 'constructor' ? null : proto[name];
    const path = handler && Reflect.getMetadata(PATH_METADATA, handler);
    if (!path) continue;
    const method = RequestMethod[Reflect.getMetadata(METHOD_METADATA, handler)];
    found.set(
      `${method} ${String(path).replace('/workspaces/:workspaceId', '')}`,
      Reflect.getMetadata(RUN_PERMISSION_SYMBOL, handler)
    );
  }
  return found;
}

test('every registry route that changes something says what it is to a run', t => {
  // Feeds and checks: they act on no run and hand out nothing.
  const open = new Set([
    'POST /push-tokens',
    'POST /push-tokens/remove',
    'POST /devices/:key/status',
    'POST /devices/:key/check',
    'POST /devices/:key/logs',
    'POST /ai-sessions',
    'POST /check',
    'POST /skills/text',
  ]);
  const unmarked = [...routes()]
    .filter(([route, action]) => !route.startsWith('GET ') && !action)
    .map(([route]) => route)
    .filter(route => !open.has(route) && !route.includes('/monitoring-agent/'));
  t.deepEqual(unmarked, []);
});

test('the routes that stop, approve and claim carry the right action', t => {
  const all = routes();
  t.is(all.get('POST /jobs/:jobId/cancel'), 'run.stop');
  t.is(all.get('POST /jobs/:jobId/rerun'), 'run.resume');
  t.is(all.get('POST /jobs/:jobId/report'), 'run.report');
  t.is(all.get('GET /jobs/:jobId/checkpoint'), 'run.report');
  t.is(all.get('POST /jobs/:jobId/allow-all'), 'run.approve');
  t.is(
    all.get('POST /jobs/:jobId/questions/:questionId/answer'),
    'run.approve'
  );
  t.is(all.get('POST /devices/:key/jobs/claim'), 'secret.read');
});

test("over MCP a run's token says which run it is, whatever its header says", async t => {
  const runs: unknown[] = [];
  const provider: any = {
    for: async (_user: string, _ws: string, { run }: { run?: string }) => {
      runs.push(run);
      return { tools: [] };
    },
  };
  const call = async (token?: string) => {
    const res: any = { status: () => res, json: () => res, send: () => res };
    const req = {
      on: () => {},
      header: (key: string) =>
        key.toLowerCase() === 'x-notesgraph-run' ? 'job-2' : undefined,
      body: { jsonrpc: '2.0', id: 1, method: 'ping' },
      token: token && { name: token },
    };
    await new WorkspaceMcpController(provider).mcp(
      req as any,
      res,
      { id: 'user' } as any,
      workspaceId
    );
  };
  await call(AGENT);
  await call('my laptop');
  t.deepEqual(runs, ['job-1', 'job-2']);
});

function makeService() {
  const calls: unknown[][] = [];
  const job = {
    id: 'job-1',
    workspaceId,
    deviceKey: 'cloud',
    agentId: 'a',
    kind: 'agent',
    status: 'running',
    model: 'claude-code',
    instructions: 'Do it',
    context: 'note text',
    tools: [],
    taskIds: [],
    createdBy: 'starter',
    createdAt: new Date(0),
  };
  const models: any = {
    registryDevice: { touchRunner: async () => {}, get: async () => null },
    registryJob: {
      staleMoves: async () => [],
      claim: async () => job,
      recordRoute: async () => {},
      report: async () => ({ ...job, status: 'done' }),
      cancel: async () => ({ ...job, status: 'cancelled' }),
    },
    userSettings: { get: async () => ({}) },
    accessToken: {
      create: async (input: any) => {
        calls.push(['create', input.userId, input.name, input.expiresAt]);
        return { token: 'ut_run' };
      },
      revokeAllNamed: async (name: string) => {
        calls.push(['revoke', name]);
      },
    },
  };
  return { service: new RegistryJobService(models), calls };
}

const claim = (service: RegistryJobService, runTokenFor?: string) =>
  service.claimNext(
    workspaceId,
    'cloud',
    'runner',
    60,
    ['agent'],
    null,
    runTokenFor
  );

test("an agent run's token is for the runner's user, not its starter", async t => {
  const { service, calls } = makeService();
  const { job } = await claim(service, 'runner-user');
  t.is(job?.runToken, 'ut_run');
  t.deepEqual(calls[0], ['revoke', AGENT]);
  t.deepEqual(calls[1].slice(0, 3), ['create', 'runner-user', AGENT]);
  t.true((calls[1][3] as Date).getTime() > Date.now());
});

test('a runner that asks for no token gets none', async t => {
  const { service, calls } = makeService();
  const { job } = await claim(service);
  t.truthy(job);
  t.false('runToken' in job!);
  t.deepEqual(calls, []);
});

test('the token goes when the run ends or is stopped', async t => {
  const ended = makeService();
  await ended.service.report(workspaceId, 'job-1', { status: 'done' });
  t.deepEqual(ended.calls, [['revoke', AGENT]]);

  const stopped = makeService();
  await stopped.service.cancel(workspaceId, 'job-1');
  t.deepEqual(stopped.calls, [['revoke', AGENT]]);
});
