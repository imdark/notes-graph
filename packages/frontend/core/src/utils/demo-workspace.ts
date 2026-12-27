import dayjs from 'dayjs';

import { AgentRunLogsStore } from '../modules/agents/stores/agent-run-logs';
import { WorkspaceDBService } from '../modules/db/services/db';
import { DEMO_IDS, seedDemoContent } from '../modules/demo-mode/seed';
import { DocsService } from '../modules/doc/services/docs';
import type {
  WorkspaceMetadata,
  WorkspacesService,
} from '../modules/workspace';

const DEMO_WORKSPACE_NAME = 'Demo';
const DEMO_WORKSPACE_KEY = 'notesgraph-demo-workspace-id';

/**
 * The local "Demo" workspace, for recording the app without anyone's own
 * notes. Made the way buildShowcaseWorkspace makes the first workspace, the
 * first time; found again after that by the id kept in local storage; and
 * given back any demo note that has gone missing (see seedDemoContent).
 * Being local, none of it reaches the server.
 */
export async function openDemoWorkspace(workspacesService: WorkspacesService) {
  await workspacesService.list.waitForRevalidation();
  const knownId = localStorage.getItem(DEMO_WORKSPACE_KEY);
  let meta: WorkspaceMetadata | undefined =
    workspacesService.list.workspaces$.value.find(
      w => w.id === knownId && w.flavour === 'local'
    );
  if (!meta) {
    meta = await workspacesService.create('local', async docCollection => {
      docCollection.meta.initialize();
      docCollection.doc.getMap('meta').set('name', DEMO_WORKSPACE_NAME);
    });
    localStorage.setItem(DEMO_WORKSPACE_KEY, meta.id);
  }

  const { workspace, dispose } = workspacesService.open({ metadata: meta });
  try {
    await workspace.engine.doc.waitForDocReady(workspace.id);
    const dbService = workspace.scope.get(WorkspaceDBService);
    const { docProperties, projects, agents } = dbService.db;
    const { agentRuns } = dbService.userdataDB$.value;
    // Seeding writes only what is missing, so it has to see what is stored.
    // Loaded, not ready: an empty table (a new workspace) is never ready.
    await Promise.all(
      [docProperties, projects, agents, agentRuns].map(table =>
        table.isLoading$.waitFor(loading => !loading)
      )
    );
    // An earlier journal day is read for the to-do its run points at.
    const docsService = workspace.scope.get(DocsService);
    const journal = workspace.docCollection.meta.getDocMeta(DEMO_IDS.journalDoc)
      ? docsService.open(DEMO_IDS.journalDoc)
      : null;
    try {
      await journal?.doc.waitForSyncReady();
      const logs = workspace.scope.get(AgentRunLogsStore);
      await seedDemoContent(
        {
          docCollection: workspace.docCollection,
          // None of its own: this workspace's getStore adds the store
          // extensions, set up with its feature flags. A second copy set up
          // without them registers StoreExtensionManager twice, and opening
          // a note throws DuplicateServiceDefinitionError.
          extensions: [],
          docProperties,
          projects,
          agents,
          agentRuns,
          saveRunLog: (runId, text) => logs.put(runId, text),
        },
        { today: dayjs().format('YYYY-MM-DD'), now: Date.now() }
      );
    } finally {
      journal?.release();
    }
  } finally {
    dispose();
  }

  return { meta, defaultDocId: DEMO_IDS.journalDoc };
}
