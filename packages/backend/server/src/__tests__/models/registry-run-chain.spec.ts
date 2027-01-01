import { PrismaClient } from '@prisma/client';
import ava, { TestFn } from 'ava';

import { Models } from '../../models';
import { WorkspaceMcpProvider } from '../../plugins/copilot/mcp/provider';
import { RegistryJobService } from '../../plugins/registry/jobs';
import { createTestingModule, type TestingModule } from '../utils';

/**
 * Runs that start runs, from the start_agent_run tool to the rows in a real
 * database: each start is made as the run the last one queued.
 */

interface Context {
  module: TestingModule;
  db: PrismaClient;
  models: Models;
}

const test = ava as TestFn<Context>;

let userId: string;
let workspaceId: string;

test.before(async t => {
  const module = await createTestingModule();
  t.context.module = module;
  t.context.db = module.get(PrismaClient);
  t.context.models = module.get(Models);
});

test.beforeEach(async t => {
  await t.context.module.initTestingDB();
  const { models, db } = t.context;
  userId = (await models.user.create({ email: 'chain@notesgraph.com' })).id;
  workspaceId = (await models.workspace.create(userId)).id;
  await db.registryDevice.create({
    data: {
      workspaceId,
      key: 'cloud',
      name: 'cloud',
      host: 'cloud',
      agentTarget: true,
    },
  });
});

test.after.always(async t => {
  await t.context.module.close();
});

/** start_agent_run on one task, called from run `run`. */
async function startAs(models: Models, run: string, instructions: string) {
  process.env.NOTESGRAPH_MCP_WRITE_TOOLS = 'true';
  const jobs = new RegistryJobService(models);
  const ac = {
    user: () => ({
      workspace: () => ({
        assert: async () => {},
        can: async () => false,
        doc: () => ({ can: async () => true }),
      }),
    }),
  };
  const provider = new WorkspaceMcpProvider(
    ac as any,
    { getDocContent: async () => ({ title: 'Plan' }) } as any,
    {} as any,
    {} as any,
    {} as any,
    models,
    undefined,
    {
      get: (token: unknown) => {
        if (token !== RegistryJobService) throw new Error('unknown provider');
        return jobs;
      },
    } as any
  );
  const server = await provider.for(userId, workspaceId, { run });
  const tool = server.tools.find(({ name }) => name === 'start_agent_run');
  if (!tool) throw new Error('start_agent_run is not offered');
  const result = await tool.execute(
    { docId: 'plan', blockId: 'todo-1', task: 'Ship it', instructions },
    { signal: new AbortController().signal }
  );
  return {
    isError: !!result.isError,
    text: String((result.content[0] as { text?: string }).text),
  };
}

test('a run that keeps starting its own task is stopped at the fifth run', async t => {
  const { models, db } = t.context;
  const first = await models.registryJob.create({
    workspaceId,
    deviceKey: 'cloud',
    agentId: 'coder',
    agentName: 'coder',
    instructions: 'Start yourself again.',
    context: '',
    docId: 'plan',
    blockId: 'todo-1',
    taskIds: ['todo-1'],
    createdBy: userId,
  });

  const chain: string[] = [first.id];
  let refused: string | null = null;
  // Each asks in other words, so it isn't given the run already going.
  for (let i = 0; i < 10 && !refused; i++) {
    const answer = await startAs(models, chain[i], `Again, attempt ${i}.`);
    if (answer.isError) refused = answer.text;
    else chain.push(JSON.parse(answer.text).jobId);
  }

  t.is(chain.length, 4);
  t.regex(
    String(refused),
    /^Couldn't start the run: this run is 3 starts below the first run of its chain/
  );
  const rows = await db.registryJob.findMany({ where: { workspaceId } });
  t.is(rows.length, 4);
  t.deepEqual(
    chain.map(id => rows.find(row => row.id === id)?.parentJobId),
    [null, ...chain.slice(0, 3)]
  );
});

test("startLinks reads no other workspace's run", async t => {
  const { models } = t.context;
  const job = await models.registryJob.create({
    workspaceId,
    deviceKey: 'cloud',
    agentId: 'coder',
    agentName: 'coder',
    instructions: 'go',
    context: '',
    parentJobId: 'job-parent',
  });
  t.deepEqual(await models.registryJob.startLinks(workspaceId, job.id), {
    parentJobId: 'job-parent',
    continues: null,
    movedFrom: null,
    planStepId: null,
  });
  t.is(await models.registryJob.startLinks('elsewhere', job.id), null);
});
