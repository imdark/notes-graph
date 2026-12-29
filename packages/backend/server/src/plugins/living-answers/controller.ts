import { Controller, Get, Param, Post } from '@nestjs/common';

import type { CurrentUser as CurrentUserType } from '../../core/auth';
import { CurrentUser } from '../../core/auth';
import { PermissionAccess } from '../../core/permission';
import { LivingAnswerService } from './service';

/** Living answer notes, for the automation that keeps them current. */
@Controller('/api/notes/workspaces/:workspaceId/living-answers')
export class LivingAnswerController {
  constructor(
    private readonly ac: PermissionAccess,
    private readonly answers: LivingAnswerService
  ) {}

  @Get('/')
  async list(
    @CurrentUser() user: CurrentUserType,
    @Param('workspaceId') workspaceId: string
  ) {
    await this.ac.user(user.id).workspace(workspaceId).assert('Workspace.Read');
    return { answers: await this.answers.list(workspaceId, user.id) };
  }

  /** Brings one answer up to date; asks the model only if a note changed. */
  @Post('/:docId/refresh')
  async refresh(
    @CurrentUser() user: CurrentUserType,
    @Param('workspaceId') workspaceId: string,
    @Param('docId') docId: string
  ) {
    await this.ac.user(user.id).doc(workspaceId, docId).assert('Doc.Update');
    return await this.answers.refresh(workspaceId, docId, user.id);
  }
}
