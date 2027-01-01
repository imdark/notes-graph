import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, test } from 'vitest';

import { type Job, NotesGraphApi } from '../api';
import { runClaimed, serve, type ServeOptions } from '../serve';
import { FakeNotesGraph, until } from './fake-notesgraph';

/** Automation jobs: code the runner runs itself, without a model. */

let ng: FakeNotesGraph;
beforeEach(async () => {
  ng = await new FakeNotesGraph().start();
});
afterEach(async () => {
  await ng.stop();
});

const noModel = (() => {
  throw new Error('an automation must not start a model');
}) as any;

const options = (over: Partial<ServeOptions> = {}): ServeOptions => ({
  api: new NotesGraphApi(ng.url, 'pat'),
  workspaces: ['ws-1'],
  deviceKey: 'cloud',
  runnerId: 'r1',
  settings: { workRoot: '/tmp/unused' } as any,
  query: noModel,
  tickMs: 5,
  pollMs: 10,
  ...over,
});

const automationJob = (code: string, over: Partial<Job> = {}): Job => ({
  id: 'auto-1',
  agentId: 'a1',
  agentName: 'Nightly',
  instructions: 'Run automation "Nightly"',
  context: '',
  model: null,
  status: 'running',
  title: 'Nightly',
  kind: 'automation',
  payload: {
    automationId: 'a1',
    runId: 'r1',
    versionId: 'v1',
    code,
    input: { n: 2 },
    timeoutSeconds: 5,
  },
  secrets: { TOKEN: 't' },
  ...over,
});

describe('automation jobs', () => {
  test('the code runs and its return value is the result', async () => {
    const end = await runClaimed(
      options(),
      'ws-1',
      automationJob(
        'console.log("doubling"); return { n: input.n * 2, t: secrets.TOKEN }'
      )
    );
    expect(end).toBe('done');
    const final = ng.reports.at(-1)!.fields;
    expect(final.status).toBe('done');
    expect(JSON.parse(final.result)).toEqual({ n: 4, t: 't' });
    expect(ng.log).toContain('doubling\n');
  });

  test('a failure is reported with its message and the log so far', async () => {
    const end = await runClaimed(
      options(),
      'ws-1',
      automationJob('console.log("step 1"); throw new Error("no luck")')
    );
    expect(end).toBe('error');
    const final = ng.reports.at(-1)!.fields;
    expect(final).toMatchObject({ status: 'error', error: 'no luck' });
    expect(ng.log).toContain('step 1\n');
  });

  test('a run past its time limit says it timed out', async () => {
    const job = automationJob('while (true) {}');
    job.payload!.timeoutSeconds = 1;
    expect(await runClaimed(options(), 'ws-1', job)).toBe('error');
    expect(ng.reports.at(-1)!.fields.error).toMatch(/^Timed out/);
  });

  test('a run stopped in the app is cancelled', async () => {
    ng.status = 'cancelled';
    const job = automationJob(
      'await new Promise(r => setTimeout(r, 10_000)); return 1'
    );
    expect(await runClaimed(options(), 'ws-1', job)).toBe('cancelled');
  });

  test('every report carries the claim the runner holds', async () => {
    const job = automationJob(
      'await new Promise(r => setTimeout(r, 50)); console.log("hi"); return 1',
      { claimSeq: 7 }
    );
    expect(await runClaimed(options(), 'ws-1', job)).toBe('done');
    expect(ng.reports.length).toBeGreaterThan(1);
    expect(ng.reports.every(r => r.fields.claim === 7)).toBe(true);
  });

  test('a run whose job was claimed again stops, and reports no failure', async () => {
    ng.claimLost = true;
    const job = automationJob(
      'await new Promise(r => setTimeout(r, 10_000)); return 1',
      { claimSeq: 1 }
    );
    expect(await runClaimed(options(), 'ws-1', job)).toBe('cancelled');
    expect(ng.reports.some(r => r.fields.status === 'error')).toBe(false);
  });

  test('a refused final report is not turned into a failure', async () => {
    ng.claimLost = true;
    const job = automationJob('return 1', { claimSeq: 1 });
    // Too quick for a heartbeat: the refusal is the "done" report's.
    const end = await runClaimed(options({ tickMs: 60_000 }), 'ws-1', job);
    expect(end).toBe('cancelled');
    expect(ng.reports.map(r => r.fields.status)).toEqual(['done']);
  });

  test('the runner asks for both kinds of job', async () => {
    ng.queue = [automationJob('return 1')];
    const stop = new AbortController();
    const served = serve(options({ signal: stop.signal }));
    await until(() => ng.reports.some(r => r.fields.status === 'done'));
    stop.abort();
    await served;
    expect(ng.claimKinds[0]).toEqual(['agent', 'automation']);
  });

  test('a token that may not run automations still gets agent jobs', async () => {
    ng.refuseAutomations = true;
    const lines: string[] = [];
    const stop = new AbortController();
    const served = serve(
      options({ signal: stop.signal, log: line => lines.push(line) })
    );
    await until(() => ng.claimKinds.length >= 3);
    stop.abort();
    await served;
    // One refused, then agent-only from then on.
    expect(ng.claimKinds[0]).toEqual(['agent', 'automation']);
    expect(ng.claimKinds.slice(1).every(k => k.join() === 'agent')).toBe(true);
    expect(lines.join('\n')).toMatch(/taking agent jobs only/);
  });

  test('automations run in a lane of their own while an agent run holds its slot', async () => {
    let letGo!: () => void;
    const gate = new Promise<void>(resolve => (letGo = resolve));
    let started = 0;
    const waiting = (() => {
      started += 1;
      return (async function* () {
        await gate;
        yield* [];
      })();
    }) as any;
    const agent: Job = {
      id: 'agent-1',
      agentName: 'long',
      instructions: 'Take all night',
      context: '',
      model: 'claude-code',
      status: 'running',
      title: null,
      kind: 'agent',
      profile: {
        systemPrompt: 'Be the agent.',
        allowedTools: [],
        mcpServers: [],
        workdir: 'job',
        toolTimeoutMs: 60_000,
        automation: { setup: [], tools: [], teardown: [] },
      },
    };
    const root = await mkdtemp(join(tmpdir(), 'agent-runner-'));
    ng.queue = [
      agent,
      { ...agent, id: 'agent-2' },
      automationJob('return 1', { id: 'auto-1' }),
      automationJob('return 2', { id: 'auto-2' }),
    ];
    const stop = new AbortController();
    const served = serve(
      options({
        signal: stop.signal,
        query: waiting,
        maxJobs: 1,
        settings: { workRoot: root, anthropicApiKey: 'sk-test' } as any,
      })
    );
    try {
      await until(
        () => ng.reports.filter(r => r.fields.status === 'done').length === 2
      );
      // The agent run looks at its tools first, so it can start after them.
      await until(() => started > 0);
      const done = ng.reports.filter(r => r.fields.status === 'done');
      expect(done.map(r => r.jobId)).toEqual(['auto-1', 'auto-2']);
      expect(started).toBe(1);
      // The second agent run waits for the first; automations aren't asked
      // for past their lane, nor agent runs past theirs.
      expect(ng.queue.map(j => j.id)).toEqual(['agent-2']);
      expect(ng.claimKinds.some(k => k.join() === 'automation')).toBe(true);
    } finally {
      letGo();
      stop.abort();
      await served;
      await rm(root, { recursive: true, force: true });
    }
  });

  test('with automations off, it asks for agent jobs only', async () => {
    const stop = new AbortController();
    const served = serve(options({ signal: stop.signal, automations: false }));
    await until(() => ng.claims >= 1);
    stop.abort();
    await served;
    expect(ng.claimKinds[0]).toEqual(['agent']);
  });
});
