import { Body, Controller, Get, Param, Post, Query, Req } from '@nestjs/common';
import type { Request } from 'express';

import { ActionForbidden, BadRequest } from '../../base';
import type { CurrentUser as CurrentUserType } from '../../core/auth';
import { CurrentUser } from '../../core/auth';
import { PermissionAccess } from '../../core/permission';
import { NoteEditService } from './service';

function editIdsOf(value: unknown): string[] | undefined {
  if (value === undefined || value === null) return undefined;
  if (Array.isArray(value) && value.every(id => typeof id === 'string')) {
    return value;
  }
  throw new BadRequest('editIds must be a list of edit ids.');
}

/**
 * Bulk edits to notes that wait for a person. Agents and automations propose
 * and read with an access token; approving, rejecting and undoing take the
 * person's own sign-in, so none of them can approve its own edits.
 */
@Controller('/api/note-edits/workspaces/:workspaceId/batches')
export class NoteEditController {
  constructor(
    private readonly ac: PermissionAccess,
    private readonly noteEdits: NoteEditService
  ) {}

  private async assertRead(user: CurrentUserType, workspaceId: string) {
    await this.ac.user(user.id).workspace(workspaceId).assert('Workspace.Read');
  }

  private async assertPerson(
    req: Request,
    user: CurrentUserType,
    workspaceId: string
  ) {
    if (req.authType !== 'session' && req.authType !== 'jwt') {
      throw new ActionForbidden(
        'Only the person can answer or undo a proposal, signed in to the app.'
      );
    }
    await this.assertRead(user, workspaceId);
  }

  /**
   * Propose edits: `{title, reason?, key?, edits: [...], agent?}`. No note
   * changes. Edits that can't be made come back in `skipped`.
   */
  @Post()
  async propose(
    @CurrentUser() user: CurrentUserType,
    @Param('workspaceId') workspaceId: string,
    @Body() body: { agent?: unknown }
  ) {
    await this.assertRead(user, workspaceId);
    return await this.noteEdits.propose(workspaceId, user.id, body, {
      agent: typeof body?.agent === 'string' ? body.agent : undefined,
    });
  }

  /** The caller's batches, newest first; with `key`, of that pass only. */
  @Get()
  async list(
    @CurrentUser() user: CurrentUserType,
    @Param('workspaceId') workspaceId: string,
    @Query('key') key?: string,
    @Query('limit') limit?: string
  ) {
    await this.assertRead(user, workspaceId);
    return {
      batches: await this.noteEdits.list(workspaceId, user.id, {
        key: key || undefined,
        limit: limit ? Number(limit) || undefined : undefined,
      }),
    };
  }

  @Get('/:id')
  async get(
    @CurrentUser() user: CurrentUserType,
    @Param('workspaceId') workspaceId: string,
    @Param('id') id: string
  ) {
    await this.assertRead(user, workspaceId);
    return { batch: await this.noteEdits.get(workspaceId, user.id, id) };
  }

  /** Make the edits in `{editIds}`; the others are declined. */
  @Post('/:id/approve')
  async approve(
    @Req() req: Request,
    @CurrentUser() user: CurrentUserType,
    @Param('workspaceId') workspaceId: string,
    @Param('id') id: string,
    @Body() body: { editIds?: unknown }
  ) {
    await this.assertPerson(req, user, workspaceId);
    const editIds = editIdsOf(body?.editIds) ?? [];
    return {
      batch: await this.noteEdits.approve(workspaceId, user.id, id, editIds),
    };
  }

  @Post('/:id/reject')
  async reject(
    @Req() req: Request,
    @CurrentUser() user: CurrentUserType,
    @Param('workspaceId') workspaceId: string,
    @Param('id') id: string
  ) {
    await this.assertPerson(req, user, workspaceId);
    return { batch: await this.noteEdits.reject(workspaceId, user.id, id) };
  }

  /** Take back the edits in `{editIds?}`, or all of them. */
  @Post('/:id/undo')
  async undo(
    @Req() req: Request,
    @CurrentUser() user: CurrentUserType,
    @Param('workspaceId') workspaceId: string,
    @Param('id') id: string,
    @Body() body: { editIds?: unknown }
  ) {
    await this.assertPerson(req, user, workspaceId);
    return {
      batch: await this.noteEdits.undo(
        workspaceId,
        user.id,
        id,
        editIdsOf(body?.editIds)
      ),
    };
  }
}
