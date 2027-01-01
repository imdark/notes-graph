import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { nanoid } from 'nanoid';
import * as Y from 'yjs';

import { BadRequest, EventBus } from '../../base';
import {
  addDocToRootDoc,
  createDocWithMarkdown,
  listBoardScopes,
  updateBlockText,
  updateDocProperties,
  updateDocTitle,
  updateDocWithMarkdown,
  updateRootDocMetaTitle,
  updateTaskBlock,
} from '../../native';
import { PgWorkspaceDocStorageAdapter } from './adapters/workspace';
import {
  appendAttachmentBlock,
  appendEmbedHtmlBlock,
  appendFlashcards,
  appendLinkedDocReference,
  type AttachmentSpec,
  type Flashcard,
  insertClipPlayers,
  insertTodosUnderHeading,
  insertUnderBlock,
  removeLinkedDocReferences,
  type UnderBlockItem,
  type YoutubeSpec,
} from './blocksuite-headless';
import {
  calendarEventPropertyUpdate,
  type CalendarEventRef,
  docPropertiesDocId,
  findCalendarEventNote,
} from './calendar-event-note';
import {
  capturedPropertyUpdate,
  clipParents,
  type ClipSource,
  clipSourcePropertyUpdate,
  findClipNote,
  findNoteByTitle,
} from './clip-notes';
import {
  type BlockEffect,
  blockEffect,
  docOf,
  effectOf,
  isNoChange,
} from './effect';
import { fileDocInFolders, foldersDocId } from './folders';
import {
  type LivingAnswerState,
  livingAnswerState,
  livingAnswerStateUpdate,
} from './living-answer';
import { revisionOf } from './revision';
import {
  deleteBlocks,
  type EditStamp,
  linkCodeInDoc,
  replaceTextInBlock,
} from './text-edit';

export interface CreateDocResult {
  docId: string;
}

export interface UpdateDocResult {
  success: boolean;
}

declare global {
  interface Events {
    'doc.updates.pushed': {
      spaceType: 'workspace' | 'userspace';
      spaceId: string;
      docId: string;
      updates: Uint8Array[];
      timestamp: number;
      editor?: string;
    };
  }
}

/**
 * Markdown the converter refuses is bad input, not a server fault.
 *
 * The native parser signals it with `unsupported_markdown:<what>` through a
 * generic napi failure, which would otherwise be reported as a 500 — so a
 * caller sending a footnote got "An internal error occurred" and no way to
 * know which part of their document was the problem.
 *
 * `BadRequest`, not Nest's `BadRequestException`: the global filter's
 * `mapAnyError` passes through only UserFriendlyError, NotFoundException,
 * ZodError and HttpError, and turns anything else — a plain HttpException
 * included — into a 500. Throwing the Nest exception here looked right, and
 * still surfaced as "an internal error occurred".
 */
function asClientError<T>(run: () => T): T {
  try {
    return run();
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const match = /unsupported_markdown:(\w+)/.exec(message);
    if (match) {
      throw new BadRequest(
        `This markdown uses ${match[1]}, which documents can't represent yet.`
      );
    }
    throw error;
  }
}

@Injectable()
export class DocWriter {
  private readonly logger = new Logger(DocWriter.name);

  constructor(
    private readonly storage: PgWorkspaceDocStorageAdapter,
    private readonly event: EventBus
  ) {}

  /**
   * Creates a new document from markdown content.
   *
   * @param workspaceId - The workspace ID
   * @param title - The document title
   * @param markdown - The markdown content (body only)
   * @param editorId - Optional editor ID for tracking
   * @returns The created document ID
   */
  async createDoc(
    workspaceId: string,
    title: string,
    markdown: string,
    editorId?: string
  ): Promise<CreateDocResult> {
    // Fetch workspace root doc first - reject if not found
    // The root doc (docId = workspaceId) contains meta.pages array
    const rootDoc = await this.storage.getDoc(workspaceId, workspaceId);
    if (!rootDoc?.bin) {
      throw new NotFoundException(
        `Workspace ${workspaceId} not found or has no root document`
      );
    }

    const rootDocBin = Buffer.isBuffer(rootDoc.bin)
      ? rootDoc.bin
      : Buffer.from(
          rootDoc.bin.buffer,
          rootDoc.bin.byteOffset,
          rootDoc.bin.byteLength
        );

    const docId = nanoid();

    this.logger.debug(
      `Creating doc ${docId} in workspace ${workspaceId} from markdown`
    );

    // Convert markdown to y-octo binary using the provided title
    const binary = asClientError(() =>
      createDocWithMarkdown(title, markdown, docId)
    );

    // Prepare root doc update to register the new document
    const rootDocUpdate = addDocToRootDoc(rootDocBin, docId, title);

    // Push both updates together - root doc first, then the new doc
    const rootTimestamp = await this.storage.pushDocUpdates(
      workspaceId,
      workspaceId,
      [rootDocUpdate],
      editorId
    );
    this.emitDocUpdatesPushed({
      spaceId: workspaceId,
      docId: workspaceId,
      updates: [rootDocUpdate],
      timestamp: rootTimestamp,
      editor: editorId,
    });

    const docTimestamp = await this.storage.pushDocUpdates(
      workspaceId,
      docId,
      [binary],
      editorId
    );
    this.emitDocUpdatesPushed({
      spaceId: workspaceId,
      docId,
      updates: [binary],
      timestamp: docTimestamp,
      editor: editorId,
    });

    await this.updateDocProperties(
      workspaceId,
      docId,
      {
        createdBy: editorId,
        updatedBy: editorId,
      },
      editorId
    );

    this.logger.debug(
      `Created and registered doc ${docId} in workspace ${workspaceId}`
    );

    return { docId };
  }

  /**
   * Updates an existing document with new markdown content.
   *
   * Uses structural diffing to compute minimal changes between the existing
   * document and new markdown, then applies block-level replacements for
   * changed blocks. This preserves document history and enables proper CRDT
   * merging with concurrent edits.
   * Note: this does not update the document title.
   *
   * The diff is against the doc as stored now, so a block someone added
   * after the caller read the doc is missing from `markdown` and gets
   * deleted. Pass the revision the caller read (see docRevision) as
   * `baseRevision` and the write is refused when the doc has changed since.
   *
   * @param workspaceId - The workspace ID
   * @param docId - The document ID to update
   * @param markdown - The new markdown content
   * @param editorId - Optional editor ID for tracking
   * @returns The revision of the doc as written, to pass as the next
   *   write's `baseRevision`
   */
  async updateDoc(
    workspaceId: string,
    docId: string,
    markdown: string,
    editorId?: string,
    { baseRevision }: { baseRevision?: string } = {}
  ): Promise<UpdateDocResult & { revision: string; effect: BlockEffect }> {
    this.logger.debug(
      `Updating doc ${docId} in workspace ${workspaceId} from markdown`
    );

    // Fetch existing document
    const existingDoc = await this.storage.getDoc(workspaceId, docId);
    if (!existingDoc?.bin) {
      throw new NotFoundException(`Document ${docId} not found`);
    }

    // Compute delta update using structural diff
    // Use zero-copy buffer view when possible for native function
    const existingBinary = Buffer.isBuffer(existingDoc.bin)
      ? existingDoc.bin
      : Buffer.from(
          existingDoc.bin.buffer,
          existingDoc.bin.byteOffset,
          existingDoc.bin.byteLength
        );
    const ydoc = new Y.Doc();
    Y.applyUpdate(ydoc, existingBinary);
    if (baseRevision !== undefined) {
      const current = revisionOf(ydoc);
      if (current !== baseRevision) {
        throw new BadRequest(
          `Note changed since you read it (revision ${baseRevision}, now ${current}); read it again and redo your edit on what is there now.`
        );
      }
    }
    const delta = asClientError(() =>
      updateDocWithMarkdown(existingBinary, markdown, docId)
    );
    const after = docOf(existingBinary, delta);
    const effect = blockEffect(ydoc, after);
    // Only the stamp would change: leave the note as it is.
    if (isNoChange(effect)) {
      return { success: true, revision: revisionOf(ydoc), effect };
    }

    // Push only the delta changes
    const timestamp = await this.storage.pushDocUpdates(
      workspaceId,
      docId,
      [delta],
      editorId
    );
    this.emitDocUpdatesPushed({
      spaceId: workspaceId,
      docId,
      updates: [delta],
      timestamp,
      editor: editorId,
    });

    await this.updateDocProperties(
      workspaceId,
      docId,
      { updatedBy: editorId },
      editorId
    );

    // The doc this write made, not a fresh read: an edit that landed in
    // between gives the stored doc another revision, and the next write
    // based on this one is refused instead of deleting it.
    return { success: true, revision: revisionOf(after), effect };
  }

  /** The doc's binary, as a zero-copy Buffer view when possible. */
  private async docBinary(workspaceId: string, docId: string): Promise<Buffer> {
    const existingDoc = await this.storage.getDoc(workspaceId, docId);
    if (!existingDoc?.bin) {
      throw new NotFoundException(`Document ${docId} not found`);
    }
    return Buffer.isBuffer(existingDoc.bin)
      ? existingDoc.bin
      : Buffer.from(
          existingDoc.bin.buffer,
          existingDoc.bin.byteOffset,
          existingDoc.bin.byteLength
        );
  }

  /**
   * The doc's current binary, for a caller that reads it (pure yjs) before
   * deciding on an {@link editDoc}. Null when the doc doesn't exist.
   */
  async readDocBinary(
    workspaceId: string,
    docId: string
  ): Promise<Buffer | null> {
    try {
      return await this.docBinary(workspaceId, docId);
    } catch (err) {
      if (err instanceof NotFoundException) return null;
      throw err;
    }
  }

  /**
   * The query boards (virtual kanban/table scopes) defined in a doc:
   * database blocks with a queryTags/queryProps scope.
   */
  async getBoardScopes(
    workspaceId: string,
    docId: string
  ): Promise<
    {
      blockId: string;
      title: string;
      tags: string[];
      props: string[];
      status: string[];
      dueInDays?: number;
    }[]
  > {
    const binary = await this.docBinary(workspaceId, docId);
    return JSON.parse(listBoardScopes(binary, docId));
  }

  /**
   * Targeted task-block update — rewrite the org status annotation (with
   * STARTED/CLOSED planning stamps and an `@agent` claim) and/or append a
   * note paragraph under the task — as a surgical CRDT delta, safe against
   * concurrent editors and database blocks alike.
   */
  async updateTaskBlock(
    workspaceId: string,
    docId: string,
    blockId: string,
    update: { status?: string; note?: string; agent?: string },
    editorId?: string
  ): Promise<UpdateDocResult> {
    const binary = await this.docBinary(workspaceId, docId);
    // org planning stamps are wall-clock naive ISO (minute precision)
    const nowNaiveIso = new Date().toISOString().slice(0, 16);
    const delta = updateTaskBlock(
      binary,
      docId,
      blockId,
      nowNaiveIso,
      update.status ?? null,
      update.note ?? null,
      update.agent ?? null
    );

    const timestamp = await this.storage.pushDocUpdates(
      workspaceId,
      docId,
      [delta],
      editorId
    );
    this.emitDocUpdatesPushed({
      spaceId: workspaceId,
      docId,
      updates: [delta],
      timestamp,
      editor: editorId,
    });

    await this.updateDocProperties(
      workspaceId,
      docId,
      { updatedBy: editorId },
      editorId
    );

    return { success: true };
  }

  /**
   * Applies an edit computed from the doc's current binary — `edit` returns
   * the update to push, or null when there is nothing to change — as one
   * delta, like the other targeted writes here.
   */
  async editDoc<T extends { update: Uint8Array | null }>(
    workspaceId: string,
    docId: string,
    edit: (binary: Buffer) => T,
    editorId?: string
  ): Promise<T> {
    const result = edit(await this.docBinary(workspaceId, docId));
    if (!result.update) return result;
    const timestamp = await this.storage.pushDocUpdates(
      workspaceId,
      docId,
      [result.update],
      editorId
    );
    this.emitDocUpdatesPushed({
      spaceId: workspaceId,
      docId,
      updates: [result.update],
      timestamp,
      editor: editorId,
    });
    await this.updateDocProperties(
      workspaceId,
      docId,
      { updatedBy: editorId },
      editorId
    );
    return result;
  }

  /**
   * Replaces one block's text in place (plain text; the block's inline
   * formatting is dropped) as a surgical CRDT delta, with the standard
   * "Edited via MCP" attribution stamp appended/refreshed at the doc end,
   * followed by `links` (the agent run that made the edit). Text the block
   * already has writes nothing.
   */
  async updateBlock(
    workspaceId: string,
    docId: string,
    blockId: string,
    text: string,
    agent?: string,
    editorId?: string,
    links: { label: string; url: string }[] = []
  ): Promise<UpdateDocResult & { effect: BlockEffect }> {
    const binary = await this.docBinary(workspaceId, docId);
    const nowNaiveIso = new Date().toISOString().slice(0, 16);
    const delta = updateBlockText(
      binary,
      docId,
      blockId,
      text,
      nowNaiveIso,
      agent ?? null,
      links
    );
    const effect = effectOf(binary, delta);
    if (isNoChange(effect)) return { success: true, effect };

    const timestamp = await this.storage.pushDocUpdates(
      workspaceId,
      docId,
      [delta],
      editorId
    );
    this.emitDocUpdatesPushed({
      spaceId: workspaceId,
      docId,
      updates: [delta],
      timestamp,
      editor: editorId,
    });

    await this.updateDocProperties(
      workspaceId,
      docId,
      { updatedBy: editorId },
      editorId
    );

    return { success: true, effect };
  }

  /**
   * Replaces the `occurrence`th `find` in one block's text with `replace`,
   * keeping its bold, links and mentions (see replaceTextInBlock), stamped
   * like updateBlock. Returns the block's text after the edit.
   */
  async replaceText(
    workspaceId: string,
    docId: string,
    edit: {
      blockId: string;
      find: string;
      replace: string;
      occurrence?: number;
    },
    stamp: Omit<EditStamp, 'now'>,
    editorId?: string
  ): Promise<{ text: string; effect: BlockEffect }> {
    const { text, effect } = await this.editDoc(
      workspaceId,
      docId,
      binary => {
        const { update, text } = replaceTextInBlock(
          binary,
          edit.blockId,
          edit.find,
          edit.replace,
          edit.occurrence,
          { ...stamp, now: new Date().toISOString().slice(0, 16) }
        );
        const effect = effectOf(binary, update);
        return { update: isNoChange(effect) ? null : update, text, effect };
      },
      editorId
    );
    return { text, effect };
  }

  /**
   * Links inline code spans to the `urls` of their text, in the whole doc or
   * in `blockId` (see linkCodeInDoc). Returns how many spans each text got.
   */
  async linkCode(
    workspaceId: string,
    docId: string,
    urls: Map<string, string>,
    blockId: string | undefined,
    stamp: Omit<EditStamp, 'now'>,
    editorId?: string
  ): Promise<{ linked: Map<string, number>; effect: BlockEffect }> {
    const { linked, effect } = await this.editDoc(
      workspaceId,
      docId,
      binary => {
        const { update, linked } = linkCodeInDoc(binary, urls, blockId, {
          ...stamp,
          now: new Date().toISOString().slice(0, 16),
        });
        const effect: BlockEffect = update
          ? effectOf(binary, update)
          : { added: [], removed: [], changed: [] };
        return { update, linked, effect };
      },
      editorId
    );
    return { linked, effect };
  }

  /** Deletes blocks and leaves the rest as it is (see deleteBlocks). */
  async deleteBlocks(
    workspaceId: string,
    docId: string,
    blockIds: string[],
    stamp: Omit<EditStamp, 'now'>,
    editorId?: string
  ): Promise<void> {
    await this.editDoc(
      workspaceId,
      docId,
      binary =>
        deleteBlocks(binary, blockIds, {
          ...stamp,
          now: new Date().toISOString().slice(0, 16),
        }),
      editorId
    );
  }

  /**
   * Links `childDocId` under `parentDocId` — appends a paragraph block to
   * the parent doc containing a real `LinkedPage` reference, the same
   * structure the frontend's `DocsService.addLinkedDoc` creates in-browser.
   * This is additive only (a doc may have several parents in NotesGraph;
   * this never removes or reparents anything) and is the only way to author
   * a genuine doc-to-doc reference server-side: unlike `updateDoc`, this
   * doesn't go through the markdown pipeline at all, because that pipeline
   * has no way to write a `reference` inline attribute — a markdown link in
   * `updateDoc`'s content round-trips as a plain-text hyperlink, not a real
   * backlink.
   */
  async linkDoc(
    workspaceId: string,
    parentDocId: string,
    childDocId: string,
    editorId?: string
  ): Promise<UpdateDocResult> {
    this.logger.debug(
      `Linking doc ${childDocId} under ${parentDocId} in workspace ${workspaceId}`
    );
    return await this.appendBlock(
      workspaceId,
      parentDocId,
      binary => appendLinkedDocReference(binary, parentDocId, childDocId),
      editorId
    );
  }

  /**
   * Appends an HTML embed (a live widget: sandboxed iframe, scripts allowed)
   * to the end of a document. Like linkDoc it bypasses markdown, which has
   * no way to express the block.
   */
  async appendHtmlEmbed(
    workspaceId: string,
    docId: string,
    html: string,
    caption: string | null,
    editorId?: string
  ): Promise<UpdateDocResult> {
    return await this.appendBlock(
      workspaceId,
      docId,
      binary => appendEmbedHtmlBlock(binary, docId, html, caption),
      editorId
    );
  }

  /**
   * Appends an attachment block for a blob already in the workspace's blob
   * storage (a playable video/audio when `embed` is on) to the end of a
   * document. Markdown has no way to express the block.
   */
  async appendAttachment(
    workspaceId: string,
    docId: string,
    file: AttachmentSpec,
    editorId?: string
  ): Promise<UpdateDocResult> {
    return await this.appendBlock(
      workspaceId,
      docId,
      binary => appendAttachmentBlock(binary, docId, file),
      editorId
    );
  }

  /**
   * Appends flashcards (collapsed list items, answer hidden as the child) to
   * the end of a document.
   */
  async appendFlashcards(
    workspaceId: string,
    docId: string,
    cards: Flashcard[],
    editorId?: string
  ): Promise<UpdateDocResult> {
    return await this.appendBlock(
      workspaceId,
      docId,
      binary => appendFlashcards(binary, docId, cards),
      editorId
    );
  }

  /**
   * Adds to-do items under a heading as new blocks, leaving every other
   * block as it was (see insertUnderHeading). Returns the to-do each line
   * went into, in line order.
   */
  async insertUnderHeading(
    workspaceId: string,
    docId: string,
    heading: string,
    lines: string[],
    editorId?: string
  ): Promise<UpdateDocResult & { blockIds: string[] }> {
    const { blockIds } = await this.editDoc(
      workspaceId,
      docId,
      binary => insertTodosUnderHeading(binary, docId, heading, lines),
      editorId
    );
    return { success: true, blockIds };
  }

  /**
   * Adds lines under one block as new blocks, leaving every other block as
   * it was (see insertUnderBlock). Returns the block each item went into.
   */
  async insertUnderBlock(
    workspaceId: string,
    docId: string,
    blockId: string,
    items: UnderBlockItem[],
    editorId?: string
  ): Promise<UpdateDocResult & { blockIds: string[] }> {
    const { blockIds } = await this.editDoc(
      workspaceId,
      docId,
      binary => insertUnderBlock(binary, docId, blockId, items),
      editorId
    );
    return { success: true, blockIds };
  }

  private async appendBlock(
    workspaceId: string,
    docId: string,
    append: (binary: Buffer) => Uint8Array,
    editorId?: string
  ): Promise<UpdateDocResult> {
    const existingDoc = await this.storage.getDoc(workspaceId, docId);
    if (!existingDoc?.bin) {
      throw new NotFoundException(`Document ${docId} not found`);
    }

    const existingBinary = Buffer.isBuffer(existingDoc.bin)
      ? existingDoc.bin
      : Buffer.from(
          existingDoc.bin.buffer,
          existingDoc.bin.byteOffset,
          existingDoc.bin.byteLength
        );
    const delta = append(existingBinary);
    // Nothing to change (a link already gone, a player already there).
    if (this.storage.isEmptyBin(delta)) return { success: true };

    const timestamp = await this.storage.pushDocUpdates(
      workspaceId,
      docId,
      [delta],
      editorId
    );
    this.emitDocUpdatesPushed({
      spaceId: workspaceId,
      docId,
      updates: [delta],
      timestamp,
      editor: editorId,
    });

    await this.updateDocProperties(
      workspaceId,
      docId,
      { updatedBy: editorId },
      editorId
    );

    return { success: true };
  }

  /**
   * Updates document metadata (currently title only).
   *
   * @param workspaceId - The workspace ID
   * @param docId - The document ID to update
   * @param meta - Metadata updates
   * @param editorId - Optional editor ID for tracking
   */
  async updateDocMeta(
    workspaceId: string,
    docId: string,
    meta: { title?: string },
    editorId?: string
  ): Promise<UpdateDocResult> {
    if (meta.title === undefined) {
      throw new Error('No metadata provided');
    }

    this.logger.debug(`Updating doc meta ${docId} in workspace ${workspaceId}`);

    const existingDoc = await this.storage.getDoc(workspaceId, docId);
    if (!existingDoc?.bin) {
      throw new NotFoundException(`Document ${docId} not found`);
    }

    const rootDoc = await this.storage.getDoc(workspaceId, workspaceId);
    if (!rootDoc?.bin) {
      throw new NotFoundException(
        `Workspace ${workspaceId} not found or has no root document`
      );
    }

    const existingBinary = Buffer.isBuffer(existingDoc.bin)
      ? existingDoc.bin
      : Buffer.from(
          existingDoc.bin.buffer,
          existingDoc.bin.byteOffset,
          existingDoc.bin.byteLength
        );
    const rootDocBin = Buffer.isBuffer(rootDoc.bin)
      ? rootDoc.bin
      : Buffer.from(
          rootDoc.bin.buffer,
          rootDoc.bin.byteOffset,
          rootDoc.bin.byteLength
        );

    const titleUpdate = updateDocTitle(existingBinary, meta.title, docId);
    const rootMetaUpdate = updateRootDocMetaTitle(
      rootDocBin,
      docId,
      meta.title
    );

    const rootTimestamp = await this.storage.pushDocUpdates(
      workspaceId,
      workspaceId,
      [rootMetaUpdate],
      editorId
    );
    this.emitDocUpdatesPushed({
      spaceId: workspaceId,
      docId: workspaceId,
      updates: [rootMetaUpdate],
      timestamp: rootTimestamp,
      editor: editorId,
    });

    const docTimestamp = await this.storage.pushDocUpdates(
      workspaceId,
      docId,
      [titleUpdate],
      editorId
    );
    this.emitDocUpdatesPushed({
      spaceId: workspaceId,
      docId,
      updates: [titleUpdate],
      timestamp: docTimestamp,
      editor: editorId,
    });

    await this.updateDocProperties(
      workspaceId,
      docId,
      { updatedBy: editorId },
      editorId
    );

    return { success: true };
  }

  /**
   * Moves a doc to the trash, the way the app's delete does: the page entry
   * in the workspace root doc gets `trash` and `trashDate`. The doc can be
   * restored from the trash. Returns false when it was already there.
   * `trashDate` tells this trashing from a later one, for {@link restoreDoc}.
   */
  async trashDoc(
    workspaceId: string,
    docId: string,
    editorId?: string,
    trashDate = Date.now()
  ): Promise<boolean> {
    return this.editPageEntry(workspaceId, docId, editorId, page => {
      if (page.get('trash') === true) return false;
      page.set('trash', true);
      page.set('trashDate', trashDate);
      return true;
    });
  }

  /**
   * Takes a doc out of the trash, if it is there from the trashing at
   * `trashDate`. Returns false, changing nothing, when it was restored or
   * trashed again since.
   */
  async restoreDoc(
    workspaceId: string,
    docId: string,
    trashDate: number,
    editorId?: string
  ): Promise<boolean> {
    return this.editPageEntry(workspaceId, docId, editorId, page => {
      if (page.get('trash') !== true || page.get('trashDate') !== trashDate) {
        return false;
      }
      page.set('trash', false);
      page.delete('trashDate');
      return true;
    });
  }

  /**
   * Edits a doc's entry in the workspace root doc's page list. `edit` says
   * whether it changed anything; nothing is written when it did not.
   */
  private async editPageEntry(
    workspaceId: string,
    docId: string,
    editorId: string | undefined,
    edit: (page: Y.Map<unknown>) => boolean
  ): Promise<boolean> {
    const rootDoc = await this.storage.getDoc(workspaceId, workspaceId);
    if (!rootDoc?.bin) {
      throw new NotFoundException(
        `Workspace ${workspaceId} not found or has no root document`
      );
    }
    const ydoc = new Y.Doc();
    Y.applyUpdate(ydoc, rootDoc.bin);
    const pages = ydoc.getMap('meta').get('pages');
    const page =
      pages instanceof Y.Array
        ? (pages
            .toArray()
            .find(
              entry => entry instanceof Y.Map && entry.get('id') === docId
            ) as Y.Map<unknown> | undefined)
        : undefined;
    if (!page) throw new NotFoundException(`Document ${docId} not found`);

    const before = Y.encodeStateVector(ydoc);
    if (!ydoc.transact(() => edit(page))) return false;
    const update = Y.encodeStateAsUpdate(ydoc, before);
    const timestamp = await this.storage.pushDocUpdates(
      workspaceId,
      workspaceId,
      [update],
      editorId
    );
    this.emitDocUpdatesPushed({
      spaceId: workspaceId,
      docId: workspaceId,
      updates: [update],
      timestamp,
      editor: editorId,
    });
    return true;
  }

  /**
   * File a doc in the workspace's folder tree (the app's Organize folders),
   * making the folders on `folder` that don't exist yet. Filing it again in
   * the same folder changes nothing. Returns the folder it is in.
   */
  async fileInFolder(
    workspaceId: string,
    docId: string,
    folder: string[],
    editorId?: string
  ): Promise<string> {
    const tableDocId = foldersDocId(workspaceId);
    const existing = await this.storage.getDoc(workspaceId, tableDocId);
    const { update, folderId } = fileDocInFolders(
      existing?.bin ? new Uint8Array(existing.bin) : new Uint8Array(),
      folder,
      docId
    );
    if (this.storage.isEmptyBin(update)) return folderId;
    const timestamp = await this.storage.pushDocUpdates(
      workspaceId,
      tableDocId,
      [update],
      editorId
    );
    this.emitDocUpdatesPushed({
      spaceId: workspaceId,
      docId: tableDocId,
      updates: [update],
      timestamp,
      editor: editorId,
    });
    return folderId;
  }

  /**
   * The note for a calendar event, the one the app's calendar opens for it:
   * the existing note when there is one, otherwise a new doc titled `title`
   * with its `calendarEvent` property set.
   */
  async ensureCalendarEventNote(
    workspaceId: string,
    ref: CalendarEventRef,
    title: string,
    markdown: string,
    editorId?: string
  ): Promise<{ docId: string; created: boolean }> {
    const existing = await this.findCalendarEventNote(
      workspaceId,
      ref.externalEventId
    );
    if (existing) return { docId: existing, created: false };

    const { docId } = await this.createDoc(
      workspaceId,
      title,
      markdown,
      editorId
    );
    const tableDocId = docPropertiesDocId(workspaceId);
    const table = await this.storage.getDoc(workspaceId, tableDocId);
    const update = calendarEventPropertyUpdate(
      table?.bin ? new Uint8Array(table.bin) : null,
      docId,
      ref
    );
    const timestamp = await this.storage.pushDocUpdates(
      workspaceId,
      tableDocId,
      [update],
      editorId
    );
    this.emitDocUpdatesPushed({
      spaceId: workspaceId,
      docId: tableDocId,
      updates: [update],
      timestamp,
      editor: editorId,
    });
    return { docId, created: true };
  }

  /**
   * Takes a parent's links to `childDocId` out of it, undoing linkDoc: a
   * line holding only the reference, and a card or embed of the child.
   */
  async unlinkDoc(
    workspaceId: string,
    parentDocId: string,
    childDocId: string,
    editorId?: string
  ): Promise<UpdateDocResult> {
    return await this.appendBlock(
      workspaceId,
      parentDocId,
      binary => removeLinkedDocReferences(binary, parentDocId, childDocId),
      editorId
    );
  }

  /**
   * Puts a clip's video files and YouTube videos into its note as players,
   * below the link to the original page (see insertClipPlayers).
   */
  async insertClipPlayers(
    workspaceId: string,
    docId: string,
    sourceUrl: string | null,
    files: Omit<AttachmentSpec, 'embed' | 'caption'>[],
    youtube: YoutubeSpec[],
    editorId?: string
  ): Promise<UpdateDocResult> {
    return await this.appendBlock(
      workspaceId,
      docId,
      binary => insertClipPlayers(binary, docId, sourceUrl, files, youtube),
      editorId
    );
  }

  /** Marks a doc as the web clipper's note of a page (`clipSource`). */
  async setClipSource(
    workspaceId: string,
    docId: string,
    source: ClipSource,
    editorId?: string
  ) {
    const tableDocId = docPropertiesDocId(workspaceId);
    const table = await this.storage.getDoc(workspaceId, tableDocId);
    const update = clipSourcePropertyUpdate(
      table?.bin ? new Uint8Array(table.bin) : null,
      docId,
      source
    );
    const timestamp = await this.storage.pushDocUpdates(
      workspaceId,
      tableDocId,
      [update],
      editorId
    );
    this.emitDocUpdatesPushed({
      spaceId: workspaceId,
      docId: tableDocId,
      updates: [update],
      timestamp,
      editor: editorId,
    });
  }

  /** Marks a doc a captured idea from `at` (an ISO time), or with null, a note of its own again. */
  async setCaptured(
    workspaceId: string,
    docId: string,
    at: string | null,
    editorId?: string
  ) {
    const tableDocId = docPropertiesDocId(workspaceId);
    const table = await this.storage.getDoc(workspaceId, tableDocId);
    const update = capturedPropertyUpdate(
      table?.bin ? new Uint8Array(table.bin) : null,
      docId,
      at
    );
    if (!update) return;
    const timestamp = await this.storage.pushDocUpdates(
      workspaceId,
      tableDocId,
      [update],
      editorId
    );
    this.emitDocUpdatesPushed({
      spaceId: workspaceId,
      docId: tableDocId,
      updates: [update],
      timestamp,
      editor: editorId,
    });
  }

  /** What a living answer's last refresh read (see ./living-answer), or null. */
  async livingAnswerState(
    workspaceId: string,
    docId: string
  ): Promise<LivingAnswerState | null> {
    const table = await this.storage.getDoc(
      workspaceId,
      docPropertiesDocId(workspaceId)
    );
    return livingAnswerState(
      table?.bin ? new Uint8Array(table.bin) : null,
      docId
    );
  }

  async setLivingAnswerState(
    workspaceId: string,
    docId: string,
    state: LivingAnswerState,
    editorId?: string
  ) {
    const tableDocId = docPropertiesDocId(workspaceId);
    const table = await this.storage.getDoc(workspaceId, tableDocId);
    const update = livingAnswerStateUpdate(
      table?.bin ? new Uint8Array(table.bin) : null,
      docId,
      state
    );
    const timestamp = await this.storage.pushDocUpdates(
      workspaceId,
      tableDocId,
      [update],
      editorId
    );
    this.emitDocUpdatesPushed({
      spaceId: workspaceId,
      docId: tableDocId,
      updates: [update],
      timestamp,
      editor: editorId,
    });
  }

  /** The workspace root and doc-properties table, for the clip lookups. */
  private async clipTables(workspaceId: string) {
    const root = await this.storage.getDoc(workspaceId, workspaceId);
    if (!root?.bin) {
      throw new NotFoundException(
        `Workspace ${workspaceId} not found or has no root document`
      );
    }
    const table = await this.storage.getDoc(
      workspaceId,
      docPropertiesDocId(workspaceId)
    );
    return {
      root: new Uint8Array(root.bin),
      properties: table?.bin ? new Uint8Array(table.bin) : null,
    };
  }

  /** The note an earlier clip of `url` made, the latest, or null. */
  async findClipNote(workspaceId: string, url: string) {
    const { root, properties } = await this.clipTables(workspaceId);
    return findClipNote(properties, root, url);
  }

  /** The notes a clip can be filed under, most recently edited first. */
  async listClipParents(workspaceId: string, clipDocId: string) {
    const { root, properties } = await this.clipTables(workspaceId);
    return clipParents(properties, root, clipDocId);
  }

  /** A live note titled `title` (any case), other than `exceptDocId`. */
  async findNoteByTitle(
    workspaceId: string,
    title: string,
    exceptDocId: string
  ) {
    const { root } = await this.clipTables(workspaceId);
    return findNoteByTitle(root, title, exceptDocId);
  }

  /** The doc holding a calendar event's note, or null. */
  async findCalendarEventNote(
    workspaceId: string,
    externalEventId: string
  ): Promise<string | null> {
    const root = await this.storage.getDoc(workspaceId, workspaceId);
    if (!root?.bin) {
      throw new NotFoundException(
        `Workspace ${workspaceId} not found or has no root document`
      );
    }
    const table = await this.storage.getDoc(
      workspaceId,
      docPropertiesDocId(workspaceId)
    );
    return findCalendarEventNote(
      table?.bin ? new Uint8Array(table.bin) : null,
      new Uint8Array(root.bin),
      externalEventId
    );
  }

  private emitDocUpdatesPushed(payload: {
    spaceId: string;
    docId: string;
    updates: Uint8Array[];
    timestamp: number;
    editor?: string;
  }) {
    this.event.emit('doc.updates.pushed', {
      spaceType: 'workspace',
      spaceId: payload.spaceId,
      docId: payload.docId,
      updates: payload.updates,
      timestamp: payload.timestamp,
      editor: payload.editor,
    });
  }

  private async updateDocProperties(
    workspaceId: string,
    docId: string,
    props: { createdBy?: string; updatedBy?: string },
    editorId?: string
  ) {
    if (!editorId) {
      return;
    }
    if (
      workspaceId === docId ||
      docId.startsWith('db$') ||
      docId.startsWith('userdata$')
    ) {
      return;
    }
    if (!props.createdBy && !props.updatedBy) {
      return;
    }

    // The rebuilt table (see ./rebuilt-tables); `docProperties` is its
    // source, which only old app versions still write.
    const propertiesDocId = docPropertiesDocId(workspaceId);
    const existingDoc = await this.storage.getDoc(workspaceId, propertiesDocId);
    const existingBinary = existingDoc?.bin
      ? Buffer.isBuffer(existingDoc.bin)
        ? existingDoc.bin
        : Buffer.from(
            existingDoc.bin.buffer,
            existingDoc.bin.byteOffset,
            existingDoc.bin.byteLength
          )
      : Buffer.alloc(0);

    const update = updateDocProperties(
      existingBinary,
      propertiesDocId,
      docId,
      props.createdBy,
      props.updatedBy
    );
    if (this.storage.isEmptyBin(update)) {
      return;
    }

    const timestamp = await this.storage.pushDocUpdates(
      workspaceId,
      propertiesDocId,
      [update],
      editorId
    );
    this.emitDocUpdatesPushed({
      spaceId: workspaceId,
      docId: propertiesDocId,
      updates: [update],
      timestamp,
      editor: editorId,
    });
  }
}
