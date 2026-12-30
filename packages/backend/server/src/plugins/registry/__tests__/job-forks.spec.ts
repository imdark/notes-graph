import test from 'ava';

import { RegistryJobService } from '../jobs';

/** A side chat's turn, asked as a fork of the run it is about. */

const workspaceId = 'ws-1';
const run = (over: Record<string, unknown>) => ({
  workspaceId,
  deviceKey: 'laptop',
  status: 'running',
  createdBy: 'user-1',
  access: null,
  allowAllTools: false,
  skills: null,
  ...over,
});
const jobs: Record<string, any> = {
  plain: run({ id: 'plain' }),
  readOnly: run({ id: 'readOnly', access: 'read' }),
  allowed: run({
    id: 'allowed',
    allowAllTools: true,
    skills: ['library:s1'],
  }),
  full: run({ id: 'full', access: 'full', allowAllTools: true }),
  othersFull: run({
    id: 'othersFull',
    access: 'full',
    allowAllTools: true,
    createdBy: 'user-2',
  }),
  othersReadOnly: run({
    id: 'othersReadOnly',
    access: 'read',
    createdBy: 'user-2',
  }),
};

function makeService() {
  const created: any[] = [];
  const models: any = {
    registryDevice: {
      get: async () => ({ key: 'laptop', agentTarget: true }),
    },
    userFeature: { has: async () => false },
    registryJob: {
      get: async (ws: string, id: string) =>
        ws === workspaceId ? (jobs[id] ?? null) : null,
      heldUntil: async () => null,
      getBudget: async () => null,
      spentSince: async () => 0,
      allowAllTools: async () => {},
      createInLine: async (input: any) => {
        const job = {
          id: 'job-new',
          status: 'queued',
          ...input,
          allowAllTools: false,
          createdAt: new Date(0),
        };
        created.push(job);
        return { outcome: 'created', job };
      },
    },
  };
  const service = new RegistryJobService(models);
  const ask = (forkOf: unknown, body: Record<string, unknown> = {}) =>
    service.enqueue(workspaceId, 'user-1', 'laptop', {
      agentId: 'chat:a1',
      agentName: 'Claude Code',
      instructions: 'only answer',
      context: 'What does this command do?',
      model: 'claude-code',
      forkOf,
      ...body,
    });
  return { ask, created };
}

test('a fork of a read-only run is read-only, whoever asks', async t => {
  const { ask, created } = makeService();
  t.is((await ask('readOnly')).access, 'read');
  t.is((await ask('othersReadOnly')).access, 'read');
  // The run's level wins over one sent along with it.
  t.is((await ask('readOnly', { access: 'full' })).access, 'read');
  t.true(created.every(job => !job.allowAllTools));
});

test('a fork has the Allow all, level and skills its run has', async t => {
  const { ask, created } = makeService();
  const allowed = await ask('allowed');
  t.true(allowed.allowAllTools);
  t.deepEqual(created[0].skills, ['library:s1']);
  const full = await ask('full');
  t.is(full.access, 'full');
  t.true(full.allowAllTools);
  t.false((await ask('plain')).allowAllTools);
});

test("a fork of someone else's run is not given what they allowed it", async t => {
  const { ask } = makeService();
  const job = await ask('othersFull');
  t.is(job.access, null);
  t.false(job.allowAllTools);
});

test('a fork says which run it is of, and a fresh run says nothing', async t => {
  const { ask } = makeService();
  t.deepEqual((await ask('plain')).payload, { forkOf: 'plain' });
  t.is((await ask(undefined)).payload, null);
});

test('refused: a fork of a run that is not in the workspace', async t => {
  const { ask, created } = makeService();
  await t.throwsAsync(() => ask('nope'), { message: /No job 'nope'/ });
  t.deepEqual(created, []);
});
