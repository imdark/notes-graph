// the following import is used to ensure the block suite editor effects are run
import '../blocksuite/block-suite-editor';

import { ZipTransformer } from '@blocksuite/notesgraph/widgets/linked-doc';
import { DebugLogger } from '@notesgraph/debug';
import { DEFAULT_WORKSPACE_NAME } from '@notesgraph/env/constant';
import onboardingUrl from '@notesgraph/templates/onboarding.zip';
import dayjs from 'dayjs';

import { getStoreManager } from '../blocksuite/manager/store';
import { AgentRunLogsStore } from '../modules/agents';
import { WorkspaceDBService } from '../modules/db';
import { DEMO_IDS, seedDemoContent } from '../modules/demo-mode/seed';
import { DocsService } from '../modules/doc';
import { OrganizeService } from '../modules/organize';
import {
  getNotesGraphWorkspaceSchema,
  type WorkspaceMetadata,
  type WorkspacesService,
} from '../modules/workspace';

export async function buildShowcaseWorkspace(
  workspacesService: WorkspacesService,
  flavour: string,
  workspaceName: string
) {
  const meta = await workspacesService.create(flavour, async docCollection => {
    docCollection.meta.initialize();
    docCollection.doc.getMap('meta').set('name', workspaceName);
    const blob = await (await fetch(onboardingUrl)).blob();

    await ZipTransformer.importDocs(
      docCollection,
      getNotesGraphWorkspaceSchema(),
      blob
    );
  });

  const { workspace, dispose } = workspacesService.open({ metadata: meta });

  await workspace.engine.doc.waitForDocReady(workspace.id);

  const docsService = workspace.scope.get(DocsService);

  // should jump to "Getting Started"
  const defaultDoc = docsService.list.docs$.value.find(p =>
    p.title$.value.startsWith('Getting Started')
  );
  const folderTutorialDoc = docsService.list.docs$.value.find(p =>
    p.title$.value.startsWith('How to use folder and Tags')
  );

  // create default organize
  if (folderTutorialDoc) {
    const organizeService = workspace.scope.get(OrganizeService);
    const folderId = organizeService.folderTree.rootFolder.createFolder(
      'First Folder',
      organizeService.folderTree.rootFolder.indexAt('after')
    );
    const firstFolderNode =
      organizeService.folderTree.folderNode$(folderId).value;
    firstFolderNode?.createLink(
      'doc',
      folderTutorialDoc.id,
      firstFolderNode.indexAt('after')
    );
  }

  dispose();

  return { meta, defaultDocId: defaultDoc?.id };
}

const logger = new DebugLogger('createFirstAppData');

export async function createFirstAppData(workspacesService: WorkspacesService) {
  if (localStorage.getItem('is-first-open') !== null) {
    return;
  }
  localStorage.setItem('is-first-open', 'false');
  const { meta, defaultDocId } = await buildShowcaseWorkspace(
    workspacesService,
    'local',
    DEFAULT_WORKSPACE_NAME
  );
  logger.info('create first workspace', defaultDocId);
  return { meta, defaultPageId: defaultDocId };
}

const DEMO_WORKSPACE_NAME = 'Demo';
const DEMO_WORKSPACE_KEY = 'notesgraph-demo-workspace-id';

/**
 * The local "Demo" workspace, for recording the app without anyone's own
 * notes: made the first time, found again after that by the id kept in local
 * storage, and given back any demo note that has gone missing (see
 * seedDemoContent). Being local, none of it reaches the server.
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
    const { docProperties, projects } = dbService.db;
    const { agentRuns } = dbService.userdataDB$.value;
    // Seeding writes only what is missing, so it has to see what is stored.
    await Promise.all(
      [docProperties, projects, agentRuns].map(table =>
        table.isReady$.waitFor(ready => ready)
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
          extensions: getStoreManager().config.init().value.get('store'),
          docProperties,
          projects,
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
