/* eslint-disable rxjs/finnish -- fakes of the services, whose LiveData fields end in $ */
/**
 * @vitest-environment happy-dom
 */
import { renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, test, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  services: new Map<unknown, unknown>(),
  success: vi.fn(),
  error: vi.fn(),
}));

vi.mock('@notesgraph/component', () => ({
  notify: { success: mocks.success, error: mocks.error },
}));
vi.mock('@notesgraph/infra', () => ({
  useService: (key: unknown) => mocks.services.get(key),
}));
vi.mock('@notesgraph/core/modules/agents', () => ({
  AgentRunSessionService: 'sessions',
  AgentRunsStore: 'runs',
  AgentsService: 'agents',
  agentTargetBlockIds: () => [],
}));
vi.mock('@notesgraph/core/modules/workbench', () => ({
  WorkbenchService: 'workbench',
}));

import { useRunActions } from './use-run-actions';

const agent = { id: 'a1', name: 'Coder' };
const target = { kind: 'block', docId: 'd1', blockId: 'b1' };
const run = { id: 'r1', agentId: 'a1', agentName: 'Coder', docId: 'd1' } as any;

const start = vi.fn(async () => {});
const openDoc = vi.fn();
const openSidebar = vi.fn();
const activeSidebarTab = vi.fn();

const setup = (showPanel: boolean, { busy = false, agents = [agent] } = {}) => {
  mocks.services.set('agents', { agents$: { value: agents } });
  mocks.services.set('runs', { targetOf: () => target });
  mocks.services.set('sessions', {
    start,
    queues: () => true,
    onDeviceBusy: busy,
  });
  mocks.services.set('workbench', {
    workbench: {
      openDoc,
      openSidebar,
      activeView$: { value: { activeSidebarTab } },
    },
  });
  return renderHook(() => useRunActions({ showPanel })).result.current;
};

describe('run again', () => {
  beforeEach(() => vi.clearAllMocks());

  test('from a page of runs, restarts it and stays on the page', () => {
    setup(false).retry(run);
    expect(start).toHaveBeenCalledExactlyOnceWith(agent, target);
    expect(openDoc).not.toHaveBeenCalled();
    expect(openSidebar).not.toHaveBeenCalled();
    expect(activeSidebarTab).not.toHaveBeenCalled();
    expect(mocks.success.mock.calls[0][0].title).toBe('Running Coder again');
  });

  test('says so when it has to wait for the run going on this device', () => {
    setup(false, { busy: true }).retry(run);
    expect(start).toHaveBeenCalledOnce();
    expect(mocks.success.mock.calls[0][0].title).toBe('Coder is queued');
  });

  test('from its own note, shows the run in the Agents panel', () => {
    setup(true).retry(run);
    expect(start).toHaveBeenCalledExactlyOnceWith(agent, target);
    expect(openSidebar).toHaveBeenCalledOnce();
    expect(activeSidebarTab).toHaveBeenCalledWith('agents');
    expect(openDoc).not.toHaveBeenCalled();
    expect(mocks.success).not.toHaveBeenCalled();
  });

  test('starts nothing when the agent is gone', () => {
    setup(false, { agents: [] }).retry(run);
    expect(start).not.toHaveBeenCalled();
    expect(mocks.success).not.toHaveBeenCalled();
    expect(mocks.error).toHaveBeenCalledOnce();
  });
});
