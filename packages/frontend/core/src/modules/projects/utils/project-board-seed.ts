import { addProjectBoardBlock } from '@blocksuite/notesgraph/blocks/database';
import {
  NoteDisplayMode,
  type RootBlockModel,
} from '@blocksuite/notesgraph/model';
import { Text } from '@blocksuite/notesgraph/store';
import { WorkspaceImpl } from '@notesgraph/core/modules/workspace/impls/workspace';
import { Doc as YDoc, encodeStateAsUpdate } from 'yjs';

import type { Project } from '../stores/projects';

/**
 * Who the seed's edits are by. Raise it whenever the seed changes, including
 * addProjectBoardBlock: Yjs takes two different edits with the same client id
 * and clock for one edit, and the note would then differ between devices.
 */
const SEED_CLIENT = 58601;

const DOC_ID_PREFIX = 'project-board-';

export const projectBoardDocId = (projectId: string) =>
  `${DOC_ID_PREFIX}${projectId}`;

/** Whether a note is a project's board: it sits under its project. */
export const isProjectBoardDoc = (docId: string) =>
  docId.startsWith(DOC_ID_PREFIX);

export const projectBoardTitle = (projectName: string) =>
  `${projectName} board`;

/** A stable client id for the title, clear of SEED_CLIENT. */
const titleClient = (title: string) => {
  let hash = 0;
  for (const char of title) {
    hash = (Math.imul(hash, 31) + (char.codePointAt(0) ?? 0)) >>> 0;
  }
  return 1_000_000 + (hash % 2_000_000_000);
};

/**
 * The first content of a project's board, as a Yjs update. Two devices that
 * make the board before hearing of each other write the same update, so the
 * note they end up with holds one board, not two.
 */
export function projectBoardSeed(
  project: Pick<Project, 'id' | 'name'>
): Uint8Array {
  const docId = projectBoardDocId(project.id);
  const workspace = new WorkspaceImpl({ rootDoc: new YDoc({ guid: 'seed' }) });
  workspace.meta.initialize();
  const store = workspace.createDoc(docId).getStore();
  const { spaceDoc } = store;
  spaceDoc.clientID = SEED_CLIENT;
  store.load(() => {
    store.addBlock('notesgraph:page', { id: 'page', title: new Text('') });
    store.addBlock('notesgraph:surface' as never, { id: 'surface' }, 'page');
    store.addBlock(
      'notesgraph:note',
      { id: 'note', displayMode: NoteDisplayMode.DocAndEdgeless },
      'page'
    );
    addProjectBoardBlock(store, 'note', { id: 'board', projectId: project.id });
  });

  const title = projectBoardTitle(project.name);
  spaceDoc.clientID = titleClient(title);
  (store.root as RootBlockModel).props.title.insert(title, 0);

  const update = encodeStateAsUpdate(spaceDoc);
  workspace.dispose();
  return update;
}
