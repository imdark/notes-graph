import { MarkdownTransformer } from '@blocksuite/notesgraph/widgets/linked-doc';
import { getStoreManager } from '@notesgraph/core/blocksuite/manager/store';
import { Service } from '@notesgraph/infra';
import { catchError, firstValueFrom, of, timeout } from 'rxjs';

import { tableStorageName } from '../../db/storage-names';
import { DocsService } from '../../doc';
import { ProjectsService } from '../../projects';
import { SpecialTagsService } from '../../special-tags';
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
  /**
   * With `pending`: answer with the note an earlier clip of `sourceUrl` made,
   * if there is one, instead of making a new note. A clipper that sends this
   * stops the clip on that answer; an older one would fill the old note.
   */
  reuseExisting?: boolean;
}

/**
 * A page's address as clips of it are matched: without the `#` part, a
 * trailing slash or a case difference in the host. Null when it isn't one.
 */
export function clipUrlKey(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url.trim());
    parsed.hash = '';
    const path = parsed.pathname.replace(/\/+$/, '');
    return `${parsed.protocol}//${parsed.host.toLowerCase()}${path}${parsed.search}`;
  } catch {
    return null;
  }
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

/** What the clipper's popup offers to file a clip under. */
export interface ClipTargets {
  /** Notes the clip can be linked under, most recently edited first. */
  parents: { id: string; title: string }[];
  projects: { id: string; name: string }[];
}

/**
 * Where to file a clipped note. A field left out keeps what the note has;
 * null or '' (what the clipper sends) takes it out of its parent or project.
 */
export interface ClipFiling {
  parentId?: string | null;
  /**
   * In place of `parentId`: the title of a note to file the clip under, made
   * if no note has it.
   */
  newParentTitle?: string;
  /** The parent an earlier choice for this clip linked it under. */
  previousParentId?: string | null;
  /**
   * Sent only by clippers from before the project followed the parent. Left
   * out, a new parent puts the clip in that parent's project, and no parent
   * leaves it in none: the Inbox.
   */
  projectId?: string | null;
}

/** What filing a clip did that the clipper didn't choose itself. */
export interface ClipFiled {
  /** The note a `newParentTitle` named. */
  parentId?: string;
  /** The project the parent put the clip in, null for none. */
  project?: { id: string; name: string } | null;
}

/** How long a clip's note may take to show up in a reopened workspace. */
const FILL_WAIT_MS = 60_000;

/** The popup searches these by title; more would only slow it down. */
const MAX_PARENTS = 2000;
/** A daily note, which records a day and isn't a topic to file under. */
const DATE_TITLE = /^\d{4}-\d{2}-\d{2}$/;
/** The list of notes not to offer comes from the index, which may be busy. */
const NOT_PARENTS_WAIT_MS = 2000;
/**
 * How long to wait for the server's copy of the notes' properties, where a
 * clip made on another device is recorded, before looking at what is here.
 */
const PROPERTIES_SYNC_WAIT_MS = 5000;

export class ImportClipperService extends Service {
  constructor(private readonly workspacesService: WorkspacesService) {
    super();
  }

  /** Runs `fn` in the clip's workspace once the clipped note is listed. */
  private async withClippedDoc<T>(
    workspaceMetadata: WorkspaceMetadata,
    docId: string,
    fn: (
      workspace: ReturnType<WorkspacesService['open']>['workspace']
    ) => Promise<T>
  ) {
    const { workspace, dispose } = this.workspacesService.open({
      metadata: workspaceMetadata,
    });
    try {
      await workspace.engine.doc.waitForDocReady(workspace.id);
      await workspace.scope
        .get(DocsService)
        .list.doc$(docId)
        .waitForNonNull(AbortSignal.timeout(FILL_WAIT_MS));
      return await fn(workspace);
    } finally {
      dispose();
    }
  }

  /**
   * The note an earlier clip of `url` made in this workspace, the latest if
   * there are several, or null. Notes in the trash don't count.
   */
  async findClippedDoc(
    workspaceMetadata: WorkspaceMetadata,
    url: string
  ): Promise<string | null> {
    const key = clipUrlKey(url);
    if (!key) return null;
    const { workspace, dispose } = this.workspacesService.open({
      metadata: workspaceMetadata,
    });
    try {
      await workspace.engine.doc.waitForDocReady(workspace.id);
      // Made first: through its properties store it connects the doc the
      // notes' properties, `clipSource` among them, live in. A doc nothing
      // has connected never becomes ready.
      const docsService = workspace.scope.get(DocsService);
      const propertiesDoc = `db$${tableStorageName(
        'docProperties',
        workspaceMetadata.flavour !== 'local'
      )}`;
      // Loaded from this device first, then brought up to date from the
      // server; offline or slow, what is here will do.
      const deadline = new AbortController();
      const timer = setTimeout(() => deadline.abort(), PROPERTIES_SYNC_WAIT_MS);
      await workspace.engine.doc
        .waitForDocReady(propertiesDoc, deadline.signal)
        .then(() =>
          workspace.engine.doc.waitForSynced(propertiesDoc, deadline.signal)
        )
        .catch(() => {})
        .finally(() => clearTimeout(timer));
      let found: { id: string; clippedAt: string } | null = null;
      for (const record of docsService.list.docs$.value) {
        if (record.trash$.value) continue;
        const source = record.getProperties().clipSource;
        if (!source || clipUrlKey(source.url) !== key) continue;
        const clippedAt = source.clippedAt ?? '';
        if (!found || clippedAt > found.clippedAt) {
          found = { id: record.id, clippedAt };
        }
      }
      return found?.id ?? null;
    } finally {
      dispose();
    }
  }

  /** The notes and projects a clipped note can be filed under. */
  async listClipTargets(
    workspaceMetadata: WorkspaceMetadata,
    docId: string
  ): Promise<ClipTargets> {
    return this.withClippedDoc(workspaceMetadata, docId, async workspace => {
      const noIds = () => of(new Set<string>());
      // Journal pages, agent conversations and the like.
      const notParentIds = await firstValueFrom(
        workspace.scope
          .get(SpecialTagsService)
          .notParentIds$.pipe(
            timeout({ first: NOT_PARENTS_WAIT_MS, with: noIds }),
            catchError(noIds)
          )
      );
      const parents = workspace.scope
        .get(DocsService)
        .list.docs$.value.filter(
          record =>
            record.id !== docId &&
            !record.trash$.value &&
            !notParentIds.has(record.id)
        )
        .map(record => ({
          id: record.id,
          title: record.title$.value.trim(),
          editedAt: record.updatedAt$.value ?? record.createdAt$.value ?? 0,
        }))
        .filter(parent => parent.title && !DATE_TITLE.test(parent.title))
        .sort((a, b) => b.editedAt - a.editedAt)
        .slice(0, MAX_PARENTS)
        .map(({ id, title }) => ({ id, title }));

      const projectsService = workspace.scope.get(ProjectsService);
      await projectsService.projects.revalidate();
      const projects = (projectsService.projects.projects$.value ?? []).map(
        ({ id, name }) => ({ id, name })
      );
      return { parents, projects };
    });
  }

  /**
   * Links a clipped note under a parent note, and puts it in the parent's
   * project (or none) unless the filing names a project.
   */
  async fileClippedDoc(
    workspaceMetadata: WorkspaceMetadata,
    docId: string,
    filing: ClipFiling
  ): Promise<ClipFiled> {
    return this.withClippedDoc(workspaceMetadata, docId, async workspace => {
      const docsService = workspace.scope.get(DocsService);
      const { previousParentId } = filing;
      let parentId = filing.parentId;
      const newParentTitle = filing.newParentTitle?.trim();
      if (newParentTitle) {
        // A note that has the title is used: the clipper asks again when an
        // answer is lost, and the same choice must not make a second note.
        const wanted = newParentTitle.toLowerCase();
        const existing = docsService.list.docs$.value.find(
          record =>
            record.id !== docId &&
            !record.trash$.value &&
            record.title$.value.trim().toLowerCase() === wanted
        );
        if (existing) {
          parentId = existing.id;
        } else {
          parentId = docsService.createDoc({
            title: newParentTitle,
            primaryMode: 'page',
          }).id;
          // The root doc lists the new note.
          workspace.engine.doc.addPriority(workspace.id, 100);
          await workspace.engine.doc.waitForSynced(workspace.id);
        }
      }
      if (parentId !== undefined) {
        const changed: string[] = [];
        if (previousParentId && previousParentId !== parentId) {
          await docsService.removeLinkedDoc(previousParentId, docId);
          changed.push(previousParentId);
        }
        if (parentId) {
          // The clipper asks again when an answer is lost, and the same
          // choice must not link the note twice.
          await docsService.removeLinkedDoc(parentId, docId);
          await docsService.addLinkedDoc(parentId, docId);
          changed.push(parentId);
        }
        // The tab closes when the clip is done: the link has to be on the
        // server by then.
        for (const id of changed) {
          workspace.engine.doc.addPriority(id, 100);
          await workspace.engine.doc.waitForSynced(id);
        }
      }
      const filed: ClipFiled = newParentTitle && parentId ? { parentId } : {};
      let projectId = filing.projectId;
      if (projectId === undefined && parentId === undefined) return filed;
      const projectsService = workspace.scope.get(ProjectsService);
      await projectsService.projects.revalidate();
      if (projectId === undefined) {
        // A note is in a project by being one of its notes, as the sidebar
        // shows it; the parent's own project is the one the clip joins.
        const parentProject = parentId
          ? projectsService.getProjectForDoc(parentId)
          : undefined;
        filed.project = parentProject
          ? { id: parentProject.id, name: parentProject.name }
          : null;
        projectId = parentProject?.id ?? null;
      }
      const current = projectsService.getProjectForDoc(docId);
      if (projectId) {
        if (current?.id !== projectId) {
          await projectsService.assignDocToProject(docId, projectId);
        }
      } else if (current) {
        await projectsService.removeDocFromProject(current.id, docId);
      }
      return filed;
    });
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
