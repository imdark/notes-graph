import {
  Body,
  Controller,
  Delete,
  Get,
  NotFoundException,
  Param,
  Post,
  Query,
  Res,
} from '@nestjs/common';
import type { Response } from 'express';

import { Config } from '../../../base';
import type { CurrentUser as CurrentUserType } from '../../../core/auth';
import { CurrentUser, RunPermission } from '../../../core/auth';
import { PermissionAccess } from '../../../core/permission';
import { LibraryService } from './service';

/**
 * The skill library (service.ts). Anyone in the workspace reads it, and a
 * runner fetches a library skill's files with its token; importing,
 * analyzing, approving permissions and removing take the right to change
 * the workspace's settings, as automations do.
 */
@Controller(['/api/registry/workspaces/:workspaceId/library'])
export class LibraryController {
  constructor(
    private readonly ac: PermissionAccess,
    private readonly config: Config,
    private readonly library: LibraryService
  ) {}

  private async canRead(user: CurrentUserType, workspaceId: string) {
    if (!this.config.registry.enabled) {
      throw new NotFoundException('Registry API is not enabled on this server');
    }
    await this.ac.user(user.id).workspace(workspaceId).assert('Workspace.Read');
  }

  private async canChange(user: CurrentUserType, workspaceId: string) {
    await this.canRead(user, workspaceId);
    await this.ac
      .user(user.id)
      .workspace(workspaceId)
      .assert('Workspace.Settings.Update');
  }

  @Get('/')
  async list(
    @CurrentUser() user: CurrentUserType,
    @Param('workspaceId') workspaceId: string
  ) {
    await this.canRead(user, workspaceId);
    return { items: await this.library.list(workspaceId) };
  }

  /** What a GitHub link offers, without importing it. */
  @Post('/preview')
  async preview(
    @CurrentUser() user: CurrentUserType,
    @Param('workspaceId') workspaceId: string,
    @Body() body: { url?: string }
  ) {
    await this.canChange(user, workspaceId);
    return await this.library.preview(workspaceId, String(body?.url ?? ''));
  }

  /** Import the chosen items from a link: {url, sha?, paths?}. */
  @Post('/import')
  async import(
    @CurrentUser() user: CurrentUserType,
    @Param('workspaceId') workspaceId: string,
    @Body() body: Record<string, unknown>
  ) {
    await this.canChange(user, workspaceId);
    return {
      items: await this.library.import(workspaceId, user.id, body ?? {}),
    };
  }

  @Post('/:id/analyze')
  async analyze(
    @CurrentUser() user: CurrentUserType,
    @Param('workspaceId') workspaceId: string,
    @Param('id') id: string
  ) {
    await this.canChange(user, workspaceId);
    return { item: await this.library.analyze(workspaceId, user.id, id) };
  }

  /** Approve permissions for every run given the item: {permissions}. */
  @RunPermission('run.approve')
  @Post('/:id/permissions')
  async approve(
    @CurrentUser() user: CurrentUserType,
    @Param('workspaceId') workspaceId: string,
    @Param('id') id: string,
    @Body() body: { permissions?: unknown }
  ) {
    await this.canChange(user, workspaceId);
    return {
      item: await this.library.approve(workspaceId, id, body?.permissions),
    };
  }

  /** Install the item's dependencies on a device: {deviceKey}. */
  @Post('/:id/prepare')
  async prepare(
    @CurrentUser() user: CurrentUserType,
    @Param('workspaceId') workspaceId: string,
    @Param('id') id: string,
    @Body() body: { deviceKey?: string }
  ) {
    await this.canChange(user, workspaceId);
    return await this.library.prepare(
      workspaceId,
      user.id,
      id,
      String(body?.deviceKey ?? '')
    );
  }

  @Delete('/:id')
  async remove(
    @CurrentUser() user: CurrentUserType,
    @Param('workspaceId') workspaceId: string,
    @Param('id') id: string
  ) {
    await this.canChange(user, workspaceId);
    return { removed: await this.library.remove(workspaceId, id) };
  }

  @Get('/:id/SKILL.md')
  async skillMd(
    @CurrentUser() user: CurrentUserType,
    @Param('workspaceId') workspaceId: string,
    @Param('id') id: string,
    @Res() res: Response
  ) {
    await this.canRead(user, workspaceId);
    const skill = await this.library.file(workspaceId, id);
    if (!skill) {
      throw new NotFoundException(`No library skill '${id}' in this workspace`);
    }
    res.setHeader('content-type', 'text/markdown; charset=utf-8');
    res.setHeader(
      'content-disposition',
      `attachment; filename="${skill.name}-SKILL.md"`
    );
    res.send(skill.text);
  }

  /** One of a library skill's other files, by its path in the skill folder. */
  @Get('/:id/file')
  async file(
    @CurrentUser() user: CurrentUserType,
    @Param('workspaceId') workspaceId: string,
    @Param('id') id: string,
    @Query('path') path: string,
    @Res() res: Response
  ) {
    await this.canRead(user, workspaceId);
    const file = path ? await this.library.file(workspaceId, id, path) : null;
    if (!file) throw new NotFoundException(`No file '${path}' in that skill`);
    res.setHeader('content-type', 'text/plain; charset=utf-8');
    res.send(file.text);
  }
}
