import { MarkdownTransformer } from '@blocksuite/notesgraph/widgets/linked-doc';
import { getStoreManager } from '@notesgraph/core/blocksuite/manager/store';
import { Service } from '@notesgraph/infra';

import { DocsService } from '../../doc';
import {
  getNotesGraphWorkspaceSchema,
  type WorkspaceMetadata,
  type WorkspacesService,
} from '../../workspace';
import { addPlayableVideos, isPlayableMedia } from '../utils/playable-video';

export interface ClipperInput {
  title: string;
  contentMarkdown: string;
  contentHtml: string;
  attachments: Record<string, Blob>;
  /** The page the content was clipped from, when the clipper sends it. */
  sourceUrl?: string;
  /** YouTube players the page had (iframe src), kept as players in the note. */
  videoEmbeds?: string[];
  workspace?: 'select-by-user' | 'last-open-workspace';
  /**
   * Set on the first message of a clip: just the title and link, so the note
   * exists straight away. The page content follows in a second message,
   * which {@link ImportClipperService.fillClippedDoc} writes into that note.
   */
  pending?: boolean;
}

/**
 * Video and audio go into the note as players (see addPlayableVideos); the
 * rest, images mostly, through the markdown import.
 */
function splitAttachments(attachments: Record<string, Blob> = {}) {
  const media: Record<string, Blob> = {};
  const assets: Record<string, Blob> = {};
  for (const [key, blob] of Object.entries(attachments)) {
    (isPlayableMedia(blob) ? media : assets)[key] = blob;
  }
  return { media, assets };
}

function playableVideosOf(input: ClipperInput, media: Record<string, Blob>) {
  return {
    sourceUrl: input.sourceUrl,
    title: input.title,
    videoEmbeds: input.videoEmbeds,
    media,
  };
}

/** How long a clip's note may take to show up in a reopened workspace. */
const FILL_WAIT_MS = 60_000;

export class ImportClipperService extends Service {
  constructor(private readonly workspacesService: WorkspacesService) {
    super();
  }

  /** Replaces the body of a note made from a pending clip with the full clip. */
  async fillClippedDoc(
    workspaceMetadata: WorkspaceMetadata,
    docId: string,
    clipperInput: ClipperInput
  ) {
    const { workspace, dispose: disposeWorkspace } =
      this.workspacesService.open({
        metadata: workspaceMetadata,
      });
    const docsService = workspace.scope.get(DocsService);
    try {
      // The workspace the note was made in has been closed by now when the
      // page took a while to read (a video download does), and a workspace
      // just opened lists no notes until its root doc has loaded.
      await workspace.engine.doc.waitForDocReady(workspace.id);
      await docsService.list
        .doc$(docId)
        .waitForNonNull(AbortSignal.timeout(FILL_WAIT_MS));
    } catch (err) {
      disposeWorkspace();
      throw err;
    }
    const { doc, release } = docsService.open(docId);
    try {
      // The page's own title can differ from the tab title the note got.
      await docsService.changeDocTitle(docId, clipperInput.title);
      await doc.waitForSyncReady();
      const store = doc.blockSuiteDoc;
      const note = store.getBlocksByFlavour('notesgraph:note')[0];
      if (!note) throw new Error('Clipped note has no body');
      store.transact(() => {
        // Copy first: deleting a block mutates `children`.
        for (const child of note.model.children.slice()) {
          store.deleteBlock(child);
        }
      });
      const { media, assets } = splitAttachments(clipperInput.attachments);
      await MarkdownTransformer.importMarkdownToBlock({
        doc: store,
        blockId: note.id,
        markdown: clipperInput.contentMarkdown,
        assets,
        extensions: getStoreManager().config.init().value.get('store'),
      });
      await addPlayableVideos(
        store,
        note.id,
        playableVideosOf(clipperInput, media)
      );
      workspace.engine.doc.addPriority(docId, 100);
      await workspace.engine.doc.waitForSynced(docId);
    } finally {
      release();
      disposeWorkspace();
    }
  }

  async importToWorkspace(
    workspaceMetadata: WorkspaceMetadata,
    clipperInput: ClipperInput
  ) {
    const { workspace, dispose: disposeWorkspace } =
      this.workspacesService.open({
        metadata: workspaceMetadata,
      });
    await workspace.engine.doc.waitForDocReady(workspace.id); // wait for root doc ready
    const { media, assets } = splitAttachments(clipperInput.attachments);
    const docId = await MarkdownTransformer.importMarkdownWithAssets({
      collection: workspace.docCollection,
      schema: getNotesGraphWorkspaceSchema(),
      markdown: clipperInput.contentMarkdown,
      // Persist the clipper's captured media (images/files) as workspace blobs
      // so clipped content is archived, not dropped.
      assets,
      extensions: getStoreManager().config.init().value.get('store'),
    });
    const docsService = workspace.scope.get(DocsService);
    if (docId) {
      const { doc, release } = docsService.open(docId);
      try {
        await doc.waitForSyncReady();
        const store = doc.blockSuiteDoc;
        const note = store.getBlocksByFlavour('notesgraph:note')[0];
        if (note) {
          await addPlayableVideos(
            store,
            note.id,
            playableVideosOf(clipperInput, media)
          );
        }
      } finally {
        release();
      }
      // only support page mode for now
      await docsService.changeDocTitle(docId, clipperInput.title);
      docsService.list.setPrimaryMode(docId, 'page');
      // Marks the note as a clip, which is what offers "Compile into my
      // notes" on it, and keeps where it came from for the citation.
      docsService.list.doc$(docId).value?.updateProperties({
        clipSource: {
          url: clipperInput.sourceUrl || undefined,
          clippedAt: new Date().toISOString(),
        },
      });
      workspace.engine.doc.addPriority(workspace.id, 100);
      workspace.engine.doc.addPriority(docId, 100);
      await workspace.engine.doc.waitForSynced(workspace.id);
      await workspace.engine.doc.waitForSynced(docId);
      disposeWorkspace();
      return docId;
    } else {
      throw new Error('Failed to import doc');
    }
  }

  async importToNewWorkspace(
    flavour: string,
    workspaceName: string,
    clipperInput: ClipperInput
  ) {
    // oxlint-disable-next-line @typescript-eslint/no-non-null-assertion
    let docId: string | undefined;
    const { id: workspaceId } = await this.workspacesService.create(
      flavour,
      async docCollection => {
        docCollection.meta.initialize();
        docCollection.doc.getMap('meta').set('name', workspaceName);
        docId = await MarkdownTransformer.importMarkdownWithAssets({
          collection: docCollection,
          schema: getNotesGraphWorkspaceSchema(),
          markdown: clipperInput.contentMarkdown,
          assets: clipperInput.attachments ?? {},
          extensions: getStoreManager().config.init().value.get('store'),
        });
      }
    );

    if (!docId) {
      throw new Error('Failed to import doc');
    }
    return { workspaceId, docId };
  }
}
