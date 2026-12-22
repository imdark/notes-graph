/**
 * @vitest-environment happy-dom
 */
import { UserFriendlyError } from '@notesgraph/error';
import { Framework, LiveData } from '@notesgraph/infra';
import { describe, expect, test, vi } from 'vitest';

import type { AgentRun } from '../stores/agent-runs';
import type { AgentContext } from './context';
import type { RemoteJob } from './remote-runner';
import { RunContinueService } from './run-continue';
import type { AgentRunSession } from './run-session';

const refusal = (status: number, message: string) =>
  new UserFriendlyError({
    status,
    code: 'BAD_REQUEST',
    type: 'BAD_REQUEST',
    name: 'BAD_REQUEST',
    message,
  } as never);

const ENDED = "Job 'job-1' is done; it can't take a message now.";

const run = (overrides: Partial<AgentRun> = {}): AgentRun => ({
  id: 'run-1',
  agentId: 'agent-1',
  agentName: 'Worker',
  targetKind: 'block',
  docId: 'doc-1',
  blockId: 'block-1',
  title: 'Fix the clipper',
  // The row lags: its job below has ended.
  status: 'running',
  startedAt: 0,
  remoteJobId: 'job-1',
  deviceKey: 'cloud',
  ...overrides,
});

const job = (overrides: Partial<RemoteJob> = {}) =>
  ({
    id: 'job-1',
    deviceKey: 'cloud',
    status: 'done',
    log: '[2026-12-22T07:29:06.518Z] opened the PR\n',
    result: 'Opened PR #606',
    ...overrides,
  }) as RemoteJob;

const setup = ({
  jobs = { 'job-1': job() },
  steer = async () => {
    throw refusal(400, ENDED);
  },
  sessions = [],
}: {
  jobs?: Record<string, RemoteJob>;
  steer?: (ws: string, jobId: string, text: string) => Promise<unknown>;
  sessions?: Partial<AgentRunSession>[];
} = {}) => {
  const sessions$ = new LiveData(sessions as AgentRunSession[]);
  const started: { deviceKey?: string; brief: AgentContext }[] = [];
  const settleFromJob = vi.fn();
  const steerSpy = vi.fn(steer);
  const start = async (
    agent: { id: string; deviceKey?: string },
    _target: unknown,
    brief: AgentContext
  ) => {
    // As the executor does: one run of an agent on a target at a time.
    if (sessions$.value.some(session => session.running)) {
      throw new Error('already running');
    }
    started.push({ deviceKey: agent.deviceKey, brief });
    sessions$.setValue([
      ...sessions$.value,
      {
        agentId: agent.id,
        briefText: brief.text,
        runId: 'run-2',
        running: true,
      } as AgentRunSession,
    ]);
    await new Promise(() => {});
  };
  const framework = new Framework();
  framework.service(
    RunContinueService,
    () =>
      new RunContinueService(
        {
          agents$: new LiveData([
            { id: 'agent-1', name: 'Worker', deviceKey: 'cloud' },
          ]),
        } as never,
        {
          targetOf: (r: AgentRun) =>
            r.blockId
              ? { kind: 'block', docId: r.docId, blockId: r.blockId }
              : null,
        } as never,
        { get: async () => undefined } as never,
        {
          build: async () => ({ text: 'THE TASK', label: 't', title: 't' }),
        } as never,
        { settleFromJob } as never,
        { sessions$, start } as never,
        {
          steer: steerSpy,
          get: async (_ws: string, id: string) => {
            if (!jobs[id]) throw new Error('offline');
            return jobs[id];
          },
        } as never,
        { workspace: { id: 'ws' } } as never
      )
  );
  return {
    service: framework.provider().get(RunContinueService),
    started,
    settleFromJob,
    steer: steerSpy,
    sessions$,
  };
};

describe('RunContinueService.send', () => {
  test('a message to a run still going is sent to it', async () => {
    const steer = { id: 's1', text: 'Skip tests' };
    const { service, started } = setup({ steer: async () => steer });
    expect(await service.send(run(), 'Skip tests')).toEqual({
      kind: 'sent',
      steer,
    });
    expect(started).toEqual([]);
  });

  test('a run that turns out to have ended goes on in a new run', async () => {
    const { service, started, settleFromJob } = setup();
    expect(await service.send(run(), 'Merge the PR')).toEqual({
      kind: 'continued',
      runId: 'run-2',
    });
    expect(started).toHaveLength(1);
    const { text } = started[0].brief;
    expect(text).toContain('THE TASK');
    expect(text).toContain('opened the PR');
    expect(text).toContain('Opened PR #606');
    expect(text).toContain('What the reader wants now:\nMerge the PR');
    expect(text).toContain('It finished.');
    // Its row stops saying running, too.
    expect(settleFromJob).toHaveBeenCalledWith('run-1', job());
  });

  test("a device's run goes on in its own session there", async () => {
    const { service, started } = setup({
      jobs: { 'job-1': job({ deviceKey: 'laptop' }) },
    });
    await service.send(run({ deviceKey: 'laptop' }), 'Merge the PR');
    expect(started[0].deviceKey).toBe('laptop');
    expect(started[0].brief.continues).toBe('job-1');
  });

  test('a run known to have ended is not messaged first', async () => {
    const { service, steer, started } = setup();
    await service.send(run({ status: 'done' }), 'Merge the PR');
    expect(steer).not.toHaveBeenCalled();
    expect(started).toHaveLength(1);
  });

  test('waits for the tab following the run to see its end', async () => {
    const { service, started, sessions$ } = setup({
      sessions: [{ runId: 'run-1', running: true }],
    });
    const sending = service.send(run(), 'Merge the PR');
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(started).toEqual([]);
    sessions$.setValue([{ runId: 'run-1', running: false } as AgentRunSession]);
    expect(await sending).toEqual({ kind: 'continued', runId: 'run-2' });
  });

  test('a run that moved gets the message where it is now', async () => {
    const { service, steer, started } = setup({
      jobs: {
        'job-1': job({ status: 'moved', movedTo: 'job-2' }),
        'job-2': job({ id: 'job-2', status: 'running' }),
      },
      steer: async (_ws, jobId) => {
        if (jobId === 'job-1') throw refusal(400, 'is moved');
        return { id: 's1' };
      },
    });
    expect((await service.send(run(), 'Skip tests')).kind).toBe('sent');
    expect(steer).toHaveBeenLastCalledWith('ws', 'job-2', 'Skip tests');
    expect(started).toEqual([]);
  });

  test.each(['running', 'done'] as const)(
    'a run that moved and ended goes on from where it ended (row: %s)',
    async status => {
      const { service, started } = setup({
        jobs: {
          'job-1': job({ status: 'moved', movedTo: 'job-2', log: 'before' }),
          'job-2': job({ id: 'job-2', deviceKey: 'desktop' }),
        },
      });
      await service.send(run({ status, deviceKey: 'laptop' }), 'Merge the PR');
      expect(started).toHaveLength(1);
      expect(started[0].deviceKey).toBe('desktop');
      expect(started[0].brief.continues).toBe('job-2');
    }
  );

  test('a run moved to the cloud while queued goes on from its transcript', async () => {
    const { service, started } = setup();
    await service.send(run({ deviceKey: 'laptop' }), 'Merge the PR');
    expect(started[0].brief.continues).toBeUndefined();
    expect(started[0].brief.text).toContain('opened the PR');
  });

  test.each([
    ["someone else's run", refusal(403, 'Only the person who started it')],
    ['a lost answer', refusal(504, 'Network error')],
  ])('%s starts nothing, though the job has ended', async (_name, err) => {
    const { service, started } = setup({
      steer: async () => {
        throw err;
      },
    });
    await expect(service.send(run(), 'x')).rejects.toBe(err);
    expect(started).toEqual([]);
  });

  test('a message refused by a run still going shows why', async () => {
    const err = refusal(400, 'The message exceeds 4000 characters.');
    const { service, started } = setup({
      jobs: { 'job-1': job({ status: 'running' }) },
      steer: async () => {
        throw err;
      },
    });
    await expect(service.send(run(), 'x')).rejects.toBe(err);
    expect(started).toEqual([]);
  });
});
