import test from 'ava';

import { automationOfToken, runTokenName } from '../../../core/auth';
import { RegistryJobService } from '../jobs';

/**
 * An agent job an automation's code queues is marked with that automation,
 * so the Agents page lists it though it is on no note.
 */

const workspaceId = 'ws-1';

function makeService(existing: Record<string, any> = {}) {
  const created: any[] = [];
  const models: any = {
    registryDevice: {
      get: async () => ({ key: 'cloud', agentTarget: true }),
    },
    userFeature: { has: async () => false },
    registryJob: {
      get: async (ws: string, id: string) =>
        ws === workspaceId ? (existing[id] ?? null) : null,
      heldUntil: async () => null,
      getBudget: async () => null,
      spentSince: async () => 0,
      createInLine: async (input: any) => {
        const job = {
          id: `job-${created.length + 1}`,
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
        return { outcome: 'created', job };
      },
    },
  };
  return { service: new RegistryJobService(models), created };
}

const body = {
  agentId: 'interview-events',
  agentName: 'Interview events',
  instructions: 'Is this an interview?',
  model: 'claude-code',
};

test("a run token's name says which automation it was minted for", t => {
  t.is(automationOfToken(runTokenName('auto-1', 'run-1')), 'auto-1');
  t.is(automationOfToken('my laptop'), null);
  t.is(automationOfToken('automation:auto-1'), null);
  t.is(automationOfToken(undefined), null);
});

test('a job queued by an automation run is marked with that automation', async t => {
  const { service, created } = makeService();
  const job = await service.enqueue(workspaceId, 'user-1', 'cloud', body, {
    automationId: 'auto-1',
  });
  t.is(created[0].startedByAutomation, 'auto-1');
  t.is(job.startedByAutomation, 'auto-1');
});

test('a job a person queues is not, whatever its body claims', async t => {
  const { service, created } = makeService();
  const job = await service.enqueue(workspaceId, 'user-1', 'cloud', {
    ...body,
    startedByAutomation: 'auto-1',
  });
  t.is(created[0].startedByAutomation, null);
  t.is(job.startedByAutomation, null);
});

test("running an automation's job again keeps its automation", async t => {
  const { service, created } = makeService({
    old: {
      id: 'old',
      workspaceId,
      deviceKey: 'cloud',
      kind: 'agent',
      ...body,
      context: '',
      tools: [],
      maxSteps: 8,
      taskIds: [],
      startedByAutomation: 'auto-1',
    },
  });
  await service.rerun(workspaceId, 'user-1', 'old');
  t.is(created[0].startedByAutomation, 'auto-1');
});
