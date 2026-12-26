/**
 * @vitest-environment happy-dom
 */
import {
  AgentExecutorService,
  type AgentRun,
  AgentRunLogsStore,
  AgentRunSessionService,
  RemoteAgentRunnerService,
  RunContinueService,
} from '@notesgraph/core/modules/agents';
import type * as Infra from '@notesgraph/infra';
import { LiveData } from '@notesgraph/infra';
import {
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, describe, expect, test, vi } from 'vitest';

const services = vi.hoisted(() => new Map<unknown, unknown>());
// One object, as the real service is: effects depend on it.
const workspace = vi.hoisted(() => ({ workspace: { id: 'ws' } }));

vi.mock('@notesgraph/infra', async importOriginal => ({
  ...(await importOriginal<typeof Infra>()),
  useService: (token: unknown) => services.get(token) ?? workspace,
}));

import { useRunLog } from './agent-run-log';
import { AgentRunSteer } from './agent-run-steer';

const run = (overrides: Partial<AgentRun> = {}): AgentRun => ({
  id: 'run-1',
  agentId: 'agent-1',
  agentName: 'Worker',
  targetKind: 'block',
  docId: 'doc-1',
  blockId: 'block-1',
  status: 'running',
  startedAt: 0,
  remoteJobId: 'job-1',
  deviceKey: 'cloud',
  ...overrides,
});

afterEach(() => {
  cleanup();
  services.clear();
});

const type = (text: string) => {
  const input = screen.getByTestId<HTMLTextAreaElement>(
    'agent-run-steer-input'
  );
  fireEvent.change(input, { target: { value: text } });
  return input;
};

describe('AgentRunSteer', () => {
  test('opens the new run a message to an ended one started', async () => {
    const send = vi.fn(async () => ({ kind: 'continued', runId: 'run-2' }));
    services.set(RunContinueService, { send });
    const onContinued = vi.fn();
    render(<AgentRunSteer run={run()} steers={[]} onContinued={onContinued} />);
    const input = type(' Merge the PR ');
    fireEvent.click(screen.getByTestId('agent-run-steer-send'));
    await waitFor(() => expect(onContinued).toHaveBeenCalledWith('run-2'));
    expect(send).toHaveBeenCalledWith(run(), 'Merge the PR');
    expect(input.value).toBe('');
  });

  test('keeps the message when it could not be sent', async () => {
    services.set(RunContinueService, {
      send: async () => {
        throw new Error('Worker has been deleted');
      },
    });
    render(<AgentRunSteer run={run()} steers={[]} onContinued={vi.fn()} />);
    const input = type('Merge the PR');
    fireEvent.click(screen.getByTestId('agent-run-steer-send'));
    await screen.findByText('Worker has been deleted');
    expect(input.value).toBe('Merge the PR');
  });

  test('keeps what is typed as the run ends, and says what sending does', () => {
    services.set(RunContinueService, { send: vi.fn() });
    const steers = [
      { id: 's1', text: 'Skip tests', createdAt: 1, deliveredAt: null },
    ];
    const { rerender } = render(
      <AgentRunSteer run={run()} steers={steers} onContinued={vi.fn()} />
    );
    const input = type('Merge the PR');
    rerender(
      <AgentRunSteer
        run={run({ status: 'done' })}
        steers={steers}
        onContinued={vi.fn()}
      />
    );
    expect(input.value).toBe('Merge the PR');
    expect(screen.getByTestId('agent-run-steer-send').textContent).toContain(
      'Start a new run'
    );
    expect(screen.getByTestId('agent-run-steer-waiting').textContent).toBe(
      'Not delivered, the run ended first: Skip tests'
    );
  });
});

describe('useRunLog', () => {
  const follow = (row: AgentRun) => {
    const settleFromJob = vi.fn();
    const ended = { id: 'job-1', status: 'done', result: 'ok' };
    services.set(AgentExecutorService, { settleFromJob });
    services.set(AgentRunSessionService, { sessions$: new LiveData([]) });
    services.set(RemoteAgentRunnerService, {
      watch: async function* () {
        yield { job: ended, logDelta: 'log' };
      },
      movedFromLog: async () => '',
    });
    const { result } = renderHook(() => useRunLog(row));
    return { result, settleFromJob, ended };
  };

  test('a row still saying running is settled once its job has ended', async () => {
    const row = run();
    const { settleFromJob, ended } = follow(row);
    await waitFor(() =>
      expect(settleFromJob).toHaveBeenCalledWith('run-1', ended)
    );
  });

  test('a row that has ended is left as it was recorded', async () => {
    const row = run({ status: 'done' });
    const { result, settleFromJob } = follow(row);
    await waitFor(() => expect(result.current.jobStatus).toBe('done'));
    expect(settleFromJob).not.toHaveBeenCalled();
  });

  test("carries the job's decision log, kept through a read without it", async () => {
    const logged = [
      {
        id: 'd1',
        decision: 'Use the 2024 price list',
        why: 'The 2025 one is not out yet.',
        evidence: 'https://example.com/prices',
        result: null,
        at: 1,
      },
    ];
    let reads = 0;
    services.set(AgentExecutorService, { settleFromJob: vi.fn() });
    services.set(AgentRunSessionService, { sessions$: new LiveData([]) });
    services.set(RemoteAgentRunnerService, {
      watch: async function* () {
        yield {
          job: { id: 'job-1', status: 'running', decisions: logged },
          logDelta: 'a',
        };
        reads += 1;
        // An older server's read leaves the field out.
        yield { job: { id: 'job-1', status: 'done' }, logDelta: 'b' };
        reads += 1;
      },
      movedFromLog: async () => '',
    });
    const { result } = renderHook(() => useRunLog(run({ status: 'done' })));
    await waitFor(() => expect(reads).toBe(2));
    await waitFor(() => expect(result.current.jobStatus).toBe('done'));
    expect(result.current.decisions).toEqual(logged);
  });

  test('a run in this browser has no decision log', async () => {
    services.set(AgentRunSessionService, { sessions$: new LiveData([]) });
    services.set(AgentRunLogsStore, { get: async () => 'local log' });
    const { result } = renderHook(() =>
      useRunLog(run({ remoteJobId: undefined, status: 'done' }))
    );
    await waitFor(() => expect(result.current.log).toBe('local log'));
    expect(result.current.decisions).toEqual([]);
  });
});
