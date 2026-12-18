/**
 * @vitest-environment happy-dom
 */
import { Framework } from '@notesgraph/infra';
import { describe, expect, test, vi } from 'vitest';

import { type AgentRun, AgentRunsStore } from '../stores/agent-runs';
import { type AutomationRun, AutomationsService } from './automations';
import { automationOutcome, LinkedRunsService } from './linked-runs';

const automationRun = (over: Partial<AutomationRun> = {}): AutomationRun =>
  ({
    id: 'ar1',
    versionId: 'v1',
    target: 'cloud',
    trigger: { type: 'manual' },
    status: 'running',
    attempt: 1,
    output: null,
    error: null,
    jobId: null,
    ...over,
  }) as AutomationRun;

const row = (over: Partial<AgentRun>): AgentRun => ({
  id: 'row',
  agentId: 'a',
  agentName: 'A',
  targetKind: 'block',
  docId: 'd1',
  blockId: 'b1',
  status: 'running',
  startedAt: 1,
  ...over,
});

const setup = (running: AgentRun[]) => {
  const store = {
    runningRuns: vi.fn(() => running),
    finish: vi.fn(),
    startLinked: vi.fn(() => 'new-row'),
  };
  const automations = {
    runNow: vi.fn(async () => automationRun({ id: 'ar9' })),
    run: vi.fn(async (_id: string, runId: string) =>
      automationRun({
        id: runId,
        status: runId === 'ended' ? 'succeeded' : 'running',
      })
    ),
  };
  const framework = new Framework();
  framework
    .store(AgentRunsStore, store as unknown as AgentRunsStore)
    .service(AutomationsService, automations as unknown as AutomationsService)
    .service(LinkedRunsService, [AgentRunsStore, AutomationsService]);
  return {
    service: framework.provider().get(LinkedRunsService),
    store,
    automations,
  };
};

describe('automation runs on a line', () => {
  test('a run ends its row as the run ended', () => {
    expect(automationOutcome(automationRun({ status: 'queued' }))).toBeNull();
    expect(automationOutcome(automationRun())).toBeNull();
    expect(
      automationOutcome(automationRun({ status: 'succeeded', output: 'ok' }))
    ).toEqual({ status: 'done', steps: 0, output: 'ok' });
    expect(
      automationOutcome(
        automationRun({ status: 'succeeded', output: { saved: 2 } })
      )
    ).toEqual({ status: 'done', steps: 0, output: '{"saved":2}' });
    expect(automationOutcome(automationRun({ status: 'cancelled' }))).toEqual({
      status: 'cancelled',
      steps: 0,
    });
    expect(automationOutcome(automationRun({ status: 'timed_out' }))).toEqual({
      status: 'error',
      steps: 0,
      error: 'It ran out of time.',
    });
    expect(
      automationOutcome(automationRun({ status: 'failed', error: 'boom' }))
    ).toEqual({ status: 'error', steps: 0, error: 'boom' });
  });

  test('starting records one run with what the server started', async () => {
    const { service, store, automations } = setup([]);
    const target = { kind: 'block' as const, docId: 'd1', blockId: 'b1' };
    await service.startAutomation(
      { id: 'au1', name: 'Clip it' },
      { docId: 'd1' },
      target,
      'a line'
    );
    expect(automations.runNow).toHaveBeenCalledWith('au1', { docId: 'd1' });
    expect(store.startLinked).toHaveBeenCalledWith(
      {
        kind: 'automation',
        name: 'Clip it',
        automationId: 'au1',
        automationRunId: 'ar9',
      },
      target,
      'a line'
    );
  });

  test('a start the server refuses records nothing', async () => {
    const { service, store, automations } = setup([]);
    automations.runNow.mockRejectedValueOnce(new Error('Not deployed'));
    await expect(
      service.startAutomation({ id: 'au1', name: 'Clip it' }, null, {
        kind: 'block',
        docId: 'd1',
        blockId: 'b1',
      })
    ).rejects.toThrow('Not deployed');
    expect(store.startLinked).not.toHaveBeenCalled();
  });

  test('reconcile settles only automation rows whose run ended', async () => {
    const { service, store, automations } = setup([
      row({ id: 'agent-run', remoteJobId: 'job1' }),
      row({ id: 'plan-step', remoteJobId: 'job2', planRunId: 'p1' }),
      row({
        id: 'going',
        kind: 'automation',
        automationId: 'au1',
        automationRunId: 'going',
      }),
      row({
        id: 'done',
        kind: 'automation',
        automationId: 'au1',
        automationRunId: 'ended',
      }),
    ]);
    await service.reconcile();
    expect(automations.run).toHaveBeenCalledTimes(2);
    expect(store.finish.mock.calls.map(([id]) => id)).toEqual(['done']);
  });

  test('a server that cannot be reached leaves the row running', async () => {
    const { service, store, automations } = setup([
      row({
        id: 'going',
        kind: 'automation',
        automationId: 'au1',
        automationRunId: 'ended',
      }),
    ]);
    automations.run.mockRejectedValueOnce(new Error('offline'));
    await service.reconcile();
    expect(store.finish).not.toHaveBeenCalled();
  });
});
