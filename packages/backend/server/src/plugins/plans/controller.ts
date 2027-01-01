import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';

import type { CurrentUser as CurrentUserType } from '../../core/auth';
import { CurrentUser, RunPermission } from '../../core/auth';
import { PermissionAccess } from '../../core/permission';
import { catchUpText } from '../registry/catch-up';
import { planCatchUp } from './catch-up';
import { PlanService, planShape } from './service';
import { parsePlan } from './spec';
import { PLAN_TEMPLATES } from './templates';

/** The shipped plans with their steps laid out, for the app to draw. */
const TEMPLATES = PLAN_TEMPLATES.map(template => ({
  ...template,
  steps: planShape(parsePlan(template.source)),
}));

/**
 * Plans: start one on a task, watch its steps, answer its gates. Starting
 * and stopping a run needs what queueing an agent run needs; reading needs
 * the workspace.
 */
@Controller('/api/plans/workspaces/:workspaceId')
export class PlanController {
  constructor(
    private readonly ac: PermissionAccess,
    private readonly plans: PlanService
  ) {}

  private async assertRead(user: CurrentUserType, workspaceId: string) {
    await this.ac.user(user.id).workspace(workspaceId).assert('Workspace.Read');
  }

  private async assertManage(user: CurrentUserType, workspaceId: string) {
    await this.ac
      .user(user.id)
      .workspace(workspaceId)
      .assert('Workspace.Settings.Update');
  }

  /** Plans that ship with the server. */
  @Get('/templates')
  async templates(
    @CurrentUser() user: CurrentUserType,
    @Param('workspaceId') workspaceId: string
  ) {
    await this.assertRead(user, workspaceId);
    return { templates: TEMPLATES };
  }

  /**
   * Is this YAML a plan? The parsed plan, or what is wrong with it: among
   * the rest, a lane two roles write (each lane has one owner) and an `asks`
   * naming neither a role nor the user.
   */
  @Post('/check')
  async check(
    @CurrentUser() user: CurrentUserType,
    @Param('workspaceId') workspaceId: string,
    @Body() body: { plan?: unknown }
  ) {
    await this.assertRead(user, workspaceId);
    return this.plans.check(body?.plan);
  }

  /**
   * What a run of a plan is likely to cost, before starting one: the same
   * `template`, `planDocId` or `plan` as starting it takes.
   */
  @Post('/estimate')
  async estimate(
    @CurrentUser() user: CurrentUserType,
    @Param('workspaceId') workspaceId: string,
    @Body() body: Record<string, unknown>
  ) {
    await this.assertRead(user, workspaceId);
    return { estimate: await this.plans.estimate(workspaceId, body ?? {}) };
  }

  /**
   * Start a plan: `{goal, deviceKey, docId?, blockId?}` and one of
   * `template` (a shipped plan's id), `planDocId` (a plan note) or `plan`
   * (the YAML itself).
   */
  @Post('/runs')
  async start(
    @CurrentUser() user: CurrentUserType,
    @Param('workspaceId') workspaceId: string,
    @Body() body: Record<string, unknown>
  ) {
    await this.assertManage(user, workspaceId);
    return { run: await this.plans.start(workspaceId, user.id, body ?? {}) };
  }

  @Get('/runs')
  async list(
    @CurrentUser() user: CurrentUserType,
    @Param('workspaceId') workspaceId: string,
    @Query('docId') docId?: string,
    @Query('limit') limit?: string
  ) {
    await this.assertRead(user, workspaceId);
    return {
      runs: await this.plans.list(workspaceId, {
        docId: docId || undefined,
        limit: limit ? Number(limit) || undefined : undefined,
      }),
    };
  }

  /**
   * Runs stopped at a gate; with `mine`, those the caller started, who
   * alone may answer. Before `/runs/:id`, which would take it.
   */
  @Get('/runs/waiting')
  async waiting(
    @CurrentUser() user: CurrentUserType,
    @Param('workspaceId') workspaceId: string,
    @Query('mine') mine?: string
  ) {
    await this.assertRead(user, workspaceId);
    return {
      runs: await this.plans.waiting(workspaceId, mine ? user.id : undefined),
    };
  }

  @Get('/runs/:id')
  async get(
    @CurrentUser() user: CurrentUserType,
    @Param('workspaceId') workspaceId: string,
    @Param('id') id: string
  ) {
    await this.assertRead(user, workspaceId);
    return { run: await this.plans.get(workspaceId, id) };
  }

  /**
   * The run as a catch-up: the gates waiting on the person, each step's
   * tag, one next move; `text` is the same, written out.
   */
  @Get('/runs/:id/catch-up')
  async catchUp(
    @CurrentUser() user: CurrentUserType,
    @Param('workspaceId') workspaceId: string,
    @Param('id') id: string
  ) {
    await this.assertRead(user, workspaceId);
    const catchUp = planCatchUp(await this.plans.get(workspaceId, id));
    return { catchUp, text: catchUpText(catchUp) };
  }

  /** Answer a gate: `{option, text?}`. */
  @RunPermission('run.approve')
  @Post('/runs/:id/steps/:stepId/answer')
  async answer(
    @CurrentUser() user: CurrentUserType,
    @Param('workspaceId') workspaceId: string,
    @Param('id') id: string,
    @Param('stepId') stepId: string,
    @Body() body: Record<string, unknown>
  ) {
    await this.assertRead(user, workspaceId);
    return {
      run: await this.plans.answer(
        workspaceId,
        id,
        stepId,
        user.id,
        body ?? {}
      ),
    };
  }

  @RunPermission('run.stop')
  @Post('/runs/:id/stop')
  async stop(
    @CurrentUser() user: CurrentUserType,
    @Param('workspaceId') workspaceId: string,
    @Param('id') id: string
  ) {
    await this.assertManage(user, workspaceId);
    return { run: await this.plans.stop(workspaceId, id, user.id) };
  }
}
