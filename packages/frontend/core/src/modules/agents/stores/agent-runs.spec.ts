import { Framework, LiveData } from '@notesgraph/infra';
import { of } from 'rxjs';
import { describe, expect, test } from 'vitest';

import { WorkspaceDBService } from '../../db';
import { AgentRunLogsStore } from './agent-run-logs';
import { AgentRunsStore, formatRunCost } from './agent-runs';

/** A runs store over an in-memory table, counting the writes it makes. */
const setup = (rows: Record<string, Record<string, unknown>>) => {
  let writes = 0;
  const table = {
    get: (id: string) => rows[id],
    update: (id: string, patch: Record<string, unknown>) => {
      writes++;
      rows[id] = { ...rows[id], ...patch };
    },
    find: () => Object.values(rows),
    create: (row: Record<string, unknown>) => {
      const id = `r${Object.keys(rows).length + 1}`;
      rows[id] = { ...row, id };
      return rows[id];
    },
  };
  const framework = new Framework();
  framework
    .service(WorkspaceDBService, {
      userdataDB$: new LiveData({ agentRuns: table }),
    } as any)
    .store(AgentRunLogsStore, {} as any)
    .store(AgentRunsStore, [WorkspaceDBService, AgentRunLogsStore]);
  const store = framework.provider().get(AgentRunsStore);
  return { store, rows, writes: () => writes };
};

describe('formatRunCost', () => {
  test('shows cents, and less than a cent as <$0.01', () => {
    expect(formatRunCost(0.42)).toBe('$0.42');
    expect(formatRunCost(3.2)).toBe('$3.20');
    expect(formatRunCost(0.004)).toBe('<$0.01');
    expect(formatRunCost(0)).toBe('<$0.01');
  });
});

describe('AgentRunsStore usage', () => {
  test('finish keeps what the run cost', () => {
    const { store, rows } = setup({ r1: { id: 'r1', startedAt: 0 } });
    store.finish(
      'r1',
      {
        status: 'done',
        steps: 2,
        output: 'ok',
        usage: { costUsd: 0.42, tokens: 900 },
      },
      1000
    );
    expect(rows.r1).toMatchObject({
      status: 'done',
      costUsd: 0.42,
      tokens: 900,
    });
  });

  test('finish without a reported cost leaves an earlier one in place', () => {
    const { store, rows } = setup({
      r1: { id: 'r1', startedAt: 0, costUsd: 0.1 },
    });
    store.finish(
      'r1',
      { status: 'cancelled', steps: 1, usage: { costUsd: null } },
      1000
    );
    expect(rows.r1.costUsd).toBe(0.1);
  });

  test('a run that finishes waits for review until it is approved', () => {
    const { store, rows } = setup({
      r1: { id: 'r1', startedAt: 0, status: 'running' },
      r2: { id: 'r2', startedAt: 0, status: 'running' },
      r3: { id: 'r3', startedAt: 0, status: 'running' },
    });
    store.finish('r1', { status: 'done', steps: 1, output: 'ok' }, 1000);
    store.finish('r2', { status: 'error', steps: 1, error: 'no' }, 1000);
    store.finish('r3', { status: 'cancelled', steps: 1 }, 1000);
    expect(rows.r1.reviewPending).toBe(true);
    expect(rows.r2.reviewPending).toBe(false);
    expect(rows.r3.reviewPending).toBe(false);

    store.settleReview('r1');
    expect(rows.r1.reviewPending).toBe(false);
  });

  test('a run that ended long ago and is settled again is not put up for review', () => {
    const { store, rows } = setup({
      r1: { id: 'r1', startedAt: 0, status: 'done' },
    });
    store.finish('r1', { status: 'done', steps: 1, output: 'ok' }, 1000);
    expect(rows.r1.reviewPending).toBeFalsy();
  });

  test('a new run of the agent on the note takes over the earlier review', () => {
    const { store, rows } = setup({
      r1: {
        id: 'r1',
        agentId: 'a',
        docId: 'd',
        startedAt: 0,
        reviewPending: true,
      },
      r2: {
        id: 'r2',
        agentId: 'b',
        docId: 'd',
        startedAt: 0,
        reviewPending: true,
      },
    });
    store.start({ id: 'a', name: 'A' }, { kind: 'doc', docId: 'd' });
    expect(rows.r1.reviewPending).toBe(false);
    expect(rows.r2.reviewPending).toBe(true);
  });

  test('setUsage writes only when the numbers change', () => {
    const { store, rows, writes } = setup({ r1: { id: 'r1', startedAt: 0 } });
    store.setUsage('r1', { costUsd: 0.2, tokens: 10 });
    store.setUsage('r1', { costUsd: 0.2, tokens: 10 });
    store.setUsage('r1', { costUsd: null, tokens: undefined });
    expect(writes()).toBe(1);
    expect(rows.r1).toMatchObject({ costUsd: 0.2, tokens: 10 });
  });
});

describe('AgentRunsStore ask chats', () => {
  const parent = {
    id: 'p',
    agentId: 'a',
    agentName: 'Doer',
    targetKind: 'block',
    docId: 'd',
    blockId: 'b',
    title: 'Fix the bug',
    status: 'error',
    startedAt: 0,
    harness: 'remote',
    deviceKey: 'mac',
  } as const;

  test('a chat is its own row about the run, on no blocks', () => {
    const { store, rows } = setup({ p: { ...parent } });
    const id = store.startAsk(parent);
    expect(rows[id]).toMatchObject({
      kind: 'ask',
      parentRunId: 'p',
      targetKind: 'ask',
      docId: 'd',
      title: 'Ask: Fix the bug',
      status: 'running',
      harness: 'remote',
    });
    expect(rows[id].blockId).toBeUndefined();
    expect(store.latestAsk('p')?.id).toBe(id);
    expect(store.targetOf(rows[id] as any)).toBeNull();
  });

  test('a chat keeps its error and is never put up for review', () => {
    const { store, rows } = setup({ p: { ...parent } });
    const id = store.startAsk(parent);
    store.finish(id, { status: 'error', steps: 0, error: 'Model offline' });
    expect(rows[id]).toMatchObject({ status: 'error', error: 'Model offline' });

    expect(store.resumeAsk(id)).toBe(true);
    expect(rows[id]).toMatchObject({ status: 'running', error: undefined });
    store.finish(id, { status: 'done', steps: 1, output: 'Because…' });
    expect(rows[id]).toMatchObject({ status: 'done', summary: 'Because…' });
    expect(rows[id].reviewPending).toBe(false);
  });

  test('a deleted chat cannot be resumed', () => {
    const { store } = setup({ p: { ...parent } });
    expect(store.resumeAsk('gone')).toBe(false);
    expect(store.latestAsk('p')).toBeUndefined();
  });
});

describe('AgentRunsStore runs it did not start', () => {
  const withStorage = () => {
    const data = new Map<string, string>();
    (globalThis as any).localStorage = {
      getItem: (k: string) => data.get(k) ?? null,
      setItem: (k: string, v: string) => data.set(k, v),
    };
    return () => delete (globalThis as any).localStorage;
  };

  test('adopt records a device job as a run on its note, from when it was queued', () => {
    const { store, rows } = setup({});
    const id = store.adopt({
      id: 'job-9',
      agentId: 'subtask-workflow',
      agentName: 'Subtask (wf task)',
      deviceKey: 'cloud',
      title: 'CLOUD-150 Lift the sheet',
      targetKind: 'block',
      docId: 'journal',
      blockId: 'todo-1',
      createdAt: 1_795_000_000,
    });
    expect(rows[id]).toMatchObject({
      status: 'running',
      remoteJobId: 'job-9',
      deviceKey: 'cloud',
      docId: 'journal',
      blockId: 'todo-1',
      title: 'CLOUD-150 Lift the sheet',
      startedAt: 1_795_000_000_000,
    });
  });

  test("a plan step's job is a run that keeps its plan run, reviewed at the plan's gates", () => {
    const { store, rows } = setup({});
    const id = store.adopt({
      id: 'job-step',
      agentId: 'plan:Software factory:builder',
      agentName: 'Software factory: builder',
      deviceKey: 'mac',
      docId: 'd',
      blockId: 'b',
      createdAt: 1_795_000_000,
      planRunId: 'plan-run-1',
    });
    expect(rows[id]).toMatchObject({
      remoteJobId: 'job-step',
      planRunId: 'plan-run-1',
      adopted: true,
    });
    store.finish(id, { status: 'done', steps: 3, output: 'Built it' });
    expect(rows[id]).toMatchObject({ status: 'done', summary: 'Built it' });
    expect(rows[id].reviewPending).toBe(false);
  });

  test('an automation run started on a line is a row, never up for review', () => {
    const { store, rows } = setup({});
    const id = store.startLinked(
      {
        kind: 'automation',
        name: 'Clip it',
        automationId: 'au1',
        automationRunId: 'ar1',
      },
      { kind: 'block', docId: 'd', blockId: 'b' },
      '  Clip   this page '
    );
    expect(rows[id]).toMatchObject({
      kind: 'automation',
      agentId: 'automation:au1',
      agentName: 'Clip it',
      automationId: 'au1',
      automationRunId: 'ar1',
      blockId: 'b',
      title: 'Clip this page',
      status: 'running',
    });
    store.finish(id, { status: 'done', steps: 0, output: 'Saved' });
    expect(rows[id].reviewPending).toBe(false);
  });

  test('reattach gives a lost start its job and counts it as running again', () => {
    const { store, rows } = setup({
      r1: {
        id: 'r1',
        status: 'error',
        error: 'Network error: timeout after 15000ms',
        durationMs: 15_000,
        startedAt: 0,
      },
    });
    store.reattach('r1', 'job-1', 'laptop');
    expect(rows.r1).toMatchObject({
      status: 'running',
      remoteJobId: 'job-1',
      deviceKey: 'laptop',
      error: undefined,
      durationMs: undefined,
    });
  });

  const job = {
    id: 'job-1',
    agentId: 'a',
    agentName: 'Doer',
    deviceKey: 'mac',
    docId: 'd',
    createdAt: 1_795_000_000,
  };

  /** One synced table, as the desktop and the phone both see it. */
  const synced = (rows: Record<string, Record<string, unknown>>) => {
    const { store } = setup(rows);
    const table = (store as any).table;
    table.find$ = () => of(Object.values(rows));
    table.delete = (id: string) => delete rows[id];
    const deletedLogs: string[] = [];
    (store as any).logsStore = {
      delete: async (ids: string[]) => deletedLogs.push(...ids),
    };
    return { store, deletedLogs };
  };

  test('a job two devices both took on is listed once, and one row is dropped', () => {
    const restore = withStorage();
    try {
      const rows: Record<string, Record<string, unknown>> = {};
      const { store: desktop } = synced(rows);
      const { store: phone, deletedLogs } = synced(rows);
      // Each looked before the other's row had synced.
      const first = desktop.adopt(job);
      const second = phone.adopt(job);
      expect(Object.keys(rows)).toHaveLength(2);

      expect(desktop.watchRuns().value.map(run => run.id)).toEqual([first]);

      phone.dropDuplicateJobs();
      expect(Object.keys(rows)).toEqual([first]);
      expect(deletedLogs).toEqual([second]);
      // Still shown from its kept row, so it must not count as deleted.
      expect(desktop.dismissedJobIds().size).toBe(0);
    } finally {
      restore();
    }
  });

  test('the row that started a job is kept over one taken on, and chats follow it', () => {
    const rows: Record<string, Record<string, unknown>> = {
      a1: {
        id: 'a1',
        remoteJobId: 'job-1',
        adopted: true,
        status: 'running',
        startedAt: 0,
      },
      z9: { id: 'z9', remoteJobId: 'job-1', status: 'running', startedAt: 0 },
      ask: { id: 'ask', kind: 'ask', parentRunId: 'a1', startedAt: 1 },
      other: { id: 'other', remoteJobId: 'job-2', startedAt: 0 },
    };
    const { store } = synced(rows);
    store.dropDuplicateJobs();
    expect(Object.keys(rows).sort()).toEqual(['ask', 'other', 'z9']);
    expect(rows.ask.parentRunId).toBe('z9');
  });

  test("deleting a run remembers its job, so it isn't taken on again", () => {
    const restore = withStorage();
    try {
      const rows: Record<string, Record<string, unknown>> = {
        r1: { id: 'r1', remoteJobId: 'job-1', startedAt: 0 },
        r2: { id: 'r2', startedAt: 0 },
      };
      const { store } = setup(rows);
      (store as any).table.delete = (id: string) => delete rows[id];
      (store as any).logsStore = { delete: async () => {} };
      store.delete(['r1', 'r2']);
      expect([...store.dismissedJobIds()]).toEqual(['job-1']);
      expect(rows).toEqual({});
    } finally {
      restore();
    }
  });
});
