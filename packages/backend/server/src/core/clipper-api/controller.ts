import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Get,
  Logger,
  Param,
  Post,
  Put,
} from '@nestjs/common';

import { Models } from '../../models';
import type { CurrentUser as CurrentUserType } from '../auth';
import { CurrentUser } from '../auth';
import { DatabaseDocReader, DocWriter } from '../doc';
import { clipUrlKey } from '../doc/clip-notes';
import { PermissionAccess } from '../permission';
import { ProjectService } from '../projects';

/** Players a clip may add: the clipper downloads at most 4 videos a post. */
const MAX_CLIP_FILES = 8;
const MAX_YOUTUBE = 4;
const MAX_TITLE = 500;

const YOUTUBE_HOST =
  /^(?:www\.|m\.|music\.)?(?:youtube\.com|youtube-nocookie\.com)$/;
const VIDEO_ID = /^[\w-]{11}$/;

/** The id of a YouTube video link, as the app's `youtubeVideoId`; else null. */
export function youtubeVideoId(url: string): string | null {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  let id: string | null = null;
  if (u.hostname === 'youtu.be') {
    id = u.pathname.split('/')[1] ?? null;
  } else if (YOUTUBE_HOST.test(u.hostname)) {
    const [, first, second] = u.pathname.split('/');
    if (first === 'watch') id = u.searchParams.get('v');
    else if (['embed', 'shorts', 'live', 'v'].includes(first)) id = second;
  }
  return id && VIDEO_ID.test(id) ? id : null;
}

/**
 * The YouTube players a clip gets, as the app's `addPlayableVideos` picks
 * them: the clipped page's own video unless a file of it came along, then
 * the page's embedded ones, each once.
 */
export function clipYoutubePlayers(
  sourceUrl: string | null,
  title: string,
  embeds: string[],
  hasFiles: boolean
) {
  const players: { url: string; videoId: string; title: string | null }[] = [];
  const seen = new Set<string>();
  const own = sourceUrl ? youtubeVideoId(sourceUrl) : null;
  if (sourceUrl && own) {
    seen.add(own);
    if (!hasFiles) players.push({ url: sourceUrl, videoId: own, title });
  }
  for (const url of embeds) {
    if (players.length >= MAX_YOUTUBE) break;
    const videoId = typeof url === 'string' ? youtubeVideoId(url) : null;
    if (!videoId || seen.has(videoId)) continue;
    seen.add(videoId);
    players.push({
      url: `https://www.youtube.com/watch?v=${videoId}`,
      videoId,
      title: null,
    });
  }
  return players;
}

const text = (value: unknown, max: number) =>
  typeof value === 'string' ? value.trim().slice(0, max) : '';

/** A page address the clipper sends, or null when it isn't one. */
const pageUrl = (value: unknown) =>
  typeof value === 'string' && clipUrlKey(value) ? value.trim() : null;

/**
 * Where to file a clip. A field left out keeps what the note has; '' takes it
 * out of its parent or project. The same as the app's ClipFiling.
 */
interface ClipFiling {
  parentId?: string;
  newParentTitle?: string;
  previousParentId?: string;
  projectId?: string;
}

/**
 * The web clipper's API: it writes a clip into a cloud workspace as the
 * signed-in user, without opening the app. The note is the one the app's
 * clipper import makes (ImportClipperService): the page's markdown, its
 * images as blobs, its videos as players, the `clipSource` property, filed
 * under a parent note and that parent's project. Images and videos are
 * uploaded first, with the GraphQL blob mutations, and named by key.
 */
@Controller('/api/clipper')
export class ClipperApiController {
  private readonly logger = new Logger(ClipperApiController.name);

  constructor(
    private readonly ac: PermissionAccess,
    private readonly models: Models,
    private readonly docReader: DatabaseDocReader,
    private readonly docWriter: DocWriter,
    private readonly projects: ProjectService
  ) {}

  /** The workspaces the user can clip into, for the clipper's settings. */
  @Get('/workspaces')
  async workspaces(@CurrentUser() user: CurrentUserType) {
    const roles = await this.models.workspaceUser.getUserActiveRoles(user.id);
    const workspaces: { id: string; name: string }[] = [];
    for (const { workspaceId } of roles) {
      const canClip = await this.ac
        .user(user.id)
        .workspace(workspaceId)
        .can('Workspace.CreateDoc');
      if (!canClip) continue;
      const content = await this.docReader
        .getWorkspaceContent(workspaceId)
        .catch(() => null);
      workspaces.push({ id: workspaceId, name: content?.name || 'Workspace' });
    }
    return { workspaces };
  }

  /**
   * Makes a clip's note from its title and link, so it exists while the page
   * is read. With `reuseExisting`, answers with an earlier clip of the page
   * instead, `existing` set, and makes nothing.
   */
  @Post('/workspaces/:workspaceId/clips')
  async createClip(
    @CurrentUser() user: CurrentUserType,
    @Param('workspaceId') workspaceId: string,
    @Body()
    body: {
      title?: string;
      markdown?: string;
      sourceUrl?: string;
      reuseExisting?: boolean;
    }
  ) {
    await this.ac
      .user(user.id)
      .workspace(workspaceId)
      .assert('Workspace.CreateDoc');
    const sourceUrl = pageUrl(body.sourceUrl);
    if (body.reuseExisting && sourceUrl) {
      const existing = await this.docWriter.findClipNote(
        workspaceId,
        sourceUrl
      );
      const readable =
        existing &&
        (await this.ac
          .user(user.id)
          .doc(workspaceId, existing)
          .can('Doc.Read'));
      if (existing && readable) return { docId: existing, existing: true };
    }
    const title = text(body.title, MAX_TITLE) || 'Clipped page';
    const { docId } = await this.docWriter.createDoc(
      workspaceId,
      title,
      typeof body.markdown === 'string' ? body.markdown : '',
      user.id
    );
    // Marks the note as a clip, which offers "Compile into my notes" on it,
    // and keeps where it came from.
    await this.docWriter.setClipSource(
      workspaceId,
      docId,
      {
        url: sourceUrl ?? undefined,
        clippedAt: new Date().toISOString(),
      },
      user.id
    );
    this.logger.log(`clipped ${workspaceId}/${docId} for ${user.id}`);
    return { docId, existing: false };
  }

  /**
   * Fills a clip's note with the page: its markdown (images as
   * `blob://<key>`), the title the page gave, and a player for each video
   * file (uploaded already, by key) and YouTube video.
   */
  @Put('/workspaces/:workspaceId/clips/:docId')
  async fillClip(
    @CurrentUser() user: CurrentUserType,
    @Param('workspaceId') workspaceId: string,
    @Param('docId') docId: string,
    @Body()
    body: {
      title?: string;
      markdown?: string;
      sourceUrl?: string;
      videos?: { key?: string; name?: string }[];
      videoEmbeds?: string[];
    }
  ) {
    await this.ac.user(user.id).doc(workspaceId, docId).assert('Doc.Update');
    if (typeof body.markdown !== 'string') {
      throw new BadRequestException('markdown is required');
    }
    const videos = Array.isArray(body.videos) ? body.videos : [];
    const embeds = Array.isArray(body.videoEmbeds) ? body.videoEmbeds : [];
    if (videos.length > MAX_CLIP_FILES || embeds.length > 100) {
      throw new BadRequestException('too many videos');
    }
    const files: {
      sourceId: string;
      name: string;
      size: number;
      type: string;
    }[] = [];
    for (const video of videos) {
      const key = text(video?.key, 200);
      const blob = key ? await this.models.blob.get(workspaceId, key) : null;
      if (!blob || blob.deletedAt || blob.status !== 'completed') {
        throw new BadRequestException(
          `No file with key ${key} in this workspace: upload it first.`
        );
      }
      files.push({
        sourceId: key,
        name: text(video.name, 200) || key,
        size: blob.size,
        type: blob.mime || 'application/octet-stream',
      });
    }
    const sourceUrl = pageUrl(body.sourceUrl);
    const title = text(body.title, MAX_TITLE);

    await this.docWriter.updateDoc(workspaceId, docId, body.markdown, user.id);
    if (title) {
      await this.docWriter.updateDocMeta(
        workspaceId,
        docId,
        { title },
        user.id
      );
    }
    const youtube = clipYoutubePlayers(
      sourceUrl,
      title,
      embeds,
      !!files.length
    );
    if (files.length || youtube.length) {
      await this.docWriter.insertClipPlayers(
        workspaceId,
        docId,
        sourceUrl,
        files,
        youtube,
        user.id
      );
    }
    return { ok: true };
  }

  /** The notes and projects a clip's note can be filed under. */
  @Get('/workspaces/:workspaceId/clips/:docId/targets')
  async targets(
    @CurrentUser() user: CurrentUserType,
    @Param('workspaceId') workspaceId: string,
    @Param('docId') docId: string
  ) {
    await this.ac.user(user.id).workspace(workspaceId).assert('Workspace.Read');
    const parents = await this.docWriter.listClipParents(workspaceId, docId);
    const projects = (await this.projects.listProjects(workspaceId)).map(
      ({ id, name }) => ({ id, name })
    );
    return { targets: { parents, projects } };
  }

  /**
   * Files a clip's note under a parent note (made when `newParentTitle`
   * names none), in the parent's project, or in none with no parent: the
   * Inbox. Answers the made parent's id and the project the note went into,
   * as the app's ClipFiled.
   */
  @Post('/workspaces/:workspaceId/clips/:docId/filing')
  async file(
    @CurrentUser() user: CurrentUserType,
    @Param('workspaceId') workspaceId: string,
    @Param('docId') docId: string,
    @Body() filing: ClipFiling
  ) {
    await this.ac.user(user.id).doc(workspaceId, docId).assert('Doc.Update');
    const previousParentId = text(filing.previousParentId, 100);
    let parentId: string | undefined =
      typeof filing.parentId === 'string' ? filing.parentId.trim() : undefined;
    const newParentTitle = text(filing.newParentTitle, MAX_TITLE);
    if (newParentTitle) {
      // A note that has the title is used: the clipper asks again when an
      // answer is lost, and the same choice must not make a second note.
      parentId =
        (await this.docWriter.findNoteByTitle(
          workspaceId,
          newParentTitle,
          docId
        )) ?? undefined;
      if (!parentId) {
        await this.ac
          .user(user.id)
          .workspace(workspaceId)
          .assert('Workspace.CreateDoc');
        parentId = (
          await this.docWriter.createDoc(
            workspaceId,
            newParentTitle,
            '',
            user.id
          )
        ).docId;
      }
    }
    if (parentId !== undefined) {
      if (previousParentId && previousParentId !== parentId) {
        await this.ac
          .user(user.id)
          .doc(workspaceId, previousParentId)
          .assert('Doc.Update');
        await this.docWriter.unlinkDoc(
          workspaceId,
          previousParentId,
          docId,
          user.id
        );
      }
      if (parentId) {
        await this.ac
          .user(user.id)
          .doc(workspaceId, parentId)
          .assert('Doc.Update');
        // Asked again when an answer is lost: never linked twice.
        await this.docWriter.unlinkDoc(workspaceId, parentId, docId, user.id);
        await this.docWriter.linkDoc(workspaceId, parentId, docId, user.id);
      }
    }

    const filed: {
      parentId?: string;
      project?: { id: string; name: string } | null;
    } = newParentTitle && parentId ? { parentId } : {};
    let projectId =
      typeof filing.projectId === 'string'
        ? filing.projectId.trim()
        : undefined;
    if (projectId === undefined && parentId === undefined)
      return { ok: true, ...filed };
    if (projectId === undefined) {
      // A note is in a project by being one of its notes; the parent's own
      // project is the one the clip joins.
      const parentProject = parentId
        ? await this.models.project.getDocProject(workspaceId, parentId)
        : null;
      const project = parentProject
        ? await this.projects.getProject(parentProject.projectId)
        : null;
      filed.project = project ? { id: project.id, name: project.name } : null;
      projectId = project?.id ?? '';
    }
    const current = await this.models.project.getDocProject(workspaceId, docId);
    if (projectId) {
      if (current?.projectId !== projectId) {
        await this.assertProjectManage(user.id, workspaceId, projectId);
        await this.projects.moveDocToProject(workspaceId, docId, projectId);
      }
    } else if (current) {
      await this.assertProjectManage(user.id, workspaceId, current.projectId);
      await this.projects.removeDocFromProject(current.projectId, docId);
    }
    return { ok: true, ...filed };
  }

  /** As the projects resolver: a project admin, or a workspace manager. */
  private async assertProjectManage(
    userId: string,
    workspaceId: string,
    projectId: string
  ) {
    const project = await this.projects.getProject(projectId);
    if (project.workspaceId !== workspaceId) {
      throw new ForbiddenException('That project is in another workspace.');
    }
    if (await this.projects.isProjectAdmin(projectId, userId)) return;
    await this.ac
      .user(userId)
      .workspace(workspaceId)
      .assert('Workspace.Users.Manage');
  }
}
