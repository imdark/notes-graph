/**
 * @vitest-environment happy-dom
 */

import { TestWorkspace } from '@blocksuite/notesgraph/store/test';
import { LiveData } from '@notesgraph/infra';
import { beforeEach, describe, expect, test, vi } from 'vitest';

import { AgentRunLogsStore } from '../../modules/agents/stores/agent-run-logs';
import { WorkspaceDBService } from '../../modules/db/services/db';
import { DEMO_IDS } from '../../modules/demo-mode/seed';
import { DocsService } from '../../modules/doc/services/docs';
import type {
  WorkspaceMetadata,
  WorkspacesService,
} from '../../modules/workspace';
import { openDemoWorkspace } from '../demo-workspace';

/**
 * A DB table as a new workspace has it: read from storage (loaded) but,
 * being empty, never "ready".
 */
const table = () => {
  const rows = new Map<string, Record<string, unknown>>();
  return {
    rows,
    get: (id: string) => rows.get(id),
    create: (row: { id: string }) => {
      rows.set(row.id, { ...row });
      return row;
    },
    isLoading$: new LiveData(false),
    isReady$: new LiveData(false),
  };
};

const setup = () => {
  const docCollection = new TestWorkspace({ id: 'demo-ws' });
  const tables = {
    docProperties: table(),
    projects: table(),
    agents: table(),
    agentRuns: table(),
  };
  const logs = new Map<string, string>();
  const services = new Map<unknown, unknown>([
    [
      WorkspaceDBService,
      {
        db: {
          docProperties: tables.docProperties,
          projects: tables.projects,
          agents: tables.agents,
        },
        userdataDB$: new LiveData({ agentRuns: tables.agentRuns }),
      },
    ],
    [
      DocsService,
      {
        open: () => ({
          doc: { waitForSyncReady: async () => {} },
          release: () => {},
        }),
      },
    ],
    [
      AgentRunLogsStore,
      { put: async (id: string, text: string) => void logs.set(id, text) },
    ],
  ]);
  const workspace = {
    id: 'demo-ws',
    docCollection,
    engine: { doc: { waitForDocReady: async () => {} } },
    scope: { get: (token: unknown) => services.get(token) },
  };
  const workspaces$ = new LiveData<WorkspaceMetadata[]>([
    { id: 'mine', flavour: 'notesgraph-cloud' },
  ]);
  const create = vi.fn(
    async (
      flavour: string,
      init: (collection: TestWorkspace) => Promise<void>
    ) => {
      await init(docCollection);
      const meta = { id: 'demo-ws', flavour };
      workspaces$.next([...workspaces$.value, meta]);
      return meta;
    }
  );
  const workspacesService = {
    list: { waitForRevalidation: async () => {}, workspaces$ },
    create,
    open: () => ({ workspace, dispose: () => {} }),
  } as unknown as WorkspacesService;
  return { workspacesService, create, docCollection, tables, logs };
};

beforeEach(() => {
  localStorage.clear();
});

describe('openDemoWorkspace', () => {
  test('makes a local Demo workspace, seeds it and opens its journal day', async () => {
    const { workspacesService, create, docCollection, tables, logs } = setup();

    const opened = await openDemoWorkspace(workspacesService);

    expect(create).toHaveBeenCalledTimes(1);
    expect(create.mock.calls[0][0]).toBe('local');
    expect(docCollection.doc.getMap('meta').get('name')).toBe('Demo');
    expect(opened).toEqual({
      meta: { id: 'demo-ws', flavour: 'local' },
      defaultDocId: DEMO_IDS.journalDoc,
    });
    for (const id of [
      DEMO_IDS.projectDoc,
      DEMO_IDS.journalDoc,
      DEMO_IDS.researchDoc,
    ]) {
      expect(docCollection.meta.getDocMeta(id)).toBeDefined();
    }
    expect(tables.agents.rows.has(DEMO_IDS.researchAgent)).toBe(true);
    expect(tables.projects.rows.has(DEMO_IDS.project)).toBe(true);
    expect(tables.agentRuns.rows.has(DEMO_IDS.run)).toBe(true);
    expect(logs.has(DEMO_IDS.run)).toBe(true);
  });

  test('opens the same workspace the next time, and adds nothing to it', async () => {
    const { workspacesService, create, docCollection, tables } = setup();
    await openDemoWorkspace(workspacesService);
    const docs = docCollection.meta.docMetas.length;
    const runs = tables.agentRuns.rows.size;

    await openDemoWorkspace(workspacesService);

    expect(create).toHaveBeenCalledTimes(1);
    expect(docCollection.meta.docMetas).toHaveLength(docs);
    expect(tables.agentRuns.rows.size).toBe(runs);
  });
});
