import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Logger,
  Param,
  Post,
  Put,
  Query,
  RawBody,
  Res,
} from '@nestjs/common';
import type { Response } from 'express';

import { NotFound } from '../../base';
import { Models } from '../../models';
import {
  findSecret,
  maskSecrets,
} from '../../plugins/copilot/mcp/secret-guard';
import type { CurrentUser as CurrentUserType } from '../auth';
import { CurrentUser } from '../auth';
import {
  DatabaseDocReader,
  DocWriter,
  PgWorkspaceDocStorageAdapter,
} from '../doc';
import {
  blockFiles,
  BlockNotFoundError,
  type UnderBlockItem,
} from '../doc/blocksuite-headless';
import { matchDocEntries, rootDocEntries } from '../doc/root-entries';
import { PermissionAccess } from '../permission';

const MAX_UNDER_BLOCK_ITEMS = 50;
const MAX_UNDER_BLOCK_CHILDREN = 2000;
const MAX_UNDER_BLOCK_CHARS = 20_000;
/** A code block's text: a game record from a long video runs long. */
const MAX_UNDER_BLOCK_CODE_CHARS = 500_000;
/** A code language, as the editor names them (sgf, typescript, c++). */
const CODE_LANGUAGE = /^[\w+#.-]{1,40}$/;

/** What to put under a block, as the API takes it. */
export const underBlockItems = (value: unknown): UnderBlockItem[] => {
  const bad = () =>
    new BadRequestException(
      `items must be 1-${MAX_UNDER_BLOCK_ITEMS} of {text, docId?, children?: string[]} or {code: {text, language?}}, each text at most ${MAX_UNDER_BLOCK_CHARS} characters and each code at most ${MAX_UNDER_BLOCK_CODE_CHARS}`
    );
  const line = (text: unknown): string => {
    if (typeof text !== 'string' || text.length > MAX_UNDER_BLOCK_CHARS) {
      throw bad();
    }
    // One block is one line.
    return text.replace(/\s*\n\s*/g, ' ').trim();
  };
  if (
    !Array.isArray(value) ||
    value.length === 0 ||
    value.length > MAX_UNDER_BLOCK_ITEMS
  ) {
    throw bad();
  }
  return value.map(raw => {
    const entry = (
      typeof raw === 'string' ? { text: raw } : (raw ?? {})
    ) as Record<string, unknown>;
    if (entry.code !== undefined && entry.code !== null) {
      const code = entry.code as Record<string, unknown>;
      if (
        typeof code !== 'object' ||
        typeof code.text !== 'string' ||
        !code.text.trim() ||
        code.text.length > MAX_UNDER_BLOCK_CODE_CHARS ||
        (code.language !== undefined &&
          code.language !== null &&
          (typeof code.language !== 'string' ||
            !CODE_LANGUAGE.test(code.language)))
      ) {
        throw bad();
      }
      return {
        text: '',
        code: {
          text: code.text,
          ...(typeof code.language === 'string'
            ? { language: code.language }
            : {}),
        },
      };
    }
    const item: UnderBlockItem = { text: line(entry.text ?? '') };
    if (entry.docId !== undefined && entry.docId !== null) {
      if (typeof entry.docId !== 'string' || !entry.docId.trim()) throw bad();
      item.linkDocId = entry.docId.trim();
    }
    if (entry.children !== undefined && entry.children !== null) {
      if (
        !Array.isArray(entry.children) ||
        entry.children.length > MAX_UNDER_BLOCK_CHILDREN
      ) {
        throw bad();
      }
      item.children = entry.children.map(line).filter(Boolean);
    }
    if (!item.text && !item.linkDocId) throw bad();
    return item;
  });
};

/** A folder path, outermost first, as the API takes it. */
const folderPath = (value: unknown): string[] | null => {
  if (value === undefined || value === null) return null;
  if (
    !Array.isArray(value) ||
    value.length === 0 ||
    value.length > 16 ||
    !value.every(
      name => typeof name === 'string' && name.trim() && name.length <= 200
    )
  ) {
    throw new BadRequestException(
      'folder must be a list of 1-16 folder names, outermost first'
    );
  }
  return value as string[];
};

/** Discover topics as saved: trimmed, de-duplicated case-insensitively. */
export const discoverTopics = (value: unknown): string[] => {
  if (
    !Array.isArray(value) ||
    value.length > 100 ||
    !value.every(
      topic => typeof topic === 'string' && topic.trim().length <= 200
    )
  ) {
    throw new BadRequestException(
      'topics must be a list of at most 100 topics of up to 200 characters'
    );
  }
  const seen = new Set<string>();
  const topics: string[] = [];
  for (const raw of value as string[]) {
    const topic = raw.trim();
    const key = topic.toLowerCase();
    if (topic && !seen.has(key)) {
      seen.add(key);
      topics.push(topic);
    }
  }
  return topics;
};

/** The most dismissed stories kept per user; the oldest go first. */
export const MAX_DISCOVER_DISMISSED = 500;

/**
 * Discover's dismissed stories as saved: well-formed entries only, one per
 * story (the latest), oldest first, capped.
 */
export const discoverDismissed = (value: unknown) => {
  if (!Array.isArray(value) || value.length > 2000) {
    throw new BadRequestException('dismissed must be a list of stories');
  }
  const clip = (text: unknown, max: number) =>
    typeof text === 'string' ? text.slice(0, max) : '';
  const byId = new Map<
    string,
    { id: string; title: string; topic: string; source: string; at: number }
  >();
  for (const raw of value) {
    if (!raw || typeof raw !== 'object') continue;
    const entry = raw as Record<string, unknown>;
    const id = clip(entry.id, 2000);
    const at = Number(entry.at);
    if (!id || !Number.isFinite(at)) continue;
    byId.delete(id);
    byId.set(id, {
      id,
      title: clip(entry.title, 500),
      topic: clip(entry.topic, 200),
      source: clip(entry.source, 200),
      at,
    });
  }
  return [...byId.values()]
    .sort((a, b) => a.at - b.at)
    .slice(-MAX_DISCOVER_DISMISSED);
};

/**
 * User-facing (Personal Access Token authenticated) doc API for the notes CLI
 * and, later, the MCP server. Unlike the internal `/rpc` controller, these
 * endpoints go through the normal auth guard (a Bearer PAT authenticates) and
 * enforce per-doc permissions. The CLI reads a doc's Yjs binary and renders it
 * client-side, and pushes Yjs updates to edit.
 */
@Controller('/api/notes')
export class NotesApiController {
  private readonly logger = new Logger(NotesApiController.name);

  constructor(
    private readonly ac: PermissionAccess,
    private readonly models: Models,
    private readonly docReader: DatabaseDocReader,
    private readonly docStorage: PgWorkspaceDocStorageAdapter,
    private readonly docWriter: DocWriter
  ) {}

  /** Validate the token and list the caller's workspaces (used by `login`). */
  @Get('/session')
  async session(@CurrentUser() user: CurrentUserType) {
    const workspaceIds = await this.models.workspaceUser.getUserWorkspaceIds(
      user.id
    );
    return {
      user: { id: user.id, email: user.email, name: user.name },
      workspaceIds,
    };
  }

  /**
   * The topics the caller picked on the Discover page, so every device and
   * the morning preseed automation see the same ones. `topics` is null until
   * a selection is saved; an empty list means the user turned them all off.
   * `webTopics` are the ones a "Web search" view covers, so the preseed can
   * leave their Google News feeds alone.
   */
  @Get('/discover/topics')
  async getDiscoverTopics(@CurrentUser() user: CurrentUserType) {
    const settings = await this.models.userSettings.get(user.id);
    return {
      topics: settings.discoverTopics ?? null,
      webTopics: settings.discoverWebTopics ?? [],
    };
  }

  /** Saves whichever of the two lists the body has. */
  @Put('/discover/topics')
  async setDiscoverTopics(
    @CurrentUser() user: CurrentUserType,
    @Body() body: { topics?: unknown; webTopics?: unknown }
  ) {
    if (body.webTopics === undefined) {
      const topics = discoverTopics(body.topics);
      await this.models.userSettings.set(user.id, { discoverTopics: topics });
      return { topics };
    }
    const webTopics = discoverTopics(body.webTopics);
    const topics =
      body.topics === undefined ? undefined : discoverTopics(body.topics);
    await this.models.userSettings.set(user.id, {
      discoverWebTopics: webTopics,
      ...(topics ? { discoverTopics: topics } : {}),
    });
    return { ...(topics ? { topics } : {}), webTopics };
  }

  /** The stories the caller marked "Not interesting" on Discover. */
  @Get('/discover/dismissed')
  async getDiscoverDismissed(@CurrentUser() user: CurrentUserType) {
    const settings = await this.models.userSettings.get(user.id);
    return { dismissed: settings.discoverDismissed ?? [] };
  }

  @Put('/discover/dismissed')
  async setDiscoverDismissed(
    @CurrentUser() user: CurrentUserType,
    @Body() body: { dismissed?: unknown }
  ) {
    const dismissed = discoverDismissed(body.dismissed);
    await this.models.userSettings.set(user.id, {
      discoverDismissed: dismissed,
    });
    return { dismissed };
  }

  private async assertReadable(
    userId: string,
    workspaceId: string,
    docId: string
  ) {
    // The root doc (docId === workspaceId) holds the doc list; gate it on
    // workspace read. Page docs use per-doc read.
    if (docId === workspaceId) {
      await this.ac
        .user(userId)
        .workspace(workspaceId)
        .assert('Workspace.Read');
    } else {
      await this.ac.user(userId).doc(workspaceId, docId).assert('Doc.Read');
    }
  }

  @Get('/workspaces/:workspaceId/docs/:docId/bin')
  async getDocBin(
    @CurrentUser() user: CurrentUserType,
    @Param('workspaceId') workspaceId: string,
    @Param('docId') docId: string,
    @Res() res: Response
  ) {
    await this.assertReadable(user.id, workspaceId, docId);
    const doc = await this.docReader.getDoc(workspaceId, docId);
    if (!doc) {
      throw new NotFound('Doc not found');
    }
    res.setHeader('content-type', 'application/octet-stream');
    res.setHeader('x-doc-timestamp', doc.timestamp.toString());
    res.send(doc.bin);
  }

  /**
   * Readable docs whose title contains `q`, for a note picker. With
   * `untitled=1`, the notes with no title instead, most recently edited
   * first, trashed ones left out.
   */
  @Get('/workspaces/:workspaceId/docs')
  async findDocs(
    @CurrentUser() user: CurrentUserType,
    @Param('workspaceId') workspaceId: string,
    @Query('q') q?: string,
    /** Most docs to return; 50 unless asked, never more than 1000. */
    @Query('limit') limit?: string,
    @Query('untitled') untitled?: string
  ) {
    await this.ac.user(user.id).workspace(workspaceId).assert('Workspace.Read');
    const take = limit ? Number(limit) : 50;
    if (!(Number.isInteger(take) && take > 0)) {
      throw new BadRequestException('limit must be a positive integer');
    }
    if (untitled === '1' || untitled === 'true') {
      // From the root doc: workspace_pages stores these as "Untitled".
      const root = await this.docReader.getDoc(workspaceId, workspaceId);
      const entries = root?.bin?.byteLength
        ? matchDocEntries(rootDocEntries(root.bin), { untitled: true })
        : [];
      const docs = await this.ac
        .user(user.id)
        .workspace(workspaceId)
        .docs(entries, 'Doc.Read');
      return {
        docs: docs
          .slice(0, Math.min(take, 1000))
          .map(doc => ({ docId: doc.docId, title: '' })),
      };
    }
    const found = await this.models.doc.findByTitleMatch(
      workspaceId,
      (q ?? '').trim(),
      Math.min(take, 1000)
    );
    const docs = await this.ac
      .user(user.id)
      .workspace(workspaceId)
      .docs(found, 'Doc.Read');
    return {
      docs: docs.map(doc => ({ docId: doc.docId, title: doc.title ?? '' })),
    };
  }

  /** A doc as markdown, the way a phone widget shows it. */
  @Get('/workspaces/:workspaceId/docs/:docId/markdown')
  async getDocMarkdown(
    @CurrentUser() user: CurrentUserType,
    @Param('workspaceId') workspaceId: string,
    @Param('docId') docId: string
  ) {
    await this.assertReadable(user.id, workspaceId, docId);
    const doc = await this.docReader.getDocMarkdown(workspaceId, docId, false);
    if (!doc) {
      throw new NotFound('Doc not found');
    }
    return { docId, title: doc.title, markdown: doc.markdown };
  }

  /**
   * The journal page for `date` (YYYY-MM-DD), found by its title, which the
   * app sets to the date. `docId` is null when that day has none yet.
   */
  @Get('/workspaces/:workspaceId/journal')
  async getJournal(
    @CurrentUser() user: CurrentUserType,
    @Param('workspaceId') workspaceId: string,
    @Query('date') date?: string
  ) {
    if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      throw new BadRequestException('date must be YYYY-MM-DD');
    }
    await this.ac.user(user.id).workspace(workspaceId).assert('Workspace.Read');
    const ids = await this.models.doc.findIdsByExactTitle(workspaceId, date);
    for (const docId of ids) {
      const readable = await this.ac
        .user(user.id)
        .doc(workspaceId, docId)
        .can('Doc.Read');
      if (!readable) continue;
      const doc = await this.docReader.getDocMarkdown(
        workspaceId,
        docId,
        false
      );
      if (doc) return { date, docId, title: doc.title, markdown: doc.markdown };
    }
    return { date, docId: null, title: date, markdown: '' };
  }

  @Post('/workspaces/:workspaceId/docs')
  async createDoc(
    @CurrentUser() user: CurrentUserType,
    @Param('workspaceId') workspaceId: string,
    @Body()
    body: {
      title?: string;
      markdown?: string;
      folder?: string[];
      capture?: boolean;
    }
  ) {
    await this.ac
      .user(user.id)
      .workspace(workspaceId)
      .assert('Workspace.CreateDoc');
    const folder = folderPath(body.folder);
    const title = maskSecrets(body.title ?? 'Untitled');
    const markdown = maskSecrets(body.markdown ?? '');
    const { docId } = await this.docWriter.createDoc(
      workspaceId,
      title.text,
      markdown.text,
      user.id
    );
    if (body.capture === true) {
      // A captured idea, as the app's capture box makes: Gale's new texts, until they are saved.
      await this.docWriter.setCaptured(
        workspaceId,
        docId,
        new Date().toISOString(),
        user.id
      );
    }
    this.logger.log(`created doc ${docId} in ${workspaceId} by ${user.id}`);
    const redacted = this.logRedacted(workspaceId, docId, [
      ...title.labels,
      ...markdown.labels,
    ]);
    const folderId = folder
      ? await this.fileInFolder(workspaceId, docId, folder, user.id)
      : undefined;
    return { docId, folderId, captured: body.capture === true, redacted };
  }

  /**
   * The kinds of secret blanked out of a write, logged without the values
   * and handed back so the caller knows; undefined for none.
   */
  private logRedacted(workspaceId: string, docId: string, labels: string[]) {
    const kinds = [...new Set(labels)];
    if (!kinds.length) return undefined;
    this.logger.warn(
      `blanked ${kinds.join(', ')} in a write to ${workspaceId}/${docId}`
    );
    return kinds;
  }

  /**
   * File a doc in the workspace's folder tree (the app's Organize folders),
   * making the folders on `folder` that don't exist yet. Filing it again in
   * the same folder changes nothing.
   */
  @Put('/workspaces/:workspaceId/docs/:docId/folder')
  async fileDoc(
    @CurrentUser() user: CurrentUserType,
    @Param('workspaceId') workspaceId: string,
    @Param('docId') docId: string,
    @Body() body: { folder?: string[] }
  ) {
    await this.ac
      .user(user.id)
      .workspace(workspaceId)
      .assert('Workspace.CreateDoc');
    await this.ac.user(user.id).doc(workspaceId, docId).assert('Doc.Read');
    const folder = folderPath(body.folder);
    if (!folder) throw new BadRequestException('folder is required');
    const folderId = await this.fileInFolder(
      workspaceId,
      docId,
      folder,
      user.id
    );
    return { ok: true, folderId };
  }

  /**
   * Link a doc under this one as a real reference, the relationship the
   * sidebar's note tree and backlinks are built from. A markdown link in a
   * doc body is only a hyperlink, so a doc linked that way stays parentless
   * and lands in the Inbox. Additive: existing links are left alone.
   */
  @Post('/workspaces/:workspaceId/docs/:docId/links')
  async linkDoc(
    @CurrentUser() user: CurrentUserType,
    @Param('workspaceId') workspaceId: string,
    @Param('docId') docId: string,
    @Body() body: { childDocId?: string }
  ) {
    const childDocId =
      typeof body.childDocId === 'string' ? body.childDocId.trim() : '';
    if (!childDocId) throw new BadRequestException('childDocId is required');
    await this.ac.user(user.id).doc(workspaceId, docId).assert('Doc.Update');
    await this.ac.user(user.id).doc(workspaceId, childDocId).assert('Doc.Read');
    await this.docWriter.linkDoc(workspaceId, docId, childDocId, user.id);
    this.logger.log(`linked ${childDocId} under ${workspaceId}/${docId}`);
    return { ok: true };
  }

  /**
   * Put lines under one block of a doc, as new blocks: every other block is
   * left as it was, which a markdown rewrite (PUT .../docs/:docId) can't
   * promise. An item is `{text, docId?, children?}`: `docId` links that note
   * at the end of the line, and `children` are paragraphs folded under it.
   * How an automation run from a line shows its result there.
   */
  /**
   * The files (images, attachments) on a block and on the blocks under it,
   * with the keys that download them from the workspace's blobs: how an
   * automation run from a line finds the photo or video on it.
   */
  @Get('/workspaces/:workspaceId/docs/:docId/blocks/:blockId/files')
  async getBlockFiles(
    @CurrentUser() user: CurrentUserType,
    @Param('workspaceId') workspaceId: string,
    @Param('docId') docId: string,
    @Param('blockId') blockId: string
  ) {
    await this.assertReadable(user.id, workspaceId, docId);
    const doc = await this.docReader.getDoc(workspaceId, docId);
    if (!doc) {
      throw new NotFound('Doc not found');
    }
    try {
      return { files: blockFiles(doc.bin, docId, blockId) };
    } catch (err) {
      if (err instanceof BlockNotFoundError) {
        throw new NotFound(`Block ${blockId} is not in this note`);
      }
      throw err;
    }
  }

  @Post('/workspaces/:workspaceId/docs/:docId/blocks/:blockId/children')
  async addUnderBlock(
    @CurrentUser() user: CurrentUserType,
    @Param('workspaceId') workspaceId: string,
    @Param('docId') docId: string,
    @Param('blockId') blockId: string,
    @Body() body: { items?: unknown }
  ) {
    const items = underBlockItems(body?.items);
    await this.ac.user(user.id).doc(workspaceId, docId).assert('Doc.Update');
    for (const linked of new Set(items.map(i => i.linkDocId))) {
      if (!linked) continue;
      await this.ac.user(user.id).doc(workspaceId, linked).assert('Doc.Read');
    }
    try {
      const { blockIds } = await this.docWriter.insertUnderBlock(
        workspaceId,
        docId,
        blockId,
        items,
        user.id
      );
      this.logger.log(
        `added ${blockIds.length} blocks under ${workspaceId}/${docId}#${blockId}`
      );
      return { ok: true, blockIds };
    } catch (err) {
      if (err instanceof BlockNotFoundError) {
        throw new NotFound(`Block ${blockId} is not in this note`);
      }
      throw err;
    }
  }

  /**
   * The note for a calendar event, the one the app's calendar opens for it,
   * made (titled `title`, starting with `markdown`) when the event has none.
   * A note created any other way isn't linked to the event, since the link
   * is a doc property that markdown can't set.
   */
  @Put('/workspaces/:workspaceId/calendar-events/:externalEventId/note')
  async ensureCalendarEventNote(
    @CurrentUser() user: CurrentUserType,
    @Param('workspaceId') workspaceId: string,
    @Param('externalEventId') externalEventId: string,
    @Body()
    body: {
      date?: string;
      title?: string;
      markdown?: string;
      folder?: string[];
    }
  ) {
    const eventId = externalEventId.trim();
    if (!eventId) throw new BadRequestException('externalEventId is required');
    if (!body.date || !/^\d{4}-\d{2}-\d{2}$/.test(body.date)) {
      throw new BadRequestException('date must be YYYY-MM-DD');
    }
    await this.ac
      .user(user.id)
      .workspace(workspaceId)
      .assert('Workspace.CreateDoc');
    const folder = folderPath(body.folder);
    const { docId, created } = await this.docWriter.ensureCalendarEventNote(
      workspaceId,
      { externalEventId: eventId, date: body.date },
      body.title?.trim() || 'Untitled',
      body.markdown ?? '',
      user.id
    );
    if (!created) {
      await this.ac.user(user.id).doc(workspaceId, docId).assert('Doc.Read');
      return { docId, created };
    }
    this.logger.log(`created note ${docId} for calendar event ${eventId}`);
    if (folder) await this.fileInFolder(workspaceId, docId, folder, user.id);
    return { docId, created };
  }

  private async fileInFolder(
    workspaceId: string,
    docId: string,
    folder: string[],
    userId: string
  ): Promise<string> {
    const folderId = await this.docWriter.fileInFolder(
      workspaceId,
      docId,
      folder,
      userId
    );
    this.logger.log(
      `filed ${docId} in ${workspaceId} under ${folder.join(' / ')}`
    );
    return folderId;
  }

  @Put('/workspaces/:workspaceId/docs/:docId')
  async editDoc(
    @CurrentUser() user: CurrentUserType,
    @Param('workspaceId') workspaceId: string,
    @Param('docId') docId: string,
    @Body() body: { markdown?: string; title?: string; capture?: boolean }
  ) {
    await this.ac.user(user.id).doc(workspaceId, docId).assert('Doc.Update');
    const title = maskSecrets(
      typeof body.title === 'string' ? body.title.trim() : ''
    );
    const uncapture = body.capture === false;
    if (typeof body.markdown !== 'string' && !title.text && !uncapture) {
      throw new BadRequestException('markdown, title or capture is required');
    }
    if (uncapture) {
      // A captured idea kept as a note of its own.
      await this.docWriter.setCaptured(workspaceId, docId, null, user.id);
    }
    let markdown: ReturnType<typeof maskSecrets> | undefined;
    if (typeof body.markdown === 'string') {
      // The whole body comes back on every update: a secret the note
      // already holds is the owner's, and stays.
      const current = findSecret(body.markdown)
        ? await this.docReader.getDocMarkdown(workspaceId, docId, false)
        : null;
      markdown = maskSecrets(body.markdown, current?.markdown ?? '');
      await this.docWriter.updateDoc(
        workspaceId,
        docId,
        markdown.text,
        user.id
      );
    }
    if (title.text) {
      await this.docWriter.updateDocMeta(
        workspaceId,
        docId,
        { title: title.text },
        user.id
      );
    }
    this.logger.log(`edited doc ${workspaceId}/${docId} by ${user.id}`);
    const redacted = this.logRedacted(workspaceId, docId, [
      ...title.labels,
      ...(markdown?.labels ?? []),
    ]);
    return { ok: true, redacted };
  }

  /** Moves a doc to the trash; it can be restored from there. */
  @Delete('/workspaces/:workspaceId/docs/:docId')
  async trashDoc(
    @CurrentUser() user: CurrentUserType,
    @Param('workspaceId') workspaceId: string,
    @Param('docId') docId: string
  ) {
    if (docId === workspaceId) {
      throw new BadRequestException('the workspace root cannot be trashed');
    }
    await this.ac.user(user.id).doc(workspaceId, docId).assert('Doc.Trash');
    await this.docWriter.trashDoc(workspaceId, docId, user.id);
    this.logger.log(`trashed doc ${workspaceId}/${docId} by ${user.id}`);
    return { ok: true };
  }

  @Post('/workspaces/:workspaceId/docs/:docId/update')
  async pushUpdate(
    @CurrentUser() user: CurrentUserType,
    @Param('workspaceId') workspaceId: string,
    @Param('docId') docId: string,
    @RawBody() body?: Buffer
  ) {
    await this.ac.user(user.id).doc(workspaceId, docId).assert('Doc.Update');
    if (!body?.length) {
      throw new BadRequestException('Empty update body');
    }
    await this.docStorage.pushDocUpdates(
      workspaceId,
      docId,
      [new Uint8Array(body)],
      user.id
    );
    this.logger.log(
      `pushed ${body.length}b update to ${workspaceId}/${docId} by ${user.id}`
    );
    return { ok: true };
  }
}
