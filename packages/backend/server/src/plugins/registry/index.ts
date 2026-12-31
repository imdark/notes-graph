import './config';

import { Module } from '@nestjs/common';

import { AuthModule } from '../../core/auth';
import { DocStorageModule } from '../../core/doc';
import { PermissionModule } from '../../core/permission';
import { StorageModule } from '../../core/storage';
import { WorkspaceModule } from '../../core/workspaces';
import { IndexerModule } from '../indexer';
import { AgentMemoryService } from './agent-memory';
import { AgentRules } from './agent-rules';
import { AiSessionService } from './ai-sessions';
import { CheckpointCronJobs } from './checkpoint-cron';
import { RegistryController } from './controller';
import { GaleGateway } from './gale-gateway';
import { RegistryHealthService } from './health';
import { JobGates } from './job-gates';
import { JobWatchCron } from './job-watch';
import { RegistryJobService } from './jobs';
import { LibraryController } from './library/controller';
import { LibraryService } from './library/service';
import { MonitoringAgentService } from './monitoring-agent';
import { AgentPushService } from './push';
import { ReleaseController } from './releases/controller';
import { ReleaseCronJobs } from './releases/cron';
import { ReleaseService } from './releases/service';
import { ResearchReviewService } from './research-reviews';
import { RouterAuditService } from './router-audit-service';
import { RegistryService } from './service';
import { SessionNumbers } from './session-numbers';
import { RegistryJobShareController, RegistryJobShareService } from './share';
import { SkillNoteService } from './skill-notes';
import { SkillTextService } from './skill-text';
import { SkillUsageService } from './skill-usage';
import { JobTaskClaims } from './task-claims';
import { TerminalGateway } from './terminal-gateway';
import { TerminalSessionService } from './terminal-sessions';
import { WaitingLineCron } from './waiting-line-cron';

/**
 * Device registry: machines and folders registered as deployment and
 * agent-execution targets, written by external tooling over a PAT-
 * authenticated REST API. Health checks run on them as device jobs, and the
 * monitoring agent learns from what they report.
 */
@Module({
  imports: [
    AuthModule,
    DocStorageModule,
    IndexerModule,
    PermissionModule,
    StorageModule,
    WorkspaceModule,
  ],
  providers: [
    RegistryService,
    RegistryJobService,
    RegistryHealthService,
    MonitoringAgentService,
    AgentPushService,
    JobTaskClaims,
    AgentMemoryService,
    ResearchReviewService,
    RegistryJobShareService,
    AgentRules,
    SkillNoteService,
    SkillTextService,
    SkillUsageService,
    RouterAuditService,
    LibraryService,
    JobGates,
    SessionNumbers,
    AiSessionService,
    TerminalSessionService,
    TerminalGateway,
    GaleGateway,
    ReleaseService,
    ReleaseCronJobs,
    CheckpointCronJobs,
    JobWatchCron,
    WaitingLineCron,
  ],
  controllers: [
    RegistryController,
    RegistryJobShareController,
    ReleaseController,
    LibraryController,
  ],
  // Monitors queue device jobs and push alerts through these; automations
  // hold agent jobs through JobGates.
  exports: [RegistryJobService, AgentPushService, JobGates, LibraryService],
})
export class RegistryModule {}

export * from './job-gates';
export { RegistryJobService } from './jobs';
export * from './jobs';
export { AgentPushService } from './push';
export { RegistryService } from './service';
export * from './types';
