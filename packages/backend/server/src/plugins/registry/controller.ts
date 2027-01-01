import {
  Body,
  Controller,
  Delete,
  Get,
  NotFoundException,
  Param,
  Post,
  Put,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import type { Request, Response } from 'express';

import { BadRequest, Config } from '../../base';
import type { CurrentUser as CurrentUserType } from '../../core/auth';
import { automationOfToken, CurrentUser, RunPermission } from '../../core/auth';
import { PermissionAccess } from '../../core/permission';
import { Models } from '../../models';
import { parseJobKinds } from '../../models/registry-job';
import { PushPolicySchema } from '../../models/user-settings';
import { AiSessionService } from './ai-sessions';
import { RegistryHealthService } from './health';
import { RegistryJobService } from './jobs';
import { agentRoutesDto, parseSavedRoutes } from './model-router';
import { type AgentSettings, MonitoringAgentService } from './monitoring-agent';
import { AgentPushService } from './push';
import { localMinutes } from './push-policy';
import { RouterAuditService } from './router-audit-service';
import { RegistryService } from './service';
import { SkillNoteService } from './skill-notes';
import { SkillTextService } from './skill-text';
import { SkillUsageService } from './skill-usage';
import type { DeviceStatusBody, RegisterDeviceBody } from './types';

/**
 * Device registry API for deployment and agent-execution targets.
 *
 * Authenticated with a Personal Access Token, the same way the notes API is
 * (`/api/notes`), so external tooling such as the `wf` CLI can register a
 * machine without a browser session. Reads need workspace read; writes need
 * settings update, which keeps a viewer from rewriting the fleet.
 */
// `/api/inventory` is the pre-rename path: installed APKs and older `wf`
// runners still call it, so it stays served alongside the new one.
@Controller(['/api/registry', '/api/inventory'])
export class RegistryController {
  constructor(
    private readonly ac: PermissionAccess,
    private readonly models: Models,
    private readonly service: RegistryService,
    private readonly jobs: RegistryJobService,
    private readonly health: RegistryHealthService,
    private readonly monitoringAgent: MonitoringAgentService,
    private readonly config: Config,
    private readonly skillNotes: SkillNoteService,
    private readonly aiSessions: AiSessionService,
    private readonly push: AgentPushService,
    private readonly skillText: SkillTextService,
    private readonly skillUsage: SkillUsageService,
    private readonly routerAudit: RouterAuditService
  ) {
    // A session's person is told when its agent waits on them or is done.
    this.aiSessions.onStateChange(session => {
      this.push.aiSessionState(session).catch(() => undefined);
    });
  }

  private assertEnabled() {
    if (!this.config.registry.enabled) {
      throw new NotFoundException('Registry API is not enabled on this server');
    }
  }

  /** Validate a token and list the caller's workspaces, for CLI login. */
  @Get('/session')
  async session(@CurrentUser() user: CurrentUserType) {
    this.assertEnabled();
    const workspaceIds = await this.models.workspaceUser.getUserWorkspaceIds(
      user.id
    );
    return {
      user: { id: user.id, email: user.email, name: user.name },
      workspaceIds,
    };
  }

  // ── phone push ─────────────────────────────────────────────────────────
  //
  // Per user, not per workspace: a run's questions go to whoever started it,
  // in whichever workspace it runs.

  /** A phone asks to be told when a run it started is waiting on it. */
  @Post('/push-tokens')
  async registerPushToken(
    @CurrentUser() user: CurrentUserType,
    @Body() body: { token?: string; platform?: string }
  ) {
    this.assertEnabled();
    const token = String(body?.token ?? '').trim();
    if (!token || token.length > 4096) {
      throw new BadRequest('token is required');
    }
    const platform = body?.platform === 'ios' ? 'ios' : 'android';
    await this.models.userPushToken.register(user.id, token, platform);
    return { ok: true, enabled: !!this.config.registry.fcmServiceAccount };
  }

  /** On sign-out: this phone should stop hearing about this user's runs. */
  @Post('/push-tokens/remove')
  async removePushToken(
    @CurrentUser() user: CurrentUserType,
    @Body() body: { token?: string }
  ) {
    this.assertEnabled();
    const removed = await this.models.userPushToken.unregister(
      user.id,
      String(body?.token ?? '')
    );
    return { ok: removed > 0 };
  }

  /** When pushes other than questions may go out: quiet hours, a daily limit. */
  @Get('/push-policy')
  async getPushPolicy(@CurrentUser() user: CurrentUserType) {
    this.assertEnabled();
    const settings = await this.models.userSettings.get(user.id);
    return { policy: settings.pushPolicy ?? {} };
  }

  @RunPermission('fleet.change')
  @Put('/push-policy')
  async setPushPolicy(
    @CurrentUser() user: CurrentUserType,
    @Body() body: { policy?: unknown }
  ) {
    this.assertEnabled();
    const parsed = PushPolicySchema.safeParse(body?.policy ?? {});
    if (!parsed.success) {
      throw new BadRequest(
        `policy: ${parsed.error.issues.map(i => `${i.path.join('.')} ${i.message}`).join('; ')}`
      );
    }
    const quiet = parsed.data.quietHours;
    if (quiet && localMinutes(quiet.timeZone, new Date()) === null) {
      throw new BadRequest(`policy: unknown time zone ${quiet.timeZone}`);
    }
    await this.models.userSettings.set(user.id, { pushPolicy: parsed.data });
    return { policy: parsed.data };
  }

  /**
   * The model and effort agent runs start on, by kind of run: the router's
   * defaults and what this user saved over them (the Agents page).
   */
  @Get('/agent-routes')
  async getAgentRoutes(@CurrentUser() user: CurrentUserType) {
    this.assertEnabled();
    const settings = await this.models.userSettings.get(user.id);
    return agentRoutesDto(settings.agentRoutes);
  }

  /** Replaces the saved choices; a kind left out goes back to its default. */
  @RunPermission('fleet.change')
  @Put('/agent-routes')
  async setAgentRoutes(
    @CurrentUser() user: CurrentUserType,
    @Body() body: { saved?: unknown }
  ) {
    this.assertEnabled();
    const parsed = parseSavedRoutes(body?.saved ?? {});
    if ('error' in parsed) throw new BadRequest(`saved: ${parsed.error}`);
    await this.models.userSettings.set(user.id, { agentRoutes: parsed.saved });
    return agentRoutesDto(parsed.saved);
  }

  @Get('/workspaces/:workspaceId/devices')
  async list(
    @CurrentUser() user: CurrentUserType,
    @Param('workspaceId') workspaceId: string,
    @Query('kind') kind?: string,
    @Query('agentTarget') agentTarget?: string
  ) {
    this.assertEnabled();
    await this.ac.user(user.id).workspace(workspaceId).assert('Workspace.Read');
    const devices = await this.service.list(workspaceId, {
      kind: kind || undefined,
      agentTarget:
        agentTarget === undefined ? undefined : agentTarget === 'true',
    });
    return { devices: await this.service.viewFor(user.id, devices) };
  }

  @Get('/workspaces/:workspaceId/devices/:key')
  async get(
    @CurrentUser() user: CurrentUserType,
    @Param('workspaceId') workspaceId: string,
    @Param('key') key: string
  ) {
    this.assertEnabled();
    await this.ac.user(user.id).workspace(workspaceId).assert('Workspace.Read');
    const device = await this.service.get(workspaceId, key);
    if (!device) {
      throw new NotFoundException(`No device '${key}' in this workspace`);
    }
    const [viewed] = await this.service.viewFor(user.id, [device]);
    return { device: viewed };
  }

  /** Create or update a device. Idempotent on (workspace, key). */
  @RunPermission('fleet.change')
  @Post('/workspaces/:workspaceId/devices')
  async register(
    @CurrentUser() user: CurrentUserType,
    @Param('workspaceId') workspaceId: string,
    @Body() body: RegisterDeviceBody
  ) {
    this.assertEnabled();
    await this.ac
      .user(user.id)
      .workspace(workspaceId)
      .assert('Workspace.Settings.Update');
    const device = await this.service.register(
      workspaceId,
      user.id,
      body ?? {}
    );
    return { device };
  }

  /**
   * How many jobs the device runs at once. Its own call, not part of
   * registration: `wf` re-registers with the whole record, which would
   * otherwise reset what was set here.
   */
  @RunPermission('fleet.change')
  @Post('/workspaces/:workspaceId/devices/:key/max-jobs')
  async setMaxJobs(
    @CurrentUser() user: CurrentUserType,
    @Param('workspaceId') workspaceId: string,
    @Param('key') key: string,
    @Body() body: { maxJobs?: number | null }
  ) {
    this.assertEnabled();
    await this.ac
      .user(user.id)
      .workspace(workspaceId)
      .assert('Workspace.Settings.Update');
    const device = await this.service.setMaxJobs(
      workspaceId,
      key,
      body?.maxJobs ?? null
    );
    if (!device) {
      throw new NotFoundException(`No device '${key}' in this workspace`);
    }
    return { device };
  }

  /**
   * Only server admins may run jobs on the device (the prod host's runner).
   * Its own call, like max-jobs, so `wf` re-registering never clears it.
   */
  @RunPermission('fleet.change')
  @Post('/workspaces/:workspaceId/devices/:key/admin-only')
  async setAdminOnly(
    @CurrentUser() user: CurrentUserType,
    @Param('workspaceId') workspaceId: string,
    @Param('key') key: string,
    @Body() body: { adminOnly?: boolean }
  ) {
    this.assertEnabled();
    await this.ac
      .user(user.id)
      .workspace(workspaceId)
      .assert('Workspace.Settings.Update');
    const device = await this.service.setAdminOnly(
      workspaceId,
      user.id,
      key,
      body?.adminOnly
    );
    if (!device) {
      throw new NotFoundException(`No device '${key}' in this workspace`);
    }
    return { device };
  }

  @RunPermission('fleet.change')
  @Delete('/workspaces/:workspaceId/devices/:key')
  async remove(
    @CurrentUser() user: CurrentUserType,
    @Param('workspaceId') workspaceId: string,
    @Param('key') key: string
  ) {
    this.assertEnabled();
    await this.ac
      .user(user.id)
      .workspace(workspaceId)
      .assert('Workspace.Settings.Update');
    const removed = await this.service.remove(workspaceId, key, user.id);
    return { ok: removed > 0, removed };
  }

  /**
   * Record a health run. Separate from registration because health runs are
   * frequent and should not have to resend the whole device record.
   */
  @Post('/workspaces/:workspaceId/devices/:key/status')
  async status(
    @CurrentUser() user: CurrentUserType,
    @Param('workspaceId') workspaceId: string,
    @Param('key') key: string,
    @Body() body: DeviceStatusBody
  ) {
    this.assertEnabled();
    await this.ac
      .user(user.id)
      .workspace(workspaceId)
      .assert('Workspace.Settings.Update');
    const device = await this.service.recordStatus(
      workspaceId,
      key,
      body ?? {}
    );
    if (!device) {
      throw new NotFoundException(`No device '${key}' in this workspace`);
    }
    return { device };
  }

  // ── `wf ai` sessions ───────────────────────────────────────────────────
  //
  // Sessions people start in their own terminals. `wf` reports each while it
  // runs, so the app's Sessions list shows them beside the ones it started.

  @Get('/workspaces/:workspaceId/ai-sessions')
  async listAiSessions(
    @CurrentUser() user: CurrentUserType,
    @Param('workspaceId') workspaceId: string
  ) {
    this.assertEnabled();
    await this.ac.user(user.id).workspace(workspaceId).assert('Workspace.Read');
    return { sessions: this.aiSessions.list(workspaceId) };
  }

  /**
   * `wf ai` says a session is running (again every half minute) or, with
   * `ended`, that it is over. Settings update, as for a device's status: it
   * writes what the workspace sees on its machines.
   */
  @Post('/workspaces/:workspaceId/ai-sessions')
  async reportAiSession(
    @CurrentUser() user: CurrentUserType,
    @Param('workspaceId') workspaceId: string,
    @Body() body: Record<string, unknown>
  ) {
    this.assertEnabled();
    await this.ac
      .user(user.id)
      .workspace(workspaceId)
      .assert('Workspace.Settings.Update');
    return {
      session: this.aiSessions.report(
        workspaceId,
        body ?? {},
        Date.now(),
        user.id
      ),
    };
  }

  // ── health checks ──────────────────────────────────────────────────────
  //
  // A check runs a fixed script on the machine, so it needs what enqueueing
  // any job does. Its result lands as the device's status.

  @Post('/workspaces/:workspaceId/devices/:key/check')
  async checkDevice(
    @CurrentUser() user: CurrentUserType,
    @Param('workspaceId') workspaceId: string,
    @Param('key') key: string
  ) {
    this.assertEnabled();
    await this.ac
      .user(user.id)
      .workspace(workspaceId)
      .assert('Workspace.Settings.Update');
    return { job: await this.health.check(workspaceId, user.id, key) };
  }

  @Post('/workspaces/:workspaceId/check')
  async checkAll(
    @CurrentUser() user: CurrentUserType,
    @Param('workspaceId') workspaceId: string
  ) {
    this.assertEnabled();
    await this.ac
      .user(user.id)
      .workspace(workspaceId)
      .assert('Workspace.Settings.Update');
    return await this.health.checkAll(workspaceId, user.id);
  }

  // ── monitoring agent ───────────────────────────────────────────────────
  //
  // Reading what it learned and decided is workspace read. Changing it, and
  // triaging (which runs Claude on a machine), need what enqueueing a job does.

  @Get('/workspaces/:workspaceId/monitoring-agent')
  async getMonitoringAgent(
    @CurrentUser() user: CurrentUserType,
    @Param('workspaceId') workspaceId: string
  ) {
    this.assertEnabled();
    await this.ac.user(user.id).workspace(workspaceId).assert('Workspace.Read');
    return { agent: await this.monitoringAgent.get(workspaceId) };
  }

  @RunPermission('fleet.change')
  @Post('/workspaces/:workspaceId/monitoring-agent')
  async configureMonitoringAgent(
    @CurrentUser() user: CurrentUserType,
    @Param('workspaceId') workspaceId: string,
    @Body() body: AgentSettings
  ) {
    this.assertEnabled();
    await this.ac
      .user(user.id)
      .workspace(workspaceId)
      .assert('Workspace.Settings.Update');
    return {
      agent: await this.monitoringAgent.configure(
        workspaceId,
        user.id,
        body ?? {}
      ),
    };
  }

  /** Forget what was learned: all of it, or one machine's (`{ deviceKey }`). */
  @RunPermission('fleet.change')
  @Post('/workspaces/:workspaceId/monitoring-agent/reset')
  async resetMonitoringAgent(
    @CurrentUser() user: CurrentUserType,
    @Param('workspaceId') workspaceId: string,
    @Body() body: { deviceKey?: string }
  ) {
    this.assertEnabled();
    await this.ac
      .user(user.id)
      .workspace(workspaceId)
      .assert('Workspace.Settings.Update');
    return await this.monitoringAgent.reset(
      workspaceId,
      user.id,
      body?.deviceKey || undefined
    );
  }

  @Get('/workspaces/:workspaceId/monitoring-agent/decisions')
  async monitoringDecisions(
    @CurrentUser() user: CurrentUserType,
    @Param('workspaceId') workspaceId: string,
    @Query('limit') limit?: string
  ) {
    this.assertEnabled();
    await this.ac.user(user.id).workspace(workspaceId).assert('Workspace.Read');
    const n = Number(limit);
    return {
      decisions: await this.monitoringAgent.decisions(
        workspaceId,
        Number.isFinite(n) && n > 0 ? n : 100
      ),
    };
  }

  @Post(
    '/workspaces/:workspaceId/monitoring-agent/decisions/:decisionId/triage'
  )
  async triageDecision(
    @CurrentUser() user: CurrentUserType,
    @Param('workspaceId') workspaceId: string,
    @Param('decisionId') decisionId: string
  ) {
    this.assertEnabled();
    await this.ac
      .user(user.id)
      .workspace(workspaceId)
      .assert('Workspace.Settings.Update');
    return {
      decision: await this.monitoringAgent.triage(
        workspaceId,
        user.id,
        decisionId
      ),
    };
  }

  /** `{ verdict: 'expected' | 'resolved' }`: teach it, or let it alert again. */
  @Post(
    '/workspaces/:workspaceId/monitoring-agent/decisions/:decisionId/feedback'
  )
  async decisionFeedback(
    @CurrentUser() user: CurrentUserType,
    @Param('workspaceId') workspaceId: string,
    @Param('decisionId') decisionId: string,
    @Body() body: { verdict?: string }
  ) {
    this.assertEnabled();
    await this.ac
      .user(user.id)
      .workspace(workspaceId)
      .assert('Workspace.Settings.Update');
    return {
      decision: await this.monitoringAgent.feedback(
        workspaceId,
        decisionId,
        String(body?.verdict ?? '')
      ),
    };
  }

  /** Each machine's catalog of log patterns: what its logs normally say. */
  @Get('/workspaces/:workspaceId/monitoring-agent/logs')
  async monitoringLogPatterns(
    @CurrentUser() user: CurrentUserType,
    @Param('workspaceId') workspaceId: string
  ) {
    this.assertEnabled();
    await this.ac.user(user.id).workspace(workspaceId).assert('Workspace.Read');
    return { catalogs: await this.monitoringAgent.logPatterns(workspaceId) };
  }

  /** `{ label: 'known' | null }`: a pattern that is never news, or judged again. */
  @Post('/workspaces/:workspaceId/monitoring-agent/logs/:key/:patternId/label')
  async labelLogPattern(
    @CurrentUser() user: CurrentUserType,
    @Param('workspaceId') workspaceId: string,
    @Param('key') key: string,
    @Param('patternId') patternId: string,
    @Body() body: { label?: string | null }
  ) {
    this.assertEnabled();
    await this.ac
      .user(user.id)
      .workspace(workspaceId)
      .assert('Workspace.Settings.Update');
    return {
      pattern: await this.monitoringAgent.labelPattern(
        workspaceId,
        key,
        patternId,
        body?.label ?? null
      ),
    };
  }

  /**
   * Log lines a machine sends itself (the wf CLI, or any shipper), for the
   * agent to learn from: `{ lines: string[], until?: epoch seconds }`. The
   * lines are redacted and mined; none is kept as sent.
   */
  @Post('/workspaces/:workspaceId/devices/:key/logs')
  async deviceLogs(
    @CurrentUser() user: CurrentUserType,
    @Param('workspaceId') workspaceId: string,
    @Param('key') key: string,
    @Body() body: { lines?: unknown; until?: number }
  ) {
    this.assertEnabled();
    await this.ac
      .user(user.id)
      .workspace(workspaceId)
      .assert('Workspace.Settings.Update');
    if (!Array.isArray(body?.lines))
      throw new BadRequest('lines must be an array of strings');
    const device = await this.service.get(workspaceId, key);
    if (!device)
      throw new NotFoundException(`No device '${key}' in this workspace`);
    const now = Date.now() / 1000;
    const until = Number(body.until);
    const decisions = await this.monitoringAgent.observeLogs(
      workspaceId,
      device.key,
      body.lines.map(line => String(line)),
      Number.isFinite(until) && until > 0 && until <= now + 60 ? until : now
    );
    return { decisions: decisions.length };
  }

  // ── agent jobs ─────────────────────────────────────────────────────────
  //
  // Enqueue is privileged: it makes someone else's machine run something, so
  // it needs the same permission as changing the fleet. Reading a job's
  // progress only needs workspace read, so the UI can poll a run it started.

  @RunPermission('run.start')
  @Post('/workspaces/:workspaceId/devices/:key/jobs')
  async enqueueJob(
    @CurrentUser() user: CurrentUserType,
    @Param('workspaceId') workspaceId: string,
    @Param('key') key: string,
    @Body() body: Record<string, unknown>,
    @Req() req: Request
  ) {
    this.assertEnabled();
    await this.ac
      .user(user.id)
      .workspace(workspaceId)
      .assert('Workspace.Settings.Update');
    // An automation's code calls with its run's token: the job is that
    // automation's, which the Agents page needs to list a run on no note.
    const job = await this.jobs.enqueue(workspaceId, user.id, key, body ?? {}, {
      automationId: automationOfToken(req.token?.name),
    });
    return { job };
  }

  @Get('/workspaces/:workspaceId/agent-budget')
  async getAgentBudget(
    @CurrentUser() user: CurrentUserType,
    @Param('workspaceId') workspaceId: string
  ) {
    this.assertEnabled();
    await this.ac.user(user.id).workspace(workspaceId).assert('Workspace.Read');
    return { budget: await this.jobs.budget(workspaceId) };
  }

  @RunPermission('fleet.change')
  @Post('/workspaces/:workspaceId/agent-budget')
  async setAgentBudget(
    @CurrentUser() user: CurrentUserType,
    @Param('workspaceId') workspaceId: string,
    @Body() body: Record<string, unknown>
  ) {
    this.assertEnabled();
    await this.ac
      .user(user.id)
      .workspace(workspaceId)
      .assert('Workspace.Settings.Update');
    return {
      budget: await this.jobs.setBudget(workspaceId, user.id, body ?? {}),
    };
  }

  @Get('/workspaces/:workspaceId/deploy-repos')
  async getDeployRepos(
    @CurrentUser() user: CurrentUserType,
    @Param('workspaceId') workspaceId: string
  ) {
    this.assertEnabled();
    await this.ac.user(user.id).workspace(workspaceId).assert('Workspace.Read');
    return { repos: await this.jobs.deployRepos(workspaceId) };
  }

  @RunPermission('fleet.change')
  @Post('/workspaces/:workspaceId/deploy-repos')
  async setDeployRepo(
    @CurrentUser() user: CurrentUserType,
    @Param('workspaceId') workspaceId: string,
    @Body() body: Record<string, unknown>
  ) {
    this.assertEnabled();
    await this.ac
      .user(user.id)
      .workspace(workspaceId)
      .assert('Workspace.Settings.Update');
    return {
      repos: await this.jobs.setDeployRepo(workspaceId, user.id, body ?? {}),
    };
  }

  @RunPermission('fleet.change')
  @Post('/workspaces/:workspaceId/deploy-repos/remove')
  async removeDeployRepo(
    @CurrentUser() user: CurrentUserType,
    @Param('workspaceId') workspaceId: string,
    @Body() body: Record<string, unknown>
  ) {
    this.assertEnabled();
    await this.ac
      .user(user.id)
      .workspace(workspaceId)
      .assert('Workspace.Settings.Update');
    return {
      repos: await this.jobs.removeDeployRepo(workspaceId, body ?? {}),
    };
  }

  @Get('/workspaces/:workspaceId/agent-spend')
  async getAgentSpend(
    @CurrentUser() user: CurrentUserType,
    @Param('workspaceId') workspaceId: string,
    @Query('days') days?: string
  ) {
    this.assertEnabled();
    await this.ac.user(user.id).workspace(workspaceId).assert('Workspace.Read');
    return this.jobs.spend(workspaceId, Number(days) || 28);
  }

  @Get('/workspaces/:workspaceId/jobs')
  async listJobs(
    @CurrentUser() user: CurrentUserType,
    @Param('workspaceId') workspaceId: string,
    @Query('device') device?: string,
    @Query('status') status?: string,
    @Query('kind') kind?: string,
    /** ISO time: only runs that ended at or after it. */
    @Query('since') since?: string,
    @Query('limit') limit?: string,
    /** ISO time: only runs queued at or after it, ended or not. */
    @Query('createdSince') createdSince?: string,
    @Query('docId') docId?: string,
    @Query('agentId') agentId?: string,
    /** Only runs whose title or transcript contains this, any case. */
    @Query('q') q?: string,
    /** ISO time: only runs queued at or before it, to page back past `limit`. */
    @Query('createdUntil') createdUntil?: string
  ) {
    this.assertEnabled();
    await this.ac.user(user.id).workspace(workspaceId).assert('Workspace.Read');
    const isoDate = (value: string | undefined, name: string) => {
      if (!value) return undefined;
      const date = new Date(value);
      if (Number.isNaN(date.getTime())) {
        throw new BadRequest(`${name} must be an ISO date`);
      }
      return date;
    };
    const finishedSince = isoDate(since, 'since');
    const queuedSince = isoDate(createdSince, 'createdSince');
    const text = q?.trim();
    if (text && text.length > 200) {
      throw new BadRequest('q must be at most 200 characters');
    }
    const take = limit ? Number(limit) : undefined;
    if (take !== undefined && !(Number.isInteger(take) && take > 0)) {
      throw new BadRequest('limit must be a positive integer');
    }
    return {
      jobs: await this.jobs.list(
        workspaceId,
        device || undefined,
        status || undefined,
        {
          kind: kind || undefined,
          finishedSince,
          createdSince: queuedSince,
          createdUntil: isoDate(createdUntil, 'createdUntil'),
          docId: docId || undefined,
          agentId: agentId || undefined,
          text: text || undefined,
          limit: take,
        }
      ),
    };
  }

  /** Every question still waiting across the workspace's runs (Needs you). */
  @Get('/workspaces/:workspaceId/questions')
  async openQuestions(
    @CurrentUser() user: CurrentUserType,
    @Param('workspaceId') workspaceId: string
  ) {
    this.assertEnabled();
    await this.ac.user(user.id).workspace(workspaceId).assert('Workspace.Read');
    return { questions: await this.jobs.openQuestions(workspaceId) };
  }

  /** A job's recorded changes in full, its git patch included. */
  @Get('/workspaces/:workspaceId/jobs/:jobId/changes')
  async jobChanges(
    @CurrentUser() user: CurrentUserType,
    @Param('workspaceId') workspaceId: string,
    @Param('jobId') jobId: string
  ) {
    this.assertEnabled();
    await this.ac.user(user.id).workspace(workspaceId).assert('Workspace.Read');
    return { changes: await this.jobs.changes(workspaceId, jobId) };
  }

  /** Queue an agent run again, as it was asked for, as a new job. */
  @RunPermission('run.resume')
  @Post('/workspaces/:workspaceId/jobs/:jobId/rerun')
  async rerunJob(
    @CurrentUser() user: CurrentUserType,
    @Param('workspaceId') workspaceId: string,
    @Param('jobId') jobId: string
  ) {
    this.assertEnabled();
    // As queuing any job does.
    await this.ac
      .user(user.id)
      .workspace(workspaceId)
      .assert('Workspace.Settings.Update');
    return { job: await this.jobs.rerun(workspaceId, user.id, jobId) };
  }

  /** Rate an ended run 👍 or 👎, with a note; only its starter may. */
  @RunPermission('run.rate')
  @Post('/workspaces/:workspaceId/jobs/:jobId/rating')
  async rateJob(
    @CurrentUser() user: CurrentUserType,
    @Param('workspaceId') workspaceId: string,
    @Param('jobId') jobId: string,
    @Body() body: Record<string, unknown>
  ) {
    this.assertEnabled();
    await this.ac.user(user.id).workspace(workspaceId).assert('Workspace.Read');
    return {
      job: await this.jobs.rate(workspaceId, jobId, user.id, body ?? {}),
    };
  }

  /** A device's job runner: when it last asked for work, its build, its load. */
  @Get('/workspaces/:workspaceId/devices/:key/runner')
  async runnerStatus(
    @CurrentUser() user: CurrentUserType,
    @Param('workspaceId') workspaceId: string,
    @Param('key') key: string
  ) {
    this.assertEnabled();
    await this.ac.user(user.id).workspace(workspaceId).assert('Workspace.Read');
    return { runner: await this.jobs.runnerStatus(workspaceId, key) };
  }

  @Get('/workspaces/:workspaceId/jobs/:jobId')
  async getJob(
    @CurrentUser() user: CurrentUserType,
    @Param('workspaceId') workspaceId: string,
    @Param('jobId') jobId: string,
    @Query('logFrom') logFrom?: string
  ) {
    this.assertEnabled();
    await this.ac.user(user.id).workspace(workspaceId).assert('Workspace.Read');
    // The transcript always comes with a single job; `logFrom` lets a viewer
    // that already has the first N characters ask only for what's new.
    const from = Number(logFrom);
    const job = await this.jobs.get(
      workspaceId,
      jobId,
      Number.isFinite(from) && from > 0 ? from : 0
    );
    if (!job) {
      throw new NotFoundException(`No job '${jobId}' in this workspace`);
    }
    return { job };
  }

  /**
   * A device asks for its next job. Returns `{ job: null }` when idle.
   *
   * Workspace.Read, not Settings.Update: this is a runner doing the work it
   * was already given, and a polling machine holds this credential
   * permanently. Requiring settings-update would mean every device in the
   * field carried a token that could also register and remove devices across
   * the whole workspace - one compromised machine would take the fleet with
   * it. Dispatching work (enqueue) and stopping it (cancel) stay privileged.
   *
   * The residual gap is that any workspace member can now claim or report,
   * so a member could take work or file a false result. Closing that needs a
   * per-device credential rather than a user token; this at least stops a
   * runner's token from being an admin one.
   */
  @RunPermission('secret.read')
  @Post('/workspaces/:workspaceId/devices/:key/jobs/claim')
  async claimJob(
    @CurrentUser() user: CurrentUserType,
    @Param('workspaceId') workspaceId: string,
    @Param('key') key: string,
    @Body()
    body: {
      runnerId?: string;
      leaseSeconds?: number;
      kinds?: unknown;
      /** The runner's build, shown as the device's runner version. */
      version?: unknown;
      /** True to get a token of the run's own with an agent run. */
      runToken?: unknown;
    }
  ) {
    this.assertEnabled();
    const kinds = parseJobKinds(body?.kinds);
    // An automation claim hands over the workspace secrets its code reads,
    // which Workspace.Read alone must not reach.
    await this.ac
      .user(user.id)
      .workspace(workspaceId)
      .assert(
        kinds.includes('automation')
          ? 'Workspace.Settings.Update'
          : 'Workspace.Read'
      );
    // `maxJobs`: what the device was set to run at once in the app (null:
    // the runner's own setting), for the runner to follow.
    return this.jobs.claimNext(
      workspaceId,
      key,
      body?.runnerId ?? 'runner',
      body?.leaseSeconds,
      kinds,
      typeof body?.version === 'string' ? body.version : null,
      body?.runToken === true ? user.id : null
    );
  }

  /** A device reports progress or a result. Also renews the lease. */
  @RunPermission('run.report')
  @Post('/workspaces/:workspaceId/jobs/:jobId/report')
  async reportJob(
    @CurrentUser() user: CurrentUserType,
    @Param('workspaceId') workspaceId: string,
    @Param('jobId') jobId: string,
    @Body() body: Record<string, unknown>
  ) {
    this.assertEnabled();
    // Workspace.Read for the same reason as claim above - a runner reporting
    // on its own job should not need a token that can rewrite the fleet.
    await this.ac.user(user.id).workspace(workspaceId).assert('Workspace.Read');
    const job = await this.jobs.report(workspaceId, jobId, body ?? {});
    if (!job) {
      throw new NotFoundException(`No job '${jobId}' in this workspace`);
    }
    return { job };
  }

  /**
   * The agent names its run. Workspace.Read, like report: it is the job's
   * own side of work it was already given.
   */
  @RunPermission('run.report')
  @Post('/workspaces/:workspaceId/jobs/:jobId/title')
  async setJobTitle(
    @CurrentUser() user: CurrentUserType,
    @Param('workspaceId') workspaceId: string,
    @Param('jobId') jobId: string,
    @Body() body: Record<string, unknown>
  ) {
    this.assertEnabled();
    await this.ac.user(user.id).workspace(workspaceId).assert('Workspace.Read');
    const job = await this.jobs.setTitle(workspaceId, jobId, body ?? {});
    if (!job) {
      throw new NotFoundException(`No job '${jobId}' in this workspace`);
    }
    return { job };
  }

  @RunPermission('run.stop')
  @Post('/workspaces/:workspaceId/jobs/:jobId/cancel')
  async cancelJob(
    @CurrentUser() user: CurrentUserType,
    @Param('workspaceId') workspaceId: string,
    @Param('jobId') jobId: string
  ) {
    this.assertEnabled();
    await this.ac
      .user(user.id)
      .workspace(workspaceId)
      .assert('Workspace.Settings.Update');
    const job = await this.jobs.cancel(workspaceId, jobId);
    if (!job) {
      throw new NotFoundException(`No job '${jobId}' in this workspace`);
    }
    return { job };
  }

  /**
   * "Allow all" before the run asks anything. Workspace.Read, like answering:
   * the service only lets the job's starter.
   */
  @RunPermission('run.approve')
  @Post('/workspaces/:workspaceId/jobs/:jobId/allow-all')
  async allowAllTools(
    @CurrentUser() user: CurrentUserType,
    @Param('workspaceId') workspaceId: string,
    @Param('jobId') jobId: string
  ) {
    this.assertEnabled();
    await this.ac.user(user.id).workspace(workspaceId).assert('Workspace.Read');
    return { job: await this.jobs.allowAll(workspaceId, jobId, user.id) };
  }

  /**
   * Send a running job a new instruction. Workspace.Read, like answering:
   * the service only lets the job's starter.
   */
  @RunPermission('run.steer')
  @Post('/workspaces/:workspaceId/jobs/:jobId/steer')
  async steerJob(
    @CurrentUser() user: CurrentUserType,
    @Param('workspaceId') workspaceId: string,
    @Param('jobId') jobId: string,
    @Body() body: Record<string, unknown>
  ) {
    this.assertEnabled();
    await this.ac.user(user.id).workspace(workspaceId).assert('Workspace.Read');
    return {
      steer: await this.jobs.steer(workspaceId, jobId, user.id, body ?? {}),
    };
  }

  /**
   * The runner takes the instructions sent since it last looked, after each
   * tool call. Workspace.Read, like report: the runner's own side of its job.
   */
  @RunPermission('run.report')
  @Post('/workspaces/:workspaceId/jobs/:jobId/steer/take')
  async takeSteers(
    @CurrentUser() user: CurrentUserType,
    @Param('workspaceId') workspaceId: string,
    @Param('jobId') jobId: string,
    @Body() body: Record<string, unknown> | undefined
  ) {
    this.assertEnabled();
    await this.ac.user(user.id).workspace(workspaceId).assert('Workspace.Read');
    return this.jobs.takeSteers(workspaceId, jobId, body?.claim);
  }

  /**
   * A running job asks its starter something and then polls for the answer.
   * Workspace.Read, like claim and report: it is the runner's own side of a
   * job it was already given.
   */
  @RunPermission('run.report')
  @Post('/workspaces/:workspaceId/jobs/:jobId/questions')
  async askQuestion(
    @CurrentUser() user: CurrentUserType,
    @Param('workspaceId') workspaceId: string,
    @Param('jobId') jobId: string,
    @Body() body: Record<string, unknown>
  ) {
    this.assertEnabled();
    await this.ac.user(user.id).workspace(workspaceId).assert('Workspace.Read');
    return { question: await this.jobs.ask(workspaceId, jobId, body ?? {}) };
  }

  /**
   * A runner closed the session of a job whose question went unanswered too
   * long, and gives up its lease until there is an answer. Workspace.Read,
   * like report.
   */
  @RunPermission('run.report')
  @Post('/workspaces/:workspaceId/jobs/:jobId/suspend')
  async suspendJob(
    @CurrentUser() user: CurrentUserType,
    @Param('workspaceId') workspaceId: string,
    @Param('jobId') jobId: string,
    @Body() body: Record<string, unknown>
  ) {
    this.assertEnabled();
    await this.ac.user(user.id).workspace(workspaceId).assert('Workspace.Read');
    return this.jobs.suspend(
      workspaceId,
      jobId,
      String(body?.questionId ?? ''),
      body?.claim
    );
  }

  /**
   * A running job adds a row to its decision log. Workspace.Read, like ask:
   * the runner's own side of its job.
   */
  @RunPermission('run.report')
  @Post('/workspaces/:workspaceId/jobs/:jobId/decisions')
  async logDecision(
    @CurrentUser() user: CurrentUserType,
    @Param('workspaceId') workspaceId: string,
    @Param('jobId') jobId: string,
    @Body() body: Record<string, unknown>
  ) {
    this.assertEnabled();
    await this.ac.user(user.id).workspace(workspaceId).assert('Workspace.Read');
    return {
      decision: await this.jobs.logDecision(workspaceId, jobId, body ?? {}),
    };
  }

  /**
   * A running job's runner records one Skill() call in the skill-usage
   * ledger: `{skill, found, argsLen, sessionId?}`, never the args. Workspace.Read,
   * like the decision log: the runner's own side of its job.
   */
  @RunPermission('run.report')
  @Post('/workspaces/:workspaceId/jobs/:jobId/skill-uses')
  async recordSkillUse(
    @CurrentUser() user: CurrentUserType,
    @Param('workspaceId') workspaceId: string,
    @Param('jobId') jobId: string,
    @Body() body: Record<string, unknown>
  ) {
    this.assertEnabled();
    await this.ac.user(user.id).workspace(workspaceId).assert('Workspace.Read');
    return {
      skillUse: await this.skillUsage.record(workspaceId, jobId, body ?? {}),
    };
  }

  /**
   * Skills runs asked for that their session didn't have, the most asked
   * first, each with the agents and kinds of run that asked: `?limit=`
   * (default 20, at most 100) and `?since=` (a date). Read only.
   */
  @Get('/workspaces/:workspaceId/skill-gaps')
  async skillGaps(
    @CurrentUser() user: CurrentUserType,
    @Param('workspaceId') workspaceId: string,
    @Query('limit') limit?: string,
    @Query('since') since?: string
  ) {
    this.assertEnabled();
    await this.ac.user(user.id).workspace(workspaceId).assert('Workspace.Read');
    return {
      gaps: await this.skillUsage.gaps(workspaceId, { limit, since }),
    };
  }

  /**
   * The model router's choices over the last `?days=` (default 28, at most
   * 180) beside how the runs went, with proposed changes to its defaults and
   * word lists; `markdown` is the same, written out. Read only.
   */
  @Get('/workspaces/:workspaceId/router-audit')
  async routerAuditReport(
    @CurrentUser() user: CurrentUserType,
    @Param('workspaceId') workspaceId: string,
    @Query('days') days?: string
  ) {
    this.assertEnabled();
    await this.ac.user(user.id).workspace(workspaceId).assert('Workspace.Read');
    return this.routerAudit.audit(workspaceId, { days });
  }

  /**
   * A run and the runs it started, as a catch-up: what waits on the person,
   * each thread's tag, one next move; `text` is the same, written out.
   */
  @Get('/workspaces/:workspaceId/jobs/:jobId/catch-up')
  async catchUp(
    @CurrentUser() user: CurrentUserType,
    @Param('workspaceId') workspaceId: string,
    @Param('jobId') jobId: string
  ) {
    this.assertEnabled();
    await this.ac.user(user.id).workspace(workspaceId).assert('Workspace.Read');
    const found = await this.jobs.catchUp(workspaceId, jobId);
    if (!found) {
      throw new NotFoundException(`No job '${jobId}' in this workspace`);
    }
    return found;
  }

  /**
   * A running job sends a file back (a preview to approve, a render). The
   * body is the file itself, `application/octet-stream`, up to the raw
   * parser's limit; the name comes in the query. Workspace.Read, like ask.
   */
  @RunPermission('run.report')
  @Post('/workspaces/:workspaceId/jobs/:jobId/artifacts')
  async addArtifact(
    @CurrentUser() user: CurrentUserType,
    @Param('workspaceId') workspaceId: string,
    @Param('jobId') jobId: string,
    @Query('name') name: string | undefined,
    @Query('claim') claim: string | undefined,
    @Body() body: unknown
  ) {
    this.assertEnabled();
    await this.ac.user(user.id).workspace(workspaceId).assert('Workspace.Read');
    // Only raw bytes are a file: a JSON or form body (an array, a string) is
    // refused before anything reads its length.
    if (
      Array.isArray(body) ||
      typeof body === 'string' ||
      !Buffer.isBuffer(body)
    ) {
      throw new BadRequest(
        'Send the file as the request body with Content-Type: application/octet-stream'
      );
    }
    return {
      artifact: await this.jobs.addArtifact(
        workspaceId,
        jobId,
        name ?? 'artifact',
        body,
        claim
      ),
    };
  }

  /**
   * A running job's runner sends its newest checkpoint, a gzipped tar, as the
   * body (`application/octet-stream`); `seq` in the query numbers it.
   * Workspace.Read, like artifacts: the runner's own side of its job.
   */
  @RunPermission('run.report')
  @Post('/workspaces/:workspaceId/jobs/:jobId/checkpoint')
  async uploadCheckpoint(
    @CurrentUser() user: CurrentUserType,
    @Param('workspaceId') workspaceId: string,
    @Param('jobId') jobId: string,
    @Query('seq') seq: string | undefined,
    @Query('claim') claim: string | undefined,
    @Body() body: unknown
  ) {
    this.assertEnabled();
    await this.ac.user(user.id).workspace(workspaceId).assert('Workspace.Read');
    // Only raw bytes are a checkpoint: a JSON or form body (an array, a
    // string) is refused before anything reads its length.
    if (
      Array.isArray(body) ||
      typeof body === 'string' ||
      !Buffer.isBuffer(body)
    ) {
      throw new BadRequest(
        'Send the checkpoint as the request body with Content-Type: application/octet-stream'
      );
    }
    return {
      checkpoint: await this.jobs.uploadCheckpoint(
        workspaceId,
        jobId,
        typeof seq === 'string' ? seq : undefined,
        body,
        claim
      ),
    };
  }

  /**
   * A job's newest checkpoint, for the runner of the job that goes on from
   * it. Workspace.Read: it holds what the run's transcript already shows.
   */
  @RunPermission('run.report')
  @Get('/workspaces/:workspaceId/jobs/:jobId/checkpoint')
  async downloadCheckpoint(
    @CurrentUser() user: CurrentUserType,
    @Param('workspaceId') workspaceId: string,
    @Param('jobId') jobId: string,
    @Res() res: Response
  ) {
    this.assertEnabled();
    await this.ac.user(user.id).workspace(workspaceId).assert('Workspace.Read');
    const { body, seq } = await this.jobs.readCheckpoint(workspaceId, jobId);
    res.setHeader('content-type', 'application/gzip');
    if (seq) res.setHeader('x-checkpoint-seq', String(seq));
    body.pipe(res);
  }

  /**
   * Move a run to another device, the cloud runner unless `deviceKey` says
   * otherwise, to go on there from its newest checkpoint. Settings.Update,
   * as queuing a run is: it makes another machine run something. The
   * service lets only the run's starter.
   */
  @RunPermission('run.move')
  @Post('/workspaces/:workspaceId/jobs/:jobId/move')
  async moveJob(
    @CurrentUser() user: CurrentUserType,
    @Param('workspaceId') workspaceId: string,
    @Param('jobId') jobId: string,
    @Body() body: Record<string, unknown>
  ) {
    this.assertEnabled();
    await this.ac
      .user(user.id)
      .workspace(workspaceId)
      .assert('Workspace.Settings.Update');
    return {
      job: await this.jobs.move(workspaceId, user.id, jobId, body ?? {}),
    };
  }

  @Get('/workspaces/:workspaceId/jobs/:jobId/artifacts')
  async listArtifacts(
    @CurrentUser() user: CurrentUserType,
    @Param('workspaceId') workspaceId: string,
    @Param('jobId') jobId: string
  ) {
    this.assertEnabled();
    await this.ac.user(user.id).workspace(workspaceId).assert('Workspace.Read');
    return { artifacts: await this.jobs.listArtifacts(workspaceId, jobId) };
  }

  @Get('/workspaces/:workspaceId/jobs/:jobId/questions/:questionId')
  async getQuestion(
    @CurrentUser() user: CurrentUserType,
    @Param('workspaceId') workspaceId: string,
    @Param('jobId') jobId: string,
    @Param('questionId') questionId: string
  ) {
    this.assertEnabled();
    await this.ac.user(user.id).workspace(workspaceId).assert('Workspace.Read');
    return this.jobs.getQuestion(workspaceId, jobId, questionId);
  }

  /** Answering is narrower still: the service only lets the job's starter. */
  @RunPermission('run.approve')
  @Post('/workspaces/:workspaceId/jobs/:jobId/questions/:questionId/answer')
  async answerQuestion(
    @CurrentUser() user: CurrentUserType,
    @Param('workspaceId') workspaceId: string,
    @Param('jobId') jobId: string,
    @Param('questionId') questionId: string,
    @Body() body: Record<string, unknown>
  ) {
    this.assertEnabled();
    await this.ac.user(user.id).workspace(workspaceId).assert('Workspace.Read');
    return {
      question: await this.jobs.answer(
        workspaceId,
        jobId,
        questionId,
        user.id,
        body ?? {}
      ),
    };
  }

  // ── skill notes ────────────────────────────────────────────────────────
  //
  // A note titled "Skill: <name>" is a Claude Code skill an agent can be
  // given (skill-notes.ts). The editor lists them; a runner fetches one's
  // SKILL.md with its token, and the note menu downloads it.

  @Get('/workspaces/:workspaceId/skills')
  async listSkillNotes(
    @CurrentUser() user: CurrentUserType,
    @Param('workspaceId') workspaceId: string
  ) {
    this.assertEnabled();
    await this.ac.user(user.id).workspace(workspaceId).assert('Workspace.Read');
    return { skills: await this.skillNotes.list(workspaceId, user.id) };
  }

  // The text of an agent's skills, for a run in the tab (the on-device
  // model, the server copilot, Research) to put in its prompt.
  @Post('/workspaces/:workspaceId/skills/text')
  async skillTexts(
    @CurrentUser() user: CurrentUserType,
    @Param('workspaceId') workspaceId: string,
    @Body() body: { refs?: unknown }
  ) {
    this.assertEnabled();
    await this.ac.user(user.id).workspace(workspaceId).assert('Workspace.Read');
    return {
      skills: await this.skillText.resolve(workspaceId, user.id, body?.refs),
    };
  }

  @Get('/workspaces/:workspaceId/skills/:docId/SKILL.md')
  async skillNoteMd(
    @CurrentUser() user: CurrentUserType,
    @Param('workspaceId') workspaceId: string,
    @Param('docId') docId: string,
    @Res() res: Response
  ) {
    this.assertEnabled();
    await this.ac.user(user.id).doc(workspaceId, docId).assert('Doc.Read');
    const skill = await this.skillNotes.render(workspaceId, docId);
    if (!skill) {
      throw new NotFoundException(`No skill note '${docId}' in this workspace`);
    }
    res.setHeader('content-type', 'text/markdown; charset=utf-8');
    res.setHeader(
      'content-disposition',
      `attachment; filename="${skill.name}-SKILL.md"`
    );
    res.send(skill.text);
  }
}
